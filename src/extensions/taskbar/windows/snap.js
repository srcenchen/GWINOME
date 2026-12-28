import {prefersReducedMotion} from '../ui/accessibility.js';
// Rust owns the work-area subdivisions, picker positions and thumbnail packing.
// Keep all Meta.Window references and live surfaces in the compositor.
import Graphene from 'gi://Graphene';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {maximizeSlot,maximizeCenter} from './windowPolicy.js';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,enter,standard,slide,settle} from '../ui/motion.js';

const K=Clutter, E=Clutter.EventType, C=Clutter.ActorAlign.CENTER;
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const rect=r=>[r.x,r.y,r.width,r.height];
const frame=w=>rect(w.get_frame_rect());
const id=w=>w.get_stable_sequence();
const valid=w=>w?.get_compositor_private()?.get_parent()!=null;
const eligible=w=>valid(w)&&w.get_window_type()===Meta.WindowType.NORMAL&&!w.skip_taskbar&&
    !w.is_fullscreen()&&(w.is_maximized()||(w.allows_resize()&&w.allows_move()))&&!w.is_attached_dialog();
const inside=([a,b,w,h],x,y)=>x>=a&&x<a+w&&y>=b&&y<b+h;
const fit=(w,b)=>{
    if(!eligible(w))return false;
    const [known,mw,mh]=w.get_min_size();
    return !known||(mw<=b[2]&&mh<=b[3]);
};
const bounds=n=>rect(Main.layoutManager.getWorkAreaForMonitor(n));
const same=(a,b,d=1)=>a.every((v,i)=>Math.abs(v-b[i])<=d);
const widget=(style_class,[x,y,width,height],props={})=>new St.Widget({style_class,x,y,width,height,...props});
function stop(s,k){
    if(s[k])GLib.source_remove(s[k]);
    s[k]=0;
}
function delay(s,k,ms,fn){
    stop(s,k);
    s[k]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        s[k]=0;fn();return GLib.SOURCE_REMOVE;
    });
}
function digit(key){
    if(key>=K.KEY_1&&key<=K.KEY_9)return key-K.KEY_1;
    if(key>=K.KEY_KP_1&&key<=K.KEY_KP_9)return key-K.KEY_KP_1;
    return -1;
}
export class Snap {
    constructor(bridge){
        this.bridge=bridge;
        this.seq=0;
        this.hooks=[];
        this.restores=new WeakMap();
        this.arrows=new WeakMap();
        this.bindings();
        this.groups=new Set();
        this.gliding=new Map();
        this.queued=new Map();
        const watch=(o,s,fn)=>{const h=o.connect(s,fn);this.hooks.push(()=>o.disconnect(h));};
        const prefs=new Gio.Settings({schema_id:'org.gnome.desktop.wm.preferences'});
        const updateSlot=()=>{this.slot=maximizeSlot(prefs.get_string('button-layout'));};
        watch(prefs,'changed::button-layout',updateSlot);
        updateSlot();
        watch(global.display,'grab-op-begin',(_d,w,op)=>this.beginDrag(w,op));
        watch(global.display,'grab-op-end',(_d,w,op)=>this.endDrag(w,op));
        watch(global.display,'in-fullscreen-changed',()=>this.cancel());
        watch(global.workspace_manager,'active-workspace-changed',()=>this.cancel());
        watch(Main.layoutManager,'system-modal-opened',()=>this.cancel());
        watch(Main.overview,'showing',()=>this.cancel());
        watch(global.display,'notify::focus-window',()=>{
            const s=this.session;
            if(s?.mode==='hover'&&s.win!==global.display.focus_window)this.close();
            this.removeDivider();this.clearHover();
        });
        // Surface motion bypasses stage.captured-event on Wayland. No polling
        // while idle. Coalesce high-frequency mouse events during a drag.
        watch(global.backend.get_cursor_tracker(),'position-invalidated',()=>this.motion());
        const h=global.window_manager.connect_after('show-tile-preview',(_wm,w)=>{
            if(this.drag?.win===w&&this.session?.preview?.visible)Main.wm._tilePreview?.close();
        });
        this.hooks.push(()=>global.window_manager.disconnect(h));
    }
    normal(){
        return !Main.overview.visible&&!Main.sessionMode.isLocked&&!this.bridge.stopped&&
            !this.bridge.owner._modal&&!this.bridge.owner.switcher?.session&&
            !this.bridge.context?.isOpen&&Main.actionMode===Shell.ActionMode.NORMAL;
    }
    clearHover(){
        stop(this,'intent');this.hoverWin=null;
    }
    caption(w,x,y){
        if(!w||!this.slot)return false;
        const r=w.get_frame_rect(),f=scale(),slot=this.slot;
        // Limit hover to the interior of the shared caption button. Never
        // intercept presses, client-defined popovers or non-resizable windows.
        const center=maximizeCenter(slot,r.x,r.width,f);
        if(center===null||y<r.y+4*f||y>=r.y+30*f||Math.abs(x-center)>=20*f)return false;
        return eligible(w)&&!w.minimized&&w.can_maximize()&&w.can_close();
    }
    motion(){
        const [x,y,state]=global.get_pointer();
        const s=this.session;
        if(this.drag){
            this.updateDrag(x,y);
            return;
        }
        if(s?.mode==='hover'){
            // A pointer can leave the caption while Rust is still computing
            // the layout. Discard its serial before the reply can show UI.
            if(!s.picker){
                if(!this.caption(s.win,x,y)||!this.normal()||(state&K.ModifierType.BUTTON1_MASK)){
                    this.close();
                    this.suppress=null;
                }
                return;
            }
            if(this.caption(s.win,x,y)||inside([s.picker.x-5,s.picker.y-12,s.picker.width+10,s.picker.height+17],x,y)){
                stop(s,'linger');
            }else if(!s.linger)delay(s,'linger',222,()=>this.close());
            return;
        }
        if(s||!this.normal()||(state&K.ModifierType.BUTTON1_MASK)){
            this.removeDivider();return;
        }
        if((this.groups.size||this.divider)&&this.separator(x,y))return;
        const win=global.display.focus_window;
        if(!this.caption(win,x,y)){
            this.clearHover();this.suppress=null;return;
        }
        if(this.hoverWin===win||win===this.suppress)return;
        this.hoverWin=win;
        delay(this,'intent',495,()=>{
            this.hoverWin=null;
            const [px,py,mask]=global.get_pointer();
            if(!this.normal()||this.session||this.drag||global.display.focus_window!==win||
                (mask&K.ModifierType.BUTTON1_MASK)||!this.caption(win,px,py))return;
            this.request(win,'hover');
        });
    }
    request(win=global.display.focus_window,mode='keys',monitor=win?.get_monitor(),choice=null){
        if(!eligible(win)||!Main.layoutManager.monitors[monitor])return;
        this.removeDivider();this.clearHover();
        this.close();
        this.bridge.thumbnails.hide(true);
        const s={win,mode,monitor,choice,serial:++this.seq,f:scale(),selected:-1,layout:-1};
        this.session=s;
        this.bridge.send({type:'snap',window:id(win),monitor,serial:s.serial,area:bounds(monitor),
            scale:s.f,bar:mode==='drag'});
        delay(s,'deadline',850,()=>this.close());
    }
    receive(data){
        const s=this.session;
        if(!s||data.serial!==s.serial)return;
        stop(s,'deadline');
        const {win,f,mode}=s;
        if(!valid(win)||!same(data.area,bounds(s.monitor))||
            (mode!=='drag'&&win!==global.display.focus_window)){this.close();return;}
        if(mode==='hover'){
            const [px,py,buttons]=global.get_pointer();
            if(!this.normal()||(buttons&K.ModifierType.BUTTON1_MASK)||!this.caption(win,px,py)){
                this.close();return;
            }
        }
        s.data=data;
        s.entries=data.snap.map(([box,target,layout,n])=>({box,target,layout,n,ok:fit(win,target)}));
        if(mode==='arrow'){
            const z=s.entries.find(e=>e.layout===s.choice[0]&&e.n===s.choice[1]);
            if(z?.ok)this.commit(s,z);
            else this.close();
            return;
        }
        // Dragging only needs the live edge/corner outline. Never construct
        // or map a layout picker during a native window move.
        s.preview=new St.Widget({style_class:'flow-zone-preview',visible:false});
        const layer=s.layer=widget('',[0,0,global.stage.width,global.stage.height]);
        Main.uiGroup.add_child(layer);
        win.connectObject('unmanaged',()=>this.close(),layer);
        if(mode==='keys')this.backdrop(s);
        layer.add_child(s.preview);
        if(mode==='drag'){
            this.updateDrag(...global.get_pointer());
            return;
        }
        const [ax,ay,aw,ah]=data.area;
        const [W,H]=data.size.map(v=>v*f);
        const [wx,wy,ww]=frame(win);
        const center=maximizeCenter(this.slot,wx,ww,f)??(wx+ww/2);
        const x=Math.max(ax+6*f,Math.min(ax+aw-W-8*f,center-W/2));
        const y=Math.max(ay+4*f,Math.min(ay+ah-H-8*f,wy+35*f));
        const picker=s.picker=widget('flow-snap',[Math.round(x),Math.round(y),W,H],{reactive:true});
        if(mode==='keys')layer.add_child(picker);
        else{
            Main.layoutManager.addChrome(picker,{trackFullscreen:true});
            this.reserveEscape(s);
        }
        win.connectObject('size-changed',()=>this.close(),'position-changed',()=>this.close(),layer);
        for(const [i,z] of s.entries.entries()){
            const [x,y,w,h]=z.box;
            const b=z.button=new St.Button({x:x*f,y:y*f,width:w*f,height:h*f,
                reactive:z.ok,can_focus:z.ok,track_hover:true,
                style_class:'flow-zone',accessible_name:'布局 '+(z.layout+1)+'，区域 '+(z.n+1)});
            if(!z.ok)b.add_style_class_name('sn-unavailable');
            if(z.ok){
                b.connect('notify::hover',()=>{
                    if(!b.hover&&s.selected===i)this.highlight(s,-1);
                    if(b.hover)this.highlight(s,i);
                });
                b.connect('clicked',()=>this.commit(s,z));
            }
            picker.add_child(b);
        }
        if(mode==='keys'){
            this.badges(s);
            this.grab(s,e=>this.key(s,e));
        }
        picker.translation_y=-9*f;picker.opacity=0;
        move(picker,{translation_y:0,opacity:255,duration:250},settle);
    }
    reserveEscape(s){
        const aid=global.display.grab_accelerator('Escape',Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
        if(aid===Meta.KeyBindingAction.NONE)return;
        const name=Meta.external_binding_name_for_action(aid);
        Main.wm.allowKeybinding(name,Shell.ActionMode.NORMAL);
        const h=global.display.connect('accelerator-activated',(_d,n)=>{if(n===aid)this.close();});
        s.release=()=>{
            global.display.disconnect(h);global.display.ungrab_accelerator(aid);
            Main.wm.allowKeybinding(name,Shell.ActionMode.NONE);
            delete Main.wm._allowedKeybindings[name];
        };
    }
    backdrop(s){
        const blank=new St.Button({width:s.layer.width,height:s.layer.height,reactive:true});
        blank.connect('clicked',()=>this.close());
        s.layer.add_child(blank);
    }
    grab(s,key){
        s.layer.reactive=true;
        s.grab=Main.pushModal(s.layer,{actionMode:Shell.ActionMode.POPUP});
        s.layer.connect('captured-event',(_a,e)=>{
            if(e.type()===E.KEY_PRESS){
                if(e.get_key_symbol()===K.KEY_Escape)this.close();
                else key(e);
                return K.EVENT_STOP;
            }
            return K.EVENT_PROPAGATE;
        });
    }
    badges(s){
        const f=s.f;
        s.numbers?.destroy();
        const p=s.numbers=widget('',[0,0,s.picker.width,s.picker.height]);
        s.picker.add_child(p);
        const mini=(box,n)=>{
            const [x,y,w,h]=box;
            const badge=new St.Bin({style_class:'sn-number',width:22*f,height:22*f,
                child:new St.Label({text:String(n+1),x_align:C,y_align:C})});
            badge.set_position(Math.round((x+w/2-11)*f),Math.round((y+h/2-11)*f));
            p.add_child(badge);
        };
        if(s.layout<0)s.data.layouts.forEach(mini);
        else for(const z of s.entries)if(z.layout===s.layout&&z.ok)mini(z.box,z.n);
        for(const z of s.entries)z.button.opacity=s.layout<0||s.layout===z.layout?255:110;
        p.opacity=0;move(p,{opacity:255,duration:83},settle);
    }
    key(s,e){
        const k=e.get_key_symbol(),n=digit(k);
        if(n>=0){
            if(s.layout<0){
                if(s.entries.some(z=>z.layout===n&&z.ok)){
                    s.layout=n;this.highlight(s,-1);this.badges(s);
                }
            }else{
                const z=s.entries.find(z=>z.layout===s.layout&&z.n===n&&z.ok);
                if(z)this.commit(s,z);
            }
            return;
        }
        if(k===K.KEY_BackSpace){s.layout=-1;this.badges(s);this.highlight(s,-1);return;}
        const choices=s.entries.map((z,i)=>({...z,i})).filter(z=>z.ok&&(s.layout<0||s.layout===z.layout));
        if(!choices.length)return;
        if(k===K.KEY_Return||k===K.KEY_KP_Enter||k===K.KEY_space){
            const current=choices.find(z=>z.i===s.selected)??choices[0];
            this.commit(s,current);return;
        }
        const dx=k===K.KEY_Left?-1:k===K.KEY_Right?1:0;
        const dy=k===K.KEY_Up?-1:k===K.KEY_Down?1:0;
        const tab=k===K.KEY_Tab||k===K.KEY_ISO_Left_Tab;
        if(!dx&&!dy&&!tab)return;
        const cur=choices.findIndex(z=>z.i===s.selected);
        let idx=cur<0?0:cur;
        if(tab){
            const step=(e.get_state()&K.ModifierType.SHIFT_MASK)?-1:1;
            idx=cur<0?(step<0?choices.length-1:0):(cur+step+choices.length)%choices.length;
        }else if(cur>=0){
            const [x,y,w,h]=choices[cur].box;
            let best=Infinity;
            choices.forEach(({box:[a,b,c,d]},j)=>{
                const xx=a+c/2-x-w/2,yy=b+d/2-y-h/2;
                const ahead=xx*dx+yy*dy,side=Math.abs(xx*dy-yy*dx);
                const score=ahead+side*2;
                if(ahead>1&&score<best){idx=j;best=score;}
            });
        }
        this.highlight(s,choices[idx].i);
    }
    highlight(s,i){
        if(s!==this.session||s.selected===i)return;
        const old=s.entries[s.selected];
        old?.button?.remove_style_pseudo_class('selected');
        s.selected=i;
        const z=s.entries[i];
        if(!z){s.preview.hide();return;}
        z.button?.add_style_pseudo_class('selected');
        const [x,y,w,h]=z.target, f=s.f;
        const p=s.preview;
        if(!p.visible){
            p.set_position(x+13*f,y+13*f);
            p.set_size(w-26*f,h-26*f);
            p.opacity=0;p.show();
        }
        move(p,{x:x+4*f,y:y+4*f,width:w-8*f,height:h-8*f,opacity:255,duration:167},slide);
    }
    bindings(){
        // Keep the user's native shortcuts, including physical keyboard
        // layout and custom accelerators. Restore Mutter's handlers on exit.
        for(const [name,key] of [['toggle-tiled-left','left'],['toggle-tiled-right','right'],
            ['maximize','up'],['unmaximize','down']]){
            const handler=(_display,win,_event,binding)=>{
                win??=global.display.focus_window;
                if(!valid(win))return;
                const system=global.get_pointer()[2]&(K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK);
                if(!system&&(key==='up'||key==='down')){
                    if(key==='down')win.unmaximize();
                    else if(win.can_maximize())win.maximize();
                    return;
                }
                this.arrow(win,key);
            };
            if(Meta.keybindings_set_custom_handler(name,handler))
                this.hooks.push(()=>Meta.keybindings_set_custom_handler(name,null));
        }
    }
    remember(win,choice,target){
        this.arrows.set(win,{choice,target});
        this.bridge.owner.corners?.refresh(win);
    }
    isPlaced(win,r){
        const entry=this.arrows.get(win);
        return !!entry&&same(entry.target,rect(r),2);
    }
    canPlaceHalf(win,side){
        if(!eligible(win)||!Main.layoutManager.monitors[win.get_monitor()])return false;
        const [x,y,width,h]=bounds(win.get_monitor()),mid=Math.floor(width/2);
        return fit(win,side?[x+mid,y,width-mid,h]:[x,y,mid,h]);
    }
    arrow(win,key){
        if(!valid(win)||win.is_fullscreen())return;
        if(!eligible(win)){
            if(key==='down'&&win.can_minimize())win.minimize();
            else if(key==='up'&&win.can_maximize())win.maximize();
            return;
        }
        const last=this.arrows.get(win);
        const recent=this.session?.mode==='arrow'&&this.session.win===win?this.session.choice:
            last&&same(last.target,frame(win),2)?last.choice:null;
        const [layout,zone]=recent??[-1,-1];
        const side=zone%2;
        this.close();
        const request=(layout,n)=>this.request(win,'arrow',win.get_monitor(),[layout,n]);
        const restore=()=>{
            this.forget(win);
            this.arrows.delete(win);
            const saved=this.restores.get(win);
            if(saved?.maximized&&win.can_maximize())win.maximize();
            else if(saved&&fit(win,saved.rect))this.place(win,saved.rect);
            else win.unmaximize();
            this.restores.delete(win);
            this.bridge.owner.corners?.refresh(win);
        };
        if(key==='left'||key==='right'){
            const d=key==='left'?0:1;
            if(layout===4)request(4,(zone>=2?2:0)+d);
            else if(layout===0&&side!==d)restore();
            else request(0,d);
            return;
        }
        if(key==='up'){
            if(layout===0)request(4,side);
            else if(layout===4&&zone>=2)request(0,side);
            else if(win.can_maximize())win.maximize();
        }else{
            if(win.is_maximized()){win.unmaximize();return;}
            if(layout===0)request(4,side+2);
            else if(layout===4&&zone<2)request(0,side);
            else if(recent)restore();
            else if(win.can_minimize())win.minimize();
        }
    }
    removeDivider(){
        const d=this.divider;
        if(!d)return;
        this.divider=null;
        Main.layoutManager.removeChrome(d);
        d.destroy();
    }
    separator(x,y){
        const f=scale();
        const d=this.divider;
        if(d&&inside(rect(d),x,y))return true;
        this.removeDivider();
        const focused=global.display.focus_window;
        if(!focused||this.resize||this.bridge.thumbnails.popup)return false;
        for(const p of this.groups){
            for(const [i,w] of p.members){
                const a=p.slots[i];
                for(const axis of [0,1]){
                    const other=1-axis;
                    const pos=axis?y:x,across=axis?x:y;
                    const border=a[axis]+a[axis+2];
                    if(Math.abs(pos-border)>4*f||across<a[other]||across>a[other]+a[other+2])continue;
                    for(const [j,v] of p.members){
                        const b=p.slots[j];
                        if(w!==focused&&v!==focused||b[axis]!==border)continue;
                        const left=Math.max(a[other],b[other]),right=Math.min(a[other]+a[other+2],b[other]+b[other+2]);
                        if(across<left+12*f||across>right-12*f||right-left<68*f)continue;
                        if(!this.groupValid(p)||w.minimized||v.minimized||!same(frame(w),a,2)||!same(frame(v),b,2))return false;
                        // Never present a handle above an unrelated window.
                        const under=global.display.sort_windows_by_stacking(global.display.get_tab_list(Meta.TabList.NORMAL_ALL,
                            global.workspace_manager.get_active_workspace())).reverse();
                        const top=offset=>under.find(c=>!c.minimized&&inside(frame(c),axis?x:border+offset,axis?border+offset:y));
                        if(top(-6*f)!==w||top(6*f)!==v)return false;
                        const at=Math.round(Math.min(right-34*f,Math.max(left+34*f,across)));
                        const box=axis?[at-31*f,border-5*f,62*f,10*f]:[border-5*f,at-31*f,10*f,62*f];
                        const handle=this.divider=widget('sn-divider',box,{reactive:true,track_hover:true,
                            cursor_type:axis?K.CursorType.NS_RESIZE:K.CursorType.EW_RESIZE,accessible_name:'调整贴靠窗口大小'});
                        const mark=widget('sn-grip',axis?[13*f,3*f,36*f,4*f]:[3*f,13*f,4*f,36*f]);
                        handle.add_child(mark);
                        handle.connect('button-press-event',(_a,e)=>{
                            if(e.get_button()!==1||!valid(w))return K.EVENT_PROPAGATE;
                            const sprite=global.stage.get_context().get_backend().get_sprite(global.stage,e);
                            const [x,y]=e.get_coords();
                            const op=axis?Meta.GrabOp.RESIZING_S:Meta.GrabOp.RESIZING_E;
                            if(!w.begin_grab_op(op,sprite,e.get_time(),new Graphene.Point({x,y})))this.removeDivider();
                            return K.EVENT_STOP;
                        });
                        Main.layoutManager.addChrome(handle,{trackFullscreen:true});
                        handle.opacity=0;
                        move(handle,{opacity:255,duration:83},settle);
                        return true;
                    }
                }
            }
        }
        return false;
    }
    beginResize(win,op){
        const dirs=[Meta.GrabOp.RESIZING_N,Meta.GrabOp.RESIZING_S,Meta.GrabOp.RESIZING_E,Meta.GrabOp.RESIZING_W,
            Meta.GrabOp.RESIZING_NE,Meta.GrabOp.RESIZING_NW,Meta.GrabOp.RESIZING_SE,Meta.GrabOp.RESIZING_SW];
        if(!dirs.includes(op))return;
        const plan=[...this.groups].find(g=>[...g.members.values()].includes(win));
        if(!plan||!this.groupValid(plan)||![...plan.members].every(([i,w])=>same(plan.slots[i],frame(w),2)))return;
        const index=[...plan.members].find(([,w])=>w===win)[0];
        const resize=this.resize={win,plan,index,base:plan.slots.map(a=>a.slice())};
        const update=()=>{
            if(this.resize!==resize||resize.redraw)return;
            resize.redraw=GLib.timeout_add(GLib.PRIORITY_DEFAULT,16,()=>{
                resize.redraw=0;this.resizePeers(resize,false);return GLib.SOURCE_REMOVE;
            });
        };
        resize.hooks=['size-changed','position-changed'].map(n=>win.connect(n,update));
    }
    resizePeers(s,final){
        const {win,plan,index,base}=s;
        if(!this.groupValid(plan))return;
        const original=base[index],actual=frame(win);
        const result=base.map(a=>a.slice());
        for(let axis=0;axis<2;axis++){
            const end=axis+2;
            for(const far of [false,true]){
                const before=original[axis]+(far?original[end]:0);
                let after=actual[axis]+(far?actual[end]:0);
                if(before===after)continue;
                if(before===plan.area[axis]||before===plan.area[axis]+plan.area[end])continue;
                // Move both edges sharing a boundary. Clamp the separator at
                // the strictest minimum width/height of every touching window.
                for(const [i,b] of base.entries()){
                    const w=plan.members.get(i);
                    const size=w?w.get_min_size():[false];
                    const min=size[0]?size[axis+1]:1;
                    if(b[axis]===before)after=Math.min(after,b[axis]+b[end]-min);
                    if(b[axis]+b[end]===before)after=Math.max(after,b[axis]+min);
                }
                for(const [i,b] of base.entries()){
                    if(b[axis]===before){
                        result[i][axis]=after;
                        result[i][end]=b[end]-(after-before);
                    }else if(b[axis]+b[end]===before)result[i][end]=after-b[axis];
                }
            }
        }
        if(final&&!same(result[index],actual)){
            const clipped=result[index].some((v,i)=>v!==original[i]);
            if(!clipped){this.groups.delete(plan);return;}
        }
        for(const [i,w] of plan.members){
            if(i===index&&!final)continue;
            if(!same(result[i],frame(w),0)&&fit(w,result[i])){
                if(same(base[i],frame(w)))w.unmaximize();
                w.move_resize_frame(true,...result[i]);
            }
        }
        plan.slots=result;
        if(final)for(const [i,w] of plan.members)
            this.remember(w,[plan.layout,i],result[i]);
    }
    finishResize(apply){
        const s=this.resize;
        if(!s)return;
        this.resize=null;
        stop(s,'redraw');
        if(valid(s.win))s.hooks.forEach(h=>s.win.disconnect(h));
        if(apply){
            // The final Wayland configure may be acknowledged just after
            // grab-op-end. Read the committed size, never the pointer delta.
            delay(this,'settleResize',65,()=>this.resizePeers(s,true));
        }
    }
    beginDrag(win,op){
        this.cancel();
        if(!eligible(win))return;
        if(op!==Meta.GrabOp.MOVING){this.beginResize(win,op);return;}
        const [x,y]=global.get_pointer();
        this.drag={win,x,y,from:frame(win),maximized:win.is_maximized(),monitor:win.get_monitor(),primed:false};
        this.request(win,'drag',this.drag.monitor);
    }
    updateDrag(x,y){
        const drag=this.drag;
        if(!drag)return;
        const m=Main.layoutManager.monitors.find(m=>inside(rect(m),x,y));
        if(!m)return;
        if(m.index!==drag.monitor){
            drag.monitor=m.index;drag.primed=false;
            this.request(drag.win,'drag',m.index);return;
        }
        const s=this.session;
        if(!s?.entries||s.mode!=='drag')return;
        const {f}=s;
        if(!drag.primed){
            if(Math.hypot(x-drag.x,y-drag.y)<10*f)return;
            drag.primed=true;
        }
        const X=x-m.x,Y=y-m.y;
        const side=X<13*f?0:X>=m.width-13*f?1:-1;
        const corner=X<48*f?0:X>=m.width-48*f?1:-1;
        const bottom=m.height-Y<45*f;
        let i=-1;
        if(corner!==-1&&(Y<45*f||bottom)){
            i=s.entries.findIndex(z=>z.layout===4&&z.n===corner+(bottom?2:0));
        }else if(side!==-1){
            i=s.entries.findIndex(z=>z.layout===0&&z.n===side);
        }
        if(i>=0&&!s.entries[i].ok)i=-1;
        this.highlight(s,i);
        if(i>=0)Main.wm._tilePreview?.close();
    }
    endDrag(win,op){
        if(this.resize?.win===win){this.finishResize(true);return;}
        if(!this.drag||win!==this.drag.win)return;
        const [x,y,buttons]=global.get_pointer();
        this.updateDrag(x,y);
        const s=this.session,{monitor,from,maximized,primed}=this.drag;
        this.drag=null;
        // Releasing Escape while the physical mouse is still held cancels
        // Mutter's move. Never apply the last highlighted zone in that case.
        if((buttons&K.ModifierType.BUTTON1_MASK)||!s?.entries){this.close();return;}
        const z=s.entries[s.selected];
        const m=Main.layoutManager.monitors[monitor];
        const maximize=primed&&!z&&m&&inside(rect(m),x,y)&&y<=m.y+4*s.f;
        this.close();
        if(!z&&!maximize){
            if(!same(from,frame(win))){this.forget(win);this.arrows.delete(win);this.restores.delete(win);}
            return;
        }
        if(maximized||!this.restores.has(win))this.restores.set(win,{rect:from,maximized});
        // Let Mutter finish the native grab and native edge tiling before
        // switching a corner to a quarter or applying the chosen template.
        delay(this,'drop',42,()=>{
            if(!valid(win)||win!==global.display.focus_window||!this.normal())return;
            if(maximize){if(win.can_maximize())win.maximize();}
            else this.commit(s,z);
        });
    }
    glide(win,target){
        const actor=win.get_compositor_private();
        if(!actor||win.minimized||win.is_maximized()||Main.overview.visible||
            prefersReducedMotion())return;
        this.queued.get(win)?.();
        const r=win.get_frame_rect(),b=win.get_buffer_rect();
        const earlier=this.gliding.get(actor);
        const pending={};
        const clear=()=>{
            if(!this.queued.delete(win))return;
            stop(pending,'timeout');
            if(pending.event)global.stage.disconnect(pending.event);
        };
        this.queued.set(win,clear);
        // Wait for the client's real target allocation. Never hold a stale
        // texture or animate an intermediate Wayland buffer at the old size.
        pending.event=global.stage.connect('before-paint',()=>{
            if(!valid(win)||!actor.mapped||win.minimized||!this.normal()){clear();return;}
            const next=win.get_frame_rect(),buf=win.get_buffer_rect();
            if(!same(rect(next),target,1)||Math.abs(actor.width-buf.width)>1||Math.abs(actor.height-buf.height)>1)return;
            clear();
            // During a quick reversal let the in-flight transition run
            // until this exact paint, then start at its last visible frame.
            const retarget=!!earlier&&this.gliding.get(actor)===earlier;
            const start=retarget?
                [b.x+actor.translation_x+(r.x-b.x)*actor.scale_x,b.y+actor.translation_y+(r.y-b.y)*actor.scale_y,
                    r.width*actor.scale_x,r.height*actor.scale_y]:rect(r);
            if(retarget)this.stopGlide(actor);
            if(actor.__animationInfo||Main.wm._resizing.has(actor)||actor.get_transition('scale-x')||
               actor.scale_x!==1||actor.scale_y!==1||actor.translation_x||actor.translation_y)return;
            const sx=start[2]/next.width,sy=start[3]/next.height;
            actor.set_pivot_point(0,0);
            actor.set_scale(sx,sy);
            actor.translation_x=start[0]-next.x+(next.x-buf.x)*(1-sx);
            actor.translation_y=start[1]-next.y+(next.y-buf.y)*(1-sy);
            const token={};
            this.gliding.set(actor,token);
            move(actor,{scale_x:1,scale_y:1,translation_x:0,translation_y:0,duration:retarget?167:250,
                onStopped:()=>{if(this.gliding.get(actor)===token)this.gliding.delete(actor);}},slide);
        });
        delay(pending,'timeout',370,clear);
    }
    stopGlide(actor){
        if(!actor||!this.gliding.delete(actor))return;
        for(const key of ['scale-x','scale-y','translation-x','translation-y'])actor.remove_transition(key);
        actor.set_scale(1,1);
        actor.translation_x=0;actor.translation_y=0;
    }
    place(win,target,activate=true){
        if(!fit(win,target))return false;
        if(win.is_maximized()||!this.restores.has(win))
            this.restores.set(win,{rect:frame(win),maximized:win.is_maximized()});
        if(!same(frame(win),target))this.glide(win,target);
        if(win.minimized)win.unminimize();
        if(!same(frame(win),target)){
            // A half-tiled Mutter window reports is_maximized() == false,
            // yet move_resize_frame is constrained until it is untiled.
            win.unmaximize();
            win.move_resize_frame(true,...target);
        }
        if(activate)Main.activateWindow(win);
        return true;
    }
    commit(s,z){
        const {monitor,win}=s;
        this.close();
        if(!z?.ok||!valid(win)||!Main.layoutManager.monitors[monitor]||!same(bounds(monitor),s.data.area))return;
        this.forget(win);
        if(!this.place(win,z.target))return;
        const plan={monitor,area:s.data.area,slots:s.entries.filter(e=>e.layout===z.layout).map(e=>e.target),
            members:new Map([[z.n,win]]),layout:z.layout,first:win};
        this.remember(win,[z.layout,z.n],z.target);
        this.plan=plan;
        this.advance(plan);
    }
    candidates(plan){
        const used=new Set(plan.members.values());
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL,global.workspace_manager.get_active_workspace())
            .filter(w=>!used.has(w)&&eligible(w)&&w.get_monitor()===plan.monitor&&(!w.is_on_all_workspaces()||plan.monitor!==Main.layoutManager.primaryIndex)&&
                !w.get_transient_for()&&!w.is_above());
    }
    advance(plan){
        stop(this,'next');
        delay(this,'next',165,()=>{
            if(this.plan!==plan||!this.normal()||!valid(plan.first)||
                ![...plan.members.values()].includes(global.display.focus_window)){
                this.finish(plan);return;
            }
            if((global.get_pointer()[2]&(K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK))&&
               (plan.wait=(plan.wait??0)+1)<60){this.advance(plan);return;}
            const remaining=this.candidates(plan);
            let wins=[],slot;
            for(const [i,target] of plan.slots.entries()){
                if(plan.members.has(i))continue;
                wins=remaining.filter(w=>fit(w,target));
                if(wins.length){slot=i;break;}
            }
            if(!wins.length){this.finish(plan);return;}
            const [x,y,w,h]=plan.slots[slot],f=scale(),margin=8*f;
            const box=[x+margin,y+margin,w-2*margin,h-2*margin];
            const s=this.session={mode:'assist',serial:++this.seq,plan,slot,box,f,wins,hovered:-1,index:0,page:0};
            this.bridge.send({type:'assist',serial:s.serial,count:wins.length,
                width:Math.floor(box[2]/f),height:Math.floor(box[3]/f)});
            delay(s,'deadline',800,()=>this.close());
        });
    }
    assist(l){
        const s=this.session;
        if(!s||s.mode!=='assist'||s.serial!==l.serial)return;
        stop(s,'deadline');
        const {f,plan,box}=s;
        // Don't take a modal grab if the user switched apps during layout.
        const placed=[...plan.members.values()];
        if(!this.normal()||!placed.every(valid)||!placed.includes(global.display.focus_window)||
            !s.wins.every(valid)||!same(plan.area,bounds(plan.monitor))){this.close();return;}
        s.layout=l;
        const layer=s.layer=widget('',[0,0,global.stage.width,global.stage.height]);
        Main.uiGroup.add_child(layer);
        this.backdrop(s);
        const panel=s.panel=widget('sn-assist',box,{reactive:true});
        layer.add_child(panel);
        s.choose=win=>{
            if(s!==this.session||!valid(win))return;
            this.close(true);
            this.forget(win);
            if(!this.place(win,plan.slots[s.slot])){this.finish(plan);return;}
            plan.members.set(s.slot,win);
            this.remember(win,[plan.layout,s.slot],plan.slots[s.slot]);
            this.advance(plan);
        };
        s.tiles=l.cards.map((box,i)=>{
            const item=this.bridge.owner.switcher.tile(s,box,i);
            item.tile.connect('notify::hover',()=>{
                if(item.close)item.close.opacity=item.tile.hover?255:0;
                if(item.tile.hover)this.select(s,i);
            });
            return item;
        });
        for(const win of plan.members.values()){
            if(valid(win))win.connectObject('unmanaged',()=>this.close(),layer);
        }
        for(const win of s.wins)win.connectObject('unmanaged',()=>{
            if(this.session!==s)return;
            this.close(true);this.advance(plan);
        },layer);
        if(l.pages>1){
            s.pager=new St.Label({style_class:'sn-page-count',width:box[2],x:0,y:box[3]-26*f});
            panel.add_child(s.pager);
            panel.connect('scroll-event',(_a,e)=>{
                const dir=e.get_scroll_direction();
                if(dir===K.ScrollDirection.UP||dir===K.ScrollDirection.DOWN)
                    this.flip(s,dir===K.ScrollDirection.UP?-1:1);
                return K.EVENT_STOP;
            });
        }
        this.select(s,0);
        this.grab(s,e=>{
            const key=e.get_key_symbol();
            if(e.get_state()&(K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK)){
                const dir=new Map([[K.KEY_Left,'left'],[K.KEY_Right,'right'],[K.KEY_Up,'up'],[K.KEY_Down,'down']]).get(key);
                if(dir){this.close();this.arrow(plan.first,dir);return;}
            }
            const i=digit(key);
            const cur=s.tiles[s.index];
            if(i>=0){
                const target=s.tiles.filter(t=>t.page===cur.page)[i];
                if(target)s.choose(target.win);
            }
            if([K.KEY_Return,K.KEY_KP_Enter,K.KEY_space].includes(key))s.choose(cur.win);
            if(key===K.KEY_Page_Down||key===K.KEY_Page_Up)this.flip(s,key===K.KEY_Page_Down?1:-1);
            const dir=key===K.KEY_Left?-1:key===K.KEY_Right?1:key===K.KEY_Down?l.columns:
                key===K.KEY_Up?-l.columns:key===K.KEY_Tab||key===K.KEY_ISO_Left_Tab?
                    ((e.get_state()&K.ModifierType.SHIFT_MASK)?-1:1):0;
            if(dir)this.select(s,(s.index+dir+s.wins.length)%s.wins.length);
        });
        panel.opacity=0;panel.set_pivot_point(.5,.5);panel.set_scale(.975,.975);
        move(panel,{opacity:255,scale_x:1,scale_y:1,duration:250},slide);
    }
    flip(s,by){
        const i=(s.page+by+s.layout.pages)%s.layout.pages;
        this.select(s,s.tiles.findIndex(t=>t.page===i));
    }
    select(s,i){
        if(i<0||this.session!==s)return;
        s.index=i;s.page=s.tiles[i].page;
        for(const [n,t] of s.tiles.entries()){
            t.tile.visible=t.page===s.page;
            if(n===i)t.surface.add_style_pseudo_class('selected');
            else t.surface.remove_style_pseudo_class('selected');
        }
        if(s.pager)s.pager.text=(s.page+1)+' / '+s.layout.pages;
    }
    finish(plan){
        if(!plan||this.plan!==plan)return;
        this.plan=null;stop(this,'next');
        if(plan.members.size>1&&[...plan.members.values()].every(valid)){
            this.groups.add(plan);
        }
    }
    // Groups follow live windows. A stale group is never restored over a
    // different workspace, a removed display or a newly enlarged minimum.
    groupValid(plan){
        return this.groups.has(plan)&&Main.layoutManager.monitors[plan.monitor]&&same(plan.area,bounds(plan.monitor))
            &&[...plan.members].every(([i,w])=>valid(w)&&w.get_workspace()===global.workspace_manager.get_active_workspace()
                &&w.get_monitor()===plan.monitor&&fit(w,plan.slots[i]));
    }
    appendGroups(s,all=false){
        s.snapGroups=new Map();
        for(const group of this.groups){
            if(!this.groupValid(group))continue;
            const members=[...group.members.values()];
            const lead=s.wins.find(w=>members.includes(w));
            if(!lead||all&&!members.every(w=>s.wins.includes(w)))continue;
            s.snapGroups.set(s.wins.length,group);
            s.wins.push(lead);
        }
    }
    restoreGroup(plan,lead){
        if(!this.groupValid(plan))return;
        for(const [i,w] of plan.members){
            this.place(w,plan.slots[i],false);
            if(w!==lead)w.raise();
        }
        Main.activateWindow(lead);
    }
    forget(win){
        for(const plan of this.groups){
            if([...plan.members.values()].includes(win))this.groups.delete(plan);
        }
    }
    prune(handles){
        for(const plan of this.groups){
            if([...plan.members.values()].some(w=>!valid(w)||!handles.has(id(w)))){
                this.removeDivider();this.groups.delete(plan);
            }
        }
    }
    close(keep=false){
        const s=this.session;
        if(!keep&&this.plan)this.finish(this.plan);
        if(!s)return;
        this.session=null;
        stop(s,'deadline');stop(s,'linger');
        if(s.mode==='hover'){
            this.suppress=s.win;s.release?.();
            if(s.picker){Main.layoutManager.removeChrome(s.picker);s.picker.destroy();}
        }
        if(s.grab)Main.popModal(s.grab);
        s.layer?.destroy();
    }
    cancel(){
        this.drag=null;
        for(const clear of this.queued.values())clear();
        for(const actor of this.gliding.keys())this.stopGlide(actor);
        this.removeDivider();this.finishResize(false);stop(this,'settleResize');
        stop(this,'drop');this.clearHover();this.close();
    }
    reset(){
        this.cancel();this.groups.clear();
    }
    destroy(){
        this.hooks.forEach(f=>f());this.hooks=[];
        this.reset();
    }
}
