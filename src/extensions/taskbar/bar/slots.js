// Bind the visible task order, including running apps and scrolled items.
// Leave non-default GNOME accelerators alone, and return native handlers
// when the extension unloads. No persistent desktop keybindings are edited.
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const flags=Meta.KeyBindingFlags.IGNORE_AUTOREPEAT;
const normal=Shell.ActionMode.NORMAL;
function chord(s){
    return (s.toLowerCase().replaceAll('<primary>','<control>').match(/<[^>]+>|[^<>]+/g)??[]).sort().join('');
}
function reservations(prefs){
    const used=new Set();
    for(const s of [prefs,new Gio.Settings({schema_id:'org.gnome.desktop.wm.keybindings'}),
        new Gio.Settings({schema_id:'org.gnome.settings-daemon.plugins.media-keys'})]){
        for(const key of s.settings_schema.list_keys()){
            if(s.get_value(key).get_type_string()!=='as')continue;
            for(const value of s.get_strv(key)){
                if(value.toLowerCase().includes('super'))used.add(chord(value));
            }
        }
    }
    return used;
}
export class TaskSlots{
    constructor(b){
        this.b=b;
        this.extra=new Map();
        this.native=[];
        const prefs=new Gio.Settings({schema_id:'org.gnome.shell.keybindings'});
        const wm=Main.wm,display=global.display;
        const reserved=reservations(prefs);
        const grab=(key,slot,mode)=>{
            if(reserved.has(chord(key)))return;
            const action=display.grab_accelerator(key,flags);
            if(action===Meta.KeyBindingAction.NONE)return;
            const name=Meta.external_binding_name_for_action(action);
            wm.allowKeybinding(name,normal);
            this.extra.set(action,{slot,mode,name});
        };
        for(let i=1;i<=10;i++){
            const digit=i%10;
            grab('<Super><Alt>'+digit,i-1,'list');
            grab('<Super><Shift>'+digit,i-1,'new');
            if(!digit){
                grab('<Super>0',9,'switch');
                grab('<Super><Control>0',9,'last');
                continue;
            }
            for(const [prefix,fn,mode] of [
                ['switch-to-application-',wm._switchToApplication,'switch'],
                ['open-new-window-application-',wm._openNewApplicationWindow,'last'],
            ]){
                const name=prefix+digit;
                if(!fn||!prefs.get_value(name).equal(prefs.get_default_value(name)))continue;
                if(!display.remove_keybinding(name))continue;
                const restore=()=>wm.addKeybinding(name,prefs,flags,normal|Shell.ActionMode.OVERVIEW,fn.bind(wm));
                const h=wm.addKeybinding(name,prefs,flags,normal|Shell.ActionMode.OVERVIEW,(...args)=>{
                    if(Main.actionMode!==normal||!prefs.get_value(name).equal(prefs.get_default_value(name)))
                        fn.apply(wm,args);
                    else this.fire(i-1,mode);
                });
                if(h===Meta.KeyBindingAction.NONE){restore();continue;}
                this.native.push(()=>{wm.removeKeybinding(name);restore();});
            }
        }
        this.signal=display.connect('accelerator-activated',(_d,n)=>{
            const key=this.extra.get(n);
            if(key)this.fire(key.slot,key.mode);
        });
    }
    fire(slot,mode){
        if(this.b.stopped||Main.actionMode!==normal||Main.sessionMode.isLocked)return;
        const m=Main.layoutManager;
        const item=this.b.monitors.get(m.currentMonitor?.index)??this.b.monitors.get(m.primaryIndex);
        if(!item||!item.order?.[slot])return;
        this.b.thumbnails.reset();
        this.b.behavior.reveal(item);
        this.b.send({type:'number',monitor:item.monitor.index,slot,mode,preview:true});
    }
    destroy(){
        global.display.disconnect(this.signal);
        for(const [n,{name}] of this.extra){
            global.display.ungrab_accelerator(n);
            Main.wm.allowKeybinding(name,Shell.ActionMode.NONE);
            delete Main.wm._allowedKeybindings[name];
        }
        this.extra.clear();
        for(const restore of this.native)restore();
        this.native=[];
    }
}
