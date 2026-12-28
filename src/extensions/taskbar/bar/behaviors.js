// All state is local to the active Shell session. Timers stop while the
// taskbar is stowed, and no animation changes the work area frame by frame.
import {CalculatorTop} from '../windows/calculatorTop.js';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,slide,easeIn} from '../ui/motion.js';

const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
function cancel(obj,name) {
    if(obj[name])GLib.source_remove(obj[name]);
    obj[name]=0;
}
export class Behavior {
    constructor(bridge){
        this.bridge=bridge;
        this.calculatorTop=new CalculatorTop();
        this.settings=bridge.owner.shortcuts;
        this.connected=this.settings.connect('changed',(_s,key)=>{
            if(!['align-left','task-view','auto-hide','desktop-corner','show-seconds',
                'hover-previews','all-displays','all-windows'].includes(key))return;
            if(key==='all-displays'&&!this.get('all-displays'))bridge.removeMirrors();
            if(key==='auto-hide')
                for(const item of bridge.monitors.values())this.configure(item);
            if(key==='show-seconds')this.tick();
            if(key==='hover-previews')bridge.thumbnails.reset();
            if(['task-view','hover-previews','auto-hide','all-displays'].includes(key))bridge.owner.switcher?.strip.dismiss(true);
            if(key==='align-left'&&bridge.owner._session)bridge.owner.close(true);
            bridge.queue();
        });
        this.tick();
    }
    get(key){return this.settings.get_boolean(key);}
    get hiddenMode(){return this.get('auto-hide');}
    tick(){
        cancel(this,'clockTimer');
        if(!this.get('show-seconds'))return;
        // Only the text changes. No per-second window enumeration or relayout.
        const now=GLib.DateTime.new_now_local();
        const label=this.time(now);
        for(const item of this.bridge.monitors.values())this.clock(item,label);
        this.clockTimer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,1001-Math.floor(now.get_microsecond()/1000),()=>{
            this.clockTimer=0;
            this.tick();
            return GLib.SOURCE_REMOVE;
        });
    }
    time(now){return now.format(this.get('show-seconds')?'%H:%M:%S\n%Y/%-m/%-d':'%H:%M\n%Y/%-m/%-d');}
    clock(item,label){
        if(!item.label||item.lastClock===label)return;
        item.lastClock=label;
        if(item.monitor.index===Main.layoutManager.primaryIndex)
            label.split('\n').forEach((s,i)=>item.label.get_child_at_index(i).text=s);
        else item.label.text=label;
    }
    attach(item){
        const bar=item.bar;
        bar.track_hover=true;
        bar.connect('notify::hover',()=>{
            if(!this.hiddenMode||item.removed)return;
            if(bar.hover)this.reveal(item);
            else this.defer(item);
        });
        // Clip when a second monitor lies below this one.
        const m=item.monitor;
        if(Main.layoutManager.monitors.some(n=>n.y>=m.y+m.height&&n.y<m.y+m.height+bar.height)){
            bar.connect('notify::translation-y',()=>{
                if(bar.translation_y>0)bar.set_clip(0,0,bar.width,Math.max(1,bar.height-bar.translation_y));
                else bar.remove_clip();
            });
        }
        if(this.hiddenMode)this.defer(item);
    }
    configure(item){
        const bar=item.bar;
        Main.layoutManager.untrackChrome(bar);
        Main.layoutManager.trackChrome(bar,{affectsStruts:!this.hiddenMode,trackFullscreen:true});
        this.reveal(item);
    }
    detach(item){
        item.removed=true;
        cancel(item,'hideTimer');
    }
    reveal(item){
        if(!item||item.removed)return;
        cancel(item,'hideTimer');
        if(item.stowed){
            item.stowed=false;
            move(item.bar,{translation_y:0,duration:250},slide);
        }
        if(this.hiddenMode&&!item.bar.hover)this.defer(item);
    }
    defer(item){
        cancel(item,'hideTimer');
        if(!this.hiddenMode||item.stowed||item.removed)return;
        item.hideTimer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,525,()=>{
            item.hideTimer=0;
            if(item.removed||!this.hiddenMode||item.bar.hover)return GLib.SOURCE_REMOVE;
            const b=this.bridge;
            if(b.mixer?.session||b.owner._modal||b.context?.isOpen||b.overflow?.open||b.overflow?.drag||
               b.status.dateMenu.menu.isOpen||b.status.quickSettings.menu.isOpen||
               b.owner.switcher?.strip.popup?.item===item||b.owner.switcher?.session?.overview||
               b.layouts?.session?.item===item||b.thumbnails.popup?.item===item||b.pins.drag||b.snap||b.keyboard?.active){
                this.defer(item);
            }else{
                item.stowed=true;
                move(item.bar,{translation_y:item.bar.height-2*scale(),duration:167},easeIn);
            }
            return GLib.SOURCE_REMOVE;
        });
    }
    area(index){
        const a=Main.layoutManager.getWorkAreaForMonitor(index);
        const item=this.bridge.monitors.get(index);
        if(!item)return a;
        return {x:a.x,y:a.y,width:a.width,height:Math.min(a.height,item.bar.y-a.y)};
    }
    destroy(){
        this.calculatorTop.destroy();
        this.settings.disconnect(this.connected);
        cancel(this,'clockTimer');
    }
}
