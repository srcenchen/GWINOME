// GNOME 51 owns the focus grab, dismissal, positioning and interactive moves.
// Adapt only the standard WM menu of an ordinary application window.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const directory=Gio.File.new_for_uri(import.meta.url).get_parent();
const context=()=>St.ThemeContext.get_for_stage(global.stage);
const still=()=>!St.Settings.get().enable_animations||St.Settings.get().reduced_motion===St.ReducedMotion.REDUCE;
const valid=w=>w?.get_compositor_private()?.get_parent()!=null;
const shift=Clutter.ModifierType.SHIFT_MASK;
const commands=[
    ['R','还原','restore'],['M','移动'],['S','大小'],['N','最小化','minimize'],
    ['X','最大化','maximize'],['C','关闭','close'],
];

function available(w,k){
    if(!valid(w))return false;
    const small=w.minimized,large=w.is_maximized(),normal=!small&&!large&&!w.is_fullscreen();
    switch(k){
    case 'R':return small||large;
    case 'M':return normal&&w.allows_move();
    case 'S':return normal&&w.allows_resize();
    case 'N':return !small&&w.can_minimize();
    case 'X':return (small||!large)&&w.can_maximize()&&!w.is_fullscreen();
    case 'C':return w.can_close();
    }
}

function run(w,k,event){
    if(!available(w,k))return;
    const time=event?.get_time()||global.get_current_time();
    switch(k){
    case 'R':
        if(w.minimized)w.unminimize();
        else w.unmaximize();
        Main.activateWindow(w,time);
        break;
    case 'X':
        if(w.minimized)w.unminimize();
        if(!w.is_maximized())w.maximize();
        Main.activateWindow(w,time);
        break;
    case 'M':case 'S':{
        const backend=global.stage.get_context().get_backend();
        const sprite=(event&&backend.get_sprite(global.stage,event))||backend.get_pointer_sprite(global.stage);
        if(!sprite)break;
        Main.activateWindow(w,time);
        w.begin_grab_op(k==='M'?Meta.GrabOp.KEYBOARD_MOVING:Meta.GrabOp.KEYBOARD_RESIZING_UNKNOWN,sprite,time,null);
        break;
    }
    case 'N':w.minimize();break;
    case 'C':w.delete(time);break;
    }
}

class Commands extends PopupMenu.PopupMenu {
    constructor(owner,win,anchor,up,keyboard){
        super(anchor,up ? 0.5 : 0,up?St.Side.BOTTOM:St.Side.TOP);
        this.owner=owner;
        this.win=win;
        this.actor.add_style_class_name('win-caption-pointer');
        this.box.add_style_class_name('win-caption-list');
        if(still())this.box.add_style_class_name('caption-quiet');
        this.actor.hide();
        Main.uiGroup.add_child(this.actor);
        this.rows=new Map();
        for(const [k,name,glyph] of commands){
            if(k==='C')this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            const row=new PopupMenu.PopupMenuItem(name+'('+k+')');
            row.label.x_expand=true;
            if(keyboard)row.label.clutter_text.set_markup(name+'(<u>'+k+'</u>)');
            const icon=new St.Icon({icon_size:16,y_align:Clutter.ActorAlign.CENTER});
            if(glyph){
                // Moving a window between displays can swap a cached icon
                // texture after layout. Allocate the new child for that frame.
                icon.connect('child-added',(a,child)=>{
                    if(!a.mapped||child.has_allocation()||!(a.layout_manager instanceof Clutter.BinLayout))return;
                    const box=a.get_allocation_box();
                    if(!child.has_allocation()&&box.get_width()>0&&box.get_height()>0)
                        a.layout_manager.allocate(a,a.get_theme_node().get_content_box(box));
                });
                icon.gicon=new Gio.FileIcon({file:directory.get_parent().get_child('icons').get_child('caption-'+glyph+'-symbolic.svg')});
            }
            else icon.set_size(16*context().scale_factor,16*context().scale_factor);
            row.insert_child_below(icon,row.label);
            if(k==='C'){
                row.label.add_style_class_name('caption-default');
                row.add_child(new St.Label({text:'Alt+F4',style_class:'caption-key',y_align:Clutter.ActorAlign.CENTER}));
            }
            this.addMenuItem(row);
            row.connect('activate',(_item,e)=>run(win,k,e));
            this.rows.set(k,row);
        }
        this.sync();
        win.connectObject('unmanaged',()=>this.close({animate:false}),
            'notify::minimized',()=>this.sync(),'size-changed',()=>this.sync(),this.actor);
        Main.layoutManager.connectObject('monitors-changed',()=>this.close({animate:false}),this.actor);
        this.actor.connect('captured-event',(_actor,e)=>this.key(e));
        this.connect('activate',()=>{if(valid(win))win.check_alive(global.get_current_time());});
        this.connect('menu-closed',()=>this.retire());
        owner.animate(this.actor,'menu',{menu:[150,92,up?9:-9]});
    }
    sync(){
        for(const [k,row] of this.rows)row.setSensitive(available(this.win,k));
    }
    key(e){
        if(!this.isOpen||e.type()!==Clutter.EventType.KEY_PRESS)return Clutter.EVENT_PROPAGATE;
        const mods=e.get_state(),code=e.get_key_symbol();
        if(mods&(Clutter.ModifierType.CONTROL_MASK|Clutter.ModifierType.SUPER_MASK))return Clutter.EVENT_PROPAGATE;
        if((mods&shift)&&code===Clutter.KEY_F10){
            this.owner.more(this);
            return Clutter.EVENT_STOP;
        }
        const targets=[...this.rows.values()].filter(row=>row.sensitive);
        if(code===Clutter.KEY_Home||code===Clutter.KEY_End||
            (code===Clutter.KEY_Up&&global.stage.key_focus===this.actor)){
            targets.at(code===Clutter.KEY_Home?0:-1)?.grab_key_focus();
            return Clutter.EVENT_STOP;
        }
        const k=code===Clutter.KEY_F4&&(mods&Clutter.ModifierType.MOD1_MASK)
            ?'C':String.fromCodePoint(Clutter.keysym_to_unicode(code)).toUpperCase();
        const row=this.rows.get(k);
        if(!row)return Clutter.EVENT_PROPAGATE;
        if(row.sensitive&&available(this.win,k))row.activate(e);
        return Clutter.EVENT_STOP;
    }
    open(){
        super.open({animate:!still(),triggerEvent:null});
        this.actor.grab_key_focus();
    }
    close(params={}){
        if(!this.isOpen)return false;
        return super.close({...params,animate:params.animate!==false&&!still()&&this.actor.has_allocation()});
    }
    retire(){
        // With reduced motion menu-closed can precede the native popModal.
        if(this.pending||this.disposed)return;
        this.pending=GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
            this.pending=0;
            this.destroy();
            return GLib.SOURCE_REMOVE;
        });
    }
    destroy(){
        if(this.disposed)return;
        this.disposed=true;
        if(this.pending)GLib.source_remove(this.pending);
        if(this.owner.menu===this)this.owner.menu=null;
        this.actor.remove_all_transitions();
        super.destroy();
        this.sourceActor.destroy();
    }
}

