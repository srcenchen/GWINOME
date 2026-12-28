// Desktop switching, minimize/undo and temporary desktop peek.
// Only IDs and window flags go over the worker pipe. Journal lifetime follows
// the workspace object even when GNOME renumbers dynamic workspaces.
import {quiet} from '../bar/taskCycle.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,slide,settle,easeIn} from '../ui/motion.js';

const C=Clutter,normal=Shell.ActionMode.NORMAL,overview=Shell.ActionMode.OVERVIEW;
const flags=Meta.KeyBindingFlags.IGNORE_AUTOREPEAT;
const workspace=()=>global.workspace_manager.get_active_workspace();
const usable=()=>Main.actionMode===normal&&!Main.sessionMode.isLocked&&!Main.overview.visible;
const seq=w=>w?.get_stable_sequence()??0;
function root(w){
    while(w?.is_attached_dialog()&&w.get_transient_for())w=w.get_transient_for();
    return w;
}
function collect(ws){
    const clients=new Set(global.display.get_tab_list(Meta.TabList.NORMAL_ALL,ws).map(root));
    const stack=global.display.sort_windows_by_stacking([...clients].filter(w=>w&&!w.skip_taskbar&&
        w.located_on_workspace(ws)&&w.get_compositor_private()?.get_parent()));
    const windows=stack.map(w=>[seq(w),w.minimized,w.can_minimize()]);
    const focus=seq(root(global.display.focus_window));
    return {windows,focus,stack};
}
function stop(obj,key){
    if(obj[key])GLib.source_remove(obj[key]);
    obj[key]=0;
}
export class Reveal {
    constructor(bridge){
        this.b=bridge;
        this.history=new WeakMap();
        this.previews=new Set();
        this.queue=[];
        this.serial=0;
        this.undo=[];
        this.keys();
        for(const [obj,event] of [[global.workspace_manager,'active-workspace-changed'],
            [Main.layoutManager,'monitors-changed'],[Main.overview,'showing'],[Main.sessionMode,'updated']]){
            const id=obj.connect(event,()=>this.cancel());
            this.undo.push(()=>obj.disconnect(id));
        }
    }
    keys(){
        const wm=Main.wm,prefs=new Gio.Settings({schema_id:'org.gnome.desktop.wm.keybindings'});
        // Only replace stock accelerators. An overview keyboard action still
        // selects the workspace through GNOME's original implementation.
        if(prefs.get_strv('show-desktop').join()==='<Super>d'){
            if(Meta.keybindings_set_custom_handler('show-desktop',()=>this.request('desktop')))
                this.undo.push(()=>Meta.keybindings_set_custom_handler('show-desktop',null));
        }
        const home='switch-to-workspace-1';
        if(wm._showWorkspaceSwitcher&&prefs.get_strv(home).join()==='<Super>Home'){
            const restore=wm._showWorkspaceSwitcher.bind(wm);
            const handler=(...args)=>{
                if(usable()&&prefs.get_strv(home).join()==='<Super>Home')this.request('solo');
                else restore(...args);
            };
            if(Meta.keybindings_set_custom_handler(home,handler))
                this.undo.push(()=>Meta.keybindings_set_custom_handler(home,restore));
        }
        const messages=new Gio.Settings({schema_id:'org.gnome.shell.keybindings'});
        const tray='toggle-message-tray',modes=normal|overview|Shell.ActionMode.POPUP;
        // GNOME registers three accelerators on the same action on this
        // desktop. Route Super+V and Super+M. Leave the persisted settings intact.
        if(wm._toggleCalendar&&messages.get_strv(tray).includes('<Super>m')&&global.display.remove_keybinding(tray)){
            const restore=()=>wm.addKeybinding(tray,messages,flags,modes,wm._toggleCalendar.bind(wm));
            const handler=(display,w,e,binding)=>{
                const k=e?.get_key_symbol();
                if(usable()&&(k===C.KEY_m||k===C.KEY_M)&&messages.get_strv(tray).includes('<Super>m'))
                    this.request('minimize');
                else if(usable()&&(k===C.KEY_v||k===C.KEY_V)&&messages.get_strv(tray).includes('<Super>v'))this.b.express.open(5);
                else wm._toggleCalendar(display,w,e,binding);
            };
            if(wm.addKeybinding(tray,messages,flags,modes,handler)===Meta.KeyBindingAction.NONE)restore();
            else this.undo.push(()=>{wm.removeKeybinding(tray);restore();});
        }
        for(const [key,fn] of [['winbar-undo-minimize',()=>this.request('undo')],['winbar-peek',()=>this.peek()]]){
            const id=wm.addKeybinding(key,this.b.owner.shortcuts,flags,normal,fn);
            if(id!==Meta.KeyBindingAction.NONE)this.undo.push(()=>wm.removeKeybinding(key));
        }
    }
    request(op){
        if(!usable()||this.b.stopped)return;
        this.b.thumbnails.reset();
        this.queue.push({op,ws:workspace()});
        this.advance();
    }
    advance(){
        if(this.pending)return;
        const next=this.queue.shift();
        if(!next)return;
        const {op,ws}=next;
        if(this.b.stopped||ws!==workspace()||!usable()){this.queue=[];return;}
        const {focus,windows}=collect(ws);
        const token=++this.serial;
        const prior=this.history.get(ws)??{};
        this.pending={token,ws,windows,focus};
        this.deadline=GLib.timeout_add(GLib.PRIORITY_DEFAULT,700,()=>{
            this.deadline=0;this.cancel();return GLib.SOURCE_REMOVE;
        });
        this.b.send({type:'reveal',op,token,windows,focus,prior});
    }
    forget(w){
        // If a window is manually opened and minimized between commands it
        // must not be restored again by an old record.
        const book=this.history.get(workspace());
        if(book)for(const batch of Object.values(book))batch.ids=batch.ids.filter(id=>id!==seq(w));
    }
    receive(plan){
        const pending=this.pending;
        if(!pending||pending.token!==plan.token)return;
        stop(this,'deadline');
        this.pending=null;
        const {ws}=pending;
        if(!usable()||workspace()!==ws||this.b.stopped){this.queue=[];return;}
        const {stack,focus,windows}=collect(ws);
        if(focus!==pending.focus||JSON.stringify(windows)!==JSON.stringify(pending.windows)){
            this.advance();return;
        }
        const map=new Map(stack.map(w=>[seq(w),w]));
        this.history.set(ws,plan.history);
        for(const id of plan.lower){
            const w=map.get(id);
            if(w&&!w.minimized&&w.can_minimize())w.minimize();
        }
        for(const id of plan.restore){
            const w=map.get(id);
            if(!w?.minimized)continue;
            w.unminimize();
            w.raise();
        }
        const front=map.get(plan.focus);
        if(front&&!front.minimized)Main.activateWindow(front);
        this.advance();
    }
    scene(wins=[]){
        const manager=Main.layoutManager;
        if(!manager._backgroundGroup?.mapped||
            manager.monitors.some(m=>!manager._bgManagers[m.index]?.backgroundActor?.content?.background))return null;
        const layer=new St.Widget({opacity:0,width:global.stage.width,height:global.stage.height});
        const ws=workspace();
        // The existing wallpaper actor can be culled under opaque windows.
        // Draw each monitor's shared background in a fresh, unclipped actor.
        for(const {x,y,width,height,index} of manager.monitors){
            const src=manager._bgManagers[index].backgroundActor.content;
            const bg=new Meta.BackgroundActor({meta_display:global.display,monitor:index,x,y,width,height});
            bg.content.set({background:src.background,vignette:src.vignette,
                vignette_sharpness:src.vignette_sharpness,brightness:src.brightness});
            layer.add_child(bg);
        }
        const duplicate=source=>{
            const [x,y]=source.get_transformed_position(),[width,height]=source.get_transformed_size();
            layer.add_child(new C.Clone({source,x,y,width,height}));
        };
        for(const actor of global.get_window_actors()){
            const w=actor.meta_window;
            if(w?.get_window_type()===Meta.WindowType.DESKTOP&&actor.mapped&&w.located_on_workspace(ws))duplicate(actor);
        }
        const stack=collect(ws).stack;
        for(const w of stack){
            if(wins.includes(w)||w.minimized||w.is_fullscreen()||!w.showing_on_its_workspace())continue;
            const {x,y,width,height}=w.get_frame_rect();
            layer.add_child(new St.Widget({style_class:w.is_maximized()?'peek-frame maximized':'peek-frame',x,y,width,height}));
        }
        // Use the buffer rect to include client-drawn shadows. A minimized
        // source can be cloned without unminimizing it or changing focus.
        for(const win of wins){
            const a=win.get_compositor_private();
            if(!a?.get_parent())continue;
            const {x,y,width,height}=win.get_buffer_rect();
            layer.add_child(new C.Clone({source:a,x,y,width,height}));
        }
        return layer;
    }
    preview(entry,host=null){
        const keyboard=host&&this.b.keyboard?.session===host&&Main.actionMode===Shell.ActionMode.POPUP&&
            !Main.sessionMode.isLocked&&!Main.overview.visible;
        if((!usable()&&!keyboard)||this.overlay||this.b.stopped)return;
        const wins=entry.group?[...entry.group.members.values()]:[entry.win];
        if(wins.some(w=>!w.get_compositor_private()?.get_parent()||!w.located_on_workspace(workspace())))return;
        const layer=this.scene(wins);
        if(!layer)return;
        const prev=this.previewLayer;
        this.previewLayer=layer;
        this.previews.add(layer);
        Main.uiGroup.insert_child_above(layer,prev??global.window_group);
        const finish=()=>this.discard(prev);
        if(quiet()){layer.opacity=255;finish();}
        else move(layer,{opacity:255,duration:83,onStopped:finish},slide);
    }
    discard(layer){
        if(this.previews.delete(layer))layer.destroy();
    }
    endPreview(now=false){
        const layer=this.previewLayer;
        if(now||quiet()){
            this.previewLayer=null;
            for(const a of this.previews)this.discard(a);
        }else if(layer&&!layer.closing){
            layer.closing=true;
            move(layer,{opacity:0,duration:83,onStopped:()=>{
                if(this.previewLayer!==layer)return;
                this.previewLayer=null;
                this.discard(layer);
            }},easeIn);
        }
    }
    peek(){
        if(!usable()||this.overlay?.grab||this.b.stopped)return;
        this.endPeek(true);
        this.b.thumbnails.reset();
        this.endPreview(true);
        const layer=this.scene();
        if(!layer)return;
        layer.reactive=true;layer.can_focus=true;
        Main.uiGroup.insert_child_above(layer,global.window_group);
        const grab=Main.pushModal(layer,{actionMode:Shell.ActionMode.POPUP});
        if(!grab){layer.destroy();return;}
        const s=this.overlay={layer,grab};
        layer.connect('captured-event',(_a,e)=>{
            const t=e.type();
            if(![C.EventType.KEY_PRESS,C.EventType.KEY_RELEASE,C.EventType.TOUCH_BEGIN,
                C.EventType.BUTTON_PRESS].includes(t))return C.EVENT_PROPAGATE;
            if(t===C.EventType.KEY_RELEASE&&[C.KEY_Super_L,C.KEY_Super_R,C.KEY_comma,C.KEY_less].includes(e.get_key_symbol())||
               t===C.EventType.KEY_PRESS&&e.get_key_symbol()!==C.KEY_comma||
               t===C.EventType.TOUCH_BEGIN||t===C.EventType.BUTTON_PRESS)this.endPeek(false);
            return C.EVENT_STOP;
        });
        layer.grab_key_focus();
        const ctrl=new C.KeyController();
        const mod=C.ModifierType.SUPER_MASK|C.ModifierType.MOD4_MASK;
        ctrl.connect('modifier-change',c=>{
            const [,pressed,latched,locked]=c.get_state();
            if(this.overlay===s&&s.grab&&!((pressed|latched|locked)&mod))this.endPeek(false);
            return C.EVENT_PROPAGATE;
        });
        layer.add_action(ctrl);
        if(!(global.get_pointer()[2]&mod)){this.endPeek(true);return;}
        move(layer,{opacity:255,duration:83},slide);
    }
    endPeek(now){
        const s=this.overlay;
        if(!s)return;
        if(s.grab){
            const grab=s.grab;s.grab=null;
            Main.popModal(grab);
            s.layer.reactive=false;
        }else if(!now)return;
        const dispose=()=>{
            if(s!==this.overlay)return;
            this.overlay=null;
            s.layer.destroy();
        };
        if(now)dispose();
        else move(s.layer,{opacity:0,duration:83,onStopped:dispose},easeIn);
    }
    cancel(){
        this.pending=null;
        this.queue=[];
        stop(this,'deadline');
        this.endPreview(true);
        this.endPeek(true);
    }
    destroy(){
        this.cancel();
        for(const fn of this.undo.reverse())fn();
        this.undo=[];
    }
}
