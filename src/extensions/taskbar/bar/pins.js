import {PinGroups} from '../start/pinGroups.js';
import {mosaic} from '../start/folderPanel.js';
import {deckStep} from '../start/startDeck.js';
// The shell owns the drag grab. Only a completed drop changes favorites.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,enter,existing} from '../ui/motion.js';

const E=Clutter.EventType, stop=Clutter.EVENT_STOP, pass=Clutter.EVENT_PROPAGATE;
const factor=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
const favorites=()=>global.settings.get_strv('favorite-apps');
function inside(a,x,y){
    if(!a?.mapped)return false;
    const [l,t]=a.get_transformed_position(),[w,h]=a.get_transformed_size();
    return x>=l&&x<l+w&&y>=t&&y<t+h;
}
function source(a){
    for(let b=a;b;b=b.get_parent())if(b._pinId)return b;
    return null;
}
export class Pinning{
    constructor(bridge){this.bridge=bridge;this.order=[];this.groups=new PinGroups(this);}
    favoritesChanged(){
        if(!this.writing)this.order=[];
        this.bridge.queue();
    }
    write(list){
        this.writing=true;
        try{global.settings.set_strv('favorite-apps',[...new Set(list)]);}
        finally{this.writing=false;}
        this.bridge.queue();
    }
    toggle(id){
        const list=favorites(),on=list.includes(id);
        if(!on&&!this.bridge.getApp(id))return;
        this.order=this.order.filter(v=>v!==id);
        if(!on){
            this.bridge.reveal=id;
            if(this.order.length)this.order.push(id);
        }
        this.write(on?list.filter(v=>v!==id):[...list,id]);
    }
    mark(actor,id,picture){
        actor._pinId=id;
        actor._pinPic=picture;
        picture.set_pivot_point(.5,.5);
    }
    startList(){
        const owner=this.bridge.owner;
        // An explicit empty list is different from a first use.
        const saved=owner.shortcuts.get_user_value('start-pins');
        if(saved)return [...new Set(saved.deep_unpack())];
        const apps=(this.bridge.catalog??[]).map(a=>a.get_id());
        // On Ubuntu the existing Firefox launcher belongs to Snap.
        const defaults=owner.startDefaults.map(id=>id==='firefox.desktop'&&!apps.includes(id)
            ?'firefox_firefox.desktop':id);
        return [...new Set([...defaults.filter(id=>apps.includes(id)),...apps])].slice(0,18);
    }
    startLabel(id){
        return this.startList().includes(id)?'从开始菜单取消固定':'固定到开始菜单';
    }
    setStart(list){
        const clean=[...new Set(list)];
        this.bridge.owner.shortcuts.set_strv('start-pins',clean);
    }
    toggleStart(id){
        const list=this.startList();
        if(list.includes(id))this.groups.edit({kind:'unpin',id});
        else if(this.bridge.catalogIndex?.has(id))this.setStart([...list,id]);
    }
    arrangeStart(id,before){
        this.groups.edit({kind:'move',id,before});
    }
    sortStart(labels){
        // Re-read on activation, keep each folder together, and never drop an
        // application just because its launcher is temporarily unavailable.
        const collator=new Intl.Collator('zh-Hans-CN-u-co-pinyin',{numeric:true,sensitivity:'base'});
        const name=t=>t.apps.length>1 ? t.name||'文件夹' :
            labels.get(t.id)||this.bridge.getApp(t.id)?.get_name()||t.id;
        const tiles=this.groups.read();
        tiles.sort((a,b)=>collator.compare(name(a),name(b)));
        this.setStart(tiles.flatMap(t=>t.apps));
    }
    menu(session,id,x,y){
        if(!session)return;
        this.dismiss();
        const f=factor(),pinned=favorites().includes(id),start=this.startList();
        const box=new St.BoxLayout({style_class:'flow-power win-pin-menu',reactive:true,orientation:Clutter.Orientation.VERTICAL});
        const action=(label,icon,run)=>{
            const row=new St.BoxLayout({style_class:'flow-power-row'});
            row.add_child(new St.Icon({icon_name:icon,icon_size:16}));
            row.add_child(new St.Label({text:label,y_align:Clutter.ActorAlign.CENTER}));
            const b=new St.Button({style_class:'flow-power-item',child:row,accessible_name:label,
                reactive:true,can_focus:true,track_hover:true});
            box.add_child(b);
            b.connect('clicked',()=>{this.dismiss();run();});
            return b;
        };
        const tiles=this.groups.read();
        const folder=tiles.find(t=>t.id===id&&t.apps.length>1);
        const parent=tiles.find(t=>t.id!==id&&t.apps.includes(id));
        let home,button;
        if(folder){
            home=action('重命名','document-edit-symbolic',()=>session.folders.open(id,true));
            if(tiles[0]!==folder)action('移到最前面','go-top-symbolic',()=>this.arrangeStart(id,tiles[0].id));
            action('解散文件夹','folder-open-symbolic',()=>this.groups.edit({kind:'separate',id}));
        }else{
            if(parent){
                home=action('从文件夹移出','go-up-symbolic',()=>{
                    session.folders.close(true);
                    this.arrangeStart(id,tiles[tiles.indexOf(parent)+1]?.id);
                });
            }
            const pin=action(this.startLabel(id),start.includes(id)?'list-remove-symbolic':'list-add-symbolic',()=>this.toggleStart(id));
            home??=pin;
            if(!parent&&start.includes(id)&&tiles[0]?.id!==id)
                action('移到最前面','go-top-symbolic',()=>this.arrangeStart(id,tiles[0]?.id));
            button=action(pinned?'从任务栏取消固定':'固定到任务栏',
                pinned?'list-remove-symbolic':'list-add-symbolic',()=>this.toggle(id));
        }
        if(session.page()==='favorites'&&!parent&&tiles.length>1){
            const labels=new Map(session.deck.tiles().map(b=>[b._pinId,b.accessible_name]));
            action('按名称排序','view-sort-ascending-symbolic',()=>this.sortStart(labels));
        }
        session.layer.add_child(box);
        const m=session.m,[,w]=box.get_preferred_width(-1),[,h]=box.get_preferred_height(w);
        box.set_position(Math.round(Math.max(m.x+6,Math.min(x,m.x+m.width-w-6))),
                         Math.round(Math.max(m.y+6,Math.min(y,m.y+m.height-60*f-h))));
        this.popup={box,button,home,session,id,prior:global.stage.get_key_focus()};
        box.translation_y=20*f;
        move(box,{translation_y:0,duration:250},enter);
        home.grab_key_focus();
    }
    dismiss(){
        const p=this.popup;
        if(!p)return;
        this.popup=null;
        p.box.destroy();
        if(this.bridge.owner._session===p.session){
            const q=p.session.folders?.current;
            const prior=(q?.tiles??p.session.deck?.tiles())?.find(b=>b===p.prior&&b.mapped&&b.reactive);
            (prior??q?.face??p.session.entry).grab_key_focus();
        }
    }
    wheel(item,e){
        // Mutter emits both discrete and smooth representations of the
        // same action. The emulated event is different on wheels and pads.
        if(e.get_flags()&Clutter.EventFlags.FLAG_POINTER_EMULATED)return stop;
        const dir=e.get_scroll_direction(),D=Clutter.ScrollDirection;
        let delta=0;
        if(dir===D.SMOOTH){
            const [x,y]=e.get_scroll_delta(),v=Math.abs(x)>Math.abs(y)?x:y;
            const now=GLib.get_monotonic_time();
            if(now-(item.at??0)>230000||v*item.distance<0)item.distance=0;
            item.at=now;
            item.distance=(item.distance??0)+v;
            delta=Math.trunc(item.distance);
            item.distance-=delta;
        }else delta=(dir===D.DOWN||dir===D.RIGHT)?1:-1;
        if(!delta)return stop;
        this.bridge.thumbnails.hide(true);
        if(item.limit){
            this.bridge.send({type:'scroll',monitor:item.monitor.index,delta});
        }else if(!this.drag){
            // With no overflow the wheel can still switch a grouped icon's windows.
            const id=source(global.stage.get_event_actor(e))?._pinId;
            const wins=item.nodes.get(id)?.windows??[];
            if(wins.length>1){
                const current=wins.findIndex(s=>this.bridge.handles.get(s)?.has_focus());
                const target=current<0?0:(current+Math.sign(delta)+wins.length)%wins.length;
                const win=this.bridge.handles.get(wins[target]);
                if(win)Main.activateWindow(win);
            }
        }
        return stop;
    }
    begin(e,item=null){
        const type=e.type();
        if(type===E.SCROLL&&item)return this.wheel(item,e);
        if(this.popup){
            if(type===E.KEY_PRESS&&e.get_key_symbol()===Clutter.KEY_Escape){this.dismiss();return stop;}
            if(type===E.SCROLL){this.dismiss();return stop;}
            if(type===E.KEY_PRESS){
                const k=e.get_key_symbol(),children=this.popup.box.get_children();
                const ix=children.indexOf(global.stage.get_key_focus());
                if([Clutter.KEY_Up,Clutter.KEY_Down,Clutter.KEY_Tab,Clutter.KEY_ISO_Left_Tab].includes(k)){
                    const dir=k===Clutter.KEY_Up||k===Clutter.KEY_ISO_Left_Tab||
                        k===Clutter.KEY_Tab&&(e.get_state()&Clutter.ModifierType.SHIFT_MASK)?-1:1;
                    children[(ix+dir+children.length)%children.length].grab_key_focus();
                    return stop;
                }
                if(k===Clutter.KEY_Home||k===Clutter.KEY_End){
                    children[k===Clutter.KEY_Home?0:children.length-1].grab_key_focus();
                    return stop;
                }
            }
            if(type!==E.BUTTON_PRESS)return pass;
            const actor=global.stage.get_event_actor(e);
            if(actor&&this.popup.box.contains(actor))return pass;
            this.dismiss();
            if(e.get_button()!==3)return stop;
        }
        if(!item&&type===E.KEY_PRESS&&!this.drag&&!this.popup){
            const a=source(global.stage.get_key_focus());
            const key=e.get_key_symbol();
            if(a&&(key===Clutter.KEY_Menu||(key===Clutter.KEY_F10&&e.get_state()&Clutter.ModifierType.SHIFT_MASK))){
                const [x,y]=a.get_transformed_position();
                this.menu(this.bridge.owner._session,a._pinId,x+a.width/2,y+a.height/2);
                return stop;
            }
        }
        if(type!==E.BUTTON_PRESS||this.drag)return pass;
        const b=source(global.stage.get_event_actor(e));
        if(!b||!b.reactive)return pass;
        const [x,y]=e.get_coords();
        if(!item&&e.get_button()===3){
            this.menu(this.bridge.owner._session,b._pinId,x,y);
            return stop;
        }
        if(e.get_button()!==1)return pass;
        this.bridge.thumbnails.hide(true);
        const d={x,y,item,id:b._pinId,b,pic:b._pinPic,page:this.bridge.owner._session?.deck?.index};
        if(!item){
            d.group=b._group;
            d.inside=b._parentGroup?this.bridge.owner._session?.folders.current:null;
            d.innerPage=d.inside?.index;
        }
        this.drag=d;
        d.removed=b.connect('destroy',()=>{d.removed=0;d.b=null;d.pic=null;});
        d.layer=new St.Widget({width:global.stage.width,height:global.stage.height,reactive:true});
        Main.uiGroup.add_child(d.layer);
        d.layer.connect('captured-event',(_a,ev)=>this.track(ev));
        d.grab=Main.pushModal(d.layer,{actionMode:Shell.ActionMode.POPUP});
        d.timeout=GLib.timeout_add(GLib.PRIORITY_DEFAULT,20000,()=>{
            d.timeout=0;this.finish(false);return GLib.SOURCE_REMOVE;
        });
        // Keep the press visible for its full 167 ms even on a quick tap.
        d.down=true;
        move(d.pic,{scale_x:.88,scale_y:.88,translation_y:1.3*factor(),duration:167,onStopped:finished=>{
            d.down=false;
            if(finished&&d.release&&d.pic?.mapped)d.release();
        }},enter);
        return stop;
    }
    position(x,y){
        const f=factor();
        for(const item of this.bridge.monitors.values()){
            if(!inside(item.bar,x,y))continue;
            const nodes=[...item.nodes.values()].filter(n=>n.windows).sort((a,b)=>a.pos-b.pos);
            const first=nodes[0]?.pos??(item.nodes.get('view')??item.nodes.get('start')).pos+48;
            const px=(x-item.bar.x)/f;
            const index=Math.max(0,Math.min(nodes.length,Math.floor((px-first+27)/48)));
            const edge=px<first+7&&item.offset>0?-1:
                px>first+nodes.length*48-12&&item.offset<item.limit?1:0;
            return {item,edge,before:item.order[item.offset+index],x:item.bar.x+(first-3+48*index)*f,y:item.bar.y+14*f};
        }
        return null;
    }
    homeZone(d,x,y){
        const s=this.bridge.owner._session;
        if(d.item||!s||s.page()!=='favorites')return null;
        const q=d.inside;
        if(q&&!d.outside&&!inside(q.face,x,y)){
            d.outside=true;
            q.wrap.hide();
            // A subsequent drop targets the revealed top-level grid.
            // Keep the child actors alive so Escape can undo the whole drag.
            this.preview(d,null);
        }
        const inner=!!q&&!d.outside;
        const clip=inner?q.clip:s.deck.clip;
        if(!inside(clip,x,y)){
            if(q&&d.outside&&inside(s.card,x,y)){
                const row=s.deck.tiles(),i=row.findIndex(t=>t._pinId===q.id);
                if(i!==-1){
                    const b=row[i],[l,t]=b.get_transformed_position();
                    return {home:true,s,old:-1,target:i+1,before:row[i+1]?._pinId,after:true,
                        x:l+b.width-2*s.factor,y:t+20*s.factor,width:3*s.factor,height:42*s.factor};
                }
            }
            return null;
        }
        const tiles=inner?q.tiles:s.deck.tiles();
        if(!tiles.length)return null;
        const f=s.factor,deck=inner?q:s.deck;
        const [sx,sy]=clip.get_transformed_position();
        const gx=sx,gy=sy-deck.index*deck.step;
        const w=inner?q.pitch:s.deck.cell,h=inner?86*f:s.deck.pitch,columns=inner?q.cols:s.columns;
        const rows=Math.ceil(tiles.length/columns);
        const edge=y<sy+15*f&&deck.index>0?-1:
            y>sy+clip.height-20*f&&deck.index+1<deck.pages?1:0;
        if(y>gy+rows*h+8*f&&!edge&&!d.outside)return null;
        const row=Math.min(rows-1,Math.max(0,Math.floor((y-gy)/h)));
        const col=Math.min(columns-1,Math.max(0,Math.floor((x-gx)/w)));
        const old=tiles.findIndex(b=>b._pinId===d.id);
        const rest=tiles.filter(b=>b._pinId!==d.id);
        const target=Math.min(row*columns+col,rest.length);
        const at=index=>[(index%columns)*w,Math.floor(index/columns)*h];
        const [dx,dy]=at(target),hit=tiles[row*columns+col];
        const join=!inner&&!edge&&!d.group&&hit&&hit._pinId!==d.id&&hit._pinId!==q?.id&&
            Math.abs(x-gx-col*w-w/2)<=22*f&&Math.abs(y-gy-row*h-25*f)<=19*f;
        const zone={home:true,inner,tiles,old,rest,target,before:rest[target]?._pinId,at,edge,s,
            x:Math.round(gx+dx),y:Math.round(gy+dy),width:w,height:h-4*f};
        if(join){
            zone.candidate=hit._pinId;
            zone.x=Math.round(gx+col*w+w/2-23*f);zone.y=Math.round(gy+row*h+2*f);
            zone.width=zone.height=46*f;
        }
        return zone;
    }
    indicate(d,zone){
        const target=zone?.candidate??null;
        if(target===d.hover)return;
        if(d.joinTime)GLib.source_remove(d.joinTime);
        d.hover=target;d.joinTime=0;d.join=null;
        if(d.sample){d.sample.destroy();d.sample=null;}
        if(d.ghost){
            d.ghost.opacity=target?164:224;
            move(d.ghost,{scale_x:target?.8:1,scale_y:target?.8:1,duration:167},existing);
        }
        if(!target)return;
        d.joinTime=GLib.timeout_add(GLib.PRIORITY_DEFAULT,380,()=>{
            d.joinTime=0;
            if(this.drag!==d||d.hover!==target)return GLib.SOURCE_REMOVE;
            const spot=this.homeZone(d,d.lastX,d.lastY);
            if(spot?.candidate!==target)return GLib.SOURCE_REMOVE;
            const b=spot.tiles.find(t=>t._pinId===target);
            const apps=b._group?.apps??[this.bridge.getApp(target)];
            const src=this.bridge.getApp(d.id);
            if(!src||!apps[0])return GLib.SOURCE_REMOVE;
            const f=spot.s.factor;
            d.join=target;
            d.marker.style_class='fp-merge';
            const preview=mosaic({apps:[...apps.slice(0,3),src]},f,spot.s.m);
            preview.set_position(spot.x+7*f,spot.y+7*f);preview.set_pivot_point(.5,.5);
            preview.set_scale(0,0);
            d.sample=preview;d.layer.add_child(preview);
            move(preview,{scale_x:1,scale_y:1,duration:167},enter);
            d.ghost.opacity=0;
            return GLib.SOURCE_REMOVE;
        });
    }
    preview(d,zone){
        const target=zone?.home&&!zone.after&&!zone.candidate?zone.target:-1;
        if(d.preview===target&&d.surface===zone?.inner)return;
        d.surface=zone?.inner;
        d.preview=target;
        if(target===-1){
            for(const b of d.shifted??[])if(b.get_parent()){
                b.opacity=255;
                move(b,{translation_x:0,translation_y:0,duration:250},existing);
            }
            d.shifted=[];
            return;
        }
        const {tiles,at,old}=zone;
        d.shifted=tiles;
        for(const [i,b] of tiles.entries()){
            const ix=i-(old>=0&&i>old?1:0);
            const dest=i===old?i:ix+(ix>=target?1:0);
            const [x,y]=at(i),[xx,yy]=at(dest);
            b.opacity=i===old?0:255;
            move(b,{translation_x:xx-x,translation_y:yy-y,duration:250},existing);
        }
    }
    update(d,x,y){
        const f=factor(),zone=this.homeZone(d,x,y)??(d.group?null:this.position(x,y));
        this.indicate(d,zone);
        this.preview(d,zone);
        d.ghost.set_position(Math.round(x-16*f),Math.round(y-16*f));
        d.marker.visible=!!zone;
        if(zone){
            d.marker.style_class=zone.candidate?(d.join?'fp-merge':'fp-pending'):zone.home?'win-start-drop':'win-tray-marker';
            d.marker.set_size(zone.width??3*f,zone.height??24*f);
            d.marker.set_position(zone.x,zone.y);
        }
        // A stationary hold turns one page. Don't restart the timer
        // on small movements and give the user time to drop after a turn.
        d.lastX=x;d.lastY=y;
        const token=zone?.edge?(zone.inner?'inner':zone.home?'page':'bar'+zone.item.monitor.index)+':'+zone.edge:null;
        if(d.edgeTimer&&d.edge===token)return;
        const repeat=token===d.edge;
        d.edge=token;
        if(d.edgeTimer)GLib.source_remove(d.edgeTimer);
        d.edgeTimer=0;
        if(zone?.edge)d.edgeTimer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,zone.home?(repeat?850:420):330,()=>{
            d.edgeTimer=0;
            if(this.drag===d){
                if(zone.inner){
                    if(!zone.s.folders.go(d.inside.index+zone.edge))return GLib.SOURCE_REMOVE;
                }else if(zone.home){
                    if(!zone.s.deck.go(zone.s.deck.index+zone.edge))return GLib.SOURCE_REMOVE;
                }else this.bridge.send({type:'scroll',monitor:zone.item.monitor.index,delta:zone.edge});
                this.update(d,d.lastX,d.lastY);
            }
            return GLib.SOURCE_REMOVE;
        });
    }
    track(e){
        const d=this.drag;
        if(!d)return pass;
        if(e.type()===E.KEY_PRESS&&e.get_key_symbol()===Clutter.KEY_Escape){this.finish(false);return stop;}
        if(e.type()===E.SCROLL){
            const [x,y]=e.get_coords(),s=this.bridge.owner._session;
            if(d.ghost&&d.inside&&!d.outside){
                const delta=deckStep(d,e);
                if(delta&&s.folders.go(d.inside.index+delta))this.update(d,x,y);
                return stop;
            }
            if(d.ghost&&!d.item&&s?.page()==='favorites'&&inside(s.deck.clip,x,y)){
                const delta=deckStep(d,e);
                if(delta&&s.deck.go(s.deck.index+delta))this.update(d,x,y);
                return stop;
            }
            const zone=this.position(x,y);
            if(zone&&d.ghost)this.wheel(zone.item,e);
            return stop;
        }
        if(e.type()!==E.MOTION&&e.type()!==E.BUTTON_RELEASE)return pass;
        const [x,y]=e.get_coords(),f=factor();
        if(e.type()===E.BUTTON_RELEASE){
            if(e.get_button()!==1)return stop;
            const dy=d.y-y;
            if(d.item&&d.ghost&&dy>=36*f&&Math.abs(x-d.x)<Math.min(66*f,.85*dy)){
                this.finish(false);
                const node=d.item.nodes.get(d.id);
                if(node?.windows)this.bridge.showMenu(d.item,d.id,node.windows,node.pinned);
            }else this.finish(true,x,y);
            return stop;
        }
        if(!d.ghost&&Math.hypot(x-d.x,y-d.y)<6*f)return stop;
        if(!d.ghost){
            const app=this.bridge.getApp(d.id);
            if(!app&&!d.group){this.finish(false);return stop;}
            d.ghost=d.group?mosaic(d.group,f,this.bridge.owner._session.m):app.create_icon_texture(32);
            d.ghost.set_size(32*f,32*f);
            d.ghost.set_pivot_point(.5,.5);
            d.ghost.opacity=224;
            d.marker=new St.Widget({style_class:'win-tray-marker',width:3*f,height:24*f});
            d.layer.add_child(d.marker);
            d.layer.add_child(d.ghost);
            if(d.pic)d.pic.opacity=120;
        }
        this.update(d,x,y);
        return stop;
    }
    finish(commit,x=0,y=0){
        const d=this.drag;
        if(!d)return;
        this.drag=null;
        for(const key of ['timeout','edgeTimer','joinTime'])if(d[key])GLib.source_remove(d[key]);
        if(d.removed)d.b.disconnect(d.removed);
        if(d.grab)Main.popModal(d.grab);
        const deck=this.bridge.owner._session?.deck;
        if(!commit&&!d.item&&deck&&d.page!=null)deck.go(d.page);
        const home=commit&&d.ghost?this.homeZone(d,x,y):null;
        this.preview(d,null);
        const session=this.bridge.owner._session;
        if(d.inside){
            if(home&&!home.inner)session.folders.close(true);
            else{
                d.inside.wrap.show();
                if(!commit)session?.folders.go(d.innerPage,true);
            }
        }
        d.layer.destroy();
        if(d.pic&&!(d.inside&&home&&!home.inner)){
            d.pic.opacity=255;
            d.release=()=>move(d.pic,{scale_x:1,scale_y:1,translation_y:0,duration:167},existing);
            if(!d.down||d.ghost)d.release();
        }
        if(commit&&!d.ghost&&inside(d.b,x,y))d.b.emit('clicked',1);
        if(home&&d.join&&home.candidate===d.join){
            this.groups.edit({kind:'join',id:d.id,target:d.join});
        }else if(home&&home.old!==home.target&&(d.group||this.bridge.catalogIndex?.has(d.id))){
            if(home.inner)this.groups.edit({kind:'inside',id:d.id,before:home.before});
            else this.arrangeStart(d.id,home.before);
        }
        const zone=commit&&d.ghost&&!d.group?this.position(x,y):null;
        if(zone&&(!d.item?this.bridge.getApp(d.id):d.item.order.includes(d.id))){
            const {item,before}=zone;
            const list=favorites(),pinned=!d.item||list.includes(d.id);
            const order=item.order.slice();
            if(before!==d.id){
                if(order.includes(d.id))order.splice(order.indexOf(d.id),1);
                order.splice(before?order.indexOf(before):order.length,0,d.id);
            }
            this.order=order;
            this.bridge.reveal=d.id;
            if(pinned){
                const known=new Set([...list,d.id]);
                this.write([...order.filter(id=>known.has(id)),...list.filter(id=>!order.includes(id))]);
            }else this.bridge.queue();
            if(!d.item)this.bridge.owner.close();
        }
        this.bridge.refreshMenu();
    }
}
