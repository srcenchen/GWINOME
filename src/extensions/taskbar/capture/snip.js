import * as Buttons from '../ui/buttons.js';
// Only the interactive, unlocked Shell screenshot surface is styled here.
// The native grab, permissions, snapshot lifetime, clipboard, file storage,
// notifications and PipeWire recording stay under ScreenshotUI's control.
import K from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Meta from 'gi://Meta';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Cairo from 'cairo';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Shot from 'resource:///org/gnome/shell/ui/screenshot.js';
import {editorLocation,boundsOf,pathOf,shapeEnd} from './snipGeometry.js';
import {slide,settle,move,press} from '../ui/motion.js';

const glyphs={
    move:'M8 1V15M1 8H15M5.6 3.4L8 1L10.4 3.4M5.6 12.6L8 15L10.4 12.6M3.4 5.6L1 8L3.4 10.4M12.6 5.6L15 8L12.6 10.4',
    rectangle:'M2.5 2.5H13.5Q15 2.5 15 4V12Q15 13.5 13.5 13.5H2.5Q1 13.5 1 12V4Q1 2.5 2.5 2.5Z',
    ellipse:'M14.5 8A6.5 6.5 0 1 1 1.5 8A6.5 6.5 0 1 1 14.5 8Z',
    arrow:'M2 14L14 2M6.5 2H14V9.5',
    line:'M2 14L14 2',
    mosaic:'M1.5 1.5H5.5V5.5H1.5Z M10.5 1.5H14.5V5.5H10.5Z M6 6H10V10H6Z M1.5 10.5H5.5V14.5H1.5Z M10.5 10.5H14.5V14.5H10.5Z',
    swatch:'M14 8A6 6 0 1 1 2 8A6 6 0 1 1 14 8Z',
    camera:'M4 5H6L7.5 3H12.5L14 5H16A2.5 2.5 0 0 1 18.5 7.5V14.5A2.5 2.5 0 0 1 16 17H4A2.5 2.5 0 0 1 1.5 14.5V7.5A2.5 2.5 0 0 1 4 5Z M13.5 10.75A3.5 3.5 0 1 1 6.5 10.75A3.5 3.5 0 1 1 13.5 10.75Z',
    video:'M4 4H11A2.5 2.5 0 0 1 13.5 6.5V13.5A2.5 2.5 0 0 1 11 16H4A2.5 2.5 0 0 1 1.5 13.5V6.5A2.5 2.5 0 0 1 4 4Z M13.5 8L17.3 5.5Q18.5 4.8 18.5 6.2V13.8Q18.5 15.2 17.3 14.5L13.5 12',
    text:'M2.5 5V2.5H13.5V5M8 2.5V13.5M5.5 13.5H10.5',
    rect:'M9.8 13H3Q1 13 1 11V4Q1 2 3 2H12.6Q14.6 2 14.6 4V10M13 11V15M11 13H15',
    window:'M9.2 13.8H4Q2 13.8 2 11.8V4Q2 2 4 2H12Q14 2 14 4V9.5M2.5 5H13.5M13 11V15M11 13H15',
    full:'M3 3H13Q15 3 15 5V11Q15 13 13 13H3Q1 13 1 11V5Q1 3 3 3ZM5 5H3V7M11 5H13V7M3 9V11H5M11 11H13V9',
    free:'M9.7 14C3 14.5 .6 12 1.3 6.1S9.1 .4 10.1 4.1S15 5.6 14.4 9.6M13 11V15M11 13H15',
    close:'M3.3 3.3L12.7 12.7M12.7 3.3L3.3 12.7',
    down:'M4.5 6.4L8 9.9L11.5 6.4',
    pen:'M1.5 14.5L2.4 10.8L11.05 2.15Q12.3 1 13.7 2.3Q15 3.7 13.85 4.95L5.2 13.6L1.5 14.5 M9.7 3.65L12.35 6.3M2.5 10.6L5.4 13.5',
    marker:'M3 9L10.4 1.6L14.4 5.6L7 13L3 9ZM2 14L4.5 11M7.5 4.5L11.5 8.5M1 15H6',
    undo:'M5 2L1.5 5.5L5 9M2 5.5H9A4 4 0 0 1 9 13.5H6',
    redo:'M11 2L14.5 5.5L11 9M14 5.5H7A4 4 0 0 0 7 13.5H10',
    accept:'M1.5 8L6 12.5L14.5 4',
    pointer:'M2 1L13 8L8.5 8.8L11 14L8.5 15L6 10L2.5 13Z',
    stop:'M4 3H12Q13 3 13 4V12Q13 13 12 13H4Q3 13 3 12V4Q3 3 4 3Z',
    crop:'M4 1V10Q4 12 6 12H15M1 4H10Q12 4 12 6V15',
};
const kinds=['rect','window','full','free'];
const titles=['矩形','窗口','全屏','任意形状'];
const descriptions={
    move:'移动选区  V',rectangle:'矩形  5',ellipse:'椭圆  8',line:'直线  4',arrow:'箭头  6',
    pen:'画笔',marker:'荧光笔  3',mosaic:'马赛克  7',text:'文字  T',red:'红色',blue:'蓝色',
    undo:'撤销  Ctrl + Z',redo:'重做  Ctrl + Y',cancel:'取消  Esc',confirm:'确定并复制  Enter',
};
const shortcuts=['move','red','blue','marker','line','rectangle','arrow','mosaic','ellipse','text'];
const shapes=new Set(['line','rectangle','ellipse','arrow','mosaic']);
const colors={red:[.82,.12,.18,1],blue:[0,.4,.78,1],marker:[1,.85,0,.46]};
const bound=(n,l,r)=>Math.max(l,Math.min(r,n));
const area=(x,y,X,Y)=>[Math.min(x,X),Math.min(y,Y),Math.abs(X-x),Math.abs(Y-y)];
const inside=([l,t,w,h],x,y)=>x>=l&&x<l+w&&y>=t&&y<t+h;
const glyphCache=new Map();
function iconTexture(name,color){
    const large=name==='camera'||name==='video';
    const size=large?20:16;
    const side=size*St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const key=name+color+side;
    if(!glyphCache.has(key)){
        // Supply a high-density texture even when the stage uses a 1x theme
        // on a fractional monitor. Only the logical size affects layout.
        const fill=['stop','mosaic','swatch'].includes(name)?color:'none';
        const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
            <path d="${glyphs[name]}" fill="${fill}" stroke="${color}" stroke-width="${large?1.5:1.25}"
                stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        const stream=Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(new TextEncoder().encode(svg)));
        const p=GdkPixbuf.Pixbuf.new_from_stream_at_scale(stream,2*side,2*side,true,null);
        const image=St.ImageContent.new_with_preferred_size(side,side);
        image.set_bytes(global.stage.context.get_backend().get_cogl_context(),p.read_pixel_bytes(),
            Cogl.PixelFormat.RGBA_8888,p.width,p.height,p.rowstride);
        glyphCache.set(key,image);
    }
    return {content:glyphCache.get(key),width:side,height:side};
}
function icon(name,color='#202124'){
    return new St.Widget({...iconTexture(name,color),
        x_align:K.ActorAlign.CENTER,y_align:K.ActorAlign.CENTER});
}
function textStyle(pen){
    const color=pen==='red'?'#d1202e':'#0066c7';
    return 'color: '+color+'; caret-color: '+color+';';
}
function textLayout(cr,text,f){
    const layout=cr?PangoCairo.create_layout(cr):Pango.Layout.new(PangoCairo.FontMap.get_default().create_context());
    const font=Pango.FontDescription.from_string('Sans Bold');
    font.set_absolute_size(20*f*Pango.SCALE);
    layout.set_font_description(font);
    layout.set_single_paragraph_mode(true);
    layout.set_text(text,-1);
    return layout;
}
function labelSize(text,f){
    const [w,h]=textLayout(null,text||'A',f).get_pixel_size();
    // Reserve the caret in both modes so confirming a right-aligned draft doesn't move it.
    return [w+6*f,h];
}
function place(a,x,y,w,h){
    a.set_position(x,y);
    a.set_size(w,h);
    a.visible=w>0&&h>0;
}
function polyline(cr,points,x,y){
    cr.newPath();
    points.forEach(([u,v],i)=>i?cr.lineTo(u-x,v-y):cr.moveTo(u-x,v-y));
}
function later(ms,cb){return GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{cb();return GLib.SOURCE_REMOVE;});}
function clearTimer(w,k){if(w[k])GLib.source_remove(w[k]);w[k]=0;}

