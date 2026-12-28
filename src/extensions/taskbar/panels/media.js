import {prefersReducedMotion} from '../ui/accessibility.js';
// The system MPRIS source owns all player connections. Only the Shell needs
// to know the titles and artwork. Nothing about playback goes into the bar pipe.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,press,settle,slide,standard,leave} from '../ui/motion.js';
import {pageStep} from '../ui/wheel.js';

const C=Clutter.ActorAlign.CENTER;
const reduced=()=>prefersReducedMotion();
const clean=s=>String(s??'').slice(0,1024).replace(/[\x00-\x1f\x7f]/g,' ').trim();
const text=(name)=>{
    const t=new St.Label({style_class:'wm-'+name});
    t.clutter_text.set_single_line_mode(true);
    t.clutter_text.ellipsize=Pango.EllipsizeMode.END;
    return t;
};
function sensitive(b,v) {
    b.reactive=b.can_focus=!!v;
    b.opacity=v?255:95;
}

export class PlayerCard {
    static attach(center,plans) {
        const view=center.messages._messageView,menu=center.bridge.status.quickSettings.menu;
        if(!plans?.length||!view?._mediaSource||!view._playerToMessage||
           menu._boxPointer.bin.get_child()!==menu.box)return null;
        return new PlayerCard(center,plans,view,menu);
    }
    constructor(center,plans,view,menu){
        this.center=center;
        this.menu=menu;
        this.view=view;
        this.source=view._mediaSource;
        this.f=center.scale;
        this.plans=plans;
        this.listeners=[];
        this.players=new Map();
        this.hidden=new Map();
        this.active=null;
        this.pending=0;
        this.mode=-1;
        this.revision=0;
        this.stopped=false;
        this.build();
        if(Main.layoutManager.monitors.length>1)this.watchScale();
        this.on(this.source,'player-added',(_s,p)=>this.watch(p));
        this.on(this.source,'player-removed',(_s,p)=>this.drop(p));
        this.on(menu,'open-state-changed',(_m,open)=>{
            if(open)this.sync(true);
            else this.pinned=null;
        });
        this.on(Main.sessionMode,'updated',()=>this.sync(true));
        this.on(menu.box,'notify::height',()=>this.defer());
        this.on(menu._overlay,'notify::visible',()=>this.defer());
        for(const p of this.source.players)this.watch(p);
        this.sync(true);
    }
    on(object,sig,fn){
        const id=object.connect(sig,fn);
        this.listeners.push(()=>object.disconnect(id));
    }
    watchScale(){
        // StIcon may insert an already-cached replacement texture while
        // Mutter is updating stage views, just after layout. Use the same
        // bin and content rectangle for that frame, before it gets painted.
        const seen=new WeakSet();
        const visit=a=>{
            if(seen.has(a))return;
            seen.add(a);
            if(a instanceof St.Icon){
                a.connectObject('child-added',(icon,item)=>{
                    if(!icon.mapped||item.has_allocation()||
                       !(icon.layout_manager instanceof Clutter.BinLayout))return;
                    const box=icon.get_allocation_box();
                    if(!item.has_allocation()&&box.get_width()>0&&box.get_height()>0)
                        icon.layout_manager.allocate(icon,icon.get_theme_node().get_content_box(box));
                },this.card);
            }else a.get_children().forEach(visit);
        };
        visit(this.stack);
        this.on(this.menu._grid,'child-added',(_a,b)=>visit(b));
    }
    build(){
        const menu=this.menu,holder=menu._boxPointer.bin;
        // Keep the real grid and its overlay intact. A sibling above the grid
        // contributes zero height in the absence of a player.
        // Allocate the actual grid first. The media labels can invalidate
        // preferred sizes while moving between displays of different scale.
        this.stack=new St.Widget({layout_manager:new Clutter.BinLayout()});
        this.column=new St.BoxLayout({orientation:Clutter.Orientation.VERTICAL});
        this.spacer=new Clutter.Actor({visible:false});
        this.column.add_child(this.spacer);
        this.stack.add_child(this.column);
        this.slot=new St.Widget({visible:false,x_expand:true,y_expand:true,x_align:Clutter.ActorAlign.START,y_align:Clutter.ActorAlign.START});
        this.card=new St.Widget({style_class:'wm-card',reactive:true});
        this.slot.add_child(this.card);
        this.stack.add_child(this.slot);
        holder.set_child(null);
        this.column.add_child(menu.box);
        holder.set_child(this.stack);

        const f=this.f;
        const surface=this.content=new St.Widget({clip_to_allocation:true});
        const open=this.open=new St.Button({style_class:'wm-open',child:surface,can_focus:true});
        this.card.add_child(open);
        this.logo=new St.Icon({icon_size:16,style_class:'wm-logo'});
        this.sourceName=text('source');
        this.title=text('title');
        this.artist=text('artist');
        this.art=new St.Widget({style_class:'wm-art',clip_to_allocation:true});
        this.fallback=new St.Icon({style_class:'wm-logo'});
        this.image=new St.Widget({visible:false});
        this.mask=new St.Widget({style_class:'wm-corners'});
        for(const a of [this.fallback,this.image,this.mask])this.art.add_child(a);
        for(const a of [this.logo,this.sourceName,this.title,this.artist,this.art])
            surface.add_child(a);
        open.connect('clicked',()=>{
            const p=this.current();
            if(!p)return;
            menu.close();
            p.raise();
        });
        const action=(name,style,fn)=>{
            const icon=new St.Widget({width:16*f,height:16*f,x_align:C,y_align:C,style_class:'wm-glyph wm-'+style});
            const b=new St.Button({child:icon,style_class:'wm-button',can_focus:true,accessible_name:name});
            this.card.add_child(b);
            press(b,icon,b);
            b.connect('clicked',()=>{const p=this.current();if(p&&b.reactive)fn(p);});
            return b;
        };
        this.back=action('上一个播放器','back',()=>this.step(-1));
        this.forward=action('下一个播放器','forward',()=>this.step(1));
        const send=(p,command)=>{
            this.pinned=p;
            p[command]();
        };
        this.prev=action('上一项','previous',p=>send(p,'previous'));
        this.play=action('播放','play',p=>send(p,'playPause'));
        this.next=action('下一项','next',p=>send(p,'next'));
        this.card.connect('scroll-event',(_a,e)=>{
            if(!this.forward.visible)return Clutter.EVENT_PROPAGATE;
            const n=pageStep(this,e);
            if(n)this.step(n);
            return Clutter.EVENT_STOP;
        });
        this.card.connect('captured-event',(_a,e)=>{
            if(e.type()!==Clutter.EventType.KEY_PRESS)return Clutter.EVENT_PROPAGATE;
            const k=e.get_key_symbol();
            if(this.forward.visible&&(k===Clutter.KEY_Page_Up||k===Clutter.KEY_Page_Down)){
                this.step(k===Clutter.KEY_Page_Up?-1:1);
                return Clutter.EVENT_STOP;
            }
            if(![Clutter.KEY_Left,Clutter.KEY_Right].includes(k))return Clutter.EVENT_PROPAGATE;
            const keys=[this.prev,this.play,this.next].filter(b=>b.can_focus);
            const i=keys.indexOf(global.stage.get_key_focus());
            if(i<0)return Clutter.EVENT_PROPAGATE;
            keys[(i+(k===Clutter.KEY_Left?-1:1)+keys.length)%keys.length].grab_key_focus();
            return Clutter.EVENT_STOP;
        });
    }
    watch(p){
        if(this.players.has(p))return;
        const msg=this.view._playerToMessage.get(p);
        const item=msg?.get_parent();
        if(!item)return;
        // Hide the presentation wrapper, never edit the player's notification
        // policy or disconnect GNOME's listeners. The lock screen stays native.
        this.hidden.set(item,item.visible);
        item.connectObject('destroy',()=>this.hidden.delete(item),this.card);
        const update=()=>{
            if(p.status==='Playing'&&this.players.get(p)?.status!=='Playing')this.newest=p;
            if(this.players.has(p))this.players.get(p).status=p.status;
            this.defer();
        };
        // A hidden MediaMessage may already be disposed when the source
        // emits player-removed. Let either object's lifetime end this signal.
        msg.connectObject('notify::visible',()=>this.defer(),this.card);
        const entry={msg,status:p.status,changed:p.connect('changed',update)};
        this.players.set(p,entry);
        if(p.status==='Playing')this.newest=p;
        this.defer();
    }
    drop(p){
        const state=this.players.get(p);
        if(!state)return;
        p.disconnect(state.changed);
        this.players.delete(p);
        if(this.newest===p)this.newest=null;
        if(this.pinned===p)this.pinned=null;
        this.defer();
    }
    defer(){
        if(this.pending||this.stopped)return;
        this.pending=GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
            this.pending=0;
            this.sync();
            return GLib.SOURCE_REMOVE;
        });
    }
    available(){
        return [...this.players.keys()].filter(p=>this.players.get(p).msg.visible&&
            p._playerProxy?.g_name_owner&&p.canPlay&&p.status!=='Stopped');
    }
    current(){
        return !Main.sessionMode.isLocked&&this.menu.isOpen&&this.available().includes(this.active)
            ?this.active:null;
    }
    step(n){
        const all=this.available();
        if(all.length<2)return;
        this.pinned=all[(all.indexOf(this.active)+n+all.length)%all.length];
        this.sync(false,n);
    }
    layout(id){
        if(this.mode===id)return;
        this.mode=id;
        const f=this.f;
        const plan=this.plans[id],[w,h]=plan.size;
        this.spacer.height=(h+plan.gap)*f;
        this.slot.set_size(w*f,h*f);
        this.card.set_size(w*f,h*f);
        const set=(a,v)=>{a.set_position(v[0]*f,v[1]*f);a.set_size(v[2]*f,v[3]*f);};
        set(this.open,[0,0,w,plan.transport[0][1]]);
        this.content.set_size(w*f,plan.transport[0][1]*f);
        set(this.art,plan.cover);
        const edge=plan.cover[2]*f;
        this.fallback.icon_size=plan.cover[2];
        this.fallback.set_size(edge,edge);
        this.mask.set_size(edge,edge);
        this.crop();
        const [left,cy]=plan.header;
        set(this.logo,[left,cy-8,16,16]);
        for(const [i,b] of [this.prev,this.play,this.next].entries())set(b,plan.transport[i]);
        for(const [i,b] of [this.back,this.forward].entries())set(b,plan.sources[i]);
    }
    forgetCover(){
        this.request?.cancel();
        this.request=null;
        if(this.texture){
            this.texture.disconnect(this.loaded);
            this.texture=null;
        }
        this.image.remove_all_transitions();
        this.image.content=null;
        this.image.hide();
    }
    crop(){
        const data=this.image.content;
        if(!data)return;
        const [valid,w,h]=data.get_preferred_size();
        if(!valid||w<=0||h<=0)return;
        const edge=this.plans[this.mode].cover[2]*this.f;
        const k=edge/Math.min(w,h);
        const width=Math.round(w*k),height=Math.round(h*k);
        this.image.set_position(Math.round((edge-width)/2),Math.round((edge-height)/2));
        this.image.set_size(width,height);
    }
    cover(uri,icon){
        this.forgetCover();
        this.fallback.gicon=icon;
        this.fallback.show();
        if(!uri.startsWith('file:///')||uri.length>8192)return;
        const file=Gio.File.new_for_uri(uri);
        if(!file.is_native())return;
        const request=this.request=new Gio.Cancellable();
        // Do not let theme parsing decode the original file on the Shell
        // thread. Obtain a scaled texture from the asynchronous Shell cache.
        file.query_info_async('standard::type,standard::size',Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_LOW,request,(src,res)=>{
                let info;
                try{info=src.query_info_finish(res);}catch{return;}
                if(this.request!==request||info.get_file_type()!==Gio.FileType.REGULAR||
                    !info.get_size()||info.get_size()>16*1024*1024)return;
                const t=St.TextureCache.get_default().load_file_async(file,144,144,this.f,1);
                const ready=()=>{
                    if(!t.content||this.request!==request)return;
                    if(this.texture){
                        t.disconnect(this.loaded);
                        this.texture=null;
                    }
                    this.image.content=t.content;
                    this.crop();
                    this.fallback.hide();
                    this.image.opacity=255;
                    this.image.show();
                    if(this.menu.isOpen&&!reduced()){
                        this.image.opacity=80;
                        move(this.image,{opacity:255,duration:83},settle);
                    }
                };
                if(t.content)ready();
                else {
                    this.texture=t;
                    this.loaded=t.connect('notify::content',ready);
                }
            });
    }
    lines(multi){
        const plan=this.plans[this.mode],f=this.f;
        const [x,y,w]=plan.info;
        const [left,cy]=plan.header;
        const line=(l,x,y,width)=>{
            l.width=width*f;
            const h=l.get_preferred_height(width*f)[1];
            l.set_position(x*f,Math.round(y*f-h/2));
        };
        line(this.sourceName,left+24,cy,multi?210:288);
        const dy=this.mode===1?8:9;
        line(this.title,x,this.artist.visible?y-dy:y,w);
        line(this.artist,x,y+dy,w);
    }
    room(){
        const a=this.menu._boxPointer._sourceActor;
        const m=a?.mapped?Main.layoutManager.findMonitorForActor(a):Main.layoutManager.primaryMonitor;
        const h=Math.max(this.menu.box.get_preferred_height(360*this.f)[1],this.menu.box.mapped?this.menu.box.height:0);
        const space=(m.height-h)/this.f-80;
        return this.plans.findIndex(plan=>plan.size[1]+plan.gap<=space);
    }
    sync(immediate=false,direction=0){
        if(this.stopped)return;
        const locked=Main.sessionMode.isLocked;
        const id=locked?-1:this.room();
        const own=id>=0;
        // MessageViewLayout sums the minimum heights of hidden bins too.
        for(const [item,was] of this.hidden){
            item.visible=own?false:was;
            item.height=own?0:-1;
        }
        if(this.relocated!==own){
            this.relocated=own;
            this.center.updateNotifications();
        }
        const all=own?this.available():[];
        const live=all.find(p=>p.status==='Playing');
        const best=all.includes(this.newest)&&this.newest.status==='Playing'?this.newest:live;
        const old=this.active;
        if(!this.menu.isOpen)this.pinned=null;
        this.active=all.includes(this.pinned)?this.pinned:best??(all.includes(old)?old:all[0])??null;
        const p=this.active;
        if(!p){
            this.dismiss(immediate||locked);
            return;
        }
        const multi=all.length>1;
        const reopening=this.slot.visible&&this.closing;
        const wasVisible=this.slot.visible&&!this.closing;
        this.closing=false;
        this.revision++;
        this.layout(id);
        this.spacer.visible=this.slot.visible=true;
        const playing=p.status==='Playing';
        const identity=clean(p.source.title)||'媒体播放器';
        const title=clean(p.trackTitle)||identity;
        const artists=p._playerProxy.get_cached_property('Metadata')?.deepUnpack()?.['xesam:artist']?.deepUnpack();
        const by=Array.isArray(artists)?clean(artists.join('、')):'';
        const uri=p.trackCoverUrl;
        const contentChanged=p!==old||this.title.text!==title||this.artist.text!==by||uri!==this.uri;
        const flipped=this.playing!==playing;
        this.playing=playing;
        this.play.accessible_name=playing?'暂停':'播放';
        this.play.child.style_class='wm-glyph wm-'+(playing?'pause':'play');
        this.open.accessible_name='打开'+identity+'，'+title+(by?'，'+by:'');
        sensitive(this.open,!!(p.app||p._mprisProxy?.CanRaise));
        this.open.opacity=255;
        sensitive(this.prev,p.canGoPrevious);
        sensitive(this.next,p.canGoNext);
        sensitive(this.play,!playing||p._playerProxy.get_cached_property('CanPause')?.unpack()!==false);
        this.back.visible=this.forward.visible=multi;
        if(contentChanged||identity!==this.sourceName.text){
            this.sourceName.text=identity;
            this.title.text=title;
            this.artist.text=by;
            this.artist.visible=!!by;
            this.uri=uri;
            const icon=p.source.icon??new Gio.ThemedIcon({name:'audio-x-generic'});
            this.logo.gicon=icon;
            // Only local cover files are used. Do not ask a remote server for
            // artwork, or keep an image from the preceding track on screen.
            this.cover(uri,icon);
        }
        this.lines(multi);
        const focus=global.stage.get_key_focus();
        if(focus&&this.card.contains(focus)&&(!focus.visible||!focus.reactive))this.play.grab_key_focus();
        const animate=this.menu.isOpen&&!immediate&&!reduced();
        if(!wasVisible||!animate){
            this.card.remove_all_transitions();
            if(!reopening||!animate)
                this.card.set({opacity:animate?0:255,translation_y:animate?18*this.f:0});
            if(animate)move(this.card,{opacity:255,translation_y:0,duration:250},slide);
        }
        if(contentChanged){
            this.content.remove_all_transitions();
            const shift=animate&&wasVisible;
            this.content.set({opacity:shift?55:255,translation_x:shift?direction*26*this.f:0,
                translation_y:shift&&!direction?9*this.f:0});
            if(shift)move(this.content,{opacity:255,translation_x:0,translation_y:0,duration:250},settle);
        }
        if(flipped&&wasVisible&&animate){
            const glyph=this.play.child;
            glyph.opacity=100;
            move(glyph,{opacity:255,duration:83},standard);
        }
    }
    dismiss(immediate){
        if(!this.slot.visible||this.closing&&!immediate)return;
        const token=++this.revision;
        const clear=()=>{
            if(token!==this.revision||this.stopped)return;
            this.spacer.hide();
            this.slot.hide();
            this.closing=false;
            this.title.text=this.artist.text=this.sourceName.text='';
            this.uri=null;
            this.forgetCover();
            this.fallback.gicon=this.logo.gicon=null;
            this.open.accessible_name='打开播放器';
        };
        if(global.stage.get_key_focus()&&this.card.contains(global.stage.get_key_focus()))
            this.menu.actor.grab_key_focus();
        this.card.remove_all_transitions();
        if(immediate||!this.menu.isOpen||reduced())clear();
        else {
            this.closing=true;
            move(this.card,{opacity:0,translation_y:12*this.f,duration:167,onComplete:clear},leave);
        }
    }
    destroy(){
        this.stopped=true;
        this.forgetCover();
        this.revision++;
        if(this.pending)GLib.source_remove(this.pending);
        this.listeners.forEach(fn=>fn());
        for(const p of this.players.keys())this.drop(p);
        for(const [item,was] of this.hidden){item.visible=was;item.height=-1;}
        this.hidden.clear();
        this.relocated=false;
        this.center.messages._placeholder.visible=this.view.empty;
        this.column.remove_child(this.menu.box);
        this.menu._boxPointer.bin.set_child(this.menu.box);
        this.stack.destroy();
    }
}
