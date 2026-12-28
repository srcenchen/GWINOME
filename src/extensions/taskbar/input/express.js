import {prefersReducedMotion} from '../ui/accessibility.js';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import St from 'gi://St';
import Shell from 'gi://Shell';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,slide,settle,easeIn,press} from '../ui/motion.js';
import {thumbnail} from './expressPreview.js';
import {LocalHistory,copyItem,picture} from './clipboard.js';

const K=Clutter,E=K.EventType,C=K.ActorAlign.CENTER,STOP=K.EVENT_STOP,GO=K.EVENT_PROPAGATE;
const reduced=()=>prefersReducedMotion()||!St.Settings.get().enable_animations;
const pages=['常用','表情符号','GIF','颜文字','符号','剪贴板'],icons=['home','smile','gif','face','symbol','clip'];
const groups={1:['笑脸和情感','人物和身体','动物和自然','食物和饮料','旅行和地点','活动','物品','符号','旗帜'],
    3:['开心','喜欢','难过','惊讶','生气'],4:['标点','箭头','数学','图形','货币','希腊']};
const groupArt=['1f600','1f44b','1f43c','1f354','1f697','26bd','1f4a1','2764','1f3c1'];
const gifDir=()=>GLib.build_filenamev([GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES)??GLib.get_home_dir()+'/Pictures','GIF']);
function later(obj,key,ms,fn){
    stop(obj,key);
    obj[key]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        obj[key]=0;fn();return GLib.SOURCE_REMOVE;
    });
}
function stop(obj,key){
    if(obj[key])GLib.source_remove(obj[key]);
    obj[key]=0;
}
function call(name,arg=null){
    return new Promise(resolve=>Gio.DBus.session.call('org.fcitx.Fcitx5','/local/winbar/Express',
        'local.winbar.Express1',name,arg,null,Gio.DBusCallFlags.NO_AUTO_START,400,null,(c,res)=>{
            try{resolve(c.call_finish(res).deepUnpack()[0]);}catch{resolve(null);}
        }));
}
function text(value,cls='ex-text',align=C){
    const t=new St.Label({text:value,style_class:cls,x_align:align,y_align:C});
    if(align===C)t.clutter_text.line_alignment=Pango.Alignment.CENTER;
    t.clutter_text.ellipsize=Pango.EllipsizeMode.END;
    t.clutter_text.set_single_line_mode(true);return t;
}
function place(parent,child,x,y,w,h,f){
    child.set_position(Math.round(x*f),Math.round(y*f));
    child.set_size(Math.round(w*f),Math.round(h*f));
    parent.add_child(child);return child;
}
function add(s,...args){return place(...args,s.f);}
function btn(s,par,x,y,w,h,name,child,fn,cls='ex-key'){
    const b=new St.Button({child,accessible_name:name,can_focus:true,track_hover:true,style_class:cls});
    b.connect('clicked',()=>fn(b));
    if(child?._expressionArt)press(b,child,b);
    return add(s,par,b,x,y,w,h);
}
function validSource(session){
    const w=session.source;
    return w&&global.display.focus_window===w&&!!w.get_compositor_private()&&!w.minimized&&!Main.sessionMode.isLocked;
}
function area(s,coords){
    const {f,source:w,a}=s;
    const result=[Math.floor(a.width/f),Math.floor(a.height/f)];
    if(!coords?.length||!w)return result;
    const [,x,y,width,h,relative,scale]=coords;
    if(h<=0)return result;
    const ratio=relative?f*1000/Math.max(scale||1000,1):1;
    const r=w.protocol_to_stage_rect(new Mtk.Rectangle({x:Math.round(x*ratio),y:Math.round(y*ratio),
        width:Math.round(width*ratio),height:Math.round(h*ratio)}));
    const offset=relative?w.get_buffer_rect():{x:0,y:0};
    return [...result,Math.round((r.x+offset.x-a.x)/f),Math.round((r.y+offset.y-a.y)/f),Math.round(r.height/f)];
}

