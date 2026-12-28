// The desktop's real banner preference is only touched after a user action.
// Keep ownership separate from the clock. An external/manual change wins.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const seconds=()=>Math.floor(GLib.get_real_time()/1e6);
export class FocusSession {
    constructor(bridge) {
        this.bridge=bridge;
        this.prefs=bridge.owner.shortcuts;
        this.banners=new Gio.Settings({schema_id:'org.gnome.desktop.notifications'});
        this.end=this.prefs.get_int64('focus-until');
        this.auto=this.prefs.get_boolean('focus-restore');
        this.timer=0;
        this.watch=this.banners.connect('changed::show-banners',()=>{
            if(!this.writing){
                this.auto=false;
                this.prefs.set_boolean('focus-restore',false);
            }
            this.update();
        });
        if(this.end>seconds() && this.end<=seconds()+14400) this.tick();
        else if(this.end || this.auto) this.stop(false);
    }
    get running(){return this.end>0;}
    get left(){return Math.max(0,this.end-seconds());}
    get dnd(){return !this.banners.get_boolean('show-banners');}
    get minutes(){return this.prefs.get_int('focus-minutes');}
    change(step){
        if(this.running)return;
        const n=this.minutes;
        const interval=(step>0?n>=30:n>30)?15:5;
        this.prefs.set_int('focus-minutes',Math.min(240,Math.max(5,n+step*interval)));
        this.update();
    }
    setDnd(value){
        this.writing=true;
        try{return this.banners.set_boolean('show-banners',!value);}
        finally{this.writing=false;}
    }
    toggleDnd(){
        this.auto=false;
        this.prefs.set_boolean('focus-restore',false);
        this.setDnd(!this.dnd);
        this.update();
    }
    start(){
        if(this.running)return;
        this.end=seconds()+60*this.minutes;
        this.prefs.set_int64('focus-until',this.end);
        if(!this.dnd && this.banners.is_writable('show-banners')){
            this.prefs.set_boolean('focus-restore',true);
            this.auto=this.setDnd(true);
            if(!this.auto)this.prefs.set_boolean('focus-restore',false);
        }
        this.bridge.queue();
        this.tick();
    }
    stop(completed){
        if(this.timer)GLib.source_remove(this.timer);
        this.timer=0;
        this.end=0;
        if(this.auto && this.dnd)this.setDnd(false);
        this.auto=false;
        this.prefs.reset('focus-restore');
        this.prefs.reset('focus-until');
        this.bridge.queue();
        this.update();
        if(completed)Main.notify('专注时段已结束','休息一下吧。');
    }
    update(){
        this.bridge.center?.syncFocus();
    }
    tick(){
        if(this.timer)GLib.source_remove(this.timer);
        this.timer=0;
        if(!this.running)return;
        if(this.left===0){this.stop(true);return;}
        this.update();
        // A hidden calendar never wakes the Shell at frame rate.
        const delay=this.bridge.center?.date.menu.isOpen ? 1 : Math.min(30,this.left);
        this.timer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,delay*1000,()=>{
            this.timer=0;
            this.tick();
            return GLib.SOURCE_REMOVE;
        });
    }
    destroy(){
        this.banners.disconnect(this.watch);
        if(this.timer)GLib.source_remove(this.timer);
        this.timer=0;
        if(this.running && !Main.sessionMode.isLocked)this.stop(false);
    }
}
