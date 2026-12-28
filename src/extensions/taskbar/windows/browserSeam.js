// SPDX-License-Identifier: GPL-3.0-only
// Chromium 557320979: the toolbar separator and page can leave an empty
// texel row inside what the Wayland client declared to be opaque.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

const declarations=`
uniform float rows;
uniform float rightEdge;
`;
const fragment=`
    vec2 uv = cogl_tex_coord_in[0].xy;
    vec4 pixel = cogl_color_out;
    if (pixel.a >= 0.999) discard;

    // At fractional positions a hole may contribute to two output rows.
    // Inspect the actual source texel centres before repairing either one.
    float y = (floor(uv.y * rows) + 0.5) / rows;
    if (texture2D(cogl_sampler0, vec2(uv.x, y)).a > 0.001)
        y += sign(uv.y - y) / rows;
    if (texture2D(cogl_sampler0, vec2(uv.x, y)).a > 0.001 ||
        texture2D(cogl_sampler0, vec2(0.25 * rightEdge, y)).a > 0.001 ||
        texture2D(cogl_sampler0, vec2(0.75 * rightEdge, y)).a > 0.001) discard;
    vec4 above = texture2D(cogl_sampler0, vec2(uv.x, y - 1.0 / rows));
    vec4 below = texture2D(cogl_sampler0, vec2(uv.x, y + 1.0 / rows));
    if (above.a < 0.999 || below.a < 0.999) discard;

    // Keep the existing premultiplied separator. Extend the first opaque
    // page row only into the missing coverage.
    cogl_color_out = pixel + (1.0 - pixel.a) * below;
`;

export const BrowserSeam=GObject.registerClass(class WinbarBrowserSeam extends Clutter.Effect {
    static matches(w){
        return w.get_client_type()===Meta.WindowClientType.WAYLAND&&
            w.get_window_type()===Meta.WindowType.NORMAL&&!w.get_transient_for()&&
            /^(?:google-chrome|chromium(?:-browser)?)(?:-stable|-beta|-dev|-unstable)?$/i.test(w.get_wm_class());
    }

    sync(a,w,textScale){
        const monitor=w.get_monitor();
        this.scale=monitor<0?1:global.display.get_monitor_scale(monitor);
        // Chrome can keep a smaller notification subsurface around after
        // leaving fullscreen. Only the root surface uses the window texture.
        let surface=null;
        if(monitor>=0&&a.mapped&&!w.is_fullscreen()&&!Number.isInteger(this.scale*textScale)){
            const children=a.get_first_child()?.get_children()??[];
            surface=children.find(c=>c.x===0&&c.y===0&&c.width===a.width&&c.height===a.height)??null;
        }
        const previous=this.get_actor();
        if(previous===surface)return;
        previous?.remove_effect(this);
        surface?.add_effect_with_name('winbar-browser-seam',this);
    }

    vfunc_paint(node,context,flags){
        const surface=this.get_actor();
        surface.continue_paint(context);
        if(flags&Clutter.EffectPaintFlags.BYPASS_EFFECT||surface.get_paint_opacity()!==255)return;
        const window=surface.get_parent()?.get_parent();
        if(!(window instanceof Meta.WindowActor))return;
        const buffer=window.get_texture()?.get_texture();
        if(!buffer?.is_simple())return;
        this.paintTexture(node,buffer.get_plane(0),surface.width,surface.height);
    }

    paintTexture(node,texture,width,height){
        if(texture.get_components()!==Cogl.TextureComponents.RGBA)return;

        // Limit the extra draw to the toolbar area. Do not copy the whole
        // window to an offscreen buffer or read any pixels back into JS.
        const top=36,bottom=Math.min(180,height-1);
        if(width<=0||bottom<=top)return;
        if(!this.base){
            this.base=Cogl.Pipeline.new(global.stage.context.get_backend().get_cogl_context());
            this.base.set_layer_filters(0,Cogl.PipelineFilter.LINEAR,Cogl.PipelineFilter.LINEAR);
            this.base.add_snippet(Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT,declarations,fragment));
            this.rows=this.base.get_uniform_location('rows');
            this.rightEdge=this.base.get_uniform_location('rightEdge');
        }
        // Chrome can reuse a larger DMA-BUF with a top-left viewport.
        // Only the paint node for this frame should retain its texture.
        const right=Math.min(1,Math.round(width*this.scale)/texture.get_width());
        const dy=Math.min(1/height,this.scale/texture.get_height());
        const pipeline=this.base.copy();
        pipeline.set_layer_texture(0,texture);
        pipeline.set_uniform_1f(this.rows,texture.get_height());
        pipeline.set_uniform_1f(this.rightEdge,right);
        const repair=Clutter.PipelineNode.new(pipeline);
        const box=new Clutter.ActorBox({x1:0,y1:top,x2:width,y2:bottom});
        repair.add_texture_rectangle(box,0,top*dy,right,bottom*dy);
        node.add_child(repair);
    }
});
