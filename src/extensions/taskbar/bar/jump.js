// A taskbar jump list owns one shell grab. History is requested only when
// the menu is opened. The main bar never reads XBEL or stats a user folder.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,press,slide,settle,easeIn} from '../ui/motion.js';
import {quiet} from './taskCycle.js';
import {runFind} from '../start/find.js';

const C=Clutter, M=C.ActorAlign.CENTER, E=C.EventType;
const box=(style_class,props={})=>new St.BoxLayout({style_class,...props});
const column=(style_class,props={})=>box(style_class,{orientation:C.Orientation.VERTICAL,...props});
const icon=(icon_name,icon_size=16)=>new St.Icon({icon_name,icon_size,y_align:M});
function label(text,cls='jl-name'){
    const b=new St.Label({text,style_class:cls,y_align:M,x_expand:true});
    b.clutter_text.set_single_line_mode(true);
    b.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
    return b;
}
function button(name,child,cls,run){
    const b=new St.Button({child,style_class:cls,reactive:true,track_hover:true,can_focus:true,accessible_name:name});
    b.connect('clicked',run);
    return b;
}
function remove(s,k){
    if(s[k])GLib.source_remove(s[k]);
    s[k]=0;
}
function later(s,k,ms,fn){
    remove(s,k);
    s[k]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{s[k]=0;fn();return GLib.SOURCE_REMOVE;});
}
const launchContext=()=>global.create_app_launch_context(global.get_current_time(),-1);
const nativeName=id=>id.endsWith('.desktop')?id.slice(0,-8):id;

