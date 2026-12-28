// Live Start / Win+S search. The Rust process owns ranking and local
// filename discovery. The shell only launches known apps and local URIs.
import {SearchStrip,morph,slimScroll} from './searchStrip.js';
import {SearchHistory} from './searchHistory.js';
import {quiet} from '../bar/taskCycle.js';
import {startPicture} from './startDeck.js';
import Clutter from 'gi://Clutter';
import GioUnix from 'gi://GioUnix';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,press,enter,leave,existing} from '../ui/motion.js';

const K=Clutter,mid=K.ActorAlign.CENTER,left=K.ActorAlign.START;
const panelNames='about applications background bluetooth color datetime display keyboard mouse multitasking network notifications online-accounts power printers privacy region search sharing sound system universal-access users wacom wellbeing wifi wwan'.split(' ');
const kinds={all:'全部',app:'应用',doc:'文档',setting:'设置',folder:'文件夹',photo:'照片',music:'音乐',video:'视频',file:'文件',recent:'最近使用'};
const firefoxHints='火狐 火狐浏览器 huohu';
const alias={
    'org.gnome.Calculator':'calc calculator jisuanqi jsq',
    'org.gnome.TextEditor':'notepad jishiben 记事本 wbbjq',
    'org.gnome.Ptyxis':'cmd terminal zhongduan 命令提示符 命令行',
    'org.gnome.Settings':'settings shezhi control 控制面板',
    'org.gnome.Nautilus':'explorer files wenjian 文件管理器 资源管理器',
    'org.gnome.Resources':'资源监视器 resources',
    'local.winbar.TaskManager':'taskmgr task manager 任务管理器 renwuguanliqi rwglq',
    'org.gnome.Loupe':'照片 看图 photos','org.gnome.Snapshot':'相机 camera',
    'firefox':firefoxHints,'firefox_firefox':firefoxHints,
    'google-chrome':'谷歌 浏览器 chrome',
    'local.winbar.TaskbarSettings':'任务栏 renwulan taskbar',
    'mouse':'shubiao 触控板 自然滚动','display':'显示器 屏幕 分辨率 缩放',
    'universal-access':'无障碍 辅助功能','background':'壁纸 桌面背景 个性化',
    'keyboard':'键盘 输入法 热键 快捷键','wifi':'无线网络','sound':'音量 声音 音频 扬声器'
};
const vertical=K.Orientation.VERTICAL;
const box=(style_class='',props={})=>new St.BoxLayout({style_class,...props});
const column=(style_class='',props={})=>box(style_class,{orientation:vertical,...props});
const icon=(icon_name,icon_size=16)=>new St.Icon({icon_name,icon_size,y_align:mid});
function label(text,style_class='',props={}){
    const a=new St.Label({text,style_class,y_align:mid,...props});
    a.clutter_text.set_single_line_mode(true);
    a.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
    return a;
}
function button(name,child,run,cls){
    const b=new St.Button({style_class:cls,child,can_focus:true,reactive:true,track_hover:true,accessible_name:name});
    b.connect('clicked',run);
    return b;
}
function age(at){
    if(!at)return '';
    const dt=GLib.DateTime.new_from_unix_local(at);
    if(!dt)return '';
    const now=GLib.DateTime.new_now_local();
    const seconds=Math.max(0,now.to_unix()-at);
    if(seconds<60)return '刚刚';
    if(seconds<3600)return Math.floor(seconds/60)+' 分钟前';
    if(now.format('%F')===dt.format('%F'))return Math.floor(seconds/3600)+' 小时前';
    if(now.add_days(-1).format('%F')===dt.format('%F'))return '昨天';
    return dt.format(now.get_year()===dt.get_year()?'%-m 月 %-d 日':'%Y/%-m/%-d');
}
const keyOf=r=>r?.id??r?.path;
const keyName=(app)=>app.get_id().replace(/\.desktop$/,'');
export function runFind(owner,model,done){
    const options=Gio.SubprocessFlags.STDIN_PIPE|Gio.SubprocessFlags.STDOUT_PIPE|Gio.SubprocessFlags.STDERR_SILENCE;
    let child,deadline=0,alive=true;
    const finish=data=>{
        if(!alive)return;
        alive=false;
        if(deadline)GLib.source_remove(deadline);
        done(data);
    };
    try {
        child=Gio.Subprocess.new([owner.path+'/winbar','--find'],options);
        child.communicate_utf8_async(JSON.stringify(model),null,(p,r)=>{
            let data;
            try {
                const [,out]=p.communicate_utf8_finish(r);
                if(alive&&p.get_successful())data=JSON.parse(out);
            }catch(_e){}
            finish(data);
        });
        deadline=GLib.timeout_add(GLib.PRIORITY_DEFAULT,2100,()=>{
            deadline=0;child.force_exit();finish(null);return GLib.SOURCE_REMOVE;
        });
    } catch(_e){finish(null);}
    return ()=>{if(!alive)return;alive=false;if(deadline)GLib.source_remove(deadline);child?.force_exit();};
}

