// GNOME 51. Clutter paints the shared corner snippet natively. Geometry
// is the visible frame inside the client buffer (GTK
// includes a large transparent shadow), never the stage's absolute origin.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Shell from 'gi://Shell';
import GObject from 'gi://GObject';
import {BrowserSeam} from './browserSeam.js';
import {fitNewWindow} from './windowPolicy.js';

const name='winbar-window-corners';
const scaleSignal=GObject.signal_lookup('real-resource-scale-changed',Clutter.Actor)
    ?'real-resource-scale-changed':'resource-scale-changed';
const declarations=`
uniform vec4 wbFrame;
uniform vec3 wbSize;

// Coordinates along and across the corner diagonal. For u = abs(x-y)
// the shorter inset follows b*(1-u/(6b))^3. Its slope is -1/2 at
// the symmetry axis; both derivatives vanish at the straight edge.
// The projection at 45 degrees is the same as the nominal radius.
float wbInset(float u, float b) {
    float t = max(0.0, 1.0 - u / (6.0 * b));
    return b * t * t * t;
}
float wbCoverage(vec2 edge, float b, float px, float distanceToEdge) {
    // The two partials are nonnegative and add up to one. Only pixels
    // whose footprint intersects the contour need numerical integration.
    if (distanceToEdge >= 0.5 * px) return 1.0;
    if (distanceToEdge <= -0.5 * px) return 0.0;
    float sum = 0.0;
    float mid = 0.5 * (edge.x + edge.y);
    for (int i = 0; i < 32; i++) {
        float d = (float(i) - 15.5) * 0.0625;
        float span = 1.0 - abs(d);
        float u = abs(edge.x - edge.y + d * px);
        float shift = (mid - 0.5*u - wbInset(u, b)) / px;
        sum += clamp(shift + 0.5*span, 0.0, span);
    }
    return sum * 0.0625;
}`;
const fragment=`
    vec2 wbPos = cogl_tex_coord_in[0].xy * wbSize.xy;
    vec2 wbEdge = min(wbPos-wbFrame.xy, wbFrame.zw-wbPos);
    float wbR = wbSize.z;
    float wbB = wbR * 0.2928932188;
    float wbPixel = max(0.001, max(abs(dFdx(wbPos.x)), abs(dFdy(wbPos.y))));
    if (max(wbEdge.x, wbEdge.y) < 6.0*wbB + wbPixel &&
        min(wbEdge.x, wbEdge.y) >= -0.85 * min(1.0, wbPixel)) {
        float u = abs(wbEdge.x - wbEdge.y);
        float inset = wbInset(u, wbB);
        float d = min(wbEdge.x, wbEdge.y) - inset;
        vec2 outward = sign(wbPos - (wbFrame.xy + wbFrame.zw) * 0.5);
        vec2 corner = wbPos + outward * wbEdge;
        // Detect each corner independently. An existing rounded border must
        // travel with the contour, including its anti-aliased shadow.
        float probe = texture2D(cogl_sampler0, (corner - outward * (wbR * 0.18)) / wbSize.xy).a;
        if (probe <= 0.60) {
            if (inset > 0.0 && abs(d) < 2.0*wbPixel) {
                float source = 0.0;
                if (u < wbR)
                    source = wbR - 0.5 * (u + sqrt(max(0.0, 2.0*wbR*wbR-u*u)));
                float delta = (inset - source) * (1.0 - smoothstep(0.7, 2.0, abs(d)/wbPixel));
                vec2 at = (wbPos + outward * delta) / wbSize.xy;
                cogl_color_out = texture2D(cogl_sampler0, at) * cogl_color_in;
            }
        } else {
            float coverage = wbCoverage(wbEdge, wbB, wbPixel, d);
            if (coverage < 1.0 && cogl_color_out.a > coverage * cogl_color_in.a) {
                vec2 samplePos = corner + outward * 1.25;
                vec4 h = texture2D(cogl_sampler0, vec2(samplePos.x, wbPos.y) / wbSize.xy);
                vec4 v = texture2D(cogl_sampler0, vec2(wbPos.x, samplePos.y) / wbSize.xy);
                // Signed distances would extrapolate outside the shadow.
                vec2 weights = max(wbEdge, vec2(0.0)) + 0.5 * wbPixel;
                vec4 shadow = mix(h, v, weights.x / (weights.x + weights.y));
                if (shadow.a > 0.35) shadow = vec4(0.0);
                shadow *= cogl_color_in.a;
                float amount = coverage * (cogl_color_in.a - shadow.a) /
                               max(0.00001, cogl_color_out.a - shadow.a);
                if (cogl_color_out.a > shadow.a)
                    cogl_color_out = mix(shadow, cogl_color_out, clamp(amount, 0.0, 1.0));
            }
        }
    }
`;
// Shell 50 supplies the same Cogl fragment hook through GLSLEffect.
// The shader is shared by all windows; only its geometry uniforms change.
const nativeSnippet=typeof Clutter.ShaderEffect.new_with_snippet==='function';
const LegacyCorners=nativeSnippet?null:GObject.registerClass(
class WinbarCornerEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline(){
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT,declarations,fragment,false);
    }
    setGeometry(next){
        this.frameLocation??=this.get_uniform_location('wbFrame');
        this.sizeLocation??=this.get_uniform_location('wbSize');
        this.set_uniform_float(this.frameLocation,4,next.slice(0,4));
        this.set_uniform_float(this.sizeLocation,3,next.slice(4));
    }
});

