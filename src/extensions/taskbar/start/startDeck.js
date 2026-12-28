import {prefersReducedMotion} from '../ui/accessibility.js';
// Keep the recommendation list and its focus anchors out of the moving grid.
// A single clipped actor slides by an exact number of rows; the All apps
// view keeps native continuous scrolling, including touchpad momentum.
import K from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Graphene from 'gi://Graphene';
import {move,existing} from '../ui/motion.js';
import {pageStep} from '../ui/wheel.js';

const reduced=()=>!St.Settings.get().enable_animations||prefersReducedMotion();
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
const E=K.EventType;
const row=(props={})=>new St.BoxLayout(props);
const vertical=K.Orientation.VERTICAL;
const focusIn=a=>a?.contains(global.stage.get_key_focus());
const arrows=[K.KEY_Left,K.KEY_Right,K.KEY_Up,K.KEY_Down];
const tab=k=>k===K.KEY_Tab||k===K.KEY_ISO_Left_Tab;
const back=(k,state)=>k===K.KEY_ISO_Left_Tab||!!(state&K.ModifierType.SHIFT_MASK);
function focus(a){
    if(a?.mapped)a.grab_key_focus();
    return true;
}
// A touchpad can emit several dozen scroll events in a single swipe.
// Allow one turn until lift, pause, or an intentional direction reversal.
export function deckStep(state,e){
    const delta=pageStep(state,e);
    if(e.get_scroll_direction()!==K.ScrollDirection.SMOOTH||
        e.get_scroll_source()!==K.ScrollSource.FINGER)return delta;
    const now=GLib.get_monotonic_time();
    if(e.get_scroll_finish_flags()){
        state.swipe=0;state.scrollDistance=0;
        return delta;
    }
    if(now-(state.fingerAt??0)>185000)state.swipe=0;
    state.fingerAt=now;
    if(!delta||delta===state.swipe)return 0;
    state.swipe=delta;
    return delta;
}

// Start slides from outside the work area. Load each full-color icon
// for the final monitor immediately, including recommended documents.
// StIcon still handles symbolic foreground colors and fallback glyphs.
export function startPicture(app,image,size,factor,m){
    if(app?.get_id()==='org.gnome.Ptyxis.desktop')image=Gio.ThemedIcon.new('utilities-terminal');
    image??=app?.get_app_info()?.get_icon();
    let pix;
    // A MIME icon can have several names, ending in symbolic fallbacks.
    // Inspect only the preferred name, not the serialized fallback list.
    const symbolic=image instanceof Gio.ThemedIcon&&image.get_names()[0]?.endsWith('-symbolic');
    if(image&&!symbolic)
        pix=St.TextureCache.get_default().load_gicon(null,image,size,factor,m.geometry_scale??1);
    pix??=app?.create_icon_texture(size)??new St.Icon({gicon:image,icon_size:size});
    pix.set_size(size*factor,size*factor);
    pix.y_align=K.ActorAlign.CENTER;
    return pix;
}

// WinUI 3 SlideNavigationTransitionInfo.FromRight, ThemeTransitions.cpp
// L1543–1596, revision 340ddcddaa81c2b790c63a7ce3db6a4759217c81.
// Match FluentDE's slide.rs: no blending. A reversal during exit returns
// the same page from the current position without rebuilding its contents.
const curve=(x,y,u,v)=>[new Graphene.Point({x,y}),new Graphene.Point({x:u,y:v})];
export const outCurve=curve(.7,0,1,.5),inCurve=curve(.1,.9,.2,1);
export class StartPages {
    constructor(actor,factor,draw){
        this.actor=actor;this.factor=factor;this.draw=draw;
        this.current=this.target='favorites';
        this.token=0;
        const reducedNow=()=>{
            if(!reduced())return;
            const target=this.target;
            this.stop();
            this.show(target);
        };
        St.Settings.get().connectObject('notify::enable-animations',reducedNow,
            'notify::reduced-motion',reducedNow,actor);
        actor.connect('destroy',()=>{this.token++;});
    }
    stop(){
        this.token++;
        this.actor.remove_transition('translation-x');
        this.actor.translation_x=0;
        this.target=this.current;
    }
    show(target){
        if(this.current===target)return;
        this.current=target;
        this.draw();
    }
    go(target){
        const a=this.actor;
        if(this.target===target)return;
        this.target=target;
        const token=++this.token;
        a.remove_transition('translation-x');
        if(reduced()||!a.mapped){
            a.translation_x=0;
            this.show(target);
            return;
        }
        const back=target==='favorites';
        const arrive=()=>{
            if(this.token!==token)return;
            if(this.current!==target){
                this.show(target);
                a.translation_x=(back?-150:200)*this.factor;
            }
            move(a,{translation_x:0,duration:300},inCurve);
        };
        if(this.current===target)arrive();
        else move(a,{translation_x:(back?200:-150)*this.factor,duration:150,
            onComplete:arrive},outCurve);
    }
}

