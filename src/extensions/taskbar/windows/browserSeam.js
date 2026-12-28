// SPDX-License-Identifier: GPL-3.0-only
// Chromium 557320979: the toolbar separator and page can leave an empty
// texel row inside what the Wayland client declared to be opaque.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

// Cache the first missing row in a single RGBA8 texel on the GPU. Zero
// means no gap. Probe three columns instead of scanning the whole toolbar.
const intervalUs = 250_000;
const locate = `
    uniform float rows;
    uniform float first;
    uniform float last;
    uniform float rightEdge;
`;
const search = `
    float found = 0.0;
    for (float i = first; i < last; i += 1.0) {
        float y = (i + 0.5) / rows;
        float x = 0.5 * rightEdge;
        if (texture2D(cogl_sampler0, vec2(x, y)).a > 0.001) continue;
        if (texture2D(cogl_sampler0, vec2(0.25 * rightEdge, y)).a > 0.001 ||
            texture2D(cogl_sampler0, vec2(0.75 * rightEdge, y)).a > 0.001) continue;
        if (texture2D(cogl_sampler0, vec2(x, y - 1.0 / rows)).a < 0.999 ||
            texture2D(cogl_sampler0, vec2(x, y + 1.0 / rows)).a < 0.999) continue;
        found = i;
        break;
    }
    cogl_color_out = vec4(mod(found, 256.0) / 255.0, floor(found / 256.0) / 255.0, 0.0, 1.0);
`;

// Discard whole strips before rasterization. Cogl may already have transformed
// the vertices into eye space, so keep their positions and use texture
// coordinates to identify the strip and the top/bottom edge of its quad.
const strips = 16;
const position = `
    uniform float top;
    uniform float span;
    uniform float rows;
    varying vec3 sampleAt;
`;
const vertex = `
    vec2 bytes = floor(texture2D(cogl_sampler1, vec2(0.5)).rg * 255.0 + 0.5);
    float row = bytes.x + 256.0 * bytes.y;
    float band = cogl_tex_coord0_in.y * ${strips}.0;
    float start = top + floor(band) * span;
    if (row + 1.5 <= start || row - 0.5 >= start + span)
        cogl_position_out = vec4(0.0, 0.0, 0.0, 1.0);
    float y = start + fract(band) * 2.0 * span;
    sampleAt = vec3(cogl_tex_coord0_in.x, y / rows, (row + 0.5) / rows);
`;
const fragment = `
    vec2 uv = sampleAt.xy;
    if (abs(uv.y - sampleAt.z) * rows >= 1.0) discard;
    // The cached location can outlive the gap. Never overwrite opaque content.
    vec4 pixel = texture2D(cogl_sampler0, uv);
    if (pixel.a >= 0.999) discard;
    float y = sampleAt.z;
    if (texture2D(cogl_sampler0, vec2(uv.x, y)).a > 0.001) discard;
    // The row immediately above is Chrome's separator. Extend the toolbar
    // background behind it without thickening the separator as pages scroll.
    if (texture2D(cogl_sampler0, vec2(uv.x, y - 1.0 / rows)).a < 0.999 ||
        texture2D(cogl_sampler0, vec2(uv.x, y + 1.0 / rows)).a < 0.999) discard;
    vec4 toolbar = texture2D(cogl_sampler0, vec2(uv.x, y - 2.0 / rows));
    if (toolbar.a < 0.999) discard;
    cogl_color_out = pixel + (1.0 - pixel.a) * toolbar;
`;

