// Keep GNOME's original menu objects, focus grabs, actions and switch bindings.
// The details page covers the tile grid instead of pushing it off short screens.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {move,press} from '../ui/motion.js';
import {graphic} from '../devices/frame.js';
import {outCurve,inCurve} from '../start/startDeck.js';
import {quickFrame} from './quickFrame.js';

import {quiet} from '../bar/taskCycle.js';
import {wirelessPage,radioTheme} from '../radio/page.js';

const Proto=PopupMenu.PopupMenuBase.prototype;
// Shell 50 keeps the state transition in QuickToggleMenu itself. Its native
// height animation would fight our page slide, so only mirror the state here.
function setPageOpen(sub,open,opts){
    const method=open?Proto.open:Proto.close;
    if(method)return method.call(sub,opts);
    if(sub.isOpen===open)return false;
    if(open)sub.actor.show();
    sub.isOpen=open;
    sub.emit('open-state-changed',open);
    return true;
}
const C=Clutter.ActorAlign.CENTER;
const animations=opts=>opts?.animate!==false&&!quiet();
function patch(obj,method,replacement,undo){
    const desc=Object.getOwnPropertyDescriptor(obj,method);
    obj[method]=replacement;
    undo.push(()=>{
        if(obj[method]!==replacement)return;
        if(desc)Object.defineProperty(obj,method,desc);
        else delete obj[method];
    });
}

