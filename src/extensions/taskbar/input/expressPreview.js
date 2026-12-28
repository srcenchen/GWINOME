import {prefersReducedMotion} from '../ui/accessibility.js';
// Bound thumbnail size independently of the original image. Keep clipboard
// pixels out of the shared icon cache and stop GIF paint work on pointer leave.
import K from 'gi://Clutter';
import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';

export function thumbnail(bytes,gif,w,h,f) {
    const width=Math.round(w*f),height=Math.round(h*f);
    const actor=new St.Widget({x_align:K.ActorAlign.CENTER,y_align:K.ActorAlign.CENTER,
        width,height,content_gravity:K.ContentGravity.RESIZE_ASPECT});
    const io=new Gio.Cancellable();
    let timer=0,playing=false,iter=null,source=0,still=null;
    const draw=p=>{
        if(io.is_cancelled()||!p)return;
        const factor=Math.min(width/p.width,height/p.height,2);
        if(factor<1)p=p.scale_simple(Math.max(1,Math.round(p.width*factor)),
            Math.max(1,Math.round(p.height*factor)),GdkPixbuf.InterpType.BILINEAR);
        const content=St.ImageContent.new_with_preferred_size(p.width,p.height);
        content.set_bytes(global.stage.context.get_backend().get_cogl_context(),p.read_pixel_bytes(),
            p.has_alpha?Cogl.PixelFormat.RGBA_8888:Cogl.PixelFormat.RGB_888,p.width,p.height,p.rowstride);
        actor.content=content;
    };
    const halt=()=>{
        source++;
        if(timer)GLib.source_remove(timer);
        timer=0;iter=null;playing=false;
    };
    actor.connect('destroy',()=>{halt();io.cancel();still=null;});
    GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(Gio.MemoryInputStream.new_from_bytes(bytes),
        width*2,height*2,true,io,(_s,res)=>{
            try{
                const pic=GdkPixbuf.Pixbuf.new_from_stream_finish(res);
                if(!io.is_cancelled()){still=pic;if(!iter)draw(pic);}
            }catch(e){if(!io.is_cancelled())actor.accessible_name='图片无法预览';}
        });
    const bind=key=>{
        if(!gif||bytes.get_size()>1048576)return;
        const v=bytes.get_data(),size=new DataView(v.buffer,v.byteOffset,v.length);
        if(size.getUint16(6,true)*size.getUint16(8,true)>512*512)return;
        const tick=()=>{
            if(io.is_cancelled()||!playing||!iter)return;
            draw(iter.get_pixbuf());
            const ms=iter.get_delay_time();
            if(ms<0)return;
            timer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,Math.max(34,ms),()=>{
                timer=0;
                if(playing&&iter){iter.advance(null);tick();}
                return GLib.SOURCE_REMOVE;
            });
        };
        key.connect('notify::hover',()=>{
            if(io.is_cancelled())return;
            halt();
            if(!key.hover){if(still)draw(still);return;}
            if(!St.Settings.get().enable_animations||prefersReducedMotion())return;
            const run=source;
            playing=true;
            GdkPixbuf.PixbufAnimation.new_from_stream_async(Gio.MemoryInputStream.new_from_bytes(bytes),io,(_s,res)=>{
                try{
                    const motion=GdkPixbuf.PixbufAnimation.new_from_stream_finish(res);
                    if(!io.is_cancelled()&&run===source&&playing&&!motion.is_static_image()){
                        iter=motion.get_iter(null);tick();
                    }
                }catch{halt();}
            });
        });
    };
    return {actor,bind};
}
