// The Rust model positions the 42px hit targets. Animate their texture
// children only, so the hover detector and preview anchor never move.
import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {move,press,existing} from '../ui/motion.js';
import {quiet} from './taskCycle.js';

export class TaskFace {
    constructor(kind,svg,f){
        this.unit=f;
        this.serial=0;
        const view=kind==='view', size=view?26:30;
        const root=this.root=new St.Widget({width:size*f,height:size*f,reactive:false});
        root.set_pivot_point(.5,.5);
        if(view){
            this.back=svg('view-base',size);
            root.add_child(this.back);
        }
        this.front=svg(kind,size);
        root.add_child(this.front);
    }
    bind(button){
        this.button=button;
        press(button,this.root,this.root);
        button.connectObject('notify::hover',()=>this.target(true),
            'notify::pressed',()=>this.target(false),
            'notify::mapped',()=>this.reset(),this.root);
        St.Settings.get().connectObject('notify::reduced-motion',()=>this.reset(),
            'notify::enable-animations',()=>this.reset(),this.root);
        this.root.connect('destroy',()=>{this.serial++;this.button=null;});
    }
    reset(){
        this.serial++;
        this.root.remove_all_transitions();
        this.root.set({scale_x:1,scale_y:1,translation_y:0});
        if(!this.back)return;
        for(const a of [this.front,this.back]){
            a.remove_all_transitions();
            a.set({translation_x:0,translation_y:0});
        }
    }
    target(hovered){
        const b=this.button;
        if(!b||!b.mapped||quiet()){this.reset();return;}
        const down=b.pressed, f=this.unit,id=++this.serial;
        if(!this.back)return;
        const offset=(a,x,y,after)=>{
            const opts={translation_x:x*f,translation_y:y*f,duration:167};
            if(after)opts.onComplete=after;
            move(a,opts,existing);
        };
        const close=()=>{
            if(id!==this.serial||!this.button)return;
            offset(this.back,0,0);
            offset(this.front,0,0);
        };
        if(down){
            offset(this.back,.55,-.55);
            offset(this.front,-.8,.8);
        }else if(hovered&&b.hover){
            // Briefly separate the panes, then return to their resting
            // overlap before the desktop strip appears at 385 ms.
            offset(this.back,-.45,.6);
            offset(this.front,.9,-1.9,close);
        }else close();
    }
}


// File icons can change in place during an upgrade. The worker sends
// a bounded PNG once, shared by every display and retained across paging.
export class TaskArtwork {
    constructor(){
        this.icons=new Map();
        this.version=-1;
        this.files=new Map();
    }
    observe(icons,changed){
        // Editors often replace just the logo, with no .desktop change.
        // Keep one local file watch per path; no periodic filesystem scans.
        const paths=new Set(Object.values(icons).filter(path=>path.startsWith('/')));
        for(const [path,monitor] of this.files){
            if(!paths.has(path)){
                monitor?.cancel();
                this.files.delete(path);
            }
        }
        for(const path of paths){
            if(this.files.has(path))continue;
            try{
                const monitor=Gio.File.new_for_path(path).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES,null);
                monitor.connect('changed',()=>{if(this.files.get(path)===monitor)changed();});
                this.files.set(path,monitor);
            }catch(_e){
                // A catalog or icon theme refresh still updates this entry.
                this.files.set(path,null);
            }
        }
    }
    destroy(){
        for(const monitor of this.files.values())monitor?.cancel();
        this.files.clear();
        this.icons.clear();
    }
    prepare(data){
        if(this.version!==data.revision){
            this.version=data.revision;
            this.icons.clear();
        }
        for(const frame of data.bars){
            for(const item of frame.items){
                if(!item.png||!item.texture||item.png.length>65536)continue;
                const bytes=new GLib.Bytes(GLib.base64_decode(item.png));
                this.icons.set(item.texture,Gio.BytesIcon.new(bytes));
            }
        }
    }
    icon(t,app){
        if(t.texture&&this.icons.has(t.texture))return this.icons.get(t.texture);
        if(t.id==='org.gnome.Ptyxis.desktop')return Gio.ThemedIcon.new('utilities-terminal');
        return app?.get_app_info()?.get_icon();
    }
    refresh(n,t,f,app){
        const pic=n.pic,g=this.icon(t,app);
        if(pic instanceof St.Icon){
            if(g&&!pic.gicon?.equal(g))pic.gicon=g;
            if(pic.icon_size!==t.size)pic.icon_size=t.size;
        }
        pic.set_position((t.dx??8)*f,(t.dy??8)*f);
        if(app)n.name=app.get_name();
        n.catalogVersion=this.version;
        n.sourceSize=t.size;
        n.texture=t.texture;
    }
}
