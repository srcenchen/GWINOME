// WinUI-style taskbar help. Text stays local, only rectangles go to Rust.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {quiet} from './taskCycle.js';

const E=Clutter.EventType,pass=Clutter.EVENT_PROPAGATE;
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const mark=()=>GLib.get_monotonic_time()/1000;
const buttons=Clutter.ModifierType.BUTTON1_MASK|Clutter.ModifierType.BUTTON2_MASK|Clutter.ModifierType.BUTTON3_MASK;
const clean=value=>[...String(value??'').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g,' ').trim()]
    .slice(0,128).join('');
const rect=a=>{
    const [x,y]=a.get_transformed_position(),[w,h]=a.get_transformed_size();
    return [x,y,w,h].map(Math.round);
};
function sound(control){
    const sink=control?.get_default_sink();
    if(!sink)return '声音设置';
    const pct=Math.round(100*sink.volume/Math.max(1,control.get_vol_max_norm()));
    return (clean(sink.description)||'扬声器')+'　'+(sink.is_muted?'已静音　':'')+pct+'%';
}
function power(toggle){
    const p=toggle?._proxy;
    if(!toggle?.visible||!p?.IsPresent||!Number.isFinite(p.Percentage))return '电源与快捷设置 (Win + A)';
    const label=['电池','正在充电','正在使用电池','电量耗尽','已充满','已接通电源','正在使用电池'][p.State]??'电池';
    return label+'　'+Math.round(p.Percentage)+'%';
}
function network(group){
    const c=group?._client;
    if(!c)return '网络和 Internet';
    const active=c.get_primary_connection();
    if(!active)return c.get_activating_connection()?'正在连接…':'未连接';
    const state=['已连接','无 Internet 访问','需要登录','网络连接受限','Internet 访问'][c.connectivity]??'已连接';
    return [clean(active.get_id()),state].filter(Boolean).join('\n');
}
function caption(s,b){
    const q=b.status.quickSettings;
    switch(s.kind){
    case 'task':return clean(s.a.accessible_name);
    case 'start':return '开始';
    case 'view':return '任务视图 (Win + Tab)';
    case 'more':return clean(s.a.accessible_name)||'更多应用';
    case 'desktop':return '显示桌面 (Win + D)';
    case 'tray':return b.overflow?.open?'隐藏图标菜单':'显示隐藏的图标';
    case 'language':return (clean(b.methodName)||(b.lang==='中'?'中文输入法':'键盘布局'))+'\n切换输入法 (Win + 空格)';
    case 'bell':return s.item.face.hint+'\n通知中心 (Win + N)';
    case 'clock':{
        const d=GLib.DateTime.new_now_local();
        const day='日一二三四五六'[d.get_day_of_week()%7];
        return d.get_year()+'年'+d.get_month()+'月'+d.get_day_of_month()+'日　星期'+day+'\n'+d.format('%H:%M:%S');
    }
    case 'system':return '快捷设置 (Win + A)';
    case 'network':return network(q._network);
    case 'sound':return sound(b.mixer?.control);
    case 'power':return power(q._system?._systemItem?.powerToggle);
    case 'indicator':{
        const obj=s.r.i?._indicator;
        return clean(obj?.title)||clean(obj?.accessibleName)||clean(s.r.i?.accessible_name)||
            clean(s.a.accessible_name)||clean(obj?.id);
    }
    case 'recording':return '停止录制';
    }
    return '';
}
function systemIcon(t,b,x){
    const q=b.status.quickSettings;
    const icons=t.node.mirrors??[
        [q._network?._primaryIndicator,'network'],
        [q._volumeOutput?._indicator,'sound'],
        [q._system?._indicator,'power'],
    ];
    for(const [a,kind] of icons){
        if(!a?.mapped||!a.has_allocation())continue;
        const [left,,w]=rect(a);
        if(x>=left-2*scale()&&x<left+w+2*scale())return {anchor:a,kind};
    }
    return {anchor:t.a,kind:t.kind};
}
function cancel(o,name){
    if(o[name])GLib.source_remove(o[name]);
    o[name]=0;
}
function after(o,name,ms,f){
    cancel(o,name);
    o[name]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        o[name]=0;f();return GLib.SOURCE_REMOVE;
    });
}
export class TaskTips {
    constructor(b){
        this.b=b;
        this.serial=0;
        this.warm=0;
        this.targets=new WeakMap();
        this.scope=new St.Widget({visible:false});
        this.hooks=[];
        for(const [obj,event] of [[Main.sessionMode,'updated'],[Main.overview,'showing'],
            [Main.layoutManager,'system-modal-opened'],[global.workspace_manager,'active-workspace-changed']]){
            const id=obj.connect(event,()=>this.dismiss(true));
            this.hooks.push(()=>obj.disconnect(id));
        }
    }
    register(a,spec){
        this.targets.set(a,{a,...spec});
        a.connectObject('notify::mapped',()=>{
            if(!a.mapped&&this.blocked===a)this.blocked=null;
            if(!a.mapped&&this.current?.a===a)this.dismiss(true);
        },'destroy',()=>{
            if(this.blocked===a)this.blocked=null;
            if(this.current?.a===a)this.dismiss(true);
            this.targets.delete(a);
        },this.scope);
    }
    // Only bars and the overflow box see hover motion. We never take a grab.
    watch(host){
        host.connectObject('captured-event',(_a,e)=>{
            const type=e.type();
            if(type!==E.ENTER&&type!==E.MOTION&&type!==E.LEAVE)return pass;
            if(this.b.keyboard?.active)return pass;
            if(type===E.LEAVE){
                if(this.current||this.blocked)after(this,'leaving',1,()=>{
                    if(this.blocked){
                        const [x,y]=global.get_pointer();
                        const [l,t,w,h]=rect(this.blocked);
                        if(x<l||x>=l+w||y<t||y>=t+h)this.blocked=null;
                    }
                    this.check();
                });
                return pass;
            }
            cancel(this,'leaving');
            const [x]=e.get_coords();
            const a=global.stage.get_event_actor(e);
            this.point(a,x,e.get_state());
            return pass;
        },this.scope);
    }
    lookup(a){
        for(let p=a;p;p=p.get_parent()){
            const t=this.targets.get(p);
            if(t)return t;
        }
        return null;
    }
    point(a,x,state){
        const t=this.lookup(a);
        if(!t){this.blocked=null;this.dismiss(false);return;}
        const spec=t.kind==='system'?systemIcon(t,this.b,x):
            t.kind==='clock'&&t.item.face?.hit(x)?{anchor:t.item.face.glyph,kind:'bell'}:
            {anchor:t.a,kind:t.kind};
        if(this.current?.a===t.a&&this.current.anchor===spec.anchor)return;
        if(state&buttons)return;
        this.arm({...t,...spec});
    }
    focus(host,a){
        if(!host){this.focused=null;this.dismiss(true);return;}
        if(this.focused===a&&this.focusId===host.id)return;
        this.focused=a;this.focusId=host.id;
        const t=this.targets.get(a);
        if(!t||host.number||host.inside){this.dismiss(true);return;}
        this.arm({...t,anchor:a,host});
    }
    check(){
        const s=this.current;
        if(!s)return;
        if(!this.valid(s)){this.dismiss(true);return;}
        if(!s.host){
            const [x,y,state]=global.get_pointer();
            const a=global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE,x,y);
            this.point(a,x,state);
        }
    }
    valid(s){
        const b=this.b;
        if(b.stopped||!s.a.mapped||!s.anchor.mapped||Main.sessionMode.isLocked||Main.overview.visible||
            b.pins.drag||b.overflow?.drag||b.context?.isOpen||b.owner._modal||b.snap||
            b.status.quickSettings.menu.isOpen||b.status.dateMenu.menu.isOpen||
            b.owner.switcher?.session||s.r?.i?.menu?.isOpen||s.item?.removed)return false;
        if(s.host){
            if(b.keyboard.session!==s.host||s.host.inside||Main.actionMode!==Shell.ActionMode.POPUP)return false;
        }else if(Main.actionMode!==Shell.ActionMode.NORMAL||b.keyboard?.active)return false;
        if(s.kind==='view'&&!s.host&&b.behavior.get('hover-previews'))return false;
        if(s.kind==='task'&&s.node.windows?.length&&b.behavior.get('hover-previews'))return false;
        if(s.r&&b.overflow?.box.contains(s.a)&&!b.overflow.open)return false;
        return true;
    }
    arm(s){
        if(this.blocked===s.a&&!s.host)return;
        this.blocked=null;
        this.dismiss(false);
        if(!this.policy||!this.valid(s))return;
        this.current=s;
        this.events=global.stage.connect('captured-event',(_a,e)=>{
            if([E.BUTTON_PRESS,E.TOUCH_BEGIN,E.KEY_PRESS,E.SCROLL].includes(e.type())){
                if(!s.host)this.blocked=s.a;
                this.dismiss(true);
            }
            return pass;
        });
        const go=()=>{
            if(s!==this.current)return;
            this.check();
            if(s!==this.current)return;
            this.draw(s);
        };
        if(mark()<this.warm)go();
        else after(this,'open',this.policy.wait,go);
    }
    draw(s){
        const b=this.b;
        if(!this.valid(s)||b.thumbnails.popup||b.owner.switcher?.strip?.popup){this.dismiss(true);return;}
        const text=caption(s,b);
        if(!text){this.dismiss(true);return;}
        const f=scale(),p=this.policy;
        const primary=b.monitors.get(Main.layoutManager.primaryIndex);
        const {monitor:m,bar}=s.item??primary??{};
        if(!m||!bar?.mapped){this.dismiss(true);return;}
        const box=rect(s.anchor);
        if(!s.r||!b.overflow.box.contains(s.a)){
            const [,top,,h]=rect(bar);
            box[1]=top;box[3]=h;
        }
        const key=box.join(',');
        if(s.key===key&&text===s.text)return;
        if(!s.actor){
            const hc=St.Settings.get().high_contrast;
            const style='font-size:'+p.size+'px;font-weight:normal;padding:'+p.padding.join('px ')+'px;'+
                'border-radius:'+p.radius+'px;border:'+p.edge+'px solid '+(hc?'#fff':'rgba(0,0,0,0.095)')+';'+
                (hc?'color:white;background-color:black;':'color:#1b1b1b;background-color:white;box-shadow:0 2px 5px 0 rgba(0,0,0,0.12);');
            const actor=s.actor=new St.Label({style,reactive:false,opacity:0});
            actor.clutter_text.set_single_line_mode(false);
            actor.clutter_text.set_line_wrap(true);
            actor.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
            actor.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
            Main.uiGroup.add_child(actor);
        }
        const a=s.actor;
        if(s.text!==text){
            // Resolve the next width without exposing intermediate bounds on
            // the visible actor, especially at a monitor's right edge.
            const probe=s.shown?new St.Label({style:a.get_style(),reactive:false,opacity:0}):a;
            if(s.shown){
                probe.clutter_text.set_single_line_mode(false);
                probe.clutter_text.set_line_wrap(true);
                probe.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
                probe.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
                Main.uiGroup.add_child(probe);
            }
            probe.ensure_style();
            probe.text=text;
            probe.set_size(-1,-1);
            const width=Math.min(p.max*f,m.width-8*f,Math.ceil(probe.get_preferred_width(-1)[1]));
            const height=Math.ceil(probe.get_preferred_height(width)[1]);
            if(s.shown)probe.destroy();
            s.size=[width,height];
        }
        s.key=key;s.text=text;
        b.send({type:'tip',serial:s.serial=++this.serial,scale:f,anchor:box,
            monitorRect:[m.x,m.y,m.width,m.height],size:s.size});
    }
    receive(plan){
        const s=this.current;
        if(!s?.actor||s.serial!==plan.serial)return;
        if(!this.valid(s)||!plan.box){this.dismiss(true);return;}
        const [x,y,w,h]=plan.box;
        s.actor.set_position(x,y);
        s.actor.set_size(w,h);
        s.actor.text=s.text;
        if(s.shown)return;
        s.shown=true;
        if(this.fading){const old=this.fading;this.fading=null;old.destroy();}
        if(quiet())s.actor.opacity=255;
        else s.actor.ease({opacity:255,duration:83,mode:Clutter.AnimationMode.LINEAR});
        after(this,'expire',this.policy.display,()=>{
            if(!s.host)this.blocked=s.a;
            this.dismiss(false);
        });
        this.tick=GLib.timeout_add(GLib.PRIORITY_DEFAULT,250,()=>{
            this.check();
            if(s!==this.current)return GLib.SOURCE_REMOVE;
            this.draw(s);
            return s===this.current?GLib.SOURCE_CONTINUE:GLib.SOURCE_REMOVE;
        });
    }
    dismiss(now){
        const s=this.current;
        this.current=null;
        for(const name of ['open','leaving','expire','tick'])cancel(this,name);
        if(this.events)global.stage.disconnect(this.events);
        this.events=0;
        if(now){
            this.warm=0;
            if(this.fading){const a=this.fading;this.fading=null;a.destroy();}
        }
        if(!s?.actor)return;
        const a=s.actor;
        if(!now&&s.shown)this.warm=mark()+this.policy.between;
        if(now||quiet()||!s.shown){a.destroy();return;}
        if(this.fading){const old=this.fading;this.fading=null;old.destroy();}
        this.fading=a;
        a.ease({opacity:0,duration:83,mode:Clutter.AnimationMode.LINEAR,onStopped:()=>{
            if(this.fading===a){this.fading=null;a.destroy();}
        }});
    }
    reset(){
        this.dismiss(true);
        this.blocked=null;this.focused=null;this.focusId=null;
        this.scope.destroy();
        this.scope=new St.Widget({visible:false});
        this.targets=new WeakMap();
    }
    destroy(){
        this.dismiss(true);
        this.scope.destroy();
        this.hooks.forEach(f=>f());
    }
}
