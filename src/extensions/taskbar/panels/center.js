// Windows-style split flyout. The Shell's message view stays live, with its
// original scroll container, accessibility, app actions and dismissal logic.
import {material} from '../ui/material.js';
import {PlayerCard} from './media.js';
import {MediaMessage} from 'resource:///org/gnome/shell/ui/messageList.js';
import {pageStep} from '../ui/wheel.js';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,existing,enter,press} from '../ui/motion.js';

const C=Clutter.ActorAlign.CENTER;
const row=(cls,props={})=>new St.BoxLayout({style_class:cls,...props});
const col=(cls,props={})=>row(cls,{orientation:Clutter.Orientation.VERTICAL,...props});
const label=(text,cls='',props={})=>new St.Label({text,style_class:cls,y_align:C,...props});
// Fixed artwork uses a single CSS node. St.Icon would swap its texture
// child during the frame that a popup moves between different DPI screens.
const svg=(name,size=16)=>new St.Widget({style_class:'wc-glyph wc-'+name+'-glyph',
    style:'width:'+size+'px;height:'+size+'px;',x_align:C,y_align:C});
const dayOfWeek=['日','一','二','三','四','五','六'];
function localDay(date=new Date()) {
    return [date.getFullYear(),date.getMonth()+1,date.getDate()];
}
function format([year,month,day]){
    return year+'年'+month+'月'+day+'日';
}
function button(name,child,fn,cls='wc-action'){
    const b=new St.Button({style_class:cls,child,can_focus:true,accessible_name:name,y_align:C});
    b.connect('clicked',fn);
    press(b,child,b);
    return b;
}
function listen(obj,name,fn,undo){
    const id=obj.connect(name,fn);
    undo.push(()=>obj.disconnect(id));
}