// Preserve the alpha channel. No intermediate screenshot goes to disk or
// to the clipboard, even if the worker rejects an empty freehand selection.
async function processCrop(s,{texture,geometry,scale,cursor,target},preview=null){
    const [x,y,width,height]=geometry;
    const [left,top,w,h]=s.box;
    const stream=Gio.MemoryOutputStream.new_resizable();
    const cancelled=()=>s.dead||(preview&&s.grid!==preview);
    await Shell.Screenshot.composite_to_stream(texture,x,y,width,height,scale,
        cursor.texture,cursor.x,cursor.y,cursor.scale,stream);
    stream.close(null);
    if(cancelled())return null;
    const png=stream.steal_as_bytes();
    const coords=pts=>pts.map(([u,v])=>[u-left,v-top]);
    const outWidth=Math.min(width,Math.round(w*target));
    const outHeight=Math.min(height,Math.round(h*target));
    const block=Math.max(4,Math.round(12*s.f*target));
    const info={width,height,outWidth,outHeight,scale:target,unit:s.f,block,gridOnly:!!preview};
    if(!preview){
        info.outline=s.mode==='free'?coords(s.path):null;
        info.strokes=[];info.masks=[];
        for(const st of s.strokes){
            if(st.tool==='mosaic')info.masks.push(boundsOf(coords(st.points)));
            else info.strokes.push({pen:st.pen,points:coords(st.path),text:st.text});
        }
    }
    const cols=preview?Math.ceil(outWidth/block):outWidth;
    const rows=preview?Math.ceil(outHeight/block):outHeight;
    const json=new TextEncoder().encode(JSON.stringify(info));
    const input=new Uint8Array(4+json.length+png.get_size());
    new DataView(input.buffer).setUint32(0,json.length,true);
    input.set(json,4);
    input.set(png.get_data(),4+json.length);
    const flags=Gio.SubprocessFlags.STDIN_PIPE|Gio.SubprocessFlags.STDOUT_PIPE;
    const p=Gio.Subprocess.new([s.owner.owner.path+'/winbar','--snip'],flags);
    const job=preview??s;
    job.worker=p;
    const bytes=await new Promise((resolve,reject)=>{
        p.communicate_async(new GLib.Bytes(input),null,(proc,res)=>{
            try{
                const [,data]=proc.communicate_finish(res);
                if(!proc.get_successful()||data?.get_size()!==cols*rows*4)throw new Error('Invalid crop');
                resolve(data);
            }catch(e){reject(e);}
        });
    }).finally(()=>{job.worker=null;});
    if(cancelled())return null;
    const content=St.ImageContent.new_with_preferred_size(cols,rows);
    content.set_bytes(global.stage.context.get_backend().get_cogl_context(),bytes,
        Cogl.PixelFormat.RGBA_8888,cols,rows,cols*4);
    if(preview)return {content,width:cols*block/target,height:rows*block/target};
    return content;
}