export class JumpList{
    constructor(b,item,id,wins,pinned,windowsOnly){
        this.b=b;this.item=item;this.id=id;this.wins=wins;
        this.pinned=pinned;this.windowsOnly=windowsOnly;
        this.sourceActor=item.nodes.get(id).actor;
        this.prefs=b.owner.shortcuts;
        this.app=b.getApp(id);
        this.info=this.app?.get_app_info();
        this.folders=id==='org.gnome.Nautilus.desktop';
        this.title=this.folders?'文件资源管理器':id==='org.gnome.Ptyxis.desktop'?'终端':this.app?.get_name()??nativeName(id);
        this.f=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this.width=(windowsOnly?264:282)*this.f;
        this.entries=[];
        this.isOpen=false;
    }
    live(){return this.isOpen&&this.b.context===this&&!this.b.stopped;}
    open(){
        if(this.windowsOnly&&this.wins.length===1&&this.b.owner.motion.windowMenus.fromBar(
            this.b.handles.get(this.wins[0]),this.sourceActor,this.b))return;
        const m=this.item.monitor;
        const layer=this.layer=new St.Widget({width:global.stage.width,height:global.stage.height,reactive:true,can_focus:true});
        this.area=this.b.behavior.area(m.index);
        const a=this.area;
        this.viewport=new St.Widget({x:a.x,y:a.y,width:a.width,height:a.height,clip_to_allocation:true});
        layer.add_child(this.viewport);
        this.actor=column('jl-card',{reactive:true,width:this.width,visible:false});
        this.viewport.add_child(this.actor);
        this.scroll=new St.ScrollView({overlay_scrollbars:false});
        this.scroll.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        this.box=column('jl-list');
        this.scroll.set_child(this.box);
        this.actor.add_child(this.scroll);
        Main.uiGroup.add_child(layer);
        this.isOpen=true;
        layer.connect('captured-event',(_l,event)=>this.capture(event));
        this.grab=Main.pushModal(layer,{actionMode:Shell.ActionMode.POPUP});
        if(!this.grab){this.destroy();return;}
        layer.grab_key_focus();
        if(this.windowsOnly||!this.info){this.paint();return;}
        this.privacy=new Gio.Settings({schema_id:'org.gnome.desktop.privacy'});
        this.watch=this.privacy.connect('changed',(_o,k)=>{
            if(!this.live()||!['remember-recent-files','recent-files-max-age'].includes(k))return;
            this.dismiss();
            this.data=null;this.paint();this.load();
        });
        this.load();
    }
    pins(){
        return this.prefs.get_value('jump-pins').deepUnpack()[this.id]??[];
    }
    load(){
        this.abort?.();
        const days=this.privacy.get_boolean('remember-recent-files')?this.privacy.get_int('recent-files-max-age'):0;
        const names=[nativeName(this.id),this.info.get_name(),this.info.get_display_name(),
            GLib.path_get_basename(this.info.get_executable()??''),this.info.get_startup_wm_class?.()];
        const aliases={
            'org.gnome.TextEditor.desktop':['Text Editor','TextEditor','gnome-text-editor'],
            'org.gnome.Loupe.desktop':['Loupe','Image Viewer'],
            'org.gnome.Papers.desktop':['Papers','Document Viewer']
        };
        names.push(...aliases[this.id]??[]);
        const req={jump:true,names:names.filter(Boolean),age:days,folders:this.folders,pins:this.pins()};
        // If a filesystem is slow, keep application commands available.
        if(!this.actor.visible)later(this,'timeout',112,()=>this.paint());
        this.abort=runFind(this.b.owner,req,data=>{
            if(!this.live())return;
            remove(this,'timeout');
            this.data=data??{pinned:[],recent:[],places:[]};
            this.paint();
        });
    }
    update(item){
        if(this.item!==item||!this.live())return;
        const node=item.nodes.get(this.id);
        if(!node||node.actor!==this.sourceActor){this.destroy();return;}
        const changed=this.pinned!==node.pinned||node.windows.join(',')!==this.wins.join(',');
        this.wins=node.windows;this.pinned=node.pinned;
        if(this.windowsOnly&&!this.wins.length){this.close();return;}
        if(changed&&this.actor.visible)this.paint();
        else if(this.actor.visible)this.position();
    }
    token(r){
        return GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256,JSON.stringify([this.id,r.path,r.time]),-1);
    }
    hideItem(r){
        this.dismiss();
        const old=this.prefs.get_strv('jump-dismissed');
        this.prefs.set_strv('jump-dismissed',[...new Set([this.token(r),...old])].slice(0,160));
        this.paint();
    }
    pin(r){
        this.dismiss();
        const all=this.prefs.get_value('jump-pins').deepUnpack();
        const prior=this.pins();
        const paths=prior.filter(path=>path!==r.path);
        if(!prior.includes(r.path)){
            if(paths.length>=32){Main.notify('跳转列表','请先取消固定一个项目。');return;}
            paths.unshift(r.path);
        }
        if(paths.length)all[this.id]=paths;else delete all[this.id];
        this.prefs.set_value('jump-pins',new GLib.Variant('a{sas}',all));
        this.keep=r.path;
        this.load();
    }
    run(fn){
        if(!this.live())return;
        this.close();
        try{fn();}catch(_e){Main.notifyError('任务栏','无法打开此项目，请检查文件或应用是否仍然可用。');}
    }
    destination(r,location=false){
        if(r.missing)return;
        this.run(()=>{
            if(location){
                Gio.Subprocess.new(['/usr/bin/nautilus','--select',r.path],Gio.SubprocessFlags.NONE);
            }else{
                this.info.launch([Gio.File.new_for_path(r.path)],launchContext());
            }
        });
    }
    picture(r){
        if(r.kind==='folder')return icon('folder',18);
        const [type]=Gio.content_type_guess(r.name,null);
        return new St.Icon({gicon:Gio.content_type_get_icon(type),icon_size:18,y_align:M});
    }
    svg(name){
        return new St.Icon({gicon:Gio.icon_new_for_string(this.b.owner.path+'/icons/jump-'+name+'.svg'),icon_size:16,y_align:M});
    }
    section(name){
        if(this.box.get_n_children())this.box.add_child(new St.Widget({style_class:'jl-sep'}));
        if(name)this.box.add_child(label(name,'jl-section'));
    }
    follow(b,fn){
        // Relayout can move a row underneath a perfectly still pointer.
        // Keep the keyboard selection until the user actually moves.
        const sync=()=>{
            if(!this.live()||!b.hover)return;
            if(this.anchor){
                const [x,y]=global.get_pointer();
                if(x===this.anchor[0]&&y===this.anchor[1])return;
                this.anchor=null;
            }
            fn();
        };
        b.connect('notify::hover',sync);
        b.connect('motion-event',()=>{sync();return C.EVENT_PROPAGATE;});
    }
    row(name,image,fn,r=null){
        const wrap=box('jl-row',{height:35*this.f,x_expand:true});
        const cell=box('jl-cell',{x_expand:true,y_align:M});
        const place=new St.Bin({width:20*this.f,child:image,y_align:M});
        cell.add_child(place);
        const title=label(name);
        cell.add_child(title);
        const item={name,wrap,r,index:this.entries.length,fn};
        const b=button(name,cell,'jl-action',()=>fn());
        item.b=b;
        b.x_expand=true;
        wrap.add_child(b);
        this.entries.push(item);
        this.box.add_child(wrap);
        this.follow(b,()=>{if(!this.context)this.select(item.index);});
        b.connect('key-focus-in',()=>this.select(item.index,true));
        press(b,place,b);
        if(!r)return item;
        b.connect('button-press-event',(_a,e)=>{
            if(e.get_button()!==3)return C.EVENT_PROPAGATE;
            this.select(item.index);this.submenu(item,...e.get_coords());return C.EVENT_STOP;
        });
        if(r.missing)title.add_style_class_name('jl-missing');
        const pin=button(r.pinned?'从此列表取消固定':'固定到此列表',this.svg(r.pinned?'unpin':'pin'),'jl-pin',()=>this.pin(r));
        item.pin=pin;
        pin.opacity=r.pinned?255:0;
        this.follow(pin,()=>{if(!this.context)this.select(item.index);});
        pin.connect('key-focus-in',()=>this.select(item.index,true));
        wrap.add_child(pin);
        return item;
    }
    paint(){
        if(!this.live())return;
        this.anchor=global.get_pointer();
        const first=!this.actor.visible;
        const previous=this.index,before=this.entries[previous],keep=this.keep??before?.r?.path;
        this.keep=null;
        const oldY=this.actor.y+this.actor.translation_y;
        const oldScroll=this.scroll.vadjustment.value;
        this.dismiss();
        this.index=-1;
        this.entries=[];
        this.box.destroy_all_children();
        const wins=this.wins.map(n=>this.b.handles.get(n)).filter(Boolean);
        if(!this.windowsOnly&&this.data){
            const hidden=new Set(this.prefs.get_strv('jump-dismissed'));
            const pinned=this.data.pinned;
            const recent=this.data.recent.filter(r=>!hidden.has(this.token(r))).slice(0,Math.max(3,10-pinned.length));
            const places=this.data.places.slice(0,Math.max(0,9-pinned.length-recent.length));
            for(const [title,list] of [['已固定',pinned],['最近使用',recent],['快速访问',places]]){
                if(!list.length)continue;
                this.section(title);
                for(const r of list){
                    const name=r.missing?r.name+'（不可用）':r.name;
                    this.row(name,this.picture(r),()=>this.destination(r),r);
                }
            }
        }
        if(this.windowsOnly&&wins.length){
            this.section(wins.length>1?'窗口':'');
            for(const w of wins){
                this.row(w.get_title()||this.title,this.app.create_icon_texture(17),()=>this.run(()=>{
                    if(this.b.handles.has(w.get_stable_sequence()))Main.activateWindow(w);
                }));
            }
            this.section();
            const all=wins.length>1?'所有窗口':'';
            const apply=(fn,focus=false)=>this.run(()=>{
                let first=null;
                for(const n of this.wins){
                    const w=this.b.handles.get(n);
                    if(!w)continue;
                    fn(w);
                    first??=w;
                }
                if(focus&&first)Main.activateWindow(first);
            });
            if(wins.some(w=>w.minimized||w.is_maximized()))this.row('还原'+all,icon('window-restore-symbolic'),
                ()=>apply(w=>{if(w.minimized)w.unminimize();else if(w.is_maximized())w.unmaximize();},true));
            if(wins.some(w=>!w.minimized&&w.can_minimize()))this.row('最小化'+all,icon('window-minimize-symbolic'),
                ()=>apply(w=>{if(!w.minimized&&w.can_minimize())w.minimize();}));
            if(wins.some(w=>!w.is_maximized()&&w.can_maximize()))this.row('最大化'+all,icon('window-maximize-symbolic'),
                ()=>apply(w=>{if(w.minimized)w.unminimize();if(w.can_maximize())w.maximize();},true));
        }else{
            const actions=this.info?.list_actions?.()??[];
            const available=actions.filter(k=>this.info.get_action_name(k));
            if(available.length){
                this.section('任务');
                for(const key of available){
                    const sym=/private|incognito/i.test(key)?'changes-prevent-symbolic':/pref|setting/i.test(key)?
                        'preferences-system-symbolic':/tab/i.test(key)?'tab-new-symbolic':'window-new-symbolic';
                    this.row(this.info.get_action_name(key),icon(sym),()=>this.run(()=>this.info.launch_action(key,launchContext())));
                }
            }
            this.section();
            this.row(this.title,this.app?.create_icon_texture(18)??icon('application-x-executable'),()=>this.run(()=>{
                if(this.app?.can_open_new_window?.()===false)this.app.activate();
                else this.app?.open_new_window(-1);
            }));
            if(this.b.catalogIndex?.has(this.id)){
                this.row(this.b.pins.startLabel(this.id),icon('view-grid-symbolic'),()=>this.run(()=>this.b.pins.toggleStart(this.id)));
            }
            if(this.b.catalogIndex?.has(this.id)||this.b.apps.lookup_app(this.id)){
                this.row(this.pinned?'从任务栏取消固定':'固定到任务栏',this.svg(this.pinned?'unpin':'pin'),
                    ()=>this.run(()=>this.b.pins.toggle(this.id)));
            }
        }
        if(wins.some(w=>w.can_close())){
            this.row(wins.length===1?'关闭窗口':'关闭所有窗口',icon('window-close-symbolic'),()=>this.run(()=>{
                const stamp=global.get_current_time();
                for(const n of this.wins){
                    const w=this.b.handles.get(n);
                    if(w?.can_close())w.delete(stamp);
                }
            }));
        }
        this.actor.show();
        const f=this.f;
        const [,natural]=this.box.get_preferred_height(this.width-14*f);
        this.scroll.height=Math.min(natural,this.area.height-42*f);
        this.position();
        if(first){
            this.actor.translation_y=20*f;this.actor.opacity=255;
            move(this.actor,{translation_y:0,duration:250},slide);
        }else{
            this.actor.translation_y=Math.max(-18*f,Math.min(18*f,oldY-this.actor.y));
            move(this.actor,{translation_y:0,duration:167},settle);
            this.scroll.vadjustment.value=oldScroll;
            const idx=this.entries.findIndex(v=>keep?v.r?.path===keep:v.name===before?.name);
            if(idx>=0)this.select(idx,true);
            else if(before?.r&&this.entries[0]?.r){
                // Removing a file must never leave a destructive app command
                // selected when Enter is repeated.
                this.select(Math.min(previous,this.entries.findLastIndex(v=>v.r)),true);
            }
        }
    }
    position(){
        const f=this.f,a=this.area,b=this.actor;
        const node=this.item.nodes.get(this.id);
        if(!node)return;
        const x=this.item.bar.x+node.pos*f+node.actor.width/2-a.x;
        const [,h]=b.get_preferred_height(this.width);
        b.set_position(Math.round(Math.max(10*f,Math.min(a.width-this.width-10*f,x-this.width/2))),Math.round(a.height-h-9*f));
    }
    select(index,scroll=false){
        if(this.index===index||!this.entries[index])return;
        const old=this.entries[this.index];
        if(old){
            old.wrap.remove_style_pseudo_class('selected');
            if(old.pin&&!old.r.pinned)move(old.pin,{opacity:0,duration:83},settle);
        }
        this.index=index;
        const entry=this.entries[index];
        entry.wrap.add_style_pseudo_class('selected');
        if(entry.pin)move(entry.pin,{opacity:255,duration:83},settle);
        if(!scroll)return;
        later(this,'adjust',20,()=>{
            if(!this.live()||entry!==this.entries[this.index]||!entry.wrap.mapped)return;
            const a=this.scroll.vadjustment;
            const [v,lo,hi,,,h]=a.get_values();
            const {y1,y2}=entry.wrap.allocation;
            const target=index===0?lo:y1<v?y1:y2>v+h?y2-h:v;
            if(target!==v){
                a.ease(Math.min(hi-h,target),{duration:quiet()?0:167,progress_mode:C.AnimationMode.LINEAR});
                a.get_transition('value')?.set_cubic_bezier_progress(...settle);
            }
        });
    }
    submenu(entry,x,y){
        this.dismiss();
        this.anchor=global.get_pointer();
        const r=entry.r,f=this.f;
        const menu=this.context=column('jl-card jl-secondary',{reactive:true,width:222*f});
        const choice=(name,image,fn)=>{
            const row=box('jl-cell',{x_expand:true,y_align:M});
            row.add_child(image);row.add_child(label(name));
            const b=button(name,row,'jl-action jl-choice',fn);
            this.follow(b,()=>{if(global.stage.get_key_focus()!==b)b.grab_key_focus();});
            menu.add_child(b);
        };
        if(!r.missing){
            choice('打开',icon('window-new-symbolic'),entry.fn);
            choice('打开文件所在的位置',icon('folder-open-symbolic'),()=>this.destination(r,true));
        }
        choice(r.pinned?'从此列表取消固定':'固定到此列表',this.svg(r.pinned?'unpin':'pin'),()=>this.pin(r));
        if(!r.pinned&&!r.place)choice('从此列表中删除',icon('list-remove-symbolic'),()=>this.hideItem(r));
        this.layer.add_child(menu);
        const [,h]=menu.get_preferred_height(menu.width),a=this.area;
        menu.set_position(Math.round(Math.max(a.x+8*f,Math.min(x,a.x+a.width-menu.width-8*f))),
                          Math.round(Math.max(a.y+8*f,Math.min(y,a.y+a.height-h-8*f))));
        menu.opacity=255;menu.translation_y=20*f;
        move(menu,{translation_y:0,duration:250},slide);
        menu.get_first_child()?.grab_key_focus();
    }
    dismiss(){
        if(!this.context)return;
        this.context.destroy();this.context=null;
        if(this.live())this.layer.grab_key_focus();
    }
    capture(e){
        if(!this.live())return C.EVENT_PROPAGATE;
        if(e.type()===E.SCROLL)this.anchor=null;
        if(e.type()===E.BUTTON_PRESS||e.type()===E.TOUCH_BEGIN){
            const hit=global.stage.get_event_actor(e);
            if(e.type()===E.BUTTON_PRESS&&e.get_button()===3){
                const [x,y]=e.get_coords();
                for(const item of this.b.monitors.values()){
                    for(const node of item.nodes.values()){
                        const a=node.actor;
                        if(!node.windows||!a.mapped||!a.reactive)continue;
                        const [l,t]=a.get_transformed_position(),[w,h]=a.get_transformed_size();
                        if(x<l||x>=l+w||y<t||y>=t+h)continue;
                        this.close();
                        if(a!==this.sourceActor)a.emit('clicked',3);
                        return C.EVENT_STOP;
                    }
                }
            }
            if(this.context){
                if(hit&&this.context.contains(hit))return C.EVENT_PROPAGATE;
                this.dismiss();return C.EVENT_STOP;
            }
            if(hit&&this.actor.contains(hit))return C.EVENT_PROPAGATE;
            this.close();return C.EVENT_STOP;
        }
        if(e.type()!==E.KEY_PRESS)return C.EVENT_PROPAGATE;
        this.anchor=global.get_pointer();
        const k=e.get_key_symbol(),shift=e.get_state()&C.ModifierType.SHIFT_MASK;
        if(this.context){
            if(k===C.KEY_Escape||k===C.KEY_Left){this.dismiss();return C.EVENT_STOP;}
            const options=this.context.get_children(),i=options.indexOf(global.stage.get_key_focus()),n=options.length;
            if(k===C.KEY_Up||k===C.KEY_ISO_Left_Tab||(k===C.KEY_Tab&&shift))options[i>0?i-1:n-1].grab_key_focus();
            else if(k===C.KEY_Down||k===C.KEY_Tab)options[(i+1)%n].grab_key_focus();
            else if(k===C.KEY_Home)options[0].grab_key_focus();
            else if(k===C.KEY_End)options[n-1].grab_key_focus();
            else if([C.KEY_Return,C.KEY_KP_Enter,C.KEY_space].includes(k))options[i]?.emit('clicked',1);
            return C.EVENT_STOP;
        }
        if(k===C.KEY_Escape){this.close();return C.EVENT_STOP;}
        const n=this.entries.length,i=this.index,row=this.entries[i];
        if(!n)return C.EVENT_STOP;
        if(k===C.KEY_Up||k===C.KEY_ISO_Left_Tab||(k===C.KEY_Tab&&shift))this.select(i>0?i-1:n-1,true);
        else if(k===C.KEY_Down||k===C.KEY_Tab)this.select(i>=0?(i+1)%n:0,true);
        else if(k===C.KEY_Home)this.select(0,true);
        else if(k===C.KEY_End)this.select(n-1,true);
        else if(row?.r&&(k===C.KEY_Right||k===C.KEY_Menu||(k===C.KEY_F10&&shift))){
            const [x,y]=row.wrap.get_transformed_position();
            this.submenu(row,x+row.wrap.width*.71,y+19*this.f);
        }else if(row&&[C.KEY_Return,C.KEY_KP_Enter,C.KEY_space].includes(k))row.fn();
        return C.EVENT_STOP;
    }
    close(){
        if(!this.isOpen)return;
        this.isOpen=false;
        this.abort?.();this.abort=null;
        remove(this,'timeout');remove(this,'adjust');
        if(this.watch){this.privacy.disconnect(this.watch);this.watch=0;}
        this.dismiss();
        if(this.grab)Main.popModal(this.grab);
        this.grab=null;
        if(this.layer){
            this.layer.reactive=false;
            this.actor.reactive=false;
            this.scroll.reactive=false;
            for(const entry of this.entries){
                entry.b.reactive=false;
                if(entry.pin)entry.pin.reactive=false;
            }
            if(this.actor.visible)move(this.actor,{translation_y:20*this.f,duration:167,onStopped:()=>this.dispose()},easeIn);
            else this.dispose();
        }
    }
    dispose(){
        const layer=this.layer;this.layer=null;
        if(this.b.context===this)this.b.context=null;
        layer?.destroy();
    }
    destroy(){
        this.close();
        if(this.layer)this.dispose();
    }
}