export class Center {
    constructor(bridge,monitor,scale,plans) {
        this.bridge=bridge;
        this.date=bridge.status.dateMenu;
        this.focus=bridge.focus;
        this.settings=bridge.owner.shortcuts;
        this.scale=scale;
        this.undo=[];
        this.h=Math.floor(monitor.height/scale);
        this.width=360;
        this.pitch=this.h<690?31:40;
        this.contentHeight=44+28+6*this.pitch+6;
        this.days=[];
        this.monthCache=new Map();
        const surface=this.date.menu.box;
        const original=surface.get_first_child();
        const oldStyle=surface.get_style();
        const wasVisible=original.visible;
        original.hide();
        surface.add_style_class_name('wc-surface');
        surface.set_style('background-color:transparent; border:0; box-shadow:none; padding:0; margin:0 12px 17px 0; spacing:0;');
        this.root=col('wc-stack',{width:this.width*scale});
        surface.add_child(this.root);
        this.undo.push(()=>{
            this.root.destroy();
            surface.remove_style_class_name('wc-surface');
            surface.set_style(oldStyle);
            original.visible=wasVisible;
        });
        this.coordinateMenus();
        this.buildNotifications();
        this.buildCalendar();
        this.buildFocus();
        this.player=PlayerCard.attach(this,plans);
        if(this.player){
            this.undo.push(()=>this.player.destroy());
            this.updateNotifications();
        }
        this.syncFocus();
        this.goToday();
        this.fold(this.settings.get_boolean('calendar-folded')||this.h<560,false);
        listen(this.date.menu,'open-state-changed',(_menu,open)=>{
            if(open){
                this.goToday();
                this.setMonitor(Main.layoutManager.primaryMonitor);
                this.syncFocus();
            }
            this.focus.tick();
        },this.undo);
        listen(this.date._clock,'notify::clock',()=>{
            const now=localDay();
            if(format(now)!==format(this.today)){
                const follow=format(this.selected)===format(this.today);
                if(follow)this.goToday();
                else { this.today=now; this.restyle(); }
            }
        },this.undo);
    }
    setMonitor(monitor){
        if(!monitor)return;
        this.h=Math.floor(monitor.height/this.scale);
        this.updateNotifications();
    }
    coordinateMenus(){
        // Panel.js only blocks banners for menus in the original top bar.
        // Preserve any pre-existing block owned by another surface.
        const tray=Main.messageTray;
        const menus=[this.date.menu,this.bridge.status.quickSettings.menu];
        let ownsBlock=false;
        const sync=()=>{
            if(menus.some(menu=>menu.isOpen)){
                if(!tray._bannerBlocked){
                    ownsBlock=true;
                    tray.bannerBlocked=true;
                }
            }else if(ownsBlock){
                ownsBlock=false;
                tray.bannerBlocked=false;
            }
        };
        this.undo.push(()=>{if(ownsBlock)tray.bannerBlocked=false;});
        for(const menu of menus){
            menu._boxPointer.add_style_class_name('wc-pointer');
            this.undo.push(()=>menu._boxPointer.remove_style_class_name('wc-pointer'));
            listen(menu,'open-state-changed',sync,this.undo);
            this.clickOnly(menu);
        }
        sync();
    }
    clickOnly(menu,undo=this.undo){
        // Shell normally changes top-bar menus on pointer entry. These
        // controllers are shared. Borrow them only for the active flyout.
        const held=[];
        const restore=()=>{for(const action of held.splice(0))action.enabled=true;};
        const sync=()=>{
            restore();
            if(!menu.isOpen)return;
            for(const key of ['popup-manager-motion-controller','popup-manager-click-gesture']){
                const action=menu.actor.get_action(key);
                if(action?.enabled){action.enabled=false;held.push(action);}
            }
        };
        const id=menu.connect('open-state-changed',sync);
        undo.push(()=>{menu.disconnect(id);restore();});
        sync();
        listen(menu.actor,'captured-event',(_,event)=>{
            const type=event.type();
            if(!menu.isOpen||!held.length||
               (type!==Clutter.EventType.BUTTON_PRESS&&type!==Clutter.EventType.TOUCH_BEGIN))
                return Clutter.EVENT_PROPAGATE;
            const target=global.stage.get_event_actor(event);
            if(target&&menu.actor.contains(target))return Clutter.EVENT_PROPAGATE;
            const src=menu._boxPointer._sourceActor;
            menu.close();
            this.bridge.switchAt(event,src);
            return Clutter.EVENT_STOP;
        },undo);
    }
    buildNotifications(){
        const messages=this.date._messageList;
        const view=messages._messageView;
        const parent=messages.get_parent(),index=parent.get_children().indexOf(messages);
        const prev={style:messages.style,y_expand:messages.y_expand};
        const controls=messages._clearButton.get_parent();
        const placeholder=messages._placeholder;
        const icon=placeholder._icon,caption=placeholder._label;
        const old=[controls.visible,icon.visible,caption.text,placeholder.style];
        controls.hide();
        icon.hide();
        caption.text='没有新通知';
        placeholder.set_style('padding:0; margin:0; spacing:0;');
        this.notices=col('wc-card wc-notices');
        material(this.notices);
        this.root.add_child(this.notices);
        const header=row('wc-head');
        this.notices.add_child(header);
        header.add_child(label('通知','wc-title',{x_expand:true}));
        this.bell=svg('bell',17);
        this.dnd=button('请勿打扰',this.bell,()=>this.focus.toggleDnd(),'wc-dnd');
        header.add_child(this.dnd);
        this.clear=button('全部清除',label('全部清除'),()=>view.clear(),'wc-clear');
        header.add_child(this.clear);
        parent.remove_child(messages);
        this.notices.add_child(messages);
        this.messages=messages;
        messages.y_expand=false;
        this.undo.push(()=>{
            this.notices.remove_child(messages);
            messages.set_style(prev.style);
            messages.y_expand=prev.y_expand;
            parent.insert_child_at_index(messages,index);
            controls.visible=old[0];icon.visible=old[1];caption.text=old[2];
            placeholder.set_style(old[3]);
        });
        // Shell may dispose the panel before disabling extensions on logout.
        // Child removal must not queue work against the destroyed controls.
        let disposed=false;
        const cancel=()=>{
            disposed=true;
            if(this.resize)GLib.source_remove(this.resize);
            this.resize=0;
        };
        const defer=()=>{
            if(disposed||this.resize)return;
            this.resize=GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
                this.resize=0;this.updateNotifications();return GLib.SOURCE_REMOVE;
            });
        };
        for(const sig of ['notify::empty','notify::can-clear','notify::expanded-group','child-added','child-removed'])
            listen(view,sig,defer,this.undo);
        listen(this.notices,'destroy',cancel,this.undo);
        this.undo.push(cancel);
    }
    updateNotifications(){
        const view=this.messages._messageView;
        this.clear.visible=view.can_clear;
        // Keep the notification viewport stable while devices / messages
        // change. GNOME's message list owns scrolling and keyboard focus.
        // Folding frees space for the list only via an explicit user action.
        const available=this.h-52-42-111-(this.folded?0:this.contentHeight)-61;
        const visible=this.player?.relocated?view.messages.filter(m=>!(m instanceof MediaMessage)):view.messages;
        this.messages._placeholder.visible=visible.length===0;
        const height=Math.max(50,Math.min(100,available));
        if(this.listHeight!==height){
            this.listHeight=height;
            this.messages.set_style('height:'+height+'px;width:338px;margin:0; padding:0; border:0;');
        }
    }
    buildCalendar(){
        this.card=col('wc-card wc-calendar');
        material(this.card);
        this.root.add_child(this.card);
        this.heading=label('','wc-date',{x_expand:true});
        this.foldIcon=svg('chevron',14);
        this.foldIcon.set_pivot_point(.5,.5);
        this.foldButton=button('折叠日历',this.foldIcon,()=>this.fold(!this.folded,true),'wc-fold');
        const top=row('wc-top');
        this.card.add_child(top);
        this.todayButton=button('回到今天',this.heading,()=>this.goToday(true),'wc-today');
        this.todayButton.x_expand=true;
        this.todayButton.x_align=Clutter.ActorAlign.START;
        top.add_child(this.todayButton);
        top.add_child(this.foldButton);
        this.clip=new St.Widget({clip_to_allocation:true});
        this.card.add_child(this.clip);
        const body=this.body=col('wc-body',{width:358*this.scale,height:this.contentHeight*this.scale});
        this.clip.add_child(body);
        const month=row('wc-month-row',{height:44*this.scale});
        this.title=label('','wc-month',{x_expand:true});
        this.before=button('上个月',svg('up',13),()=>this.changeMonth(-1));
        this.after=button('下个月',svg('down',13),()=>this.changeMonth(1));
        month.add_child(this.title);month.add_child(this.before);month.add_child(this.after);
        body.add_child(month);
        const weekdays=row('wc-week',{height:28*this.scale,x_align:C});
        for (const ch of '一二三四五六日'){
            const cell=new St.Bin({width:46*this.scale,child:label(ch,'wc-weekday',{x_align:C})});
            weekdays.add_child(cell);
        }
        body.add_child(weekdays);
        // Restrict the month shift to the 42 cells. Keep weekday names still.
        const rows=new St.Bin({height:this.pitch*6*this.scale,clip_to_allocation:true,x_align:C});
        this.grid=col('wc-grid',{x_align:C});
        rows.set_child(this.grid);
        body.add_child(rows);
        for(let week=0;week<6;week++){
            const line=row('wc-week',{height:this.pitch*this.scale});
            for(let j=0;j<7;j++){
                const b=button('日期',label(''),()=>this.select(b,true),'wc-day');
                b.set_size((this.pitch-4)*this.scale,(this.pitch-4)*this.scale);
                b.x_align=C;
                b.connect('key-press-event',(_actor,e)=>this.dayKey(b,e));
                line.add_child(new St.Bin({width:46*this.scale,child:b}));
                this.days.push(b);
            }
            this.grid.add_child(line);
        }
        this.body.reactive=true;
        this.body.connect('scroll-event',(_a,e)=>{
            const delta=pageStep(this,e);
            if(delta)this.changeMonth(delta);
            return Clutter.EVENT_STOP;
        });
    }
    fold(value,animate){
        this.folded=value;
        if(animate)this.settings.set_boolean('calendar-folded',value);
        this.foldButton.accessible_name=value?'展开日历':'折叠日历';
        if(!value)this.clip.show();
        if(value && this.clip.contains(global.stage.get_key_focus()??this.root))this.foldButton.grab_key_focus();
        const height=value?0:this.contentHeight*this.scale;
        const duration=animate?250:0;
        if(!value)this.updateNotifications();
        move(this.foldIcon,{rotation_angle_z:value?180:0,duration},existing);
        move(this.clip,{height,duration,onComplete:()=>{
            if(value!==this.folded)return;
            if(value)this.clip.hide();
            this.updateNotifications();
        }},existing);
        if(!animate)this.updateNotifications();
    }
    goToday(animated=false){
        const today=localDay();
        // Reopening an unchanged month should not relabel 42 buttons or
        // replace their accessible names and keyboard focus.
        if(!animated&&this.renderedMonth===today[0]*12+today[1]&&this.year===today[0]&&this.month===today[1]&&
           format(this.today)===format(today)&&format(this.selected)===format(today))return;
        this.today=today;
        this.selected=today;
        this.request(today[0],today[1],animated);
    }
    changeMonth(step){
        const n=this.year*12+this.month-1+step;
        this.request(Math.floor(n/12),n%12+1,true);
    }
    request(y,m,animate=false,focus=false){
        if(y<1601||y>9999)return;
        this.direction=(y*12+m)-(this.year*12+this.month);
        this.year=y;this.month=m;
        this.shift=animate&&this.direction!==0;
        this.focusDay=focus;
        this.token=++this.bridge.calendarToken;
        const saved=this.monthCache.get(y*12+m);
        if(saved)this.receive({year:y,month:m,dates:saved,token:this.token});
        else this.bridge.send({type:'calendar',year:y,month:m,token:this.token});
    }
    receive({year,month,dates,token}){
        if(token!==this.token||dates.length!==42)return;
        if(this.monthCache.size>24)this.monthCache.delete(this.monthCache.keys().next().value);
        this.renderedMonth=year*12+month;
        this.monthCache.set(this.renderedMonth,dates);
        this.title.text=year+'年'+month+'月';
        this.before.reactive=year!==1601||month!==1;
        this.after.reactive=year!==9999||month!==12;
        for(let i=0;i<dates.length;i++){
            const b=this.days[i];
            b.date=dates[i];
            b.get_child().text=String(b.date[2]);
            b.accessible_name=format(b.date)+' 星期'+dayOfWeek[(i+1)%7];
            b.reactive=b.date[0]>=1601&&b.date[0]<=9999;
        }
        this.restyle();
        if(this.shift&&this.grid.mapped){
            this.grid.remove_all_transitions();
            this.grid.translation_y=Math.sign(this.direction)*14*this.scale;
            move(this.grid,{translation_y:0,duration:250},enter);
        }
        if(this.focusDay)this.days.find(b=>b.can_focus)?.grab_key_focus();
    }
    restyle(){
        const today=format(this.today),sel=format(this.selected);
        const [y,m,d]=this.selected;
        const title=sel+'  星期'+dayOfWeek[new Date(y,m-1,d).getDay()];
        this.heading.text=title;
        this.todayButton.accessible_name=title+'，回到今天';
        let keyboard;
        for(const b of this.days){
            if(!b.date)continue;
            const id=format(b.date);
            b.style_class='wc-day'+(b.date[1]!==this.month?' wc-other':'')+
                (id===today?' wc-current':id===sel?' wc-selected':'');
            b.can_focus=false;
            if(id===sel||(!keyboard&&b.date[1]===this.month))keyboard=b;
        }
        if(keyboard)keyboard.can_focus=true;
    }
    select(b,focus=false){
        if(!b.date||!b.reactive)return;
        this.selected=b.date;
        if(b.date[1]!==this.month)this.request(b.date[0],b.date[1],true,focus);
        else {this.restyle();if(focus)b.grab_key_focus();}
    }
    dayKey(b,event){
        const k=event.get_key_symbol();
        const delta=new Map([[Clutter.KEY_Left,-1],[Clutter.KEY_Right,1],[Clutter.KEY_Up,-7],[Clutter.KEY_Down,7]]).get(k);
        if(delta===undefined&&![Clutter.KEY_Page_Up,Clutter.KEY_Page_Down,Clutter.KEY_Home].includes(k))
            return Clutter.EVENT_PROPAGATE;
        let [y,m,d]=b.date;
        if(k===Clutter.KEY_Home)[y,m,d]=localDay();
        else if(delta!==undefined)[y,m,d]=localDay(new Date(y,m-1,d+delta));
        else{
            const target=new Date(y,m-1+(k===Clutter.KEY_Page_Up?-1:1),1);
            [y,m]=localDay(target);
            d=Math.min(d,new Date(y,m,0).getDate());
        }
        if(y>=1601&&y<=9999){this.selected=[y,m,d];this.request(y,m,true,true);}
        return Clutter.EVENT_STOP;
    }
    buildFocus(){
        const foot=row('wc-footer');
        this.card.add_child(foot);
        const session=this.focus;
        this.minus=button('缩短专注时间',svg('minus'),()=>session.change(-1),'wc-trim');
        this.plus=button('延长专注时间',svg('plus'),()=>session.change(1),'wc-trim');
        this.counter=label('','wc-counter',{x_align:C});
        this.runLabel=label('专注');
        this.runIcon=svg('play',15);
        const action=row('wc-run-content',{x_align:C});
        action.add_child(this.runIcon);
        action.add_child(this.runLabel);
        this.run=button('开始专注',action,()=>session.running?session.stop(false):session.start(),'wc-run');
        foot.add_child(this.minus);
        foot.add_child(new St.Bin({width:88*this.scale,child:this.counter}));
        foot.add_child(this.plus);
        foot.add_child(new St.Widget({x_expand:true}));
        foot.add_child(this.run);
    }
    syncFocus(){
        const f=this.focus,active=f.running;
        const left=f.left;
        const next=active?Math.floor(left/60)+':'+String(left%60).padStart(2,'0'):f.minutes+' 分钟';
        if(this.counter.text!==next)this.counter.text=next;
        if(this.lastFocus===active && this.lastDnd===f.dnd && this.lastMinutes===f.minutes)return;
        this.lastFocus=active;this.lastDnd=f.dnd;this.lastMinutes=f.minutes;
        this.bell.style_class='wc-glyph wc-'+(f.dnd?'quiet':'bell')+'-glyph';
        this.dnd.accessible_name=(f.dnd?'关闭':'打开')+'请勿打扰';
        this.dnd.reactive=this.dnd.can_focus=f.banners.is_writable('show-banners');
        if(f.dnd)this.dnd.add_style_pseudo_class('checked');
        else this.dnd.remove_style_pseudo_class('checked');
        this.runLabel.text=active?'结束专注':'专注';
        this.run.accessible_name=active?'结束专注':'开始专注';
        this.runIcon.style_class='wc-glyph wc-'+(active?'stop':'play')+'-glyph';
        for(const [b,ok] of [[this.minus,f.minutes>5],[this.plus,f.minutes<240]]){
            b.reactive=b.can_focus=!active&&ok;
            b.opacity=b.reactive?255:90;
        }
    }
    destroy(){
        this.date.menu.close({animate:false});
        this.undo.reverse().forEach(fn=>fn());
        this.undo=[];
    }
}
