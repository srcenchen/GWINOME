import {prefersReducedMotion} from '../ui/accessibility.js';
// Windows-style Pinyin toolbar. Fcitx owns all mode state. Never infer a
// successful switch from a click, or pass user input into the layout process.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,enter,leave,press} from '../ui/motion.js';

const C=Clutter.ActorAlign.CENTER;
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const panel=()=>Main.extensionManager.lookup('kimpanel@gwinome.local')?.stateObj?.kimpanel;
const properties={width:'fullwidth',punct:'punctuation',script:'chttrans'};
const stop=Clutter.EVENT_STOP,go=Clutter.EVENT_PROPAGATE;
const show='ime-toolbar-enabled',pos='ime-toolbar-position';
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
const icons=new Map();
const paths={
    moon:'M12 1.2A10.8 10.8 0 1 1 2.2 16.5Q12.9 12.4 12 1.2Z',
    sun:'M12 1.2a10.8 10.8 0 1 1-.01 0Z',
    dots:'M6.7 4a3.1 3.1 0 1 1-.01 0Z',
    ascii:'M5.2 16h.1M18 16l-1.8 4',
    emoji:'M12 1.35a10.65 10.65 0 1 1-.01 0ZM6.9 14.7Q12 20 17.1 14.7',
    options:'M10 1.55h4l.75 2.6 2.35 1.34 2.65-.62 2.03 3.52-1.96 2.03v3.16l1.96 2.03-2.03 3.52-2.65-.62-2.35 1.34L14 22.45h-4l-.75-2.6-2.35-1.34-2.65.62-2.03-3.52 1.96-2.03v-3.16L2.22 8.39l2.03-3.52 2.65.62 2.35-1.34ZM12 8.3a3.7 3.7 0 1 1-.01 0Z',
    toolbar:'M2 5h20v14H2ZM6 9v6M10 9h1m3 0h1m3 0h.1M10 14h8',
    tick:'M3 12l6 6L21 5',
};
// Match the two full-size glyphs independently of font fallback and hinting.
// The accessible button names use the actual Fcitx labels.
const marks={
    '中':'M12.3 2.85V25.1 M3 17.2V7.95H22V17.2 M3 15.9H22',
    '简':'M6.2 2.8Q5 5.5 1.9 8M5.2 5H12.2M8 5.6L9 8.1 M16.6 2.8Q15.6 5 13.3 7.3M15.8 5H24.1M19 5.7L20.1 8 M5.7 9.9L7.9 12.2 M4 12.7V25M10.8 10.2H23.2V22.9Q23.2 25 21 25H18 M9 22V14H17.9V21.3H9M9 17.7H17.9'
};
function glyph(kind,size,toolbar=false){
    if(marks[kind]&&toolbar){
        if(!icons.has(kind)){
            const source='<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><path d="'+marks[kind]+'" stroke="#101010" fill="none" stroke-width="1.72" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            icons.set(kind,Gio.BytesIcon.new(new GLib.Bytes(new TextEncoder().encode(source))));
        }
        return new St.Icon({gicon:icons.get(kind),icon_size:size,x_align:C,y_align:C});
    }
    if(!paths[kind])return new St.Label({text:kind,style_class:size>=23?'it-mode':'it-char',
        x_align:C,y_align:C});
    const key=kind+'-'+size;
    if(!icons.has(key)){
        let body='<path d="'+paths[kind]+'" stroke="#151515" stroke-width="'+(kind==='ascii'?2.9:1.5)+'" stroke-linecap="round" stroke-linejoin="round" fill="none"/>';
        if(kind==='dots')body+='<path d="M18.1 10.8C21.4 11.8 21 18.3 16.3 22L15.1 20.8Q18.2 18.2 17.5 16.7C13.4 16.4 13.4 10 18.1 10.8Z"/>';
        if(kind==='emoji')body+='<circle cx="8.1" cy="10" r="1.25"/><circle cx="15.9" cy="10" r="1.25"/>';
        if(toolbar&&['emoji','options'].includes(kind))body='<g transform="translate(.46 -.46)">'+body+'</g>';
        const source='<svg xmlns="http://www.w3.org/2000/svg" width="'+size+'" height="'+size+'" viewBox="0 0 24 24">'+body+'</svg>';
        icons.set(key,Gio.BytesIcon.new(new GLib.Bytes(new TextEncoder().encode(source))));
    }
    return new St.Icon({gicon:icons.get(key),icon_size:size,x_align:C,y_align:C});
}
function place(p,c,x,y,w,h,f){
    c.set_position(x*f,y*f);
    c.set_size(w*f,h*f);
    p.add_child(c);return c;
}
function bin(child=null){
    return new St.Bin({child,x_align:C,y_align:C});
}
function cancel(o,key){
    if(o[key])GLib.source_remove(o[key]);
    o[key]=0;
}
function after(o,key,ms,fn){
    cancel(o,key);
    o[key]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        o[key]=0;fn();return GLib.SOURCE_REMOVE;
    });
}
function status(layouts){
    const prop=panel()?.indicator?._properties??{};
    const mode=layouts.b.lang??'中';
    const chinese=['pinyin','shuangpin'].includes(layouts.method);
    const labels={
        mode:[mode,mode==='中'?'中文模式，切换到英文':'英文模式，切换到中文',layouts.online],
        emoji:['emoji','表情符号和符号',true],
        options:['options','输入法选项',true],
        settings:['options','设置',true],
        toolbar:['toolbar','输入法工具栏',true],
    };
    for(const [id,name] of Object.entries(properties)){
        const p=prop['/Fcitx/'+name];
        const on=p?.icon?.endsWith('-active')??false;
        const kind=id==='width'?(on?'sun':'moon'):id==='punct'?(on?'dots':'ascii'):on?'繁':'简';
        const enabled=!!(layouts.online&&chinese&&p?.icon?.match(/-(in)?active$/));
        labels[id]=[kind,enabled?p.label:'请先切换到拼音',enabled];
    }
    return labels;
}
function blocked(){
    return Main.sessionMode.isLocked||Main.sessionMode.isGreeter||Main.overview.visible;
}