class Selection {
    constructor(owner,plan){
        this.owner=owner;
        this.ui=owner.ui;
        this.p=plan;
        this.f=plan.scale;
        this.mode=owner.last;
        this.record=this.ui._castButton.checked;
        if(this.record)this.mode='rect';
        this.strokes=[];this.history=[];this.redo=[];this.pen='red';this.path=[];
        this.edit=false;this.tool='move';
        this.tools=[];this.masks=[];this.grid=null;
        this.xmax=global.stage.width;this.ymax=global.stage.height;
    }
    open(){
        const u=this.ui;
        // In screenshot-only mode (portal) nothing here is installed.
        this.saved=[u._primaryMonitorBin,u._areaSelector,...u._monitorBins].map(a=>[a,a.visible]);
        this.saved.forEach(([a])=>a.hide());
        this.windows=[];
        for(const selector of u._windowSelectors){
            const all=selector.windows();
            // Shell snapshots these in stacking order, including the
            // same-window-position case. Never choose a minimized surface.
            const actors=global.get_window_actors().filter(({metaWindow:w})=>
                w&&!w.is_override_redirect()&&w.located_on_workspace(global.workspace_manager.get_active_workspace())&&
                w.get_monitor()===selector._monitorIndex);
            for(let i=0;i<all.length;i++){
                const w=actors[i]?.metaWindow,b=all[i].boundingBox;
                if(!w||w.minimized||!w.showing_on_its_workspace()||w.get_window_type()===Meta.WindowType.DESKTOP)continue;
                this.windows.push({surface:all[i],frame:[b.x,b.y,b.width,b.height],focused:all[i].checked});
            }
        }
        this.windows.reverse();
        if(!this.windows.length&&this.mode==='window')this.mode='rect';
        const root=this.layer=new St.Widget({x_expand:true,y_expand:true,reactive:true,can_focus:true});
        u.add_child(root);
        this.pad=new St.Widget({reactive:true,width:this.xmax,height:this.ymax,
            cursor_type:K.CursorType.CROSSHAIR,accessible_name:'截图选区'});
        root.add_child(this.pad);
        this.shades=Array.from({length:4},()=>{
            const a=new St.Widget({style_class:'wb-snip-dim'});
            root.add_child(a);return a;
        });
        this.maskLayer=new St.Widget({visible:false,clip_to_allocation:true});
        root.add_child(this.maskLayer);
        this.paint=new St.DrawingArea({visible:false});
        this.paint.connect('repaint',a=>this.draw(a));
        root.add_child(this.paint);
        this.border=new St.Widget({style_class:'wb-snip-frame',visible:false});
        root.add_child(this.border);
        this.handles=Array.from({length:8},()=>{
            const a=new St.Widget({style_class:'wb-snip-grip',visible:false});root.add_child(a);return a;
        });
        this.bar=new St.Widget({reactive:true,style_class:'wb-snip-bar'});
        root.add_child(this.bar);
        this.menu=new St.Widget({reactive:true,style_class:'wb-snip-menu',visible:false});
        root.add_child(this.menu);
        this.tip=new St.Label({style_class:'wb-snip-tip',visible:false});
        root.add_child(this.tip);
        this.pad.connect('event',(_a,e)=>this.pointer(e));
        this.keys=u.connect('captured-event',(_a,e)=>{
            if(e.type()===K.EventType.KEY_PRESS)return this.onKey(e);
            // A press on a neighbouring label may have destroyed the entry that got it.
            if(this.drag?.tool==='label')return this.pointer(e);
            return K.EVENT_PROPAGATE;
        });
        this.sync();this.renderBar(true);
        if(this.mode==='window')this.pick(...global.get_pointer());
        root.grab_key_focus();
    }
    sync(){
        const [x,y,w,h]=this.box??[0,0,0,0],X=x+w,Y=y+h;
        const [top,l,r,b]=this.shades;
        place(top,0,0,this.xmax,y);
        place(l,0,y,x,h);place(r,X,y,this.xmax-X,h);
        place(b,0,Y,this.xmax,this.ymax-Y);
        place(this.border,x,y,w,h);
        const lasso=this.mode==='free';
        this.border.visible=!!this.box&&!lasso&&w>0&&h>0;
        this.syncMasks();
        if(this.box&&(lasso||this.strokes.some(st=>st.tool!=='mosaic'))){
            place(this.paint,x,y,w,h);
            if(w>0&&h>0)this.paint.queue_repaint();
        }else this.paint.hide();
        const g=8*this.f;
        for(const [i,[a,c]] of [[0,0],[.5,0],[1,0],[1,.5],[1,1],[.5,1],[0,1],[0,.5]].entries()){
            const grip=this.handles[i];
            if(this.box&&(this.edit||this.record||this.keyboard)&&this.mode==='rect'&&(!this.drag||this.drag.tool!=='new'))
                place(grip,Math.round(x+w*a-g/2),Math.round(y+h*c-g/2),g,g);
            else grip.hide();
        }
    }
    dropGrid(){
        const grid=this.grid;
        this.grid=null;
        grid?.worker?.force_exit();
    }
    async prepareGrid(grid){
        try{
            const image=await processCrop(this,this.snapshot(),grid);
            if(!image||this.grid!==grid||this.dead)return;
            grid.image=image;
            this.syncMasks();
        }catch(e){
            if(this.grid!==grid||this.dead)return;
            console.warn('Winbar mosaic preview',e.message);
            this.hint('马赛克预览暂不可用');
        }
    }
    syncMasks(){
        // One nearest-neighbour texture per crop, shared by all the mask
        // rectangles. A drag only changes the clip, never the source.
        const regions=this.strokes.filter(st=>st.tool==='mosaic');
        const layer=this.maskLayer,key=this.box?.join(',');
        if(this.grid&&this.grid.key!==key)this.dropGrid();
        if(this.edit&&key&&!this.grid&&(regions.length||this.tool==='mosaic')&&
           !this.busy&&(!this.drag||this.drag.tool==='ink')){
            this.grid={key};
            this.prepareGrid(this.grid);
        }
        while(this.masks.length>regions.length)this.masks.pop().frame.destroy();
        if(!regions.length||!this.box){layer.hide();return;}
        const [l,t,w,h]=this.box;
        place(layer,l,t,w,h);
        const image=this.grid?.image;
        for(const [i,st] of regions.entries()){
            if(!this.masks[i]){
                const frame=new St.Widget({clip_to_allocation:true});
                const pixels=new St.Widget();
                pixels.set_content_scaling_filters(K.ScalingFilter.NEAREST,K.ScalingFilter.NEAREST);
                frame.add_child(pixels);
                layer.add_child(frame);
                this.masks.push({frame,pixels});
            }
            const {frame,pixels}=this.masks[i];
            const [x,y,u,v]=boundsOf(st.points);
            place(frame,x-l,y-t,u-x,v-y);
            if(image){
                if(pixels.content!==image.content)pixels.content=image.content;
                place(pixels,l-x,t-y,image.width,image.height);
                if(frame.style_class)frame.style_class='';
            }else{
                pixels.hide();
                frame.style_class='wb-snip-pending-mask';
            }
        }
    }
    draw(a){
        const cr=a.get_context();
        try{
            if(!this.box)return;
            const [x,y,w,h]=this.box;
            if(this.mode==='free'&&this.path.length){
                polyline(cr,this.path,x,y);cr.closePath();cr.rectangle(0,0,w,h);
                cr.setFillRule(Cairo.FillRule.EVEN_ODD);
                cr.setSourceRGBA(0,0,0,.326);cr.fill();
                polyline(cr,this.path,x,y);cr.closePath();cr.setSourceRGBA(1,1,1,.98);cr.setLineWidth(2*this.f);cr.stroke();
            }
            cr.setLineJoin(Cairo.LineJoin.ROUND);cr.setLineCap(Cairo.LineCap.ROUND);
            for(const st of this.strokes){
                if(st.tool==='mosaic')continue;
                if(st.tool==='text'){
                    if(st===this.typing?.original)continue;
                    const [[u,v]]=st.path;
                    cr.moveTo(u-x,v-y);
                    cr.setSourceRGBA(...colors[st.pen]);
                    PangoCairo.show_layout(cr,textLayout(cr,st.text,this.f));
                    continue;
                }
                polyline(cr,st.path,x,y);
                if(st.path.length===1)cr.relLineTo(.01,0);
                cr.setLineWidth((st.pen==='marker'?14:3)*this.f);
                cr.setSourceRGBA(...colors[st.pen]);cr.stroke();
            }
        }finally{cr.$dispose();}
    }
    clearTip(){
        clearTimer(this,'tipDelay');clearTimer(this,'tipOff');
        this.tip.hide();
    }
    hint(msg,a=null){
        this.clearTip();
        const b=this.tip;
        b.text=msg;b.show();b.opacity=0;
        const [,w]=b.get_preferred_width(-1);
        const [x]=a?a.get_transformed_position():[this.bar.x,this.bar.y];
        const [mx,my,mw,mh]=(this.editorPlan??this.p).bounds;
        const [,h]=b.get_preferred_height(w);
        const below=this.bar.y+this.bar.height+5*this.f;
        const ty=below+h>my+mh-2?this.bar.y-h-5*this.f:below;
        b.set_position(bound(Math.round(x+((a??this.bar).width-w)/2),mx+2,mx+mw-w-2),ty);
        move(b,{opacity:255,duration:83},settle);
        if(!a)this.tipOff=later(1730,()=>{this.tipOff=0;b.hide();});
    }
    button(root,x,y,w,h,name,label,click,cls='',color='#202124'){
        const f=this.f;
        const a=new St.Button({x:x*f,y:y*f,width:w*f,height:h*f,can_focus:true,
            accessible_name:label,style_class:'wb-snip-action '+cls});
        root.add_child(a);
        if(name){
            const pic=icon(name,color);
            if(name==='close'){
                a.add_style_class_name('snip-close');
                a.connect('notify::hover',()=>{pic.content=iconTexture(name,a.hover?'#ffffff':color).content;});
            }
            a.set_child(pic);press(a,pic,a);
        }
        a.connect('clicked',()=>{if(!this.busy){this.clearTip();click();}});
        if(root===this.bar){
            this.tools.push(a);
            a.connect('notify::hover',()=>{
                if(!a.hover){if(this.tipOwner===a)this.clearTip();return;}
                this.clearTip();
                this.tipOwner=a;
                this.tipDelay=later(560,()=>{this.tipDelay=0;if(!this.menu.visible&&!this.drag)this.hint(label,a);});
            });
        }
        return a;
    }
    renderBar(first=false){
        this.clearTip();
        this.menu.hide();
        const b=this.bar,f=this.f;
        b.destroy_all_children();this.tools=[];this.focus=-1;
        const editing=this.edit,ready=this.record&&this.box;
        if(!editing){
            b.remove_style_class_name('snip-editor');
            this.editorButtons=null;
        }
        const placement=editing?editorLocation(this.owner.plans,this.p,this.box):null;
        this.editorPlan=placement?.plan;
        const [x,y,w,h]=placement?.rect??this.p.bar;
        let by=y;
        if(ready&&this.box){
            const [l,t,bw,bh]=this.box,[,top,,height]=this.p.bounds;
            if(t<y+h+6*f&&l<x+w&&l+bw>x&&t+bh+h+16*f<top+height)by=t+bh+8*f;
        }
        place(b,x,by,w,h);
        const sep=x0=>b.add_child(new St.Widget({style_class:'wb-snip-divider',x:x0*f,y:14*f,width:f,height:24*f}));
        const action=(x0,w0,name,label,fn,active=false,color,cls='')=>this.button(b,x0,8,w0,36,name,label,fn,cls+(active?' snip-selected':''),color);
        const mark=x0=>{
            const line=new St.Widget({style_class:'wb-snip-blue',x:x0*f,y:41*f,width:16*f,height:3*f});
            b.add_child(line);
            line.set_pivot_point(.5,.5);
            if(this.tabX!==undefined&&x0!==this.tabX){
                line.translation_x=(this.tabX-x0)*f;
                line.scale_x=1.55;
                move(line,{translation_x:0,scale_x:1,duration:250},slide);
            }else if(first){
                line.scale_x=.15;move(line,{scale_x:1,duration:250},settle);
            }
            this.tabX=x0;
        };
        const caption=(button,glyph,title,drop=false,color='#242424')=>{
            const row=new St.BoxLayout({style:'spacing: 7px;'});
            row.add_child(icon(glyph,color));
            row.add_child(new St.Label({text:title,y_align:K.ActorAlign.CENTER}));
            if(drop)row.add_child(icon('down','#454545'));
            button.set_child(row);
        };
        if(editing){
            this.renderEditor(this.editorPlan.editor);
        }else if(ready){
            const go=action(8,112,null,'开始录制  Enter',()=>this.startRecord(),false,null,'snip-start');
            caption(go,'video','开始录制',false,'#ffffff');
            action(128,38,'pointer','显示指针  P',()=>this.togglePointer(),this.ui._showPointerButton.checked);
            action(170,38,'crop','重新选择',()=>this.clearBox());
            sep(218);
            action(226,34,'close','取消  Esc',()=>this.close());
        }else{
            b.add_child(new St.Widget({style_class:'wb-snip-tab-bg',x:8*f,y:6*f,width:88*f,height:40*f}));
            const tabColor=on=>on?'#005fb8':'#323232';
            action(10,42,'camera','截图  Ctrl + Shift + S',()=>this.cast(false),!this.record,tabColor(!this.record));
            const video=action(52,42,'video','录屏  Ctrl + Shift + R',()=>this.cast(true),this.record,tabColor(this.record));
            video.reactive=this.ui._castButton.reactive&&!this.ui._lockdownSettings.get_boolean('disable-save-to-disk');
            if(!video.reactive)video.opacity=85;
            mark(this.record?65:23);
            if(this.record){
                const cursor=action(104,108,null,'显示指针  P',()=>this.togglePointer(),this.ui._showPointerButton.checked);
                caption(cursor,'pointer','显示指针');
            }else{
                const title=titles[kinds.indexOf(this.mode)];
                const mode=action(104,108,null,'截图模式 · '+title+'  Alt + M',()=>this.toggleMenu(),false,null,'snip-mode');
                caption(mode,this.mode,title,true);
                mode.button_mask=Buttons.primary|Buttons.secondary;
                mode.connect('button-press-event',(_a,e)=>{
                    if(e.get_button()===3){this.toggleMenu();return K.EVENT_STOP;}
                    return K.EVENT_PROPAGATE;
                });
            }
            sep(218);
            action(226,34,'close','关闭  Esc',()=>this.close());
        }
        if(first){
            b.translation_y=-16*f;b.opacity=0;
            move(b,{translation_y:0,opacity:255,duration:250},slide);
        }
        const entry=this.typing?.entry;
        const focus=global.stage.get_key_focus();
        if(!entry)this.layer.grab_key_focus();
        else if(!focus||!entry.contains(focus))entry.grab_key_focus();
    }
    renderEditor(layout){
        const f=this.f;
        this.editorButtons=new Map();
        this.bar.add_style_class_name('snip-editor');
        for(const [x,y] of layout.dividers)
            this.bar.add_child(new St.Widget({style_class:'wb-snip-divider',x:x*f,y:y*f,width:f,height:24*f}));
        const fixed=this.mode!=='rect';
        for(const [id,x,y,w] of layout.items){
            const swatch=id==='red'||id==='blue';
            const active=swatch?id===this.pen:id===this.tool;
            const disabled=(id==='undo'&&!this.history.length)||(id==='redo'&&!this.redo.length)||(id==='move'&&fixed);
            const tone=swatch?(id==='red'?'#d0202e':'#0066c7'):id==='marker'?'#ad7900':active?'#0067c0':'#242424';
            const name=swatch?'swatch':id==='confirm'?null:id==='cancel'?'close':id;
            const cls=id==='confirm'?'snip-start':active?(swatch?'snip-swatch-on':'snip-tool-on'):'';
            const btn=this.button(this.bar,x,y,w,32,name,descriptions[id],()=>this.action(id),cls,tone);
            if(id==='confirm')btn.set_child(new St.Label({text:'确定',y_align:K.ActorAlign.CENTER}));
            if(disabled){btn.can_focus=false;btn.reactive=false;btn.opacity=78;}
            if(active&&!swatch)
                this.bar.add_child(new St.Widget({style_class:'wb-snip-blue',x:(x+9)*f,y:(y+29)*f,width:14*f,height:3*f}));
            this.editorButtons.set(id,btn);
        }
    }
    action(id){
        if(this.typing&&(id==='red'||id==='blue')){
            this.typing.pen=this.pen=id;
            this.typing.entry.style=textStyle(id);
            this.renderBar();
            return;
        }
        if(this.typing&&id!=='cancel')this.finishText(true);
        if(id==='confirm'){this.save();return;}
        if(id==='cancel'){this.close();return;}
        if(id==='undo'||id==='redo'){this.undo(id==='redo');return;}
        if(id==='move'&&this.mode!=='rect')return;
        if(id==='red'||id==='blue'){
            this.pen=id;
            if(['move','marker','mosaic'].includes(this.tool))this.tool='pen';
        }else this.tool=id;
        this.updateCursor(...global.get_pointer());
        this.syncMasks();
        this.renderBar();
    }
    toggleMenu(){
        this.clearTip();
        if(this.record||this.edit||this.drag)return;
        if(this.menu.visible){this.menu.hide();this.layer.grab_key_focus();return;}
        const b=this.menu,f=this.f;
        b.destroy_all_children();
        place(b,...this.p.menu);
        this.rows=kinds.map((k,i)=>{
            const active=k===this.mode;
            const btn=this.button(b,3,3+40*i,118,36,null,titles[i],()=>this.choose(k),active?'snip-current':'');
            const cell=new St.Widget({width:118*f,height:36*f});
            const pic=icon(k);place(pic,12*f,10*f,16*f,16*f);cell.add_child(pic);
            const text=new St.Label({text:titles[i],style_class:'wb-snip-name',x_align:K.ActorAlign.START,y_align:K.ActorAlign.CENTER});
            cell.add_child(new St.Bin({x:40*f,height:36*f,x_align:K.ActorAlign.START,child:text}));
            if(active)cell.add_child(new St.Widget({x:0,y:10*f,width:3*f,height:16*f,style_class:'wb-snip-blue'}));
            btn.set_child(cell);
            if(k==='window'&&!this.windows.length){btn.reactive=false;btn.opacity=93;}
            return btn;
        });
        this.focus=kinds.indexOf(this.mode);
        b.translation_y=-7*f;b.opacity=0;move(b,{translation_y:0,opacity:255,duration:250},slide);
    }
    clearBox(){
        this.finishText(false);
        this.box=null;this.drag=null;this.edit=false;this.keyboard=false;this.current=null;
        this.tool='move';this.pad.cursor_type=K.CursorType.CROSSHAIR;
        this.path=[];this.strokes=[];this.history=[];this.redo=[];this.sync();this.renderBar();
    }
    cast(flag){
        if(flag&&(!this.ui._castButton.reactive||this.ui._lockdownSettings.get_boolean('disable-save-to-disk')))return;
        this.record=flag;this.mode=flag?'rect':this.owner.last;
        if(flag)this.ui._castButton.checked=true;
        else this.ui._shotButton.checked=true;
        this.clearBox();
        if(this.mode==='window')this.pick(...global.get_pointer());
    }
    choose(k){
        if(this.edit||this.record||this.drag||!kinds.includes(k)||k==='window'&&!this.windows.length)return;
        this.mode=k;
        this.owner.last=k==='full'?'rect':k;
        this.clearBox();
        if(k==='full'){this.box=[0,0,this.xmax,this.ymax];this.review();}
        if(k==='window')this.pick(...global.get_pointer());
    }
    togglePointer(){
        const b=this.ui._showPointerButton;
        b.checked=!b.checked;
        this.dropGrid();this.syncMasks();
        this.renderBar();this.hint(b.checked?'已包含指针':'已隐藏指针');
    }
    review(){
        if(!this.box||this.record||this.busy)return;
        const first=!this.edit;
        if(first)this.tool=this.mode==='rect'?'move':'pen';
        this.edit=true;
        this.updateCursor(...global.get_pointer());
        this.sync();
        this.renderBar();
        if(first){
            const b=this.bar;
            b.translation_y=(b.y>=this.box[1]+this.box[3]?-1:1)*8*this.f;
            b.opacity=0;
            move(b,{translation_y:0,opacity:255,duration:250},slide);
        }
    }
    updateCursor(x,y){
        const edge=this.edge(x,y);
        const canMove=this.box&&inside(this.box,x,y)&&(this.record||(this.edit?this.tool==='move':this.keyboard));
        const text=this.edit&&this.tool==='text'&&inside(this.box,x,y);
        this.pad.cursor_type=edge?K.CursorType[edge+'_RESIZE']:canMove||text&&this.labelAt(x,y)>=0?
            K.CursorType.MOVE:text?K.CursorType.TEXT:K.CursorType.CROSSHAIR;
    }
    // Keep a single edit history for drawing, inserting, moving and replacing.
    change(index,before,after){
        this.strokes.splice(index,before?1:0,...(after?[after]:[]));
        this.history.push({index,before,after});
        if(this.history.length>320)this.history.shift();
        this.redo=[];
    }
    undo(forward){
        const [a,b]=forward?[this.redo,this.history]:[this.history,this.redo];
        if(!a.length)return;
        const op=a.pop(),from=forward?op.before:op.after,to=forward?op.after:op.before;
        this.strokes.splice(op.index,from?1:0,...(to?[to]:[]));
        b.push(op);this.sync();this.renderBar();
    }
    labelAt(x,y){
        return this.strokes.findLastIndex(st=>st.tool==='text'&&inside([...st.path[0],...st.size],x,y));
    }
    labelPosition(x,y,[w,h]){
        const [l,t,width,height]=this.box;
        return [bound(x,l,l+width-w),bound(y,t,t+height-h)];
    }
    startText(x,y,index=this.strokes.length){
        const original=this.strokes[index];
        const pen=original?.pen??this.pen;
        const entry=new St.Entry({style_class:'wb-snip-text',can_focus:true,accessible_name:'截图文字',
            text:original?.text??'',style:textStyle(pen)});
        this.layer.insert_child_below(entry,this.bar);
        const input=Main.extensionManager.lookup('kimpanel@gwinome.local')?.stateObj?.kimpanel?.inputpanel;
        this.typing={entry,index,original,x,y,pen,input};
        this.pen=pen;
        let inkWidth;
        const resize=(preedit='')=>{
            // St.Entry excludes IME preedit from get_text() until a candidate is committed.
            const size=labelSize(entry.get_text()+preedit,this.f);
            inkWidth=size[0];
            const [left,top]=this.labelPosition(x,y,size);
            const room=this.box[0]+this.box[2]-left;
            place(entry,left,top,Math.min(room,Math.max(320*this.f,inkWidth)),size[1]);
        };
        entry.connect('captured-event',(_a,e)=>{
            const type=e.type();
            if(type===K.EventType.IM_PREEDIT)resize(e.get_im_text()??'');
            // Keep blank clicks and neighbouring labels accessible under the extra width.
            if((type===K.EventType.BUTTON_PRESS||type===K.EventType.TOUCH_BEGIN)&&
                e.get_coords()[0]>=entry.x+inkWidth)return this.pointer(e);
            return K.EVENT_PROPAGATE;
        });
        entry.clutter_text.set_max_length(256);
        entry.clutter_text.connect('text-changed',()=>resize());
        entry.clutter_text.connect('activate',()=>this.finishText(true));
        resize();
        // ScreenshotUI consumes Escape before captured-event. Give the edit
        // its own level in the existing grab, keeping the toolbar clickable.
        this.ui._grabHelper.grab({actor:this.layer,focus:entry,onUngrab:()=>{
            if(this.typing?.entry===entry)this.finishText(false);
        }});
        input?.attachSearch?.(this.layer,entry);
        this.sync();this.renderBar();
        entry.clutter_text.set_cursor_position(-1);
    }
    finishText(accept){
        const draft=this.typing;
        if(!draft)return;
        this.typing=null;
        this.ui._grabHelper.ungrab({actor:this.layer});
        const {entry,index,original,x,y,pen,input}=draft;
        const value=entry.get_text().replace(/[\r\n]+/g,' ');
        input?.detachSearch?.(this.layer);
        entry.destroy();
        if(this.dead)return;
        if(accept&&value.trim()&&(value!==original?.text||pen!==original?.pen)){
            const size=labelSize(value,this.f);
            const path=[this.labelPosition(x,y,size)];
            this.change(index,original,{tool:'text',pen,path,size,text:value});
        }else if(accept&&original&&!value.trim())this.change(index,original,null);
        this.sync();this.renderBar();
    }
    pick(x,y){
        const win=this.windows.find(w=>inside(w.frame,x,y));
        if(this.current===win)return;
        this.current=win;
        if(win){
            const [l,t,w,h]=win.frame;
            this.box=area(Math.max(0,l),Math.max(0,t),Math.min(l+w,this.xmax),Math.min(t+h,this.ymax));
        }else this.box=null;
        this.sync();
    }
    edge(x,y){
        if(this.mode!=='rect'||!this.box||!(this.record||this.edit||this.keyboard))return '';
        if(this.edit&&this.tool!=='move'&&inside(this.box,x,y))return '';
        const [l,t,w,h]=this.box,g=Math.min(7*this.f,Math.max(0,Math.floor((Math.min(w,h)-2)/3)));
        if(!inside([l-g,t-g,w+2*g,h+2*g],x,y))return '';
        return (Math.abs(y-t)<=g?'N':Math.abs(y-t-h)<=g?'S':'')+(Math.abs(x-l)<=g?'W':Math.abs(x-l-w)<=g?'E':'');
    }
    point(x,y,mods){
        const d=this.drag;
        if(!d)return;
        if(d.tool==='label'){
            const {original,index}=d;
            const [[u,v]]=original.path;
            if(!d.moved&&Math.hypot(x-d.x,y-d.y)<3*this.f)return;
            d.moved=true;
            const path=[this.labelPosition(u+x-d.x,v+y-d.y,original.size)];
            this.strokes[index]={...original,path};
        }else if(d.tool==='ink'){
            const st=this.strokes.at(-1),p=st.points;
            const shape=shapes.has(st.tool);
            const next=shapeEnd(p[0],[x,y],st.tool,this.box,mods&K.ModifierType.SHIFT_MASK);
            if(shape)p[1]=next;
            else if(p.length<4096&&Math.hypot(p.at(-1)[0]-next[0],p.at(-1)[1]-next[1])>=1)p.push(next);
            st.path=pathOf(st,this.f);
            if(st.tool==='mosaic'){this.syncMasks();return;}
        }else if(d.tool==='free'){
            if(this.path.length>=16000)return;
            if(Math.hypot(this.path.at(-1)[0]-x,this.path.at(-1)[1]-y)<1)return;
            this.path.push([x,y]);
            d.l=Math.min(d.l,x);d.t=Math.min(d.t,y);d.r=Math.max(d.r,x);d.b=Math.max(d.b,y);
            this.box=[d.l,d.t,d.r-d.l,d.b-d.t];
        }else if(d.tool==='move'){
            const [l,t,w,h]=d.box;
            this.box=[bound(l+x-d.x,0,this.xmax-w),bound(t+y-d.y,0,this.ymax-h),w,h];
        }else if(d.tool==='edge'){
            const [l,t,w,h]=d.box,q=d.edge;
            const m=this.record?32:8;
            const X=l+w,Y=t+h;
            this.box=area(q.includes('W')?Math.min(X-m,x):l,q.includes('N')?Math.min(Y-m,y):t,
                q.includes('E')?Math.max(l+m,x):X,q.includes('S')?Math.max(t+m,y):Y);
        }else{
            if(mods&K.ModifierType.SHIFT_MASK){
                const n=Math.min(Math.abs(x-d.x),Math.abs(y-d.y));
                x=d.x+Math.sign(x-d.x)*n;y=d.y+Math.sign(y-d.y)*n;
            }
            this.box=area(d.x,d.y,x,y);
        }
        this.sync();
        if(this.edit&&(d.tool==='move'||d.tool==='edge'))this.positionEditor();
    }
    positionEditor(){
        const pos=editorLocation(this.owner.plans,this.p,this.box);
        if(this.editorPlan?.editor.width!==pos.plan.editor.width){this.renderBar();return;}
        this.editorPlan=pos.plan;
        place(this.bar,...pos.rect);
    }
    pointer(e){
        const t=e.type(),T=K.EventType;
        const down=t===T.BUTTON_PRESS||t===T.TOUCH_BEGIN;
        const up=t===T.BUTTON_RELEASE||t===T.TOUCH_END;
        if(t===T.TOUCH_CANCEL){this.clearBox();return K.EVENT_STOP;}
        if(!down&&!up&&t!==T.MOTION&&t!==T.TOUCH_UPDATE)return K.EVENT_PROPAGATE;
        if(this.busy)return K.EVENT_STOP;
        if(this.drag&&e.get_event_sequence()!==this.drag.sequence)return K.EVENT_STOP;
        const [mx,my]=e.get_coords(),x=bound(Math.round(mx),0,this.xmax),y=bound(Math.round(my),0,this.ymax);
        if(this.typing&&down){
            const accept=t!==T.BUTTON_PRESS||e.get_button()===1;
            this.finishText(accept);
            if(!accept||this.labelAt(x,y)<0)return K.EVENT_STOP;
        }
        if(this.menu.visible){
            if(down){this.menu.hide();this.focus=-1;this.layer.grab_key_focus();}
            return K.EVENT_STOP;
        }
        if(t===T.BUTTON_PRESS&&e.get_button()!==1){
            if(e.get_button()===3){
                if(this.drag||this.edit||this.box&&this.record){
                    if(this.mode==='full')this.mode='rect';
                    this.clearBox();
                }
                else if(!this.record)this.toggleMenu();
            }
            return K.EVENT_STOP;
        }
        if(this.mode==='window'&&!this.edit){
            this.pick(x,y);
            if(down&&this.current)this.review();
            return K.EVENT_STOP;
        }
        if(down&&!this.drag){
            this.clearTip();
            const d={x,y,l:x,t:y,r:x,b:y,tool:'new',sequence:e.get_event_sequence()};
            const edge=this.edge(x,y);
            if(edge){d.tool='edge';d.edge=edge;d.box=this.box;}
            else if(this.edit&&this.tool==='move'&&inside(this.box,x,y)){
                d.tool='move';d.box=this.box;
            }else if(this.edit&&inside(this.box,x,y)){
                if(this.tool==='text'){
                    const index=this.labelAt(x,y);
                    if(index>=0){
                        this.drag={...d,tool:'label',index,original:this.strokes[index]};
                        return K.EVENT_STOP;
                    }
                }
                if(this.strokes.length>=160||this.strokes.reduce((n,v)=>n+v.path.length,0)+this.path.length>61000){
                    this.hint('笔画已满，请完成或撤销');return K.EVENT_STOP;
                }
                if(this.tool==='text'){
                    this.startText(x,y);
                    return K.EVENT_STOP;
                }
                d.tool='ink';
                const points=shapes.has(this.tool)?[[x,y],[x,y]]:[[x,y]];
                const st={tool:this.tool,pen:this.tool==='marker'?'marker':this.pen,points};
                st.path=pathOf(st,this.f);
                this.strokes.push(st);
            }else if(this.box&&(this.record||this.keyboard)&&inside(this.box,x,y)){
                d.tool='move';d.box=this.box;
            }else if(this.edit){
                this.hint('按 Enter 完成或按 Esc 取消');return K.EVENT_STOP;
            }else{
                if(this.mode==='free'){d.tool='free';this.path=[[x,y]];}
                this.box=null;this.keyboard=false;
            }
            this.drag=d;
            if(!this.edit)this.bar.hide();
            else this.focus=-1;
            this.sync();
        }else if(this.drag){
            this.point(x,y,e.get_state());
            if(up){
                const tool=this.drag.tool;
                if(tool==='label'){
                    const {index,original,moved}=this.drag;
                    this.drag=null;
                    if(!moved){
                        this.startText(...original.path[0],index);
                        return K.EVENT_STOP;
                    }
                    this.change(index,original,this.strokes[index]);
                }else if(tool==='ink'){
                    const st=this.strokes.pop();
                    const [l,t,r,b]=shapes.has(st.tool)?boundsOf(st.points):[0,0,0,0];
                    const empty=st.tool==='line'||st.tool==='arrow'?
                        Math.hypot(r-l,b-t)<2:shapes.has(st.tool)&&(r===l||b===t);
                    if(!empty)this.change(this.strokes.length,null,st);
                }
                this.drag=null;
                if(!this.box||Math.min(this.box[2],this.box[3])<(this.record?32:2)||
                   (tool==='free'&&this.path.length<3)){
                    this.clearBox();
                    if(this.record)this.hint('请拖动选择录制区域');
                }else if(this.record){
                    this.renderBar();this.sync();
                }else this.review();
            }
        }else{
            this.updateCursor(x,y);
        }
        return K.EVENT_STOP;
    }
    moveFocus(delta){
        const list=this.menu.visible?this.rows:this.tools;
        for(let i=0;i<list.length;i++){
            this.focus=this.focus<0?(delta>0?0:list.length-1):(this.focus+delta+list.length)%list.length;
            if(list[this.focus].reactive){list[this.focus].grab_key_focus();return;}
        }
    }
    onKey(e){
        const key=e.get_key_symbol(),mods=e.get_state();
        const ctrl=!!(mods&K.ModifierType.CONTROL_MASK),shift=!!(mods&K.ModifierType.SHIFT_MASK);
        const alt=!!(mods&K.ModifierType.MOD1_MASK);
        const go=[K.KEY_Return,K.KEY_KP_Enter,K.KEY_space].includes(key);
        const dir=key===K.KEY_Left||key===K.KEY_Up?-1:key===K.KEY_Right||key===K.KEY_Down?1:0;
        if(this.busy)return K.EVENT_STOP;
        if(this.typing){
            // Give St.Entry and the IME all input, including spaces, digits,
            // cursor movement and clipboard shortcuts.
            if(key!==K.KEY_Escape)return K.EVENT_PROPAGATE;
            this.finishText(false);
            return K.EVENT_STOP;
        }
        if(key===K.KEY_Escape){
            if(this.menu.visible)this.toggleMenu();
            else this.close();
        }else if(this.drag)return K.EVENT_STOP;
        else if(key===K.KEY_Tab||key===K.KEY_ISO_Left_Tab)this.moveFocus(shift?-1:1);
        else if(dir&&(this.menu.visible||this.focus>=0))this.moveFocus(dir);
        else if(go&&this.menu.visible)this.choose(kinds[this.focus]);
        else if(go&&this.focus>=0)this.tools[this.focus]?.emit('clicked',1);
        else if(this.menu.visible){if(key===K.KEY_m)this.toggleMenu();}
        else if(!this.edit&&ctrl&&shift&&(key===K.KEY_R||key===K.KEY_S))this.cast(key===K.KEY_R);
        else if(ctrl&&key===K.KEY_e&&!this.edit&&!this.record){
            if(this.box)this.review();else this.choose('rect');
        }
        else if(this.edit&&ctrl&&[K.KEY_z,K.KEY_y,K.KEY_Z].includes(key))this.undo(key!==K.KEY_z);
        else if(key===K.KEY_p)this.togglePointer();
        else if(!ctrl&&key===K.KEY_m)this.toggleMenu();
        else if(this.edit&&!ctrl&&!alt&&(key===K.KEY_t||key===K.KEY_T))this.action('text');
        else if(this.edit&&!ctrl&&!alt&&key>=K.KEY_0&&key<=K.KEY_9){
            const id=shortcuts[key-K.KEY_0];
            if(id==='red'||id==='blue')this.tool='pen';
            this.action(id);
        }
        else if(this.edit&&!ctrl&&!alt&&key===K.KEY_v)this.action('move');
        else if(!ctrl&&!alt&&key===K.KEY_v&&!this.edit)this.cast(!this.record);
        else if(!ctrl&&[K.KEY_s,K.KEY_r,K.KEY_w,K.KEY_c,K.KEY_f].includes(key))
            this.choose(({[K.KEY_s]:'rect',[K.KEY_r]:'rect',[K.KEY_w]:'window',[K.KEY_c]:'full',[K.KEY_f]:'free'})[key]);
        else if(this.mode==='window'&&dir&&!this.edit){
            const n=this.windows.length;
            if(n){
                const w=this.windows[(this.windows.indexOf(this.current)+dir+n)%n];
                this.box=w.frame;this.current=w;this.sync();
            }
        }else if(dir&&this.mode==='rect'){
            if(!this.box)this.seed();
            let [x,y,w,h]=this.box;
            const amount=dir*(ctrl?1:10)*this.f;
            const horizontal=key===K.KEY_Left||key===K.KEY_Right;
            if(shift){
                w=bound(w+(horizontal?amount:0),this.record?32:8,this.xmax-x);
                h=bound(h+(horizontal?0:amount),this.record?32:8,this.ymax-y);
            }else{
                x=bound(x+(horizontal?amount:0),0,this.xmax-w);
                y=bound(y+(horizontal?0:amount),0,this.ymax-h);
            }
            this.box=[x,y,w,h];this.keyboard=true;this.sync();
            if(this.edit)this.positionEditor();
        }else if(go||ctrl&&key===K.KEY_c){
            if(!this.box&&this.mode==='rect')this.seed();
            else if(this.record&&this.box)this.startRecord();
            else if(this.box&&this.edit)this.save();
            else if(this.box)this.review();
        }
        return K.EVENT_STOP;
    }
    seed(){
        const [x,y,w,h]=this.p.bounds;
        this.box=[x+Math.floor(w/4),y+Math.floor(h/4),Math.floor(w/2),Math.floor(h/2)];
        this.keyboard=true;
        if(this.record){this.sync();this.renderBar();}else this.review();
    }
    snapshot(){
        const u=this.ui;
        const win=this.mode==='window'?this.current?.surface:null;
        if(this.mode==='window'&&!win)throw new Error('Window unavailable');
        const content=win?win.windowContent:u._stageScreenshot.get_content();
        const scale=win?win.bufferScale:u._scale;
        const cursor={
            texture:u._cursor.visible?(win?win.getCursorTexture():u._cursor.content)?.get_texture()??null:null,
            x:Math.round((win?win.cursorPoint.x:u._cursor.x)*scale),
            y:Math.round((win?win.cursorPoint.y:u._cursor.y)*scale),scale:u._cursorScale||1
        };
        let geometry=win?null:this.box.map(n=>Math.round(n*scale));
        const texture=content.get_texture();
        if(win){
            // A Wayland client often attaches transparent shadow padding.
            // Match the chosen frame, retaining the unobscured window pixels.
            const frame=win.boundingBox,buffer=win.child._bufferRect;
            if(buffer){
                const left=Math.max(0,Math.round((frame.x-buffer.x)*scale));
                const top=Math.max(0,Math.round((frame.y-buffer.y)*scale));
                const w=Math.min(texture.get_width()-left,Math.round(frame.width*scale));
                const h=Math.min(texture.get_height()-top,Math.round(frame.height*scale));
                if(w>0&&h>0)geometry=[left,top,w,h];
            }
        }
        const [l,t,w,h]=this.box;
        const monitor=Main.layoutManager.monitors.find(m=>l>=m.x&&t>=m.y&&l+w<=m.x+m.width&&t+h<=m.y+m.height);
        const target=win?scale:Math.min(scale,monitor?.geometry_scale||scale);
        geometry??=[0,0,texture.get_width(),texture.get_height()];
        return {texture,geometry,scale,cursor,target};
    }
    async save(){
        if(this.busy||this.dead||this.record||!this.box)return;
        this.finishText(true);
        this.busy=true;this.bar.hide();this.clearTip();
        const u=this.ui;
        try{
            this.dropGrid();
            const spec=this.snapshot();
            const {target,scale,cursor}=spec;
            let {texture,geometry}=spec;
            let result=null;
            if(this.strokes.length||this.mode==='free'||target<scale){
                result=await processCrop(this,spec);
                if(this.dead)return;
                texture=result.get_texture();geometry=null;cursor.texture=null;
            }
            const file=await Shot.captureScreenshot(texture,geometry,target,cursor);
            if(this.dead)return;
            if(file)u.emit('screenshot-taken',file);
            this.close();
        }catch(e){
            if(this.dead)return;
            console.warn('Winbar capture failed',e.message);
            this.busy=false;
            if(!this.edit)this.clearBox();
            else {this.sync();this.renderBar();}
            this.hint('未能完成截图，请重新选择区域');
        }
    }
    startRecord(){
        const u=this.ui;
        if(!this.record||!this.box||!u._castButton.reactive||!u._castButton.checked||
           !Main.sessionMode.allowScreencast||u._lockdownSettings.get_boolean('disable-save-to-disk'))return;
        u._selectionButton.checked=true;
        const [x,y,w,h]=this.box;
        Object.assign(u._areaSelector,{_startX:x,_startY:y,_lastX:x+w-1,_lastY:y+h-1});
        this.busy=true;
        u._startScreencast().catch(err=>{console.warn('Winbar recording',err.message);if(!this.dead)this.close();});
    }
    close(instantly=false){
        if(this.dead)return;
        this.finishText(false);
        this.ui.close(instantly);
    }
    destroy(){
        this.dead=true;
        this.finishText(false);
        this.dropGrid();
        this.worker?.force_exit();
        if(this.keys)this.ui.disconnect(this.keys);
        if(this.tip)this.clearTip();
        this.layer?.destroy();
        for(const [a,visible] of this.saved??[]){
            if(a.get_parent())a.visible=visible;
        }
        this.windows=[];this.current=null;
    }
}

