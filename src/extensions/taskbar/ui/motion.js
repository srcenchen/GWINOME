// Native Clutter transitions. Only window actors with a live shell animation
// and the taskbar's own buttons are changed. No per-frame JavaScript timer.
import {WindowMenus} from '../windows/windowMenu.js';
import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import St from 'gi://St';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {cues} from './fluentMotion.js';
const bez=({curve:[a,b,c,d]})=>[new Graphene.Point({x:a,y:b}),new Graphene.Point({x:c,y:d})];
export const enter=bez(cues.FlyoutOpen),leave=bez(cues.FlyoutClose),existing=bez(cues.TaskArrange);
// Existing consumers can use the original names without keeping a second
// set of hand-designed curves. Navigation supplies WinUI's own control points.
export const settle=existing,standard=existing,slide=enter,easeIn=leave;
const still=()=>!St.Settings.get().enable_animations||St.Settings.get().reduced_motion===St.ReducedMotion.REDUCE;
const geometry=['rotation-angle-z','width','height','scale-x','scale-y','translation-x','translation-y','x','y'];
function shape(actor,params,curve){
    for(const prop of geometry){
        if(!(prop.replaceAll('-','_') in params))continue;
        actor.get_transition(prop)?.set_cubic_bezier_progress(...curve);
    }
}
// GNOME binds the completion callback to the FIRST changed property. Never
// let a shorter opacity track finish the geometry or another actor's job.
function tracks(actor,params,curve,run){
    const opts={...params,mode:Clutter.AnimationMode.LINEAR};
    const opacity=opts.opacity;
    const spatial=geometry.some(k=>k.replaceAll('-','_') in opts);
    const immediate=still()||!params.duration;
    if(immediate){opts.duration=0;opts.delay=0;}
    else if(!spatial&&opacity!==undefined)opts.duration=cues.TaskHighlight.ms;
    else if(curve===leave)opts.duration=cues.FlyoutClose.ms;
    else if(curve===existing||curve===enter){
        const short=opts.duration<=167;
        opts.duration=short?cues.TaskResize.ms:cues.TaskArrange.ms;
    }
    if(spatial&&opacity!==undefined&&!immediate){
        // Clutter starts an implicit transition during ease(). Setting a
        // delay *after* that call fades the window in the first 83 ms.
        // Arm the separate fade first; only geometry owns WM completion.
        delete opts.opacity;
        const duration=Math.min(cues.WindowFade.ms,opts.duration);
        const delay=(opts.delay??0)+(opacity===0?opts.duration-duration:0);
        if(opacity!==actor.opacity||actor.get_transition('opacity'))
            run.call(actor,{opacity,duration,delay,mode:Clutter.AnimationMode.LINEAR});
    }
    let finished=false;
    for(const key of ['onStopped','onComplete']){
        const fn=opts[key];
        if(fn)opts[key]=function(...args){finished=true;return fn.apply(this,args);};
    }
    const result=run.call(actor,opts);
    if(!finished&&!immediate&&actor.get_parent()){
        if(spatial)shape(actor,opts,curve);
    }
    return result;
}
export function move(actor,params,curve=existing){
    return tracks(actor,params,curve,actor.ease);
}
// Use a separate non-reactive highlight under the icon.
// Retarget the current alpha instead of replacing a CSS transition surface.
export function highlight(button,container,w,h) {
    const light=new St.Widget({width:w,height:h,style_class:'win-light',opacity:0});
    container.insert_child_at_index(light,0);
    const sync=()=>{
        const over=button.hover&&!button.pressed;
        light.ease({opacity:over?255:0,duration:still()?0:cues.TaskHighlight.ms,
            mode:Clutter.AnimationMode.LINEAR});
    };
    button.connectObject('notify::hover',sync,'notify::pressed',sync,light);
    return light;
}
export function press(button,picture,scope) {
    if(!picture || !button)return;
    picture.set_pivot_point(.5,.5);
    // A press and release may be delivered in a single compositor frame.
    // Keep the visual depression independent of click delivery and hit testing.
    let down=false;
    const release=()=>move(picture,{scale_x:1,scale_y:1,translation_y:0,duration:167},existing);
    const reset=()=>{
        if(!down&&picture.scale_x===1&&picture.scale_y===1&&picture.translation_y===0&&
           !picture.get_transition('scale-x'))return;
        down=false;
        picture.remove_transition('scale-x');
        picture.remove_transition('scale-y');
        picture.remove_transition('translation-y');
        picture.set({scale_x:1,scale_y:1,translation_y:0});
    };
    button.connectObject('notify::pressed',()=>{
        if(!button.mapped){reset();return;}
        if(!button.pressed){if(!down)release();return;}
        if(down)return;
        down=true;
        const unit=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        move(picture,{scale_x:.88,scale_y:.88,translation_y:1.3*unit,duration:167,onComplete:()=>{
            down=false;
            if(!button.pressed&&button.mapped)release();
        }},enter);
    },'notify::mapped',()=>{if(!button.mapped)reset();},scope);
    St.Settings.get().connectObject('notify::reduced-motion',reset,'notify::enable-animations',reset,scope);
}
export class WindowsMotion {
    constructor(){
        const proto=Meta.WindowActor.prototype;
        this.old=Object.getOwnPropertyDescriptor(proto,'ease');
        const original=proto.ease;
        const recent=new WeakMap(),interruptedResize=new WeakMap();
        // A second size-change cancels the current transition before the
        // client supplies the new buffer. Keep the interrupted transform
        // during this pending frame instead of flashing the target size.
        this.hold=global.window_manager.connect_after('size-change',(_wm,actor)=>{
            const prior=interruptedResize.get(actor);
            const info=actor.__animationInfo;
            if(!prior||!info?.frozen||GLib.get_monotonic_time()-prior.at>150000)return;
            actor.set_scale(prior.sx,prior.sy);
            actor.translation_x=prior.tx;actor.translation_y=prior.ty;
            info.winbarStart=prior;
        });
        this.hook=function(params){
            const actor=this;
            const wm=Main.wm;
            if(!params?.duration || !params.onStopped || !actor.meta_window ||
               actor.meta_window.get_window_type()!==Meta.WindowType.NORMAL ||
               St.Settings.get().reduced_motion===St.ReducedMotion.REDUCE || Main.overview.visible)
                return original.call(actor,params);
            const win=actor.meta_window;
            const options={...params};
            let curve=existing;
            if(wm._mapping.has(actor)){
                actor.set_pivot_point(.5,.5);
                actor.set_scale(.90,.90);
                actor.opacity=255;
                delete options.opacity;
                actor.translation_y=10*St.ThemeContext.get_for_stage(global.stage).scale_factor;
                options.translation_y=0;
                options.duration=250;
                curve=enter;
            }else if(wm._destroying.has(actor)){
                options.scale_x=.94;options.scale_y=.94;
                options.duration=167;
                curve=leave;
            }else if(wm._resizing.has(actor)){
                const info=actor.__animationInfo;
                if(!info?.clone)return original.call(actor,params);
                // GNOME 51 normally dissolves a stale image of the previous
                // layout over a live Wayland buffer. Keep Mutter's native
                // freeze/thaw and completion paths, but paint one surface.
                info.clone.hide();
                info.clone.remove_all_transitions();
                const rect=win.get_frame_rect(),buffer=win.get_buffer_rect();
                const dx=rect.x-buffer.x,dy=rect.y-buffer.y;
                const prior=info.winbarStart??interruptedResize.get(actor);
                interruptedResize.delete(actor);
                const reverse=prior&&(info.winbarStart||GLib.get_monotonic_time()-prior.at<150000);
                const start=reverse?prior:info.oldRect;
                const sx=start.width/Math.max(1,rect.width),sy=start.height/Math.max(1,rect.height);
                // Frame coordinates exclude client decorations. Scale around
                // the visible edge instead of the origin of the shadow.
                actor.set_pivot_point(0,0);
                actor.set_scale(sx,sy);
                actor.translation_x=start.x-rect.x+dx*(1-sx);
                actor.translation_y=start.y-rect.y+dy*(1-sy);
                options.duration=250;
                options.onStopped=finished=>{
                    if(!finished&&actor.get_parent()){
                        interruptedResize.set(actor,{at:GLib.get_monotonic_time(),
                            sx:actor.scale_x,sy:actor.scale_y,tx:actor.translation_x,ty:actor.translation_y,
                            x:buffer.x+actor.translation_x+dx*actor.scale_x,
                            y:buffer.y+actor.translation_y+dy*actor.scale_y,
                            width:rect.width*actor.scale_x,height:rect.height*actor.scale_y});
                    }
                    params.onStopped(finished);
                };
                curve=existing;
            }else if(wm._minimizing.has(actor)||wm._unminimizing.has(actor)){
                const restore=wm._unminimizing.has(actor);
                const [success,dest]=win.get_icon_geometry();
                const frame=win.get_buffer_rect();
                if(!success||dest.width<1||frame.width<2||frame.height<2)
                    return original.call(actor,params);
                const icon=26*St.ThemeContext.get_for_stage(global.stage).scale_factor;
                const scale=icon/Math.max(icon,frame.width,frame.height);
                const small={translation_x:dest.x-frame.x+(dest.width-frame.width*scale)/2,
                    translation_y:dest.y-frame.y+(dest.height-frame.height*scale)/2,
                    scale_x:scale,scale_y:scale,opacity:255};
                const full={translation_x:0,translation_y:0,scale_x:1,scale_y:1,opacity:255};
                const interrupted=recent.get(actor);
                recent.delete(actor);
                let from=restore?small:full;
                if(interrupted && interrupted.restore!==restore &&
                   GLib.get_monotonic_time()-interrupted.at<90000)
                    from=interrupted.state;
                const to=restore?full:small;
                actor.set_pivot_point(0,0);
                // Allocation belongs to the client. A late buffer commit may
                // reset x/y at any point while the window moves to the bar.
                actor.set_position(frame.x,frame.y);
                delete options.x;delete options.y;
                actor.set(from);
                Object.assign(options,to);
                options.duration=250;
                curve=existing;
                options.onStopped=finished=>{
                    if(!finished && actor.get_parent()){
                        recent.set(actor,{restore,at:GLib.get_monotonic_time(),state:{
                            translation_x:actor.translation_x,translation_y:actor.translation_y,
                            scale_x:actor.scale_x,scale_y:actor.scale_y,opacity:actor.opacity}});
                    }
                    actor.translation_x=actor.translation_y=0;
                    params.onStopped(finished);
                };
            }else return original.call(actor,params);
            return tracks(actor,options,curve,original);
        };
        proto.ease=this.hook;
        this.windowMenus=new WindowMenus(flyout);
    }
    destroy(){
        this.windowMenus.destroy();
        global.window_manager.disconnect(this.hold);
        const proto=Meta.WindowActor.prototype;
        if(proto.ease!==this.hook)return;
        if(this.old)Object.defineProperty(proto,'ease',this.old);
        else delete proto.ease;
    }
}