export class Finder{
    constructor(owner,parts){
        this.owner=owner;
        Object.assign(this,parts);
        this.active=false;this.recent=[];this.capacity=parts.capacity??(this.m.height/this.factor>=980?6:4);
        this.kind='all';
        this.entries=[];
        // Resolve desktop files once per application catalogue, including
        // when Start was rebuilt after search or a monitor switch.
        const bridge=owner.bridge;
        if(bridge.panelRevision!==bridge.revision||!bridge.searchPanels){
            const panels=new Map();
            for(const name of panelNames){
                const info=GioUnix.DesktopAppInfo.new('gnome-'+name+'-panel.desktop');
                if(info)panels.set(name,info);
            }
            bridge.searchPanels=panels;
            bridge.panelRevision=bridge.revision;
        }
        this.panels=bridge.searchPanels;
        this.privacy=new Gio.Settings({schema_id:'org.gnome.desktop.privacy'});
        this.policy=this.privacy.connect('changed',(_s,key)=>{
            if(!this.live()||!['remember-recent-files','recent-files-max-age','remember-app-usage'].includes(key))return;
            this.dismiss();this.recent=[];
            if(this.active){this.resetList();this.query(true);}
            else this.loadRecent();
        });
        this.layer.connect('destroy',()=>{
            this.disposed=true;
            this.privacy.disconnect(this.policy);
            this.cancel();
        });
        this.root=column('fd-pane',{visible:false});
        this.body.add_child(this.root);
        this.strip=new SearchStrip(this,kinds);
        this.bar=this.strip.host;
        this.filters=this.strip.tabs;
        this.body.set_style('padding:31px 31px 0;');
        this.root.add_child(this.bar);
        const H=this.scroll.height+60*this.factor;
        this.content=box('fd-results',{height:H,style:'spacing:4px;'});
        this.root.add_child(this.content);
        this.view=new St.ScrollView({x_expand:true,height:H,overlay_scrollbars:true});
        this.view.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        this.items=column('fd-items',{x_expand:true,style:'padding:0 14px 0 4px;'});
        this.view.set_child(this.items);
        slimScroll(this.view);
        this.content.add_child(this.view);
        this.deck=column('fd-deck',{visible:false,x_expand:false,
            style:'border-radius:8px;box-shadow:0 1px 4px rgba(0,0,0,.035);'});
        this.content.add_child(this.deck);
        this.entry.clutter_text.connect('text-changed',()=>{
            if(this.silent||!this.live())return;
            if(!this.entry.get_text().trim()&&this.active&&!this.direct&&this.kind==='all'){this.back();return;}
            if(!this.active)this.show('all',false);
            else this.query();
        });
        this.entry.clutter_text.connect('activate',()=>{
            if(!this.active)return;
            if(this.waiting)this.enter=true;
            else if(this.selected)this.open(this.selected);
        });
    }
    live(){return !this.disposed&&this.owner._session?.layer===this.layer;}
    maxAge(){return this.privacy.get_boolean('remember-recent-files')?this.privacy.get_int('recent-files-max-age'):0;}
    usage(){
        if(!this.privacy.get_boolean('remember-app-usage'))return [];
        return Shell.AppUsage.get_default().get_most_used().map(a=>a.get_id()).filter(id=>this.owner.bridge.catalogIndex.has(id));
    }
    model(){
        const used=this.usage(),pins=this.owner.bridge.pins.startList(),list=[];
        for(const a of this.owner.bridge.catalog??[]){
            const info=a.get_app_info(),id=a.get_id(),n=keyName(a);
            const hints=[n,a.get_name(),info?.get_executable(),alias[n]??''].join(' ');
            const words=[info?.get_generic_name(),...info?.get_keywords?.()??[]].join(' ');
            const i=used.indexOf(id),j=pins.indexOf(id);
            const weight=i>=0?Math.max(15,28-i):j>=0?Math.max(2,14-j):0;
            list.push(['app',id,this.appName(a),hints,words,weight]);
        }
        for(const [n,info] of this.panels){
            list.push(['setting',n,info.get_name(),n+' '+(alias[n]??''),info.get_keywords()?.join(' ')??'',0]);
        }
        return list;
    }
    cancel(){
        this.history?.cancel();
        this.stopScroll();
        if(this.timer)GLib.source_remove(this.timer);
        this.timer=0;this.abort?.();this.abort=null;
        this.enter=false;this.waiting=false;
    }
    sleep(){this.dismiss(true);this.cancel();this.recent=[];}
    onOpen(direct){
        if(this.active){this.query(true);return;}
        if(direct)this.show('all');
        else this.loadRecent();
    }
    loadRecent(){
        if(!this.recBox||this.active||!this.live())return;
        this.cancel();
        this.recent=[];
        this.recommend();
        const days=this.maxAge();
        if(!days)return;
        // Avoid forking the history reader in the click/key handler. If
        // the user types or closes Start first, cancel before spawning.
        const id=GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
            this.abort=null;
            if(!this.live()||this.active||days!==this.maxAge())return GLib.SOURCE_REMOVE;
            this.abort=runFind(this.owner,{home:true,age:days},data=>{
                if(!this.live()||this.active)return;
                this.recent=data?.rows??[];
                this.recommend();
            });
            return GLib.SOURCE_REMOVE;
        });
        this.abort=()=>GLib.source_remove(id);
    }
    picture(r,size){
        if(r.kind==='app'){
            const a=this.owner.bridge.catalogIndex.get(r.id);
            if(a)return startPicture(a,null,size,this.factor,this.m);
        }
        if(r.kind==='setting')return icon('org.gnome.Settings',size);
        if(r.kind==='folder')return icon('folder',size);
        const [type]=Gio.content_type_guess(r.name,null);
        return startPicture(null,Gio.content_type_get_icon(type),size,this.factor,this.m);
    }
    open(r,location=false){
        if(!r)return;
        const app=r.kind==='app'?this.owner.bridge.catalogIndex.get(r.id):null;
        const settings=this.panels.get(r.id);
        const path=location?(r.path??app?.get_app_info()?.get_filename()):r.path;
        this.owner.close();
        try{
            if(app&&!location){app.activate();return;}
            const ctx=global.create_app_launch_context(global.get_current_time(),-1);
            if(settings){settings.launch([],ctx);return;}
            if(!path)return;
            if(location){
                const nautilus='/usr/bin/nautilus';
                if(GLib.file_test(nautilus,GLib.FileTest.IS_EXECUTABLE)){
                    // Pass the path as a distinct argument, including spaces.
                    Gio.Subprocess.new([nautilus,'--select',path],Gio.SubprocessFlags.NONE);
                    return;
                }
            }
            const file=Gio.File.new_for_path(path);
            const uri=(location?file.get_parent():file).get_uri();
            Gio.AppInfo.launch_default_for_uri_async(uri,ctx,null,(_o,result)=>{
                try {Gio.AppInfo.launch_default_for_uri_finish(result);}
                catch(_e){Main.notifyError('无法打开项目','请确认项目仍然存在，并已安装可用的应用。');}
            });
        }catch(_e){Main.notifyError('无法打开项目','请确认项目仍然可用。');}
    }
    bindFile(b,r){
        b._fileHit=r;
        b.connect('button-press-event',(_a,e)=>{
            if(e.get_button()!==3)return K.EVENT_PROPAGATE;
            this.fileMenu(r,...e.get_coords());
            return K.EVENT_STOP;
        });
    }
    dismiss(immediate=false){
        if(immediate)this.retiring?.destroy();
        if(!this.popup)return;
        const card=this.popup;
        this.popup=null;
        if(this.live())this.entry.grab_key_focus();
        if(immediate||!this.live()||quiet()){card.destroy();return;}
        this.retiring=card;
        card.connect('destroy',()=>{if(this.retiring===card)this.retiring=null;});
        card.reactive=false;
        for(const row of card.get_children())row.reactive=row.can_focus=false;
        move(card,{translation_y:20*this.factor,duration:167,onComplete:()=>card.destroy()},leave);
    }
    options(){
        const [x,y]=this.strip.tool.get_transformed_position();
        const settings=[['search','搜索设置','system-search-symbolic'],['privacy','隐私设置','security-high-symbolic']];
        const items=settings.filter(([id])=>this.panels.has(id))
            .map(([id,title,ico])=>[title,ico,()=>this.open({kind:'setting',id})]);
        items.push(['开始菜单设置','preferences-system-symbolic',()=>{
            this.owner.close();
            Gio.Subprocess.new([this.owner.path+'/winbar-settings','start'],Gio.SubprocessFlags.NONE);
        }]);
        this.menuAt(x+this.strip.tool.width,y+this.strip.tool.height+5*this.factor,items,true);
    }
    fileMenu(r,x,y){
        this.menuAt(x,y,[
            ['打开','window-new-symbolic',r.launch??(()=>this.open(r))],
            ['打开文件所在的位置','folder-open-symbolic',()=>this.open(r,true)],
            ['复制路径','edit-copy-symbolic',()=>St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD,r.path)],
        ]);
    }
    menuAt(x,y,items,right=false){
        if(!this.live())return;
        this.dismiss(true);
        const menu=this.popup=column('flow-power fd-menu',{reactive:true});
        const add=(text,symbol,run)=>{
            const row=box('fd-action-row',{x_expand:true});
            row.add_child(icon(symbol));
            row.add_child(label(text,'fd-title',{x_expand:true}));
            const b=button(text,row,()=>{this.dismiss();run();},'fd-action');
            menu.add_child(b);
        };
        for(const args of items)add(...args);
        const f=this.factor;
        this.layer.add_child(menu);
        const [,w]=menu.get_preferred_width(-1),[,h]=menu.get_preferred_height(w);
        const area=this.owner.bridge.behavior.area(this.m.index);
        if(right)x-=w;
        menu.set_position(Math.round(Math.max(area.x+6*f,Math.min(x,area.x+area.width-w-8*f))),
                          Math.round(Math.max(area.y+6*f,Math.min(y,area.y+area.height-h-8*f))));
        menu.translation_y=20*f;
        move(menu,{translation_y:0,duration:250},enter);
        menu.get_first_child().grab_key_focus();
    }
    capture(e){
        const key=e.type()===K.EventType.KEY_PRESS?e.get_key_symbol():null;
        if(this.popup){
            if(key===K.KEY_Escape||e.type()===K.EventType.SCROLL){this.dismiss();return true;}
            if(e.type()===K.EventType.BUTTON_PRESS&&!this.popup.contains(global.stage.get_event_actor(e))){
                this.dismiss();return true;
            }
            return false;
        }
        // The Start-wide right-click menu is handled in the capture phase.
        // Route file actions here as well so the generic menu can't win.
        if(!this.active&&e.type()===K.EventType.BUTTON_PRESS&&e.get_button()===3){
            for(let hit=global.stage.get_event_actor(e);hit&&hit!==this.layer;hit=hit.get_parent()){
                if(!hit._fileHit)continue;
                this.fileMenu(hit._fileHit,...e.get_coords());
                return true;
            }
        }
        if(this.active&&this.waiting&&e.type()===K.EventType.BUTTON_PRESS&&
            this.content.contains(global.stage.get_event_actor(e)))return true;
        if(key===K.KEY_Menu||key===K.KEY_F10&&(e.get_state()&K.ModifierType.SHIFT_MASK)){
            let focus=global.stage.get_key_focus();
            if(focus&&this.entry.contains(focus)&&this.active)focus=this.rows[this.index]?.launch;
            if(focus?._fileHit){
                const [x,y]=focus.get_transformed_position();
                this.fileMenu(focus._fileHit,x+60*this.factor,y+20*this.factor);return true;
            }
        }
        return false;
    }
    // Keep GNOME's existing privacy controls. Never label an installed app
    // as recent when history is empty or disabled. Use the same category
    // labels and IDs as All apps, preferring unpinned apps for discovery.
    suggestions(limit=Infinity){
        const bridge=this.owner.bridge;
        const list=this.recent.slice(0,limit);
        if(list.length>=limit)return list;
        const seen=new Set(),pins=new Set(bridge.pins.startList());
        const group=new Map();
        for(const [name,ids] of this.owner.groups??[])
            for(const id of ids)group.set(id,name);
        const add=(id,detail)=>{
            const app=bridge.catalogIndex?.get(id);
            if(!app||seen.has(id))return;
            seen.add(id);
            list.push({id,kind:'app',name:this.appName(app),detail});
        };
        for(const id of this.usage()){
            add(id,'常用应用');
            if(list.length>=limit)return list;
        }
        for(const pinned of [false,true]){
            for(const app of bridge.catalog??[]){
                const id=app.get_id();
                if(pins.has(id)===pinned)add(id,group.get(id)??'应用');
                if(list.length>=limit)return list;
            }
        }
        return list;
    }
    suggestionRows(area,list){
        const tiles=[];
        let row;
        for(const [i,r] of list.entries()){
            if(i%2===0){row=box();area.add_child(row);}
            const pic=this.picture(r,32);
            pic.y_align=mid;
            const cell=box('fd-rec-cell',{x_expand:true,y_align:mid});
            cell.add_child(pic);
            const words=column('',{x_expand:true,y_align:mid});
            words.add_child(label(r.name,'fd-title'));
            words.add_child(label(r.detail??age(r.time),'fd-type'));
            cell.add_child(words);
            const b=button(r.name,cell,()=>this.open(r),'fd-rec');
            if(r.kind==='app')this.owner.bridge.pins.mark(b,r.id,pic);
            else this.bindFile(b,r);
            b.set_size(Math.floor((this.width-64)*this.factor/2),56*this.factor);
            row.add_child(b);tiles.push(b);
        }
        return tiles;
    }
    recommend(){
        if(!this.recBox)return;
        if(this.nav.current==='recommended'){
            this.fill(true);
            return;
        }
        const area=this.recBox;
        // One extra result decides whether to show More. Keep only an
        // app-only signature: file history must still honor privacy changes.
        const list=this.suggestions(this.capacity+1);
        const key=this.recent.length?null:JSON.stringify([this.owner.bridge.revision,list]);
        if(key&&this.recKey===key&&area.get_n_children())return;
        this.recKey=key;
        const focus=global.stage.get_key_focus();
        const position=this.recTiles?.indexOf(focus)??-1;
        const next=focus===area.get_first_child()?.get_last_child();
        area.destroy_all_children();
        const cap=box('fd-rec-head',{height:44*this.factor});
        cap.add_child(label('推荐的项目','flow-heading',{x_expand:true}));
        if(list.length>this.capacity){
            const b=button('查看更多推荐项目',label('更多  ›'),()=>{
                this.nav.go('recommended');
                this.focusEntry();
            },'flow-small');
            b.y_align=mid;
            b.set_size(62*this.factor,24*this.factor);
            cap.add_child(b);
        }
        area.add_child(cap);
        this.recTiles=this.suggestionRows(area,list.slice(0,this.capacity));
        if(!list.length)area.add_child(label('暂无推荐的项目','fd-rec-empty',{x_align:mid}));
        if(!area.mapped||!this.live())return;
        if(position>=0)(this.recTiles[position]??this.entry).grab_key_focus();
        if(next)(cap.get_last_child() instanceof St.Button?cap.get_last_child():this.entry).grab_key_focus();
    }
    // Start owns the outer size, entry and account row on every page.
    // Search may only lay out its own children inside the content viewport.
    place(){
        if(!this.live())return;
        const f=this.factor;
        const lane=(this.width-64)*f;
        const strip=this.strip.layout(lane);
        // The area between the field bottom and footer is H - 136 DIP.
        // The top and bottom insets and the heading gap consume 44 DIP.
        const height=Math.max(1,this.owner._session.h-180*f-strip);
        this.content.height=this.view.height=height;
        this.deck.width=Math.round(lane*.534);
        this.view.width=180*f;
    }
    focusEntry(){
        // Re-grabbing the parent during a ClutterText commit resets the IM
        // context and can insert both the selected word and its preedit.
        const focus=global.stage.get_key_focus();
        if(!focus||!this.entry.contains(focus))
            this.entry.grab_key_focus();
    }
    show(kind='all',direct=true){
        if(!this.live())return;
        this.active=true;this.direct=direct;this.kind=kind;
        this.nav.stop();this.pages.hide();
        this.entry.hint_text='搜索应用、设置和文档';
        this.root.show();this.place();
        this.focusEntry();
        this.query(true);
    }
    back(){
        this.cancel();
        this.strip.active=false;this.filterTime=0;this.active=false;this.kind='all';
        this.silent=true;this.entry.set_text('');this.silent=false;
        this.root.hide();this.resetList();
        this.pages.show();
        this.entry.hint_text='在此键入以搜索';
        this.fill(false);
        this.focusEntry();
        this.loadRecent();
    }
    filter(kind,keepFocus=false){
        if(!this.live()||!this.active)return;
        if(!keepFocus)this.focusEntry();
        if(kind===this.kind){this.strip.reveal(kind,true);return;}
        this.kind=kind;
        // Follow every key immediately, but avoid rebuilding large lists
        // for intermediate categories during an auto-repeat burst.
        const time=GLib.get_monotonic_time();
        const burst=time-(this.filterTime??0)<155000;
        this.filterTime=time;
        this.query(!burst,false,112);
    }
    query(now=false,preserve=false,delay=50){
        if(!this.live()||!this.active)return;
        this.cancel();
        const text=this.entry.get_text().trim();
        this.strip.select(this.kind);
        const prev=preserve?keyOf(this.selected):null;
        this.waiting=true;
        const send=()=>{
            this.timer=0;
            if(!this.live())return;
            const recent=this.kind==='recent'||(!text&&this.kind==='all');
            const model={q:text,apps:recent?[]:this.model(),kind:recent?'all':this.kind,home:recent,age:this.maxAge()};
            this.abort=runFind(this.owner,model,data=>{
                if(!this.live()||!this.active)return;
                this.waiting=false;
                if(this.owner.bridge.pins.drag){
                    this.owner.bridge.menuDirty=true;
                    return;
                }
                if(this.enter){
                    this.enter=false;
                    if(data?.rows?.length){this.open(data.rows[0]);return;}
                }
                this.render(data,text,prev);
            });
            return GLib.SOURCE_REMOVE;
        };
        if(now)send();
        else this.timer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,delay,send);
    }
    stopMotion(){
        this.stopScroll();
        if(this.history)this.history.expand(this.history.expanded,false);
        const mark=this.rows?.[this.index]?.mark;
        if(mark)morph(mark,{translation_y:0},0);
    }
    stopScroll(){
        if(this.align){global.stage.disconnect(this.align);this.align=0;}
        if(!this.disposed)this.view.vadjustment.remove_transition('value');
    }
    resetList(){
        this.history?.cancel();this.history=null;this.defaultAction=null;
        this.stopScroll();
        this.entries=[];this.rows=[];this.index=-1;this.selected=null;
        this.items.destroy_all_children();
        this.deck.destroy_all_children();
        this.deck.hide();
    }
    render(data,text,prev){
        this.resetList();
        this.view.vadjustment.value=0;
        this.landing=this.kind==='all'&&!text;
        const rows=this.landing?this.homeRows(data?.rows??[]):data?.rows??[];
        if(!rows.length){
            const empty=column('fd-empty',{x_align:mid});
            empty.add_child(icon('system-search-symbolic',40));
            const message=!data?'搜索暂时不可用':text?'找不到匹配的结果':'暂无可显示的项目';
            empty.add_child(label(message,'fd-empty-title',{x_align:mid}));
            empty.add_child(label(text?'尝试其他关键字或切换类别':'输入名称以搜索此电脑','fd-type',{x_align:mid}));
            this.items.add_child(empty);
            return;
        }
        const recent=this.kind==='recent';
        const first=text?'最佳匹配':recent?'最近使用':this.kind==='all'?'常用应用':kinds[this.kind];
        const groups=new Map();
        for(const [i,r] of rows.entries()){
            const cat=i===0&&text?'best':r.kind;
            const heading=this.landing?(r.recent?'最近使用':'快速访问'):cat==='best'?first:recent?'最近使用':
                !text&&cat==='app'&&this.kind==='all'?'常用应用':kinds[cat];
            if(!groups.has(heading))groups.set(heading,[]);
            groups.get(heading).push(r);
        }
        const hasDetails=this.width>=550;
        this.deck.visible=hasDetails;
        const f=this.factor;
        for(const [group,members] of groups){
            const head=label(group,'fd-section');
            this.items.add_child(head);
            for(const r of members){
                const i=this.entries.length;
                const hero=i===0&&!this.landing;
                const wrap=box('fd-result',{height:(hero?62:42)*f,x_expand:true});
                const mark=new St.Widget({y_align:mid,opacity:0,width:3*f,height:24*f,
                    style:'background-color:#0067c0;border-radius:2px;'});
                wrap.add_child(mark);
                const cell=box('fd-cell',{x_expand:true,y_align:mid});
                const pic=this.picture(r,hero?24:20);
                pic.y_align=mid;cell.add_child(pic);
                const words=column('',{y_align:mid,x_expand:true});
                words.add_child(label(r.name,hero?'fd-title fd-strong':'fd-title'));
                if(!this.landing&&(hero||r.path))words.add_child(label(hero?kinds[r.kind]:GLib.path_get_dirname(r.path).replace(GLib.get_home_dir(),'~'),'fd-type'));
                cell.add_child(words);
                const launch=button(r.name,cell,()=>this.open(r),'fd-launch');
                launch.x_expand=true;
                launch.connect('key-focus-in',()=>this.select(i));
                if(r.kind==='app')this.owner.bridge.pins.mark(launch,r.id,pic);
                else if(r.path)this.bindFile(launch,r);
                wrap.add_child(launch);
                if(hasDetails&&!this.landing){
                    const next=button('查看 '+r.name,icon('go-next-symbolic',13),()=>{
                        this.select(i);this.entry.grab_key_focus();
                    },'fd-next');
                    wrap.add_child(next);
                }
                this.items.add_child(wrap);
                this.entries.push(r);
                this.rows.push({wrap,launch,mark});
            }
        }
        if(data.limited||data.count>rows.length)this.items.add_child(label('仅显示部分结果，请缩小搜索范围','fd-note'));
        if(hasDetails&&this.landing)this.dashboard();
        this.select(Math.max(0,this.entries.findIndex(r=>prev&&keyOf(r)===prev)),true);
    }
    select(i,fresh=false){
        if(!this.entries.length)return;
        i=Math.max(0,Math.min(i,this.entries.length-1));
        if(i===this.index)return;
        const old=this.index;
        const before=this.rows[old];
        const {wrap,mark}=this.rows[i];
        let delta=0;
        if(before){
            delta=before.wrap.y+before.wrap.height/2+before.mark.translation_y-wrap.y-wrap.height/2;
            before.mark.remove_all_transitions();before.mark.opacity=0;
            before.wrap.remove_style_pseudo_class('selected');
        }
        this.index=i;
        mark.translation_y=delta;mark.opacity=255;
        if(delta)morph(mark,{translation_y:0},167);
        wrap.add_style_pseudo_class('selected');
        const r=this.selected=this.entries[i];
        // Selection styling can invalidate the row allocation. Read
        // bounds only after layout and animate the real scroll adjustment.
        this.stopScroll();
        if(!fresh||i>0)this.align=global.stage.connect('before-paint',()=>{
            global.stage.disconnect(this.align);this.align=0;
            if(!this.live()||!wrap.mapped||this.selected!==r)return;
            const adjust=this.view.vadjustment;
            const [v,lower,upper,,,h]=adjust.get_values();
            const {y1,y2}=wrap.allocation;
            const target=i===0?0:y1<v+6?Math.max(lower,y1-6):y2>v+h-6?Math.min(upper-h,y2-h+6):v;
            if(target!==v){
                if(fresh||quiet()||St.Settings.get().high_contrast)adjust.value=target;
                else {
                    adjust.ease(target,{duration:250,progress_mode:K.AnimationMode.EASE_OUT_CUBIC});
                    adjust.get_transition('value')?.set_cubic_bezier_progress(...existing);
                }
            }
        });
        if(!this.deck.visible||this.landing)return;
        this.details(r);
    }
    homeRows(files){
        const items=files.slice(0,8);
        const seen=new Set();
        for(const key of ['DOCUMENTS','DOWNLOAD','PICTURES','DESKTOP','MUSIC','VIDEOS']){
            const path=GLib.get_user_special_dir(GLib.UserDirectory['DIRECTORY_'+key]);
            if(!path||path===GLib.get_home_dir()||seen.has(path))continue;
            seen.add(path);
            items.push({kind:'folder',name:GLib.path_get_basename(path),path});
        }
        return items;
    }
    dashboard(){
        const f=this.factor,deck=this.deck;
        const view=new St.ScrollView({y_expand:true,overlay_scrollbars:true});
        view.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        const grid=column('fd-home');
        view.set_child(grid);slimScroll(view);deck.add_child(view);
        const b=this.owner.bridge;
        const used=this.usage(),pinned=b.pins.startList().filter(id=>b.catalogIndex.has(id));
        const fromPins=pinned.length>=6&&used.length===0;
        const choices=Array.from(new Set([...used,...pinned,...b.catalogIndex.keys()])).slice(0,6);
        const section=used.length>=6?'常用应用':fromPins?'已固定':'应用';
        grid.add_child(label(section,'fd-section'));
        this.defaultAction=null;
        let line;
        const width=Math.floor((deck.width/f-28)/3);
        for(const [i,id] of choices.entries()){
            if(i%3===0){line=box();grid.add_child(line);}
            const a=b.catalogIndex.get(id);
            const r={id,kind:'app',name:this.appName(a)};
            const item=column('fd-short-stack',{x_align:mid,y_align:mid});
            const pic=this.picture(r,32);
            pic.x_align=mid;
            item.add_child(pic);
            const name=label(r.name,'fd-short-name',{x_align:mid});
            name.set_style('max-width:'+(width-8)+'px;');
            item.add_child(name);
            const launch=button(r.name,item,()=>this.open(r),'fd-short');
            b.pins.mark(launch,id,pic);
            launch.set_size(width*f,78*f);
            line.add_child(launch);
            this.defaultAction??=launch;
        }
        grid.add_child(new St.Widget({style_class:'fd-rule'}));
        grid.add_child(label('快速设置','fd-section'));
        for(const [id,sym] of [['display','video-display-symbolic'],['background','preferences-desktop-wallpaper-symbolic'],
            ['mouse','input-mouse-symbolic'],['notifications','preferences-system-notifications-symbolic'],['keyboard','input-keyboard-symbolic']]){
            const info=this.panels.get(id);
            if(!info)continue;
            const r={id,name:info.get_name(),kind:'setting'};
            const row=box('fd-action-row',{x_expand:true,y_align:mid});
            const image=id==='notifications'?new St.Icon({gicon:Gio.icon_new_for_string(this.owner.path+'/icons/center-bell.svg'),icon_size:16,y_align:mid}):icon(sym);
            row.add_child(image);row.add_child(label(r.name,'fd-title',{x_expand:true}));
            row.add_child(icon('go-next-symbolic',12));
            const action=button(r.name,row,()=>this.open(r),'fd-action');
            grid.add_child(action);
            this.defaultAction??=action;
        }
    }
    details(r){
        this.history?.cancel();this.history=null;
        const f=this.factor,deck=this.deck;
        deck.destroy_all_children();
        const title=column('fd-hero',{x_expand:true,style:'padding:29px 10px 26px;spacing:8px;'});
        const pic=this.picture(r,64);
        pic.x_align=mid;
        title.add_child(pic);
        const name=label(r.name,'fd-hero-name',{x_align:mid});
        name.set_style('max-width:'+Math.max(130,Math.floor(deck.width/f)-42)+'px;');
        title.add_child(name);
        title.add_child(label(kinds[r.kind],'fd-type',{x_align:mid}));
        deck.add_child(title);
        deck.add_child(new St.Widget({style_class:'fd-rule'}));
        const list=column('fd-actions',{x_expand:true});
        const frame=new St.ScrollView({y_expand:true,overlay_scrollbars:true});
        frame.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        frame.set_child(list);slimScroll(frame);
        deck.add_child(frame);
        let target=list;
        const action=(text,symbol,fn)=>{
            const row=box('fd-action-row',{x_expand:true,y_align:mid});
            const img=icon(symbol,16);
            row.add_child(img);row.add_child(label(text,'fd-title',{x_expand:true}));
            const b=button(text,row,fn,'fd-action');
            press(b,img,b);
            target.add_child(b);
            return b;
        };
        this.defaultAction=action('打开','window-new-symbolic',()=>this.open(r));
        const clipboard=(b,text)=>{
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD,text);
            b.child.get_last_child().text='已复制';
        };
        if(r.kind==='app'){
            const pins=this.owner.bridge.pins,id=r.id;
            const app=this.owner.bridge.catalogIndex.get(id);
            const history=this.history=new SearchHistory(this,r,list,app?.get_app_info());
            target=history.commands;
            if(app?.get_app_info()?.get_filename?.())action('打开文件所在的位置','folder-open-symbolic',()=>this.open(r,true));
            action(pins.startLabel(id),'view-grid-symbolic',()=>{this.entry.grab_key_focus();pins.toggleStart(id);});
            const pinned=global.settings.get_strv('favorite-apps').includes(id);
            action(pinned?'从任务栏取消固定':'固定到任务栏','view-pin-symbolic',()=>{
                this.entry.grab_key_focus();pins.toggle(id);this.details(r);
            });
            const appInfo=app?.get_app_info();
            for(const actionId of appInfo?.list_actions?.()?.slice(0,4)??[]){
                const name=appInfo.get_action_name(actionId);
                if(!name)continue;
                action(name,'go-next-symbolic',()=>{
                    this.owner.close();
                    appInfo.launch_action(actionId,global.create_app_launch_context(global.get_current_time(),-1));
                });
            }
            history.expand(false,false);
            history.load(runFind);
        }else if(r.path){
            action('打开文件所在的位置','folder-open-symbolic',()=>this.open(r,true));
            action('复制路径','edit-copy-symbolic',b=>clipboard(b,r.path));
            list.add_child(label('位置','fd-property-title'));
            const path=label(GLib.path_get_dirname(r.path),'fd-property');
            path.clutter_text.set_ellipsize(Pango.EllipsizeMode.MIDDLE);
            list.add_child(path);
            if(r.time){
                list.add_child(label(r.recent?'上次使用':'修改时间','fd-property-title'));
                list.add_child(label(GLib.DateTime.new_from_unix_local(r.time).format('%Y/%-m/%-d  %H:%M'),'fd-property'));
            }
        }
    }
    key(e){
        if(!this.active||this.owner.bridge.pins.popup)return false;
        const k=e.get_key_symbol(),mods=e.get_state(),focus=global.stage.get_key_focus();
        if(k===K.KEY_Escape){
            if(this.direct&&this.kind!=='recent'&&!this.entry.get_text())this.owner.close();
            else this.back();
            return true;
        }
        if((k===K.KEY_Tab||k===K.KEY_ISO_Left_Tab)&&(mods&K.ModifierType.CONTROL_MASK)){
            const ids=[...this.filters.keys()],i=ids.indexOf(this.kind),d=mods&K.ModifierType.SHIFT_MASK?-1:1;
            this.filter(ids[(Math.max(0,i)+d+ids.length)%ids.length]);
            return true;
        }
        if(this.strip.key(k))return true;
        if(!focus||!this.entry.contains(focus))return false;
        if(k===K.KEY_Down||k===K.KEY_Up){
            if(!this.waiting)this.select(this.index+(k===K.KEY_Down?1:-1));
            return true;
        }
        if(k===K.KEY_Right&&this.deck.visible&&this.selected&&this.entry.clutter_text.get_cursor_position()===-1){
            this.defaultAction?.grab_key_focus();return true;
        }
        if((k===K.KEY_Menu||k===K.KEY_F10&&(mods&K.ModifierType.SHIFT_MASK))&&this.selected?.kind==='app'){
            const {launch}=this.rows[this.index],[x,y]=launch.get_transformed_position();
            this.owner.bridge.pins.menu(this.owner._session,this.selected.id,x+90*this.factor,y+28*this.factor);
            return true;
        }
        return false;
    }
}
