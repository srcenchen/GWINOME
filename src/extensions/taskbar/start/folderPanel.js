import {prefersReducedMotion} from '../ui/accessibility.js';
import K from 'gi://Clutter';
import St from 'gi://St';
import {move,enter,leave,existing} from '../ui/motion.js';
import {startPicture,deckStep} from './startDeck.js';

const E=K.EventType,M=K.ModifierType;
const reduced=()=>!St.Settings.get().enable_animations||prefersReducedMotion();
const clamp=(n,max)=>Math.max(0,Math.min(n,max));
function animate(a,params,curve=existing){
    if(reduced()){
        const {onComplete,duration,...values}=params;
        Object.assign(a,values);onComplete?.();
    }else move(a,params,curve);
}
export function mosaic(group,f,m){
    const pix=new St.Widget({width:32*f,height:32*f,style_class:'fp-mini'});
    for(const [i,app] of group.apps.slice(0,4).entries()){
        const tile=startPicture(app,null,12,f,m);
        tile.set_position((3+14*(i%2))*f,(3+14*Math.floor(i/2))*f);
        pix.add_child(tile);
    }
    return pix;
}
export class FolderPanel{
    constructor(owner,makeTile){
        this.owner=owner;
        this.makeTile=makeTile;
        this.pins=owner.bridge.pins;
    }
    open(id,rename=false){
        const s=this.owner._session;
        if(!s||s.page()!=='favorites')return;
        const anchor=s.deck.tiles().find(t=>t._pinId===id);
        if(!anchor?._group)return;
        if(this.current)this.close(true);
        // If a folder is reopened during dismissal, carry the current
        // transform forward and paint just one card in the next frame.
        let prior;
        if(this.closing){
            const c=this.closing;
            if(c.id===id)prior=c.face.translation_y;
            c.wrap.destroy();
        }
        const {factor:f,card,viewport}=s;
        const w=Math.min(450*f,card.width-24*f),h=Math.min(378*f,card.height-20*f);
        const cols=w>=390*f?4:3,rows=h>=366*f?3:2;
        const pitch=Math.min(96*f,Math.floor((w-40*f)/cols));
        const wrap=new St.Widget({x:card.x,y:card.y,width:card.width,height:card.height,reactive:true,clip_to_allocation:true});
        const scrim=new St.Widget({style_class:'fp-dim',width:card.width,height:card.height});
        const face=new St.Widget({style_class:'fp-card',width:w,height:h,reactive:true,
            x:Math.round((card.width-w)/2),y:Math.min(card.height-h-8*f,Math.round((card.height-h)/2)+16*f)});
        wrap.add_child(scrim);wrap.add_child(face);viewport.add_child(wrap);
        const title=new St.Label({style_class:'fp-caption',y_align:K.ActorAlign.CENTER,x_align:K.ActorAlign.CENTER});
        const labelWidth=Math.min(322*f,w-36*f);
        const name=new St.Button({child:title,style_class:'fp-title',track_hover:true,can_focus:true,
            x:Math.round((w-labelWidth)/2),y:29*f,width:labelWidth,height:44*f});
        name.connect('clicked',()=>this.edit());
        face.add_child(name);
        const width=pitch*cols;
        const clip=new St.Widget({x:Math.round((w-width)/2),y:96*f,width,height:(rows*86-4)*f,clip_to_allocation:true});
        const grid=new St.Widget({width});
        clip.add_child(grid);face.add_child(clip);
        const rail=new St.Widget({width:20*f,x:w-24*f});
        face.add_child(rail);
        const q=this.current={s,id,face,scrim,wrap,grid,clip,name,title,rail,cols,cap:cols*rows,
            pitch,f,step:86*rows*f,tiles:[],index:0,gesture:{}};
        const keyboard=anchor===global.stage.get_key_focus();
        this.fill(anchor._group);
        if(keyboard)q.tiles[0].grab_key_focus();
        else face.grab_key_focus();
        if(rename)this.edit();
        face.translation_y=prior??20*f;
        animate(face,{translation_y:0,duration:250},enter);
    }
    fill(group,focusId){
        const q=this.current;
        const {f,cols,cap,grid}=q;
        q.group=group;
        q.title.text=group.name||'编辑名称';
        q.name.accessible_name='编辑名称，'+group.get_name();
        const selected=q.tiles.indexOf(global.stage.get_key_focus());
        const prior=selected<0?null:q.tiles[selected]._pinId;
        if(selected>=0)q.face.grab_key_focus();
        const positions=new Map(q.tiles.map(b=>[b._pinId,[b.x+b.translation_x,b.y+b.translation_y]]));
        grid.destroy_all_children();
        q.tiles=group.apps.map((app,i)=>{
            const tile=this.makeTile(app,q.pitch,false);
            tile._parentGroup=q.id;
            tile.set_position((i%cols)*q.pitch,Math.floor(i/cols)*86*f);
            grid.add_child(tile);
            const origin=positions.get(tile._pinId);
            if(origin&&Math.floor(origin[1]/q.step)===Math.floor(i/cap)&&!reduced()){
                tile.translation_x=origin[0]-tile.x;
                tile.translation_y=origin[1]-tile.y;
                if(tile.translation_x||tile.translation_y)
                    move(tile,{translation_x:0,translation_y:0,duration:250},existing);
            }
            return tile;
        });
        q.pages=Math.ceil(q.tiles.length/cap);
        grid.height=q.pages*q.step;
        q.rail.destroy_all_children();
        q.rail.visible=q.pages>1;
        const visible=Math.min(q.pages,Math.floor(q.clip.height/(12*f)));
        const pitch=Math.min(20*f,Math.floor(q.clip.height/visible));
        q.rail.height=pitch*visible;
        q.rail.y=q.clip.y+Math.round((q.clip.height-q.rail.height)/2);
        if(q.pages>1)for(let i=0;i<visible;i++){
            const dot=new St.Widget({style_class:'sd-point',width:6*f,height:6*f,
                x_align:K.ActorAlign.CENTER,y_align:K.ActorAlign.CENTER});
            dot.set_pivot_point(.5,.5);
            const b=new St.Button({child:dot,style_class:'sd-dot',width:20*f,height:pitch,y:i*pitch,track_hover:true});
            b.connect('clicked',()=>this.go(b.page));
            q.rail.add_child(b);
        }
        const idx=q.tiles.findIndex(b=>b._pinId===(focusId||prior));
        const pos=idx<0?Math.min(selected,q.tiles.length-1):idx;
        this.go(pos>=0?Math.floor(pos/cap):q.index,true);
        if(selected>=0)q.tiles[pos]?.grab_key_focus();
    }
    sync(focus){
        const q=this.current;
        if(!q)return;
        const anchor=q.s.deck.tiles().find(b=>b._pinId===q.id);
        if(!anchor?._group){
            const ids=q.group.apps.map(a=>a.get_id());
            const last=q.s.deck.tiles().find(b=>ids.includes(b._pinId));
            this.close(true,false,focus||last?._pinId);return;
        }
        this.fill(anchor._group,focus);
    }
    go(page,instant=false){
        const q=this.current;
        if(!q)return false;
        page=clamp(page,q.pages-1);
        if(!instant&&page===q.index)return false;
        const old=q.tiles.indexOf(global.stage.get_key_focus());
        q.index=page;
        const buttons=q.rail.get_children(),first=clamp(page-Math.floor(buttons.length/2),q.pages-buttons.length);
        for(const [i,b] of buttons.entries()){
            b.page=first+i;
            b.accessible_name='第 '+(b.page+1)+' 页，共 '+q.pages+' 页';
            const on=b.page===page;
            if(on)b.add_style_pseudo_class('checked');else b.remove_style_pseudo_class('checked');
            const scale=on?1:.65;
            animate(b.get_child(),{scale_x:scale,scale_y:scale,duration:instant?0:167});
        }
        for(const [i,t] of q.tiles.entries())t.can_focus=t.reactive=Math.floor(i/q.cap)===page;
        const y=-q.step*page;
        if(instant){q.grid.remove_all_transitions();q.grid.translation_y=y;}
        else animate(q.grid,{translation_y:y,duration:250},existing);
        if(old>=0)q.tiles[Math.min(page*q.cap+old%q.cap,q.tiles.length-1)].grab_key_focus();
        return true;
    }
    edit(){
        const q=this.current;
        if(!q||q.edit)return;
        const {name,s}=q;
        const entry=q.edit=new St.Entry({style_class:'fp-edit',can_focus:true,
            accessible_name:'编辑文件夹名称',x:name.x,y:name.y,width:name.width,height:name.height,text:q.group.name});
        entry.clutter_text.set_max_length(64);
        // Centre committed text only. Centring the live preedit itself moves
        // its first glyph and the IM candidate surface on every keystroke.
        // Measure with the same St font and monitor as the live title.
        // A Pango raster layout can report twice the logical text width.
        const measure=new St.Label({style_class:'fp-caption',opacity:0});
        q.face.add_child(measure);
        entry.connect('destroy',()=>measure.destroy());
        const align=()=>{
            measure.text=entry.get_text();
            const width=measure.get_preferred_width(-1)[1];
            entry.clutter_text.margin_left=Math.max(0,Math.floor((name.width-24*q.f-width)/2));
        };
        entry.clutter_text.connect('text-changed',align);
        entry.clutter_text.connect('activate',()=>this.finishEdit(true));
        name.hide();
        q.face.add_child(entry);
        align();
        s.inputPanel?.detachSearch?.(s.layer);
        s.inputPanel?.attachSearch?.(s.layer,entry);
        entry.grab_key_focus();
        entry.clutter_text.set_selection(0,-1);
    }
    finishEdit(save){
        const q=this.current;
        if(!q?.edit)return;
        const {edit,s}=q;
        const name=edit.get_text().trim();
        q.edit=null;
        q.name.show();
        q.name.grab_key_focus();
        s.inputPanel?.detachSearch?.(s.layer);
        s.inputPanel?.attachSearch?.(s.layer,s.entry);
        edit.destroy();
        if(save&&name!==q.group.name)this.pins.groups.edit({kind:'name',id:q.id,name});
    }
    close(immediate=false,save=true,focus=null){
        const q=this.current;
        if(!q)return;
        this.finishEdit(save);
        this.current=null;
        const {s,face,wrap}=q;
        const target=s.deck.tiles().find(b=>b._pinId===(focus||q.id)&&b.reactive);
        (target??s.entry).grab_key_focus();
        wrap.reactive=false;face.reactive=false;
        q.name.reactive=false;
        for(const b of [...q.tiles,...q.rail.get_children()])b.reactive=false;
        if(immediate||!wrap.visible||reduced()){wrap.destroy();return;}
        this.closing=q;
        wrap.connect('destroy',()=>{if(this.closing===q)this.closing=null;});
        animate(face,{translation_y:20*q.f,duration:167,onComplete:()=>wrap.destroy()},leave);
    }
    // The enclosing Start layer already owns the modal grab. Keep the
    // editor and its IM surface inside it and shield the search box below.
    capture(e){
        const q=this.current;
        const event=e.type(),key=event===E.KEY_PRESS?e.get_key_symbol():null;
        if(this.pins.popup)return this.pins.begin(e);
        if(event===E.BUTTON_PRESS){
            const hit=global.stage.get_event_actor(e);
            if(q.edit&&q.edit.contains(hit))return false;
            this.finishEdit(true);
            if(!hit||!q.face.contains(hit)){this.close();return true;}
        }
        if(event===E.SCROLL){
            const delta=deckStep(q.gesture,e);
            if(delta)this.go(q.index+delta);
            return true;
        }
        if(q.edit){
            if(key===K.KEY_Escape){this.finishEdit(false);return true;}
            if(key===K.KEY_Tab||key===K.KEY_ISO_Left_Tab){
                this.finishEdit(true);q.tiles[q.index*q.cap].grab_key_focus();return true;
            }
            return false;
        }
        if(this.pins.begin(e))return true;
        if(key===null)return false;
        if(key===K.KEY_Escape){this.close();return true;}
        if(key===K.KEY_F2){this.edit();return true;}
        const i=q.tiles.indexOf(global.stage.get_key_focus());
        if(key===K.KEY_Tab||key===K.KEY_ISO_Left_Tab){
            (i>=0?q.name:q.tiles[q.index*q.cap]).grab_key_focus();return true;
        }
        if(key===K.KEY_Page_Up||key===K.KEY_Page_Down){
            this.go(q.index+(key===K.KEY_Page_Up?-1:1));return true;
        }
        if(key===K.KEY_Home||key===K.KEY_End){
            const pos=key===K.KEY_Home?0:q.tiles.length-1;
            this.go(Math.floor(pos/q.cap));q.tiles[pos].grab_key_focus();return true;
        }
        const step=new Map([[K.KEY_Left,-1],[K.KEY_Right,1],[K.KEY_Up,-q.cols],[K.KEY_Down,q.cols]]).get(key);
        if(!step)return false;
        const to=i<0?q.index*q.cap:i+step;
        if(i>=0&&(e.get_state()&M.MOD1_MASK)&&(e.get_state()&M.SHIFT_MASK)){
            if(to>=0&&to<q.tiles.length)
                this.pins.groups.edit({kind:'inside',id:q.tiles[i]._pinId,before:q.tiles.filter((_,k)=>k!==i)[to]?._pinId});
            return true;
        }
        if(to<0){q.name.grab_key_focus();return true;}
        const pos=Math.min(q.tiles.length-1,to);
        this.go(Math.floor(pos/q.cap));q.tiles[pos].grab_key_focus();return true;
    }
}
