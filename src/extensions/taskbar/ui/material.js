// Keep the scene separate from the foreground, even during partial redraws.
// Never feed a partially repainted stage back into the blur.
// No CPU pixels, screenshots, redraw timers or changes to input regions.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

let palette=null;
const tag='winbar-acrylic';
const group=()=>Main.uiGroup;
function listen(obj,name,fn,undo){
    const id=obj.connect(name,fn);
    undo.push(()=>obj.disconnect(id));
}

// An independently clipped plate follows geometry, never hover/focus/press.
// Keeping the clone outside the panel also avoids affecting box measurements.
class Plate {
    constructor(actor,owner){
        this.actor=actor;
        this.owner=owner;
        this.hooks=[];
        this.geometry=[];
        this.pending=0;
        listen(actor,'notify::mapped',()=>this.sync(),this.hooks);
        listen(actor,'destroy',()=>this.destroy(true),this.hooks);
    }
    destroy(dying=false){
        if(!this.owner.plates.delete(this.actor))return;
        this.clear();
        if(!dying)this.actor.remove_style_class_name(tag);
        this.hooks.splice(0).forEach(off=>off());
    }
    clear(){
        if(this.pending)global.stage.disconnect(this.pending);
        this.pending=0;
        this.geometry.splice(0).forEach(off=>off());
        if(!this.plane)return;
        this.plane.destroy();
        this.plane=null;
    }
    sync(){
        this.clear();
        const a=this.actor, owner=this.owner;
        // Hide releases the entire scene, but retaining an unchanged tint
        // avoids invalidating the style of every descendant on every open.
        if(!owner.enabled()){
            a.remove_style_class_name(tag);
            return;
        }
        if(!a.has_style_class_name(tag))a.add_style_class_name(tag);
        if(!a.mapped)return;
        let anchor=a;
        const chain=[];
        while(anchor&&anchor!==group()){
            chain.push(anchor);
            if(anchor.get_parent()===group())break;
            anchor=anchor.get_parent();
        }
        if(!anchor||anchor.get_parent()!==group()||anchor===global.window_group)return;
        const bar=a.has_style_class_name('winbar');
        // Never keep a live clone of other applications for the permanent
        // taskbar. It has a reserved desktop strip, so use its own wallpaper.
        const desktop=bar||owner.settings.get_string('backdrop-source')==='desktop';
        const monitors=Main.layoutManager.monitors;
        const source=desktop?Main.layoutManager._backgroundGroup:global.window_group;
        if(!source||!monitors.length)return;
        const width=global.stage.width,height=global.stage.height;
        if(!width||!height)return;
        try{
            this.cloneSource(source,width,height);
            const plane=this.plane;
            group().insert_child_below(plane,anchor);
            const place=()=>this.place(bar);
            for(const node of chain){
                for(const signal of ['notify::allocation','notify::translation-x','notify::translation-y','notify::opacity','notify::clip-rect'])
                    listen(node,signal,place,this.geometry);
            }
            this.chain=chain;
            this.place(bar);
        }catch(error){
            this.clear();
            a.remove_style_class_name(tag);
            console.warn('Winbar backdrop unavailable',error.message);
        }
    }
    cloneSource(source,width,height){
        // St.Widget advertises the entire allocation to Mutter even
        // when clipped. Clutter.Actor reports the explicit clip as its
        // paint volume, keeping motion damage local to this panel.
        const plane=this.plane=new Clutter.Actor({layout_manager:new Clutter.FixedLayout(),reactive:false,opacity:0,
            name:'winbar-background',width,height,clip_to_allocation:true});
        plane.set_clip(0,0,0,0);
        // Bound the offscreen work even on a HiDPI / multi-head stage.
        // The blur is intentionally low frequency. Only the scene is
        // sampled at reduced resolution, never the text, icons or edges.
        const divisor=Math.max(1,Math.ceil(Math.max(width/1600,height/900)));
        const w=Math.ceil(width/divisor),h=Math.ceil(height/divisor);
        const lens=new St.Widget({width:w,height:h,scale_x:width/w,scale_y:height/h,reactive:false});
        // A smaller clone allocation alone crops from the upper left.
        // Preserve the stage coordinates before scaling down the whole scene.
        const scale_x=w/width,scale_y=h/height;
        if(source===global.window_group&&Config.PACKAGE_VERSION.startsWith('50.')){
            const scene=new Clutter.Actor({layout_manager:new Clutter.FixedLayout(),
                width,height,reactive:false,scale_x,scale_y});
            lens.add_child(scene);
            this.cloneWindows(source,scene);
        }else{
            lens.add_child(new Clutter.Clone({source,width,height,reactive:false,scale_x,scale_y}));
        }
        plane.add_child(lens);
        lens.add_effect_with_name(tag,new Shell.BlurEffect({
            mode:Shell.BlurMode.ACTOR,radius:Math.max(1,Math.round(30*this.owner.context.scale_factor/divisor)),brightness:1}));
    }
    cloneWindows(source,scene){
        // Mutter 50 can cull a clone of the entire window group. Mirror only
        // its children, below the Shell UI, so hover highlights cannot be
        // sampled into the next redraw. The taskbar still clones wallpaper.
        const copies=new Map();
        const sync=()=>{
            const actors=source.get_children();
            const live=new Set(actors);
            for(const [actor,image] of copies){
                if(live.has(actor))continue;
                copies.delete(actor);
                image.destroy();
            }
            for(const [index,actor] of actors.entries()){
                let image=copies.get(actor);
                if(!image){
                    image=new Clutter.Clone({source:actor,reactive:false});
                    image.add_constraint(new Clutter.BindConstraint({
                        source:actor,coordinate:Clutter.BindCoordinate.ALL}));
                    actor.bind_property('visible',image,'visible',GObject.BindingFlags.SYNC_CREATE);
                    copies.set(actor,image);
                    scene.insert_child_at_index(image,index);
                }else if(scene.get_child_at_index(index)!==image){
                    scene.set_child_at_index(image,index);
                }
            }
        };
        // Geometry and content are tracked by Clutter. Reconcile membership
        // and order only while the popup is mapped, never on every paint.
        for(const signal of ['child-added','child-removed'])listen(source,signal,sync,this.geometry);
        listen(global.display,'restacked',sync,this.geometry);
        sync();
    }
    place(bar,retry=true){
        const plane=this.plane,a=this.actor;
        if(!plane||!a.mapped)return;
        let x=0,y=0,opacity=255;
        for(const node of this.chain){
            if(!node.has_allocation()){
                // Movement notifications can precede layout. The same
                // allocation need not emit another notify on this frame.
                if(retry&&!this.pending){
                    this.pending=global.stage.connect('prepare-frame',()=>{
                        global.stage.disconnect(this.pending);
                        this.pending=0;
                        this.place(bar,false);
                    });
                }
                return;
            }
            x+=node.x+node.translation_x;
            y+=node.y+node.translation_y;
            opacity=Math.min(opacity,node.opacity);
        }
        const f=this.owner.context.scale_factor;
        const inlay=bar?0:2*f;
        // A starting panel travels through a clipped viewport. Never paint
        // wallpaper over the taskbar or into a neighbouring monitor.
        let left=Math.round(x)+inlay,top=Math.round(y)+inlay;
        let right=Math.round(x+a.width)-inlay,bottom=Math.round(y+a.height)-inlay;
        for(const node of this.chain){
            if(!(node.clip_to_allocation&&node!==a)&&!node.has_clip)continue;
            const [l,t]=node.get_transformed_position();
            if(node.clip_to_allocation&&node!==a){
                left=Math.max(left,Math.round(l));top=Math.max(top,Math.round(t));
                right=Math.min(right,Math.round(l+node.width));bottom=Math.min(bottom,Math.round(t+node.height));
            }
            // The acrylic plane lives outside the popup. It must respect
            // the same work-area clip even when the content slides inside.
            if(node.has_clip){
                const [cx,cy,w,h]=node.get_clip();
                left=Math.max(left,Math.round(l+cx));top=Math.max(top,Math.round(t+cy));
                right=Math.min(right,Math.round(l+cx+w));bottom=Math.min(bottom,Math.round(t+cy+h));
            }
        }
        if(right<=left||bottom<=top||!opacity){plane.opacity=0;return;}
        plane.set_clip(left,top,right-left,bottom-top);
        plane.opacity=opacity;
    }
}

