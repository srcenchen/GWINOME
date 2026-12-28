import * as Buttons from './ui/buttons.js';
import {prepareStyle} from './ui/prepareStyle.js';
import {material} from './ui/material.js';
import {TaskFace,TaskArtwork} from './bar/taskFace.js';
import {Inbox,ClockFace,shiftTray} from './bar/bell.js';
import {Activity} from './bar/activity.js';
import {Express} from "./input/express.js";
import {StatusGlyphs} from './bar/statusGlyphs.js';
import {Mixer} from './panels/mixer.js';
import {RunLauncher} from './start/run.js';
import {Layouts} from './input/layouts.js';
import {Reveal} from './windows/reveal.js';
import {TaskSlots} from './bar/slots.js';
import {JumpList} from './bar/jump.js';
import {Snap} from './windows/snap.js';
import {ApplicationIndex} from './windows/windowPolicy.js';
import {Center} from './panels/center.js';
import {FocusSession} from './panels/focus.js';
import {Navigation} from './bar/navigation.js';
import {Behavior} from './bar/behaviors.js';
// Wayland adapter. Window handles, struts and GNOME input grabs are private
// to Mutter. Rust owns the task model, positioning and click decisions.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {move,press,enter,leave,flyout,highlight,existing} from './ui/motion.js';
import {Thumbnails} from './bar/thumbnails.js';
import {Pinning} from './bar/pins.js';
import {Overflow} from './bar/tray.js';
import {styleFlyouts} from "./panels/flyouts.js";

