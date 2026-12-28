// The selection moves above the real hit targets. The lettering inside
// the blue clip moves by the exact opposite amount, so it stays aligned.
import Atk from 'gi://Atk';
import C from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import {move,existing} from '../ui/motion.js';
import {deckStep} from './startDeck.js';
import {quiet} from '../bar/taskCycle.js';

const mid=C.ActorAlign.CENTER;
const still=()=>quiet()||St.Settings.get().high_contrast;
// Search history also uses this helper. Move the clip and selection only.
export function morph(a,props,ms){
    if(!ms||still()||!a.mapped){
        a.remove_all_transitions();
        a.set(props);
        return;
    }
    const {opacity,...values}=props;
    // Keep the history rows painted while their clip shrinks to zero.
    // A second opacity transition would blank them before the fold.
    if(opacity!==undefined)a.opacity=values.height===0?255:opacity;
    move(a,{...values,duration:ms===167?167:250},existing);
}
function add(host,child){
    host.add_child(child);
    return child;
}
const font='font-size:14px;font-weight:400;';
const stationary='padding:0;border:1px solid;border-radius:19px;transition-duration:0ms;';
function symbol(dir,name){
    const gicon=Gio.icon_new_for_string(dir+'/'+name+'.svg');
    return new St.Icon({gicon,icon_size:16,y_align:mid});
}
function action(host,name,child,fn){
    const b=add(host,new St.Button({child,accessible_name:name,style_class:'fd-back',
        style:'padding:0;border-radius:5px;',reactive:true,can_focus:true,track_hover:true}));
    b.connect('clicked',fn);
    return b;
}
export class SearchStrip {
    constructor(finder,kinds){
        this.finder=finder;
        this.f=finder.factor;
        this.host=new St.Widget({reactive:true,clip_to_allocation:true,x_expand:true});
        const dir=finder.owner.path+'/icons';
        this.back=action(this.host,'返回开始菜单',symbol(dir,'search-arrow-symbolic'),()=>finder.back());
        const prev=symbol(dir,'search-next-symbolic');
        prev.set_pivot_point(.5,.5);prev.rotation_angle_z=180;
        this.prev=action(this.host,'上一个分类',prev,()=>this.step(-1));
        this.port=add(this.host,new St.Widget({clip_to_allocation:true}));
        this.row=add(this.port,new St.Widget());
        this.tabs=new Map();
        this.slots=new Map();
        this.reverse=new Map();
        for(const [id,name] of Object.entries(kinds)){
            if(id==='file'||id==='recent')continue;
            const label=new St.Label({text:name,y_align:mid,x_align:mid,style:font+'color:#191919;'});
            const b=action(this.row,name,label,()=>finder.filter(id));
            b.set_accessible_role(Atk.Role.PAGE_TAB);
            b.connect('key-focus-in',()=>this.reveal(id,true));
            const paint=()=>{
                const hc=St.Settings.get().high_contrast;
                const bg=hc?'#fff':b.pressed?'#e2e2e2':b.hover?'#ebebeb':'#f5f5f5';
                const border=b.has_key_focus()||hc?'#151515':'rgba(0,0,0,.045)';
                b.set_style(stationary+'background-color:'+bg+';border-color:'+border+';');
            };
            b.connect('notify::hover',paint);
            b.connect('notify::pressed',paint);
            b.connect('key-focus-in',paint);
            b.connect('key-focus-out',paint);
            St.Settings.get().connectObject('notify::high-contrast',paint,b);
            paint();
            this.tabs.set(id,b);
        }
        this.pill=add(this.row,new St.Widget({clip_to_allocation:true,reactive:false}));
        this.ink=add(this.pill,new St.Widget());
        for(const [id,b] of this.tabs){
            // No extra item in the accessibility or keyboard focus order.
            const t=add(this.ink,new St.Label({text:b.accessible_name,style:font+'color:white;'}));
            t.set_accessible_role(Atk.Role.REDUNDANT_OBJECT);
            this.reverse.set(id,t);
        }
        this.next=action(this.host,'下一个分类',symbol(dir,'search-next-symbolic'),()=>this.step(1));
        this.tool=action(this.host,'更多搜索选项',symbol(dir,'search-more-symbolic'),()=>finder.options());
        this.host.connect('scroll-event',(_a,e)=>{
            const d=deckStep(this,e);
            if(d)this.step(d);
            return C.EVENT_STOP;
        });
        const refresh=()=>{
            this.theme();
            if(this.active){
                this.select(finder.kind,false);
                finder.stopMotion();
            }
        };
        St.Settings.get().connectObject('notify::high-contrast',refresh,'notify::enable-animations',refresh,
            'notify::reduced-motion',refresh,this.host);
        this.theme();
    }
    theme(){
        const hc=St.Settings.get().high_contrast;
        const tint=hc?'#000':'#0067c0';
        this.pill.set_style('background-color:'+tint+';border-radius:19px;');
        this.finder.entry.set_style(hc?'border:2px solid #000;':'');
    }
    layout(w){
        const f=this.f,bar=this.host;
        this.active=true;
        let x=0,h=32*f;
        for(const [id,b] of this.tabs){
            const [,tw]=b.child.get_preferred_width(-1),[,th]=b.child.get_preferred_height(-1);
            const width=Math.max(40*f,Math.ceil(tw)+20*f);
            this.slots.set(id,{x,width,tw,th});
            x+=width+4*f;h=Math.max(h,th+6*f);
        }
        const row=x-4*f;
        const overflow=row>w-85*f;
        const start=(overflow?77:45)*f;
        const avail=Math.max(1,w-start-(overflow?72:40)*f);
        const port=Math.min(row,avail);
        bar.height=h;
        this.back.set_position(8*f,0);this.back.set_size(32*f,h);
        this.tool.set_position(w-40*f,0);this.tool.set_size(32*f,h);
        this.prev.visible=this.next.visible=overflow;
        this.prev.set_position(42*f,0);this.next.set_position(start+port,0);
        for(const a of [this.prev,this.next])a.set_size(32*f,h);
        this.port.set_position(start,0);this.port.set_size(port,h);
        this.row.set_size(row,h);this.ink.set_size(row,h);this.pill.height=h;
        for(const [id,b] of this.tabs){
            const {x,width,tw,th}=this.slots.get(id);
            b.set_position(x,0);b.set_size(width,h);
            this.reverse.get(id).set_position(x+Math.floor((width-tw)/2),Math.floor((h-th)/2));
        }
        this.span=port;this.left=0;
        this.select(this.finder.kind,false);
        return h;
    }
    step(d){
        const ids=[...this.tabs.keys()];
        const i=ids.indexOf(this.finder.kind);
        this.finder.filter(ids[(Math.max(i,0)+d+ids.length)%ids.length]);
    }
    key(key){
        const focused=global.stage.get_key_focus();
        if(!focused||!this.port.contains(focused))return false;
        const ids=[...this.tabs.keys()];
        const i=[...this.tabs.values()].indexOf(focused);
        if(i<0)return false;
        let to;
        if(key===C.KEY_Left||key===C.KEY_Right)to=(i+(key===C.KEY_Left?-1:1)+ids.length)%ids.length;
        else if(key===C.KEY_Home)to=0;
        else if(key===C.KEY_End)to=ids.length-1;
        else return false;
        this.finder.filter(ids[to],true);
        this.tabs.get(ids[to]).grab_key_focus();
        return true;
    }
    reveal(id,animate){
        const slot=this.slots.get(id);
        if(!slot||!this.active)return;
        const {x,width}=slot;
        // Move by whole tabs. Clipping through the middle of a CJK glyph
        // makes the last visible category look like a different word.
        const cells=[...this.slots.values()];
        const right=b=>b.x+b.width;
        if(x<this.left)this.left=x;
        else if(x+width>this.left+this.span)
            this.left=cells.find(b=>x+width-b.x<=this.span)?.x??x;
        let end=cells.filter(b=>right(b)<=this.left+this.span).at(-1);
        if(!end)return;
        if(end===cells.at(-1))
            this.left=cells.find(b=>right(end)-b.x<=this.span)?.x??x;
        const ms=animate?250:0;
        morph(this.row,{translation_x:-this.left},ms);
        morph(this.port,{width:right(end)-this.left},ms);
    }
    select(id,animate=true){
        if(!this.active||animate&&this.current===id)return;
        this.current=id;
        for(const [k,b] of this.tabs){
            b.checked=k===id;
            if(k===id)b.add_style_pseudo_class('checked');
            else b.remove_style_pseudo_class('checked');
        }
        const slot=this.slots.get(id);
        this.pill.visible=!!slot;
        if(!slot)return;
        const {x,width}=slot;
        const ms=animate?250:0;
        this.reveal(id,animate);
        morph(this.pill,{translation_x:x,width},ms);
        morph(this.ink,{translation_x:-x},ms);
    }
}