export class WindowMenus {
    constructor(animate){
        this.animate=animate;
        const host=Main.wm._windowMenuManager;
        if(!host?._manager||!host.showWindowMenuForWindow)return;
        this.style=directory.get_child('windowMenu.css');
        context().get_theme().load_stylesheet(this.style);
        this.host=host;
        this.desc=Object.getOwnPropertyDescriptor(host,'showWindowMenuForWindow');
        this.original=host.showWindowMenuForWindow;
        this.hook=(win,type,rect)=>{
            if(type===Meta.WindowMenuType.WM&&!(global.get_pointer()[2]&shift)&&this.allowed(win)){
                const r=win.get_frame_rect();
                const keyboard=rect.x===r.x&&rect.y===r.y;
                const dy=keyboard?(win.get_wm_class()==='org.kde.dolphin'?32:44)*context().scale_factor:0;
                this.show(win,rect.x,rect.y+dy,false,keyboard);
            }else this.native(win,type,rect);
        };
        host.showWindowMenuForWindow=this.hook;
    }
    allowed(win){
        return this.host&&Main.sessionMode.hasWmMenus&&!Main.sessionMode.isLocked&&
            Main.actionMode===Shell.ActionMode.NORMAL&&!St.Settings.get().high_contrast&&
            valid(win)&&win.get_window_type()===Meta.WindowType.NORMAL&&!win.is_fullscreen();
    }
    fromBar(win,source,bridge){
        if(!this.allowed(win)||!source?.mapped)return false;
        const [x,y]=source.get_transformed_position();
        const [w]=source.get_transformed_size();
        const menu=this.show(win,x+w/2,y-6*context().scale_factor,true,false);
        bridge.context=menu;
        menu.connect('open-state-changed',(_menu,open)=>{
            if(!open&&bridge.context===menu)bridge.context=null;
        });
        return true;
    }
    native(win,type,rect){
        // GNOME 51 opens its source widget and reads its screen bounds
        // within the same frame, too. Prime the first allocation only.
        const a=this.host._sourceActor;
        if(type===Meta.WindowMenuType.WM&&Main.sessionMode.hasWmMenus&&a&&!a.has_allocation()){
            a.set_size(Math.max(1,rect.width),Math.max(1,rect.height));
            a.set_position(rect.x,rect.y);
            a.show();
            a.allocate(new Clutter.ActorBox({x1:a.x,y1:a.y,x2:a.x+a.width,y2:a.y+a.height}));
        }
        this.original.call(this.host,win,type,rect);
    }
    more(menu){
        const {win,sourceActor:a}=menu;
        const rect={x:a.x,y:a.y,width:1,height:1};
        menu.close({animate:false});
        if(this.allowed(win))this.native(win,Meta.WindowMenuType.WM,rect);
    }
    show(win,x,y,up,keyboard){
        this.menu?.destroy();
        const anchor=new St.Widget({x:Math.round(x),y:Math.round(y),width:1,height:1,reactive:false});
        Main.uiGroup.add_child(anchor);
        // A new source placed and opened within one input event has not
        // participated in the stage layout yet. Give BoxPointer a live rect.
        if(!anchor.has_allocation())anchor.allocate(new Clutter.ActorBox({
            x1:anchor.x,y1:anchor.y,x2:anchor.x+1,y2:anchor.y+1,
        }));
        const menu=this.menu=new Commands(this,win,anchor,up,keyboard);
        this.host._manager.addMenu(menu);
        menu.open();
        return menu;
    }
    destroy(){
        const host=this.host;
        if(!host)return;
        this.menu?.destroy();
        if(host.showWindowMenuForWindow===this.hook){
            if(this.desc)Object.defineProperty(host,'showWindowMenuForWindow',this.desc);
            else delete host.showWindowMenuForWindow;
        }
        context().get_theme().unload_stylesheet(this.style);
        this.host=null;
    }
}
