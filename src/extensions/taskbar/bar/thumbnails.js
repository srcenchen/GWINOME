// Pointer previews are non-modal. Keyboard previews share Navigation's
// existing grab. Only dimensions, counts and placement reach the worker.
import {material} from '../ui/material.js';
import {quiet,orderOf} from './taskCycle.js';
import {pageStep} from '../ui/wheel.js';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,enter,leave} from '../ui/motion.js';

function cancel(obj,field){
    if(obj[field])GLib.source_remove(obj[field]);
    obj[field]=0;
}
function later(obj,field,ms,fn){
    cancel(obj,field);
    obj[field]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        obj[field]=0;fn();return GLib.SOURCE_REMOVE;
    });
}
const valid=w=>w?.get_compositor_private()?.get_parent()!=null;
const buttons=Clutter.ModifierType.BUTTON1_MASK|Clutter.ModifierType.BUTTON2_MASK|Clutter.ModifierType.BUTTON3_MASK;
const contains=(a,target)=>!!a&&!!target&&(a===target||a.contains(target));

export class Thumbnails {
    constructor(bridge){
        this.bridge=bridge;
        this.serial=0;
        this.fading=new Set();
    }
    get switcher(){return this.bridge.owner.switcher;}
    available(node,host=null){
        const keys=host&&this.bridge.keyboard.session===host&&Main.actionMode===Shell.ActionMode.POPUP&&!Main.sessionMode.isLocked;
        return this.switcher&&!this.switcher.session&&!this.bridge.stopped&&
            !this.bridge.snap&&!this.bridge.context?.isOpen&&!this.bridge.owner._modal&&
            !Main.overview.visible&&(keys||Main.actionMode===Shell.ActionMode.NORMAL)&&
            node.actor?.mapped&&node.actor.reactive;
    }
    // Pressing a task opens Pinning's full-stage grab. Its synthetic leave
    // and enter must not re-arm the timer when the pointer hasn't moved.
    // Suppress the original rectangle even if a new task slides underneath.
    press(item,source){
        while(source&&!source._pinId)source=source.get_parent();
        if(!source||item.nodes.get(source._pinId)?.actor!==source)return;
        this.hide(true);
        this.clearSuppression();
        const [l,t]=source.get_transformed_position(),[w,h]=source.get_transformed_size();
        this.blocked={l,t,r:l+w,b:t+h};
        this.suppression=global.stage.connect('captured-event',(_stage,e)=>{
            const E=Clutter.EventType,type=e.type();
            if(type===E.MOTION||type===E.BUTTON_RELEASE||type===E.TOUCH_UPDATE||type===E.TOUCH_END)
                this.checkSuppression(...e.get_coords());
            return Clutter.EVENT_PROPAGATE;
        });
    }
    checkSuppression(x,y){
        const r=this.blocked;
        if(r&&(x<r.l||x>=r.r||y<r.t||y>=r.b))this.clearSuppression();
    }
    clearSuppression(){
        this.blocked=null;
        if(this.suppression)global.stage.disconnect(this.suppression);
        this.suppression=0;
    }
    canHover(item,node){
        // Clutter may deliver the adjacent button's enter before its motion.
        if(this.blocked)this.checkSuppression(...global.get_pointer());
        return !this.blocked&&!item.removed&&node.windows?.length&&
            node.actor.hover&&!node.actor.pressed&&!this.bridge.pins.drag&&!this.bridge.overflow?.drag&&
            !Main.sessionMode.isLocked&&this.bridge.behavior.get('hover-previews')&&this.available(node);
    }
    stillOver(item,node){
        if(item.stowed||!this.canHover(item,node))return false;
        const [x,y,state]=global.get_pointer();
        return !(state&buttons)&&contains(node.actor,global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE,x,y));
    }
    track(item,id,node){
        const actor=node.actor;
        actor.connect('notify::hover',()=>{
            if(!actor.hover){
                if(this.waiting===node)this.cancelOpen();
                if(this.popup?.node===node){
                    if(this.popup.pendingHover)this.hide(true);
                    else this.scheduleClose();
                }
                return;
            }
            this.cancelOpen();
            if(this.popup?.node===node){
                cancel(this,'linger');
                return;
            }
            if(!this.canHover(item,node))return;
            this.waiting=node;
            later(this,'start',this.popup?85:390,()=>{
                this.waiting=null;
                if(this.stillOver(item,node))this.open(item,id,null,true);
            });
        });
        actor.connect('notify::mapped',()=>{if(!actor.mapped)this.forget(node);});
        actor.connect('destroy',()=>this.forget(node));
    }
    cancelOpen(){
        this.waiting=null;
        cancel(this,'start');
    }
    forget(node){
        if(this.waiting===node)this.cancelOpen();
        if(this.popup?.node===node)this.hide(true);
    }
    scheduleClose(){
        const s=this.popup;
        if(!s||s.host)return;
        later(this,'linger',265,()=>{
            if(this.popup===s&&!s.node.actor.hover&&!s.panel?.hover)this.hide();
        });
    }
    refresh(node){
        const s=this.popup;
        if(s?.node!==node)return;
        const ids=orderOf(node);
        const key=ids.join(',')+'/'+node.pos;
        if(key===s.key)return;
        if(!node.windows.length)this.hide(true);
        else this.open(s.item,s.id,s.host,s.pendingHover);
    }
    open(item,id,host=null,pendingHover=false){
        const node=item.nodes.get(id);
        if(!node||!this.available(node,host))return;
        const ids=orderOf(node);
        const key=ids.join(',')+'/'+node.pos;
        if(this.popup?.node===node&&this.popup.key===key){
            cancel(this,'linger');return;
        }
        const wasOpen=!!this.popup?.panel;
        this.hide(true);
        const wins=ids.map(n=>this.bridge.handles.get(n)).filter(valid);
        // Text-only hints have a separate, non-interactive lifetime. A
        // task with no live surface must not swallow preview shortcuts.
        if(!wins.length)return;
        this.bridge.tips.dismiss(true);
        const f=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const area=this.bridge.behavior.area(item.monitor.index);
        const anchor=node.pos+(item.monitor.x-area.x+node.actor.width/2)/f;
        const s={serial:++this.serial,item,id,key,node,wins,f,area,anchor,page:0,wasOpen,tiles:[],hovered:-1,host,pendingHover};
        if(host?.number)s.snapGroups=new Map();
        else this.bridge.snapping.appendGroups(s);
        this.popup=s;
        this.bridge.send({type:'thumbnails',serial:s.serial,width:Math.round(area.width/f),
            height:Math.round(area.height/f),anchor:Math.round(anchor),count:wins.length,
            frames:wins.map((win,i)=>{
                const group=s.snapGroups?.get(i);
                if(group)return group.area.slice(2).map(n=>Math.round(n/f));
                const r=win.get_frame_rect();return [Math.round(r.width/f),Math.round(r.height/f)];
            })});
        later(this,'deadline',650,()=>{if(this.popup===s&&!s.panel)this.hide(true);});
    }
    receive(l){
        const s=this.popup;
        if(!s||l.serial!==s.serial)return;
        cancel(this,'deadline');
        // Rust may reply after the pointer has left or a drag has begun.
        // Explicit group clicks and keyboard previews have their own lifetime.
        if(!this.available(s.node,s.host)||s.wins.some(w=>!valid(w))||
            (s.pendingHover&&!this.stillOver(s.item,s.node))){this.hide(true);return;}
        s.pendingHover=false;
        try{
            const {f,area}=s;
            s.layout=l;
            s.panel=new St.Widget({style_class:'win-thumbnails',reactive:true,track_hover:true,
                x:area.x+l.x*f,y:area.y+l.y*f,width:l.w*f,height:l.h*f});
            s.panel.connect('notify::hover',()=>{
                if(this.popup!==s)return;
                if(s.panel.hover)cancel(this,'linger');
                else {this.hover(s,-1);this.scheduleClose();}
            });
            s.panel.connect('captured-event',(_a,e)=>this.event(s,e));
            if(s.host)s.host.root.add_child(s.panel);
            const target=s.host?.inside?s.wins.findIndex(w=>w.get_stable_sequence()===s.host.choice):-1;
            this.page(s,l.cards[target]?.[4]??0);
            this.show(s);
            if(s.host)this.bridge.keyboard.cycle.paint(s.host);
        }catch(e){this.hide(true);console.error('Winbar thumbnails',e,e.stack);}
    }
    page(s,p){
        cancel(this,'previewTimer');
        this.bridge.revealDesk.endPreview(true);
        const l=s.layout;
        s.page=(p+l.pages)%l.pages;
        s.hovered=-1;
        s.press=null;
        s.cursor=null;
        s.panel.destroy_all_children();
        s.tiles=[];
        for(let i=0;i<l.cards.length;i++){
            const box=l.cards[i];
            if(box[4]!==s.page||!valid(s.wins[i]))continue;
            const entry=this.switcher.tile(s,box,i);
            entry.tile.show();
            s.tiles.push(entry);
        }
        if(l.pages>1){
            const text=new St.Label({style_class:'win-thumb-pages',text:(s.host?'翻页  Page Up / Down    ':'滚动翻页    ')+(s.page+1)+' / '+l.pages});
            s.panel.add_child(text);
            text.set_position(Math.round((s.panel.width-text.get_preferred_width(-1)[1])/2),(l.h-25)*s.f);
        }
        s.panel.queue_relayout();
    }
    show(s){
        const a=s.panel;
        // FluentDE short flyout: one 10 DIP slide and the first 83 ms of
        // opacity. Replacing a visible task group keeps the surface in place.
        const animate=!s.wasOpen&&!quiet();
        if(animate){a.opacity=0;a.translation_y=10*s.f;}
        if(!a.get_parent())Main.layoutManager.addChrome(a,{trackFullscreen:true});
        // addChrome first maps, then restacks the actor below the top
        // chrome. Only insert the backdrop once that order is final.
        material(a);
        if(animate){
            move(a,{translation_y:0,duration:250},enter);
            a.ease({opacity:255,duration:83,mode:Clutter.AnimationMode.LINEAR});
        }
        if(s.host)return;
        if(!s.node.actor.hover)this.scheduleClose();
        if(s.wins.length){
            // Wayland sends ordinary keys straight to applications. Reserve
            // just Escape while a preview is visible, without moving focus.
            s.escape=global.display.grab_accelerator('Escape',Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
            if(s.escape!==Meta.KeyBindingAction.NONE){
                s.binding=Meta.external_binding_name_for_action(s.escape);
                Main.wm.allowKeybinding(s.binding,Shell.ActionMode.NORMAL);
                s.escapeHandler=global.display.connect('accelerator-activated',(_display,id)=>{
                    if(s===this.popup&&id===s.escape)this.hide(true);
                });
            }
        }
        // Do not take a keyboard grab from the application. Dismiss on an
        // outside click or key, and let the event reach its original target.
        s.capture=global.stage.connect('captured-event',(_stage,e)=>{
            if(s!==this.popup)return Clutter.EVENT_PROPAGATE;
            const t=e.type();
            if(t===Clutter.EventType.KEY_PRESS){
                const esc=e.get_key_symbol()===Clutter.KEY_Escape;
                this.hide(true);
                if(esc)return Clutter.EVENT_STOP;
            }
            if(t===Clutter.EventType.BUTTON_PRESS||t===Clutter.EventType.TOUCH_BEGIN){
                const [x,y]=e.get_coords();
                if(!this.switcher.under(a,x,y)&&!this.switcher.under(s.node.actor,x,y))this.hide(true);
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }
    hover(s,i){
        if(s.hovered===i)return;
        s.tiles[s.hovered]?.surface.remove_style_pseudo_class('active');
        this.switcher.hover(s,i);
        s.tiles[i]?.surface.add_style_pseudo_class('active');
        cancel(this,'previewTimer');
        const desk=this.bridge.revealDesk;
        if(i<0){desk.endPreview();return;}
        if(!this.bridge.behavior.get('hover-previews'))return;
        this.schedulePeek(s,s.tiles[i],true);
    }
    schedulePeek(s,entry,pointer=false){
        if(!entry||!this.bridge.behavior.get('hover-previews'))return;
        const desk=this.bridge.revealDesk;
        later(this,'previewTimer',desk.previewLayer?80:318,()=>{
            if(this.popup!==s||s.press||!this.available(s.node,s.host))return;
            if(pointer?(s.tiles[s.hovered]!==entry||!s.panel.hover):s.selected!==entry.box[5])return;
            desk.preview(entry,s.host);
        });
    }
    event(s,event){
        if(s!==this.popup)return Clutter.EVENT_PROPAGATE;
        const t=event.type();
        if(t===Clutter.EventType.SCROLL&&s.layout.pages>1){
            const delta=pageStep(s,event);
            if(delta&&s.host)this.bridge.keyboard.cycle.page(s,s.page+delta);
            else if(delta)this.page(s,s.page+delta);
            return Clutter.EVENT_STOP;
        }
        if(![Clutter.EventType.MOTION,Clutter.EventType.BUTTON_PRESS,Clutter.EventType.BUTTON_RELEASE].includes(t))
            return Clutter.EVENT_PROPAGATE;
        const [x,y]=event.get_coords();
        const i=s.tiles.findIndex(v=>this.switcher.under(v.tile,x,y));
        this.hover(s,i);
        const item=s.tiles[i];
        if(t===Clutter.EventType.MOTION)return Clutter.EVENT_PROPAGATE;
        if(t===Clutter.EventType.BUTTON_PRESS){
            s.press=item?{item,button:event.get_button(),close:this.switcher.under(item.close,x,y)}:null;
        }else{
            const press=s.press;
            s.press=null;
            if(press&&press.item===item&&press.button===event.get_button()&&valid(item.win)){
                const {button,close}=press;
                if(item.group){
                    if(button===1){
                        if(s.host)this.bridge.keyboard.close();
                        item.run();
                    }
                }
                else if(button===2||(button===1&&close&&this.switcher.under(item.close,x,y)))this.switcher.dismiss(item.win);
                else if(button===1&&!close)this.activate(s,item.win);
                else if(button===3){
                    if(s.host)this.bridge.keyboard.close();
                    else this.hide(true);
                    this.bridge.showMenu(s.item,s.id,[item.win.get_stable_sequence()],s.node.pinned,true);
                }
            }
        }
        return Clutter.EVENT_STOP;
    }
    activate(s,win){
        if(s!==this.popup||!valid(win))return;
        if(s.host)this.bridge.keyboard.close();
        else this.hide(true);
        Main.activateWindow(win);
    }
    hide(immediate=false){
        this.cancelOpen();
        cancel(this,'previewTimer');
        this.bridge.revealDesk?.endPreview(immediate);
        cancel(this,'linger');cancel(this,'deadline');
        const s=this.popup;
        if(!s)return;
        this.popup=null;
        if(s.capture)global.stage.disconnect(s.capture);
        if(s.escapeHandler){
            global.display.disconnect(s.escapeHandler);
            global.display.ungrab_accelerator(s.escape);
            Main.wm.allowKeybinding(s.binding,Shell.ActionMode.NONE);
            delete Main.wm._allowedKeybindings[s.binding];
        }
        const a=s.panel;
        if(!a)return;
        if(immediate||!a.mapped||quiet()){a.destroy();return;}
        a.reactive=false;
        for(const {tile,surface,close} of s.tiles){
            tile.reactive=false;surface.reactive=false;
            if(close)close.reactive=false;
        }
        this.fading.add(a);
        move(a,{translation_y:10*s.f,duration:167},leave);
        a.ease({opacity:0,duration:83,delay:167-83,mode:Clutter.AnimationMode.LINEAR,onStopped:()=>{
            if(this.fading.delete(a))a.destroy();
        }});
    }
    reset(){
        this.hide(true);
        for(const actor of this.fading){this.fading.delete(actor);actor.destroy();}
    }
}