const eligible=new Set([Meta.WindowType.NORMAL,Meta.WindowType.DIALOG,Meta.WindowType.MODAL_DIALOG]);

export class WindowCorners {
    constructor(snap){
        this.snap=snap;
        this.context=St.ThemeContext.get_for_stage(global.stage);
        if(nativeSnippet)this.snippet=Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT,declarations,fragment);
        this.entries=new Map();
        this.dirty=new Set();
        this.scale=this.context.connect('notify::scale-factor',()=>{
            for(const e of this.entries.values())this.invalidate(e);
        });
        this.map=global.window_manager.connect('map',(_wm,a)=>this.track(a,true));
        for(const a of global.get_window_actors())this.track(a);
    }
    track(a,opening=false){
        const w=a.meta_window;
        if(!w||this.entries.has(a)||a.is_destroyed()||!eligible.has(w.get_window_type())||
            w.is_override_redirect()||w.is_attached_dialog()||(w.skip_taskbar&&w.get_window_type()===Meta.WindowType.NORMAL))return;
        if(opening&&w.get_window_type()===Meta.WindowType.NORMAL)
            fitNewWindow(w);
        const e={a,w,hooks:[],effect:null};
        this.entries.set(a,e);
        const on=(obj,sig,cb)=>e.hooks.push([obj,obj.connect(sig,cb)]);
        const update=()=>this.invalidate(e);
        on(a,'destroy',()=>this.drop(e,true));
        on(w,'size-changed',update);
        on(w,'notify::fullscreen',update);
        on(w,'notify::maximized-horizontally',update);
        on(w,'notify::maximized-vertically',update);
        on(a,'notify::allocation',()=>{if(e.fractional||e.seam)update();});
        on(a,scaleSignal,update);
        on(a,'stage-views-changed',update);
        on(a,'notify::mapped',update);
        on(w,'position-changed',()=>{if(this.snap.arrows.has(w)||e.fractional)update();});
        if(BrowserSeam.matches(w)){
            e.seam=new BrowserSeam();
            on(w,'notify::main-monitor',update);
            this.prefs??=new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
            on(this.prefs,'changed::text-scaling-factor',update);
        }
        // Native libadwaita surfaces already use the GTK radius. Avoid
        // a second, fractionally resampled offscreen pass. Only inspect
        // registered GTK clients, once per window, off the paint path.
        if(!this.checkNativeDecoration(e)){
            on(w,'notify::gtk-application-id',()=>this.checkNativeDecoration(e));
            this.invalidate(e);
        }
    }
    checkNativeDecoration(e){
        const {w,a}=e;
        if(e.checked||!w.get_gtk_application_id()||w.get_pid()<=0)return false;
        e.checked=true;
        e.probe=new Gio.Cancellable();
        // Linux lists mapped libraries here. Do not persist file paths or
        // use the process name. Without procfs, fall back to GPU coverage.
        const file=Gio.File.new_for_path('/proc/'+w.get_pid()+'/maps');
        file.load_contents_async(e.probe,(source,result)=>{
            let native=false;
            try{
                const [ok,bytes]=source.load_contents_finish(result);
                native=ok&&/\/libadwaita-[0-9]+\.so(?:\.[0-9]+)*(?: |$)/m.test(new TextDecoder().decode(bytes));
            }catch(_error){ /* optional capability check */ }
            if(this.entries.get(a)!==e)return;
            e.probe=null;
            if(native)this.drop(e);
            else this.invalidate(e);
        });
        return true;
    }
    refresh(w){
        const e=this.entries.get(w.get_compositor_private());
        if(e)this.invalidate(e);
    }
    invalidate(e){
        // Use final client allocations once per dirty frame, without a
        // permanent stage hook.
        this.dirty.add(e);
        if(this.paint)return;
        this.paint=global.stage.connect('before-paint',()=>{
            global.stage.disconnect(this.paint);
            this.paint=0;
            const queued=this.dirty;
            this.dirty=new Set();
            for(const item of queued)this.sync(item);
        });
    }
    sync(e){
        const {a,w}=e;
        if(a.is_destroyed()||e.probe)return;
        // The toolbar gap also occurs on maximized and snapped windows.
        e.seam?.sync(a,w,this.prefs.get_double('text-scaling-factor'));
        const f=w.get_frame_rect(), b=w.get_buffer_rect();
        if(!a.mapped||w.is_fullscreen()||w.get_maximize_flags()||this.snap.isPlaced(w,f)||
           f.width<16||f.height<16||b.width<16||b.height<16){
            if(e.effect){
                a.remove_effect(e.effect);
                e.effect=null;
                e.geometry=null;
            }
            return;
        }
        // Reproduce Clutter's _clutter_actor_box_enlarge_for_effects.
        // On fractional displays Mutter snaps Wayland content separately
        // from its parent. This can shift the leading padding by a pixel.
        const v=a.get_paint_volume(),p=v?.get_origin();
        const vw=v?.get_width()||b.width,vh=v?.get_height()||b.height;
        const width=Math.round(vw)+3,height=Math.round(vh)+3;
        const x=f.x-b.x+width-Math.ceil((p?.x??0)+vw+.75);
        const y=f.y-b.y+height-Math.ceil((p?.y??0)+vh+.75);
        let dx=0,dy=0,dw=0,dh=0;
        // Integer-scale moves need no corner work, even on a 2x monitor.
        e.fractional=a.get_resource_scale()>1&&
            (a.peek_stage_views()??[]).some(view=>!Number.isInteger(view.get_scale()));
        if(e.fractional&&a.get_n_children()===1){
            const surface=a.get_first_child().get_transformed_paint_volume(a);
            if(surface){
                const offset=surface.get_origin();
                if(Math.abs(offset.x)<1&&Math.abs(surface.get_width()-b.width)<1){
                    dx=offset.x;dw=surface.get_width()-b.width;
                }
                if(Math.abs(offset.y)<1&&Math.abs(surface.get_height()-b.height)<1){
                    dy=offset.y;dh=surface.get_height()-b.height;
                }
            }
        }
        const radius=Math.min(8*this.context.scale_factor,Math.min(f.width,f.height)/(12*(1-Math.SQRT1_2)));
        const next=[x+dx,y+dy,x+dx+f.width+dw,y+dy+f.height+dh,width,height,radius];
        if(e.geometry?.every((v,i)=>next[i]===v))return;
        const fx=e.effect??(nativeSnippet?Clutter.ShaderEffect.new_with_snippet(this.snippet):new LegacyCorners());
        if(nativeSnippet){
            fx.set_uniform_float('wbFrame',4,next.slice(0,4));
            fx.set_uniform_float('wbSize',3,next.slice(4));
        }else fx.setGeometry(next);
        if(!e.effect)a.add_effect_with_name(name,fx);
        e.effect=fx;
        e.geometry=next;
    }
    drop(e,dying=false){
        this.dirty.delete(e);
        this.entries.delete(e.a);
        e.probe?.cancel();
        for(const [obj,id] of e.hooks)obj.disconnect(id);
        e.seam?.reset();
        if(!dying)e.seam?.get_actor()?.remove_effect(e.seam);
        if(!dying&&e.effect)e.a.remove_effect(e.effect);
    }
    destroy(){
        global.window_manager.disconnect(this.map);
        if(this.paint)global.stage.disconnect(this.paint);
        this.context.disconnect(this.scale);
        for(const e of this.entries.values())this.drop(e);
    }
}