export class Materials {
    constructor(settings){
        this.settings=settings;
        this.contrast=new Gio.Settings({schema_id:'org.gnome.desktop.a11y.interface'});
        this.context=St.ThemeContext.get_for_stage(global.stage);
        this.plates=new Map();
        this.cleanup=[];
        const refresh=()=>{for(const p of this.plates.values())p.sync();};
        for(const [obj,signal] of [[this.contrast,'changed::high-contrast'],[settings,'changed::backdrop-source'],
            [this.context,'notify::scale-factor'],[Main.layoutManager,'monitors-changed'],
            [Main.sessionMode,'updated'],[Main.overview,'showing'],[Main.overview,'hidden']])
            listen(obj,signal,refresh,this.cleanup);
        this.sheet=Gio.File.new_for_uri(import.meta.url).get_parent().get_child('startPort.css');
        this.context.get_theme().load_stylesheet(this.sheet);
        palette=this;
    }
    enabled(){
        return !Main.sessionMode.isLocked&&!Main.sessionMode.isGreeter&&!Main.overview.visible&&
            !this.contrast.get_boolean('high-contrast')&&this.settings.get_string('backdrop-source')!=='solid';
    }
    add(actor){
        const p=new Plate(actor,this);
        this.plates.set(actor,p);
        p.sync();
        return ()=>p.destroy();
    }
    destroy(){
        palette=null;
        this.cleanup.splice(0).forEach(off=>off());
        for(const p of this.plates.values())p.destroy();
        this.context.get_theme().unload_stylesheet(this.sheet);
    }
}
export function material(actor){
    return palette?.add(actor)??(()=>{});
}
