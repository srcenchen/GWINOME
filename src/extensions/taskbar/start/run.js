// Mutter owns both Win+R and Alt+F2 under panel-run-dialog. Leave the
// user's saved accelerators alone and restore the session handler on disable.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const APP='local.winbar.Run';
const modes=Shell.ActionMode.NORMAL|Shell.ActionMode.OVERVIEW;
export class RunLauncher {
    constructor(bridge){
        this.bridge=bridge;
        this.policy=new Gio.Settings({schema_id:'org.gnome.desktop.lockdown'});
        this.changed=Main.sessionMode.connect('updated',()=>this.bind());
        this.map=global.window_manager.connect('map',(_wm,actor)=>this.place(actor.meta_window));
        this.bind();
    }
    get allowed(){
        return Main.sessionMode.hasRunDialog&&!Main.sessionMode.isLocked&&
            !this.policy.get_boolean('disable-command-line');
    }
    bind(){
        if(!Main.sessionMode.hasRunDialog)return;
        Main.wm.setCustomKeybindingHandler('panel-run-dialog',modes,(_display,_window,event,binding)=>{
            if(!this.allowed)return;
            const state=event?.get_state?.()??binding?.get_mask?.()??global.get_pointer()[2];
            const superKey=Clutter.ModifierType.SUPER_MASK|Clutter.ModifierType.MOD4_MASK;
            if(Main.actionMode===Shell.ActionMode.NORMAL&&(state&superKey))this.open();
            else Main.openRunDialog();
        });
    }
    open(index=Main.layoutManager.currentMonitor?.index){
        if(!this.allowed)return;
        const app=this.bridge.getApp(APP+'.desktop');
        if(!app){Main.openRunDialog();return;}
        this.requested={index,at:GLib.get_monotonic_time()};
        try { app.activate(); }
        catch(e){console.error('Winbar Run',e);Main.openRunDialog();}
    }
    place(win){
        if(!win||win.get_wm_class()!==APP||win.get_transient_for())return;
        const req=this.requested;
        this.requested=null;
        const layout=Main.layoutManager;
        const index=req&&GLib.get_monotonic_time()-req.at<3000000&&layout.monitors[req.index]?
            req.index:layout.currentMonitor?.index??layout.primaryIndex;
        const a=this.bridge.behavior.area(index);
        const {height}=win.get_frame_rect();
        const gap=10*this.bridge.scale;
        if(win.get_monitor()!==index)win.move_to_monitor(index);
        win.move_frame(true,a.x+gap,Math.max(a.y,a.y+a.height-height-gap));
    }
    destroy(){
        Main.sessionMode.disconnect(this.changed);
        global.window_manager.disconnect(this.map);
        Main.wm.setCustomKeybindingHandler('panel-run-dialog',modes,Main.sessionMode.hasRunDialog?Main.openRunDialog:null);
    }
}
