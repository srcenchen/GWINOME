// Optional, local application destinations. The Rust jump-list reader
// checks identity, age, private flags and file eligibility before display.
import C from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {morph} from './searchStrip.js';

const namesFor=(r,info)=>{
    const aliases={
        'org.gnome.TextEditor.desktop':['Text Editor','TextEditor','gnome-text-editor'],
        'org.gnome.Loupe.desktop':['Loupe','Image Viewer'],
        'org.gnome.Papers.desktop':['Papers','Document Viewer'],
    };
    const exe=info.get_executable();
    return [r.id.replace(/\.desktop$/,''),info.get_name(),info.get_display_name(),
        exe&&GLib.path_get_basename(exe),info.get_startup_wm_class?.(),...aliases[r.id]??[]].filter(Boolean);
};
const vertical=C.Orientation.VERTICAL;
const mid=C.ActorAlign.CENTER;
export class SearchHistory {
    constructor(finder,r,list,info){
        this.finder=finder;
        this.info=info;
        this.record=r;
        this.list=list;
        this.buttons=[];
        const f=finder.factor;
        this.clip=new St.Widget({clip_to_allocation:true,height:0,x_expand:true});
        this.commands=new St.BoxLayout({orientation:vertical,width:finder.deck.width-16*f,style:'spacing:1px;'});
        this.clip.add_child(this.commands);
        const line=new St.BoxLayout({x_expand:true,y_align:mid,style:'padding:0 8px;'});
        line.add_child(new St.Widget({style_class:'fd-rule',y_align:mid,x_expand:true}));
        const gicon=Gio.icon_new_for_string(finder.owner.path+'/icons/center-chevron.svg');
        this.arrow=new St.Icon({gicon,icon_size:14,y_align:mid,x_align:mid});
        this.arrow.set_pivot_point(.5,.5);
        this.flip=new St.Button({child:this.arrow,width:34*f,height:27*f,reactive:true,
            track_hover:true,can_focus:true,style_class:'fd-back',style:'padding:0;border-radius:5px;'});
        this.flip.connect('clicked',()=>this.expand(!this.expanded,true));
        line.add_child(this.flip);
        list.add_child(line);
        list.add_child(this.clip);
        this.expanded=false;
        this.flip.accessible_name='展开更多操作';
    }
    load(runFind){
        const f=this.finder,age=f.maxAge(),info=this.info,id=this.record.id;
        const folders=id==='org.gnome.Nautilus.desktop';
        if(!info||!age||!folders&&!(info.supports_uris()||info.supports_files())){
            this.expand(true,false);
            return;
        }
        const req={jump:true,names:namesFor(this.record,info),age,folders,pins:[]};
        this.stop=runFind(f.owner,req,data=>{
            this.stop=null;
            if(f.history!==this||!f.live()||!f.active||f.selected!==this.record||!f.maxAge())return;
            const items=data?.recent?.slice(0,6)??[];
            if(!items.length){
                if(this.untouched!==false)this.expand(true,false);
                return;
            }
            this.list.add_child(new St.Label({text:folders?'最近使用的文件夹':'最近使用',
                style:'font-size:13px;font-weight:600;padding:10px 16px 6px;'}));
            for(const item of items){
                const row=new St.BoxLayout({style_class:'fd-action-row',y_align:mid,x_expand:true});
                row.add_child(f.picture(item,18));
                row.add_child(new St.Label({text:item.name,style_class:'fd-title',y_align:mid,x_expand:true}));
                const b=new St.Button({child:row,style_class:'fd-action',accessible_name:item.name,
                    reactive:true,can_focus:true,track_hover:true});
                const launch=()=>{
                    if(f.history!==this||!f.live()||!f.maxAge())return;
                    f.owner.close(true);
                    try{
                        info.launch([Gio.File.new_for_path(item.path)],global.create_app_launch_context(global.get_current_time(),-1));
                    }catch(_e){Main.notifyError('无法打开项目','请确认文件和应用仍然可用。');}
                };
                b.connect('clicked',launch);
                f.bindFile(b,{...item,launch});
                this.list.add_child(b);
                this.buttons.push(b);
            }
        });
    }
    expand(on,animate){
        if(animate)this.untouched=false;
        this.expanded=on;
        this.flip.accessible_name=on?'收起更多操作':'展开更多操作';
        this.flip.checked=on;
        const h=this.commands.get_preferred_height(this.commands.width)[1];
        for(const c of this.commands.get_children()){
            c.can_focus=on;
            c.reactive=on;
        }
        const ms=animate?(on?246:184):0;
        morph(this.clip,{height:on?h:0,opacity:on?255:0},ms);
        morph(this.arrow,{rotation_angle_z:on?180:0},ms);
    }
    cancel(){this.stop?.();this.stop=null;}
}
