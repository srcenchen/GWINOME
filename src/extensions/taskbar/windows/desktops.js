// Desktop previews for Task View and the taskbar flyout. Workspace objects,
// names and live wallpaper content stay in Shell. Rust packs the two strips.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move as animateTo,slide,settle,easeIn,standard} from '../ui/motion.js';
import {quiet} from '../bar/taskCycle.js';
const move=(actor,args,...curves)=>animateTo(actor,quiet()?{...args,delay:0,duration:0}:args,...curves);
import {pageStep} from '../ui/wheel.js';

const K=Clutter,E=K.EventType,stop=K.EVENT_STOP,pass=K.EVENT_PROPAGATE;
const wm=global.workspace_manager;
const current=()=>wm.get_active_workspace();
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
function live(ws){
    for(let i=0;i<wm.n_workspaces;i++)if(wm.get_workspace_by_index(i)===ws)return true;
    return false;
}
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
function cancel(o,k){if(o[k])GLib.source_remove(o[k]);o[k]=0;}
function later(o,k,ms,f){
    cancel(o,k);
    o[k]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        o[k]=0;f();return GLib.SOURCE_REMOVE;
    });
}
function text(name,cls,props){
    const l=new St.Label({text:name,style_class:'ds-'+cls,...props});
    l.clutter_text.set_single_line_mode(true);
    l.clutter_text.ellipsize=Pango.EllipsizeMode.END;
    return l;
}
function animate(a,x,duration=190){
    a.translation_x+=a.x-x;
    a.x=x;
    move(a,{translation_x:0,duration},settle);
}
export class DesktopStrip {
    constructor(sw){
        this.sw=sw;
        this.b=sw.owner.bridge;
        this.serial=0;
        this.names=new Gio.Settings({schema_id:'org.gnome.desktop.wm.preferences'});
        this.off=[];
        for(const [a,sig] of [[Main.sessionMode,'updated'],[Main.overview,'showing'],
            [Main.layoutManager,'monitors-changed'],[Main.layoutManager,'system-modal-opened']]){
            const id=a.connect(sig,()=>{this.dismiss(true);this.hideLabel();});
            this.off.push(()=>a.disconnect(id));
        }
        const change=wm.connect('active-workspace-changed',()=>{
            this.dismiss(true);
            // Removing workspace zero can emit several changes during a
            // single allocation. Wait for the final workspace and name.
            if(!this.sorting&&!Main.overview.visible&&!Main.sessionMode.isLocked)
                later(this,'labelPending',46,()=>this.showLabel());
        });
        this.off.push(()=>wm.disconnect(change));
        for(const sig of ['workspace-added','workspace-removed','workspaces-reordered']){
            const id=wm.connect(sig,()=>{
                if(this.sorting)return;
                // Dynamic workspaces may add a trailing invisible empty slot.
                for(const s of [this.popup,this.sw.session]){
                    if(!s?.desks)continue;
                    const visible=sw.desks();
                    if(visible.length!==s.desks.length||visible.some((ws,i)=>ws!==s.desks[i]))
                        this.exit(s,true);
                }
            });
            this.off.push(()=>wm.disconnect(id));
        }
    }
    name(ws){
        if(!ws)return '新建桌面';
        const i=ws.index();
        return this.names.get_strv('workspace-names')[i]||'桌面 '+(i+1);
    }
    save(names){
        while(names.length&&!names.at(-1))names.pop();
        if(!this.names.set_strv('workspace-names',names))
            Main.notifyError('无法保存桌面名称','请检查工作区设置。');
    }
    removeName(index){
        const names=this.names.get_strv('workspace-names');
        if(index>=0&&index<names.length){names.splice(index,1);this.save(names);}
    }
    showLabel(){
        this.hideLabel();
        const m=Main.layoutManager.currentMonitor??Main.layoutManager.primaryMonitor;
        if(!m||this.b.stopped||Main.actionMode!==Shell.ActionMode.NORMAL||
            Main.sessionMode.isLocked||Main.overview.visible||this.sw.session||this.popup)return;
        const area=this.b.behavior.area(m.index),f=scale();
        const l=this.label=text(this.name(current()),'name',{});
        Main.uiGroup.add_child(l);
        const w=Math.min(l.get_preferred_width(-1)[1],area.width-24*f);
        l.width=w;
        l.x=area.x+Math.round((area.width-w)/2);
        l.y=area.y+area.height-78*f;
        l.opacity=30;l.translation_y=9*f;
        move(l,{opacity:255,translation_y:0,duration:167},settle);
        later(this,'labelTimer',845,()=>move(l,{opacity:0,duration:83,
            onComplete:()=>{if(this.label===l)this.hideLabel();}},easeIn));
    }
    hideLabel(){
        cancel(this,'labelPending');
        cancel(this,'labelTimer');
        this.label?.destroy();this.label=null;
    }
    // Releasing a modal grab synthesizes an enter on the button even if
    // the pointer has never moved. Only a new physical visit arms preview.
    finishView(){
        cancel(this,'openTimer');
        const [x,y]=global.get_pointer();
        this.justClosed=null;
        for(const item of this.b.monitors.values()){
            const actor=item.nodes.get('view')?.actor;
            if(this.sw.under(actor,x,y)){this.justClosed=actor;break;}
        }
    }
    track(item,actor){
        actor.connect('notify::hover',()=>{
            cancel(this,'openTimer');
            if(!actor.hover){
                if(this.justClosed===actor)this.justClosed=null;
                if(this.popup?.anchor===actor)this.linger(this.popup);
                return;
            }
            if(this.justClosed===actor||this.sw.session)return;
            if(this.popup?.anchor===actor){cancel(this.popup,'linger');return;}
            if(!this.b.behavior.get('hover-previews'))return;
            later(this,'openTimer',385,()=>{
                if(!actor.hover||!actor.mapped||item.removed||this.sw.session||this.b.stopped||
                    Main.actionMode!==Shell.ActionMode.NORMAL||this.b.context?.isOpen||this.b.pins.drag||
                    Main.overview.visible||Main.sessionMode.isLocked||this.b.owner._modal||
                    this.b.snap||this.b.overflow?.open||this.b.layouts?.session)return;
                this.dismiss(true);this.hideLabel();
                this.b.thumbnails.hide(true);
                const m=item.monitor,f=scale(),area=this.b.behavior.area(m.index);
                const s=this.popup={item,m,anchor:actor,serial:++this.serial,f,area,desks:this.sw.desks()};
                const center=actor.get_transformed_position()[0]+actor.width/2;
                this.b.send({type:'desktops',serial:s.serial,desks:s.desks.length,
                    anchor:Math.round((center-area.x)/f),width:Math.floor(area.width/f),
                    height:Math.floor(area.height/f),screenH:Math.round(m.height/f)});
                later(s,'deadline',800,()=>this.dismiss(true));
            });
        });
        actor.connect('destroy',()=>{
            if(this.justClosed===actor)this.justClosed=null;
            if(this.popup?.anchor===actor)this.dismiss(true);
        });
    }
    linger(s){
        if(this.popup!==s)return;
        later(s,'linger',230,()=>{
            if(this.popup===s&&!s.anchor.hover&&!s.row?.hover&&!s.edit&&!s.menu&&!s.pressed)this.dismiss();
        });
    }
    receive(d){
        const s=this.popup;
        if(!s||s.serial!==d.serial)return;
        cancel(s,'deadline');
        if(!s.anchor.hover||this.sw.session||Main.actionMode!==Shell.ActionMode.NORMAL){this.dismiss(true);return;}
        try{
            const root=s.root=new St.Widget({width:global.stage.width,height:global.stage.height});
            Main.uiGroup.add_child(root);
            // The full-screen parent is click-through until a modal edit.
            // Clutter skips non-reactive parents in the capture phase.
            root.connect('captured-event',(_a,e)=>s.modal?(this.event(s,e)??pass):pass);
            this.mount(s,d);
            s.row.connect('captured-event',(_a,e)=>s.modal?pass:(this.event(s,e)??pass));
            s.row.connect('notify::hover',()=>{
                if(s.row.hover)cancel(s,'linger');else this.linger(s);
            });
            s.escape=global.display.grab_accelerator('Escape',Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
            if(s.escape!==Meta.KeyBindingAction.NONE){
                const key=Meta.external_binding_name_for_action(s.escape);
                Main.wm.allowKeybinding(key,Shell.ActionMode.NORMAL);
                const id=global.display.connect('accelerator-activated',(_a,i)=>{
                    if(i===s.escape)this.dismiss();
                });
                s.unbind=()=>{
                    global.display.disconnect(id);global.display.ungrab_accelerator(s.escape);
                    Main.wm.allowKeybinding(key,Shell.ActionMode.NONE);
                    delete Main.wm._allowedKeybindings[key];
                };
            }
        }catch(e){this.dismiss(true);console.error('Desktop strip',e,e.stack);}
    }
    mount(s,d){
        if(s.row)return;
        const {f,area}=s;
        s.d=d;
        const row=s.row=new St.Widget({style_class:'ds-panel',reactive:true,track_hover:true,
            x:area.x+d.x*f,y:area.y+d.y*f,width:d.w*f,height:d.h*f});
        s.root.add_child(row);
        const frame=s.frame=new St.Widget({x:d.offset*f,width:d.step*d.visible*f,height:d.h*f,clip_to_allocation:true});
        row.add_child(frame);
        const all=[...s.desks,null];
        const rail=s.rail=new St.Widget({width:d.step*all.length*f,height:d.h*f});
        frame.add_child(rail);
        s.destinations=all.map((ws,i)=>this.make(s,ws,i));
        s.cursor=Math.max(0,s.desks.indexOf(current()));
        s.first=0;
        if(d.visible<all.length){
            for(const dir of [-1,1]){
                const arrow=new St.Button({accessible_name:dir<0?'上一组桌面':'下一组桌面',
                    style_class:'ds-arrow',track_hover:true,width:26*f,height:40*f,
                    x:(dir<0?d.offset-28:d.offset+d.step*d.visible+2)*f,y:Math.round((d.h-40)*f/2),
                    child:new St.Icon({icon_name:dir<0?'go-previous-symbolic':'go-next-symbolic',icon_size:15})});
                arrow.connect('clicked',()=>this.scroll(s,dir*d.visible));
                row.add_child(arrow);
                if(dir<0)s.left=arrow;else s.right=arrow;
            }
        }
        this.scroll(s,s.cursor-Math.floor(d.visible/2),true);
        row.translation_y=(s.overview?38:24)*f;row.opacity=255;
        move(row,{translation_y:0,duration:250},slide);
    }
    make(s,ws,index){
        const {d,f,m}=s, name=this.name(ws);
        const b=new St.Button({style_class:'ds-card',track_hover:true,accessible_name:name,
            x:(index*d.step+2)*f,y:5*f,width:(d.step-4)*f,height:(d.h-10)*f});
        s.rail.add_child(b);
        const box=new St.Widget({width:(d.step-4)*f,height:(d.h-10)*f});
        b.child=box;
        const caption=text(name,'title',{x:12*f,y:7*f,width:(d.pw-(ws?22:0))*f});
        box.add_child(caption);
        const preview=new St.Widget({x:12*f,y:32*f,width:d.pw*f,height:d.ph*f,
            style_class:ws?'ds-wall':'ds-add',clip_to_allocation:true});
        box.add_child(preview);
        const ring=new St.Widget({style_class:'ds-ring',width:b.width,height:b.height,opacity:0});
        box.add_child(ring);
        const card={ws,button:b,box,caption,preview,ring};
        if(ws){
            const content=Main.layoutManager._bgManagers[m.index]?.backgroundActor?.content;
            if(content?.background){
                // Mutter samples wallpaper in full-monitor coordinates. Resize
                // the actor transform so the thumbnail shows the entire screen.
                const sx=d.pw*f/m.width,sy=d.ph*f/m.height;
                const bg=new Meta.BackgroundActor({meta_display:global.display,monitor:m.index,
                    width:m.width,height:m.height,scale_x:sx,scale_y:sy});
                bg.content.set({background:content.background,brightness:content.brightness,
                    vignette:false,rounded_clip_radius:4*f/sx});
                preview.add_child(bg);
            }
            if(ws===current()){
                b.add_style_pseudo_class('checked');
                const mark=new St.Widget({style_class:'ds-mark',x:Math.round((b.width-32*f)/2),
                    y:b.height-5*f,width:32*f,height:3*f});
                box.add_child(mark);
                mark.set_pivot_point(.5,.5);mark.scale_x=.2;
                move(mark,{scale_x:1,duration:250},settle);
            }
            if(s.desks.length>1){
                const x=card.close=new St.Button({style_class:'ds-close',track_hover:true,opacity:0,
                    accessible_name:'关闭 '+name,x:b.width-31*f,y:3*f,width:26*f,height:26*f,
                    child:new St.Icon({icon_name:'window-close-symbolic',icon_size:12})});
                box.add_child(x);
                x.connect('clicked',()=>this.remove(s,ws));
            }
        }else{
            for(const [w,h] of [[15,1],[1,15]]){
                const cross=new St.Widget({style_class:'ds-line',width:w*f,height:h*f,
                    x:Math.round((d.pw-w)*f/2),y:Math.round((d.ph-h)*f/2)});
                preview.add_child(cross);
            }
        }
        b.connect('notify::hover',()=>{
            if(s.closed)return;
            if(card.close)move(card.close,{opacity:b.hover?255:0,duration:83},settle);
            if(b.hover&&ws&&s.overview&&!s.edit&&!s.menu&&!s.actions&&!s.pressed&&!s.press){
                this.look(s,ws,206);
            }else if(!b.hover&&s.looking===ws)cancel(s,'previewTime');
        });
        b.connect('clicked',()=>this.activate(s,ws));
        return card;
    }
    look(s,ws,delay=0){
        if(!ws||!s.overview)return;
        s.looking=ws;
        later(s,'previewTime',delay,()=>{
            if(!s.closed&&live(ws)&&!s.pressed&&!s.menu&&!s.edit&&!s.actions&&!s.press)
                this.sw.previewWorkspace(s,ws);
        });
    }
    scroll(s,delta,now=false){
        const {d}=s;
        s.first=clamp(s.first+delta,0,s.destinations.length-d.visible);
        const x=-s.first*d.step*s.f;
        if(now)s.rail.translation_x=x;
        else move(s.rail,{translation_x:x,duration:250},slide);
        if(s.left){
            s.left.visible=s.first>0;
            s.right.visible=s.first+d.visible<s.destinations.length;
        }
    }
    focus(s,i,enabled=true){
        s.cursor=clamp(i,0,s.destinations.length-1);
        s.deskFocus=enabled;
        for(const [j,t] of s.destinations.entries()){
            const opacity=enabled&&j===s.cursor?255:0;
            if(t.ring.opacity!==opacity||t.ring.get_transition('opacity'))
                move(t.ring,{opacity,duration:83},settle);
        }
        if(enabled){
            if(s.cursor<s.first)this.scroll(s,s.cursor-s.first);
            if(s.cursor>=s.first+s.d.visible)this.scroll(s,s.cursor-s.first-s.d.visible+1);
            this.look(s,s.destinations[s.cursor].ws,60);
        }
    }
    activate(s,ws){
        if(s.closed)return;
        this.exit(s);
        if(!ws)this.sw.createDesktop();
        else if(live(ws)&&ws!==current())ws.activate(global.get_current_time());
    }
    remove(s,ws){
        if(!live(ws)||s.closed||this.sw.desks().length<2)return;
        this.exit(s,true);
        this.sw.closeDesktop(ws);
    }
    reorder(s,from,to){
        const n=s.desks.length;
        if(from===to||from<0||from>=n||to<0||to>=n)return;
        const a=s.desks[from],b=s.desks[to];
        if(!live(a)||!live(b))return;
        const i=a.index(),j=b.index();
        const names=this.names.get_strv('workspace-names');
        for(const ws of s.desks)this.sw.keep(ws);
        this.sorting=true;
        try{wm.reorder_workspace(a,j);}finally{this.sorting=false;}
        if(a.index()!==j)return;
        if(Math.min(i,j)<names.length){
            while(names.length<=Math.max(i,j))names.push('');
            names.splice(j,0,...names.splice(i,1));this.save(names);
        }
        if(s.closed)return;
        s.desks.splice(to,0,...s.desks.splice(from,1));
        s.destinations.splice(to,0,...s.destinations.splice(from,1));
        s.destinations.forEach((t,k)=>{
            const name=this.name(t.ws);
            t.caption.text=name;t.button.accessible_name=name;
            if(t.close)t.close.accessible_name='关闭 '+name;
            animate(t.button,(k*s.d.step+2)*s.f);
        });
        this.focus(s,to,s.deskFocus);
    }
    // Hover alone must never take focus away from typing. Acquire a modal
    // grab only when the user explicitly chooses a menu or starts editing.
    lock(s){
        if(s.overview||s.modal)return true;
        s.modal=Main.pushModal(s.root,{actionMode:Shell.ActionMode.POPUP});
        if(!s.modal)return false;
        s.root.reactive=true;
        s.root.grab_key_focus();
        return true;
    }
    unlock(s){
        if(s.menu||s.edit)return;
        if(s.modal){
            Main.popModal(s.modal);s.modal=null;
            s.root.reactive=false;
            this.linger(s);
        }else if(!s.closed)s.root.grab_key_focus();
    }
    rename(s,t){
        if(!t.ws||!live(t.ws)||!this.lock(s))return;
        cancel(s,'previewTime');
        const f=s.f;
        const entry=new St.Entry({style_class:'ds-entry',text:this.name(t.ws),can_focus:true,
            accessible_name:'重命名桌面',x:6*f,y:2*f,height:28*f,width:t.button.width-12*f});
        t.box.add_child(entry);
        t.caption.hide();
        if(t.close)t.close.hide();
        const input=Main.extensionManager.lookup('kimpanel@gwinome.local')?.stateObj?.kimpanel?.inputpanel;
        input?.attachSearch?.(s.root,entry);
        s.edit={entry,t,input};
        entry.clutter_text.set_max_length(80);
        entry.clutter_text.connect('activate',()=>this.finishEdit(s,true));
        entry.grab_key_focus();
        entry.clutter_text.set_selection(0,-1);
    }
    finishEdit(s,save){
        const edit=s.edit;
        if(!edit)return;
        const {entry,t}=edit;
        s.edit=null;
        edit.input?.detachSearch?.(s.root);
        if(save&&live(t.ws)){
            const names=this.names.get_strv('workspace-names');
            const i=t.ws.index();
            while(names.length<=i)names.push('');
            names[i]=entry.get_text().trim();
            this.save(names);
            const name=this.name(t.ws);
            t.caption.text=name;t.button.accessible_name=name;
            if(t.close)t.close.accessible_name='关闭 '+name;
        }
        entry.destroy();t.caption.show();t.close?.show();
        this.unlock(s);
    }
    menu(s,t){
        if(!t?.ws||!live(t.ws)||!this.lock(s))return;
        cancel(s,'previewTime');
        const f=s.f,index=s.destinations.indexOf(t),last=s.desks.length-1;
        const items=[
            ['重命名','document-edit-symbolic',()=>this.rename(s,t),true,'F2'],
            ['向左移动','go-previous-symbolic',()=>this.reorder(s,index,index-1),index>0,''],
            ['向右移动','go-next-symbolic',()=>this.reorder(s,index,index+1),index<last,''],
            ['关闭','window-close-symbolic',()=>this.remove(s,t.ws),last>0,'Delete']
        ];
        const [x,y]=t.button.get_transformed_position();
        const w=208*f,h=(items.length*35+12)*f,a=s.area;
        const menu=new St.Widget({style_class:'ds-menu',reactive:true,width:w,height:h,
            x:clamp(Math.round(x),a.x+6*f,a.x+a.width-w-6*f),y:Math.max(a.y+6*f,Math.round(y-h-10*f))});
        s.root.add_child(menu);
        const opts=[];
        s.menu={menu,opts,index:-1};
        for(const [i,[name,icon,fn,enabled,accel]] of items.entries()){
            const line=new St.BoxLayout({x_expand:true,style_class:'ds-linebox'});
            line.add_child(new St.Icon({icon_name:icon,icon_size:15,y_align:K.ActorAlign.CENTER}));
            line.add_child(text(name,'option',{x_expand:true,y_align:K.ActorAlign.CENTER}));
            line.add_child(text(accel,'hint',{y_align:K.ActorAlign.CENTER}));
            const b=new St.Button({x:5*f,y:(6+i*35)*f,width:w-10*f,height:35*f,reactive:enabled,
                track_hover:enabled,style_class:'ds-command',child:line,opacity:enabled?255:92,accessible_name:name});
            menu.add_child(b);
            if(!enabled)continue;
            const run=()=>{
                if(s.menu?.menu!==menu)return;
                this.closeMenu(s,true);
                fn();
                if(!s.closed)this.unlock(s);
            };
            opts.push({b,run});
            b.connect('clicked',run);
        }
        menu.opacity=65;menu.translation_y=12*f;
        move(menu,{opacity:255,translation_y:0,duration:167},slide);
    }
    closeMenu(s,keep=false){
        if(!s.menu)return;
        s.menu.menu.destroy();s.menu=null;
        if(!keep)this.unlock(s);
    }
    menuKey(s,key){
        const m=s.menu,{opts}=m;
        if(key===K.KEY_Escape){this.closeMenu(s);return;}
        if(key===K.KEY_Return||key===K.KEY_space){opts[m.index]?.run();return;}
        if(![K.KEY_Up,K.KEY_Down,K.KEY_Tab].includes(key))return;
        opts[m.index]?.b.remove_style_pseudo_class('focus');
        m.index=key===K.KEY_Up?(m.index<=0?opts.length-1:m.index-1):(m.index+1)%opts.length;
        opts[m.index].b.add_style_pseudo_class('focus');
    }
    key(s,e){
        const key=e.get_key_symbol(),state=e.get_state();
        const tab=key===K.KEY_Tab||key===K.KEY_ISO_Left_Tab;
        if(s.edit){
            if(s.edit.input?.visible&&s.edit.input.kimpanel?.showLookupTable)return pass;
            if(key===K.KEY_Escape){this.finishEdit(s,false);return stop;}
            if(tab){this.finishEdit(s,true);return stop;}
            return pass;
        }
        if(s.menu){this.menuKey(s,key);return stop;}
        if(key===K.KEY_Escape&&s.pressed){this.drop(s);return stop;}
        if(state&(K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK))return null;
        if(tab){
            this.focus(s,s.cursor,!s.deskFocus||!s.wins.length);
            return stop;
        }
        if(!s.deskFocus)return null;
        const t=s.destinations[s.cursor];
        const dir=key===K.KEY_Left?-1:key===K.KEY_Right?1:0;
        if(dir){
            if((state&K.ModifierType.SHIFT_MASK)&&(state&K.ModifierType.MOD1_MASK))
                this.reorder(s,s.cursor,s.cursor+dir);
            else this.focus(s,s.cursor+dir);
        }else if(key===K.KEY_Home||key===K.KEY_End)this.focus(s,key===K.KEY_Home?0:s.destinations.length-1);
        else if(key===K.KEY_Delete)this.remove(s,t.ws);
        else if(key===K.KEY_F2)this.rename(s,t);
        else if(key===K.KEY_Menu||(key===K.KEY_F10&&state&K.ModifierType.SHIFT_MASK))this.menu(s,t);
        else if(key===K.KEY_Return||key===K.KEY_space||key===K.KEY_KP_Enter)this.activate(s,t.ws);
        else if(key===K.KEY_Up&&s.wins.length)this.focus(s,s.cursor,false);
        else if(key===K.KEY_Escape)return null;
        return stop;
    }
    at(s,x,y){
        return this.sw.under(s.frame,x,y)?s.destinations.find(t=>this.sw.under(t.button,x,y)):null;
    }
    drop(s){
        const p=s.pressed;
        if(!p)return;
        s.pressed=null;
        if(s.drag){s.drag.destroy();s.drag=null;p.t.box.opacity=255;}
        for(const t of s.destinations)t.button.remove_style_pseudo_class('drop');
        move(p.t.box,{scale_x:1,scale_y:1,duration:167},settle);
        this.linger(s);
    }
    event(s,e){
        if(s.closed||!s.row)return null;
        const type=e.type();
        if(type===E.KEY_PRESS)return this.key(s,e);
        if(![E.MOTION,E.BUTTON_PRESS,E.BUTTON_RELEASE,E.SCROLL].includes(type))return null;
        const [x,y]=e.get_coords();
        const under=a=>this.sw.under(a,x,y);
        if(s.menu){
            if(type===E.BUTTON_PRESS&&!under(s.menu.menu)){this.closeMenu(s);return stop;}
            return pass;
        }
        if(s.edit){
            if(s.edit.input?.panel?.contains(global.stage.get_event_actor(e)))return pass;
            if(type===E.BUTTON_PRESS&&!under(s.edit.entry)){this.finishEdit(s,true);return stop;}
            return pass;
        }
        if(!s.pressed&&s.press)return null; // Window being dragged from above.
        if(type===E.SCROLL&&under(s.row)){
            const n=pageStep(s,e);
            if(n)this.scroll(s,n);
            return stop;
        }
        if(!s.pressed&&!under(s.row))return null;
        const t=this.at(s,x,y);
        if(type===E.BUTTON_PRESS){
            if(!t)return pass;
            cancel(s,'previewTime');
            this.focus(s,s.destinations.indexOf(t),false);
            const n=e.get_button();
            if(n===3){this.menu(s,t);return stop;}
            if(n!==1&&n!==2)return stop;
            const close=under(t.close),title=under(t.caption)&&!close;
            s.pressed={t,x,y,n,close,title};
            t.box.set_pivot_point(.5,.5);
            if(!close)move(t.box,{scale_x:.975,scale_y:.975,duration:167},standard);
            return stop;
        }
        const p=s.pressed;
        if(type===E.MOTION&&p){
            if(p.t.ws&&!p.close&&p.n===1&&s.desks.length>1){
                if(!s.drag&&Math.hypot(x-p.x,y-p.y)>7*s.f){
                    const a=p.t.button;
                    s.drag=new K.Clone({source:a,width:a.width,height:a.height,opacity:224});
                    s.root.add_child(s.drag);
                    p.t.box.opacity=76;
                }
                if(s.drag){
                    s.drag.set_position(Math.round(x-s.drag.width/2),Math.round(y-s.drag.height/2-10*s.f));
                    for(const item of s.destinations){
                        if(item===t&&item.ws&&item!==p.t)item.button.add_style_pseudo_class('drop');
                        else item.button.remove_style_pseudo_class('drop');
                    }
                }
            }
            return stop;
        }
        if(type===E.BUTTON_RELEASE&&p){
            const dragged=!!s.drag;
            this.drop(s);
            if(dragged){
                if(t?.ws)this.reorder(s,s.destinations.indexOf(p.t),s.destinations.indexOf(t));
            }else if(t===p.t&&p.n===e.get_button()){
                if(p.n===2||p.close&&under(t.close))this.remove(s,t.ws);
                else if(t.ws&&p.title&&under(t.caption))this.rename(s,t);
                else if(!p.close)this.activate(s,t.ws);
            }
            return stop;
        }
        return pass;
    }
    exit(s,now=false){
        if(s===this.popup)this.dismiss(now);
        else if(s===this.sw.session)this.sw.close(null,now);
    }
    cleanup(s){
        s.closed=true;
        this.drop(s);
        for(const k of ['deadline','linger','previewTime'])cancel(s,k);
        s.unbind?.();
        this.closeMenu(s);
        this.finishEdit(s,false);
        if(s.modal)Main.popModal(s.modal);
        s.modal=null;
    }
    dismiss(now=false){
        cancel(this,'openTimer');
        const s=this.popup;this.popup=null;
        if(this.leaving){this.leaving.destroy();this.leaving=null;}
        if(!s)return;
        this.cleanup(s);
        if(!s.row||now){s.root?.destroy();return;}
        s.row.reactive=false;
        for(const t of s.destinations)t.button.reactive=false;
        this.leaving=s.root;
        move(s.row,{translation_y:24*s.f,opacity:0,duration:167,onComplete:()=>{
            if(this.leaving===s.root){this.leaving=null;s.root.destroy();}
        }},easeIn);
    }
    destroy(){
        this.dismiss(true);this.hideLabel();
        for(const off of this.off)off();
    }
}
