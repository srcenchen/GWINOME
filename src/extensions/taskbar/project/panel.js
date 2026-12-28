// User-session projection flyout. GNOME retains ownership of the binding,
// physical display configuration, confirmation and rollback.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Shell from 'gi://Shell';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,press,slide,easeIn,settle} from '../ui/motion.js';
import {quiet} from '../bar/taskCycle.js';
import {inspect} from './config.js';
import {symbol} from './paint.js';

const K=Clutter, A=Shell.ActionMode, modes=A.NORMAL|A.OVERVIEW;
const theme=()=>St.ThemeContext.get_for_stage(global.stage);
const css=Gio.File.new_for_uri(import.meta.url).get_parent().get_child('panel.css');
const binding='switch-monitor';
const rowNames=['仅电脑屏幕','复制','扩展','仅第二屏幕'];
const trace=(...args)=>{if(GLib.getenv('WIN_PROJECT_TRACE'))console.log('PROJECT',...args);};
const box=(style_class,props={})=>new St.Widget({style_class,...props});
const button=(style_class,accessible_name)=>new St.Button({style_class,accessible_name,can_focus:true,track_hover:true,reactive:true});
const label=(text,size)=>new St.Label({text,style:'font-size:'+size+'px;'});
const place=(parent,actor,x,y,w,h)=>{
    actor.set_position(Math.round(x),Math.round(y));
    if(w!==undefined)actor.set_width(w);
    if(h!==undefined)actor.set_height(h);
    parent.add_child(actor);
    return actor;
};
function center(parent,actor,x,y,max){
    parent.add_child(actor);
    const width=Math.min(max??5000,actor.get_preferred_width(-1)[1]);
    actor.set_position(Math.round(x),Math.round(y-actor.get_preferred_height(width)[1]/2));
    actor.set_width(width);
    return actor;
}
export class Projection {
    constructor(quick){
        this.quick=quick;
        this.settings=new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
        this.reader=new Gio.Settings({schema_id:'org.gnome.desktop.a11y.applications'});
        this.orig=Main.wm._startSwitcher.bind(Main.wm);
        this.theme=theme().get_theme();
        this.theme.load_stylesheet(css);
        this.changes=Main.layoutManager.connect('monitors-changed',()=>this.close(true));
        this.sessionChange=Main.sessionMode.connect('updated',()=>{
            if(Main.sessionMode.isLocked||Main.sessionMode.isGreeter)this.close(true);
        });
        Main.wm.setCustomKeybindingHandler(binding,modes,(...args)=>{
            if(this.session){this.next(1);return;}
            if(Main.actionMode!==A.NORMAL||this.reader.get_boolean('screen-reader-enabled')){
                this.orig(...args);return;
            }
            this.open(true);
        });
    }
    defer(fn){
        if(this.scheduled)GLib.source_remove(this.scheduled);
        this.scheduled=GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
            this.scheduled=0;if(!this.dead&&!Main.sessionMode.isLocked)fn();return GLib.SOURCE_REMOVE;
        });
    }
    fromQuick(){
        this.quick.menu.close(false);
        this.defer(()=>this.open(false));
    }
    open(keyboard){
        if(this.dead||this.session||Main.sessionMode.isLocked||Main.sessionMode.isGreeter||Main.actionMode!==A.NORMAL)return;
        this.close(true);
        try{this.build(keyboard);}catch(e){
            this.close(true);
            console.error('Projection open',e,e.stack);
            Main.notifyError('投影','无法打开面板。请前往显示设置。');
        }
    }
    build(keyboard){
        const index=global.display.get_current_monitor();
        const area=Main.layoutManager.getWorkAreaForMonitor(index);
        const f=theme().scale_factor,sz=Math.max(1,Math.min(1.8,this.settings.get_double('text-scaling-factor')));
        const bodySize=Math.round(14*sz),captionSize=Math.round(12*sz);
        const w=Math.min(area.width-16*f,Math.round(360+(sz-1)*56)*f);
        const h=Math.min(area.height-20*f,Math.round(396+(sz-1)*112)*f);
        const bar=Math.min(50*f,Math.floor(h*.16)),foot=Math.min(49*f,Math.floor(h*.16));
        const space=h-bar-foot;
        const pitch=Math.min(Math.round(58+(sz-1)*20)*f,Math.floor(space/4));
        const left=area.width-w-12*f,top=area.height-h-12*f;
        const root=box('wp-root',{reactive:true,can_focus:true,width:global.stage.width,height:global.stage.height});
        const s=this.session={root,f,index,keyboard,cancel:new Gio.Cancellable(),rows:[],order:[],pending:0,chosen:-1,pitch,bar,
            noMotion:quiet()||St.Settings.get().high_contrast};
        Main.uiGroup.add_child(root);
        const clip=place(root,box('wp-clip',{clip_to_allocation:true}),area.x,area.y,area.width,area.height);
        const card=s.card=place(clip,box('wp-card',{reactive:true,accessible_name:'投影'}),left,top,w,h);
        if(s.noMotion)card.add_style_class_name('wp-static');
        if(St.Settings.get().high_contrast)card.add_style_class_name('wp-contrast');
        const back=s.back=place(card,button('wp-back','返回快捷设置'),5*f,bar/2-15*f,34*f,30*f);
        const arrow=new St.Icon({icon_name:'go-previous-symbolic',icon_size:14});
        back.set_child(arrow);
        if(!s.noMotion)press(back,arrow,root);
        back.connect('clicked',()=>this.back());
        const title=center(card,label('投影',bodySize),46*f,bar/2);
        const edge=title.x+title.width+9*f;
        const keycaps=new St.DrawingArea({width:42*f,height:17*f});
        keycaps.connect('repaint',a=>{
            const c=a.get_context();
            try {
                c.scale(f,f);c.setSourceRGB(.38,.38,.38);
                for(const x of [4,8.5])for(const y of [4.5,9])c.rectangle(x,y,3.5,3.5);
                c.fill();
            }finally{c.$dispose();}
        });
        for(const [x,text] of [[edge,''],[edge+24*f,'P']])
            place(card,new St.Label({style_class:'wp-key',text}),x,bar/2-8*f,16*f,16*f);
        center(card,label('+',10),edge+17*f,bar/2);
        place(card,keycaps,edge,bar/2-8.5*f);
        for(let i=0;i<4;i++){
            const row=place(card,button('wp-row',rowNames[i]),4*f,bar+i*pitch+f,w-8*f,pitch-2*f);
            const group=box('wp-pair',{width:w-8*f,height:pitch-2*f});
            row.set_child(group);
            const icon=place(group,symbol(i,f),13*f,pitch/2-9*f);
            center(group,label(rowNames[i],bodySize),60*f,pitch/2-f,w-74*f);
            if(!s.noMotion)press(row,icon,root);
            row.connect('clicked',()=>this.choose(i));
            s.rows.push(row);
        }
        const status=place(card,box('wp-foot'),0,h-foot,w,foot);
        const link=s.link=place(status,button('wp-link','更多显示设置'),4*f,3*f,w-8*f,foot-7*f);
        const content=box('wp-link-label',{width:w-8*f,height:foot-7*f});
        link.set_child(content);
        center(content,label('更多显示设置',captionSize),12*f,(foot-7*f)/2,w-32*f);
        link.connect('clicked',()=>this.settingsPage());
        s.note=place(card,new St.Label({style_class:'wp-note',text:'',style:'font-size:'+captionSize+'px;'}),17*f,bar+4*pitch+6*f,w-34*f);
        s.note.visible=space-pitch*4>29*f;
        s.marker=place(card,box('wp-active',{visible:false}),5*f,0,3*f,18*f);
        place(card,box('wp-hair'),0,0,w,h);
        s.focus=place(card,box('wp-focus',{visible:false}),0,0,0,0);
        root.connect('captured-event',(_o,e)=>this.event(s,e));
        s.grab=Main.pushModal(root,{actionMode:A.POPUP});
        if(!s.grab){this.close(true);return;}
        root.grab_key_focus();
        s.focusChanged=global.stage.connect('notify::key-focus',()=>{
            const who=global.stage.key_focus;
            if(who!==s.at&&s.order.includes(who)&&s.keyboard)this.focus(s,who);
        });
        if(!s.noMotion){
            // Enter from the taskbar for the shortcut, drift in from the
            // right when navigating within Quick Settings.
            if(keyboard)card.translation_y=h+28*f;
            else card.translation_x=200*f;
            card.opacity=255;
            move(card,{translation_y:0,translation_x:0,duration:250},slide);
        }
        trace('open',index,JSON.stringify([left+area.x,top+area.y,w,h,pitch]),s.noMotion);
        this.load(s);
    }
    async load(s){
        try{
            const data=await inspect(s.cancel);
            if(s!==this.session)return;
            s.data=data;
            const {selected,multi,plans,allowed}=data;
            s.note.text=!allowed?'当前会话无法更改显示模式':!multi?'连接另一台显示器后可使用其他模式':
                (!plans[1]&&selected!==1?'这些屏幕没有可用的共同显示模式':'');
            for(const [i,row] of s.rows.entries()){
                row.checked=selected===i;
                const enabled=selected===i||!!plans[i];
                row.reactive=row.can_focus=enabled;
                row.opacity=enabled?255:100;
                if(selected===i)row.accessible_name=rowNames[i]+'，当前模式';
            }
            s.order=[s.back,...s.rows.filter(r=>r.reactive),s.link];
            s.marker.y=s.bar+selected*s.pitch+Math.round((s.pitch-s.marker.height)/2);
            s.marker.show();
            this.focus(s,s.rows[selected]);
            if(s.pending)this.next(s.pending);
            trace('ready',selected,plans.map(p=>p?1:0).join(''),s.note.text);
        }catch(e){
            if(this.session!==s)return;
            s.note.text='无法读取屏幕信息，请打开显示设置';
            for(const b of s.rows){b.reactive=false;b.can_focus=false;b.opacity=92;}
            s.order=[s.back,s.link];this.focus(s,s.link);
            trace('unavailable',e.message);
        }
    }
    focus(s,target){
        if(!target||s!==this.session)return;
        const prev=s.at;
        s.at=target;
        if(global.stage.key_focus!==target)target.grab_key_focus();
        const parent=target.get_parent();
        const x=target.x+(parent!==s.card?parent.x:0),y=target.y+(parent!==s.card?parent.y:0);
        const gap=s.rows.includes(target)?2*s.f:0;
        const frame=s.focus;
        const old=frame.y+frame.translation_y;
        frame.remove_transition('translation-y');
        frame.set_position(x-gap,y);
        frame.set_size(target.width+gap*2,target.height);
        frame.translation_y=0;
        if(prev&&s.keyboard&&!s.noMotion&&s.rows.includes(prev)&&s.rows.includes(target)&&prev!==target){
            frame.translation_y=old-y;
            move(frame,{translation_y:0,duration:167},settle);
        }
        frame.visible=s.keyboard;
    }
    next(delta,tab=false){
        const s=this.session;
        if(!s||s.busy)return;
        s.keyboard=true;
        if(!s.order.length){s.pending+=delta;return;}
        const list=tab?s.order:s.rows.filter(r=>r.reactive);
        if(!list.length)return;
        const idx=list.indexOf(s.at);
        const start=idx<0?(delta>0?-1:0):idx;
        this.focus(s,list[((start+delta)%list.length+list.length)%list.length]);
        trace('focus',s.rows.indexOf(s.at));
    }
    event(s,e){
        const kind=e.type(),E=K.EventType;
        if(kind===E.BUTTON_PRESS||kind===E.TOUCH_BEGIN){
            const [x,y]=e.get_coords();
            if(!s.card.contains(global.stage.get_actor_at_pos(K.PickMode.REACTIVE,x,y))){
                this.close();return K.EVENT_STOP;
            }
            s.keyboard=false;s.focus.hide();
        }
        if(kind!==E.KEY_PRESS)return K.EVENT_PROPAGATE;
        const k=e.get_key_symbol(),shift=e.get_state()&K.ModifierType.SHIFT_MASK;
        if(k===K.KEY_Escape)this.close();
        else if(k===K.KEY_BackSpace)this.back();
        else if(k===K.KEY_Tab||k===K.KEY_ISO_Left_Tab)this.next(shift?-1:1,true);
        else if([K.KEY_Up,K.KEY_Left].includes(k))this.next(-1);
        else if([K.KEY_Down,K.KEY_Right].includes(k))this.next(1);
        else if([K.KEY_p,K.KEY_P,K.KEY_Display].includes(k))this.next(shift?-1:1);
        else if(k===K.KEY_Home||k===K.KEY_End){
            s.keyboard=true;
            this.focus(s,s.rows.filter(a=>a.reactive).at(k===K.KEY_Home?0:-1));
        }else if([K.KEY_Return,K.KEY_KP_Enter,K.KEY_space].includes(k)){
            if(s.at===s.link)this.settingsPage();
            else if(s.at===s.back)this.back();
            else this.choose(s.rows.indexOf(s.at));
        }
        return K.EVENT_STOP;
    }
    back(){
        if(!this.session)return;
        this.close(true);
        this.defer(()=>this.quick.menu.open());
    }
    settingsPage(){
        this.close();
        const local=GLib.build_filenamev([GLib.get_home_dir(),'.local','bin','gnome-control-center']);
        try{
            Gio.Subprocess.new([GLib.file_test(local,GLib.FileTest.IS_EXECUTABLE)?local:'gnome-control-center','display'],Gio.SubprocessFlags.NONE);
        }catch(e){Main.notifyError('投影','无法打开显示设置');}
    }
    async choose(i){
        const s=this.session;
        if(!s?.data||s.busy||i<0)return;
        if(i===s.data.selected){this.close();return;}
        if(!s.data.plans[i])return;
        s.busy=true;
        try{
            await s.data.verify(i);
            if(s!==this.session)return;
            if(Main.actionMode!==A.POPUP||Main.sessionMode.isLocked){this.close(true);return;}
            trace('verified',i);
            // Release the popup grab before Mutter opens its own native
            // confirmation. No automatic approval, no retry on stale serial.
            this.close(true,false);
            // Give the compositor a frame to release the popup and unmap its actors.
            await new Promise(done=>GLib.timeout_add(GLib.PRIORITY_DEFAULT,60,()=>{done();return GLib.SOURCE_REMOVE;}));
            if(this.dead||this.session||Main.actionMode!==A.NORMAL)return;
            await s.data.apply(i);
            trace('submitted',i);
        }catch(e){
            if(s.cancel.is_cancelled())return;
            trace('rejected',i,e.message);
            if(this.session===s)this.close(true);
            if(!Main.sessionMode.isLocked)Main.notifyError('未能更改投影方式','请检查显示器连接，或在显示设置中选择其他分辨率。');
        }
    }
    close(now=false,cancel=true){
        if(this.leaving){this.leaving.destroy();this.leaving=null;}
        const s=this.session;
        if(!s)return;
        this.session=null;
        if(cancel)s.cancel.cancel();
        if(s.focusChanged)global.stage.disconnect(s.focusChanged);
        if(s.grab)Main.popModal(s.grab);
        trace('close',!!now);
        if(now||s.noMotion){s.root.destroy();return;}
        this.leaving=s.root;
        for(const a of [s.root,s.card,s.back,s.link,...s.rows])a.reactive=false;
        move(s.card,{translation_y:s.card.height+28*s.f,duration:167,onComplete:()=>{
            if(this.leaving===s.root){this.leaving=null;s.root.destroy();}
        }},easeIn);
    }
    destroy(){
        this.dead=true;this.close(true);
        if(this.scheduled)GLib.source_remove(this.scheduled);
        Main.wm.setCustomKeybindingHandler(binding,modes,this.orig);
        Main.layoutManager.disconnect(this.changes);
        Main.sessionMode.disconnect(this.sessionChange);
        this.theme.unload_stylesheet(css);
    }
}
