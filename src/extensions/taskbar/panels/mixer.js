import {rangeLane} from './range.js';
// Shell owns the seat, native sliders and Gvc stream objects. The taskbar
// process decides which streams share a row and where the page fits.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';
import {slide,settle,easeIn,move,press,flyout} from '../ui/motion.js';

const K=Clutter,C=K.ActorAlign.CENTER,E=K.EventType;
const mixName='winbar.headphones';
const internalSink=name=>name===mixName||name==='auto_null';
const factor=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const icon=(icon_name,icon_size=16)=>new St.Icon({icon_name,icon_size,y_align:C});
const line=(style_class,props={})=>new St.BoxLayout({style_class,...props});
const label=(text,style_class,props={})=>{
    const a=new St.Label({text,style_class,y_align:C,...props});
    a.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
    return a;
};
function button(name,child,handler,cls='mx-button'){
    const b=new St.Button({accessible_name:name,child,style_class:cls,can_focus:true,
        reactive:true,track_hover:true,y_align:C});
    b.connect('clicked',handler);
    press(b,child,b);
    return b;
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

export class Mixer {
    constructor(bridge){
        this.b=bridge;
        this.serial=0;
        this.control=getMixerControl();
        this.quick=bridge.status.quickSettings;
        this.volume=this.quick._volumeOutput?._output;
        this.spatialAvailable=['/usr/bin/pw-cli','/usr/share/libmysofa/default.sofa',
            '/usr/lib/spa-0.2/filter-graph/libspa-filter-graph-plugin-sofa.so'].every(path=>GLib.file_test(path,GLib.FileTest.EXISTS));
        this.hooks=[];
        this.listen(this.control,'default-sink-changed',()=>this.deviceChanged());
        for(const name of ['active-output-update','output-added','output-removed','stream-added','stream-removed','state-changed'])
            this.listen(this.control,name,()=>this.refresh());
        Main.wm.addKeybinding('winbar-mixer',bridge.owner.shortcuts,Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL,()=>this.open());
        // Use the actual quick-settings arrow, even with only one output.
        const v=this.volume;
        if(v?._menuButton&&v.menu){
            const org=v.menu.open;
            const open=()=>{this.quick.menu.close({animate:false});this.defer(()=>this.open());};
            v.menu.open=open;
            this.hooks.push(()=>{if(v.menu.open===open)v.menu.open=org;v._menuButton.visible=v.menuEnabled;});
            v._menuButton.show();
            this.listen(v._menuButton,'notify::visible',a=>{if(!a.visible)a.show();});
        }
        this.listen(this.quick,'captured-event',(_a,e)=>this.rightClick(e));
    }
    listen(target,name,fn){
        const id=target.connect(name,fn);
        this.hooks.push(()=>target.disconnect(id));
    }
    defer(fn){
        after(this,'deferred',1,()=>{if(!this.b.stopped&&!Main.sessionMode.isLocked)fn();});
    }
    rightClick(e,mirrors=null){
        if(e.type()!==E.BUTTON_PRESS&&e.type()!==E.BUTTON_RELEASE||e.get_button()!==3)return K.EVENT_PROPAGATE;
        const [x,y]=e.get_coords(),target=(mirrors??[...(this.b.glyphs?.keys??[])]).find(([a])=>{
            if(!a.mapped||!a.has_allocation())return false;
            const [u,v]=a.get_transformed_position(),[w,h]=a.get_transformed_size();
            return x>=u&&x<u+w&&y>=v&&y<v+h;
        });
        if(e.type()===E.BUTTON_PRESS){
            this.contextTarget=target?.[0];
            return target?K.EVENT_STOP:K.EVENT_PROPAGATE;
        }
        const start=this.contextTarget;
        this.contextTarget=null;
        if(!start)return K.EVENT_PROPAGATE;
        if(target?.[0]===start)this.statusMenu(target[1],start);
        return K.EVENT_STOP;
    }
    statusMenu(kind,a){
        const b=this.b;
        if(!a.mapped||b.stopped||Main.sessionMode.isLocked)return;
        b.tips.dismiss(true);
        b.context?.destroy();
        const menu=b.context=new PopupMenu.PopupMenu(a,.5,St.Side.BOTTOM);
        menu.actor.add_style_class_name('win-blank-menu');
        menu.box.add_style_class_name('win-blank-actions');
        if(b.profile)flyout(menu._boxPointer,'menu',b.profile);
        b.manager=new PopupMenu.PopupMenuManager(a);
        b.manager.addMenu(menu);
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        a.connectObject('notify::mapped',()=>{if(!a.mapped&&menu.isOpen)menu.close(false);},menu.actor);
        const panel=(title,name)=>menu.addAction(title,()=>this.defer(()=>{
            Gio.Subprocess.new(['gnome-control-center',name],Gio.SubprocessFlags.NONE);
        }));
        if(kind==='network'){
            panel('网络和 Internet 设置','network');
            if(this.quick._network?._wirelessToggle?.visible)panel('Wi-Fi 设置','wifi');
        }else if(kind==='power'){
            panel('电源和电池设置','power');
            const prefs=this.quick._system._desktopSettings,key='show-battery-percentage';
            if(prefs?.is_writable(key)){
                const toggle=new PopupMenu.PopupSwitchMenuItem('显示电池百分比',prefs.get_boolean(key));
                toggle.connect('toggled',(_t,v)=>prefs.set_boolean(key,v));
                menu.addMenuItem(toggle);
            }
        }else{
            menu.addAction('声音设置',()=>this.defer(()=>this.settings()));
            menu.addAction('打开音量合成器',()=>this.defer(()=>this.open()));
        }
        menu.open();
    }
    settings(){
        this.close();
        Gio.Subprocess.new(['gnome-control-center','sound'],Gio.SubprocessFlags.NONE);
    }
    open(){
        if(this.session||this.pending){this.close();return;}
        if(Main.sessionMode.isLocked||Main.actionMode!==Shell.ActionMode.NORMAL)return;
        const m=Main.layoutManager.currentMonitor??Main.layoutManager.primaryMonitor;
        this.b.thumbnails.reset();
        this.b.behavior.reveal(this.b.monitors.get(m.index));
        this.request(m);
    }
    request(m){
        const a=this.b.behavior.area(m.index),f=factor();
        const streams=this.control.get_sink_inputs().filter(s=>!s.is_event_stream&&!s.is_virtual&&
            s.name!=='耳机空间音效'&&s.name!=='winbar.binaural');
        const clients=streams.map(s=>[s.id,s.get_application_id()||s.name||'']);
        this.pending={m,a,f,serial:++this.serial};
        const deviceIds=[...(this.volume?._deviceItems?.keys()??[])];
        const outputs=Math.max(
            deviceIds.filter(id=>{
                const dev=this.control.lookup_output_id(id);
                return dev&&!internalSink(this.control.lookup_stream_id(dev.get_stream_id())?.name);
            }).length,this.control.get_sinks().filter(s=>!internalSink(s.name)).length);
        this.b.send({type:'mixer',serial:this.serial,outputs,width:Math.floor(a.width/f),height:Math.floor(a.height/f),streams:clients});
        after(this,'watchdog',1200,()=>{this.pending=null;});
    }
    refresh(){
        if(this.spatial&&!this.control.get_sinks().some(d=>d.id===this.spatial.base.id)){
            this.stopSpatial(false);
        }
        if(!this.session&&!this.pending)return;
        after(this,'rebuild',64,()=>{
            const m=this.session?.m??this.pending?.m;
            if(m&&this.session?.dragging)this.refresh();
            else if(m)this.request(m);
        });
    }
    receive(data){
        const p=this.pending;
        if(!p||p.serial!==data.serial)return;
        cancel(this,'watchdog');
        this.pending=null;
        if(!data.card||Main.sessionMode.isLocked)return;
        try{
            if(!this.session){
                if(Main.actionMode!==Shell.ActionMode.NORMAL)return;
                this.build(p,data.card);
            }
            const s=this.session,d=data.card;
            if(s&&s.d.h!==d.h){
                const old=s.card.y;
                s.d=d;
                s.card.set({height:d.h*s.f,y:d.y*s.f});
                s.more.y=(d.h-d.foot)*s.f;
                s.view.height=(d.h-d.head-d.foot)*s.f;
                s.card.translation_y=old-s.card.y;
                move(s.card,{translation_y:0,duration:250},slide);
            }
            if(s)this.fill(s,data.groups);
        }catch(e){
            this.close(true);
            console.error('Winbar sound output',e,e.stack);
        }
    }
    build({a,m,f},d){
        if(this.leaving){this.leaving.destroy();this.leaving=null;}
        const root=new St.Widget({reactive:true,can_focus:true,width:global.stage.width,height:global.stage.height});
        const clip=new St.Widget({x:a.x,y:a.y,width:a.width,height:a.height,clip_to_allocation:true});
        Main.uiGroup.add_child(root);
        root.add_child(clip);
        const s=this.session={root,m,f,d,rows:[],choices:[]};
        const card=s.card=new St.Widget({reactive:true,style_class:'mx-card',
            x:d.x*f,y:d.y*f,width:d.w*f,height:d.h*f});
        clip.add_child(card);
        const head=line('mx-header',{width:d.w*f,height:d.head*f});
        s.back=button('返回快速设置',icon('go-previous-symbolic'),()=>this.back());
        head.add_child(s.back);
        head.add_child(label('声音输出','mx-title'));
        for(const key of ['Win','Ctrl','V'])head.add_child(label(key,'mx-key'));
        card.add_child(head);
        s.view=new St.ScrollView({width:d.w*f,y:d.head*f,height:(d.h-d.foot-d.head)*f,overlay_scrollbars:true});
        s.view.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        card.add_child(s.view);
        s.list=line('mx-list',{x_expand:true,orientation:K.Orientation.VERTICAL});
        s.view.set_child(s.list);
        const more=button('更多音量设置',label('更多音量设置','mx-more-text',{x_expand:true}),
            ()=>this.settings(),'mx-footer');
        more.set({width:d.w*f,height:d.foot*f,y:(d.h-d.foot)*f,y_align:K.ActorAlign.FILL});
        card.add_child(more);
        s.more=more;
        s.tip=label('','mx-tip',{visible:false,reactive:false,y_align:K.ActorAlign.FILL});
        card.add_child(s.tip);
        root.connect('captured-event',(_o,e)=>this.event(s,e));
        s.grab=Main.pushModal(root,{actionMode:Shell.ActionMode.POPUP});
        if(!s.grab){this.close(true);return;}
        root.grab_key_focus();
        card.opacity=255;card.translation_y=card.height+28*f;
        move(card,{translation_y:0,duration:250},slide);
    }
    back(){
        this.close(true);
        this.defer(()=>this.quick.menu.open());
    }
    section(s,title,more=false){
        const row=line('mx-section',{height:s.d.title*s.f});
        row.add_child(label(title,'mx-section-name',{x_expand:true}));
        if(more){
            const gear=button('打开声音设置',icon('emblem-system-symbolic',15),()=>this.settings());
            row.add_child(gear);
            s.focus.push(gear);
        }
        s.list.add_child(row);
    }
    choice(s,text,symbol,on,activate){
        const h=s.d.device*s.f;
        const content=line('mx-option-body',{x_expand:true});
        const mark=new St.Widget({width:3*s.f,height:16*s.f,style_class:'mx-marker',y_align:C,opacity:on?255:0});
        content.add_child(mark);
        if(symbol)content.add_child(icon(symbol,16));
        content.add_child(label(text,'mx-choice-text',{x_expand:true}));
        const b=button(text,content,activate,'mx-choice');
        b.set({height:h-2*s.f,y_align:K.ActorAlign.FILL,x_expand:true});
        if(on){
            b.add_style_pseudo_class('selected');
            mark.set_pivot_point(.5,.5);
            mark.scale_y=.3;
            move(mark,{scale_y:1,duration:167},settle);
        }
        s.list.add_child(b);s.choices.push(b);s.focus.push(b);
    }
    divider(s){s.list.add_child(new St.Widget({style_class:'mx-divider',height:s.f}));}
    fill(s,groups){
        const c=this.control,prev=s.view.vadjustment.value;
        const focus=global.stage.get_key_focus(),previous=focus?.accessible_name;
        const hadFocus=focus&&s.list.contains(focus);
        if(hadFocus)s.root.grab_key_focus();
        s.tip.hide();
        s.list.destroy_all_children();
        s.rows=[];s.choices=[];s.focus=[s.back];s.dragging=false;
        this.section(s,'输出设备');
        const sink=c.get_default_sink(),real=this.spatial?.base??sink;
        const selected=real?c.lookup_device_from_stream(real)?.get_id():null;
        const devices=new Set();
        for(const [id] of this.volume?._deviceItems??[]){
            const device=c.lookup_output_id(id);
            if(!device)continue;
            const streamId=device.get_stream_id();
            const stream=c.lookup_stream_id(streamId);
            if(internalSink(stream?.name))continue;
            devices.add(streamId);
            const title=[device.description,device.origin].filter(Boolean).join(' – ');
            const symbol=/head(phone|set)|耳机/i.test(title)?'audio-headphones-symbolic':'audio-speakers-symbolic';
            this.choice(s,title,symbol,id===selected,()=>{
                const dest=c.lookup_output_id(id);
                if(!dest)return;
                if(this.spatial)this.stopSpatial(true);
                c.change_output(dest);
                this.refresh();
            });
        }
        for(const dev of c.get_sinks()){
            if(internalSink(dev.name)||devices.has(dev.id))continue;
            this.choice(s,dev.description||dev.name,'audio-speakers-symbolic',real?.id===dev.id,()=>{
                if(this.spatial)this.stopSpatial(true);
                c.set_default_sink(dev);this.refresh();
            });
        }
        if(!s.choices.length){
            s.list.add_child(label('没有可用的输出设备','mx-empty'));
            s.focus.push(s.more);
            if(hadFocus)s.back.grab_key_focus();
            return;
        }
        if(this.spatialAvailable&&real&&!internalSink(real.name)){
            this.divider(s);
            this.section(s,'空间音效');
            this.choice(s,'关闭',null,!this.spatial,()=>this.stopSpatial(true));
            this.choice(s,this.spatial?.starting?'正在打开…':'耳机双耳音效 (PipeWire)',null,
                !!this.spatial&&!this.spatial.starting,()=>this.startSpatial());
        }
        this.divider(s);this.section(s,'音量合成器',true);
        if(sink)this.slider(s,'系统音量',[sink],'audio-volume-high-symbolic',true);
        const events=c.get_event_sink_input();
        if(events)this.slider(s,'系统声音',[events],'audio-speakers-symbolic');
        for(const ids of groups){
            const clients=ids.map(id=>c.lookup_stream_id(id)).filter(Boolean);
            if(!clients.length)continue;
            const app=clients[0];
            this.slider(s,app.name||'应用',clients,app.get_icon_name()||'application-x-executable-symbolic');
        }
        s.focus.push(s.more);
        if(hadFocus)(s.focus.find(b=>b.accessible_name===previous)??s.back).grab_key_focus();
        if(prev>0)s.view.vadjustment.value=prev;
    }
    slider(s,name,clients,symbol,master=false){
        const norm=this.control.get_vol_max_norm();
        const row=line('mx-row',{height:s.d.slider*s.f,x_expand:true});
        const pic=icon(symbol,master?17:18);
        const slider=new Slider(0);
        slider.add_style_class_name('mx-slider');
        slider.set({x_expand:true,y_align:C,accessible_name:name});
        let amount='';
        const mute=button(name+' 静音',pic,()=>{
            const next=!clients.every(v=>v.is_muted);
            for(const v of clients)v.change_is_muted(next);
        });
        row.add_child(mute);row.add_child(rangeLane(slider,s.f));
        s.list.add_child(row);
        s.focus.push(mute,slider);
        let syncing=false;
        const update=()=>{
            const muted=clients.every(v=>v.is_muted);
            const v=Math.max(...clients.map(st=>st.volume))/norm;
            if(master)pic.icon_name=muted||!v?'audio-volume-muted-symbolic':
                v<.34?'audio-volume-low-symbolic':v<.67?'audio-volume-medium-symbolic':'audio-volume-high-symbolic';
            else pic.opacity=muted?106:255;
            mute.accessible_name=name+(muted?' 取消静音':' 静音');
            amount=String(Math.round(v*100));
            if(muted)row.add_style_pseudo_class('muted');
            else row.remove_style_pseudo_class('muted');
            syncing=true;
            slider.value=Math.min(1,v);
            syncing=false;
        };
        for(const v of clients)v.connectObject('notify::volume',update,'notify::is-muted',update,row);
        slider.connect('notify::value',()=>{
            if(syncing||s!==this.session)return;
            syncing=true;
            const amount=Math.round(slider.value*norm);
            for(const v of clients){
                if(v.volume!==amount){v.volume=amount;v.push_volume();}
                if(amount&&v.is_muted)v.change_is_muted(false);
            }
            syncing=false;
        });
        const reveal=()=>{
            if(s!==this.session)return;
            if(!slider.hover&&!slider.has_key_focus()&&s.dragging!==slider&&!mute.hover){
                if(s.tipOwner===slider)s.tip.hide();
                return;
            }
            const tip=s.tip;
            s.tipOwner=slider;
            tip.text=mute.hover?name+'   '+amount+'%':amount;
            tip.set_width(-1);
            const width=Math.min(s.card.width-16*s.f,Math.max(36*s.f,tip.get_preferred_width(-1)[1]));
            const [ox,oy]=s.card.get_transformed_position();
            const [vx,vy]=(mute.hover?mute:slider).get_transformed_position();
            const center=vx-ox+(mute.hover?mute.width/2:10*s.f+slider.value*(slider.width-20*s.f));
            tip.set_size(width,28*s.f);
            tip.set_position(Math.clamp(Math.round(center-width/2),7*s.f,s.card.width-width-7*s.f),Math.max(5*s.f,vy-oy-31*s.f));
            tip.show();
        };
        slider.connect('drag-begin',()=>{s.dragging=slider;reveal();});
        slider.connect('drag-end',()=>{s.dragging=false;reveal();});
        slider.connect('notify::hover',reveal);
        slider.connect('notify::value',reveal);
        slider.connect('key-focus-in',reveal);
        slider.connect('key-focus-out',reveal);
        mute.connect('notify::hover',reveal);
        update();
        s.rows.push({name,slider,mute,clients,row});
    }
    event(s,e){
        if(s!==this.session)return K.EVENT_PROPAGATE;
        if(e.type()===E.BUTTON_PRESS||e.type()===E.TOUCH_BEGIN){
            const [x,y]=e.get_coords();
            const [left,top]=s.card.get_transformed_position();
            if(x<left||y<top||x>=left+s.card.width||y>=top+s.card.height){
                this.close();return K.EVENT_STOP;
            }
        }
        if(e.type()!==E.KEY_PRESS)return K.EVENT_PROPAGATE;
        const key=e.get_key_symbol(),mods=e.get_state();
        if(key===K.KEY_Escape||key===K.KEY_v&&(mods&K.ModifierType.CONTROL_MASK)&&
            (mods&(K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK)))this.close();
        else if(key===K.KEY_BackSpace)this.back();
        else if([K.KEY_Up,K.KEY_Down,K.KEY_Tab,K.KEY_ISO_Left_Tab].includes(key)){
            const i=s.focus.indexOf(global.stage.get_key_focus()),n=s.focus.length;
            const dir=key===K.KEY_Up||key===K.KEY_ISO_Left_Tab||mods&K.ModifierType.SHIFT_MASK?-1:1;
            const target=s.focus[i<0?(dir===1?0:n-1):(i+n+dir)%n];
            target.grab_key_focus();
            if(s.list.contains(target)){
                s.tip.hide();
                const [,top]=s.view.get_transformed_position();
                const [,y]=target.get_transformed_position();
                const adj=s.view.vadjustment;
                if(y<top)adj.value-=top-y+3*s.f;
                else if(y+target.height>top+s.view.height)adj.value+=y+target.height-(top+s.view.height)+3*s.f;
            }
        }else{
            const slider=s.rows.find(row=>row.slider.has_key_focus())?.slider;
            if(!slider)return K.EVENT_PROPAGATE;
            if(key===K.KEY_Left||key===K.KEY_Right)slider.step(key===K.KEY_Left?-1:1);
            else if(key===K.KEY_Home||key===K.KEY_End)slider.value=key===K.KEY_Home?0:1;
            else if(key===K.KEY_space)s.rows.find(row=>row.slider===slider).mute.emit('clicked',1);
            else return K.EVENT_PROPAGATE;
        }
        return K.EVENT_STOP;
    }
    startSpatial(){
        if(this.spatial||!this.spatialAvailable)return;
        const c=this.control,base=c.get_default_sink();
        if(!base||internalSink(base.name)||c.get_sinks().some(d=>d.name===mixName))return;
        const proc=Gio.Subprocess.new([this.b.owner.path+'/winbar','--headphones',base.name],
            Gio.SubprocessFlags.STDOUT_SILENCE|Gio.SubprocessFlags.STDERR_SILENCE);
        const state=this.spatial={proc,base,starting:true,checks:0};
        this.refresh();
        const failed=()=>{
            if(this.spatial!==state)return;
            this.stopSpatial(true);
            Main.notify('空间音效','无法连接耳机音效，已保留原输出。');
        };
        proc.wait_async(null,(p,res)=>{
            try{p.wait_finish(res);}catch(_){}
            failed();
        });
        const check=()=>{
            if(this.spatial!==state)return;
            const effect=c.get_sinks().find(d=>d.name===mixName);
            const active=c.get_default_sink();
            if(!active||active.id!==base.id&&active.name!==mixName){this.stopSpatial(false);return;}
            if(effect){
                state.effect=effect;
                if(active.id===effect.id){
                    state.starting=false;
                    this.refresh();return;
                }
                if(!state.requested){
                    state.requested=true;
                    c.set_default_sink(effect);
                }
            }
            if(++state.checks>32)failed();
            else after(this,'awaitSink',75,check);
        };
        after(this,'awaitSink',75,check);
    }
    deviceChanged(){
        const state=this.spatial;
        if(state&&!state.starting&&this.control.get_default_sink()?.name!==mixName)this.stopSpatial(false);
        this.refresh();
    }
    stopSpatial(restore){
        const state=this.spatial;
        if(!state)return;
        this.spatial=null;
        cancel(this,'awaitSink');
        const c=this.control;
        const base=c.get_sinks().find(d=>d.id===state.base.id);
        if(restore&&base&&c.get_default_sink()?.name===mixName)c.set_default_sink(base);
        state.proc.force_exit();
        this.refresh();
    }
    close(now=false){
        cancel(this,'watchdog');cancel(this,'deferred');cancel(this,'rebuild');
        this.pending=null;
        if(this.leaving){this.leaving.destroy();this.leaving=null;}
        const s=this.session;
        if(!s)return;
        this.session=null;
        if(s.grab)Main.popModal(s.grab);
        if(now){s.root.destroy();return;}
        s.root.reactive=s.card.reactive=false;
        for(const a of s.focus)a.reactive=false;
        this.leaving=s.root;
        move(s.card,{translation_y:s.card.height+28*s.f,duration:167,onComplete:()=>{
            if(this.leaving===s.root){s.root.destroy();this.leaving=null;}
        }},easeIn);
    }
    destroy(){
        Main.wm.removeKeybinding('winbar-mixer');
        this.close(true);
        for(const off of this.hooks.reverse())off();
        this.stopSpatial(true);
    }
}
