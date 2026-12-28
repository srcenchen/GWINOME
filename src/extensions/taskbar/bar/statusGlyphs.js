import Gio from 'gi://Gio';
import {isNight} from '../look/palette.js';
// Status signals are shared across displays. Keep the native icons in the
// tree for their names, visibility, scroll controllers, ATK and menus.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Cairo from 'cairo';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import {move} from '../ui/motion.js';
import {quiet} from './taskCycle.js';

const sync=GObject.BindingFlags.SYNC_CREATE;
const pi=Math.PI;
const ink='#191919';
function color(cr,rgb){
    const v=parseInt(rgb.slice(1),16);
    cr.setSourceRGB((v>>16)/255,((v>>8)&255)/255,(v&255)/255);
}
function line(cr,x,y,...ends){
    cr.moveTo(x,y);
    for(let i=0;i<ends.length;i+=2)cr.lineTo(ends[i],ends[i+1]);
}
function rect(cr,x,y,w,h,r){
    r=Math.min(r,w/2,h/2);
    cr.newSubPath();
    cr.arc(x+w-r,y+r,r,-pi/2,0);
    cr.arc(x+w-r,y+h-r,r,0,pi/2);
    cr.arc(x+r,y+h-r,r,pi/2,pi);
    cr.arc(x+r,y+r,r,pi,1.5*pi);
    cr.closePath();
}
// All coordinates are relative to the optical centre, in logical pixels.
function draw(cr,shape,layer,hc,fg,bg){
    const [kind,value,fill,mark]=shape;
    color(cr,fg);
    cr.setLineWidth(hc?1.48:1.13);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    cr.setLineCap(Cairo.LineCap.ROUND);
    switch(kind){
    case 'wifi':
        if(!layer){cr.arc(.43,4.13,1.4,0,2*pi);cr.fill();}
        else{
            // The three arcs are not concentric. Keep each end short of
            // its neighbour even on the 1.5x grid.
            const [y,r,angle]=[[4.2,3.7,1.06],[3.63,6.25,1.02],[3.55,9.25,.96]][layer-1];
            cr.arc(.43,y,r,-pi/2-angle,-pi/2+angle);cr.stroke();
        }
        break;
    case 'cell':{
        const h=3.25+layer*3.4;
        rect(cr,-7.5+layer*4,6.7-h,2.9,h,.72);cr.fill();break;
    }
    case 'speaker':
        // Optical offset for the asymmetrical cone and the wider wave.
        cr.translate(-1,0);cr.scale(.94,1);
        if(!layer){
            cr.moveTo(-8,-1.65);cr.curveTo(-8,-2.2,-7.65,-2.55,-7.08,-2.55);
            cr.lineTo(-5,-2.55);cr.lineTo(-2,-5.1);
            cr.curveTo(-1.67,-5.38,-1.4,-5.06,-1.4,-4.72);
            cr.lineTo(-1.4,4.72);
            cr.curveTo(-1.4,5.06,-1.67,5.38,-2,5.1);
            cr.lineTo(-5,2.55);cr.lineTo(-7.08,2.55);
            cr.curveTo(-7.65,2.55,-8,2.2,-8,1.65);
            cr.closePath();cr.stroke();
        }else if(layer===4){
            line(cr,1.65,-2.65,7,2.65);line(cr,1.65,2.65,7,-2.65);cr.stroke();
        }else{
            const [r,angle]=[[3.21,.8],[6.48,.76],[9.58,.76]][layer-1];
            cr.arc(-1.26,0,r,-angle,angle);cr.stroke();
        }
        break;
    case 'battery':
        // Even at zero, a critical state must retain a visible warning.
        if(!hc&&mark==='critical')color(cr,fill);
        cr.setLineWidth(hc?1.5:mark==='critical'?1.3:1.04);
        rect(cr,-9.8,-4.78,18.66,9.56,2.57);cr.stroke();
        cr.moveTo(8.96,-2.1);
        cr.curveTo(10.91,-2,10.91,2,8.96,2.1);cr.fill();
        if(value>0){
            color(cr,hc||fill===ink?fg:fill);
            rect(cr,-8.18,-3,value,6,1.04);cr.fill();
        }
        if(mark){
            // The contrasting keyline keeps the badge legible on a full cell.
            for(const border of [true,false]){
                color(cr,border?bg:!hc&&mark==='critical'?fill:fg);
                if(mark==='bolt'){
                    line(cr,.12,-8.05,-3,-3.8,-.73,-3.8,-1.1,-.9,2.12,-5.2,-.12,-5.2);
                    cr.closePath();cr.setLineWidth(border?2.72:.52);cr.strokePreserve();cr.fill();
                }else if(mark==='plug'){
                    line(cr,-1.85,-7.1,-1.85,-5.36);line(cr,.95,-7.1,.95,-5.36);
                    line(cr,-.45,-2.38,-.45,-.92);rect(cr,-2.8,-5.15,4.71,2.88,1.1);
                    cr.setLineWidth(border?3.1:1.03);cr.stroke();
                }else{
                    line(cr,3.6,-3.25,3.6,.32);line(cr,3.6,2.9,3.6,3);
                    cr.setLineWidth(border?3.6:1.6);cr.stroke();
                }
            }
        }
        break;
    case 'wired':
        rect(cr,-7.75,-6.6,12.43,9.41,1.15);cr.stroke();
        line(cr,-1.55,2.88,-1.55,6.05);line(cr,-5.1,6.45,1.92,6.45);cr.stroke();
        color(cr,bg);rect(cr,1.06,-4.6,7.61,8.7,1.01);cr.fill();color(cr,fg);
        rect(cr,2.58,-3.37,5.07,6.19,.65);
        line(cr,3.83,-3.37,3.83,-5.4);line(cr,6.41,-3.37,6.41,-5.4);
        line(cr,5.15,2.82,5.15,6.58);cr.stroke();break;
    case 'offline':
        cr.arc(0,0,7.48,0,pi*2);
        cr.save();cr.scale(.46,1);cr.newSubPath();cr.arc(0,0,7.48,0,pi*2);cr.restore();
        line(cr,-6.54,-3.02,6.54,-3.02);line(cr,-6.54,3.02,6.54,3.02);cr.stroke();
        color(cr,bg);cr.arc(4.65,4.65,4.65,0,pi*2);cr.fill();color(cr,fg);
        line(cr,2.67,2.67,6.7,6.7);line(cr,2.67,6.7,6.7,2.67);cr.stroke();break;
    case 'hotspot':
        cr.arc(0,0,1.6,0,pi*2);cr.fill();
        for(const r of [4.5,7.65])for(const a of [0,pi]){
            cr.arc(0,0,r,a-.88,a+.88);cr.stroke();
        }
        break;
    case 'plane':
        line(cr,-.8,-7.5,-1.25,-1.45,-7.5,2,-7.5,3.34,-1.26,2.1,-1,5.04,-3,6.8,-3,7.7,0,7,3,7.7,3,6.8,1,5.04,1.26,2.1,7.5,3.34,7.5,2,1.25,-1.45,.8,-7.5,0,-8.3);
        cr.closePath();cr.fill();break;
    }
}