export class Express {
    constructor(bridge){
        this.b=bridge;
        this.seq=0;this.recent=[];this.undo=[];
        this.history=new LocalHistory(()=>{
            if(this.s?.page===5&&this.s.card)this.listClips(this.s);
        });
        this.assets=Gio.Resource.load(bridge.owner.path+'/express.gresource');
        this.art=new Map();
        const id=Main.wm.addKeybinding('winbar-express',bridge.owner.shortcuts,Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL,()=>this.open(0));
        if(id!==Meta.KeyBindingAction.NONE)this.undo.push(()=>Main.wm.removeKeybinding('winbar-express'));
        for(const [a,name] of [[Main.layoutManager,'monitors-changed'],[Main.overview,'showing'],
            [global.workspace_manager,'active-workspace-changed'],[Main.sessionMode,'updated']]){
            const h=a.connect(name,()=>{
                this.close(true);
                if(Main.sessionMode.isLocked||Main.sessionMode.isGreeter){this.recent=[];this.history.disable();}
            });
            this.undo.push(()=>a.disconnect(h));
        }
    }
    // A cached St.Icon can replace its texture actor while the compositor
    // updates the monitor scale. Keep the actor allocated and swap content
    // in place. Only packaged artwork is cached, never a selection preview.
    glyph(name,size=18,fluent=false){
        const s=this.s,scale=Math.max(s.f,Main.layoutManager.monitors[s.index]?.geometry_scale??1);
        const px=Math.ceil(size*scale),side=size*s.f;
        const key=(fluent?'emoji/':'glyph/')+name+'-'+px;
        const actor=new St.Widget({width:side,height:side,x_align:C,y_align:C});
        actor._expressionArt=true;
        const hit=this.art.get(key);
        if(hit){
            this.art.delete(key);this.art.set(key,hit);
            actor.content=hit;return actor;
        }
        const paint=p=>{
            const image=St.ImageContent.new_with_preferred_size(p.width,p.height);
            image.set_bytes(global.stage.context.get_backend().get_cogl_context(),p.read_pixel_bytes(),
                p.has_alpha?Cogl.PixelFormat.RGBA_8888:Cogl.PixelFormat.RGB_888,p.width,p.height,p.rowstride);
            this.art.set(key,image);
            if(this.art.size>256)this.art.delete(this.art.keys().next().value);
            actor.content=image;
        };
        if(!fluent){
            paint(GdkPixbuf.Pixbuf.new_from_file_at_scale(this.b.owner.path+'/icons/express/'+name+'.svg',px,px,true));
        }else if(px<=82){
            // No SVG decoder jobs in the animation's first frame. Each tile
            // is independently compressed so only the requested ones load.
            const bytes=this.assets.lookup_data('/local/winbar/art/'+name+'.rgba',Gio.ResourceLookupFlags.NONE);
            const pix=GdkPixbuf.Pixbuf.new_from_bytes(bytes,GdkPixbuf.Colorspace.RGB,true,8,82,82,328);
            paint(px===82?pix:pix.scale_simple(px,px,GdkPixbuf.InterpType.BILINEAR));
        }else{
            const io=new Gio.Cancellable();
            actor.connect('destroy',()=>io.cancel());
            const stream=this.assets.open_stream('/local/winbar/fluent/'+name+'.svg',Gio.ResourceLookupFlags.NONE);
            GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream,px,px,true,io,(_s,res)=>{
                try{
                    const pic=GdkPixbuf.Pixbuf.new_from_stream_finish(res);
                    if(!io.is_cancelled()&&this.s===s)paint(pic);
                }catch(err){if(!io.is_cancelled())console.error(err);}
            });
        }
        return actor;
    }
    async open(page){
        if(this.s){this.close();return;}
        if(this.b.stopped||Main.sessionMode.isLocked||Main.actionMode!==Shell.ActionMode.NORMAL||Main.overview.visible)return;
        const source=global.display.focus_window;
        const index=source?.get_monitor()??global.display.get_current_monitor();
        const a=this.b.behavior.area(index);
        if(!a?.width||a.width<250||a.height<260)return;
        const f=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const s=this.s={source,index,a,f,page,group:0,offset:0,selected:-1};
        this.b.thumbnails.reset();
        this.b.overflow?.close();
        const coords=source?await call('Begin'):null;
        if(this.s!==s||Main.actionMode!==Shell.ActionMode.NORMAL||global.display.focus_window!==source){
            if(this.s===s)this.close(true);
            return;
        }
        if(coords?.[0]<0){
            this.close(true);
            if(coords[0]===-2)Main.notify('请先结束当前拼音输入','选词或按 Esc 取消后，再打开面板。');
            return;
        }
        s.ticket=coords?.[0]??0;s.area=area(s,coords);
        this.query(s);
        later(s,'watch',1600,()=>{if(this.s===s&&!s.card)this.close(true);});
    }
    query(s,offset=0){
        if(this.s!==s)return;
        s.token=++this.seq;
        s.q=s.page>=5?'':s.entry?.get_text().trim()??'';
        s.offset=offset;
        if(!offset)s.busy=true;
        this.b.send({type:'express',token:s.token,area:s.area,page:s.page,group:s.group,q:s.q,offset,recent:this.recent});
    }
    receive(data){
        const s=this.s;
        if(!s||s.token!==data.token)return;
        stop(s,'watch');
        if(!s.card){
            if(Main.actionMode!==Shell.ActionMode.NORMAL||s.source!==global.display.focus_window){this.close(true);return;}
            this.build(s,data.bounds);
        }
        if(this.s!==s)return;
        if(s.page===5)this.listClips(s);
        else if(s.page===2)this.gifs(s);
        else this.items(s,data);
        s.busy=false;
        if(s.submit){
            s.submit=false;
            if(s.q&&s.page!==2)s.targets[0]?.activate();
        }
    }
    build(s,bounds){
        const [x,y,w,h]=bounds,{a,f}=s;
        s.w=w;s.h=h;
        s.root=new St.Widget({reactive:true,can_focus:true,x:0,y:0,width:global.stage.width,height:global.stage.height});
        Main.uiGroup.add_child(s.root);
        s.card=add(s,s.root,new St.Widget({reactive:true,style_class:'ex-panel'}),0,0,w,h);
        s.card.set_position(a.x+x*f,a.y+y*f);
        s.card.set_accessible_name('表情符号和剪贴板');
        s.handle=add(s,s.card,new St.Widget({reactive:true}),w/2-66,0,132,27);
        add(s,s.handle,new St.Widget({style_class:'ex-grip'}),49,11,34,3);
        btn(s,s.card,w-30,0,30,27,'关闭',this.glyph('close',15),()=>this.close(),'ex-x');
        s.tabs=icons.map((name,i)=>btn(s,s.card,14+i*44.5,37,44,44,pages[i],this.glyph(name,20),
            ()=>this.select(s,i),'ex-tab'));
        s.indicator=add(s,s.card,new St.Widget({style_class:'ex-blue'}),28+44.5*s.page,78,16,4);
        s.entry=add(s,s.card,new St.Entry({hint_text:'搜索',style_class:'ex-field',can_focus:true,
            track_hover:true,primary_icon:this.glyph('search',15)}),14,100,w-28,36);
        s.line=add(s,s.card,new St.Widget({style_class:'ex-blue'}),15,134,w-30,2);
        s.entry.clutter_text.set_max_length(64);
        s.entry.clutter_text.connect('text-changed',()=>{
            if(this.s!==s||s.pause)return;
            this.dismiss(s);s.arrows=false;s.selected=-1;s.busy=true;s.submit=false;s.token=++this.seq;
            later(s,'typing',30,()=>this.query(s));
        });
        s.root.connect('captured-event',(_a,e)=>this.event(s,e));
        s.grab=Main.pushModal(s.root,{actionMode:Shell.ActionMode.POPUP});
        if(!s.grab){this.close(true);return;}
        s.input=Main.extensionManager.lookup('kimpanel@gwinome.local')?.stateObj?.kimpanel?.inputpanel;
        s.input?.attachSearch?.(s.root,s.entry);
        this.tabs(s);
        if(reduced())return;
        s.card.opacity=255;s.card.translation_y=20*f;
        move(s.card,{translation_y:0,duration:250},slide);
    }
    tabs(s){
        for(const [i,b] of s.tabs.entries()){
            if(s.page===i)b.add_style_pseudo_class('checked');else b.remove_style_pseudo_class('checked');
            b.set_accessible_name(pages[i]);
        }
        s.line.visible=s.entry.visible=s.page!==5;
        if(s.entry.visible)s.entry.grab_key_focus();else s.root.grab_key_focus();
    }
    select(s,page,group=0){
        if(this.s!==s)return;
        stop(s,'typing');this.dismiss(s);
        s.pause=true;s.entry.set_text('');s.pause=false;s.arrows=false;
        s.submit=false;s.dir=Math.sign(page-s.page)||Math.sign(group-s.group);
        s.page=page;s.group=group;s.selected=-1;
        // Animate the two ends of the underline consecutively. Interruptions
        // resume at the rendered position, including a direction reversal.
        const mark=s.indicator,goal=Math.round((28+44.5*page)*s.f),size=16*s.f;
        const x=mark.x,delta=goal-x;
        const serial=s.flight=(s.flight??0)+1;
        mark.remove_all_transitions();
        if(reduced()||Math.abs(delta)<2){mark.x=goal;mark.width=size;}
        else{
            const stretch=Math.min(Math.abs(delta)*.71,49*s.f);
            move(mark,{x:goal-(delta>0?stretch:0),width:size+stretch,duration:167,onComplete:()=>{
                if(this.s===s&&serial===s.flight)move(mark,{x:goal,width:size,duration:250},settle);
            }},slide);
        }
        this.tabs(s);
        this.query(s);
    }
    content(s){
        this.dismiss(s);
        s.io?.cancel();s.io=null;
        s.detach?.();s.detach=null;s.body?.destroy();s.targets=[];s.selected=-1;s.view=null;
        const y=s.page===5?94:144;
        s.top=y;s.height=s.h-y-6;
        const b=s.body=add(s,s.card,new St.Widget({clip_to_allocation:true}),0,y,s.w,s.height);
        if(s.dir&&!reduced()){
            b.translation_x=s.dir*18*s.f;b.opacity=75;
            move(b,{translation_x:0,opacity:255,duration:250},slide);
            s.dir=0;
        }
        return b;
    }
    section(s,y,title,page){
        add(s,s.body,text(title,'ex-title',K.ActorAlign.START),14,y,s.w-62,34);
        if(page)btn(s,s.body,s.w-39,y+4,25,25,'更多'+pages[page],this.glyph('right',12),()=>this.select(s,page),'ex-more');
    }
    scroller(s,y,height){
        const view=s.view=add(s,s.body,new St.ScrollView({overlay_scrollbars:true}),0,y,s.w,s.height-y);
        view.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        // A scrollable box wraps the fixed-size grid without changing hit boxes.
        const box=new St.BoxLayout({orientation:K.Orientation.VERTICAL});
        const grid=new St.Widget({width:s.w*s.f,height:height*s.f});
        box.add_child(grid);view.set_child(box);return grid;
    }
    items(s,data){
        if(data.offset>0){this.append(s,data);return;}
        const b=this.content(s),{page,w}=s;
        s.total=data.total;s.added=0;
        const home=page===0&&!s.q;
        let top=42;
        if(home){
            this.section(s,6,this.recent.length?'最近使用的表情符号':'表情符号',1);
            this.section(s,186,'颜文字',3);
            ['(●\'◡\'●)','( •̀ ω •́ )✧','(❤ ω ❤)'].forEach((g,i)=>{
                const step=(w-28)/3;
                btn(s,b,14+i*step,230,step-3,42,g,text(g,'ex-face'),()=>this.choose(s,g));
            });
        }else if(s.q){
            this.section(s,5,'搜索结果',0);
        }else{
            const opts=groups[page]??[];
            const step=(w-28)/opts.length;
            opts.forEach((name,i)=>{
                const child=page===1?this.glyph(groupArt[i],20,true):text(name,'ex-small');
                const key=btn(s,b,14+i*step,0,step-1,32,name,child,()=>this.select(s,page,i),'ex-cat');
                if(i===s.group)key.add_style_pseudo_class('checked');
                this.hint(s,key,name);
            });
            this.section(s,34,opts[s.group]??pages[page],0);
            top=70;
        }
        if(!data.total){this.empty(s,'没有匹配的结果','换个名称或拼音试试');return;}
        s.cols=page===3?3:page===4?8:6;
        s.dy=home?64:page===3?51:page===4?42:49;
        s.dx=(w-24)/s.cols;
        s.grid=home?b:this.scroller(s,top,Math.ceil(data.total/s.cols)*s.dy+6);
        s.first=home?48:0;
        this.append(s,data);
        if(s.view){
            const a=s.view.vadjustment;
            const id=a.connect('notify::value',()=>{
                if(this.s===s&&s.added<s.total&&a.value+a.page_size>=s.added/s.cols*s.dy*s.f-160*s.f&&s.offset<s.added)this.query(s,s.added);
            });
            s.detach=()=>a.disconnect(id);
        }
    }
    append(s,data){
        if(s.added!==data.offset)return;
        const home=s.page===0&&!s.q;
        for(const row of data.rows){
            const [g,k,title,tones]=row;
            const i=s.added++,x=(home?15:12)+(i%s.cols)*s.dx,y=s.first+Math.floor(i/s.cols)*s.dy;
            const child=k?this.glyph(k,home?41:32,true):text(g,s.page===3||g.length>7&&s.page===0?'ex-face':s.page===4?'ex-symbol':'ex-emoji');
            const key=btn(s,s.grid,x+1,y+1,s.dx-2,s.dy-2,title,child,()=>this.choose(s,g,row));
            key.connect('button-press-event',(_b,e)=>{
                if(e.get_button()!==3)return GO;
                this.context(s,key,row);return STOP;
            });
            this.hint(s,key,title);
            s.targets.push({key,row,y,activate:()=>this.choose(s,g,row)});
        }
        if(s.q&&s.selected<0&&s.targets.length)this.focus(s,0,false);
        if(s.deferred!=null&&s.deferred<s.added){const n=s.deferred;s.deferred=null;this.focus(s,n);}
    }
    hint(s,b,name){
        b.connect('notify::hover',()=>{
            if(this.s!==s)return;
            if(!b.hover){
                if(s.hover===b){stop(s,'hint');s.tip?.destroy();s.tip=null;s.hover=null;}
                return;
            }
            s.hover=b;
            later(s,'hint',570,()=>{
                if(this.s!==s||s.hover!==b||!b.mapped||!b.hover||s.pop)return;
                s.tip?.destroy();
                const [x,y]=b.get_transformed_position();
                const t=s.tip=text(name,'ex-tip');
                s.root.add_child(t);
                const width=Math.min(s.w*s.f,t.get_preferred_width(-1)[1]);
                t.set_width(width);
                t.set_position(Math.max(s.a.x,Math.min(s.a.x+s.a.width-width,x+(b.width-width)/2)),
                    y<s.a.y+38*s.f?y+b.height+5*s.f:y-35*s.f);
            });
        });
    }
    dismiss(s){
        stop(s,'hint');s.hover=null;
        s.tip?.destroy();s.tip=null;s.pop?.destroy();s.pop=null;s.choices=null;s.deferred=null;
    }
    context(s,key,row){
        this.dismiss(s);
        const [g,k,title,tones]=row;
        const [x,y]=key.get_transformed_position();
        const options=tones?.length?[[g,k,title],...tones]:[];
        const w=Math.min(s.w,options.length*42+72),f=s.f;
        const box=s.pop=new St.Widget({width:w*f,height:54*f,style_class:'ex-pop',reactive:true});
        s.root.add_child(box);
        box.set_position(Math.round(Math.max(s.card.x+5*f,Math.min(x+(key.width-w*f)*.5,s.card.x+s.card.width-(w+5)*f))),y-s.a.y>62*f?y-55*f:y+key.height);
        s.choices=options.map(([c,id,name],i)=>btn(s,box,5+i*42,5,42,42,name,
            id?this.glyph(id,29,true):text(c,'ex-symbol'),()=>this.choose(s,c,row)));
        s.choices.push(btn(s,box,w-63,5,57,42,'复制',text('复制','ex-small'),()=>this.choose(s,g,row,true)));
        box.opacity=reduced()?255:60;box.translation_y=reduced()?0:4*f;
        move(box,{translation_y:0,opacity:255,duration:167},settle);
        s.choices[0].grab_key_focus();
    }
    empty(s,title,detail,fn=null,action=''){
        const {body:b,w}=s;
        const y=Math.max(58,Math.floor((s.height-143)/2));
        add(s,b,this.glyph(s.page===5?'clip':s.page===2?'gif':'search',31),(w-31)/2,y+2,31,31);
        add(s,b,new St.Bin({child:text(title,'ex-title')}),8,y+45,w-16,26);
        const line=text(detail,'ex-note');
        add(s,b,new St.Bin({child:line}),8,y+75,w-16,23);
        if(fn){
            const key=btn(s,b,(w-142)/2,y+112,142,33,action,text(action,'ex-action'),fn,'ex-primary');
            s.cols=1;s.targets.push({key,y,activate:fn});
        }
    }
    listClips(s){
        const b=this.content(s);
        const h=this.history,w=s.w;
        this.section(s,0,'剪贴板',0);
        if(!h.signal){
            this.empty(s,'剪贴板历史记录','仅记录开启后复制的内容，锁屏或注销时清空。',()=>h.enable(),'开启');
            return;
        }
        btn(s,b,w-133,2,78,29,'全部清除',text('全部清除','ex-small'),()=>h.remove(null),'ex-more');
        btn(s,b,w-48,2,34,29,'关闭并清空历史记录',this.glyph('more',17),key=>{
            this.dismiss(s);
            const box=s.pop=add(s,s.card,new St.Widget({style_class:'ex-pop',reactive:true}),w-208,128,194,49);
            const off=btn(s,box,4,4,184,39,'关闭并清空历史记录',text('关闭并清空历史记录'),()=>h.disable());
            s.choices=[off];off.grab_key_focus();
        });
        if(!h.rows.length){
            this.empty(s,'这里还没有内容','复制的文本和图片将显示在这里。');
            return;
        }
        const dy=s.dy=92;
        const grid=this.scroller(s,43,h.rows.length*dy+8);s.cols=1;
        h.rows.forEach((r,i)=>{
            const y=i*dy,desc=r.bytes?'图片':r.text.slice(0,125).replace(/[\n\r\t]+/g,' ');
            const row=add(s,grid,new St.Widget({style_class:'ex-clip'}),14,y+1,w-28,84);
            const preview=r.bytes?thumbnail(r.bytes,r.mime==='image/gif',142,62,s.f):null;
            const child=preview?.actor??text(desc,'ex-cliptext',K.ActorAlign.START);
            if(!r.bytes){
                child.width=(w-147)*s.f;child.clutter_text.set_single_line_mode(false);child.clutter_text.line_wrap=true;
                child.clutter_text.line_wrap_mode=Pango.WrapMode.WORD_CHAR;child.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
            }
            const activate=()=>{
                copyItem(r);this.choose(s,r.text,null,true,true);
            };
            const key=btn(s,row,3,3,w-117,76,r.bytes?'复制图片':'粘贴文本',child,activate,'ex-clipbody');
            preview?.bind(key);
            const pin=btn(s,row,w-69,43,32,32,r.pinned?'取消固定':'固定',this.glyph(r.pinned?'unpin':'pin',16),()=>h.pin(r));
            if(r.pinned)pin.add_style_pseudo_class('checked');
            btn(s,row,w-69,6,32,32,'删除',this.glyph('trash',16),()=>h.remove(r));
            btn(s,row,w-104,6,32,32,'复制',this.glyph('copy',16),()=>{copyItem(r);this.close();});
            s.targets.push({key,activate,y,item:r});
        });
    }
    gifs(s){
        const b=this.content(s);
        this.section(s,5,'本地 GIF',0);
        const io=s.io=new Gio.Cancellable();
        const live=()=>this.s===s&&s.io===io&&!io.is_cancelled();
        const dir=Gio.File.new_for_path(gifDir());
        const files=[];
        const draw=()=>{
            if(!live())return;
            s.cols=3;s.dy=88;
            const dx=(s.w-24)/3;
            btn(s,b,s.w-100,4,85,29,'打开文件夹',text('打开文件夹','ex-small'),()=>this.openFolder(dir),'ex-more');
            if(!files.length){this.empty(s,s.q?'没有匹配的 GIF':'添加本地 GIF','将 GIF 放进图片目录下的 GIF 文件夹。');return;}
            const grid=this.scroller(s,43,Math.ceil(files.length/3)*88+6);
            let i=0;
            const next=()=>{
                if(!live()||i>=files.length)return;
                const n=i++,file=files[n],y=Math.floor(n/3)*88;
                file.load_bytes_async(io,(source,res)=>{
                    if(!live())return;
                    try{
                        const [bytes]=source.load_bytes_finish(res);
                        if(picture(bytes,'image/gif')){
                            const activate=()=>{copyItem({bytes,mime:'image/gif'});this.close();Main.notify('GIF 已复制','在支持图片的应用中粘贴。');};
                            const preview=thumbnail(bytes,true,dx-8,76,s.f);
                            const key=btn(s,grid,12+n%3*dx,y,dx-2,85,file.get_basename(),preview.actor,activate);preview.bind(key);
                            s.targets.push({key,activate,y});this.hint(s,key,file.get_basename());
                        }
                    }catch{/* File removed. */}
                    next();
                });
            };
            next();
        };
        dir.enumerate_children_async('standard::name,standard::type,standard::size,standard::is-symlink',Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,GLib.PRIORITY_DEFAULT,io,(f,res)=>{
            if(!live())return;
            try{
                const it=f.enumerate_children_finish(res);
                let bytes=0;
                const batch=()=>it.next_files_async(48,GLib.PRIORITY_DEFAULT,io,(_it,result)=>{
                    if(!live())return;
                    try{
                        const infos=it.next_files_finish(result);
                        for(const info of infos){
                            const name=info.get_name(),size=info.get_size();
                            if(!info.get_is_symlink()&&info.get_file_type()===Gio.FileType.REGULAR&&!name.startsWith('.')&&
                                /\.gif$/i.test(name)&&name.toLowerCase().includes(s.q.toLowerCase())&&size<=4194304&&bytes+size<=25165824&&files.length<48){
                                files.push(dir.get_child(name));bytes+=size;
                            }
                        }
                        if(infos.length&&files.length<48){batch();return;}
                        it.close_async(GLib.PRIORITY_DEFAULT,null,null);
                    }catch{/* Folder removed. */}
                    draw();
                });
                batch();
            }catch{draw();}
        });
    }
    openFolder(dir){
        this.close();
        try{
            if(!dir.query_exists(null))dir.make_directory_with_parents(null);
            Gio.AppInfo.launch_default_for_uri(dir.get_uri(),global.create_app_launch_context(0,-1));
        }catch{Main.notifyError('无法打开 GIF 文件夹');}
    }
    focus(s,index,scroll=true){
        if(!s.targets.length)return;
        s.targets[s.selected]?.key.remove_style_pseudo_class('focus');
        if(index>=s.targets.length&&s.added<s.total&&s.grid&&s.page!==5&&s.page!==2){
            if(s.offset<s.added)this.query(s,s.added);
            s.deferred=index;return;
        }
        const i=Math.max(0,Math.min(index,s.targets.length-1));
        s.selected=i;const target=s.targets[i];target.key.add_style_pseudo_class('focus');
        if(s.view&&scroll){
            const a=s.view.vadjustment,top=target.y*s.f,low=top+s.dy*s.f;
            if(top<a.value)a.value=top;
            else if(low>a.value+a.page_size)a.value=low-a.page_size;
        }
    }
    event(s,e){
        if(this.s!==s)return GO;
        const t=e.type(),key=t===E.KEY_PRESS?e.get_key_symbol():0;
        if(s.input?.visible&&s.input.kimpanel?.showLookupTable&&
            (key||s.input.panel?.contains(global.stage.get_event_actor(e))))return GO;
        if(t===E.BUTTON_PRESS||t===E.TOUCH_BEGIN){
            const hit=global.stage.get_event_actor(e);
            if(s.pop){
                if(hit&&s.pop.contains(hit))return GO;
                this.dismiss(s);this.tabs(s);return STOP;
            }
            if(!hit||!s.card.contains(hit)){this.close();return STOP;}
            if(s.handle.contains(hit)){
                const [x,y]=e.get_coords();s.drag=[x-s.card.x,y-s.card.y];return STOP;
            }
        }
        if(s.drag){
            if(t===E.MOTION||t===E.TOUCH_UPDATE){
                const [x,y]=e.get_coords(),a=s.a;
                s.card.set_position(Math.round(Math.max(a.x,Math.min(a.x+a.width-s.card.width,x-s.drag[0]))),
                    Math.round(Math.max(a.y,Math.min(a.y+a.height-s.card.height,y-s.drag[1]))));
                return STOP;
            }
            if([E.TOUCH_END,E.TOUCH_CANCEL,E.BUTTON_RELEASE].includes(t)){s.drag=null;return STOP;}
        }
        if(!key)return GO;
        const ctrl=!!(e.get_state()&K.ModifierType.CONTROL_MASK);
        const shift=!!(e.get_state()&K.ModifierType.SHIFT_MASK);
        const superOn=!!(e.get_state()&(K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK));
        if(key===K.KEY_Escape){
            if(s.pop){this.dismiss(s);this.tabs(s);}
            else if(s.entry.visible&&s.entry.get_text())s.entry.set_text('');
            else this.close();
            return STOP;
        }
        if(superOn&&[K.KEY_period,K.KEY_semicolon,K.KEY_v,K.KEY_V].includes(key)){
            const dest=key===K.KEY_v||key===K.KEY_V?5:0;
            if(dest===s.page)this.close();else this.select(s,dest);return STOP;
        }
        if(s.pop){
            if([K.KEY_Left,K.KEY_Right,K.KEY_Tab,K.KEY_ISO_Left_Tab].includes(key)){
                const i=s.choices.indexOf(global.stage.get_key_focus()),n=s.choices.length;
                s.choices[(i+((key===K.KEY_Left||shift)?n-1:1))%n].grab_key_focus();return STOP;
            }
            return GO;
        }
        if(key===K.KEY_Tab||key===K.KEY_ISO_Left_Tab){
            this.select(s,(s.page+(shift?5:1))%6);return STOP;
        }
        if((key===K.KEY_Page_Up||key===K.KEY_Page_Down)&&groups[s.page]){
            const n=groups[s.page].length;this.select(s,s.page,(s.group+(key===K.KEY_Page_Up?n-1:1))%n);return STOP;
        }
        if(ctrl||superOn||!s.targets)return GO;
        const selected=s.targets[s.selected];
        if(key===K.KEY_Return||key===K.KEY_KP_Enter){
            if(s.busy)s.submit=true;
            else (selected??s.targets[0])?.activate();
            return STOP;
        }
        if(selected?.item){
            if(key===K.KEY_Delete){this.history.remove(selected.item);return STOP;}
            if(key===K.KEY_p){this.history.pin(selected.item);return STOP;}
        }
        if(selected?.row&&(key===K.KEY_Menu||shift&&key===K.KEY_F10)){this.context(s,selected.key,selected.row);return STOP;}
        if([K.KEY_Left,K.KEY_Right].includes(key)&&s.q&&!s.arrows)return GO;
        const delta=new Map([[K.KEY_Up,-s.cols],[K.KEY_Down,s.cols],[K.KEY_Left,-1],[K.KEY_Right,1]]);
        if(delta.has(key)){
            s.arrows=true;
            this.focus(s,s.selected<0?0:s.selected+delta.get(key));return STOP;
        }
        return GO;
    }
    async choose(s,glyph,row,copy=false,fromHistory=false){
        if(this.s!==s||s.busy)return;
        if(row&&row[1]){
            this.recent=[row[0],...this.recent.filter(x=>x!==row[0])].slice(0,12);
        }
        // Copy only on an explicit Copy gesture, or for a history item.
        // Plain text insertion uses the exact context captured before pushModal.
        if(copy&&!fromHistory){copyItem({text:glyph});this.close();return;}
        const ticket=s.ticket;
        if(!ticket||!glyph||/[\x00-\x1f\x7f\u2028\u2029]/.test(glyph)||glyph.length>4096){
            if(!fromHistory)copyItem({text:glyph});
            this.close();Main.notify('已复制到剪贴板','请在需要的位置粘贴。');return;
        }
        this.close(false,true);
        const seq=this.seq;
        for(const delay of [25,46,96,112]){
            await new Promise(resolve=>GLib.timeout_add(GLib.PRIORITY_DEFAULT,delay,()=>{resolve();return GLib.SOURCE_REMOVE;}));
            if(this.b.stopped||this.seq!==seq||!validSource(s))break;
            const result=await call('Insert',new GLib.Variant('(is)',[ticket,glyph]));
            if(result===1)return;
            if(result!==0)break;
        }
        call('Cancel',new GLib.Variant('(i)',[ticket]));
        if(!this.b.stopped&&seq===this.seq&&!Main.sessionMode.isLocked)
            Main.notify('原输入框不可用',fromHistory?'内容已复制，可手动粘贴。':'请重新定位光标，或在面板中右键复制。');
    }
    close(immediate=false,commit=false){
        const s=this.s;
        this.seq++;
        if(!s)return;
        this.s=null;
        stop(s,'typing');stop(s,'watch');this.dismiss(s);s.io?.cancel();
        if(!commit&&s.ticket)call('Cancel',new GLib.Variant('(i)',[s.ticket]));
        s.detach?.();s.detach=null;
        s.input?.detachSearch?.(s.root);
        if(s.grab)Main.popModal(s.grab);
        if(!s.root)return;
        s.root.reactive=false;
        if(immediate||reduced()){s.root.destroy();return;}
        const box=s.card;
        box.reactive=false;
        move(box,{translation_y:20*s.f,duration:167,onStopped:()=>s.root.destroy()},easeIn);
    }
    destroy(){
        this.close(true);
        for(const fn of this.undo.reverse())fn();
        this.history.disable();this.recent=[];
        this.art.clear();
    }
}
