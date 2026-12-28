import {isNight} from '../look/palette.js';
// Keep notifications inside GNOME. A delivered banner is acknowledged by
// MessageTray as soon as it appears, before a person can visit the centre.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Cairo from 'cairo';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,enter,leave,existing} from '../ui/motion.js';
import {quiet} from './taskCycle.js';

export class Inbox {
    constructor(bridge){
        this.b=bridge;
        this.menu=bridge.status.dateMenu.menu;
        this.scope=new St.Widget({visible:false});
        // On a fractional monitor the message headers swap their cached
        // textures *after* the frame allocation. Keep the new children in
        // the existing icon's content box until the next allocation.
        const watched=new WeakSet();
        const watchIcons=a=>{
            if(!a||watched.has(a))return;
            watched.add(a);
            if(a instanceof St.Icon){
                a.connectObject('child-added',(icon,child)=>{
                    if(!icon.mapped||child.has_allocation()||
                       !(icon.layout_manager instanceof Clutter.BinLayout))return;
                    const box=icon.get_allocation_box();
                    if(box.get_width()>0&&box.get_height()>0&&!child.has_allocation())
                        icon.layout_manager.allocate(icon,icon.get_theme_node().get_content_box(box));
                },this.scope);
            }else{
                a.connectObject('child-added',(_p,c)=>watchIcons(c),this.scope);
                a.get_children().forEach(watchIcons);
            }
        };
        watchIcons(bridge.status.dateMenu._messageList?._messageView);
        this.unread=new WeakSet();
        this.sources=new Map();
        this.hooks=[];
        this.held=false;
        const listen=(obj,key,fn)=>{
            const id=obj.connect(key,fn);
            this.hooks.push(()=>obj.disconnect(id));
        };
        listen(Main.messageTray,'source-added',(_t,s)=>this.attach(s));
        listen(Main.messageTray,'source-removed',(_t,s)=>this.detach(s));
        listen(bridge.owner.shortcuts,'changed::always-show-bell',()=>bridge.queue());
        listen(bridge.focus.banners,'changed::show-banners',()=>bridge.queue());
        listen(Main.sessionMode,'updated',()=>bridge.queue());
        listen(this.menu,'open-state-changed',(_m,open)=>{
            // Do not move the button out from under the pointer while open.
            this.held=open&&!!this.b.monitors.get(Main.layoutManager.primaryIndex)?.face?.shown;
            if(open&&!Main.sessionMode.isLocked)this.unread=new WeakSet();
            bridge.queue();
        });
        for(const s of Main.messageTray.getSources())this.attach(s);
    }
    attach(s){
        if(this.sources.has(s))return;
        const pending=(_s,n)=>{
            if(!n.isTransient&&(!this.menu.isOpen||Main.sessionMode.isLocked))
                this.unread.add(n);
            this.b.queue();
        };
        const gone=(_s,n)=>{this.unread.delete(n);this.b.queue();};
        this.sources.set(s,[s.connect('notification-added',pending),
            s.connect('notification-request-banner',pending),s.connect('notification-removed',gone)]);
        for(const n of s.notifications)if(!n.acknowledged)pending(s,n);
    }
    detach(s){
        for(const id of this.sources.get(s)??[])s.disconnect(id);
        this.sources.delete(s);
        if(!this.b.stopped)this.b.queue();
    }
    state(){
        let fresh=false;
        if(!Main.sessionMode.isLocked){
            for(const s of this.sources.keys()){
                if(s.notifications.some(n=>this.unread.has(n)&&!n.isTransient)){fresh=true;break;}
            }
        }
        return {fresh,dnd:this.b.focus.dnd,always:this.b.owner.shortcuts.get_boolean('always-show-bell'),held:this.held};
    }
    destroy(){
        this.scope.destroy();
        this.hooks.forEach(f=>f());
        for(const s of this.sources.keys())this.detach(s);
    }
}

