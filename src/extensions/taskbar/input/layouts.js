import {ImeTools} from './imeTools.js';
// Input source switcher for the current Fcitx group. No key forwarding or
// inspection of entered text. Mutter owns keybindings and application focus.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getInputSourceManager} from 'resource:///org/gnome/shell/ui/status/keyboard.js';
import {move,enter,leave,existing,press} from '../ui/motion.js';
import {pageStep} from '../ui/wheel.js';

const K=Clutter,E=K.EventType,C=K.ActorAlign.CENTER;
const superMask=K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK;
const service='org.fcitx.Fcitx5',iface='org.fcitx.Fcitx.Controller1';
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const methods=[
    ['switch-input-source','_keybindingAction',Meta.KeyBindingFlags.NONE,1],
    ['switch-input-source-backward','_keybindingActionBackward',Meta.KeyBindingFlags.IS_REVERSED,-1]
];
const label=(text,cls,params={})=>{
    const a=new St.Label({text,style_class:'il-'+cls,y_align:C,...params});
    a.clutter_text.ellipsize=Pango.EllipsizeMode.END;
    a.clutter_text.set_single_line_mode(true);
    return a;
};
function call(name,argument=null){
    return new Promise((resolve,reject)=>{
        const params=argument===null?null:new GLib.Variant('(s)',[argument]);
        Gio.DBus.session.call(service,'/controller',iface,name,params,null,
            Gio.DBusCallFlags.NO_AUTO_START,1100,null,(c,r)=>{
                try{resolve(c.call_finish(r).deepUnpack());}catch(e){reject(e);}
            });
    });
}
function stop(obj,id){
    if(obj[id])GLib.source_remove(obj[id]);
    obj[id]=0;
}
function later(obj,id,ms,fn){
    stop(obj,id);
    obj[id]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        obj[id]=0;
        fn();
        return GLib.SOURCE_REMOVE;
    });
}
export class Layouts{
    constructor(bridge){
        this.b=bridge;
        this.serial=0;
        this.applied=0;
        this.undo=[];
        this.tools=new ImeTools(this,call);
        this.bind();
        this.groups=Gio.DBus.session.signal_subscribe(service,iface,'InputMethodGroupsChanged',
            '/controller',null,Gio.DBusSignalFlags.NONE,()=>this.close(true));
        this.watch=Gio.bus_watch_name(Gio.BusType.SESSION,service,Gio.BusNameWatcherFlags.NONE,
            ()=>{this.online=true;this.b.language();},()=>{this.online=false;this.close(true);this.tools.close(true);this.tools.sync();});
        for(const [a,sig] of [[Main.sessionMode,'updated'],[Main.overview,'showing'],
            [global.workspace_manager,'active-workspace-changed']]){
            const id=a.connect(sig,()=>this.close(true));
            this.undo.push(()=>a.disconnect(id));
        }
    }
    bind(){
        const manager=getInputSourceManager();
        if(!manager?._switchInputSource)return;
        const original=manager._switchInputSource.bind(manager);
        const settings=new Gio.Settings({schema_id:'org.gnome.desktop.wm.keybindings'});
        // Reuse GNOME's accelerators, including any hardware keyboard key.
        // Keep native handling on the lock screen and with multiple XKB sources.
        for(const [name,field,flags,direction] of methods){
            const handler=(...args)=>{
                const e=args[2];
                const native=!this.online||Main.sessionMode.isLocked||Main.overview.visible||
                    Object.keys(manager.inputSources).length>1||manager.keyboardManager?.isLocked()||
                    (Main.actionMode!==Shell.ActionMode.NORMAL&&!this.session&&!this.b.owner._session);
                if(native)return original(...args);
                if(e?.get_flags?.()&K.EventFlags.FLAG_REPEATED)return;
                if(this.session){this.step(direction);return;}
                const i=this.b.owner._session?.m?.index??global.display.focus_window?.get_monitor()??Main.layoutManager.primaryIndex;
                this.open(this.b.monitors.get(i)??this.b.monitors.get(Main.layoutManager.primaryIndex),
                    direction);
            };
            if(!global.display.remove_keybinding(name))continue;
            const install=fn=>Main.wm.addKeybinding(name,settings,flags,Shell.ActionMode.ALL,fn);
            const action=install(handler);
            if(action===Meta.KeyBindingAction.NONE){manager[field]=install(original);continue;}
            manager[field]=action;
            this.undo.push(()=>{
                Main.wm.removeKeybinding(name);
                manager[field]=install(original);
            });
        }
    }
    settings(){
        this.close(true);
        try{Gio.Subprocess.new(['fcitx5-config-qt'],Gio.SubprocessFlags.NONE);}
        catch(e){Main.notifyError('无法打开输入法设置',e.message);}
    }
    async open(item,delta=0){
        this.tools.close(true);
        if(!item||this.b.stopped||Main.sessionMode.isLocked)return;
        if(this.session||this.pending){
            if(delta)this.step(delta);
            else this.close();
            return;
        }
        this.close(true);
        const monitor=item.monitor,f=scale(),area=this.b.behavior.area(monitor.index);
        const s={token:++this.serial,monitor,item,area,f,delta,
            source:global.display.focus_window,held:!!delta,entry:this.b.owner._session?.entry};
        this.pending=s;
        later(this,'watchdog',1700,()=>{if(this.pending===s)this.close(true);});
        try{
            const [[group],[current]]=await Promise.all([call('CurrentInputMethodGroup'),call('CurrentInputMethod')]);
            if(this.pending!==s)return;
            const result=await call('FullInputMethodGroupInfo',group);
            if(this.pending!==s)return;
            s.current=current;
            const methods=result[4].map(row=>[row[0],row[1],row[4],row[5]]);
            this.b.send({type:'layouts',token:s.token,width:Math.floor(area.width/f),
                height:Math.floor(area.height/f),methods});
        }catch(e){
            if(this.pending!==s)return;
            this.close(true);
            if(!delta)Main.notifyError('无法读取输入法列表',e.message);
        }
    }
    receive(data){
        if(data.tools){this.tools.receive(data);return;}
        const s=this.pending;
        if(!s||s.token!==data.token)return;
        stop(this,'watchdog');
        // A short chord should not cause a Wayland keyboard focus roundtrip.
        // Keep accepting extra Space presses while deciding whether to show.
        if(s.held&&(global.get_pointer()[2]&superMask)){
            const keymap=global.stage.context.get_backend().get_default_seat().get_keymap();
            this.keymap=keymap;
            this.state=keymap.connect('state-changed',()=>{
                if(!(global.get_pointer()[2]&superMask))this.present(s,data);
            });
            later(this,'grace',120,()=>this.present(s,data));
        }else this.present(s,data);
    }
    clearPending(){
        stop(this,'grace');
        if(this.state)this.keymap.disconnect(this.state);
        this.state=0;
        this.keymap=null;
        this.pending=null;
    }
    present(s,data){
        if(this.pending!==s)return;
        this.clearPending();
        if(!data.rows.length||!this.sameTarget(s)||this.b.monitors.get(s.monitor.index)!==s.item)return;
        s.data=data;
        s.index=Math.max(0,data.rows.findIndex(r=>r.id===s.current));
        for(let i=0;i<Math.abs(s.delta);i++)
            s.index=data.rows[s.index][s.delta>0?'next':'prev'];
        if(s.held&&!(global.get_pointer()[2]&superMask)){
            if(s.current!==data.rows[s.index].id)this.apply(s,data.rows[s.index].id);
            return;
        }
        if(!s.entry&&(Main.actionMode!==Shell.ActionMode.NORMAL||this.b.owner._modal))return;
        this.session=s;
        try{this.display(s);}catch(e){this.close(true);console.error('Winbar layouts',e,e.stack);}
    }
    sameTarget(s){
        return !this.b.stopped&&!Main.sessionMode.isLocked&&
            (s.entry?this.b.owner._session?.entry===s.entry:s.source===global.display.focus_window);
    }
    display(s){
        const {item,data:d,f,area:a}=s;
        this.b.thumbnails.hide(true);
        this.b.overflow?.close();
        this.b.behavior.reveal(item);
        s.toggle=item.nodes.get('language')?.actor;
        s.toggle?.add_style_pseudo_class('checked');
        const root=s.root=new St.Widget({reactive:true,can_focus:true,width:global.stage.width,height:global.stage.height});
        const clip=new St.Widget({x:a.x,y:a.y,width:a.width,height:a.height,clip_to_allocation:true});
        root.add_child(clip);
        Main.uiGroup.add_child(root);
        const w=d.w*f,h=d.h*f;
        const card=s.card=new St.Widget({reactive:true,style_class:'il-card',
            x:d.x*f,y:d.y*f,width:w,height:h});
        clip.add_child(card);
        const title=label('键盘布局','heading',{x:19*f,y:13*f});
        card.add_child(title);
        const hint=label('Win + 空格','hint',{y:15*f});
        card.add_child(hint);
        hint.x=w-20*f-hint.get_preferred_width(-1)[1];
        const viewport=new St.Widget({x:0,y:d.head*f,width:w,height:d.row*d.visible*f,
            clip_to_allocation:true,reactive:true});
        card.add_child(viewport);
        viewport.connect('scroll-event',(_a,e)=>{
            const delta=pageStep(s,e);
            if(delta)this.step(delta);
            return K.EVENT_STOP;
        });
        s.list=new St.Widget({width:w,height:d.rows.length*d.row*f});
        viewport.add_child(s.list);
        s.highlight=new St.Widget({x:5*f,width:w-10*f,height:(d.row-2)*f,style_class:'il-highlight'});
        s.list.add_child(s.highlight);
        s.mark=new St.Widget({y:18*f,width:3*f,height:22*f,style_class:'il-mark'});
        s.mark.set_pivot_point(0.5,0.5);
        s.highlight.add_child(s.mark);
        s.buttons=d.rows.map((row,i)=>{
            const line=new St.BoxLayout({x_expand:true});
            const badge=label(row.badge,row.badge.length>1?'code':'glyph');
            line.add_child(new St.Bin({width:62*f,child:badge,x_align:K.ActorAlign.FILL}));
            const labels=new St.BoxLayout({orientation:K.Orientation.VERTICAL,y_align:C,
                style_class:'il-words',x_expand:true});
            labels.add_child(label(row.title,'title'));
            labels.add_child(label(row.detail,'detail'));
            line.add_child(labels);
            const b=new St.Button({x:5*f,y:(d.row*i+1)*f,width:w-10*f,height:(d.row-2)*f,
                style_class:'il-choice',track_hover:true,child:line,
                accessible_name:row.title+'，'+row.detail});
            s.list.add_child(b);
            b.connect('clicked',()=>this.choose(s,i));
            press(b,line,b);
            return b;
        });
        const foot=new St.BoxLayout({style_class:'il-foot',x_expand:true});
        foot.add_child(label('更多键盘设置','settings',{x_expand:true}));
        foot.add_child(new St.Icon({icon_name:'go-next-symbolic',icon_size:14,y_align:C}));
        s.more=new St.Button({style_class:'il-more',child:foot,track_hover:true,
            x:0,y:h-d.foot*f,width:w,height:d.foot*f,accessible_name:'更多键盘设置'});
        s.more.connect('clicked',()=>this.settings());
        card.add_child(s.more);
        root.connect('captured-event',(_a,e)=>this.event(s,e));
        if(s.held&&!s.entry){
            // Keep the application's Wayland keyboard focus during the whole
            // chord. A focus leave/enter can consume the first printable key
            // after release, even when the Fcitx change itself was immediate.
            const keymap=global.stage.context.get_backend().get_default_seat().get_keymap();
            const finish=()=>{
                if(this.session===s&&!(global.get_pointer()[2]&superMask))this.choose(s,s.index);
            };
            keymap.connectObject('state-changed',finish,root);
            global.display.connectObject('notify::focus-window',()=>{
                if(this.session===s&&!this.sameTarget(s))this.close(true);
            },root);
            const escape=global.display.grab_accelerator('<Super>Escape',Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
            if(escape===Meta.KeyBindingAction.NONE){
                // On Wayland Win+Esc already belongs to Mutter. Observe that
                // one action while the chooser is open. Leave the shortcut
                // installed and let Mutter restore inhibited shortcuts as usual.
                const wm=global.window_manager;
                const h=wm.connect('filter-keybinding',(_wm,binding)=>{
                    const filtered=Main.wm._filterKeybinding(_wm,binding);
                    if(!filtered&&this.session===s&&binding.get_name()==='restore-shortcuts')
                        this.close();
                    return filtered;
                });
                s.unbind=()=>wm.disconnect(h);
            }else{
                const name=Meta.external_binding_name_for_action(escape);
                Main.wm.allowKeybinding(name,Shell.ActionMode.NORMAL);
                const h=global.display.connect('accelerator-activated',(_d,i)=>{
                    if(this.session===s&&i===escape)this.close();
                });
                s.unbind=()=>{
                    global.display.disconnect(h);
                    global.display.ungrab_accelerator(escape);
                    Main.wm.allowKeybinding(name,Shell.ActionMode.NONE);
                    delete Main.wm._allowedKeybindings[name];
                };
            }
        }else{
            s.grab=Main.pushModal(root,{actionMode:Shell.ActionMode.POPUP});
            if(!s.grab){this.close(true);return;}
            root.grab_key_focus();
            if(s.held){
                const ctrl=new K.KeyController();
                ctrl.connect('modifier-change',c=>{
                    if(this.session!==s)return K.EVENT_PROPAGATE;
                    const [,p,l,k]=c.get_state();
                    if(!((p|l|k)&superMask))this.choose(s,s.index);
                    return K.EVENT_PROPAGATE;
                });
                root.add_action(ctrl);
            }
        }
        this.select(s,s.index,true);
        card.translation_y=10*f;
        move(card,{translation_y:0,duration:250},enter);
    }
    event(s,e){
        if(this.session!==s)return K.EVENT_PROPAGATE;
        const t=e.type();
        if(t===E.BUTTON_PRESS||t===E.TOUCH_BEGIN){
            const hit=global.stage.get_event_actor(e);
            if(!hit||!s.card.contains(hit)){
                this.close();
                this.b.switchAt(e,s.toggle);
                return K.EVENT_STOP;
            }
            return K.EVENT_PROPAGATE;
        }
        if(t!==E.KEY_PRESS&&t!==E.KEY_RELEASE)return K.EVENT_PROPAGATE;
        const key=e.get_key_symbol();
        if(t===E.KEY_RELEASE){
            if(s.held&&(key===K.KEY_Super_L||key===K.KEY_Super_R))this.choose(s,s.index);
            return K.EVENT_PROPAGATE;
        }
        if(key===K.KEY_Escape)this.close();
        else if(key===K.KEY_Tab||key===K.KEY_ISO_Left_Tab){
            s.footer=!s.footer;
            if(s.footer)s.more.add_style_pseudo_class('focus');
            else s.more.remove_style_pseudo_class('focus');
        }else if([K.KEY_Return,K.KEY_KP_Enter].includes(key)||(!s.held&&key===K.KEY_space)){
            if(s.footer)this.settings();
            else this.choose(s,s.index);
        }else if(key===K.KEY_Up||key===K.KEY_Left)this.step(-1);
        else if(key===K.KEY_Down||key===K.KEY_Right)this.step(1);
        else if(key===K.KEY_Home)this.select(s,0);
        else if(key===K.KEY_End)this.select(s,s.buttons.length-1);
        else if(key===K.KEY_space&&s.held&&!(e.get_state()&superMask))this.step(e.get_state()&K.ModifierType.SHIFT_MASK?-1:1);
        return K.EVENT_STOP;
    }
    step(delta){
        if(this.pending){this.pending.delta+=delta;return;}
        const s=this.session;
        if(s)this.select(s,s.data.rows[s.index][delta>0?'next':'prev']);
    }
    select(s,i,now=false){
        if(!now&&s.index===i)return;
        s.footer=false;
        s.more.remove_style_pseudo_class('focus');
        s.buttons[s.index]?.remove_style_pseudo_class('checked');
        s.index=i;
        const b=s.buttons[i];
        b.add_style_pseudo_class('checked');
        const {row,visible}=s.data;
        s.offset=Math.max(0,Math.min(i,Math.max(s.offset??0,i-visible+1)));
        const y=(i*row+1)*s.f;
        if(now){s.highlight.y=y;s.list.translation_y=-s.offset*row*s.f;}
        else{
            move(s.list,{translation_y:-s.offset*row*s.f,duration:167},existing);
            move(s.highlight,{y,duration:167},existing);
        }
        s.root.accessible_name='键盘布局，'+b.accessible_name;
    }
    choose(s,index){
        if(this.session!==s)return;
        const id=s.data.rows[index].id;
        this.close();
        if(id===s.current)return;
        // Submit the switch immediately after popModal. A timer here races
        // the first printable key of a fast typist.
        this.apply(s,id);
    }
    async apply(s,id){
        if(!this.sameTarget(s))return;
        const serial=++this.applied;
        try{
            if(id===s.data.rows[0].id)await call('Deactivate');
            else if(s.data.rows.length===2)await call('Activate');
            else await call('SetCurrentIM',id);
            if(serial!==this.applied||this.b.stopped)return;
            this.b.language();
        }catch(e){if(!this.b.stopped)Main.notifyError('键盘切换失败',e.message);}
    }
    close(now=false){
        stop(this,'watchdog');
        this.clearPending();
        if(this.leaving&&(now||this.session)){this.leaving.destroy();this.leaving=null;}
        const s=this.session;
        if(!s)return;
        this.session=null;
        s.unbind?.();
        s.toggle?.remove_style_pseudo_class('checked');
        if(s.grab){Main.popModal(s.grab);s.grab=null;}
        if(!s.root)return;
        if(now){s.root.destroy();return;}
        s.root.reactive=false;
        s.card.reactive=false;
        for(const b of [...s.buttons,s.more])b.reactive=false;
        this.leaving=s.root;
        move(s.card,{translation_y:10*s.f,duration:167,onComplete:()=>{
            if(this.leaving===s.root){s.root.destroy();this.leaving=null;}
        }},leave);
    }
    destroy(){
        this.close(true);
        this.tools.destroy();
        this.applied++;
        Gio.bus_unwatch_name(this.watch);
        Gio.DBus.session.signal_unsubscribe(this.groups);
        for(const fn of this.undo.splice(0).reverse())fn();
    }
}
