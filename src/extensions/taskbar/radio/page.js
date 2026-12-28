import St from 'gi://St';
import Gio from 'gi://Gio';
import Atk from 'gi://Atk';
import {press,existing,enter,leave} from '../ui/motion.js';
import {RadioFrame,K,C,E,S,duration,column,line,label,graphic,button,tool,tween,enabled} from '../devices/frame.js';
import {bluetoothPage} from '../devices/page.js';
import {sourceFor} from './source.js';
import {dims as d} from './shapes.js';

class Card {
    constructor(page,n) {
        this.page=page;
        this.net=n;
        const f=page.f;
        const name=n.name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ')||'隐藏的网络';
        this.root=new St.Widget({style_class:'wr-card',layout_manager:new K.BinLayout(),y_expand:false,track_hover:true,reactive:true,x_expand:true});
        const col=column('',{x_expand:true});
        this.root.add_child(col);
        this.mark=new St.Widget({style_class:'wr-mark',width:d.accent*f,x_expand:true,x_align:S,y_expand:true,opacity:0,style:'margin:18px 0;'});
        this.mark.set_pivot_point(.5,.5);
        this.root.add_child(this.mark);
        const head=line('',{height:page.row,x_expand:true});
        col.add_child(head);
        const row=line('wr-summary',{x_expand:true});
        this.signal=graphic('lock3',d.signal*f);
        row.add_child(this.signal);
        const text=column('',{x_expand:true,y_align:C});
        this.name=label(name);
        this.status=label('','wr-subtitle');
        text.add_child(this.name);
        text.add_child(this.status);
        row.add_child(text);
        this.choose=button('wr-choose',name,row,()=>page.select(this),{x_expand:true});
        head.add_child(this.choose);
        this.info=tool('info','Wi-Fi 设置',()=>page.more(),f,17);
        this.info.style='margin-right:7px;';
        head.add_child(this.info);
        const details=column('wr-detail',{width:(d.width-2*d.inset-2)*f,
            style:'padding-left:'+(d.left-d.inset-3)+'px;'});
        this.check=graphic('check',14*f,'#fff');
        const well=new St.Bin({style_class:'wr-checkbox',width:d.check*f,height:d.check*f,child:this.check,y_align:C});
        const option=line('',{style:'spacing:8px;'});
        option.add_child(well);
        option.add_child(label('自动连接'));
        this.auto=button('wr-auto','自动连接',option,()=>{
            this.check.opacity=this.auto.checked?255:0;
            tween(this.check,{scale_x:this.auto.checked?1:.68,scale_y:this.auto.checked?1:.68},167);
        },{checked:true,toggle_mode:true,accessible_role:Atk.Role.CHECK_BOX,x_align:S,height:page.button,style:'margin:1px 0 3px;'});
        this.check.set_pivot_point(.5,.5);
        details.add_child(this.auto);
        const textAction=label('');
        this.action=button('wr-action','连接',textAction,()=>page.request(this),
            {width:d.action*f,height:page.button,x_align:E,x_expand:true});
        press(this.action,textAction,this.action);
        details.add_child(this.action);
        this.reveal=new St.Widget({style_class:'wr-reveal',clip_to_allocation:true,height:0,visible:false,x_expand:true});
        this.reveal.add_child(details);
        this.content=details;
        col.add_child(this.reveal);
        n.connectObject('notify::signal-strength',()=>this.paint(),
            'notify::is-active',()=>page.schedule(),'notify::secure',()=>page.schedule(),this.root);
        this.paint();
    }
    paint() {
        const n=this.net;
        const key=(n.secure?'lock':'open')+Math.min(3,Math.floor(n.signal_strength/25));
        if (this.level!==key) this.signal.setSymbol(key);
        this.level=key;
    }
    update(open,animate) {
        const n=this.net,p=this.page,f=p.f,active=n.is_active;
        const check=!active&&!n.hasConnections()&&n.canAutoconnect();
        const changed=this.expanded!==open;
        const before=this.expanded;
        const status=p.source.status(n);
        this.expanded=open;
        this.active=active;
        this.paint();
        this.status.text=status;
        this.status.visible=open||active;
        this.info.visible=active&&!!p.source.settings;
        this.choose.accessible_name=this.name.text+'，'+status+'，信号 '+n.signal_strength+'%';
        const verb=active?(status==='正在连接…'?'取消':'断开连接'):'连接';
        this.action.child.text=verb;
        this.action.accessible_name=verb+' '+this.name.text;
        enabled(this.action,open&&!p.pending&&p.source.mutable&&status!=='正在断开连接…');
        enabled(this.auto,check&&open&&!p.pending);
        this.auto.visible=check;
        this.auto.accessible_name='自动连接 '+this.name.text;
        const height=open?p.button+8*f+(check?p.button+14*f:0):0;
        if (!changed&&height===this.height) return;
        this.height=height;
        const ms=animate&&before!==undefined?(open?250:167):0;
        if (open) {
            this.root.add_style_pseudo_class('checked');
            this.reveal.show();
            if (!before&&this.reveal.height<1) this.content.translation_y=-9*f;
        } else this.root.remove_style_pseudo_class('checked');
        tween(this.content,{translation_y:open?0:-9*f},ms,open?enter:leave);
        this.mark.opacity=open?255:0;
        tween(this.mark,{scale_y:open?1:.25},ms?167:0);
        tween(this.reveal,{height,onComplete:()=>{
            if (!this.expanded) this.reveal.hide();
        }},ms,open?existing:leave);
    }
}

