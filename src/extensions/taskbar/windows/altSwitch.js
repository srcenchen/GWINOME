// Windowed Alt+Tab and Ctrl+Alt+Tab, sharing the existing modal grab and
// Rust worker. All previews stay on the compositor, including grouped windows.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,standard,settle,enter} from '../ui/motion.js';
import {quiet} from '../bar/taskCycle.js';

const K=Clutter;
const style=()=>St.ThemeContext.get_for_stage(global.stage).get_theme();
const file=Gio.File.new_for_uri(import.meta.url).get_parent().get_child('altSwitch.css');
const panelKeys=['switch-panels','switch-panels-backward'];
const A=Shell.ActionMode;
const panelModes=A.NORMAL|A.OVERVIEW|A.LOCK_SCREEN|A.UNLOCK_SCREEN|A.LOGIN_SCREEN;
const live=w=>!!w?.get_compositor_private()?.get_parent();
const centered=(w,h)=>Math.round((w-h)*.5);
const button=(name,cls,props)=>new St.Button({style_class:cls,accessible_name:name,
    track_hover:true,can_focus:true,reactive:true,...props});

function peek(w,box){
    if(!live(w))return;
    const b=w.get_buffer_rect(),r=w.get_frame_rect();
    // Frame coordinates exclude Wayland client shadows. Shrink both
    // rectangles by the same factor, including the asymmetric offsets.
    const k=Math.min(box.width/Math.max(1,r.width),box.height/Math.max(1,r.height),1);
    const width=Math.max(1,Math.round(r.width*k)),height=Math.max(1,Math.round(r.height*k));
    const crop=new St.Widget({x:centered(box.width,width),y:centered(box.height,height),
        width,height,clip_to_allocation:true});
    box.add_child(crop);
    crop.add_child(new K.Clone({source:w.get_compositor_private(),
        x:Math.round((b.x-r.x)*k),y:Math.round((b.y-r.y)*k),
        width:Math.max(1,Math.round(b.width*k)),height:Math.max(1,Math.round(b.height*k))}));
}
function landscape(canvas,group,f){
    const m=Main.layoutManager.monitors[group.monitor];
    const content=Main.layoutManager._bgManagers[group.monitor]?.backgroundActor?.content;
    if(m&&content?.background){
        const backdrop=new Meta.BackgroundActor({meta_display:global.display,monitor:m.index,
            width:m.width,height:m.height,scale_x:canvas.width/m.width,scale_y:canvas.height/m.height});
        backdrop.content.set({background:content.background,brightness:content.brightness,vignette:false});
        canvas.add_child(backdrop);
    }
    const [x,y,w,h]=group.area;
    const ratio=Math.min((canvas.width-18*f)/w,(canvas.height-18*f)/h);
    const left=centered(canvas.width,w*ratio),top=centered(canvas.height,h*ratio);
    for(const [n,win] of group.members){
        if(!live(win))continue;
        const [a,b,c,d]=group.slots[n];
        const margin=Math.min(8*f,Math.floor(Math.min(c,d)*ratio*.14));
        const slot=new St.Widget({x:left+Math.round((a-x)*ratio)+margin,y:top+Math.round((b-y)*ratio)+margin,
            width:Math.max(1,Math.round(c*ratio)-2*margin),height:Math.max(1,Math.round(d*ratio)-2*margin),
            style_class:'as-slot'});
        canvas.add_child(slot);
        peek(win,slot);
    }
}
// Paint two 8px corners once for the rectangular live preview. No
// offscreen effect, background blur or readback of the window texture.
function corners(a,r){
    for(const right of [false,true]){
        const end=new St.DrawingArea({x:right?a.width-r:0,y:a.height-r,width:r,height:r});
        end.connect('repaint',c=>{
            const ctx=c.get_context();
            try{
                if(right){ctx.translate(r,0);ctx.scale(-1,1);}
                ctx.moveTo(0,0);ctx.lineTo(0,r);ctx.lineTo(r,r);
                ctx.arc(r,0,r,Math.PI/2,Math.PI);
                ctx.closePath();ctx.setSourceRGBA(1,1,1,1);ctx.fill();
            }finally{ctx.$dispose();}
        });
        a.add_child(end);
    }
}
export class AltSwitch{
    constructor(sw){
        this.sw=sw;
        this.a11y=new Gio.Settings({schema_id:'org.gnome.desktop.a11y.applications'});
        this.prefs=new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
        this.normalHandler=Main.wm._startA11ySwitcher.bind(Main.wm);
        style().load_stylesheet(file);
        for(const name of panelKeys){
            Main.wm.setCustomKeybindingHandler(name,panelModes,(...args)=>{
                if(this.canOpen(args)){
                    try{
                        if(sw.open(false,name.endsWith('-backward')||args[3].is_reversed(),true))return;
                    }catch(e){sw.close(null,true);console.error('Winbar persistent switcher',e,e.stack);}
                }
                this.normalHandler(...args);
            });
        }
    }
    canOpen([,,event]){
        if(Main.actionMode!==A.NORMAL||Main.overview.visible||Main.sessionMode.isLocked||
            this.a11y.get_boolean('screen-reader-enabled'))return false;
        const state=event.get_state();
        return !!(state&K.ModifierType.CONTROL_MASK)&&!!(state&K.ModifierType.MOD1_MASK)&&
            [K.KEY_Tab,K.KEY_ISO_Left_Tab].includes(event.get_key_symbol());
    }
    size(s){
        const scale=Math.min(2,Math.max(.85,this.prefs.get_double('text-scaling-factor')));
        s.altFont=Math.round(13*scale);
        return Math.max(40,Math.round(19*scale)+20);
    }
    tile(s,box,i){
        const [x,y,width,height,page]=box;
        const {panel,f,layout:l}=s,group=s.snapGroups.get(i),win=s.wins[i];
        const tile=new St.Widget({x:x*f,y:y*f,width:width*f,height:height*f,visible:false});
        panel.add_child(tile);
        const windows=group?[...group.members].sort(([i],[j])=>i-j).map(a=>a[1]).filter(live):[win];
        const apps=windows.map(w=>this.sw.owner.bridge.appForWindow(w));
        const names=apps.map((a,j)=>a?.get_name()||windows[j].get_wm_class()||'窗口');
        const title=group?'组 | '+names[0]+'和另外 '+(windows.length-1)+' 个窗口':win.get_title()||names[0];
        const surface=button(group?'贴靠组，'+names.join('、'):title,'as-tile',{width:tile.width,height:tile.height});
        tile.add_child(surface);
        const body=new St.Widget({style_class:'as-body',y:l.caption*f,width:tile.width,
            height:tile.height-l.caption*f,clip_to_allocation:true});
        tile.add_child(body);
        if(group)landscape(body,group,f);else peek(win,body);
        corners(body,l.radius*f);
        let offset=12;
        for(const app of apps){
            if(offset>12&&width-offset<86)break;
            const pic=app?.create_icon_texture(16)??new St.Icon({icon_name:'application-x-executable',icon_size:16});
            pic.set_position(offset*f,centered(l.caption*f,16*f));tile.add_child(pic);
            offset+=23;
        }
        const label=new St.Label({text:title,style_class:'as-name',style:'font-size:'+s.altFont+'px;',
            x:offset*f,width:Math.max(1,width-offset-12)*f});
        label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        label.clutter_text.set_single_line_mode(true);
        tile.add_child(label);
        label.y=centered(l.caption*f,label.get_preferred_height(-1)[1]);
        const run=()=>{
            if(this.sw.session!==s)return;
            if(!group){if(live(win))this.sw.close(win);return;}
            this.sw.close(null,true);
            this.sw.owner.bridge.snapping.restoreGroup(group,win);
        };
        surface.connect('clicked',run);
        let close=null;
        if(!group){
            win.connectObject('notify::title',()=>{
                label.text=win.get_title()||names[0];surface.accessible_name=label.text;
                if(close)close.accessible_name='关闭 '+label.text;
            },tile);
            if(win.can_close()){
                close=button('关闭 '+title,'as-close',{x:tile.width-36*f,y:centered(l.caption*f,28*f),
                    width:32*f,height:28*f,opacity:0,
                    child:new St.Icon({icon_name:'window-close-symbolic',icon_size:12})});
                tile.add_child(close);
                close.connect('clicked',()=>{if(this.sw.session===s)this.sw.dismiss(win);});
            }
        }
        // Keep the focus frame outside the preview, including on the first
        // and last cells. Its full hit area remains the adjacent thumbnail.
        const pad=l.ring*f;
        const ring=new St.Widget({style_class:'as-ring',x:-pad,y:-pad,width:tile.width+2*pad,
            height:tile.height+2*pad,opacity:0});
        tile.add_child(ring);
        ring.set_pivot_point(.5,.5);
        const reserve=over=>{
            if(!close)return;
            label.width=Math.max(1,width-offset-(over?39:12))*f;
        };
        return {surface,tile,page,close,win,box,clip:body,reserve,ring,group,run,label};
    }
    select(item,chosen,now){
        if(item.chosen===chosen)return;
        const ring=item.ring;
        item.chosen=chosen;
        // A new keypress may arrive before the first animation frame.
        // Stop the pending fade even if its sampled alpha is still zero.
        ring.remove_all_transitions();
        if(now||!item.tile.visible||quiet()){
            ring.opacity=chosen?255:0;
            ring.set_scale(1,1);
        }else if(chosen){
            move(ring,{opacity:255,duration:83});
        }else if(ring.opacity)move(ring,{opacity:0,duration:83});
        if(chosen&&item.tile.visible)item.surface.grab_key_focus();
    }
    pager(s){
        const {layout:l,f,panel}=s;
        const n=Math.min(l.pages,5),w=22*f,h=Math.min(26,l.pad-12)*f;
        const y=panel.height-h-Math.floor(((l.pad-12)*f-h)*.5);
        const x=centered(panel.width,n*w);
        s.pips=[];
        for(let i=0;i<n;i++){
            const hit=button('','as-pip',{x:x+i*w,y,width:w,height:h,can_focus:false});
            const dot=new St.Widget({style_class:'as-point',width:8*f,height:8*f});
            dot.set_pivot_point(.5,.5);
            hit.child=dot;panel.add_child(hit);
            const pip={hit,dot,n:i};
            s.pips.push(pip);
            hit.connect('clicked',()=>{
                if(this.sw.session!==s||s.layout!==l)return;
                const idx=s.tiles.findIndex(t=>t.page===pip.n);
                if(idx>=0&&pip.n!==s.page)this.sw.select(idx);
            });
        }
    }
    page(s,page){
        if(!s.pips||page===s.page)return;
        const count=s.layout.pages;
        const instant=s.page<0||quiet();
        const first=Math.max(0,Math.min(page-2,count-s.pips.length));
        for(const [i,pip] of s.pips.entries()){
            pip.n=first+i;
            const active=pip.n===page;
            const {dot,hit}=pip;
            hit.accessible_name='第 '+(pip.n+1)+' 页，共 '+count+' 页'+(active?'，已选中':'');
            if(active)dot.add_style_pseudo_class('selected');
            else dot.remove_style_pseudo_class('selected');
            const scale=active?1:.625;
            if(instant)dot.set_scale(scale,scale);
            else move(dot,{scale_x:scale,scale_y:scale,duration:167},settle);
        }
        if(instant)return;
        const delta=page-s.page;
        const dir=delta===count-1&&count>2?-1:delta===1-count&&count>2?1:Math.sign(delta);
        for(const item of s.tiles){
            if(item.page!==page)continue;
            const a=item.tile;
            a.remove_all_transitions();
            a.opacity=255;
            a.translation_x=dir*18*s.f;
            move(a,{translation_x:0,duration:250},standard);
        }
    }
    key(s,sym,state){
        if(sym===K.KEY_Control_L||sym===K.KEY_Control_R){
            // Pressing Ctrl during a transient cycle keeps it up on Alt-up.
            s.hold=true;
            return true;
        }
        if(sym===K.KEY_F6&&s.hold){
            this.sw.close(null,true);
            Main.ctrlAltTabManager.popup(!!(state&K.ModifierType.SHIFT_MASK),'switch-panels',0);
            return true;
        }
        if(sym===K.KEY_Page_Down||sym===K.KEY_Page_Up){
            if(s.layout?.pages>1){
                const delta=sym===K.KEY_Page_Down?1:-1;
                const next=(s.page+delta+s.layout.pages)%s.layout.pages;
                this.sw.select(s.tiles.findIndex(t=>t.page===next));
            }
            return true;
        }
        return false;
    }
    show(s){
        const a=s.panel;
        a.set_pivot_point(.5,.5);
        a.set_scale(.94,.94);
        move(a,{scale_x:1,scale_y:1,duration:250},enter);
    }
    destroy(){
        for(const name of panelKeys)Main.wm.setCustomKeybindingHandler(name,panelModes,this.normalHandler);
        style().unload_stylesheet(file);
    }
}
