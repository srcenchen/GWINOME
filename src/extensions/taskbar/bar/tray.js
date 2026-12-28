import {material} from '../ui/material.js';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,press,existing,enter,leave} from '../ui/motion.js';
import {trayWindow} from '../windows/windowPolicy.js';

const center=Clutter.ActorAlign.CENTER;
const pitch=34;
// Some StatusNotifierWatcher implementations return only the object path for
// path-based registrations. The panel knows the corresponding unique owner.
const trayInterface=`<node><interface name="org.gnome.Shell.Extensions.Winbar.Tray">
    <method name="Items"><arg type="a(ss)" direction="out"/></method>
    <signal name="Changed"/>
</interface></node>`;
let serial=0;
const E=Clutter.EventType;
const stop=Clutter.EVENT_STOP,pass=Clutter.EVENT_PROPAGATE;
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const bounds=a=>{
    const [x,y]=a.get_transformed_position(),[w,h]=a.get_transformed_size();
    return {x,y,w,h};
};
function inside(a,x,y){
    if(!a?.mapped)return false;
    const b=bounds(a);
    return x>=b.x&&x<b.x+b.w&&y>=b.y&&y<b.y+b.h;
}
async function indicatorPid(owner){
    if(!owner)return 0;
    try{
        const result=await Gio.DBus.session.call('org.freedesktop.DBus','/org/freedesktop/DBus',
            'org.freedesktop.DBus','GetConnectionUnixProcessID',new GLib.Variant('(s)',[owner]),
            null,Gio.DBusCallFlags.NO_AUTO_START,500,null);
        return result.deepUnpack()[0];
    }catch(_e){
        // A missing owner must not prevent native activation.
        return 0;
    }
}
export class Overflow {
    constructor(panel,path,bridge,item) {
        this.p=panel;
        this.item=item;
        this.bridge=bridge;
        this.settings=bridge.owner.shortcuts;
        this.icons=new Map();
        this.entries=new Map();
        this.rows=[];
        this.slots=0;
        this.open=false;
        this.arrow=new St.Icon({gicon:Gio.icon_new_for_string(path+'/icons/chevron.svg'),icon_size:16});
        this.arrow.set_pivot_point(.5,.5);
        this.button=new St.Button({style_class:'flow-chevron',child:this.arrow,
            reactive:true,can_focus:true,track_hover:true,y_align:center,accessible_name:'显示隐藏的图标'});
        this.button.connect('clicked',()=>this.toggle());
        this.pinned=new St.BoxLayout({style_class:'win-tray-pin tray-wide',reactive:true});
        this.box=new St.BoxLayout({orientation:Clutter.Orientation.VERTICAL,reactive:true,style_class:'flow-overflow',visible:false});
        material(this.box);
        Main.layoutManager.addChrome(this.box);
        // Keep the emerging tray under the bar just like a clipped flyout.
        if(this.box.get_parent()===item.bar.get_parent())
            this.box.get_parent().set_child_below_sibling(this.box,item.bar);
        this.bridge.tips.watch(this.box);
        this.empty=new St.Label({text:'拖到这里即可隐藏',style_class:'flow-no-icons'});
        this.box.add_child(this.empty);
        this.button.connect('destroy',()=>{this.button=null;});
        for(const area of [this.pinned,this.box])
            area.connect('captured-event',(_a,e)=>this.begin(e));
        panel._rightBox.insert_child_at_index(this.button,0);
        panel._rightBox.connectObject('child-added',()=>this.schedule(),this.box);
        this.slot('input','输入法设置','input-keyboard-symbolic',['fcitx5-config-qt']);
        this.slot('extensions','扩展','application-x-addon-symbolic',['gnome-extensions','prefs','kimpanel@gwinome.local'],'org.gnome.Shell.Extensions.desktop');
        // Preferences and drag-and-drop share both lists. In particular, a
        // pin change need not change the number of occupied slots.
        this.orderHooks=['tray-pinned','tray-hidden-order'].map(key=>
            this.settings.connect('changed::'+key,()=>{if(!this.updatingOrder)this.schedule();}));
        this._settingsView=Gio.DBusExportedObject.wrapJSObject(trayInterface,this);
        this._settingsView.export(Gio.DBus.session,'/org/gnome/Shell/Extensions/WinbarTray');
        this.schedule();
    }
    Items(){
        const pairs=[];
        for(const {i} of this.entries.values()){
            const indicator=i?._indicator;
            const path=indicator?._proxy?.get_object_path?.();
            if(path && indicator.busName)pairs.push([indicator.busName,path]);
        }
        return pairs;
    }
    slot(id,name,icon,cmd,desktop=null) {
        const pic=new St.Icon({icon_name:icon,icon_size:18});
        const b=new St.Button({child:pic,reactive:true,track_hover:true,can_focus:true,accessible_name:name,style_class:'flow-tray-item'});
        const launch=()=>{
            this.close();
            const app=desktop?Shell.AppSystem.get_default().lookup_app(desktop):null;
            if(app)app.activate();
            else GLib.spawn_async(null,cmd,null,GLib.SpawnFlags.SEARCH_PATH,null);
        };
        b.connect('clicked',launch);
        press(b,pic,b);
        const r={b,id,launch};
        this.entries.set(b,r);
        this.bridge.tips.register(b,{kind:'indicator',r});
    }
    key(r){
        // Indicator metadata can arrive later than its panel container.
        // Never persist the temporary session bus name if an app id exists.
        const id=r.i?._indicator?.id;
        if(id)r.id='sni:'+id;
        return r.id;
    }
    get count(){
        const ids=this.settings.get_strv('tray-pinned');
        return [...this.entries.values()].filter(r=>ids.includes(this.key(r))&&(!r.i||r.i.visible)).length;
    }
    measure(r){
        const pic=r.i?._icon;
        if(!pic)return;
        let g=pic.gicon;
        for(let i=0;i<4&&g?.get_icon;i++)g=g.get_icon();
        const source=g?.get_file?.()?.get_path?.()??g?.get_names?.()[0];
        r.token=++serial;
        if(source)this.bridge.send({type:'indicator',source,token:r.token});
        else this.fit({indicator:[1,0,0],token:r.token});
    }
    fit({indicator,token}){
        const r=[...this.entries.values()].find(e=>e.token===token);
        const pic=r?.i?._icon;
        if(!pic)return;
        const [size,x,y]=indicator;
        pic.set_pivot_point(.5,.5);
        pic.set_scale(size,size);
        pic.translation_x=x*scale();pic.translation_y=y*scale();
    }
    schedule(){
        if(this.idle||this.dead)return;
        this.idle=GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
            this.idle=0;
            if(!this.button)return GLib.SOURCE_REMOVE;
            const bar=this.p._rightBox;
            for(const [role,i] of Object.entries(this.p.statusArea)){
                const b=i?.container;
                if(!role.startsWith('appindicator-')||!b||b.get_parent()!==bar||this.entries.has(b))continue;
                bar.remove_child(b);
                const r={b,i,style:i.get_style(),id:'sni:'+(i._indicator?.id||i.accessible_name||role),side:i.menu?._arrowSide};
                if(i.menu){
                    i.menu._arrowSide=St.Side.BOTTOM;
                    const pointer=i.menu._boxPointer;
                    if(pointer){
                        r.arrowSide=pointer._userArrowSide;
                        pointer.updateArrowSide(St.Side.BOTTOM);
                        pointer.add_style_class_name('win-indicator-menu');
                        const undo=[];
                        this.bridge.center?.clickOnly(i.menu,undo);
                        r.stopMenu=()=>{for(const off of undo.splice(0).reverse())off();};
                        const onDestroy=i.menu.connect('destroy',r.stopMenu);
                        undo.push(()=>i.menu.disconnect(onDestroy));
                    }
                }
                this.icons.set(b,i);
                const pic=i._icon;
                if(pic){
                    r.oldPic={x_expand:pic.x_expand,x_align:pic.x_align,y_align:pic.y_align,
                        scale_x:pic.scale_x,scale_y:pic.scale_y,translation_x:pic.translation_x,translation_y:pic.translation_y,
                        pivot_point:pic.pivot_point};
                    i.add_style_class_name('win-indicator');
                    pic.set({x_expand:true,x_align:center,y_align:Clutter.ActorAlign.FILL});
                    pic.connectObject('notify::gicon',()=>this.measure(r),this.box);
                    this.measure(r);
                }
                this.entries.set(b,r);
                this.bridge.tips.register(b,{kind:'indicator',r});
                const refresh=()=>{
                    if(i._indicator?.id)r.id='sni:'+i._indicator.id;
                    this.schedule();
                };
                i.connectObject('notify::visible',refresh,this.box);
                // AppIndicator is a JS emitter. Its destroy() calls disconnectAll
                // before Shell destroys this.box. Retire our two handlers with it.
                const emitter=i._indicator;
                if(emitter?.connect){
                    const ready=emitter.connect('ready',refresh);
                    const gone=emitter.connect('destroy',()=>{r.detach=null;});
                    r.detach=()=>{
                        r.detach=null;
                        emitter.disconnect(ready);
                        emitter.disconnect(gone);
                    };
                }
                b.connectObject('destroy',()=>{
                    r.detach?.();
                    if(this.drag?.r===r)this.finish(false);
                    this.icons.delete(b);this.entries.delete(b);
                    this.schedule();
                },this.box);
            }
            this.layout(this.slots,true);
            const now=JSON.stringify(this.Items());
            if(now!==this._announced){
                this._announced=now;
                this._settingsView.emit_signal('Changed',null);
            }
            this.bridge.queue();
            return GLib.SOURCE_REMOVE;
        });
    }
    layout(slots,force=false){
        if(this.dead||(!force&&slots===this.slots))return;
        this.slots=slots;
        if(this.drag){this.waitLayout=true;return;}
        const pin=this.settings.get_strv('tray-pinned');
        const hidden=this.settings.get_strv('tray-hidden-order');
        const list=[...this.entries.values()];
        const rank=(ids,r)=>ids.includes(this.key(r))?ids.indexOf(r.id):1e6;
        const on=list.filter(r=>pin.includes(this.key(r))&&(!r.i||r.i.visible))
            .sort((a,b)=>rank(pin,a)-rank(pin,b)).slice(0,slots);
        const off=list.filter(r=>!on.includes(r)&&(!r.i||r.i.visible)).sort((a,b)=>rank(hidden,a)-rank(hidden,b));
        // Passive indicators keep their container and signals, but occupy
        // no slots. Detach before pruning the last row.
        for(const r of list)if(!on.includes(r)&&!off.includes(r)){
            r.b.get_parent()?.remove_child(r.b);
        }
        const old=new Map();
        for(const {b} of list)if(b.mapped)old.set(b,bounds(b));
        const place=(r,parent,index)=>{
            const b=r.b;
            if(b.get_parent()!==parent){
                b.get_parent()?.remove_child(b);
                parent.insert_child_at_index(b,index);
            }else if(parent.get_child_at_index(index)!==b)parent.set_child_at_index(b,index);
            const pinned=parent===this.pinned;
            b.set_size((pinned?pitch:38)*scale(),(pinned?42:38)*scale());
            if(r.i)r.i.set_style('padding:0; -natural-hpadding:0px; -minimum-hpadding:0px;');
            if(pinned&&old.has(b)&&old.get(b).w===pitch*scale()){
                const prev=old.get(b);
                // Work in the local row coordinates. The parent already
                // follows clock/notification changes and may be translating.
                const [left]=parent.get_transformed_position();
                const dx=prev.x-left-index*pitch*scale();
                if(!b.get_transition('translation-x')||Math.abs(dx-b.translation_x)>.5){
                    b.translation_x=dx;
                    move(b,{translation_x:0,duration:250},existing);
                }
            }else{
                b.remove_transition('translation-x');
                b.translation_x=0;
            }
        };
        on.forEach((r,j)=>place(r,this.pinned,j));
        off.forEach((r,j)=>{
            const idx=Math.floor(j/5);
            if(!this.rows[idx]){
                this.rows[idx]=new St.BoxLayout({style_class:'flow-tray-row'});
                this.box.add_child(this.rows[idx]);
            }
            place(r,this.rows[idx],j%5);
        });
        while(this.rows.length>Math.ceil(off.length/5))this.rows.pop().destroy();
        this.empty.visible=!off.some(r=>!r.i||r.i.visible);
        if(this.open)this.position();
    }
    begin(e){
        if(e.type()!==E.BUTTON_PRESS||e.get_button()!==1||this.drag)return pass;
        const a=global.stage.get_event_actor(e);
        const r=[...this.entries.values()].find(({b})=>a&&b.contains(a));
        if(!r)return pass;
        this.key(r);
        const [x,y]=e.get_coords();
        // Delay activation until release. The original AppIndicator still
        // receives context clicks, secondary activation, scroll and keys.
        const d={r,x,y,pinned:r.b.get_parent()===this.pinned,opened:this.open};
        this.drag=d;
        d.layer=new St.Widget({width:global.stage.width,height:global.stage.height,reactive:true});
        Main.uiGroup.add_child(d.layer);
        d.layer.connect('captured-event',(_a,event)=>this.track(event));
        d.grab=Main.pushModal(d.layer,{actionMode:Shell.ActionMode.POPUP});
        d.timeout=GLib.timeout_add(GLib.PRIORITY_DEFAULT,15000,()=>{
            d.timeout=0;this.finish(false);return GLib.SOURCE_REMOVE;
        });
        r.b.opacity=188;
        return stop;
    }
    track(e){
        const d=this.drag;
        if(!d)return pass;
        if(e.type()===E.KEY_PRESS&&e.get_key_symbol()===Clutter.KEY_Escape){
            this.finish(false);return stop;
        }
        if(e.type()!==E.MOTION&&e.type()!==E.BUTTON_RELEASE)return pass;
        const [x,y]=e.get_coords();
        if(e.type()===E.BUTTON_RELEASE&&e.get_button()===1){
            const click=!d.ghost&&inside(d.r.b,x,y);
            this.finish(true,x,y);
            if(click)this.activate(d.r,x,y,e);
            return stop;
        }
        const f=scale();
        if(!d.ghost&&Math.hypot(x-d.x,y-d.y)<6*f)return stop;
        if(!d.ghost){
            this.bridge.thumbnails.reset();
            d.r.b.opacity=255;
            d.ghost=new Clutter.Clone({source:d.r.b,reactive:false,width:d.r.b.width,height:d.r.b.height});
            d.marker=new St.Widget({style_class:'win-tray-marker',width:3*f,height:24*f,reactive:false});
            Main.uiGroup.add_child(d.ghost);
            Main.uiGroup.add_child(d.marker);
            d.ghost.set_pivot_point(.5,.5);
            d.ghost.opacity=200;
            d.ghost.set_scale(.84,.84);
            move(d.ghost,{scale_x:1,scale_y:1,duration:167},existing);
        }
        d.ghost.set_position(Math.round(x-d.ghost.width/2),Math.round(y-d.ghost.height/2));
        const target=this.target(x,y,d);
        d.marker.visible=!!target;
        if(target){
            d.marker.set_position(Math.round(target.x),Math.round(target.y-12*f));
            if(!target.pin)this.button.add_style_pseudo_class('drop');
            else this.button.remove_style_pseudo_class('drop');
        }else this.button.remove_style_pseudo_class('drop');
        return stop;
    }
    target(x,y,d){
        const f=scale();
        const a=bounds(this.button);
        if(inside(this.box,x,y)){
            const row=this.rows.find(r=>inside(r,x,y))??this.rows.at(-1);
            const children=row?.get_children().filter(c=>c.visible)??[];
            for(const b of children){
                const t=bounds(b);
                if(x<t.x+t.w/2)return {pin:false,before:this.entries.get(b)?.id,x:t.x,y:t.y+t.h/2};
            }
            const t=bounds(children.at(-1)??this.box);
            return {pin:false,x:t.x+t.w,y:t.y+t.h/2};
        }
        if(!inside(this.item.bar,x,y))return null;
        if(d.pinned&&inside(this.button,x,y))return {pin:false,x:a.x+2*f,y:a.y+a.h/2};
        const children=this.pinned.get_children();
        for(const b of children){
            const t=bounds(b);
            if(x<t.x+t.w/2)return {pin:true,before:this.entries.get(b)?.id,x:t.x,y:t.y+t.h/2};
        }
        const t=bounds(children.at(-1)??this.button);
        return {pin:true,x:t.x+t.w-2*f,y:t.y+t.h/2};
    }
    finish(commit,x=0,y=0){
        const d=this.drag;
        if(!d)return;
        this.drag=null;
        if(d.timeout)GLib.source_remove(d.timeout);
        if(d.grab)Main.popModal(d.grab);
        d.layer.destroy();
        const dest=commit&&d.ghost?this.target(x,y,d):null;
        d.ghost?.destroy();d.marker?.destroy();
        this.button?.remove_style_pseudo_class('drop');
        d.r.b.opacity=255;
        if(dest&&dest.before!==d.r.id){
            const keep='tray-pinned',hide='tray-hidden-order';
            const pin=this.settings.get_strv(keep).filter(s=>s!==d.r.id);
            const order=this.rows.flatMap(row=>row.get_children().map(b=>this.entries.get(b)?.id));
            const off=[...new Set([...order,...this.settings.get_strv(hide)])].filter(s=>s&&s!==d.r.id);
            const list=dest.pin?pin:off;
            const index=list.indexOf(dest.before);
            list.splice(index<0?list.length:index,0,d.r.id);
            this.updatingOrder=true;
            try{
                this.settings.set_strv(keep,pin);
                this.settings.set_strv(hide,off);
            }finally{this.updatingOrder=false;}
            this.layout(this.slots,true);
            this.bridge.queue();
            if(dest.pin&&!d.pinned)this.close();
        }
        if(this.waitLayout){this.waitLayout=false;this.schedule();}
    }
    activate(r,x,y,event,context=false){
        const {launch,i}=r;
        if(launch){launch();return;}
        const indicator=i._indicator;
        if(context||indicator?.supportsActivation===false||indicator?._proxy?.ItemIsMenu){
            i.menu?.toggle();
            return;
        }
        this.close();
        const time=event.get_time();
        if(!indicator){
            if(!this.restore(i._icon?.pid,time))i._icon?.click?.(event);
            return;
        }
        const owner=indicator._proxy?.g_name_owner??indicator.busName;
        indicatorPid(owner).then(pid=>{
            if(this.dead||this.entries.get(r.b)!==r||i._indicator!==indicator)return;
            // Activate can toggle a visible window off, so send it only when
            // Shell did not already bring the application's window forward.
            if(!this.restore(pid,time,owner))return indicator.open(Math.round(x),Math.round(y),time);
        }).catch(e=>console.error('Winbar tray',e));
    }
    restore(pid,time,owner=null){
        const windows=global.display.get_tab_list(Meta.TabList.NORMAL_ALL_MRU,null);
        const win=trayWindow(windows,global.workspace_manager.get_active_workspace(),pid,owner);
        if(!win)return false;
        if(win.minimized)win.unminimize();
        Main.activateWindow(win,time);
        return true;
    }
    switchAt(event,source){
        const [x,y]=event.get_coords();
        for(const [actor,r] of this.entries){
            if(!r.i||!inside(actor,x,y)||!this.pinned.contains(actor))continue;
            if(source&&actor.contains(source))return;
            this.activate(r,x,y,event);
            return;
        }
    }
    position(){
        const area=this.bridge.behavior.area(Main.layoutManager.primaryIndex);
        const [,w]=this.box.get_preferred_width(-1),[,h]=this.box.get_preferred_height(w);
        const [x]=this.button.get_transformed_position();
        const gap=8*scale();
        this.travel=h+34*scale();
        this.box.set_position(Math.round(Math.max(area.x+gap,Math.min(x+(this.button.width-w)/2,area.x+area.width-w-gap))),area.y+area.height-h-gap);
    }
    toggle(focus=true){
        if(this.open){this.close();return;}
        this.open=true;
        this.bridge.thumbnails.reset();
        this.box.show();
        if(focus)this.button.grab_key_focus();
        this.position();
        if(!this.box.get_transition('translation-y'))this.box.translation_y=this.travel;
        this.button.add_style_pseudo_class('checked');
        move(this.box,{translation_y:0,duration:250},enter);
        move(this.arrow,{rotation_angle_z:180,duration:167},existing);
        this.event=global.stage.connect('captured-event',(_actor,e)=>{
            if(this.drag||this.bridge.keyboard?.active)return pass;
            if(e.type()===E.KEY_PRESS && e.get_key_symbol()===Clutter.KEY_Escape){
                this.close();return stop;
            }
            if(e.type()===E.BUTTON_PRESS||e.type()===E.TOUCH_BEGIN){
                const target=global.stage.get_event_actor(e);
                if(target&&!this.box.contains(target)&&!this.button?.contains(target)&&!this.pinned.contains(target))this.close();
            }
            return pass;
        });
    }
    close(){
        if(this.drag)this.finish(false);
        if(!this.open)return;
        if(this.button&&global.stage.get_key_focus()===this.button)global.stage.set_key_focus(null);
        if(this.event)global.stage.disconnect(this.event);
        this.event=0;
        this.open=false;
        this.button?.remove_style_pseudo_class('checked');
        if(this.button)move(this.arrow,{rotation_angle_z:0,duration:167},existing);
        move(this.box,{translation_y:this.travel,duration:167,onComplete:()=>{if(!this.open)this.box.hide();}},leave);
    }
    destroy(){
        this.dead=true;
        for(const id of this.orderHooks)this.settings.disconnect(id);
        this._settingsView.unexport();
        this._settingsView=null;
        this.finish(false);
        if(this.event)global.stage.disconnect(this.event);
        if(this.idle)GLib.source_remove(this.idle);
        this.p._rightBox?.disconnectObject(this.box);
        for(const [b,i] of this.icons){
            const r=this.entries.get(b);
            r.detach?.();
            r.stopMenu?.();
            b.get_parent()?.remove_child(b);
            b.set_size(-1,-1);
            i.set_style(r.style);
            i.remove_style_class_name('win-indicator');
            if(r.oldPic&&i._icon)i._icon.set(r.oldPic);
            if(i.menu&&r.side!==undefined)i.menu._arrowSide=r.side;
            if(i.menu?._boxPointer&&r.arrowSide!==undefined){
                i.menu._boxPointer.remove_style_class_name('win-indicator-menu');
                i.menu._boxPointer.updateArrowSide(r.arrowSide);
            }
            this.p._rightBox.add_child(b);
        }
        this.button?.destroy();
        this.pinned.destroy();
        this.box.destroy();
    }
}