function alphas([kind,n],hc){
    const dim=hc?94:66;
    if(kind==='speaker')return [255,n>0?255:0,n>1?255:n?dim:0,n>2?255:n?dim:0,n?0:255];
    if(kind==='wifi'||kind==='cell')return [0,1,2,3].map(i=>i<(n<0?1:n)?255:dim);
    return [255];
}

// Only changed strokes animate. The focus target, shared speaker cone and
// unaffected rings stay still. No animation requires a JS paint timer.
class Glyph {
    constructor(icon,kind,metrics,mode,owner){
        this.icon=icon;
        this.kind=kind;
        this.mode=mode;
        this.owner=owner;
        this.layers=[];
        const p=this.parent=icon.get_parent();
        const visible=icon.visible;
        this.expand=icon.y_expand;
        this.align=icon.y_align;
        this.style=icon.get_style();
        this.opacity=icon.opacity;
        this.size=icon.icon_size;
        this.index=p.get_children().indexOf(icon);
        const bin=this.bin=new St.Widget({layout_manager:new Clutter.BinLayout(),
            x_align:icon.x_align,y_align:icon.y_align,x_expand:icon.x_expand,y_expand:icon.y_expand});
        if(p instanceof St.Button)p.set_child(bin);
        else{
            p.remove_child(icon);
            p.insert_child_at_index(bin,this.index);
        }
        bin.add_child(icon);
        // Clutter shows actors on parenting even when their backing device
        // is absent. Preserve the original visibility in both directions.
        icon.visible=visible;
        const bar=mode==='bar';
        if(bar){
            icon.icon_size=metrics.icon;
            icon.y_expand=true;
            icon.y_align=Clutter.ActorAlign.FILL;
            icon.set_style('padding: 0px '+metrics.gap/2+'px;');
        }else if(kind==='power'){
            icon.icon_size=18;
            icon.set_style('padding:0px 2px;');
        }else if(kind==='sound'){
            icon.icon_size=18;
        }
        this.visible=icon.bind_property('visible',bin,'visible',sync);
        // A SystemIndicator otherwise sees the previous wrapper visibility
        // when the original icon changes during a hotplug.
        if(p._syncIndicatorsVisible){
            bin.connect('notify::visible',()=>p._syncIndicatorsVisible());
            p._syncIndicatorsVisible();
        }
        if(owner){
            owner.connectObject('notify::checked',()=>this.repaint(),bin);
        }
    }
    repaint(){for(const a of this.layers)a.queue_repaint();}
    paint(a,i){
        const cr=a.get_context();
        try{
            if(!this.shape)return;
            const [w,h]=a.get_surface_size();
            const scale=St.ThemeContext.get_for_stage(global.stage).scale_factor;
            cr.translate(w/2,h/2);
            const f=Math.min(scale,w/(this.kind==='power'?22:18),h/18);
            cr.scale(f,f);
            const dark=isNight();
            const bright=dark !== Boolean(this.owner?.checked);
            draw(cr,this.shape,i,this.hc,bright?'#ffffff':this.hc?'#000000':ink,
                dark?'#202020':'#ffffff');
        }finally{cr.$dispose();}
    }
    show(shape,hc,immediate){
        const key=JSON.stringify([shape,hc]);
        if(!immediate&&this.last===key)return;
        this.last=key;
        const orig=this.shape;
        this.shape=shape;
        this.hc=hc;
        this.icon.opacity=shape?0:this.opacity;
        const values=shape?alphas(shape,hc):[];
        const same=shape&&orig&&orig[0]===shape[0];
        while(this.layers.length>values.length)this.layers.pop().destroy();
        for(const [i,v] of values.entries()){
            let a=this.layers[i];
            if(!a){
                a=new St.DrawingArea({x_expand:true,y_expand:true,reactive:false});
                this.bin.insert_child_below(a,this.icon);
                a.connect('repaint',()=>this.paint(a,i));
                this.layers.push(a);
            }
            // Repaint paths only on a geometry/colour change. Level changes
            // are composited from the existing textures by Mutter.
            if(!same||this.kind==='power'||immediate)a.queue_repaint();
            const seeking=shape[1]===-1;
            // The network search state has no approved looping cue.
            // Never turn the 83 ms highlight into a perpetual flash.
            if(seeking||!same||immediate||quiet()||!this.bin.mapped||orig?.[1]===-1){
                a.remove_transition('opacity');a.opacity=v;
            }else if(v!==a.opacity||a.get_transition('opacity')){
                move(a,{opacity:v,duration:83});
            }
        }
    }
    destroy(){
        this.shape=null;
        this.visible.unbind();
        const {icon,parent:p,bin}=this;
        const visible=icon.visible;
        bin.remove_child(icon);
        if(p instanceof St.Button)p.set_child(icon);
        else p.insert_child_at_index(icon,this.index);
        bin.destroy();
        icon.visible=visible;
        icon.y_expand=this.expand;
        icon.y_align=this.align;
        icon.set_style(this.style);
        icon.icon_size=this.size;
        icon.opacity=this.opacity;
        p._syncIndicatorsVisible?.();
    }
}