const center=Clutter.ActorAlign.CENTER;
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const img=(name,size)=>new St.Icon({icon_name:name,icon_size:size});
const pane=(name,props={})=>new St.BoxLayout({style_class:name,...props});
function callFcitx(method,cb) {
    Gio.DBus.session.call('org.fcitx.Fcitx5','/controller','org.fcitx.Fcitx.Controller1',method,
        null,null,Gio.DBusCallFlags.NO_AUTO_START,1200,null,(c,r)=>{
            try {const v=c.call_finish(r).deepUnpack();cb?.(v);} catch(_e){}
        });
}
function watch(obj,sig,cb,store){
    const id=obj.connect(sig,cb);
    store.push(()=>obj.disconnect(id));
}
// AppSystem rebuilds its cache asynchronously. Gio may already have the
// updated desktop entry while Shell has no corresponding Shell.App yet.
function desktopApp(info){
    const launch=()=>info.launch([],global.create_app_launch_context(0,-1));
    return {
        get_id:()=>info.get_id(),get_name:()=>info.get_display_name(),
        get_app_info:()=>info,activate:launch,open_new_window:launch,
        create_icon_texture:size=>new St.Icon({gicon:info.get_icon()??Gio.icon_new_for_string('application-x-executable'),icon_size:size})
    };
}
import {TaskTips} from './bar/taskTips.js';
export class Bridge {
    constructor(owner){
        this.owner=owner;
        this.tracker=Shell.WindowTracker.get_default();
        this.apps=Shell.AppSystem.get_default();
        this.monitors=new Map();
        this.parked=new Map();
        this.handles=new Map();
        this.known=new Map();
        this.lang='中';
        this.hooks=[];
        this.windowHooks=new Map();
        this.iconRects=new WeakMap();
        this.retry=0;
        this.primary=Main.panel;
        this.status=Main.panel.statusArea;
        this.top=Main.layoutManager.panelBox;
        this.banner=Main.messageTray._bannerBin;
        this.bannerStyle=this.banner.get_style();
        this.wasVisible=this.top.visible;
        this.saved=[];
        this.scale=scale();
        this.wantApps=true;
        this.revision=0;
        this.pins=new Pinning(this);
        this.thumbnails=new Thumbnails(this);
        this.tips=new TaskTips(this);
        this.behavior=new Behavior(this);
        this.launcher=new RunLauncher(this);
        this.mixer=new Mixer(this);
        this.keyboard=new Navigation(this);
        this.statusToken=0;
        this.calendarToken=0;
        this.focus=new FocusSession(this);
        this.inbox=new Inbox(this);
        this.activity=new Activity(this);
        this.snapping=new Snap(this);
        this.slots=new TaskSlots(this);
        this.express=new Express(this);
        this.revealDesk=new Reveal(this);
        this.start();
        this.layouts=new Layouts(this);
        const q=()=>this.queue();
        for (const sig of ['notify::focus-window','window-created','window-entered-monitor','window-left-monitor','window-demands-attention','window-marked-urgent'])
            watch(global.display,sig,q,this.hooks);
        watch(global.workspace_manager,'active-workspace-changed',()=>{this.thumbnails.reset();q();},this.hooks);
        watch(Main.layoutManager,'system-modal-opened',()=>this.thumbnails.reset(),this.hooks);
        watch(global.display,'notify::focus-window',()=>{
            if (global.display.focus_window&&!this.keyboard.active){this.overflow?.close();this.thumbnails.hide(true);}
        },this.hooks);
        watch(this.tracker,'tracked-windows-changed',q,this.hooks);
        watch(this.apps,'app-state-changed',q,this.hooks);
        watch(this.tracker,'notify::focus-app',q,this.hooks);
        for(const signal of ['map','destroy','minimize','unminimize'])watch(global.window_manager,signal,q,this.hooks);
        const changed=()=>{
            if(this.rescan)GLib.source_remove(this.rescan);
            this.rescan=GLib.timeout_add(GLib.PRIORITY_DEFAULT,110,()=>{
                this.rescan=0;this.wantApps=true;this.queue();return GLib.SOURCE_REMOVE;
            });
        };
        watch(this.apps,'installed-changed',changed,this.hooks);
        this.iconPrefs=new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
        this.iconsChanged=changed;
        watch(St.TextureCache.get_default(),'icon-theme-changed',changed,this.hooks);
        watch(Gio.AppInfoMonitor.get(),'changed',changed,this.hooks);
        // Editors, package managers and flatpak export files by atomic rename.
        for(const dir of new Set([GLib.get_user_data_dir(),...GLib.get_system_data_dirs()])){
            const path=Gio.File.new_for_path(dir+'/applications');
            if(!path.query_exists(null))continue;
            try{
                const monitor=path.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES,null);
                watch(monitor,'changed',changed,this.hooks);
                this.hooks.push(()=>monitor.cancel());
            }catch(_e){/* The app info monitor remains active. */}
        }
        watch(this.owner.shortcuts,'changed',(_s,key)=>{
            if(key==='start-layout'||key.startsWith('start-show-'))this.owner.clearCache();
        },this.hooks);
        for(const key of ['start-pins','start-folders'])
            watch(this.owner.shortcuts,'changed::'+key,()=>this.pins.groups.changed(),this.hooks);
        watch(global.settings,'changed::favorite-apps',()=>this.pins.favoritesChanged(),this.hooks);
        watch(this.status.dateMenu._clock,'notify::clock',q,this.hooks);
        watch(Main.layoutManager,'monitors-changed',()=>{this.reset();q();},this.hooks);
        watch(St.ThemeContext.get_for_stage(global.stage),'notify::scale-factor',()=>{this.reset();q();},this.hooks);
        watch(this.status.quickSettings._indicators,'notify::allocation',q,this.hooks);
        watch(Main.overview,'showing',()=>{this.thumbnails.reset();this.overflow?.close();this.context?.close();},this.hooks);
        this.subscription=Gio.DBus.session.signal_subscribe(null,'org.kde.kimpanel.inputmethod',null,null,null,
            Gio.DBusSignalFlags.NONE,(_c,_sender,_p,_i,name)=>{
                if(name==='UpdateProperty'||name==='RegisterProperties'||name==='Enable')this.language();
            });
        this.language();
        this.queue();
    }
    language(){
        if(this.langPending)return;
        this.langPending=GLib.timeout_add(GLib.PRIORITY_DEFAULT,35,()=>{
            this.langPending=0;
            callFcitx('CurrentInputMethodInfo',([id,methodName,,,label,locale])=>{
                if(this.stopped||!id)return;
                const code=locale?.split(/[-_]/)[0]||'';
                const lang=code==='zh'?'中':code==='en'?'英':
                    [...(code||label||'文')].slice(0,2).join('').toUpperCase();
                if(lang!==this.lang){this.lang=lang;this.queue();}
                this.methodName=methodName;
                this.layouts.method=id;
                this.layouts.tools.sync();
            });
            return GLib.SOURCE_REMOVE;
        });
    }
    start(){
        this.artwork?.destroy();
        this.artwork=new TaskArtwork();
        this.proc=Gio.Subprocess.new([this.owner.path+'/winbar'],Gio.SubprocessFlags.STDIN_PIPE|Gio.SubprocessFlags.STDOUT_PIPE);
        this.pins.groups.reset();
        this.writer=this.proc.get_stdin_pipe();
        this.reader=new Gio.DataInputStream({base_stream:this.proc.get_stdout_pipe()});
        this.pending=[];
        this.lastSnapshot=null;
        this.busy=false;
        this.read(this.reader);
    }
    read(stream) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT,null,(_s,res)=>{
            if(this.stopped||stream!==this.reader)return;
            try{
                const [str]=stream.read_line_finish_utf8(res);
                if(str===null){
                    this.reset();
                    this.top.show();
                    if(this.retry++<2){this.start();this.wantApps=true;this.queue();}
                    return;
                }
                const data=JSON.parse(str);
                if(data?.bars)this.render(data);
                if(data?.updates)this.activity.receive(data.updates);
                if(data?.organized)this.pins.groups.receive(data.organized);
                if(data?.express)this.express.receive(data.express);
                if(data?.reveal)this.revealDesk.receive(data.reveal);
                if(data?.mixer)this.mixer.receive(data.mixer);
                if(data?.status)this.glyphs?.receive(data.status);
                if(data?.tip)this.tips.receive(data.tip);
                if(data?.layouts)this.layouts.receive(data.layouts);
                if(data?.calendar)this.center?.receive(data.calendar);
                if(data?.indicator)this.overflow?.fit(data);
                if(data?.thumbnails)this.thumbnails.receive(data.thumbnails);
                if(data?.snap)this.snapping.receive(data);
                if(data?.assist)this.snapping.assist(data.assist);
                if(data?.desktops)this.owner.switcher?.strip.receive(data.desktops);
                if(data?.switcher)this.owner.switcher?.receive(data.switcher);
                if(data?.action)this.dispatch(data.monitor,data.action);
            }catch(e){console.error('Winbar',e,e.stack);}
            this.read(stream);
        });
    }
    send(event,encoded=null) {
        if(this.stopped)return;
        // Partial progress/scroll commands can mutate the worker separately.
        // A later full state must still be able to undo them.
        if(event.type==='activity'||event.type==='scroll'||event.type==='number'||event.type==='click')
            this.lastSnapshot=null;
        this.pending.push(new TextEncoder().encode((encoded??JSON.stringify(event))+'\n'));
        this.flush();
    }
    flush(){
        if(this.busy||!this.pending.length||this.stopped)return;
        this.busy=true;
        const stream=this.writer, bytes=this.pending.shift();
        stream.write_all_async(bytes,GLib.PRIORITY_DEFAULT,null,(_s,res)=>{
            if(this.stopped||stream!==this.writer)return;
            try{stream.write_all_finish(res);}catch(e){console.error(e);}
            this.busy=false;
            this.flush();
        });
    }
    queue(){
        if(this.idle||this.stopped)return;
        this.idle=GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
            this.idle=0;this.snapshot();return GLib.SOURCE_REMOVE;
        });
    }
    updateManager(){
        // Tell the local task manager which process IDs own actual application
        // windows across workspaces. No window titles or input contents.
        const id='local.winbar.TaskManager';
        const app=this.apps.lookup_app(id+'.desktop');
        if(!app||app.state!==Shell.AppState.RUNNING||Main.sessionMode.isLocked){
            this.managerState=null;
            return;
        }
        const pid=app.get_windows().find(w=>!w.skip_taskbar)?.get_pid();
        if(!pid)return;
        const clients=new Set();
        for(const a of this.apps.get_running())for(const w of a.get_windows()){
            if(!w.skip_taskbar&&w.get_pid()>0)clients.add(w.get_pid());
        }
        const list=Array.from(clients).sort((a,b)=>a-b);
        const state=pid+':'+list.join(',');
        if(state===this.managerState)return;
        this.managerState=state;
        // Address only the D-Bus client owning this application's name and
        // verify it matches the local executable before delivering the set.
        const send=async()=>{
            const bus=Gio.DBus.session;
            const query=(method,name)=>bus.call('org.freedesktop.DBus','/org/freedesktop/DBus','org.freedesktop.DBus',method,new GLib.Variant('(s)',[name]),null,Gio.DBusCallFlags.NO_AUTO_START,800,null);
            const [owner]=(await query('GetNameOwner',id)).deepUnpack();
            const [process]=(await query('GetConnectionUnixProcessID',owner)).deepUnpack();
            if(this.stopped||this.managerState!==state||Main.sessionMode.isLocked||pid!==process||
                GLib.file_read_link('/proc/'+pid+'/exe')!==this.owner.path+'/winbar-manager')return;
            await bus.call(owner,'/local/winbar/TaskManager','org.gtk.Actions','Activate',
                new GLib.Variant('(sava{sv})',['window-pids',[new GLib.Variant('au',list)],{}]),null,
                Gio.DBusCallFlags.NO_AUTO_START,900,null);
        };
        send().catch(()=>{if(this.managerState===state)this.managerState=null;});
    }
    snapshot(){
        this.updateManager();
        const f=scale(),q=this.status.quickSettings;
        if(!q?._indicators||!this.status.dateMenu)return;
        const all=this.behavior.get('all-displays');
        const statusWidth=Math.ceil(q._indicators.get_preferred_width(-1)[1]/f)+14;
        const monitors=Main.layoutManager.monitors.filter(m=>all||m.index===Main.layoutManager.primaryIndex).map(m=>({
            id:m.index,width:Math.round(m.width/f),scale:f,
            recording:!!this.owner.snips?.ui.screencast_in_progress,
            showTray:m.index===Main.layoutManager.primaryIndex,
            trayPitch:34,trayCount:m.index===Main.layoutManager.primaryIndex?(this.overflow?.count??0):0,
            statusWidth
        }));
        if(!monitors.length)return;
        let entries;
        if(this.wantApps){
            entries=Gio.AppInfo.get_all().filter(a=>a.get_id()&&a.should_show())
                .sort((a,b)=>a.get_name().localeCompare(b.get_name(),'zh-CN'));
            this.applicationIndex=new ApplicationIndex(entries);
            this.catalogIndex=new Map(entries.map(a=>{
                const id=a.get_id(),app=this.apps.lookup_app(id);
                const fresh=app&&app.get_name()===a.get_display_name()&&
                    a.get_icon()?.to_string()===app.get_app_info()?.get_icon()?.to_string();
                return [id,fresh?app:desktopApp(a)];
            }));
        }
        const windows=[], handles=new Map(), known=new Map();
        const current=global.display.focus_window;
        const workspace=global.workspace_manager.get_active_workspace();
        const wins=global.display.get_tab_list(0,workspace);
        for(const w of wins){
            if(w.skip_taskbar)continue;
            const app=this.appForWindow(w);
            if(!app)continue;
            const id=app.get_id(),n=w.get_stable_sequence();
            if(!this.windowHooks.has(w)){
                const hooks=[];
                for(const sig of ['notify::wm-class','notify::gtk-application-id','notify::minimized','notify::demands-attention','notify::urgent','notify::skip-taskbar','workspace-changed'])
                    watch(w,sig,()=>this.queue(),hooks);
                watch(w,'notify::minimized',()=>{if(!w.minimized)this.revealDesk.forget(w);},hooks);
                watch(w,'unmanaged',()=>{this.windowHooks.delete(w);this.queue();},hooks);
                this.windowHooks.set(w,hooks);
            }
            known.set(id,app);handles.set(n,w);
            windows.push([id,n,w.get_monitor(),(current===w||w.has_focus())&&!w.minimized,!this.focus.running&&(w.urgent||w.demands_attention)]);
        }
        for(const [win,off] of this.windowHooks)if(!handles.has(win.get_stable_sequence())){
            off.forEach(fn=>fn());this.windowHooks.delete(win);
        }
        this.handles=handles;
        this.snapping.prune(handles);
        this.known=known;
        const pinned=global.settings.get_strv('favorite-apps').filter(id=>this.catalogIndex?.has(id)||
            this.apps.lookup_app(id)&&Gio.DesktopAppInfo.new(id));
        const icons={};
        for(const id of [...new Set([...pinned,...known.keys()])]){
            const g=(this.catalogIndex?.get(id)??this.getApp(id))?.get_app_info()?.get_icon();
            const name=id==='org.gnome.Ptyxis.desktop'?'utilities-terminal':
                g?.get_names?.()[0]??g?.get_file?.()?.get_path?.();
            if(name)icons[id]=name;
        }
        this.artwork.observe(icons,this.iconsChanged);
        const now=GLib.DateTime.new_now_local();
        const displays=Main.layoutManager.monitors.map(m=>({id:m.index,x:m.x,y:m.y,
            width:m.width,height:m.height,scale:f}));
        const msg={type:'state',icons,iconTheme:this.iconPrefs.get_string('icon-theme'),monitors,displays,windows,pinned,activity:this.activity.snapshot(),bell:this.inbox.state(),lang:this.lang,clock:this.behavior.time(now),
            alignLeft:this.behavior.get('align-left'),desktopCorner:this.behavior.get('desktop-corner'),
            taskView:this.behavior.get('task-view'),allWindows:!all||this.behavior.get('all-windows')};
        this.pins.order=this.pins.order.filter(id=>known.has(id)||pinned.includes(id));
        msg.order=this.pins.order;
        msg.reveal=this.reveal;this.reveal=null;
        if(this.wantApps){
            msg.apps=entries.map(a=>[a.get_id(),a.get_categories?.()??'']);
            this.nextCatalog=Array.from(this.catalogIndex.values());
            this.revision++;
            this.wantApps=false;
        }
        msg.revision=this.revision;
        // map/focus/app-tracker/allocation events can describe the same
        // desktop in successive main-loop turns. Fold only full, idempotent
        // snapshots. Always forward commands, catalog updates and reveals.
        const key=msg.apps||msg.reveal!=null?null:JSON.stringify(msg);
        if(key!==null&&this.lastSnapshot===key&&this.monitors.size&&!this.pins.drag)return;
        this.lastSnapshot=key;
        this.send(msg,key);
    }
    refreshMenu(focus=null){
        if(this.menuDirty&&!this.pins.drag){
            this.menuDirty=false;
            this.pins.dismiss();
            this.owner._session?.refresh(focus);
        }
    }
    create(m,frame){
        // Preserve the icon textures of a disabled secondary bar. Creating
        // their Clutter children again during a strut update races allocation.
        const prev=this.parked.get(m.index);
        if(prev){
            this.parked.delete(m.index);
            prev.removed=false;
            prev.stowed=false;
            prev.bar.translation_y=0;
            prev.bar.show();
            Main.layoutManager.trackChrome(prev.bar,{affectsStruts:!this.behavior.hiddenMode,trackFullscreen:true});
            this.monitors.set(m.index,prev);
            if(this.behavior.hiddenMode)this.behavior.defer(prev);
            return prev;
        }
        const s=frame.scale;
        const bar=new St.Widget({reactive:true,style_class:'winbar',x:m.x,y:m.y+m.height-frame.h*s,width:m.width,height:frame.h*s});
        // A separate actor holds central buttons. Its children have explicit
        // coordinates from Rust, so labels and translated names cannot reflow it.
        const strip=new St.Widget({width:bar.width,height:bar.height});
        bar.add_child(strip);
        const item={bar,strip,monitor:m,nodes:new Map(),retiring:new Map()};
        this.tips.watch(bar);
        bar.connect('captured-event',(_a,e)=>{
            const type=e.type(),E=Clutter.EventType;
            // Pinning takes a modal grab on press, before the button sees it.
            if(type===E.BUTTON_PRESS||type===E.TOUCH_BEGIN)
                this.thumbnails.press(item,global.stage.get_event_actor(e));
            if(type!==E.BUTTON_PRESS&&type!==E.BUTTON_RELEASE&&type!==E.SCROLL)return Clutter.EVENT_PROPAGATE;
            const a=global.stage.get_event_actor(e);
            if(type!==E.SCROLL && e.get_button()===3){
                if(type===E.BUTTON_PRESS && a && item.clock?.contains(a)){
                    item.clockPressed=true;
                    return Clutter.EVENT_STOP;
                }
                if(type===E.BUTTON_RELEASE && item.clockPressed){
                    item.clockPressed=false;
                    if(a&&item.clock.contains(a))this.clockMenu(item);
                    return Clutter.EVENT_STOP;
                }
            }
            if(type===E.BUTTON_RELEASE){
                if(e.get_button()===3&&item.pendingContext){
                    item.pendingContext=false;
                    if(a===bar||a===strip)this.barMenu(item,e.get_coords()[0]);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }
            if(type===E.BUTTON_PRESS){
                item.clockPressed=false;
                item.pendingContext=(a===bar||a===strip)&&e.get_button()===3;
                if(item.pendingContext)return Clutter.EVENT_STOP;
            }
            if((a&&strip.contains(a))||(a===bar&&e.get_coords()[0]<bar.x+(item.nodes.get('tray')?.pos??item.nodes.get('language')?.pos??0)*s))
                return this.pins.begin(e,item);
            return Clutter.EVENT_PROPAGATE;
        });
        Main.layoutManager.addChrome(bar,{affectsStruts:!this.behavior.hiddenMode,trackFullscreen:true});
        // addChrome maps the bar first, then lowers it below the popup
        // window group. Insert its backdrop only after that restack, or
        // a monitor/scale rebuild can leave the blur above the icons.
        material(bar);
        this.behavior.attach(item);
        this.monitors.set(m.index,item);
        if(this.monitors.size===1)this.layouts?.tools.refresh();
        if(m.index===Main.layoutManager.primaryIndex){
            this.overflow=new Overflow(Main.panel,this.owner.path,this,item);
            styleFlyouts(this.status,m,s,this.saved);
            this.center=new Center(this,m,s,frame.media);
            for(const {menu} of [this.status.quickSettings,this.status.dateMenu])
                this.saved.push(prepareStyle(menu.actor,menu));
            this.saved.push(()=>{this.center.destroy();this.center=null;});
            this.overflow.button.get_parent().remove_child(this.overflow.button);
        }
        return item;
    }
    native(indicator,kind,item){
        const container=indicator.container;
        const parent=container.get_parent();
        const index=parent.get_children().indexOf(container);
        const side=indicator.menu._arrowSide;
        parent.remove_child(container);
        indicator.menu._arrowSide=St.Side.BOTTOM;
        indicator.add_style_class_name('win-native');
        const old=indicator.get_style();
        indicator.set_style('-natural-hpadding: 0px; -minimum-hpadding: 0px; padding:0 4px;');
        if(kind==='clock'){
            const prev=indicator._clockDisplay;
            const label=pane('flow-clock',{orientation:Clutter.Orientation.VERTICAL,y_align:center,x_align:center,x_expand:true});
            for(let n=0;n<2;n++)label.add_child(new St.Label({x_align:center}));
            const original=prev.get_parent();
            const face=new ClockFace(item,label);
            const description=indicator.accessible_description;
            indicator.remove_child(original);
            indicator.set_style('-natural-hpadding:0px; -minimum-hpadding:0px; padding:0;');
            indicator.add_child(face.root);
            this.saved.push(()=>{
                face.root.destroy();
                indicator.accessible_description=description;
                indicator.add_child(original);
            });
        } else {
            const base=indicator._indicators;
            // The clock now shows quiet mode. Keep the native quick-settings
            // switch and its settings binding, not a second grey bell.
            const muted=indicator._doNotDisturb;
            if(muted?.get_parent()===base){
                const index=base.get_children().indexOf(muted);
                base.remove_child(muted);
                this.saved.push(()=>{
                    if(!muted.get_parent())base.insert_child_at_index(muted,index);
                });
                this.queue();
            }
            const store=new Map();
            const tune=()=>{
                for(const group of base.get_children()){
                    if(!group.visible)continue;
                    for(const pic of group.get_children()){
                        if(!(pic instanceof St.Icon)||store.has(pic))continue;
                        store.set(pic,pic.icon_size);
                        pic.icon_size=18;
                    }
                }
            };
            tune();
            const id=base.connect('notify::allocation',tune);
            this.saved.push(()=>{base.disconnect(id);for(const group of base.get_children())for(const pic of group.get_children())if(store.has(pic))pic.icon_size=store.get(pic);});
            const p=indicator._system?._indicator;
            if(p){
                // GIcon changes need not notify icon-name (e.g. a battery
                // plugged back into a running desktop). Use the actual source.
                const toggle=indicator._system._systemItem?.powerToggle;
                const source=toggle??p;
                const update=()=>{p.visible=toggle?toggle.visible:p.icon_name!=='system-shutdown-symbolic';};
                update();
                const handler=source.connect(toggle?'notify::visible':'notify::icon-name',update);
                this.saved.push(()=>{source.disconnect(handler);p.show();});
            }
        }
        if(kind==='system')this.glyphs.primary();
        this.saved.push(()=>{
            indicator.menu.close({animate:false});
            indicator.menu._arrowSide=side;
            indicator.remove_style_class_name('win-native');
            indicator.set_style(old);
            container.get_parent()?.remove_child(container);
            parent.insert_child_at_index(container,index);
        });
        return container;
    }
    node(item,t,primary,barHeight){
        const svg=(name,size)=>new St.Icon({gicon:Gio.icon_new_for_string(this.owner.path+'/icons/'+name+'.svg'),icon_size:size});
        let child,klass='win-tile',name=t.label;
        const k=t.kind;
        if(k==='recording')return this.owner.snips?.recordButton();
        if(primary&&k==='system')return {actor:this.native(this.status.quickSettings,k,item)};
        if(primary&&k==='clock')return {actor:this.native(this.status.dateMenu,k,item)};
        if(primary&&k==='indicators')return {actor:this.overflow.pinned};
        if(k==='tray')return primary?{actor:this.overflow.button}:null;
        let line,pic,stack,mirrors,face;
        if(k==='task'){
            const app=this.getApp(t.id);
            if(!app)return null;
            name=app.get_name();
            // Keep the painted face and indicator at the original Rust geometry.
            // The transparent parent also accepts clicks on the bottom edge.
            klass='win-task-target';
            child=new St.Widget({style_class:'win-tile',width:t.w*scale(),height:t.h*scale()});
            const glyph=this.artwork.icon(t,this.catalogIndex?.get(t.id)??app);
            pic=glyph?new St.Icon({gicon:glyph,icon_size:t.size}):app.create_icon_texture(t.size);
            pic.set_position((t.dx??8)*scale(),(t.dy??8)*scale());
            child.add_child(pic);
            stack=new St.Widget({style_class:'win-stack'});
            child.add_child(stack);
            line=new St.DrawingArea({reactive:false});
            child.add_child(line);
        }else if(k==='start'||k==='view'){
            face=new TaskFace(k,svg,scale());
            child=face.root;
        }
        else if(k==='desktop'){child=new St.Widget();klass='win-desktop';}
        else if(k==='more')child=img('view-more-horizontal-symbolic',16);
        else if(k==='system'){
            child=pane('win-mirror',{height:t.h*scale(),y_expand:true});
            mirrors=this.glyphs.mirror(child);
        }else{
            child=new St.Label({text:t.label,style_class:k==='clock'?'flow-clock':'win-language',y_align:center});
            if(k==='clock'){
                child.clutter_text.set_line_alignment(Pango.Alignment.CENTER);
                child.x_align=center;
                child=new ClockFace(item,child).root;
            }
        }
        if(k!=='task'&&klass==='win-tile')klass+=' win-hover-native';
        const actor=new St.Button({style_class:klass,child,track_hover:true,reactive:true,can_focus:true,
            accessible_name:name,button_mask:Buttons.primary|Buttons.middle|Buttons.secondary});
        if(mirrors)actor.connect('captured-event',(_a,e)=>this.mixer.rightClick(e,mirrors));
        if(face)face.bind(actor);
        else if(k!=='desktop')press(actor,pic??child,actor);
        let light;
        if(k==='task'){
            // St.Button centers its content. Give the extra hit area to
            // bottom padding so the original 42px tile stays at y=0.
            actor.set_style('padding:0 0 '+(barHeight-t.y-t.h)+'px 0;');
            actor.connectObject('notify::pressed',()=>{
                if(actor.pressed)child.add_style_pseudo_class('active');
                else child.remove_style_pseudo_class('active');
            },child);
            light=highlight(actor,child,t.w*scale(),t.h*scale());
            this.pins.mark(actor,t.id,pic);
        }
        actor.connect('clicked',(_a,b)=>{
            if(b===3&&k==='language'){this.layouts.tools.open(item);return;}
            const mods=global.get_pointer()[2];
            const cycle=!!(mods&Clutter.ModifierType.CONTROL_MASK);
            if(k==='task'&&b===1&&(mods&Clutter.ModifierType.SHIFT_MASK))b=2;
            this.send({type:'click',monitor:item.monitor.index,kind:k,id:t.id,button:b,cycle,shift:!!(mods&Clutter.ModifierType.SHIFT_MASK)});
        });
        return {actor,child,line,pic,stack,light,mirrors,face};
    }
    render(data){
        this.artwork.prepare(data);
        this.owner.indicators?.update(data.indicators);
        if(data.tips)this.tips.policy=data.tips;
        if(this.owner.snips)this.owner.snips.plans=data.snip??[];
        if(data.revision===this.revision&&this.nextCatalog){
            this.owner.groups=data.groups;
            this.catalog=this.nextCatalog;this.nextCatalog=null;
            this.owner.clearCache();
            this.menuDirty=true;
            this.refreshMenu();
        }
        if(!this.animations&&data.motion) {
            this.animations=[
                flyout(Main.messageTray._bannerBin,'toast',data.motion),
                flyout(this.status.quickSettings.menu._boxPointer,'quick',data.motion),
                flyout(this.status.dateMenu.menu._boxPointer,'calendar',data.motion)
            ];
            this.profile=data.motion;
        }
        this.glyphs??=new StatusGlyphs(this,data.tray??{icon:18,gap:8});
        for(const frame of data.bars){
            const m=Main.layoutManager.monitors[frame.id];
            if(!m||(!this.behavior.get('all-displays')&&m.index!==Main.layoutManager.primaryIndex))continue;
            const item=this.monitors.get(m.index)??this.create(m,frame);
            item.order=frame.order;
            item.limit=frame.limit;
            item.offset=frame.offset;
            const primary=m.index===Main.layoutManager.primaryIndex;
            const keep=new Set(),f=frame.scale;
            if(primary)this.overflow.layout(frame.traySlots);
            const changedBell=item.ready&&item.face?.width!==undefined&&
                item.face.width!==frame.items.find(t=>t.kind==='clock')?.w;
            for(const t of frame.items){
                const key=t.id??t.kind;
                let n=item.nodes.get(key);
                const isTask=t.kind==='task';
                // A task can come back before its departure completes (e.g. a
                // fast wheel reversal). Reuse its rendered position and scale.
                if(!n&&isTask&&item.retiring.has(key)){
                    n=item.retiring.get(key);
                    item.retiring.delete(key);
                    item.nodes.set(key,n);
                    n.actor.reactive=n.actor.can_focus=true;
                    move(n.child,{scale_x:1,scale_y:1,duration:167},enter);
                }
                if(!n){
                    n=this.node(item,t,primary,frame.h);
                    if(!n)continue;
                    item.nodes.set(key,n);
                    const parent=['start','view','task','more'].includes(t.kind)?item.strip:item.bar;
                    parent.add_child(n.actor);
                    if(t.kind!=='indicators')this.tips.register(n.actor,{kind:t.kind,node:n,item});
                    if(t.kind==='clock')item.clock=n.actor;
                    if(t.kind==='tray')item.chevron=n.actor;
                    if(item.ready&&isTask){
                        // Animate only the 42 DIP face. Its bottom-edge hit
                        // rectangle is taller and has a different centre.
                        n.child.set_pivot_point(.5,.5);
                        n.child.set_scale(0,0);
                        move(n.child,{scale_x:1,scale_y:1,duration:167},enter);
                    }
                }
                keep.add(key);
                const b=n.actor;
                if(changedBell&&n.pos!==undefined&&['tray','system','language','indicators','recording'].includes(t.kind)){
                    shiftTray(b,(n.pos-t.x)*f);
                }else if(item.ready && n.pos!==undefined && n.pos!==t.x && (isTask||['start','view','tray'].includes(t.kind))){
                    b.translation_x+=(n.pos-t.x)*f;
                    move(b,{translation_x:0,duration:250},existing);
                }
                n.pos=t.x;
                b.set_position(t.x*f,t.y*f);
                b.set_size(t.w*f,(isTask?frame.h-t.y:t.h)*f);
                if(t.kind==='clock'){
                    this.behavior.clock(item,t.label);
                    item.face.apply(frame.bell,t,item,f);
                    if(primary)this.status.dateMenu.accessible_description=item.clock.accessible_description;
                    else b.accessible_name=t.label;
                }
                if(t.kind==='language'&&n.lastLanguage!==t.label){
                    n.child.text=t.label;
                    n.child.set_style(t.label.length>1?'font-size:12px;':null);
                    b.accessible_name='键盘布局，'+t.label;
                    n.lastLanguage=t.label;
                }
                if(t.kind==='more')b.accessible_name=t.label;
                if(t.kind==='view'&&!n.deskTracked&&this.owner.switcher){
                    n.deskTracked=true;
                    this.owner.switcher.strip.track(item,b);
                }
                if(!isTask)continue;
                if(n.catalogVersion!==data.revision||n.texture!==t.texture||n.sourceSize!==t.size)
                    this.artwork.refresh(n,t,f,this.catalogIndex?.get(t.id)??this.getApp(t.id));
                n.windows=t.windows;n.pinned=t.pinned;
                if(!n.tracked){n.tracked=true;this.thumbnails.track(item,key,n);}
                this.thumbnails.refresh(n);
                this.activity.paint(n,t,f);
                if(!t.windows.length)continue;
                const x=m.x+t.x*f,y=m.y+m.height-(frame.h-t.y)*f,width=t.w*f,height=t.h*f;
                let rect;
                for(const seq of t.windows){
                    const w=this.handles.get(seq);
                    if(!w||(w.get_monitor()!==m.index&&this.behavior.get('all-displays')))continue;
                    const prev=this.iconRects.get(w);
                    if(prev&&prev.x===x&&prev.y===y&&prev.width===width&&prev.height===height)continue;
                    rect??=new Mtk.Rectangle({x,y,width,height});
                    w.set_icon_geometry(rect);
                    this.iconRects.set(w,rect);
                }
            }
            for(const [key,node] of item.nodes)if(!keep.has(key)){
                this.thumbnails.forget(node);
                item.nodes.delete(key);
                if(key==='indicators'){
                    node.actor.get_parent()?.remove_child(node.actor);
                    continue;
                }
                if(!node.line){node.actor.destroy();continue;}
                node.actor.reactive=node.actor.can_focus=false;
                item.retiring.set(key,node);
                node.child.set_pivot_point(.5,.5);
                move(node.child,{scale_x:0,scale_y:0,duration:167,onComplete:()=>{
                    if(item.retiring.get(key)!==node)return;
                    item.retiring.delete(key);
                    node.actor.destroy();
                }},leave);
            }
            if(this.context instanceof JumpList)this.context.update(item);
            item.ready=true;
        }
        this.owner._strips=[...this.monitors.values()];
        this.keyboard.refresh();
        if(this.catalog)this.owner.prepareMenu();
        if(this.monitors.size && !this.untracked && this.top.get_parent()===Main.layoutManager.uiGroup){
            Main.layoutManager.untrackChrome(this.top);
            this.top.hide();
            this.banner.set_style('margin-bottom:64px;');
            this.untracked=true;
        }
    }
    focusedAppId(){
        const app=this.tracker.focus_app,w=global.display.focus_window;
        return w&&(!app||app.is_window_backed())?this.appForWindow(w)?.get_id():app?.get_id();
    }
    appForWindow(w){
        const app=this.tracker.get_window_app(w);
        if(app&&!app.is_window_backed())return app;
        const id=this.applicationIndex?.resolve(w);
        return id?(this.apps.lookup_app(id)??app):app;
    }
    getApp(id){return this.known.get(id)??this.catalogIndex?.get(id)??this.apps.lookup_app(id);}
    switchAt(event,source){
        if(event.type()!==Clutter.EventType.TOUCH_BEGIN&&event.get_button()!==1)return;
        const [x,y]=event.get_coords();
        for(const [index,item] of this.monitors){
            for(const key of ['clock','system','tray','language']){
                const a=item.nodes.get(key)?.actor;
                if(!a?.mapped)continue;
                const [ax,ay]=a.get_transformed_position(),[w,h]=a.get_transformed_size();
                if(x<ax||x>=ax+w||y<ay||y>=ay+h)continue;
                if(!source||!a.contains(source))this.dispatch(index,[key]);
                return;
            }
        }
        this.overflow?.switchAt(event,source);
    }
    dispatch(index,[what,target,windows,pinned]){
        const item=this.monitors.get(index);
        if(!item)return;
        this.owner.switcher?.strip.dismiss(true);
        if(what!=='previews')this.thumbnails.hide(true);
        const win=this.handles.get(target);
        switch(what){
            case 'tools':this.showTools(index);break;
            case 'start':this.owner.toggle(item.monitor);break;
            case 'view':this.owner.switcher?.toggle(item.monitor);break;
            case 'launch':this.getApp(target)?.open_new_window(-1);break;
            case 'activate':if(win)Main.activateWindow(win);break;
            case 'minimize':win?.minimize();break;
            case 'language':this.layouts.open(item);break;
            case 'tray':if(index===Main.layoutManager.primaryIndex)this.overflow?.toggle();break;
            case 'system':
            case 'clock':{
                const menu=what==='clock'?this.status.dateMenu.menu:this.status.quickSettings.menu;
                const button=item.nodes.get(what)?.actor;
                if(menu.isOpen||!button||index===Main.layoutManager.primaryIndex)menu.toggle();
                else {
                    // Place the popup on the right scale before it is mapped.
                    const old=menu.sourceActor;
                    menu.sourceActor=button;
                    try{menu.open();}finally{menu.sourceActor=old;}
                    if(what==='clock')this.center?.setMonitor(item.monitor);
                }
                break;
            }
            case 'desktop':this.showDesktop();break;
            case 'numberPreview':this.keyboard.cycle.number(item,target,windows,pinned);break;
            case 'previews':this.thumbnails.open(item,target);break;
            case 'windowMenu':this.showMenu(item,target,windows,pinned,true);break;
            case 'context':this.showMenu(item,target,windows,pinned);break;
        }
    }
    openSettings(){
        const app=this.apps.lookup_app('local.winbar.TaskbarSettings.desktop');
        if(app)app.activate();
        else Gio.Subprocess.new([this.owner.path+'/winbar-settings'],Gio.SubprocessFlags.NONE);
    }
    clockMenu(item){
        this.barMenu(item,item.bar.x+item.clock.x+item.clock.width/2,true);
    }
    barMenu(item,x,clock=false){
        this.thumbnails.reset();
        this.overflow?.close();
        this.context?.destroy();
        const anchor=Main.layoutManager.dummyCursor;
        Main.layoutManager.setDummyCursorGeometry(x,item.bar.y,1,1);
        const menu=new PopupMenu.PopupMenu(anchor,.5,St.Side.BOTTOM);
        menu.actor.add_style_class_name('win-blank-menu');
        menu.box.add_style_class_name('win-blank-actions');
        this.context=menu;
        if(this.profile)flyout(menu._boxPointer,'menu',this.profile);
        this.manager=new PopupMenu.PopupMenuManager(anchor);
        this.manager.addMenu(menu);
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        const action=(name,icon,id)=>{
            const row=new PopupMenu.PopupImageMenuItem(name,icon);
            row.connect('activate',()=>{
                if(id==='local.winbar.TaskbarSettings')this.openSettings();
                else this.apps.lookup_app(id+'.desktop')?.activate();
            });
            menu.addMenuItem(row);
        };
        if(clock){
            menu.box.add_style_class_name('wc-clock-context');
            const panel=(text,icon,page)=>{
                const entry=new PopupMenu.PopupImageMenuItem(text,icon);
                entry.connect('activate',()=>Gio.Subprocess.new(['gnome-control-center',page],Gio.SubprocessFlags.NONE));
                menu.addMenuItem(entry);
            };
            panel('调整日期和时间','preferences-system-time-symbolic','datetime');
            panel('通知设置','preferences-system-notifications-symbolic','notifications');
            const key='show-seconds';
            const seconds=new PopupMenu.PopupSwitchMenuItem('显示秒数',this.behavior.get(key));
            seconds.connect('toggled',(_row,value)=>this.owner.shortcuts.set_boolean(key,value));
            menu.addMenuItem(seconds);
            const pref='always-show-bell';
            const bell=new PopupMenu.PopupSwitchMenuItem('始终显示通知铃铛',this.behavior.get(pref));
            bell.connect('toggled',(_row,value)=>this.owner.shortcuts.set_boolean(pref,value));
            menu.addMenuItem(bell);
        }else{
            const manager=this.managerApp();
            if(this.apps.lookup_app(manager+'.desktop'))action('任务管理器',manager,manager);
            action('任务栏设置','org.gnome.Settings','local.winbar.TaskbarSettings');
        }
        menu.open();
    }
    managerApp(){
        return this.apps.lookup_app('local.winbar.TaskManager.desktop')?'local.winbar.TaskManager':'org.gnome.Resources';
    }
    showTools(index){
        if(!this.monitors.has(index))index=Main.layoutManager.primaryIndex;
        this.behavior.reveal(this.monitors.get(index));
        this.overflow?.close();
        const item=this.monitors.get(index);
        const anchor=item?.nodes.get('start')?.actor;
        if(!anchor)return;
        this.context?.destroy();
        const menu=new PopupMenu.PopupMenu(anchor,.5,St.Side.BOTTOM);
        this.context=menu;
        if(this.profile)flyout(menu._boxPointer,'menu',this.profile);
        this.manager=new PopupMenu.PopupMenuManager(anchor);
        this.manager.addMenu(menu);
        Main.uiGroup.add_child(menu.actor);menu.actor.hide();
        menu.actor.add_style_class_name('win-blank-menu');
        menu.box.add_style_class_name('win-blank-actions');
        menu.box.add_style_class_name('win-tools');
        const keys=new Map();
        const add=(title,letter,fn)=>{
            const defer=()=>GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
                if(!this.stopped&&!Main.sessionMode.isLocked)fn();
                return GLib.SOURCE_REMOVE;
            });
            menu.addAction(title+' ('+letter+')',defer);
            keys.set(letter.toLowerCase().charCodeAt(0),defer);
        };
        const section=()=>menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const action=(title,letter,id)=>{
            const app=this.getApp(id+'.desktop');
            if(app)add(title,letter,()=>app.activate());
        };
        if(this.apps.lookup_app('org.gnome.Settings.desktop')){
            const panel=(title,key,...args)=>add(title,key,()=>Gio.Subprocess.new(['gnome-control-center',...args],Gio.SubprocessFlags.NONE));
            panel('已安装的应用','F','applications');
            panel('电源选项','O','power');
            panel('系统','Y','system','about');
            panel('网络连接','W','network');
        }
        action('磁盘管理','K','org.gnome.DiskUtility');
        if(this.launcher.allowed)action('终端','I','org.gnome.Ptyxis');
        section();
        action('任务管理器','T',this.managerApp());
        action('设置','N','org.gnome.Settings');
        action('文件资源管理器','E','org.gnome.Nautilus');
        add('搜索','S',()=>this.owner.toggle(item.monitor,true));
        if(this.launcher.allowed)add('运行','R',()=>this.launcher.open(index));
        section();
        add('桌面','D',()=>this.showDesktop());
        menu.actor.connect('captured-event',(_actor,event)=>{
            if(!menu.isOpen||event.type()!==Clutter.EventType.KEY_PRESS)return Clutter.EVENT_PROPAGATE;
            if(event.get_state()&(Clutter.ModifierType.CONTROL_MASK|Clutter.ModifierType.ALT_MASK|Clutter.ModifierType.SUPER_MASK))return Clutter.EVENT_PROPAGATE;
            const fn=keys.get(event.get_key_symbol());
            if(!fn)return Clutter.EVENT_PROPAGATE;
            menu.close();
            fn();
            return Clutter.EVENT_STOP;
        });
        menu.open();
    }
    requestSnap(){this.snapping.request();}
    get snap(){return this.snapping?.session;}
    showDesktop(){this.revealDesk.request('desktop');}
    showMenu(item,id,wins,pinned,windowsOnly=false){
        if(!item.nodes.get(id)?.actor||Main.actionMode!==Shell.ActionMode.NORMAL||Main.sessionMode.isLocked)return;
        this.context?.destroy();
        this.thumbnails.reset();
        this.overflow?.close();
        this.behavior.reveal(item);
        const menu=new JumpList(this,item,id,wins,pinned,windowsOnly);
        this.context=menu;
        menu.open();
    }
    removeMirrors(){
        this.lastSnapshot=null;
        // Display preferences do not change the physical layout. Keep the
        // primary actors, signal connections and their native popups intact.
        for(const [index,item] of this.monitors){
            if(index===Main.layoutManager.primaryIndex)continue;
            if(this.layouts.session?.item===item)this.layouts.close(true);
            if(this.keyboard.session?.item===item)this.keyboard.close();
            for(const menu of [this.status.quickSettings.menu,this.status.dateMenu.menu]){
                const src=menu._boxPointer._sourceActor;
                if(src&&item.bar.contains(src)){
                    menu.close({animate:false});
                    menu._boxPointer.setPosition(menu.sourceActor,menu._arrowAlignment);
                }
            }
            if(this.pins.drag?.item===item)this.pins.finish(false);
            if(this.owner._session?.m.index===index||this.owner._closing?.m.index===index)
                this.owner.close(true);
            if(this.owner._cache?.m.index===index)this.owner.clearCache();
            if(this.context?.sourceActor&&item.bar.contains(this.context.sourceActor)){
                this.context.destroy();this.context=null;
            }
            this.behavior.detach(item);
            for(const n of item.nodes.values())this.thumbnails.forget(n);
            this.monitors.delete(index);
            this.parked.set(index,item);
            item.bar.remove_transition('translation-y');
            Main.layoutManager.untrackChrome(item.bar);
            item.bar.hide();
        }
        this.owner._strips=[...this.monitors.values()];
    }
    reset(){
        this.lastSnapshot=null;
        this.iconRects=new WeakMap();
        this.tips.reset();
        this.thumbnails.clearSuppression();
        this.mixer?.close(true);
        this.layouts?.close(true);
        this.express?.close(true);
        this.keyboard.close();
        this.pins.finish(false);
        this.pins.dismiss();
        this.thumbnails.reset();
        this.owner.switcher?.close(null,true);
        this.snapping.reset();
        this.context?.destroy();this.context=null;
        this.owner.close(true);
        this.owner.clearCache();
        this.overflow?.destroy();this.overflow=null;
        this.glyphs?.destroy();this.glyphs=null;
        this.saved.reverse().forEach(f=>f());this.saved=[];
        for(const item of this.monitors.values()){
            this.behavior.detach(item);
            const {bar}=item;
            Main.layoutManager.removeChrome(bar);bar.destroy();
        }
        this.monitors.clear();this.owner._strips=[];
        for(const item of this.parked.values())item.bar.destroy();
        this.parked.clear();
        if(this.untracked){
            Main.layoutManager.trackChrome(this.top,{affectsStruts:true,trackFullscreen:true});
            this.untracked=false;
            this.banner.set_style(this.bannerStyle);
        }
    }
    destroy(){
        this.stopped=true;
        this.artwork?.destroy();
        this.layouts?.destroy();
        this.express.destroy();
        this.revealDesk.destroy();
        this.slots.destroy();
        this.snapping.destroy();
        this.activity.destroy();
        this.inbox.destroy();
        this.focus.destroy();
        this.keyboard.destroy();
        this.mixer.destroy();
        this.launcher.destroy();
        this.behavior.destroy();
        this.animations?.forEach(undo=>undo());
        if(this.idle)GLib.source_remove(this.idle);
        if(this.langPending)GLib.source_remove(this.langPending);
        if(this.rescan)GLib.source_remove(this.rescan);
        Gio.DBus.session.signal_unsubscribe(this.subscription);
        this.hooks.forEach(f=>f());
        for(const hooks of this.windowHooks.values())hooks.forEach(f=>f());
        this.windowHooks.clear();
        this.reset();
        this.tips.destroy();
        if(this.wasVisible)this.top.show();
        this.writer.close_async(GLib.PRIORITY_DEFAULT,null,null);
        this.proc.wait_async(null,null);
    }
}
