// Hardware feedback. The taskbar process owns geometry. Shell receives the
// same OSD requests as before, including per-output brightness and hideAll.
// A solitary non-interactive surface is reused on each participating output.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Pango from 'gi://Pango';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,slide,settle,easeIn} from '../ui/motion.js';

const positionKey='indicator-position';
const glyphs=new Map();
const names={
    'display-brightness':['screen','亮度'],
    'keyboard-brightness':['keyboard','键盘背光'],
    'airplane-mode':['plane','飞行模式已打开'],
    'airplane-mode-disabled':['planeOff','飞行模式已关闭'],
    'bluetooth-active':['blue','蓝牙已打开'],
    'bluetooth-disabled':['blueOff','蓝牙已关闭'],
    'input-touchpad':['pad','触摸板已打开'],
    'touchpad-disabled':['padOff','触摸板已关闭'],
};
function classify(icon){
    const name=icon?.get_names?.()?.[0]?.replace(/-symbolic$/,'');
    if(!name)return null;
    if(name.startsWith('audio-volume-'))return ['sound','音量',name.includes('muted')];
    if(name.startsWith('microphone-sensitivity-'))return ['mic','麦克风',name.includes('muted')];
    return names[name]??null;
}
function glyph(kind,muted,level){
    const waves=muted||!level?0:level<34?1:level<67?2:3;
    const key=kind+(kind==='sound'?waves:kind==='mic'&&muted?'Off':'');
    if(glyphs.has(key))return glyphs.get(key);
    // Sixteen-unit strokes, with round caps even on the lowest wave.
    const paths={
        sound:'M1.2 5.8H4L7.35 2.6V13.4L4 10.2H1.2Z'+[
            ' M10 6L14.3 10.3 M10 10.3L14.3 6',
            ' M10 5.55Q12 8 10 10.45',
            ' M9.8 5.55Q11.7 8 9.8 10.45 M12.3 3.4Q16.1 8 12.3 12.6',
            ' M9.2 6Q10.7 8 9.2 10 M11 4.2Q14.1 8 11 11.8 M12.9 2.5Q17.45 8 12.9 13.5',
        ][waves],
        screen:'M4.7 8A3.3 3.3 0 1 1 11.3 8A3.3 3.3 0 1 1 4.7 8 M8 .9V2.55M8 13.45V15.1M.9 8H2.55M13.45 8H15.1 M3 3L4.2 4.2M11.8 11.8L13 13M3 13L4.2 11.8M11.8 4.2L13 3',
        keyboard:'M1 4.3Q1 3 2.3 3H13.7Q15 3 15 4.3V11.7Q15 13 13.7 13H2.3Q1 13 1 11.7Z M3.7 5.8h.1M6.55 5.8h.1M9.4 5.8h.1M12.25 5.8h.1 M3.7 8h.1M6.55 8h.1M9.4 8h.1M12.25 8h.1 M5 10.35h6',
        mic:(muted?'M5.65 3.4A2.35 2.35 0 0 1 10.35 3.4V6.4 M5.65 6.8V7.65Q5.65 10.5 8.88 9.8 M12.6 6.9Q12.6 8.2 12.24 9 M3.4 6.95Q3.4 13.8 10.68 11.64 M1.4 1.4L14.6 14.6':
            'M5.65 3.4A2.35 2.35 0 0 1 10.35 3.4V7.65A2.35 2.35 0 0 1 5.65 7.65Z M3.4 6.95V7.65A4.6 4.6 0 0 0 12.6 7.65V6.95')+' M8 12.35V15',
        plane:'M7 2.4Q8-.5 9 2.4V5.9L14.7 9V10L9 8.6V12.1L10.2 13.7V14.6L8 14L5.8 14.6V13.7L7 12.1V8.6L1.3 10V9L7 5.9Z',
        blue:'M3.5 4L12 11.6L8 15V1L12 4.4L3.5 12',
        pad:'M1.2 3H14.8V13H1.2Z M1.2 10H14.8M8 10V13',
    };
    let d=paths[kind];
    if(kind.endsWith('Off'))d=paths[kind.slice(0,-3)]+' M1 1L15 15';
    const source='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="'+d+'" fill="none" stroke="#1a1a1a" stroke-width="1.16" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const g=Gio.BytesIcon.new(new GLib.Bytes(new TextEncoder().encode(source)));
    glyphs.set(key,g);
    return g;
}
function textBlock(root,cls,x,w,h,center){
    const l=new St.Label({style_class:cls,width:w});
    l.clutter_text.set_single_line_mode(true);
    l.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
    l.clutter_text.set_line_alignment(center?Pango.Alignment.CENTER:Pango.Alignment.LEFT);
    const bin=new St.Bin({child:l,width:w,height:h,x,y:0,y_align:Clutter.ActorAlign.FILL});
    l.y_align=Clutter.ActorAlign.CENTER;
    root.add_child(bin);
    return {l,bin};
}
class Surface {
    constructor(controller,plan){
        this.owner=controller;
        this.plan=plan;
        const f=plan.scale,[w,h]=plan.size;
        this.root=new St.Widget({style_class:'hw-display',visible:false,reactive:false,width:w,height:h});
        Main.uiGroup.add_child(this.root);
        const [x,y,sz]=plan.icon;
        this.icons=[0,1].map(()=>{
            const a=new St.Icon({x,y,icon_size:sz/f,width:sz,height:sz,opacity:0});
            this.root.add_child(a);
            return a;
        });
        this.active=0;
        const [tx,ty,tw,th]=plan.track;
        this.track=new St.Widget({x:tx,y:ty,width:tw,height:th,style_class:'hw-track'});
        this.fill=new St.Widget({width:tw,height:th,style_class:'hw-fill'});
        this.track.add_child(this.fill);
        this.root.add_child(this.track);
        const [vx,vw]=plan.readout;
        const value=textBlock(this.root,'hw-value',vx,vw,h,true);
        this.value=value.l;
        this.number=value.bin;
        const desc=textBlock(this.root,'hw-description',tx,w-tx-9*f,h,false);
        this.description=desc.l;
        this.line=desc.bin;
        this.timer=0;this.exiting=false;this.held=false;
        this.position();
    }
    position(){
        const n=this.owner.settings.get_uint(positionKey);
        this.root.set_position(...this.plan.positions[n]);
        this.offset=(n===0?1:-1)*this.plan.scale;
    }
    show([kind,title,muted=false],label,level,limit){
        const plan=this.plan,[w,h]=plan.size,f=plan.scale;
        const [x,y,tw,th]=plan.track;
        const root=this.root;
        const wasVisible=root.visible;
        const changed=this.kind!==kind;
        const hasLevel=['sound','mic','screen','keyboard'].includes(kind)&&Number.isFinite(level)&&level>=0;
        const pct=hasLevel?Math.round(Math.min(level,9.99)*100):0;
        const name=typeof label==='string'?label.trim():'';
        const message=name||(hasLevel?'':muted?title+'已静音':title);
        const shownMuted=muted||(hasLevel&&pct===0&&(kind==='sound'||kind==='mic'));
        const symbol=glyph(kind,shownMuted,pct);
        this.kind=kind;
        root.accessible_name=(message||title)+(hasLevel?' '+pct+'%':'')+(shownMuted&&hasLevel?' 已静音':'');
        const old=this.icons[this.active];
        if(old.gicon!==symbol){
            this.active=1-this.active;
            const next=this.icons[this.active];
            next.gicon=symbol;
            if(wasVisible){
                move(old,{opacity:0,duration:83},easeIn);
                move(next,{opacity:255,duration:83},settle);
            }else{
                old.remove_all_transitions();next.remove_all_transitions();
                old.opacity=0;next.opacity=255;
            }
        }
        this.number.visible=this.track.visible=hasLevel;
        this.line.visible=!!message;
        this.description.text=message;
        this.line.height=hasLevel?30*f:h;
        this.description.width=this.line.width=hasLevel?tw:w-x-8*f;
        this.track.y=hasLevel&&message?32*f:y;
        if(hasLevel){
            this.value.text=String(pct);
            const amount=Math.min(1,level/Math.max(1,Number.isFinite(limit)?limit:1));
            const target=Math.round(tw*amount);
            if(shownMuted)this.fill.add_style_class_name('hw-muted');
            else this.fill.remove_style_class_name('hw-muted');
            if(wasVisible&&!changed){
                move(this.fill,{width:target,duration:167},slide);
            }else{
                this.fill.remove_all_transitions();
                this.fill.width=target;
            }
        }
        this.stopTimer();
        if(!wasVisible||this.exiting){
            this.exiting=false;
            root.remove_all_transitions();
            if(!wasVisible){
                global.compositor.disable_unredirect();
                this.held=true;
                root.translation_y=16*this.offset;
                root.opacity=0;
                root.show();
            }
            root.get_parent().set_child_above_sibling(root,null);
            move(root,{opacity:255,translation_y:0,duration:250},slide);
        }
        this.timer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,2000,()=>{
            this.timer=0;
            this.hide();
            return GLib.SOURCE_REMOVE;
        });
    }
    stopTimer(){
        if(this.timer)GLib.source_remove(this.timer);
        this.timer=0;
    }
    release(){
        this.root.hide();
        this.exiting=false;
        if(this.held){
            this.held=false;
            global.compositor.enable_unredirect();
        }
    }
    hide(now=false){
        this.stopTimer();
        if(!this.root.visible)return;
        if(now){
            this.root.remove_all_transitions();
            this.release();
        }else if(!this.exiting){
            this.exiting=true;
            move(this.root,{translation_y:10*this.offset,opacity:0,duration:167,
                onComplete:()=>this.release()},easeIn);
        }
    }
    destroy(){
        this.hide(true);
        this.root.destroy();
    }
}
export class Indicators {
    constructor(owner){
        this.settings=owner.shortcuts;
        this.osd=Main.osdWindowManager;
        this.surfaces=new Map();
        this.plans=new Map();
        this.hooks=[];
        this.watch(Main.layoutManager,'monitors-changed',()=>this.reset());
        this.watch(St.ThemeContext.get_for_stage(global.stage),'notify::scale-factor',()=>this.reset());
        this.watch(Main.sessionMode,'updated',()=>{if(Main.sessionMode.isLocked)this.dismiss(true);});
        this.watch(this.settings,'changed::'+positionKey,()=>{
            for(const p of this.surfaces.values())p.position();
        });
        // showOne delegates to show in GNOME 51. Don't replace individual
        // windows or touch the D-Bus sender checks in the system service.
        this.wrap('showAll',(original,icon,label,level,maxLevel)=>{
            const levels=Main.layoutManager.monitors.map(()=>({level,maxLevel}));
            if(!this.route(icon,label,levels))original(icon,label,level,maxLevel);
        });
        this.wrap('show',(original,icon,label,levels)=>{
            if(!this.route(icon,label,levels))original(icon,label,levels);
        });
        this.wrap('hideAll',original=>{this.dismiss();original();});
    }
    watch(o,sig,fn){
        const id=o.connect(sig,fn);
        this.hooks.push(()=>o.disconnect(id));
    }
    wrap(key,fn){
        const o=this.osd;
        const own=Object.getOwnPropertyDescriptor(o,key);
        const previous=o[key].bind(o);
        const handler=(...args)=>fn(previous,...args);
        o[key]=handler;
        this.hooks.push(()=>{
            if(o[key]!==handler)return;
            if(own)Object.defineProperty(o,key,own);
            else delete o[key];
        });
    }
    update(plans){
        if(!plans)return;
        for(const p of plans){
            const m=Main.layoutManager.monitors[p.id];
            if(!m||p.scale!==St.ThemeContext.get_for_stage(global.stage).scale_factor||
                [m.x,m.y,m.width,m.height].some((v,i)=>v!==p.bounds[i]))continue;
            this.plans.set(p.id,p);
        }
    }
    route(icon,label,levels){
        const spec=classify(icon);
        if(!spec||!levels||Main.sessionMode.isLocked||
            Main.layoutManager.monitors.some(m=>levels[m.index]&&!this.plans.has(m.index))){
            this.dismiss(true);
            return false;
        }
        try{
            for(const m of Main.layoutManager.monitors){
                const id=m.index,v=levels[id];
                let p=this.surfaces.get(id);
                if(!v){p?.hide(true);continue;}
                this.osd._osdWindows[id]?.cancel();
                if(!p){
                    p=new Surface(this,this.plans.get(id));
                    this.surfaces.set(id,p);
                }
                p.show(spec,label,v.level,v.maxLevel);
            }
            return true;
        }catch(e){
            this.dismiss(true);
            console.error('Winbar hardware indicator',e,e.stack);
            return false;
        }
    }
    dismiss(now=false){
        for(const p of this.surfaces.values())p.hide(now);
    }
    reset(){
        for(const p of this.surfaces.values())p.destroy();
        this.surfaces.clear();
        this.plans.clear();
    }
    destroy(){
        for(const off of this.hooks.reverse())off();
        this.reset();
        glyphs.clear();
    }
}
