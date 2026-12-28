// Session-scoped virtual desktop pins. Let Mutter own the real workspaces
// and transient dialogs. The taskbar worker never receives application IDs
// for these commands, titles or desktop names.
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,standard,settle,slide,easeIn} from '../ui/motion.js';
import {quiet} from '../bar/taskCycle.js';
import {pageStep} from '../ui/wheel.js';

const K=Clutter,E=K.EventType,stop=K.EVENT_STOP;
const wm=global.workspace_manager;
const live=w=>!!w?.get_compositor_private()?.get_parent();
const desk=ws=>ws&&ws.index()>=0&&wm.get_workspace_by_index(ws.index())===ws;
function allowed(w){
    return live(w)&&!w.skip_taskbar&&w.get_window_type()===Meta.WindowType.NORMAL&&
        !w.is_attached_dialog()&&!w.is_always_on_all_workspaces()&&
        (!Meta.prefs_get_workspaces_only_on_primary()||w.get_monitor()===Main.layoutManager.primaryIndex);
}
function later(s,k,ms,fn){
    cancel(s,k);
    s[k]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        s[k]=0;fn();return GLib.SOURCE_REMOVE;
    });
}
function cancel(s,k){if(s[k])GLib.source_remove(s[k]);s[k]=0;}
const windows=()=>global.get_window_actors().map(a=>a.meta_window).filter(allowed);
class DesktopPins {
    constructor(sw){
        this.sw=sw;
        this.tracker=sw.owner.bridge.tracker;
        this.apps=new Set();
        this.except=new WeakSet();
        this.owned=new Map();
        // Only look for new windows when at least one actual app is pinned.
        this.map=global.window_manager.connect_after('map',(_m,a)=>{
            if(!this.apps.size)return;
            this.inherit(a.meta_window);
            this.scanLater();
        });
        this.changed=this.tracker.connect('tracked-windows-changed',()=>this.scanLater());
    }
    app(w){
        const app=this.sw.owner.bridge.appForWindow(w);
        if(!app||app.is_window_backed())return null;
        return app.get_id()||null;
    }
    scanLater(){
        if(!this.apps.size||this.scan)return;
        later(this,'scan',84,()=>{
            for(const w of windows())this.inherit(w);
        });
    }
    inherit(w){
        if(!allowed(w)||this.except.has(w)||w.is_on_all_workspaces())return;
        const app=this.app(w);
        if(this.apps.has(app))this.pin(w,app);
    }
    pin(w,app=null){
        if(!allowed(w)||w.is_on_all_workspaces())return;
        const from=w.get_workspace();
        if(from)this.sw.keep(from);
        w.stick();
        if(!w.is_on_all_workspaces())return;
        const entry={from,app,signals:[]};
        this.owned.set(w,entry);
        entry.signals.push(w.connect('unmanaged',()=>this.forget(w)));
        entry.signals.push(w.connect('notify::on-all-workspaces',()=>{
            if(w.is_on_all_workspaces())return;
            this.forget(w);
            if(this.apps.has(this.app(w)))this.except.add(w);
        }));
    }
    forget(w){
        const record=this.owned.get(w);
        if(!record)return;
        this.owned.delete(w);
        for(const id of record.signals)w.disconnect(id);
    }
    unpin(w,dest){
        this.forget(w);
        if(!allowed(w)||!w.is_on_all_workspaces())return;
        w.unstick();
        if(!w.is_on_all_workspaces()&&desk(dest)&&w.get_workspace()!==dest)
            w.change_workspace(dest);
    }
    single(w,ws){
        if(!allowed(w))return;
        const app=this.app(w);
        if(w.is_on_all_workspaces()){
            if(this.apps.has(app))this.except.add(w);
            this.unpin(w,ws);
        }else{
            this.except.delete(w);
            this.pin(w,this.apps.has(app)?app:null);
        }
    }
    all(w){
        const app=this.app(w);
        if(!app||!allowed(w))return;
        if(this.apps.has(app)){
            this.apps.delete(app);
            // Restore only the pins acquired by this app-wide operation.
            // A pre-existing manual pin is an independent choice.
            for(const [win,record] of this.owned){
                if(record.app===app)this.unpin(win,record.from);
            }
        }else{
            this.apps.add(app);
            for(const win of windows()){
                if(this.app(win)!==app)continue;
                this.except.delete(win);
                this.pin(win,app);
            }
        }
    }
    destroy(){
        global.window_manager.disconnect(this.map);
        this.tracker.disconnect(this.changed);
        cancel(this,'scan');
        this.apps.clear();
        for(const [w,entry] of this.owned)this.unpin(w,entry.from);
    }
}