// Keep the native scrollbar and its full pointer target. Only scale the
// non-reactive paint on top of the thumb. The stock widget still handles
// trough clicks, drag capture, scroll range and direction.
export function slimScroll(view){
    for(const bar of view.get_children()){
        const handle=bar.get_children().find(c=>c.has_style_class_name?.('vhandle'));
        if(!handle)continue;
        const thumb=add(handle,new St.Widget({style:'background-color:#404040;border-radius:6px;',reactive:false}));
        thumb.add_constraint(new C.BindConstraint({source:handle,coordinate:C.BindCoordinate.SIZE}));
        thumb.set_pivot_point(.5,.5);
        bar.track_hover=true;
        const refresh=(animate=false)=>{
            const hc=St.Settings.get().high_contrast;
            handle.set_style(hc?'':'background-color:transparent;box-shadow:none;border:none;');
            thumb.visible=!hc;
            const large=bar.hover;
            morph(thumb,{scale_x:large?.78:.34,opacity:large?180:99},animate?167:0);
        };
        bar.connect('notify::hover',()=>refresh(true));
        St.Settings.get().connectObject('notify::high-contrast',()=>refresh(),
            'notify::reduced-motion',()=>refresh(),'notify::enable-animations',()=>refresh(),handle);
        refresh();
    }
}
