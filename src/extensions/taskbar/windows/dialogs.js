// Keep the native Shell dialog and all of its handlers. Only decorate the
// inner panel of these three GNOME 51 types. Never grab focus or handle input events.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ModalDialog, State} from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {enter,leave,move,standard} from '../ui/motion.js';
import {quiet} from '../bar/taskCycle.js';

const kinds=new Set(['EndSessionDialog','DisplayChangeDialog','AudioDeviceSelectionDialog']);
const directory=Gio.File.new_for_uri(import.meta.url).get_parent();
const audioNames=new Map([
    ['audio-headphones-symbolic','headphones'],
    ['audio-headset-symbolic','headset'],
    ['audio-input-microphone-symbolic','mic'],
]);
const factor=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;

export class DialogSurfaces {
    constructor(){
        this.items=new Map();
        this.hooks=[];
        const group=Main.layoutManager.modalDialogGroup;
        this.listen(group,'child-added',(_parent,dialog)=>this.watch(dialog));
        for(const d of group.get_children())this.watch(d);
        const refresh=()=>{
            for(const item of this.items.values()){
                this.reset(item);
                if(item.d.mapped)this.decorate(item);
            }
        };
        for(const prop of ['high-contrast','color-scheme','reduced-motion','enable-animations'])
            this.listen(St.Settings.get(),'notify::'+prop,refresh);
        this.listen(St.ThemeContext.get_for_stage(global.stage),'notify::scale-factor',refresh);
        this.listen(Main.layoutManager,'monitors-changed',refresh);
    }
    listen(obj,signal,callback){
        const id=obj.connect(signal,callback);
        this.hooks.push(()=>obj.disconnect(id));
    }
    watch(d){
        // child-added is emitted in ModalDialog._init(), before dialogLayout exists.
        if(!(d instanceof ModalDialog)||!kinds.has(d.constructor.name)||this.items.has(d))return;
        const item={d,ids:[],later:0,card:null};
        this.items.set(d,item);
        item.ids.push(d.connect('destroy',()=>{
            this.cancel(item);
            this.items.delete(d);
        }));
        item.ids.push(d.connect('notify::mapped',()=>{
            if(!d.mapped)this.reset(item);
        }));
        item.ids.push(d.connect('notify::state',()=>{
            if(d.state===State.OPENING)this.animate(item,true);
            else if(d.state===State.CLOSING)this.animate(item,false);
            else if(d.state===State.CLOSED)this.reset(item);
        }));
        if(d.mapped)this.decorate(item);
    }
    decorate(item){
        const {d}=item;
        const card=d.dialogLayout?._dialog;
        const manager=d.buttonLayout?.layout_manager;
        const m=Main.layoutManager.currentMonitor??Main.layoutManager.primaryMonitor;
        if(!card||!(manager instanceof Clutter.BoxLayout)||!m||m.width<550*factor()||
            m.height<402*factor()||Main.sessionMode.isLocked||Main.sessionMode.isGreeter||
            St.Settings.get().high_contrast||Main.getStyleVariant()==='dark')return false;
        if(!item.card){
            item.card=card;
            item.spacing=manager.spacing;
            item.pivot=card.get_pivot_point();
            item.manager=manager;
            manager.spacing=Math.round(8*factor());
            card.set_pivot_point(.5,.5);
            card.add_style_class_name('win-content-dialog');
            if(quiet())card.add_style_class_name('win-dialog-still');
            if(d.constructor.name==='AudioDeviceSelectionDialog')this.audio(item);
        }
        return true;
    }
    audio(item){
        item.icons=[];
        for(const button of item.d._selectionBox?.get_children()??[]){
            const icon=button.child?.get_first_child();
            if(!(icon instanceof St.Icon))continue;
            const original=icon.icon_name;
            const name=audioNames.get(original);
            if(!name)continue;
            const file=directory.get_parent().get_child('icons').get_child('dialog-'+name+'-symbolic.svg');
            if(!file.query_exists(null))continue;
            const pivot=icon.get_pivot_point();
            icon.gicon=new Gio.FileIcon({file});
            icon.set_pivot_point(.5,.5);
            const id=button.connect('notify::pressed',()=>{
                if(!icon.mapped||quiet())return;
                const size=button.pressed?.88:1;
                move(icon,{scale_x:size,scale_y:size,duration:167},
                    button.pressed?enter:standard);
            });
            item.icons.push({button,icon,original,pivot,id});
        }
    }
    animate(item,opening){
        this.cancel(item);
        const {d}=item;
        if(opening&&!this.decorate(item))return;
        if(!item.card||quiet())return;
        const card=item.card;
        if(opening&&!d.mapped)card.set_scale(.94,.94);
        // GNOME creates the fade after notifying state. Adjust the existing
        // transition before painting. Don't replace its completion callback.
        item.later=global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW,()=>{
            item.later=0;
            if(!card.mapped||quiet()||d.state!==(opening?State.OPENING:State.CLOSING)){
                card.set_scale(1,1);
                return GLib.SOURCE_REMOVE;
            }
            const fade=d.get_transition('opacity');
            if(fade){
                const duration=fade.get_duration();
                fade.set_progress_mode(Clutter.AnimationMode.LINEAR);
                if(duration>0)fade.set_duration(83);
            }
            const scale=opening?1:.94;
            move(card,{scale_x:scale,scale_y:scale,duration:opening?250:167},opening?enter:leave);
            return GLib.SOURCE_REMOVE;
        });
    }
    cancel(item){
        if(item.later)global.compositor.get_laters().remove(item.later);
        item.later=0;
    }
    reset(item){
        this.cancel(item);
        const c=item.card;
        if(!c)return;
        c.remove_transition('scale-x');
        c.remove_transition('scale-y');
        c.set_scale(1,1);
        c.set_pivot_point(...item.pivot);
        item.manager.spacing=item.spacing;
        for(const {button,icon,original,pivot,id} of item.icons??[]){
            button.disconnect(id);
            icon.remove_transition('scale-x');
            icon.remove_transition('scale-y');
            icon.set_scale(1,1);
            icon.set_pivot_point(...pivot);
            icon.icon_name=original;
        }
        item.icons=null;
        c.remove_style_class_name('win-content-dialog');
        c.remove_style_class_name('win-dialog-still');
        item.card=null;
    }
    destroy(){
        this.hooks.splice(0).forEach(remove=>remove());
        for(const item of this.items.values()){
            item.ids.forEach(id=>item.d.disconnect(id));
            this.reset(item);
        }
        this.items.clear();
    }
}