// Win+Tab already owns a modal grab. Stay inside its stage subtree so
// dismissing a second-level menu never hands a click to the wrong window.
const labels=['靠左贴靠','靠右贴靠','移动到','在所有桌面上显示此窗口','在所有桌面上显示此应用的窗口','关闭'];
const directory=Gio.File.new_for_uri(import.meta.url).get_parent();
const style=()=>St.ThemeContext.get_for_stage(global.stage).get_theme();

function text(value,cls='va-label',attrs={}){
    const l=new St.Label({text:value,style_class:cls,...attrs});
    l.clutter_text.set_single_line_mode(true);
    l.clutter_text.ellipsize=Pango.EllipsizeMode.END;
    return l;
}
function reveal(a,dx,dy,ms){
    if(quiet())return;
    a.opacity=0;
    a.translation_x=dx;
    a.translation_y=dy;
    move(a,{opacity:255,translation_x:0,translation_y:0,duration:ms},slide);
}
function retire(a,now){
    if(!a)return;
    if(now||quiet()){a.destroy();return;}
    a.reactive=false;
    for(const child of a.get_children())child.reactive=false;
    move(a,{opacity:0,duration:83,onComplete:()=>a.destroy()},easeIn);
}
export class ViewActions{
    constructor(sw){
        this.sw=sw;
        this.bridge=sw.owner.bridge;
        this.pins=new DesktopPins(sw);
        this.preferences=new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
        this.style=directory.get_child('viewActions.css');
        style().load_stylesheet(this.style);
    }
    open(s,i,x,y,keys=false){
        const item=s.tiles[i];
        if(s!==this.sw.session||!s.overview||!s.layout||!item?.tile?.visible||item.group||!live(item.win)||s.edit||s.menu||s.press||s.pressed)return;
        this.close(s,true);
        cancel(s,'previewTime');
        this.sw.strip.focus(s,s.cursor,false);
        this.sw.select(i);
        this.sw.hover(s,-1);
        const w=item.win,app=this.pins.app(w);
        const can=allowed(w);
        const shared=w.is_on_all_workspaces();
        const destinations=s.desks.filter(ws=>ws!==w.get_workspace()&&desk(ws));
        destinations.push(null);
        const names=destinations.map(ws=>this.sw.strip.name(ws));
        const active=[this.bridge.snapping.canPlaceHalf(w,0),this.bridge.snapping.canPlaceHalf(w,1),
            can&&!shared,can,can&&!!app,w.can_close()];
        const marked=[false,false,false,shared,!!app&&this.pins.apps.has(app),false];
        const u=s.actions={serial:++this.sw.serial,item,i,keys,destinations,names,active,marked,pending:[]};
        const {area:a,f}=s;
        // Use Pango metrics in the actual Shell theme (including user scaling).
        // St sizes expressed in px ignore the desktop's text scale.
        u.size=Math.round(14*Math.max(.85,Math.min(2,this.preferences.get_double('text-scaling-factor'))));
        u.font='font-size:'+u.size+'px;';
        const probe=text(labels[4],'va-label',{opacity:0,style:u.font});
        s.root.add_child(probe);
        const fontHeight=Math.ceil(probe.get_preferred_height(-1)[1]/f);
        const caption=Math.ceil(probe.get_preferred_width(-1)[1]/f);
        let destination=0;
        for(const name of names){
            probe.text=name;
            destination=Math.max(destination,Math.ceil(probe.get_preferred_width(-1)[1]/f));
        }
        probe.destroy();
        this.bridge.send({type:'switcher',viewMenu:true,serial:u.serial,
            width:Math.floor(a.width/f),height:Math.floor(a.height/f),
            x:Math.round((x-a.x)/f),y:Math.round((y-a.y)/f),items:names.length,caption,fontHeight,destination});
        later(u,'deadline',620,()=>this.close(s,true));
    }
    receive(s,data){
        const u=s?.actions;
        if(!u||s!==this.sw.session||u.serial!==data.serial||!live(u.item.win))return;
        cancel(u,'deadline');
        u.g=data.viewMenu;
        u.main=this.panel(s,u,false);
        reveal(u.main.actor,0,(u.g.up?10:-10)*s.f,167);
        if(u.keys)this.step(s,u,u.main,1);
        for(const key of u.pending){
            if(s.actions===u)this.key(s,u,key);
        }
        u.pending.length=0;
    }
    panel(s,u,child){
        const g=u.g,f=s.f,box=child?g.sub:g.box;
        const [x,y,w,h]=box;
        const actor=new St.Widget({style_class:'va-panel',reactive:true,
            x:s.area.x+x*f,y:s.area.y+y*f,width:w*f,height:h*f});
        s.root.add_child(actor);
        const mark=new St.Widget({style_class:'va-mark',x:4*f,width:(w-8)*f,height:(g.row-4)*f,opacity:0});
        actor.add_child(mark);
        const p={actor,mark,child,w,h,index:-1,first:0,opts:[],labels:child?u.names:labels};
        // Reuse rows on large workspace lists. Hover timers do not hold a
        // reference to the previous entry after the list has scrolled.
        for(let i=0;i<(child?g.visible:labels.length);i++){
            const y=(2+i*g.row)*f;
            const b=new St.Button({reactive:true,can_focus:true,style_class:'va-hit',
                width:w*f,height:g.row*f,x:0,y});
            const enabled=child||u.active[i];
            const line=new St.Widget({width:w*f,height:g.row*f,opacity:enabled?255:96});
            b.child=line;
            const name=p.labels[i];
            const h=info=>Math.floor((g.row*f-info.get_preferred_height(-1)[1])/2);
            const label=text(name,'va-label',{style:u.font,x:43*f,width:Math.max(1,w-(child?56:i===5?58+4*u.size:71))*f});
            line.add_child(label);
            const checked=!child&&u.marked[i];
            if(checked||!child&&i===2){
                const ico=new St.Icon({icon_name:checked?'object-select-symbolic':'go-next-symbolic',
                    style_class:'va-symbol',icon_size:checked?15:12,
                    x:(checked?13:w-27)*f,y:Math.round((g.row-(checked?15:12))*f/2)});
                line.add_child(ico);
            }
            actor.add_child(b);
            label.y=h(label);
            if(!child&&i===5){
                const hint=text('Delete','va-hint',{style:'font-size:'+Math.round(u.size*6/7)+'px;'});
                line.add_child(hint);
                hint.x=w*f-16*f-hint.get_preferred_width(-1)[1];
                hint.y=h(hint);
            }
            b.accessible_name=name+(checked?'，已选中':'');
            b.reactive=enabled;
            b.can_focus=enabled;
            b.connect('clicked',()=>{
                if(s.actions===u&&(p===u.main||p===u.sub))this.activate(s,u,p,p.first+i);
            });
            p.opts.push({b,label});
        }
        if(child&&p.labels.length>p.opts.length){
            p.rail=new St.Widget({style_class:'va-scroll',x:(w-5)*f,y:4*f,width:3*f,
                height:Math.max(15*f,Math.round((h-8)*f*p.opts.length/p.labels.length))});
            actor.add_child(p.rail);
        }
        return p;
    }
    child(s,u,keys){
        cancel(u,'openTimer');cancel(u,'hideTimer');
        if(!u.active[2])return;
        this.select(s,u,u.main,2);
        if(!u.sub){
            u.sub=this.panel(s,u,true);
            if(u.g.stacked)u.main.actor.hide();
            reveal(u.sub.actor,(u.g.left?10:-10)*s.f,0,167);
        }
        if(keys)this.select(s,u,u.sub,0);
    }
    back(s,u,now=false){
        cancel(u,'hideTimer');cancel(u,'openTimer');
        if(!u.sub)return;
        retire(u.sub.actor,now);
        u.sub=null;
        u.main.actor.show();
        if(u.main.index===2)u.main.opts[2].b.grab_key_focus();
    }
    offset(s,u,p,start){
        const n=Math.max(0,Math.min(start,p.labels.length-p.opts.length));
        if(n===p.first)return;
        p.first=n;
        for(const [i,row] of p.opts.entries()){
            row.label.text=p.labels[n+i];row.b.accessible_name=row.label.text;
        }
        if(p.rail){
            const y=4*s.f+Math.round((p.actor.height-8*s.f-p.rail.height)*n/(p.labels.length-p.opts.length));
            if(quiet())p.rail.y=y;
            else move(p.rail,{y,duration:167},settle);
        }
    }
    select(s,u,p,index){
        if(!p||index<0||index>=p.labels.length||!p.child&&!u.active[index])return;
        if(index<p.first)this.offset(s,u,p,index);
        if(index>=p.first+p.opts.length)this.offset(s,u,p,index-p.opts.length+1);
        const old=p.index;
        p.index=index;
        const pos=index-p.first;
        const y=(4+pos*u.g.row)*s.f;
        const mark=p.mark;
        if(quiet()){mark.y=y;mark.opacity=255;}
        else if(old<0||Math.abs(old-index)>2){
            mark.y=y;mark.opacity=0;move(mark,{opacity:255,duration:83},settle);
        }else if(old!==index||mark.y!==y)move(mark,{y,opacity:255,duration:167},standard);
        p.opts[pos].b.grab_key_focus();
    }
    step(s,u,p,d,from=p.index){
        const count=p.labels.length;
        if(from<0&&d<0)from=0;
        for(let n=0;n<count;n++){
            from=(from+d+count)%count;
            if(p.child||u.active[from]){
                this.select(s,u,p,from);
                return;
            }
        }
    }
    key(s,u,key){
        if(key===K.KEY_Escape||key===K.KEY_Left||key===K.KEY_BackSpace){
            if(u.sub)this.back(s,u);
            else this.close(s);
            return;
        }
        if(!u.main){
            if(u.pending.length<8)u.pending.push(key);
            return;
        }
        const p=u.sub??u.main;
        if(key===K.KEY_Menu||key===K.KEY_F10)this.close(s);
        else if(key===K.KEY_Up||key===K.KEY_ISO_Left_Tab)this.step(s,u,p,-1);
        else if(key===K.KEY_Down||key===K.KEY_Tab)this.step(s,u,p,1);
        else if(key===K.KEY_Home)this.step(s,u,p,1,-1);
        else if(key===K.KEY_End)this.step(s,u,p,-1,0);
        else if(key===K.KEY_Page_Up||key===K.KEY_Page_Down){
            const d=key===K.KEY_Page_Down?1:-1;
            this.select(s,u,p,Math.min(p.labels.length-1,Math.max(0,p.index+p.opts.length*d)));
        }else if(key===K.KEY_Right&&!u.sub&&p.index===2)this.child(s,u,true);
        else if([K.KEY_Return,K.KEY_KP_Enter,K.KEY_space].includes(key)&&p.index>=0)
            this.activate(s,u,p,p.index);
        else if(!u.sub&&key===K.KEY_Delete)this.activate(s,u,p,5);
    }
    event(s,e){
        const t=e.type(),u=s.actions;
        if(!u){
            if(t===E.KEY_PRESS&&!s.menu&&!s.edit&&!s.deskFocus&&(e.get_key_symbol()===K.KEY_Menu||
                (e.get_key_symbol()===K.KEY_F10&&(e.get_state()&K.ModifierType.SHIFT_MASK)))){
                const tile=s.tiles[s.index]?.tile;
                if(!tile)return null;
                const [x,y]=tile.get_transformed_position();
                this.open(s,s.index,x+tile.width*.45,y+tile.height*.48,true);
                return stop;
            }
            if(t===E.TOUCH_BEGIN&&!s.menu&&!s.edit){
                const [x,y]=e.get_coords(),i=s.tiles.findIndex(a=>this.sw.under(a.tile,x,y));
                if(i>=0&&!s.tiles[i].group){
                    s.finger=[x,y];
                    later(s,'holdMenu',527,()=>this.open(s,i,x,y));
                }
            }else if(t===E.TOUCH_UPDATE&&s.holdMenu){
                const [x,y]=e.get_coords();
                if(Math.hypot(x-s.finger[0],y-s.finger[1])>8*s.f)cancel(s,'holdMenu');
            }else if(t===E.TOUCH_CANCEL||t===E.TOUCH_END)cancel(s,'holdMenu');
            return null;
        }
        if(t===E.KEY_PRESS){
            cancel(u,'openTimer');cancel(u,'hideTimer');
            this.key(s,u,e.get_key_symbol());return stop;
        }
        if(t===E.KEY_RELEASE)return stop;
        if(t===E.TOUCH_CANCEL){
            u.pressed=null;
            for(const p of [u.main,u.sub])p?.mark.remove_style_pseudo_class('pressed');
            return stop;
        }
        const down=t===E.BUTTON_PRESS||t===E.TOUCH_BEGIN,up=t===E.BUTTON_RELEASE||t===E.TOUCH_END;
        if(!down&&!up&&t!==E.MOTION&&t!==E.TOUCH_UPDATE&&t!==E.SCROLL)return K.EVENT_PROPAGATE;
        const [x,y]=e.get_coords(),hit=a=>this.sw.under(a,x,y);
        const p=hit(u.sub?.actor)?u.sub:hit(u.main?.actor)?u.main:null;
        const i=p?.opts.findIndex(row=>hit(row.b))??-1;
        const index=i<0?-1:i+p.first;
        if(t===E.SCROLL){
            if(p?.rail){
                const d=pageStep(u,e);
                if(d){
                    this.offset(s,u,p,p.first+d);
                    this.select(s,u,p,p.first+Math.max(i,0));
                }
            }
        }else if(down){
            if(!p){this.close(s);return stop;}
            cancel(u,'openTimer');cancel(u,'hideTimer');
            u.pressed=(t===E.TOUCH_BEGIN||e.get_button()===1)?[p,index]:null;
            if(index>=0&&u.pressed&&(p.child||u.active[index])){
                this.select(s,u,p,index);
                p.mark.add_style_pseudo_class('pressed');
            }
        }else if(up){
            const pressed=u.pressed;u.pressed=null;
            if(pressed?.[0]===u.sub||pressed?.[0]===u.main)pressed?.[0]?.mark.remove_style_pseudo_class('pressed');
            if(index>=0&&pressed?.[0]===p&&pressed[1]===index)
                this.activate(s,u,p,index,true);
        }else if(p&&index>=0){
            const target=p.child||index===2;
            if(target)cancel(u,'hideTimer');
            if(p.child&&u.main.index!==2)this.select(s,u,u.main,2);
            if(!p.child&&index!==2){
                cancel(u,'openTimer');
                if(u.sub&&!u.hideTimer)later(u,'hideTimer',212,()=>this.back(s,u));
            }
            if(!p.child&&index===2&&!u.sub&&!u.openTimer&&u.active[2])
                later(u,'openTimer',216,()=>this.child(s,u,false));
            if(p.index!==index)this.select(s,u,p,index);
        }else cancel(u,'openTimer');
        return stop;
    }
    activate(s,u,p,n,mouse=false){
        if(s.actions!==u||s!==this.sw.session||!live(u.item.win)||(!p.child&&!u.active[n]))return;
        if(!p.child&&n===2){this.child(s,u,!mouse);return;}
        const win=u.item.win;
        this.close(s,n<2&&!p.child);
        if(p.child){
            if(!allowed(win)||win.is_on_all_workspaces())return;
            const ws=u.destinations[n];
            if(ws===null){this.sw.createDesktop(win);return;}
            if(!desk(ws)||win.get_workspace()===ws)return;
            this.sw.keep(ws);this.sw.keep(win.get_workspace());
            this.fly(s,u.item,ws);
            this.bridge.snapping.forget(win);
            win.change_workspace(ws);
        }else if(n<2){
            if(!this.bridge.snapping.canPlaceHalf(win,n))return;
            this.sw.close(null,true);
            if(win.minimized)win.unminimize();
            Main.activateWindow(win);
            // Complete Wayland focus transfer before resolving the chosen
            // side. Never snap a different window that just gained focus.
            later(this,'snapTimer',68,()=>{
                if(this.bridge.snapping.normal()&&live(win)&&global.display.focus_window===win)
                    this.bridge.snapping.request(win,'arrow',win.get_monitor(),[0,n]);
            });
            return;
        }else if(n===3)this.pins.single(win,s.preview);
        else if(n===4)this.pins.all(win);
        else if(n===5){this.sw.dismiss(win);return;}
        this.bridge.queue();
        if(s===this.sw.session)this.sw.refreshView(s);
    }
    fly(s,item,ws){
        if(quiet())return;
        const j=s.destinations.findIndex(v=>v.ws===ws);
        if(j<0)return;
        if(j<s.first)this.sw.strip.scroll(s,j-s.first,true);
        if(j>=s.first+s.d.visible)this.sw.strip.scroll(s,j-s.first-s.d.visible+1,true);
        const goal=s.destinations[j].preview;
        const [tx,ty]=goal.get_transformed_position(),[x,y]=item.tile.get_transformed_position();
        const tile=item.tile,ratio=Math.min(goal.width/tile.width,goal.height/tile.height);
        // The original tile will be destroyed by the new Rust layout.
        // Animate the live surface itself, never an image of user content.
        const source=item.win.get_compositor_private();
        if(!source)return;
        const a=new K.Clone({source,x,y,width:tile.width,height:tile.height,opacity:210});
        s.root.add_child(a);
        move(a,{x:Math.round(tx+(goal.width-tile.width*ratio)*.5),
            y:Math.round(ty+(goal.height-tile.height*ratio)*.5),
            scale_x:ratio,scale_y:ratio,opacity:25,duration:250,onComplete:()=>a.destroy()},standard);
    }
    close(s,now=false){
        cancel(s,'holdMenu');
        const u=s.actions;
        if(!u)return;
        s.actions=null;
        for(const k of ['deadline','openTimer','hideTimer'])cancel(u,k);
        if(this.sw.session===s&&!s.closed)s.root.grab_key_focus();
        retire(u.sub?.actor,now);retire(u.main?.actor,now);
    }
    destroy(){
        cancel(this,'snapTimer');
        this.pins.destroy();
        style().unload_stylesheet(this.style);
    }
}
