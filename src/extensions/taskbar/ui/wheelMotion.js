import {prefersReducedMotion} from './accessibility.js';
// Only animate native St scrolling containers. A Wayland client, workspace
// switcher, volume slider or task strip retains its own wheel handling.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
const span=174;
const blocked=Clutter.ModifierType.CONTROL_MASK|Clutter.ModifierType.MOD1_MASK|
    Clutter.ModifierType.SHIFT_MASK|Clutter.ModifierType.SUPER_MASK|Clutter.ModifierType.BUTTON1_MASK;
export class WheelMotion {
    constructor(){
        this.jobs=new Map();
        this.id=global.stage.connect('captured-event::scroll',(_s,e)=>this.onWheel(e));
    }
    end(view){
        const j=this.jobs.get(view);
        if(!j)return;
        this.jobs.delete(view);
        view.disconnect(j.gone);
        j.clock.stop();
    }
    onWheel(e){
        if(Main.sessionMode.isLocked||Main.sessionMode.isGreeter)return false;
        let view=global.stage.get_event_actor(e);
        for(;view&&!(view instanceof St.ScrollView);view=view.get_parent()){
            if(view instanceof St.Entry||view.constructor?.name==="St_ScrollBar" ||
                view.has_style_class_name?.('slider')||view.has_style_class_name?.('barlevel'))return false;
        }
        if(!view)return false;
        const settings=St.Settings.get();
        if(!settings.enable_animations||prefersReducedMotion()||
            (e.get_state()&blocked)||e.get_scroll_source()!==Clutter.ScrollSource.WHEEL){
            this.end(view);return false;
        }
        const D=Clutter.ScrollDirection,dir=e.get_scroll_direction();
        // Mutter sends a smooth emulation followed by the physical detent.
        if(e.get_flags()&Clutter.EventFlags.FLAG_POINTER_EMULATED)return false;
        let delta=dir===D.DOWN?1:dir===D.UP?-1:0;
        if(dir===D.SMOOTH){
            const [x,y]=e.get_scroll_delta();
            if(x!==0)return false;
            delta=y;
        }
        const a=view.vadjustment;
        if(!delta||!a||!Number.isFinite(delta)||a.page_size<16)return false;
        const lo=a.lower,hi=a.upper-a.page_size,from=a.value;
        if(hi<=lo||from<=lo&&delta<0||from>=hi&&delta>0){this.end(view);return false;}
        const step=delta*Math.pow(a.page_size,2/3);
        const last=this.jobs.get(view);
        const same=last&&(last.goal-from)*step>0&&Math.abs(from-last.value)<.01;
        const base=same?last.goal:from;
        const goal=Math.max(lo,Math.min(hi,base+step));
        const slope=Math.max(.75,Math.min(2.7,((same?last.speed:0)+1.15*(goal-base))/(goal-from)));
        this.end(view);
        const clock=Clutter.Timeline.new_for_actor(view,span);
        const gone=view.connect('destroy',()=>this.end(view));
        const job={clock,gone,goal,value:from,speed:slope*(goal-from)};
        this.jobs.set(view,job);
        clock.connect('new-frame',(_clock,ms)=>{
            if(!view.mapped||Math.abs(job.value-a.value)>.01){this.end(view);return;}
            const t=Math.min(1,ms/span);
            job.speed=(goal-from)*(1-t)*(6*t+slope*(1-3*t));
            job.value=from+(goal-from)*(t*t*(3-2*t)+slope*t*(1-t)*(1-t));
            a.value=job.value;
        });
        clock.connect('completed',()=>{if(this.jobs.get(view)===job)this.end(view);});
        clock.start();
        return true;
    }
    destroy(){
        global.stage.disconnect(this.id);
        for(const view of this.jobs.keys())this.end(view);
    }
}