// Vector outlines in a 20 by 20 cell. Only static layers repaint.
// The compositor blends and transforms the layers on a state change.
function draw(area,solid,dnd){
    const cr=area.get_context();
    try{
        const [w,h]=area.get_surface_size();
        cr.translate(w/2,h/2);
        cr.scale(w/20,h/20);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        cr.setLineCap(Cairo.LineCap.ROUND);
        const hc=St.Settings.get().high_contrast;
        if(isNight()&&solid&&!hc)cr.setSourceRGB(.38,.8,1);
        else if(isNight())cr.setSourceRGB(1,1,1);
        else if(hc)cr.setSourceRGB(0,0,0);
        else if(solid)cr.setSourceRGB(0,.25,.57);
        else cr.setSourceRGB(.1,.1,.1);
        cr.setLineWidth(hc?1.45:solid?1.05:1.1);
        // The filled bell has a longer skirt and a separate lower clapper.
        if(solid){cr.translate(.24,.42);cr.scale(1.036,1.065);}
        else {cr.translate(0,.19);cr.scale(1,1.025);}
        if(dnd){
            cr.moveTo(-.6,-6.92);
            cr.curveTo(-3.25,-6.9,-4.9,-4.87,-4.9,-2.3);
        }else{
            cr.moveTo(4.9,-2.3);
            cr.curveTo(4.9,-5.07,2.71,-7.05,0,-7.05);
            cr.curveTo(-2.71,-7.05,-4.9,-5.07,-4.9,-2.3);
        }
        cr.lineTo(-4.9,1.25);
        cr.curveTo(-4.9,2.15,-6.55,2.88,-6.55,3.61);
        cr.curveTo(-6.55,4.09,-6.14,4.45,-5.6,4.45);
        cr.lineTo(5.6,4.45);
        cr.curveTo(6.14,4.45,6.55,4.09,6.55,3.54);
        cr.curveTo(6.55,2.88,4.9,2.15,4.9,1.25);
        if(dnd){
            cr.lineTo(4.9,-.05);
            if(solid){
                cr.lineTo(1.8,-.05);
                cr.curveTo(.27,-.05,-.6,-.96,-.6,-2.22);
                cr.lineTo(-.6,-6.92);
            }
        }else cr.closePath();
        if(solid)cr.fillPreserve();
        cr.stroke();
        if(solid){
            cr.moveTo(-2.44,6.1);
            cr.curveTo(-1.84,8.58,1.84,8.58,2.44,6.1);
            cr.closePath();cr.fill();
        }else{
            cr.moveTo(-2.1,4.58);
            cr.curveTo(-2.1,7.55,2.1,7.55,2.1,4.58);
            cr.stroke();
        }
        if(dnd){
            cr.setLineWidth(hc?1.65:1.35);
            cr.moveTo(1.8,-7.5);cr.lineTo(6.8,-7.5);
            cr.lineTo(1.8,-2.3);cr.lineTo(6.8,-2.3);
            cr.stroke();
        }
    }finally{cr.$dispose();}
}

export function shiftTray(a,dx){
    if(!dx)return;
    if(quiet()){
        a.remove_transition('translation-x');
        a.translation_x=0;
        return;
    }
    a.translation_x+=dx;
    move(a,{translation_x:0,duration:250},existing);
}

export class ClockFace {
    constructor(item,label){
        this.root=new St.Widget({reactive:false,x_align:Clutter.ActorAlign.CENTER,y_align:Clutter.ActorAlign.CENTER});
        this.text=new St.Bin({child:label,x_align:Clutter.ActorAlign.CENTER,y_align:Clutter.ActorAlign.CENTER});
        this.root.add_child(this.text);
        this.glyph=new St.Widget({reactive:false,scale_x:0,scale_y:0});
        this.glyph.set_pivot_point(.5,.5);
        this.root.add_child(this.glyph);
        this.icons=new Map();
        for(let code=0;code<4;code++){
            const a=new St.DrawingArea({opacity:0});
            a.connect('repaint',()=>draw(a,!!(code&1),!!(code&2)));
            this.icons.set(code,a);this.glyph.add_child(a);
        }
        this.shown=false;
        item.face=this;
        item.label=label;
        const redraw=()=>{for(const a of this.icons.values())a.queue_repaint();};
        St.Settings.get().connectObject('notify::high-contrast',redraw,
            'notify::color-scheme',redraw,this.root);
    }
    apply(plan,t,item,f){
        const p=plan??{span:0,size:20};
        const shown=!!p.span;
        const dx=this.width===undefined?0:(t.w-this.width)*f;
        const code=Number(p.fresh??false)+2*Number(p.dnd??false);
        if(this.width===t.w&&this.code===code&&this.scale===f)return;
        const animate=this.width!==undefined&&item.ready&&this.root.mapped&&!quiet()&&this.scale===f;
        const w=t.w*f,h=t.h*f,box=p.size*f;
        this.root.set_size(w,h);
        this.text.set_size(w-p.span*f,h);
        this.glyph.set_position(w-box,Math.round((h-box)/2));
        this.glyph.set_size(box,box);
        this.hint=p.hint;
        // Keep the slot anchored to the right edge while the clock travels.
        if(animate)shiftTray(this.text,dx);
        const icon=this.glyph;
        for(const [id,a] of this.icons){
            if(a.width!==box||a.height!==box)a.set_size(box,box);
            if(!shown)continue;
            const opacity=id===code?255:0;
            if(!animate||!this.shown){a.remove_transition('opacity');a.opacity=opacity;}
            else a.ease({opacity,duration:83,mode:Clutter.AnimationMode.LINEAR});
        }
        const scale=shown?1:0;
        const end={scale_x:scale,scale_y:scale};
        if(!animate){
            icon.remove_all_transitions();
            icon.set(end);
        }else if(this.shown!==shown){
            move(icon,{...end,duration:167},shown?enter:leave);
        }
        this.shown=shown;this.code=code;this.width=t.w;this.scale=f;
        item.clock.accessible_description=shown?p.hint+'，通知中心，Win + N':'通知中心，Win + N';
    }
    hit(x){
        if(!this.shown||!this.glyph.mapped)return false;
        const [left]=this.root.get_transformed_position();
        return x>=left+this.root.width-this.glyph.width;
    }
}