export class StatusGlyphs {
    constructor(b,metrics){
        this.b=b;
        this.q=b.status.quickSettings;
        this.metrics=metrics;
        const q=this.q;
        this.icons={network:q._network?._primaryIndicator,
            sound:q._volumeOutput?._indicator,power:q._system?._indicator};
        this.battery=q._system?._systemItem?.powerToggle;
        this.slots=[];
        this.keys=new Map();
        this.hooks=[];
        this.watch(St.Settings.get(),['notify::color-scheme','notify::high-contrast','notify::reduced-motion','notify::enable-animations'],()=>this.refresh(true));
        for(const a of [...Object.values(this.icons),q._powerProfiles?._indicator])
            this.watch(a,['notify::gicon','notify::visible'],()=>this.queue());
        // The Rust bar gives this container a fixed allocation. Request a new
        // measure even if the label is squeezed into that same allocation.
        for(const a of Object.values(this.icons))
            this.watch(a,['notify::visible'],()=>this.b.queue());
        this.watch(q._system?._percentageLabel,['notify::visible','notify::text'],()=>this.b.queue());
        this.watch(this.battery?._proxy,['g-properties-changed'],()=>this.queue());
        this.send();
    }
    watch(a,signals,fn){
        if(!a)return;
        for(const sig of signals){
            const id=a.connect(sig,fn);
            this.hooks.push(()=>a.disconnect(id));
        }
    }
    queue(){
        if(this.idle||this.b.stopped)return;
        this.idle=GLib.idle_add(GLib.PRIORITY_DEFAULT,()=>{
            this.idle=0;
            this.send();
            return GLib.SOURCE_REMOVE;
        });
    }
    send(){
        const p=this.battery?._proxy;
        const power=p?.IsPresent&&Number.isFinite(p.Percentage)?
            {state:p.State,level:p.Percentage,warning:p.get_cached_property('WarningLevel')?.unpack()??p.WarningLevel,
             saver:this.q._powerProfiles?._indicator?.icon_name==='power-profile-power-saver-symbolic'}:null;
        const data={type:'status',net:this.icons.network?.icon_name,audio:this.icons.sound?.icon_name,power};
        const signature=JSON.stringify(data);
        if(signature===this.signature)return;
        this.signature=signature;
        this.b.send({...data,token:++this.b.statusToken});
    }
    receive(p){
        if(p.token!==this.b.statusToken)return;
        this.plan=p;
        this.refresh(false);
    }
    refresh(immediate){
        // The tray expander is a fixed-color file icon, including on secondary
        // monitors. Preserve the rotation and pointer target on theme changes.
        const name=isNight()?'/look/chevron.svg':'/icons/chevron.svg';
        for(const item of this.b.monitors.values()){
            const icon=item.chevron?.get_child?.();
            const path=this.b.owner.path+name;
            if(icon instanceof St.Icon && icon.gicon?.get_file?.().get_path()!==path)
                icon.gicon=Gio.icon_new_for_string(path);
        }
        for(const slot of this.slots)this.update(slot,immediate);
    }
    update(slot,immediate){
        if(!this.plan)return;
        let shape=this.plan[slot.kind];
        if(slot.owner&&shape?.[0]!=='wifi')shape=null;
        slot.show(shape,St.Settings.get().high_contrast,immediate);
    }
    add(icon,kind,mode='bar',owner=null){
        if(!icon?.get_parent())return;
        const slot=new Glyph(icon,kind,this.metrics,mode,owner);
        this.slots.push(slot);
        this.update(slot,true);
    }
    percentage(label){
        if(!label)return;
        const text=label.clutter_text,prev=text.get_attributes(),style=label.get_style();
        const attrs=prev?.copy()??new Pango.AttrList();
        attrs.insert(Pango.attr_font_features_new('tnum=1'));
        text.set_attributes(attrs);
        label.set_style('font-size:12px; min-width:2.4em; padding:0 0 0 1px;');
        this.hooks.push(()=>{label.set_style(style);text.set_attributes(prev);});
    }
    primary(){
        this.percentage(this.q._system?._percentageLabel);
        for(const [k,a] of Object.entries(this.icons)){
            if(!a)continue;
            this.add(a,k);
            const bin=a.get_parent();
            bin.accessible_name={network:'网络和 Internet',sound:'音量',power:'电源和电池'}[k];
            this.keys.set(bin,k);
            this.b.tips.register(bin,{kind:k});
        }
        this.add(this.battery?._icon,'power','quick');
        this.add(this.q._volumeOutput?._output?._icon,'sound','quick');
        this.b.queue();
        const wireless=this.q._network?._wirelessToggle;
        const face=wireless?._box?.get_first_child();
        if(face?._icon)this.add(face._icon,'network','quick',face);
    }
    mirror(child){
        const entries=[];
        // Match the primary button's 14 dp trailing inset. Both displays
        // keep the same pointer targets, including above and below the glyph.
        child.set_style('spacing:0; padding:0 14px 0 0;');
        for(const [k,orig] of Object.entries(this.icons)){
            if(!orig)continue;
            const copy=new St.Icon({icon_size:this.metrics.icon});
            orig.bind_property('gicon',copy,'gicon',sync);
            orig.bind_property('visible',copy,'visible',sync);
            child.add_child(copy);
            this.add(copy,k);
            if(k==='sound'){
                copy.reactive=true;
                const scroll=new Clutter.ScrollController({flags:Clutter.ScrollControllerFlags.SCROLL_VERTICAL|
                    Clutter.ScrollControllerFlags.PHYSICAL_DIRECTION});
                scroll.connect('scroll',(_c,_s,_src,x,y)=>{
                    this.q._volumeOutput._onScroll(_src,x,y);
                    return Clutter.EVENT_STOP;
                });
                copy.add_action(scroll);
            }
            entries.push([copy,k]);
        }
        const src=this.q._system?._percentageLabel;
        if(src){
            const label=new St.Label({y_align:Clutter.ActorAlign.CENTER});
            src.bind_property('visible',label,'visible',sync);
            src.bind_property('text',label,'text',sync);
            child.add_child(label);
            this.percentage(label);
        }
        return entries;
    }
    destroy(){
        if(this.idle)GLib.source_remove(this.idle);
        for(const f of this.hooks)f();
        for(const slot of this.slots.reverse())slot.destroy();
        this.slots=[];
    }
}