export class Snips {
    constructor(owner){
        this.owner=owner;this.ui=Main.screenshotUI;this.last='rect';
        this.plans=[];
        // This launcher can only open the visible selector. No method accepts
        // coordinates or returns an image, even on the user's own session bus.
        this.actions=new Gio.SimpleActionGroup();
        const launch=Gio.SimpleAction.new('capture',null);
        launch.connect('activate',()=>{
            if(this.launchTimer||this.ui.visible||Main.sessionMode.isLocked)return;
            this.launchTimer=later(200,()=>{
                this.launchTimer=0;
                if(Main.actionMode===Shell.ActionMode.NORMAL&&!Main.sessionMode.isLocked&&!Main.sessionMode.isGreeter)
                    Shot.showScreenshotUI();
            });
        });
        this.actions.add_action(launch);
        try{this.export=Gio.DBus.session.export_action_group('/local/winbar/Snips',this.actions);}
        catch(e){console.warn('Winbar snip launcher',e.message);}
        const u=this.ui;
        this.ids=[u.connect('notify::visible',()=>{
            if(!u.visible){this.drop();return;}
            if(this.session||Main.sessionMode.isLocked||Main.sessionMode.isGreeter||
               u._currentMode===2||!u._stageScreenshot?.content||!u._areaSelector||
               !u._primaryMonitorBin||!u._windowSelectors)return;
            const m=Main.layoutManager.currentMonitor??Main.layoutManager.primaryMonitor;
            const plan=this.plans.find(p=>p.id===m?.index&&p.bounds.every((v,i)=>v===[m.x,m.y,m.width,m.height][i]));
            // A stale pre-upgrade layout worker may not know about the
            // editor. In that case leave Shell's own capture UI intact.
            if(!plan?.editor)return;
            try{
                this.session=new Selection(this,plan);this.session.open();
            }catch(e){
                console.error('Winbar snip',e,e.stack);
                this.drop();
            }
        }),u.connect('notify::screencast-in-progress',()=>{
            if(u.screencast_in_progress)this.since=GLib.get_monotonic_time();
            this.owner.bridge?.queue();
        })];
        const allowed=Shell.ActionMode.NORMAL|Shell.ActionMode.OVERVIEW|Shell.ActionMode.POPUP;
        Main.wm.addKeybinding('winbar-snip',owner.shortcuts,Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,allowed,()=>{
            if(!u.visible&&!u._openingCoroutineInProgress)Shot.showScreenshotUI();
        });
        Main.wm.addKeybinding('winbar-record',owner.shortcuts,Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,allowed,()=>{
            if(u.screencast_in_progress)u.stopScreencast();
            else if(!u.visible&&!u._openingCoroutineInProgress&&!u._lockdownSettings.get_boolean('disable-save-to-disk'))Shot.showScreenRecordingUI();
        });
    }
    recordButton(){
        const button=new St.Button({style_class:'wb-snip-status',accessible_name:'停止录屏',can_focus:true});
        const box=new St.BoxLayout({style:'spacing: 4px;'});
        const label=new St.Label({text:'00:00',style_class:'wb-snip-time',y_align:K.ActorAlign.CENTER});
        box.add_child(icon('stop','#c42b1c'));box.add_child(label);
        button.set_child(box);
        button.connect('clicked',()=>this.ui.stopScreencast());
        const start=this.since??GLib.get_monotonic_time();
        const tick=()=>{
            const n=Math.max(0,Math.floor((GLib.get_monotonic_time()-start)/1e6));
            label.text=String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
            return GLib.SOURCE_CONTINUE;
        };
        tick();
        const id=GLib.timeout_add(GLib.PRIORITY_DEFAULT,1000,tick);
        button.connect('destroy',()=>GLib.source_remove(id));
        return {actor:button};
    }
    drop(){this.session?.destroy();this.session=null;}
    destroy(){
        clearTimer(this,'launchTimer');
        if(this.export)Gio.DBus.session.unexport_action_group(this.export);
        Main.wm.removeKeybinding('winbar-snip');
        Main.wm.removeKeybinding('winbar-record');
        this.session?.close(true);
        this.drop();
        for(const id of this.ids)this.ui.disconnect(id);
    }
}