// Keep GNOME's BoxPointer at its final allocation. Only its contents
// travel, through a fixed viewport ending at the invoking taskbar.
function quickSlide(pointer,cleanup){
    const bin=pointer.bin;
    const saved=pointer.has_clip?pointer.get_clip():null;
    let pending=0,edge=0,anchor=null;
    const cancel=()=>{
        if(pending)global.stage.disconnect(pending);
        pending=0;
        bin.remove_transition('translation-y');
    };
    const reset=()=>{
        cancel();
        anchor=null;
        bin.translation_y=0;
        if(saved)pointer.set_clip(...saved);
        else pointer.remove_clip();
    };
    const layout=()=>{
        if(!pointer.mapped||!pointer.has_allocation())return;
        const source=pointer._sourceActor;
        let bar=source;
        while(bar&&!bar.has_style_class_name?.('winbar'))bar=bar.get_parent();
        const screen=Main.layoutManager.findMonitorForActor(bar??source??pointer);
        if(!screen)return;
        const [x,y]=pointer.get_transformed_position();
        const bottom=bar?.get_transformed_position()[1]??screen.y+screen.height;
        edge=Math.max(0,Math.round(bottom-y));
        pointer.set_clip(screen.x-x,screen.y-y,screen.width,Math.max(0,bottom-screen.y));
        if(pending)bin.translation_y=edge;
    };
    const allocate=pointer.connect('notify::allocation',layout);
    const hide=pointer.connect('hide',reset);
    cleanup.push(()=>{
        pointer.disconnect(allocate);
        pointer.disconnect(hide);
        reset();
    });
    return (open,opts)=>{
        const beforeFirstFrame=!!pending;
        // A different bar needs its own entrance, even while the previous
        // monitor's menu is still on its way out.
        const resume=anchor===pointer._sourceActor&&!!bin.get_transition('translation-y');
        cancel();
        anchor=pointer._sourceActor;
        pointer.translation_y=0;
        if(!opts.duration||still()||!pointer.mapped||(!open&&beforeFirstFrame)){
            reset();
            opts.onComplete?.();
            return;
        }
        const run=()=>tracks(bin,{...opts,translation_y:open?0:edge},open?enter:leave,bin.ease);
        if(!open||resume){
            layout();
            return run();
        }
        // Measure once after the new monitor's layout and before painting.
        // Until then neither the contents nor the blur may show at the
        // old position. A reversal on the same bar retains its offset.
        pointer.set_clip(0,0,0,0);
        pending=global.stage.connect('prepare-frame',()=>{
            if(!pointer.has_allocation())return;
            layout();
            global.stage.disconnect(pending);
            pending=0;
            run();
            // The first composited frame can stall on cold icon/blur setup.
            // Start the curve with at most one refresh interval of progress.
            // Disconnect immediately, leaving the rest to the native clock.
            const slide=bin.get_transition('translation-y');
            if(slide){
                const first=slide.connect('new-frame',(timeline,elapsed)=>{
                    if(!elapsed)return;
                    timeline.disconnect(first);
                    const hz=anchor?.peek_stage_views()?.[0]?.get_refresh_rate();
                    if(hz>0&&elapsed>Math.ceil(1000/hz))timeline.advance(Math.ceil(1000/hz));
                });
            }
        });
        pointer.queue_redraw();
    };
}

