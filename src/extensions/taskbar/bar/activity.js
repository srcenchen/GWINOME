import {prefersReducedMotion} from '../ui/accessibility.js';
// Read only the launcher's numeric status. No text, file paths, actions or
// window control from D-Bus. Each connection owns its own partial updates.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import {isNight} from '../look/palette.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,enter,leave,existing} from '../ui/motion.js';

const reduced=()=>!St.Settings.get().enable_animations||prefersReducedMotion();

// One small, fixed damage region. Never animate the allocation, round the
// left edge independently or let a previous download clip a running mark.
function pill(c,x,y,w,h){
    const r=Math.min(h,w)*.5;
    if(w<h){
        c.newSubPath();
        c.arc(x+r,y+h/2,r,0,Math.PI*2);
        c.closePath();
        return;
    }
    c.newSubPath();
    c.arc(x+w-r,y+r,r,-Math.PI/2,Math.PI/2);
    c.arc(x+r,y+r,r,Math.PI/2,Math.PI*1.5);
    c.closePath();
}
function ink(c,rgb,alpha){
    c.setSourceRGBA((rgb>>16)/255,((rgb>>8)&255)/255,(rgb&255)/255,alpha);
}
function renderLamp(area,lamp){
    const c=area.get_context();
    try{
        const [width,height]=area.get_surface_size();
        const s=lamp.current;
        if(!s||s.span<2)return;
        c.translate(width/2,height/2);
        c.scale(width/36,height/8);
        const x=-s.span/2,y=-s.height/2,night=isNight();
        const rgb=night?({0x65717e:0xa6abb3,0x0b74bd:0x60cdff,0xc42b1c:0xff808b,0xb5c1ca:0x5f666d}[s.rgb]??s.rgb):s.rgb;
        ink(c,rgb,1);
        pill(c,x,y,s.span,s.height);
        c.fill();
        if(s.fraction>0){
            const w=s.span*s.fraction;
            ink(c,s.alert?(night?0xff808b:0xc42b1c):(night?0x60cdff:0x0067c0),1);
            pill(c,x,y,Math.max(w,s.height),s.height);
            if(w<s.height){
                c.clip();
                c.rectangle(x,y,w,s.height);
            }
            c.fill();
        }
    }finally{c.$dispose();}
}
function updateLamp(n,t,f,animate){
    const a=n.line;
    if(!n.lamp){
        const lamp=n.lamp={};
        a.connect('repaint',area=>renderLamp(area,lamp));
        a.connect('destroy',()=>{lamp.clock?.stop();lamp.clock=null;});
        St.Settings.get().connectObject('notify::color-scheme',()=>a.queue_repaint(),a);
    }
    const lamp=n.lamp;
    if(lamp.scale!==f){
        lamp.scale=f;
        a.set_position(3*f,36*f);
        a.set_size(36*f,8*f);
    }
    if(n.length===t.line&&n.color===t.color&&n.progress===t.fill&&n.tint===t.urgent&&lamp.thickness===t.thickness)return;
    const from=lamp.current;
    const to={span:t.line,height:t.thickness,
        rgb:t.line?parseInt(t.color.slice(1),16):from?.rgb??0x65717e,alert:t.urgent,
        fraction:t.fill==null||!t.line?0:Math.min(1,Math.max(0,t.fill/t.line))};
    const duration=167;
    n.length=t.line;n.color=t.color;n.progress=t.fill;n.tint=t.urgent;lamp.thickness=t.thickness;
    lamp.clock?.stop();lamp.clock=null;
    const set=value=>{lamp.current=value;a.queue_repaint();};
    if(!animate||!from||!a.mapped){set(to);return;}
    // Interruptions start at the last displayed frame, never a stale target.
    const clock=lamp.clock=Clutter.Timeline.new_for_actor(a,duration);
    clock.set_cubic_bezier_progress(...existing);
    clock.connect('new-frame',()=>{
        const k=clock.get_progress();
        const mix=key=>from[key]+(to[key]-from[key])*k;
        set({...to,span:mix('span'),height:mix('height'),
            fraction:t.fill==null||to.fraction===0?0:mix('fraction')});
    });
    clock.connect('completed',()=>{if(lamp.clock===clock){lamp.clock=null;set(to);}});
    clock.start();
}
const validId=value=>{
    if(typeof value!=='string'||value.length>300)return null;
    const id=value.replace(/^application:\/\//,'');
    if(!/^[a-zA-Z0-9_+-][a-zA-Z0-9_+.@-]{0,252}$/.test(id))return null;
    return id.endsWith('.desktop')?id:id+'.desktop';
};
function number(v) {
    const type=v?.get_type_string();
    // Use the decimal representation for int64 to avoid precision loss.
    if(type==='x'||type==='t')return Number(v.print(false));
    return type==='i'||type==='u'||type==='d'?v.unpack():null;
}
function bool(v){return v?.get_type_string()==='b'?v.unpack():null;}
function sourceId(src){return validId((src.app??src._app)?.get_id?.()??src._appId);}

export class Activity {
    constructor(bridge) {
        this.b=bridge;
        this.bus=Gio.DBus.session;
        this.sources=new Map();
        this.clients=new Map();
        this.seen=new WeakSet();
        this.queueId=0;
        this.serial=0;
        this.hooks=[];
        const watch=(obj,sig,fn)=>{
            const id=obj.connect(sig,fn);
            this.hooks.push(()=>obj.disconnect(id));
        };
        watch(Main.messageTray,'source-added',(_t,s)=>this.attach(s));
        watch(Main.messageTray,'source-removed',(_t,s)=>this.detach(s));
        for(const s of Main.messageTray.getSources())this.attach(s);
        watch(bridge.tracker,'notify::focus-app',()=>this.acknowledge());
        for(const k of ['show-badges','show-flashing'])
            watch(bridge.owner.shortcuts,'changed::'+k,()=>this.queue());
        watch(Main.sessionMode,'updated',()=>this.queue());
        const listen=(sender,iface,sig,path,fn)=>{
            const id=this.bus.signal_subscribe(sender,iface,sig,path,null,Gio.DBusSignalFlags.NONE,fn);
            this.hooks.push(()=>this.bus.signal_unsubscribe(id));
        };
        listen(null,'com.canonical.Unity.LauncherEntry','Update',null,
            (_bus,sender,_path,_iface,_sig,args)=>this.update(sender,args));
        listen('org.freedesktop.DBus','org.freedesktop.DBus','NameOwnerChanged','/org/freedesktop/DBus',
            (_bus,_s,_p,_i,_n,args)=>{
                if(!this.clients.size)return;
                const [name,,next]=args.deepUnpack();
                if(!next&&this.clients.delete(name))this.queue();
            });
        // Some launchers start publishing only when a listener advertises
        // the well-known name. Never replace or queue behind another owner.
        this.unity=this.bus.own_name('com.canonical.Unity',
            Gio.BusNameOwnerFlags.ALLOW_REPLACEMENT|Gio.BusNameOwnerFlags.DO_NOT_QUEUE,null,null);
    }
    attach(src){
        if(this.sources.has(src)||!sourceId(src))return;
        const id=src.connect('notify::count',()=>this.queue());
        this.sources.set(src,id);
        this.queue();
    }
    detach(src){
        const id=this.sources.get(src);
        if(id===undefined)return;
        src.disconnect(id);
        this.sources.delete(src);
        this.queue();
    }
    acknowledge(){
        const id=this.b.focusedAppId();
        if(!id)return;
        // Keep our own read state. Never dismiss messages in the notification centre.
        for(const src of this.sources.keys())if(sourceId(src)===id)
            for(const n of src.notifications)this.seen.add(n);
        for(const apps of this.clients.values()){
            const entry=apps.get(id);
            if(entry)entry.urgent=false;
        }
        this.queue();
    }
    update(sender,args){
        if(!sender?.startsWith(':')||args.get_type_string()!=='(sa{sv})'||args.get_size()>32768)return;
        const [uri,fields]=args.deepUnpack();
        const id=validId(uri);
        if(!id)return;
        const visible=bool(fields['count-visible']);
        const show=bool(fields['progress-visible']);
        const urgent=bool(fields.urgent);
        let count=number(fields.count),progress=number(fields.progress);
        if(!Number.isFinite(count)||count<0||!Number.isInteger(count))count=null;
        if(!Number.isFinite(progress)||progress<0||progress>1)progress=null;
        if([visible,show,urgent,count,progress].every(v=>v===null))return;
        let apps=this.clients.get(sender);
        if(!apps){
            if(this.clients.size>=128)return;
            apps=new Map();
            this.clients.set(sender,apps);
        }
        if(!apps.has(id)&&apps.size>=32)return;
        const app=apps.get(id)??{};
        if(count!==null||visible!==null){
            if(count!==null)app.count=Math.min(count,100);
            if(visible!==null)app.visible=visible;
            app.countTime=++this.serial;
        }
        if(progress!==null||show!==null){
            if(progress!==null)app.progress=progress;
            if(show!==null)app.show=show;
            app.progressTime=++this.serial;
        }
        if(urgent!==null)app.urgent=urgent&&this.b.focusedAppId()!==id;
        apps.set(id,app);
        this.queue();
    }
    snapshot(){
        const data={quiet:this.b.focus.running,badges:this.b.behavior.get('show-badges'),
            flash:this.b.behavior.get('show-flashing'),apps:Object.create(null)};
        if(Main.sessionMode.isLocked)return {...data,quiet:true};
        const focused=this.b.focusedAppId();
        const current=new Map();
        for(const apps of this.clients.values())for(const [id,value] of apps){
            const channels=current.get(id)??{};
            // Chrome sends the number of downloads alongside its progress.
            // Filter this channel only, before merging other senders and notifications.
            const transfers=id==='google-chrome.desktop'&&value.progressTime!==undefined;
            if(!transfers&&value.countTime>(channels.count?.countTime??0))channels.count=value;
            if(value.show&&value.progressTime>(channels.progress?.progressTime??0))channels.progress=value;
            if(value.urgent&&focused!==id)channels.urgent=true;
            current.set(id,channels);
        }
        for(const [id,state] of current){
            const row={};
            if(state.urgent)row.urgent=true;
            if(state.progress)row.progress=state.progress.progress??0;
            if(state.count?.visible!==undefined)row.count=state.count.visible?(state.count.count??0):0;
            if(Object.keys(row).length)data.apps[id]=row;
        }
        for(const src of this.sources.keys()){
            const id=sourceId(src);
            if(!id||!src.notifications?.length)continue;
            for(const n of src.notifications){
                if(id===focused)this.seen.add(n);
                if(n.isTransient||this.seen.has(n))continue;
                const row=data.apps[id]??={};
                row.notifications=(row.notifications??0)+1;
            }
        }
        this.last=JSON.stringify(data);
        return data;
    }
    queue(){
        if(this.queueId||this.b.stopped)return;
        // Bounded updates even for a client reporting a value per copied block.
        this.queueId=GLib.timeout_add(GLib.PRIORITY_DEFAULT,40,()=>{
            this.queueId=0;
            const last=this.last,data=this.snapshot();
            if(last!==this.last)this.b.send({type:'activity',data});
            return GLib.SOURCE_REMOVE;
        });
    }
    receive(updates){
        for(const [i,items] of Object.entries(updates)){
            const monitor=this.b.monitors.get(Number(i));
            if(!monitor)continue;
            for(const [id,t] of Object.entries(items)){
                const n=monitor.nodes.get(id);
                if(n?.line)this.paint(n,t,n.taskScale);
            }
        }
    }
    destroy(){
        if(this.queueId)GLib.source_remove(this.queueId);
        for(const off of this.hooks)off();
        for(const [src,id] of this.sources)src.disconnect(id);
        this.bus.unown_name(this.unity);
        this.clients.clear();
        this.sources.clear();
    }
    paint(n,t,f){
        n.taskScale=f;
        const b=n.actor,animate=!reduced()&&n.length!==undefined&&b.mapped;
        const value=t.urgent?'attention':t.active?'focused':'idle';
        const klass='win-tile'+(value==='idle'?'':' win-'+value)+(t.stack?' win-group':'');
        if(n.child.style_class!==klass)n.child.style_class=klass;
        if(n.light)n.light.style_class=t.active?'win-light win-light-on':'win-light';
        if(t.stack!==n.group||n.state!==value)this.plates(n,value,t.stack,animate,f);
        updateLamp(n,t,f,animate);
        if(t.badge!==n.count)this.counter(n,t,animate,f);
        if(t.flash!==n.flashing)this.attention(n,t.flash,animate,f);
        n.name??=b.accessible_name;
        const name=n.name+(t.badge?'，'+t.badge+' 条未读消息':'')+
            (t.percent!=null?'，进度 '+t.percent+'%':'')+(t.urgent?'，需要注意':'');
        if(name!==b.accessible_name)b.accessible_name=name;
    }
    plates(n,value,group,animate,f){
        const changed=n.group!==group;
        n.group=group;
        n.state=value;
        if(group){
            // A rounded St border can paint over the gap. Give the gap its
            // own solid plate, independent of the theme's border renderer.
            if(!n.front){
                n.front=new St.Widget({width:42*f,height:42*f,visible:false});
                n.rim=new St.Widget({style_class:'wa-rim',x:14*f,width:24*f,height:42*f});
                n.child.insert_child_below(n.front,n.pic);
                n.child.insert_child_below(n.rim,n.front);
                n.child.set_child_below_sibling(n.stack,n.rim);
                n.child.set_child_above_sibling(n.light,n.front);
            }
            n.stack.style_class='wa-back wa-'+value;
            n.front.style_class='wa-front wa-'+value;
            if(!changed)return;
            const opening=!n.front.visible;
            const start=opening?42*f:n.front.width;
            n.front.remove_all_transitions();
            n.stack.remove_all_transitions();
            n.rim.remove_all_transitions();
            n.stack.set({visible:true,x:17*f,y:0,width:25*f,height:42*f});
            n.front.show();n.rim.show();
            n.rim.opacity=255;
            if(animate){
                n.front.width=start;
                if(opening)n.stack.opacity=0;
                move(n.front,{width:36*f,duration:167},existing);
                n.stack.ease({opacity:255,duration:83,mode:Clutter.AnimationMode.LINEAR});
            }else{
                n.stack.opacity=255;
                n.front.width=36*f;
            }
        }else if(!n.front){
            n.stack.hide();
        }else if(n.front.visible&&changed){
            const hide=()=>{
                if(n.group)return;
                n.stack.hide();n.rim.hide();n.front.hide();
            };
            n.front.remove_all_transitions();
            n.stack.remove_all_transitions();
            n.front.style_class='wa-front wa-'+value;
            if(!animate){hide();return;}
            for(const layer of [n.stack,n.rim])
                layer.ease({opacity:0,duration:83,mode:Clutter.AnimationMode.LINEAR});
            move(n.front,{width:42*f,duration:167,onComplete:hide},existing);
            if(value==='idle')n.front.ease({opacity:0,duration:83,mode:Clutter.AnimationMode.LINEAR});
        }
        if(group)n.front.opacity=255;
    }
    counter(n,t,animate,f){
        n.count=t.badge;
        if(!t.badge){
            if(!n.bubble)return;
            n.bubble.remove_all_transitions();
            const clear=()=>{n.bubble.hide();n.badge.text='';};
            if(!animate)clear();
            else move(n.bubble,{scale_x:0,scale_y:0,duration:167,onComplete:clear},leave);
            return;
        }
        if(!n.bubble){
            n.badge=new St.Label({style_class:'wa-digit'});
            n.bubble=new St.Bin({style_class:'wa-bubble',child:n.badge,visible:false});
            n.bubble.set_pivot_point(.5,.5);
            n.child.add_child(n.bubble);
        }
        const [x,y,w,h]=t.bubble,b=n.bubble;
        const was=b.visible;
        b.remove_all_transitions();
        n.badge.text=t.badge;
        b.set_position(x*f,y*f);b.set_size(w*f,h*f);
        b.show();
        if(!animate)b.set_scale(1,1);
        else{
            if(!was)b.set_scale(0,0);
            move(b,{scale_x:1,scale_y:1,duration:167},was?existing:enter);
        }
    }
    attention(n,on,animate,f){
        n.flashing=on;
        if(n.pulse){
            n.pulse.remove_all_transitions();
            n.pulse.opacity=0;
        }
        if(!on||!animate)return;
        if(!n.pulse){
            n.pulse=new St.Widget({style_class:'wa-pulse',opacity:0,width:42*f,height:42*f});
            n.child.insert_child_below(n.pulse,n.pic);
        }
        // A bounded notification highlight. Keep the static colour until
        // the client clears its hint or the window is activated.
        const next=i=>{
            if(i>=2||!n.flashing||!n.actor.mapped||reduced()){n.pulse.opacity=0;return;}
            const rise=i%2===0;
            n.pulse.ease({opacity:rise?255:0,duration:83,mode:Clutter.AnimationMode.LINEAR,onComplete:()=>next(i+1)});
        };
        next(0);
    }
}