export const BrowserSeam=GObject.registerClass(class WinbarBrowserSeam extends Clutter.Effect {
    static matches(w){
        return w.get_client_type()===Meta.WindowClientType.WAYLAND&&
            w.get_window_type()===Meta.WindowType.NORMAL&&!w.get_transient_for()&&
            /^(?:google-chrome|chromium(?:-browser)?)(?:-stable|-beta|-dev|-unstable)?$/i.test(w.get_wm_class());
    }

    sync(a,w,textScale){
        const monitor=w.get_monitor();
        const scale=monitor<0?1:global.display.get_monitor_scale(monitor);
        if(this.scale!==scale||this.textScale!==textScale)this.reset();
        this.scale=scale;
        this.textScale=textScale;
        // Chrome can keep a smaller notification subsurface around after
        // leaving fullscreen. Only the root surface uses the window texture.
        let surface=null;
        if(monitor>=0&&a.mapped&&!w.is_fullscreen()&&!Number.isInteger(this.scale*textScale)){
            const children=a.get_first_child()?.get_children()??[];
            surface=children.find(c=>c.x===0&&c.y===0&&c.width===a.width&&c.height===a.height)??null;
        }
        const previous=this.get_actor();
        if(previous===surface)return;
        this.reset();
        previous?.remove_effect(this);
        surface?.add_effect_with_name('winbar-browser-seam',this);
    }

    reset(){
        if(this.pending)GLib.Source.remove(this.pending);
        this.pending=0;
        this.nextCheck=0;
    }

    vfunc_paint(node,context,flags){
        const surface=this.get_actor();
        surface.continue_paint(context);
        if(flags&Clutter.EffectPaintFlags.BYPASS_EFFECT||surface.get_paint_opacity()!==255)return;
        const window=surface.get_parent()?.get_parent();
        if(!(window instanceof Meta.WindowActor))return;
        const buffer=window.get_texture()?.get_texture();
        if(!buffer?.is_simple())return;
        const dirty=flags&Clutter.EffectPaintFlags.ACTOR_DIRTY;
        const now=GLib.get_monotonic_time();
        this.paintTexture(node,buffer.get_plane(0),surface.width,surface.height,now,dirty);
        // A single toolbar change can be the last frame before the page
        // goes idle. Allow one trailing repaint, cancelled by normal scrolling.
        if(dirty&&!this.pending&&this.nextCheck>now&&this.nextCheck-now<intervalUs){
            this.pending=GLib.timeout_add(GLib.PRIORITY_DEFAULT,Math.ceil((this.nextCheck-now)/1000)+50,()=>{
                this.pending=0;
                this.nextCheck=0;
                if(this.get_actor()?.mapped)this.queue_repaint();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    initPipelines(){
        const ctx=global.stage.context.get_backend().get_cogl_context();
        const result=Cogl.Texture2D.new_with_size(ctx,1,1);
        this.cache=Cogl.Offscreen.new_with_texture(result);
        this.cache.allocate();
        this.cache.set_dither_enabled(false);
        this.locator=Cogl.Pipeline.new(ctx);
        this.locator.set_layer_filters(0,Cogl.PipelineFilter.NEAREST,Cogl.PipelineFilter.NEAREST);
        this.locator.add_snippet(Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT,locate,search));

        this.base=Cogl.Pipeline.new(ctx);
        this.base.set_layer_filters(0,Cogl.PipelineFilter.LINEAR,Cogl.PipelineFilter.LINEAR);
        this.base.set_layer_texture(1,result);
        this.base.set_layer_filters(1,Cogl.PipelineFilter.NEAREST,Cogl.PipelineFilter.NEAREST);
        this.base.add_snippet(Cogl.Snippet.new(Cogl.SnippetHook.VERTEX,position,vertex));
        const fill=Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT,'uniform float rows; varying vec3 sampleAt;',null);
        fill.set_replace(fragment);
        this.base.add_snippet(fill);
    }

    detect(texture,right,first,last){
        const pipeline=this.locator.copy();
        pipeline.set_layer_texture(0,texture);
        pipeline.set_uniform_1f(pipeline.get_uniform_location('rows'),texture.get_height());
        pipeline.set_uniform_1f(pipeline.get_uniform_location('first'),first);
        pipeline.set_uniform_1f(pipeline.get_uniform_location('last'),last);
        pipeline.set_uniform_1f(pipeline.get_uniform_location('rightEdge'),right);
        this.cache.draw_rectangle(pipeline,-1,-1,1,1);
    }

    prepare(width,height,tw,th){
        const scale=Math.min(th/height,this.scale);
        const top=36,bottom=Math.min(180,height-1);
        const step=(bottom-top)/strips;
        const right=Math.min(1,Math.round(width*this.scale)/tw);
        const boxes=[];
        for(let i=0;i<strips;i++){
            const box=new Clutter.ActorBox({x1:0,y1:top+step*i,x2:width,y2:top+step*(i+1)});
            boxes.push(box);
        }
        this.base.set_uniform_1f(this.base.get_uniform_location('rows'),th);
        this.base.set_uniform_1f(this.base.get_uniform_location('top'),top*scale);
        this.base.set_uniform_1f(this.base.get_uniform_location('span'),step*scale);
        this.geometry={width,height,tw,th,scale:this.scale,right,boxes,first:Math.ceil(top*scale),last:Math.floor(bottom*scale)};
    }

    paintTexture(node,texture,width,height,now,dirty){
        if(texture.get_components()!==Cogl.TextureComponents.RGBA||width<=0||height<=37)return;
        if(!this.base)this.initPipelines();
        const tw=texture.get_width(),th=texture.get_height(),g=this.geometry;
        if(!g||width!==g.width||height!==g.height||g.tw!==tw||g.th!==th||this.scale!==g.scale)
            this.prepare(width,height,tw,th);
        const {right,boxes,first,last}=this.geometry;
        if(!this.nextCheck||(dirty&&now>=this.nextCheck)){
            this.reset();
            this.detect(texture,right,first,last);
            this.nextCheck=now+intervalUs;
        }
        const pipeline=this.base.copy();
        pipeline.set_layer_texture(0,texture);
        const repair=Clutter.PipelineNode.new(pipeline);
        for(let i=0;i<strips;i++)
            repair.add_texture_rectangle(boxes[i],0,i/strips,right,(i+0.5)/strips);
        node.add_child(repair);
    }
});