export class ImeTools{
    constructor(layouts,call){
        this.layouts=layouts;
        this.b=layouts.b;
        this.call=call;
        this.settings=this.b.owner.shortcuts;
        this.undo=[];this.out=new Map();
        this.seq=0;
        const watch=(o,s,fn)=>{
            const h=o.connect(s,fn);this.undo.push(()=>o.disconnect(h));
        };
        for(const [o,sig] of [[Main.sessionMode,'updated'],[Main.overview,'showing'],
            [Main.overview,'hidden'],[Main.layoutManager,'monitors-changed'],
            [global.display,'workareas-changed'],[global.display,'in-fullscreen-changed'],
            [St.ThemeContext.get_for_stage(global.stage),'notify::scale-factor']])
            watch(o,sig,()=>this.reset());
        watch(this.settings,'changed::'+show,()=>this.refresh());
        watch(this.settings,'changed::'+pos,()=>{if(!this.drag)this.refresh();});
        watch(global.workspace_manager,'active-workspace-changed',()=>{
            this.close(true);this.tipOff();this.dragEnd(false);
        });
        this.refresh();
    }
    reset(){
        this.close(true);
        this.hideBar(true);
        after(this,'rebuild',160,()=>this.refresh());
    }
    refresh(){
        if(!this.settings.get_boolean(show)||blocked()||this.b.stopped){this.hideBar();return;}
        const [index,rx,ry]=this.settings.get_value(pos).deepUnpack();
        const m=Main.layoutManager.monitors[index]??Main.layoutManager.primaryMonitor;
        if(!m||m.inFullscreen){this.hideBar(true);return;}
        if(!this.b.monitors.size)return; // The first frame calls refresh when the bar is ready.
        this.request(m,'bar',[rx,ry]);
    }
    request(m,kind,position=[],anchor=[]){
        const a=this.b.behavior.area(m.index),f=scale();
        if(!a||a.width<250*f||a.height<220*f)return;
        const token=++this.seq;
        const s={a,m,f,kind,token,source:global.display.focus_window};
        this[kind+'Pending']=s;
        this.b.send({type:'layouts',tools:true,token,position,anchor,
            width:Math.floor(a.width/f),height:Math.floor(a.height/f)});
    }
    receive(data){
        for(const kind of ['menu','bar']){
            const key=kind+'Pending',s=this[key];
            if(!s||s.token!==data.token)continue;
            this[key]=null;
            if(this.b.stopped||blocked()||s.m!==Main.layoutManager.monitors[s.m.index])return;
            if(kind==='bar'&&this.settings.get_boolean(show)&&!s.m.inFullscreen)this.build(s,data.tools);
            if(kind==='menu'&&s.source===global.display.focus_window&&Main.actionMode===Shell.ActionMode.NORMAL)
                this.popup(s,data.menu);
        }
    }
    open(item,anchor=null){
        if(this.menu||this.menuPending){this.close();return;}
        if(blocked()||!this.layouts.online){if(!blocked())this.layouts.settings();return;}
        this.layouts.close(true);
        this.tipOff();
        this.b.overflow?.close();
        this.b.thumbnails.hide(true);
        const m=item.monitor,actor=anchor??item.nodes?.get('language')?.actor;
        if(!actor||!actor.mapped)return;
        const [x,y]=actor.get_transformed_position(),a=this.b.behavior.area(m.index),f=scale();
        this.request(m,'menu',[],[Math.round((x+actor.width/2-a.x)/f),Math.round((y-a.y)/f),
            Math.round((y+actor.height-a.y)/f)]);
    }
    build(s,d){
        const {a,f}=s;
        if(this.bar){
            const old=this.bar;
            if(old.f===f&&old.d.w===d.w){
                Object.assign(old,{m:s.m,a,d});
                old.card.set_position(a.x+d.x*f,a.y+d.y*f);
                this.sync();return;
            }
            this.hideBar(true);
        }
        this.bar=s;s.d=d;
        const card=s.card=new St.Widget({x:a.x+d.x*f,y:a.y+d.y*f,width:d.w*f,height:d.h*f,reactive:true});
        const pad=place(card,new St.Widget({style_class:'it-bar'}),0,0,d.w,d.h,f);
        s.pad=pad;
        const grip=s.grip=place(card,new St.Widget({reactive:true,accessible_name:'拖动输入法工具栏，双击收起'}),1,1,d.lead-1,d.h-2,f);
        place(grip,new St.Widget({style_class:'it-grip'}),Math.floor((d.lead-4)/2),(d.h-18)/2,3,16,f);
        grip.connect('button-press-event',(_w,e)=>{
            if(e.get_button()!==1)return go;
            if(s.tapped&&e.get_time()-s.tapped<330){this.settings.set_boolean(show,false);return stop;}
            s.tapped=e.get_time();this.dragStart(s,e);return stop;
        });

        grip.connect('touch-event',(_w,e)=>{
            if(e.type()===Clutter.EventType.TOUCH_BEGIN)this.dragStart(s,e);

            return stop;
        });
        s.nodes={};
        for(const [id,cx,cy] of d.buttons){
            const content=new St.Widget({layout_manager:new Clutter.BinLayout()});
            const w=d.pitch-2,h=d.h-6;
            const b=place(card,new St.Button({child:content,reactive:true,can_focus:false,track_hover:true,
                style_class:'it-tool'}),Math.round(cx-w/2),cy-h/2,w,h,f);
            s.nodes[id]={b,content};
            b.connect('clicked',()=>{this.tipOff();this.run(id);});
            b.connect('notify::hover',()=>{
                if(!b.hover){if(s.hover===b)this.tipOff();return;}
                this.tipOff();s.hover=b;
                after(this,'tipDelay',560,()=>this.tip(s,b));
            });
            press(b,content,b);
        }
        card.connect('captured-event',(_a,e)=>{
            if(e.type()===Clutter.EventType.BUTTON_PRESS&&e.get_button()===3){
                this.open({monitor:s.m},s.nodes.options.b);return stop;
            }
            return go;
        });
        this.sync();
        Main.layoutManager.addChrome(card,{affectsStruts:false,trackFullscreen:true});
        this.reveal(s);
    }
    sync(){
        const s=this.bar;if(!s)return;
        const current=status(this.layouts);
        for(const [id,node] of Object.entries(s.nodes)){
            const [kind,label,enabled]=current[id];
            const {b,content}=node;
            b.accessible_name=label;
            b.opacity=enabled?255:100;
            if(node.kind===kind)continue;
            const before=node.pic;
            const size=Math.min(s.d.pitch-5,20);
            const pic=glyph(kind,size,true);
            if(pic instanceof St.Label)pic.set_style('font-size:'+Math.min(size,kind.length>1?14:19)+'px;');
            content.add_child(pic);
            node.kind=kind;node.pic=pic;
            before?.destroy();
        }
    }
    tipOff(){
        cancel(this,'tipDelay');
        if(this.bar)this.bar.hover=null;
        this.hint?.destroy();this.hint=null;
    }
    tip(s,b){
        if(this.menu||this.drag||this.bar!==s||!b.hover||blocked())return;
        const {a,f}=s;
        const t=this.hint=new St.Label({text:b.accessible_name,style_class:'it-tip'});
        Main.uiGroup.add_child(t);
        const [x,y]=b.get_transformed_position();
        const w=t.get_preferred_width(-1)[1],h=t.get_preferred_height(w)[1];
        t.set_position(Math.round(clamp(x+(b.width-w)/2,a.x+4,a.x+a.width-w-4)),
            Math.round(y-h-7*f>=a.y?y-h-7*f:y+b.height+7*f));
        if(St.Settings.get().enable_animations&&!prefersReducedMotion()){
            t.opacity=0;t.ease({opacity:255,duration:83,mode:Clutter.AnimationMode.LINEAR});
        }
    }
    dragStart(s,e){
        this.tipOff();this.dragEnd(false);
        // Hand off a still-opening card at its painted location on grab.
        if(s.card.get_transition('translation-y')){
            const y=Math.round(s.card.y+s.card.translation_y);
            s.card.remove_transition('translation-y');
            s.card.translation_y=0;
            s.card.y=y;
        }
        const [x,y]=e.get_coords();
        // Follow only the initiating pointer or touch. A stage grab would
        // also take keyboard focus and commit unfinished Pinyin as raw text.
        const seq=e.get_event_sequence(),E=Clutter.EventType;
        const d=this.drag={s,dx:x-s.card.x,dy:y-s.card.y,start:[s.card.x,s.card.y]};
        d.event=global.stage.connect('captured-event',(_actor,ev)=>{
            if(ev.get_event_sequence()!==seq)return go;
            const t=ev.type();
            if(t===E.MOTION||t===E.TOUCH_UPDATE)return this.dragMove(s,...ev.get_coords());
            if((t===E.BUTTON_RELEASE&&ev.get_button()===1)||t===E.TOUCH_END||t===E.TOUCH_CANCEL){
                this.dragEnd(t!==E.TOUCH_CANCEL);return stop;
            }
            return go;
        });
        if(!seq)d.watch=GLib.timeout_add(GLib.PRIORITY_DEFAULT,40,()=>{
            // Also handle a release outside Shell's input region.
            const [px,py,mods]=global.get_pointer();
            if(!(mods&Clutter.ModifierType.BUTTON1_MASK)){
                d.watch=0;this.dragEnd(true);return GLib.SOURCE_REMOVE;
            }
            if(!d.last||d.last[0]!==px||d.last[1]!==py)this.dragMove(s,px,py);
            return GLib.SOURCE_CONTINUE;
        });
    }
    dragMove(s,x,y){
        if(!this.drag)return go;
        const {dx,dy}=this.drag;
        this.drag.last=[x,y];
        const m=Main.layoutManager.monitors.find(t=>x>=t.x&&x<t.x+t.width&&y>=t.y&&y<t.y+t.height)??s.m;
        const a=this.b.behavior.area(m.index),g=s.f*s.d.gap;
        if(a.width<s.card.width+2*g||a.height<s.card.height+2*g||m.inFullscreen)return stop;
        s.card.set_position(Math.round(clamp(x-dx,a.x+g,a.x+a.width-s.card.width-g)),
            Math.round(clamp(y-dy,a.y+g,a.y+a.height-s.card.height-g)));
        if(Math.hypot(s.card.x-this.drag.start[0],s.card.y-this.drag.start[1])>4)s.tapped=0;
        Object.assign(this.drag,{m,a});return stop;
    }
    dragEnd(save){
        if(!this.drag)return;
        const {s,m,a,start,event,watch}=this.drag;this.drag=null;
        global.stage.disconnect(event);
        if(watch)GLib.Source.remove(watch);
        if(m&&save){
            const g=s.f*s.d.gap;
            const dx=Math.max(1,a.width-s.card.width-2*g),dy=Math.max(1,a.height-s.card.height-2*g);
            this.settings.set_value(pos,new GLib.Variant('(idd)',[m.index,
                clamp((s.card.x-a.x-g)/dx,0,1),clamp((s.card.y-a.y-g)/dy,0,1)]));
        }else s.card.set_position(...start);
    }
    hideBar(now=false){
        if(now)this.clearExit('bar');
        this.barPending=null;this.tipOff();this.dragEnd(false);
        const s=this.bar;if(!s)return;
        this.bar=null;
        Main.layoutManager.removeChrome(s.card);
        if(now){s.card.destroy();return;}
        this.retire(s);
    }
    // A quick reopen continues from the outgoing card's offset. Keep menu
    // and toolbar independent; neither may leave a duplicate in uiGroup.
    clearExit(kind){
        const old=this.out.get(kind);
        if(!old)return undefined;
        const y=old.translation_y;
        this.out.delete(kind);
        old.remove_all_transitions();
        old.destroy();
        return y;
    }
    reveal({kind,card,f}){
        card.translation_y=this.clearExit(kind)??10*f;
        move(card,{translation_y:0,duration:250},enter);
    }
    retire({kind,card:actor,f}){
        actor.reactive=false;
        for(const c of actor.get_children())c.reactive=false;
        if(!actor.get_parent())Main.uiGroup.add_child(actor);
        this.out.set(kind,actor);
        move(actor,{translation_y:10*f,duration:167,onComplete:()=>{
            if(this.out.get(kind)!==actor)return;
            this.out.delete(kind);actor.destroy();
        }},leave);
    }
    popup(s,d){
        this.menu=s;
        const {f,a}=s;
        const root=s.root=new St.Widget({reactive:true,can_focus:true,width:global.stage.width,height:global.stage.height});
        const card=s.card=new St.Widget({reactive:true,x:a.x+d.x*f,y:a.y+d.y*f,width:d.w*f,height:d.h*f});
        root.add_child(card);
        Main.uiGroup.add_child(root);
        place(card,new St.Widget({style_class:'it-menu'}),0,0,d.w,d.h,f);
        const current=status(this.layouts);
        const visible=this.settings.get_boolean(show);
        for(const y of d.separators)place(card,new St.Widget({style_class:'it-rule'}),1,y,d.w-2,1,f);
        s.buttons={};s.items=[];
        for(const r of d.rows){
            const [icon,state,enabled]=current[r.id];
            const body=new St.Widget({width:(d.w-10)*f,height:d.row*f});
            const text=r.id==='toolbar'&&visible?'隐藏输入法工具栏':r.text;
            const b=place(card,new St.Button({child:body,style_class:'it-row',track_hover:true,
                reactive:enabled,accessible_name:text+(!enabled?'，请先切到拼音':state===text||r.id==='toolbar'?'':'，'+state)}),
                5,r.y,d.w-10,d.row,f);
            s.buttons[r.id]=b;
            if(!enabled)b.opacity=103;
            const hint=r.hint&&d.w>=280?r.hint:'';
            const size=Math.min(18,d.row-2);
            place(body,bin(glyph(r.id==='toolbar'&&visible?'tick':icon,size)),4,0,33,d.row,f);
            const title=new St.Label({text,style_class:'it-title',x_align:Clutter.ActorAlign.START,y_align:C});
            const slot=place(body,new St.Bin({child:title}),42,0,d.w-59,d.row,f);
            let available=d.w-59;
            if(hint){
                const k=new St.Label({text:hint,style_class:'it-key',y_align:C});
                k.x_align=Clutter.ActorAlign.END;
                const hintSlot=place(body,new St.Bin({child:k}),0,0,98,d.row,f);
                const kw=Math.ceil(k.get_preferred_width(-1)[1]/f);
                hintSlot.set_width(kw*f);
                hintSlot.set_x((d.w-25-kw)*f);
                available=d.w-80-kw;
            }
            slot.set_width(Math.min(available*f,Math.ceil(title.get_preferred_width(-1)[1])));
            if(!enabled)continue;
            s.items.push(b);
            b.connect('clicked',()=>this.run(r.id));
            b.connect('notify::hover',()=>{if(b.hover)this.mark(s,b,false);});
        }
        s.grab=Main.pushModal(root,{actionMode:Shell.ActionMode.POPUP});
        if(!s.grab){this.close(true);return;}
        root.connect('captured-event',(_r,e)=>{
            const t=e.type();
            if(t===Clutter.EventType.BUTTON_PRESS||t===Clutter.EventType.TOUCH_BEGIN){
                const hit=global.stage.get_event_actor(e);
                if(!hit||!card.contains(hit)){this.close();return stop;}
            }
            if(t!==Clutter.EventType.KEY_PRESS)return go;
            const k=e.get_key_symbol(),items=s.items,n=items.length;
            let i=items.indexOf(s.active);
            if(k===Clutter.KEY_Escape){this.close();return stop;}
            if([Clutter.KEY_Return,Clutter.KEY_KP_Enter,Clutter.KEY_space].includes(k)){
                if(i>=0)s.active.emit('clicked',1);
                return stop;
            }
            if(k===Clutter.KEY_Home)i=0;
            else if(k===Clutter.KEY_End)i=n-1;
            else if(k===Clutter.KEY_Up||k===Clutter.KEY_ISO_Left_Tab)i=i<=0?n-1:i-1;
            else if(k===Clutter.KEY_Down||k===Clutter.KEY_Tab)i=(i+1)%n;
            else return stop;
            this.mark(s,items[i],true);return stop;
        });
        root.grab_key_focus();
        this.reveal(s);
    }
    mark(s,b,key){
        if(this.menu!==s)return;
        s.active?.remove_style_pseudo_class('focus');
        s.active=b;
        if(key)b.add_style_pseudo_class('focus');
        s.root.accessible_name=b.accessible_name;
    }
    run(id){
        if(this.b.stopped||blocked())return;
        const menu=this.menu;
        const m=menu?.m??this.bar?.m;
        if(menu)this.close();
        if(id==='toolbar'){
            const on=this.settings.get_boolean(show);
            if(!on&&!this.settings.get_user_value(pos))
                this.settings.set_value(pos,new GLib.Variant('(idd)',[m.index,1,1]));
            this.settings.set_boolean(show,!on);
        }else if(id==='settings')this.layouts.settings();
        else if(id==='options')this.open({monitor:m},this.bar.nodes.options.b);
        else{
            const source=menu?menu.source:global.display.focus_window;
            const commit=()=>{
                if(this.b.stopped||blocked()||source!==global.display.focus_window)return;
                if(id==='emoji'){this.b.express.open(0);return;}
                if(id==='mode'){
                    this.call('Toggle').then(()=>{if(!this.b.stopped)this.b.language();})
                        .catch(e=>{if(!this.b.stopped)Main.notifyError('无法切换输入法',e.message);});
                    return;
                }
                const key=properties[id];
                if(key&&status(this.layouts)[id][2])panel()?.triggerProperty('/Fcitx/'+key);
            };
            if(menu)after(this,'commitDelay',45,commit);
            else commit();
        }
    }
    close(now=false){
        if(now)this.clearExit('menu');
        this.menuPending=null;
        const s=this.menu;if(!s)return;
        this.menu=null;
        if(s.grab)Main.popModal(s.grab);
        if(now)s.root.destroy();
        else{
            s.root.remove_child(s.card);s.root.destroy();
            this.retire(s);
        }
    }
    destroy(){
        this.close(true);this.hideBar(true);
        for(const timer of ['rebuild','commitDelay','tipDelay'])cancel(this,timer);
        for(const fn of this.undo)fn();
    }
}