export function quickPages(menu,f,monitor,restore){
    const grid=menu._grid,overlay=menu._overlay;
    const spacer=grid.layout_manager._overlay;
    const reserve=spacer?.get_constraints().find(c=>c.source===overlay&&c.coordinate===Clutter.BindCoordinate.HEIGHT);
    if(!reserve)return;
    radioTheme(restore);
    let showing=null;
    const known=new Map(),undo=[];
    const frame=quickFrame(menu,f,monitor,reserve,undo);
    const {home}=frame;
    const dim=menu._setDimmed;
    patch(menu,'_setDimmed',function(value){
        if(!showing)return dim.call(this,value);
    },undo);
    function track(actor){
        const sub=actor._delegate;
        const anchor=actor.get_constraints().find(c=>c.source===sub?.sourceActor&&c.coordinate===Clutter.BindCoordinate.Y);
        if(!anchor||!sub?.box||!sub._header||known.has(actor)||sub.isOpen||
            !(sub instanceof PopupMenu.PopupMenuBase)||sub.box.get_parent()!==actor)return;
        const saved=[];
        let page=null;
        let token=0;
        function stop(){
            token++;
            for(const a of [home,actor])a.remove_transition('translation-x');
        }
        function rest(){
            stop();
            home.opacity=255;home.translation_x=0;
            actor.opacity=255;actor.translation_x=0;
        }
        // Use the same two-stage FromRight transition as Start. Only one
        // body paints at a time. On reversal keep its current translation.
        function slide(back,opts){
            stop();
            const revision=token;
            const from=back?actor:home,to=back?home:actor;
            // Opacity alone does not exclude Clutter descendants from picking.
            // Never allow the *invisible* page to pair or toggle a device.
            const shield=page.shield,clip=shield.get_parent();
            clip.set_child_above_sibling(shield,null);
            const done=()=>{
                if(revision!==token)return;
                from.opacity=0;
                to.opacity=255;to.translation_x=0;
                if(back)finish();
                else clip.set_child_above_sibling(shield,home);
            };
            if(!animations(opts)){done();return;}
            const arrive=()=>{
                if(revision!==token)return;
                if(!to.opacity){
                    from.opacity=0;
                    to.translation_x=(back?-150:200)*f;
                    to.opacity=255;
                }
                if(!back)clip.set_child_above_sibling(shield,home);
                move(to,{translation_x:0,duration:300,onComplete:done},inCurve);
            };
            if(to.opacity)arrive();
            else move(from,{translation_x:(back?200:-150)*f,duration:150,
                onComplete:arrive},outCurve);
        }
        function finish(){
            if(!page)return;
            const p=page;
            page=null;
            if(showing===p)showing=null;
            if(p.focus)global.stage.disconnect(p.focus);
            p.shield.destroy();
            rest();
            actor.hide();
            actor.height=0;
            p.radio?.cleanup();
            if(!p.radio)p.body.set_child(null);
            actor.add_child(sub.box);
            if(!p.radio)sub.box.remove_style_class_name('wm-list');
            if(p.moved){
                p.head.remove_child(sub._header);
                sub._headerIcon.visible=p.icon;
                sub.box.insert_child_at_index(sub._header,0);
            }
            p.surface.destroy();
            actor.remove_style_class_name('wm-details');
            anchor.enabled=p.follow;

            sub.emit('menu-closed');
        }
        function make(){
            const follow=anchor.enabled;
            anchor.enabled=false;
            actor.height=frame.height;
            actor.opacity=0;
            // Block click-through to the outgoing page until it is gone.
            const shield=new St.Widget({x:0,y:0,width:358*f,height:frame.height,reactive:true});
            home.get_parent().insert_child_above(shield,home);
            const radio=wirelessPage(menu,sub,frame,f);
            if(radio){
                actor.remove_child(sub.box);
                actor.add_style_class_name('wm-details');
                actor.add_child(radio.surface);
                radio.sync(true);
                return {surface:radio.surface,radio,follow,shield,finish,sub,slide};
            }
            const surface=new St.BoxLayout({orientation:Clutter.Orientation.VERTICAL,
                style_class:'wm-detail-surface',style:'padding:19px 19px 7px;',clip_to_allocation:true,x_expand:true,y_expand:true});
            const head=new St.BoxLayout({style_class:'wm-heading',x_expand:true});
            const arrow=graphic('back',16*f);
            const back=new St.Button({child:arrow,style_class:'wm-button wm-return',can_focus:true,
                accessible_name:'返回快捷设置',y_align:C});
            head.add_child(back);
            press(back,arrow,back);
            back.connect('clicked',()=>sub.close());
            const moved=sub._header.visible&&sub._header.get_parent()===sub.box;
            const icon=sub._headerIcon.visible;
            if(moved){
                sub.box.remove_child(sub._header);
                sub._headerIcon.hide();
                head.add_child(sub._header);
            }else{
                head.add_child(new St.Label({text:sub.sourceActor.title??'快捷设置',style_class:'title',y_align:C}));
            }
            const body=new St.ScrollView({style_class:'wm-scroller',overlay_scrollbars:true,x_expand:true,y_expand:true});
            body.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
            actor.remove_child(sub.box);
            sub.box.add_style_class_name('wm-list');
            body.set_child(sub.box);
            surface.add_child(head);
            surface.add_child(body);
            actor.add_style_class_name('wm-details');
            actor.add_child(surface);
            const focus=global.stage.connect('notify::key-focus',()=>{
                const target=global.stage.get_key_focus();
                if(target&&sub.box.contains(target)&&target.mapped)
                    ensureActorVisibleInScrollView(body,target);
            });
            surface.connect('captured-event',(_a,e)=>{
                if(e.type()===Clutter.EventType.KEY_PRESS&&e.get_key_symbol()===Clutter.KEY_BackSpace){
                    sub.close();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            return {surface,head,back,body,icon,moved,focus,follow,shield,finish,sub,slide};
        }
        const originalOpen=sub.open,originalClose=sub.close;
        patch(sub,'open',function(opts={}){
            if(sub.isOpen||sub.isEmpty())return false;
            if(!menu.isOpen||!grid.mapped||grid.height<80*f)return originalOpen.call(sub,opts);
            if(page){
                if(!setPageOpen(sub,true,opts))return false;
                page.radio?.mount();
                slide(false,opts);
                return true;
            }
            if(showing){
                if(showing.sub.isOpen)showing.sub.close({animate:false});
                showing?.finish();
            }
            rest();
            page=showing=make();
            if(!setPageOpen(sub,true,opts)){finish();return false;}
            page.radio?.mount();
            slide(false,opts);
            return true;
        },saved);
        patch(sub,'close',function(opts={}){
            if(!page)return originalClose.call(sub,opts);
            if(!sub.isOpen)return false;
            if(!setPageOpen(sub,false,opts))return false;
            page.radio?.closing();
            if(!menu.isOpen)finish();
            else slide(true,opts);
            return true;
        },saved);
        known.set(actor,()=>{
            if(page&&sub.isOpen)sub.close({animate:false});
            finish();
            saved.reverse().forEach(f=>f());
        });
    }
    const reduced=()=>{
        if(showing&&quiet())showing.slide(!showing.sub.isOpen,{animate:false});
    };
    const settings=St.Settings.get();
    const ids=['notify::enable-animations','notify::reduced-motion'].map(key=>settings.connect(key,reduced));
    undo.push(()=>ids.forEach(id=>settings.disconnect(id)));
    const closed=menu.connect('menu-closed',()=>showing?.finish());
    undo.push(()=>menu.disconnect(closed));
    overlay.get_children().forEach(track);
    const added=overlay.connect('child-added',(_a,b)=>track(b));
    const removed=overlay.connect('child-removed',(_a,b)=>{
        const clear=known.get(b);
        known.delete(b);
        if(clear)clear();
    });
    restore.push(()=>{
        overlay.disconnect(added);
        overlay.disconnect(removed);
        for(const clean of known.values())clean();
        known.clear();
        undo.reverse().forEach(fn=>fn());
    });
}
