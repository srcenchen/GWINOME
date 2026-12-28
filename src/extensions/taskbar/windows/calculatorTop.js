// GTK4/Wayland has no keep-above API. Observe one boolean window action
// exported by our calculator. Never make an unrelated window float, and
// preserve a pre-existing always-on-top choice.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

export class CalculatorTop{
    constructor(){
        this.windows=new Map();
        this.onMap=global.window_manager.connect_after('map',(_m,a)=>this.watch(a.meta_window));
        for(const a of global.get_window_actors())this.watch(a.meta_window);
    }
    watch(w){
        if(!w||this.windows.has(w)||w.get_window_type()!==Meta.WindowType.NORMAL||
            w.get_gtk_application_id()!=='org.gnome.Calculator'||w.get_wm_class()!=='org.gnome.Calculator')return;
        const bus=w.get_gtk_unique_bus_name(),path=w.get_gtk_window_object_path();
        if(!bus?.startsWith(':')||!path?.startsWith('/org/gnome/Calculator/window/'))return;
        try{
            const exe=GLib.file_read_link('/proc/'+w.get_pid()+'/exe');
            if(exe!==GLib.build_filenamev([GLib.get_home_dir(),'.local/lib/desktop-calculator/winbar-calculator']))return;
        }catch{return;}
        const group=Gio.DBusActionGroup.get(Gio.DBus.session,bus,path);
        const s={group,raised:false,ids:[]};
        this.windows.set(w,s);
        const sync=()=>{
            const state=group.get_action_state('compact');
            const on=state?.get_type_string()==='b'&&state.get_boolean();
            if(on&&!s.raised&&!w.is_above()){
                s.raised=true;w.make_above();
            }else if(!on&&s.raised){
                s.raised=false;
                if(w.is_above())w.unmake_above();
            }
        };
        for(const sig of ['action-added','action-state-changed','action-removed'])
            s.ids.push(group.connect(sig,(_g,name)=>{if(name==='compact')sync();}));
        s.id=w.connect('unmanaged',()=>this.forget(w,false));
        sync();
    }
    forget(w,restore){
        const s=this.windows.get(w);
        if(!s)return;
        this.windows.delete(w);
        w.disconnect(s.id);
        for(const id of s.ids)s.group.disconnect(id);
        if(restore&&s.raised&&w.is_above())w.unmake_above();
    }
    destroy(){
        global.window_manager.disconnect(this.onMap);
        for(const w of this.windows.keys())this.forget(w,true);
    }
}