export class StartDeck {
    constructor(owner,{metrics,factor:f,entry,recommended}){
        const {columns,width,rows,recs,pitch,scrollHeight,recommendationTop}=metrics;
        this.owner=owner;this.columns=columns;this.factor=f;this.entry=entry;
        this.rows=rows;this.recs=recs;
        this.capacity=columns*this.rows;
        this.pitch=pitch*f;
        this.step=this.rows*this.pitch;
        const w=(width-64)*f;
        const h=scrollHeight*f;
        this.cell=Math.floor(w/columns);
        // The deck and catalog each own a clip. Put the pager in the
        // otherwise unused side gutter so it never overlaps the last tile.
        this.scroll=new St.Widget({width:w,height:h});
        this.clip=new St.Widget({width:w,height:this.step-4*f,clip_to_allocation:true,reactive:true});
        this.catalog=new St.ScrollView({width:w,height:h,visible:false,overlay_scrollbars:true});
        this.catalog.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        this.scroll.add_child(this.clip);
        this.scroll.add_child(this.catalog);
        this.grid=row({style_class:'flow-grid',orientation:vertical,x_expand:true});
        this.recommended=recommended;
        if(this.recs){
            recommended.set_position(0,(recommendationTop-140)*f);
            recommended.width=w;
            this.scroll.add_child(recommended);
        }
        this.dots=row({orientation:vertical,style_class:'sd-rail',reactive:true});
        this.scroll.add_child(this.dots);
        this.index=0;this.pages=1;
        this.all=null;
    }
    tiles(){return this.grid.get_children().flatMap(r=>r.get_children()).filter(a=>a._pinId||a._fileHit);}
    // When a desktop file changes, preserve the selection by ID. If it
    // vanished use the next tile, clamping to the new end of the list.
    before(refresh){
        const t=this.tiles(),i=t.indexOf(global.stage.get_key_focus());
        this.grid.remove_transition('translation-y');
        this.restore=refresh&&i>=0?{id:t[i]._pinId??t[i]._fileHit?.path,i}:null;
        if(i>=0)this.entry.grab_key_focus();
    }
    layout(all,count,refresh){
        const f=this.factor;
        if(this.all!==all){
            this.grid.remove_all_transitions();
            this.grid.translation_y=this.grid.translation_x=0;
            this.grid.opacity=255;
            if(this.all===true)this.catalog.set_child(null);
            if(this.all===false)this.clip.remove_child(this.grid);
            this.clip.visible=!all;
            this.catalog.visible=all;
            this.recommended.visible=!all&&!!this.recs;
            if(all){
                this.grid.width=-1;
                this.catalog.set_child(this.grid);
            }else{
                this.grid.width=this.clip.width;
                this.clip.add_child(this.grid);
            }
            this.all=all;
        }
        this.pages=all?1:Math.max(1,Math.ceil(count/this.capacity));
        if(!refresh){this.index=0;this.catalog.vadjustment.value=0;}
        this.index=Math.min(this.index,this.pages-1);
        this.dots.visible=this.pages>1;
        this.dots.destroy_all_children();
        if(this.pages>1){
            // Keep the hit areas distinct even for large personal catalogs.
            const slot=Math.min(20,Math.floor(this.clip.height/f/this.pages));
            const n=Math.min(this.pages,Math.floor(this.clip.height/(12*f)));
            const size=Math.max(slot,12)*f;
            this.dots.set_position(this.clip.width+4*f,Math.round((this.clip.height-n*size)/2));
            this.dots.set_size(20*f,n*size);
            for(let i=0;i<n;i++){
                const point=new St.Widget({style_class:'sd-point',width:6*f,height:6*f,x_align:K.ActorAlign.CENTER,y_align:K.ActorAlign.CENTER});
                point.set_pivot_point(.5,.5);
                const b=new St.Button({width:20*f,height:size,style_class:'sd-dot',child:point,
                    can_focus:false,track_hover:true});
                b.connect('clicked',()=>this.go(b.page));
                this.dots.add_child(b);
            }
        }
        this.go(this.index,true);
        if(this.restore){
            const t=this.tiles();
            const target=t.find(b=>(b._pinId??b._fileHit?.path)===this.restore.id)??t[Math.min(t.length-1,this.restore.i)];
            if(target)this.focusTile(t.indexOf(target));
        }
        this.restore=null;
    }
    go(idx,immediate=false,follow=true){
        const dest=clamp(idx,0,this.pages-1);
        const animate=!immediate&&!reduced()&&this.grid.mapped;
        const t=this.tiles(),old=t.indexOf(global.stage.get_key_focus());
        const changed=this.index!==dest;
        this.index=dest;
        const y=-this.step*dest;
        // Clipped rows still own mapped StIcons, which can pick the
        // adjacent output's scale when the card is opening. Keep their
        // fixed slots but map the pictures only while they are in view.
        const limit=(lo,hi)=>{
            for(const [i,b] of t.entries()){
                const page=Math.floor(i/this.capacity);
                b.get_child().visible=this.all||page>=lo&&page<=hi;
            }
        };
        if(animate&&changed){
            const from=-this.grid.translation_y/this.step;
            limit(Math.min(dest,Math.floor(from)),Math.max(dest,Math.ceil(from)));
            move(this.grid,{translation_y:y,duration:250,onComplete:()=>{
                if(this.index===dest&&this.grid.mapped)limit(dest,dest);
            }},existing);
        }else if(!animate){
            this.grid.remove_transition('translation-y');
            this.grid.translation_y=y;
            limit(dest,dest);
        }
        const dots=this.dots.get_children();
        const first=clamp(dest-Math.floor(dots.length/2),0,this.pages-dots.length);
        for(const [i,b] of dots.entries()){
            b.page=first+i;
            const on=b.page===dest,p=b.get_child();
            b.accessible_name='已固定，第 '+(b.page+1)+' 页，共 '+this.pages+' 页'+(on?'，当前页':'');
            if(on)b.add_style_pseudo_class('checked');else b.remove_style_pseudo_class('checked');
            const scale=on?1:.65;
            if(animate)move(p,{scale_x:scale,scale_y:scale,duration:167},existing);
            else p.set_scale(scale,scale);
        }
        for(const [i,b] of t.entries()){
            const active=this.all||Math.floor(i/this.capacity)===dest;
            b.reactive=active;
            b.can_focus=active;
        }
        if(changed&&follow&&old>=0)focus(t[Math.min(dest*this.capacity+old%this.capacity,t.length-1)]);
        return changed;
    }
    wheel(e){
        if(this.all||e.type()!==E.SCROLL||!this.clip.mapped)return false;
        const a=global.stage.get_event_actor(e);
        if(!this.clip.contains(a)&&!this.dots.contains(a))return false;
        const delta=deckStep(this,e);
        if(delta)this.go(this.index+delta);
        return true;
    }
    focusTile(i){
        const t=this.tiles();
        if(!t.length)return focus(this.entry);
        const pos=clamp(i,0,t.length-1);
        if(!this.all)this.go(Math.floor(pos/this.capacity),false,false);
        const b=t[pos];
        if(this.all){
            const ensure=()=>{
                if(!b.mapped)return;
                const adj=this.catalog.vadjustment;
                const y=b.get_parent().y+b.y;
                if(y<adj.value)adj.value=y;
                else if(y+b.height>adj.value+adj.page_size)adj.value=y+b.height-adj.page_size;
            };
            if(b.has_allocation())ensure();
            else {const id=b.connect('notify::allocation',()=>{b.disconnect(id);ensure();});}
        }
        return focus(b);
    }
    key(e,find,actions){
        if(e.type()!==E.KEY_PRESS||find.active||find.popup||this.owner.bridge.pins.popup)return false;
        const k=e.get_key_symbol(),state=e.get_state(),focusNow=global.stage.get_key_focus();
        const tiles=this.tiles(),i=tiles.indexOf(focusNow);
        const rec=this.recommended.mapped?(find.recTiles??[]).filter(b=>b.mapped):[];
        const j=rec.indexOf(focusNow);
        const next=this.recommended.mapped?this.recommended.get_first_child()?.get_last_child():null;
        const foot=actions.buttons,at=foot.indexOf(focusNow);
        const groups=[this.entry,tiles[this.all?0:this.index*this.capacity],this.more,rec[0],
            next instanceof St.Button?next:null,foot[0]].filter(Boolean);
        const section=focusIn(this.entry)?this.entry:i>=0?tiles[this.all?0:this.index*this.capacity]:
            j>=0?rec[0]:at>=0?foot[0]:focusNow;
        if(tab(k)){
            const target=groups[(groups.indexOf(section)+(back(k,state)?-1:1)+groups.length)%groups.length];
            return target===tiles[0]?this.focusTile(0):focus(target);
        }
        if(k===K.KEY_F2&&i>=0&&tiles[i]._group){this.owner._session.folders.open(tiles[i]._pinId,true);return true;}
        if(k===K.KEY_Escape&&this.nav.target!=='favorites'){this.nav.go('favorites');focus(this.entry);return true;}
        if(k===K.KEY_Page_Up||k===K.KEY_Page_Down){
            const dir=k===K.KEY_Page_Down?1:-1;
            if(!this.all){
                this.go(this.index+dir);
                if(i<0)this.focusTile(this.index*this.capacity);
            }else this.focusTile(Math.max(i,0)+dir*this.capacity);
            return true;
        }
        if(i>=0&&(k===K.KEY_Home||k===K.KEY_End))return this.focusTile(k===K.KEY_Home?0:tiles.length-1);
        if(!arrows.includes(k))return false;
        const dir=k===K.KEY_Left||k===K.KEY_Up?-1:1;
        const across=k===K.KEY_Left||k===K.KEY_Right;
        if(section===this.entry){
            if(across)return false;
            return dir<0?focus(foot.at(-1)):this.focusTile(this.index*this.capacity);
        }
        if(at>=0)return across?focus(foot[(at+dir+foot.length)%foot.length]):
            focus(dir>0?this.entry:rec[0]??tiles.at(-1)??this.more);
        if(j>=0){
            const pos=j+dir*(across?1:2);
            if(pos<0&&!across)return this.focusTile(Math.min(tiles.length,(this.index+1)*this.capacity)-1);
            if(pos>=rec.length&&!across)return focus(foot[0]);
            return focus(rec[clamp(pos,0,rec.length-1)]);
        }
        if(i<0)return section===this.more?this.focusTile(this.index*this.capacity):false;
        let pos=i+dir*(across?1:this.columns);
        if(this.all&&!across){
            const b=tiles[i],r=b.get_parent();
            const index=r.get_children().indexOf(b);
            let nextRow=r;
            do {nextRow=dir>0?nextRow.get_next_sibling():nextRow.get_previous_sibling();}
            while(nextRow&&!(nextRow instanceof St.BoxLayout));
            pos=nextRow?tiles.indexOf(nextRow.get_children()[index]??nextRow.get_last_child()):dir<0?-1:tiles.length;
        }
        if(!this.all&&(state&K.ModifierType.MOD1_MASK)&&(state&K.ModifierType.SHIFT_MASK)){
            if(pos<0||pos>=tiles.length)return true;
            const rest=tiles.filter((_,n)=>n!==i);
            this.owner.bridge.pins.arrangeStart(tiles[i]._pinId,rest[pos]?._pinId);
            return true;
        }
        if(pos<0&&!across)return focus(this.entry);
        if(pos>=tiles.length&&!across){
            if(!this.all&&Math.floor(i/this.columns)<Math.floor((tiles.length-1)/this.columns))
                return this.focusTile(tiles.length-1);
            return focus(rec[0]??foot[0]);
        }
        return this.focusTile(pos);
    }
}