class WirelessPage extends RadioFrame {
    sync(first=false) {
        const w=this.source;
        if (!w.present) {this.sub.close({animate:false});return;}
        if (first||this.toggle.checked!==w.enabled) {
            this.toggle.checked=w.enabled;
            tween(this.thumb,{translation_x:w.enabled?20*this.f:0},first?0:167);
        }
        enabled(this.toggle,w.mutable&&!this.switching&&!this.pending);
        enabled(this.refresh,w.enabled&&w.mutable&&!this.refreshing);
        const networks=w.networks;
        const active=networks.find(n=>n.is_active);
        const next=networks.filter(n=>!this.cards.has(n));
        const live=new Set(networks);
        let focusLost=false;
        for (const [n,card] of this.cards) {
            if (live.has(n)) continue;
            const t=global.stage.get_key_focus();
            if (t&&card.root.contains(t)) focusLost=true;
            this.cards.delete(n);
            card.root.destroy();
        }
        // Keep stable positions as signal strengths fluctuate. Promote a new
        // active network once, and append newly discovered networks in order.
        for (const n of next) {
            const card=new Card(this,n);
            this.list.add_child(card.root);
            this.cards.set(n,card);
        }
        if (active&&active!==this.connected) {
            this.list.set_child_at_index(this.cards.get(active).root,0);
            this.selected=active;
        } else if (this.selected&&!live.has(this.selected)) this.selected=active;
        this.connected=active;
        this.body.visible=networks.length>0;
        this.empty.visible=!this.body.visible;
        this.empty.get_first_child().text=w.enabled?'找不到 Wi-Fi 网络':'Wi-Fi 已关闭';
        this.empty.get_last_child().text=w.enabled?'请稍后刷新网络列表':w.mutable?'打开 Wi-Fi 以查看可用网络':'无线网络当前不可用';
        for (const [n,c] of this.cards) c.update(n===this.selected,!first);
        if (focusLost) (this.cards.get(this.selected??networks[0])?.choose??this.toggle).grab_key_focus();
        if (this.refreshing&&(!w.enabled||w.scanning!==this.scanStamp)) this.finishScan();
    }
    select(c) {
        if (this.pending||this.done||!this.sub.isOpen) return;
        const previous=this.cards.get(this.selected);
        this.selected=c.net;
        if (previous&&previous!==c) previous.update(false,true);
        c.update(true,true);
        // Before layout the old card still owns its full height. Project both
        // endpoints together, then use the new allocation to finish at the
        // lower bound even if the adjustment was clamped during expansion.
        const token=this.follow={};
        const top=this.list.get_children().indexOf(c.root)*this.row;
        const bottom=top+this.row+c.height;
        const adj=this.body.vadjustment;
        const to=Math.min(top,Math.max(adj.value,bottom-this.body.height));
        adj.remove_transition('value');
        if (!duration(1)) adj.value=to;
        else if (Math.abs(to-adj.value)>0.5)
            adj.ease(to,{duration:250,progress_mode:K.AnimationMode.EASE_OUT_CUBIC});
        adj.get_transition('value')?.set_cubic_bezier_progress(...existing);
        this.later(duration(250)||34,()=>{
            if(this.follow!==token||this.cards.get(c.net)!==c||!c.expanded) return;
            this.follow=null;
            this.ensure(c);
        });
    }
    async scan() {
        if (this.refreshing||this.done||!this.source.enabled||!this.sub.isOpen) return;
        const token=this.refreshing={};
        this.scanStamp=this.source.scanning;
        enabled(this.refresh,false);
        const icon=this.refresh.child;
        icon.set_pivot_point(.5,.5);
        tween(icon,{rotation_angle_z:360},250,existing);
        this.note.text='正在刷新…';
        this.messageToken=null;
        this.later(6500,()=>{if (token===this.refreshing) this.finishScan('请稍后重试');});
        try {await this.source.refresh();}
        catch {if (token===this.refreshing) this.finishScan('请稍后重试');}
    }
    finishScan(error='') {
        if (!this.refreshing||this.refreshing==='settling'||this.done) return;
        this.refreshing='settling';
        this.later(duration(250)||1,()=>{
            this.refreshing=null;
            this.refresh.child.rotation_angle_z=0;
            if (!this.messageToken) this.message(error);
            enabled(this.refresh,this.source.enabled&&this.source.mutable);
        });
    }
    async request(card) {
        if (this.done||this.pending||!card.expanded||this.switching||!this.sub.isOpen) return;
        this.pending=true;
        const active=card.active;
        enabled(card.action,false);
        try {
            await this.source.action(card.net,active,card.auto.checked);
            if (!active&&!this.done) this.menu.close();
        } catch {this.message(active?'无法断开连接':'无法连接');}
        finally {this.pending=false;this.schedule();}
    }
}
export function radioTheme(restore) {
    const theme=St.ThemeContext.get_for_stage(global.stage).get_theme();
    const dir=Gio.File.new_for_uri(import.meta.url).get_parent();
    for(const folder of [dir,dir.get_parent().get_child('devices')]) {
        const sheet=folder.get_child('panel.css');
        theme.load_stylesheet(sheet);
        restore.push(()=>theme.unload_stylesheet(sheet));
    }
}
export function wirelessPage(menu,sub,grid,f) {
    const source=sourceFor(sub);
    if (!source) return bluetoothPage(menu,sub,grid,f);
    return new WirelessPage(menu,sub,grid,f,source);
}