// The original GNOME menu objects continue to own their focus grabs,
// dismissal handlers and signal lifetimes. Only the transition is changed.
export function flyout(actor,kind,profile) {
    if(!actor)return ()=>{};
    const prev=actor.ease,desc=Object.getOwnPropertyDescriptor(actor,'ease');
    const toast=kind==='toast',side=toast||kind==='calendar';
    const key=side?'translation_x':'translation_y';
    const other=side?'translation_y':'translation_x';
    const cleanup=[];
    const quick=kind==='quick'?quickSlide(actor,cleanup):null;
    let opening=true,interrupted=null;
    // BoxPointer writes scale and translation before ease(), and close()
    // removes all transitions. Preserve the sampled position across reversal.
    if(!toast){
        for(const name of ['open','close']){
            const old=actor[name],saved=Object.getOwnPropertyDescriptor(actor,name);
            if(typeof old!=='function')continue;
            const wrapped=function(...args){
                opening=name==='open';
                interrupted=this.get_transition(key.replace('_','-'))?this[key]:null;
                return old.apply(this,args);
            };
            actor[name]=wrapped;
            cleanup.push(()=>{
                if(actor[name]!==wrapped)return;
                if(saved)Object.defineProperty(actor,name,saved);else delete actor[name];
            });
        }
    }
    const fn=function(params){
        // MessageTray calls ease twice, once with just opacity, then once
        // with geometry and the authoritative notification state callback.
        if(toast&&params.opacity!==undefined&&!('y' in params)){
            opening=params.opacity!==0;
            interrupted=this[key]||null;
            this.opacity=255;
            return Promise.resolve();
        }
        if(toast?!('y' in params):!('translation_y' in params))return prev.call(this,params);
        const opt={...params};
        for(const k of ['opacity','scale_x','scale_y','translation_x','translation_y','y'])delete opt[k];
        this.opacity=255;
        this.set_scale(1,1);
        if(toast)this.y=0;
        this[other]=0;
        opt.duration=params.duration?(opening?cues.FlyoutOpen:cues.FlyoutClose).ms:0;
        if(quick)return quick(opening,opt);
        const f=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const distance=side?(this.width||this.get_preferred_width(-1)[1])+28*f:
            Math.sign(profile?.menu?.[2]||1)*20*f;
        this[key]=interrupted??(opening?distance:this[key]);
        interrupted=null;
        opt[key]=opening?0:distance;
        if(!opening){
            const reset=toast?'onStopped':'onComplete',done=opt[reset];
            opt[reset]=(...args)=>{if(!opening)this[key]=0;done?.(...args);};
        }
        return tracks(this,opt,opening?enter:leave,prev);
    };
    actor.ease=fn;
    return ()=>{
        cleanup.forEach(off=>off());
        if(actor.ease!==fn)return;
        if(desc)Object.defineProperty(actor,'ease',desc);
        else delete actor.ease;
    };
}
