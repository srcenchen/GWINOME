import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {press,existing,enter,leave} from '../ui/motion.js';
import {RadioFrame,K,C,E,S,duration,column,line,label,paletteIcon,button,tween,enabled} from './frame.js';
import {metrics as d,symbols,gauge} from './shapes.js';
import {radioFor,paired,kind,title,recognized,runAction,intent} from './bluez.js';

const images=new Map();
function graphic(key,dark){
    const id=(dark?'dark:':'light:')+key;
    if(!images.has(id)){
        const svg=typeof key==='number'?gauge.replace('@width',(key*.12).toFixed(2)):symbols[key];
        const svgColor=dark?svg.replaceAll('#191919','#fafafa').replaceAll('#505050','#e3e3e3'):svg;
        images.set(id,Gio.BytesIcon.new(new GLib.Bytes(new TextEncoder().encode(svgColor))));
    }
    return images.get(id);
}
const icon=(key,size)=>paletteIcon(key,size,graphic);
const order=c=>c.device.connected?0:1;
const isPending=verb=>verb==='配对'?'正在配对…':verb==='连接'?'正在连接…':'正在断开连接…';
const status=d=>d.connected?'已连接':paired(d)?'未连接':'';

class DeviceCard {
    constructor(page,device) {
        this.p=page;
        this.device=device;
        const f=page.f;
        this.root=new St.Widget({style_class:'bd-card',layout_manager:new K.BinLayout(),y_expand:false,x_expand:true,reactive:true,track_hover:true});
        const box=column('',{x_expand:true});
        this.root.add_child(box);
        this.mark=new St.Widget({style_class:'wr-mark bd-mark',x_align:S,x_expand:true,
            width:d.marker*f,y_expand:true,opacity:0,style:'margin:18px 0 '+(d.expanded-d.bar-18)+'px;'});
        this.mark.set_pivot_point(.5,.5);
        this.root.add_child(this.mark);
        const row=line('bd-row',{x_expand:true,style:'spacing:'+(d.name-5-12-d.symbol-1)+'px;'});
        this.symbol=icon(kind(device),d.symbol*f);
        row.add_child(this.symbol);
        const text=column('',{y_align:C,x_expand:true});
        this.name=label('');
        this.sub=label('','bd-sub',{style:page.small});
        text.add_child(this.name);
        text.add_child(this.sub);
        row.add_child(text);
        this.battery=line('bd-charge',{y_align:C,visible:false});
        this.percent=label('','',{style:page.small});
        this.gauge=icon(0,d.symbol*f);
        this.battery.add_child(this.percent);
        this.battery.add_child(this.gauge);
        row.add_child(this.battery);
        this.choose=button('wr-choose bd-choose','设备',row,()=>page.select(this),{x_expand:true});
        box.add_child(this.choose);
        const txt=label('');
        this.action=button('bd-action','连接',txt,()=>page.request(this),
            {width:d.button*f,height:page.actionHeight});
        press(this.action,txt,this.action);
        this.reveal=new St.Widget({style_class:'bd-reveal',visible:false,x_expand:true,clip_to_allocation:true,height:0});
        this.reveal.add_child(this.action);
        box.add_child(this.reveal);
        device.connectObject('notify::alias',()=>page.schedule(),'notify::name',()=>page.schedule(),
            'notify::icon',()=>page.schedule(),'notify::type',()=>page.schedule(),
            'notify::paired',()=>page.schedule(),'notify::trusted',()=>page.schedule(),
            'notify::connected',()=>page.schedule(),this.root);
        page.source.power.observe(device,this.root,pct=>{
            this.battery.visible=pct!==null;
            if(pct!==null){
                this.percent.text=pct+'%';
                this.gauge.setSymbol(pct);
            }
            this.describe();
        });
    }
    describe(){
        const parts=[this.name.text,this.sub.text];
        if(this.battery.visible)parts.push('电量 '+this.percent.text);
        this.choose.accessible_name=parts.filter(Boolean).join('，');
    }
    update(open,animate){
        const p=this.p,n=this.device,f=p.f;
        const verb=intent(n);
        if(this.verb&&this.verb!==verb){this.error='';this.retryInSettings=false;}
        this.verb=verb;
        const saved=paired(n);
        this.symbol.setSymbol(kind(n));
        this.name.text=title(n);
        this.sub.text=this.pending?isPending(this.pending):this.error||status(n);
        this.sub.visible=!!this.sub.text;
        this.symbol.translation_y=this.sub.visible?-Math.round(8*p.textScale)*f:0;
        this.base=saved||this.sub.visible?p.row:p.nearby;
        this.choose.height=this.base;
        this.describe();
        this.action.child.text=this.pending?'请稍候':this.retryInSettings?'打开设置':this.verb;
        this.action.accessible_name=this.action.child.text+' '+this.name.text;
        if(saved||this.pending)this.action.remove_style_class_name('bd-pair');
        else this.action.add_style_class_name('bd-pair');
        enabled(this.action,open&&!p.pending&&!p.switching&&p.source.controls);
        if(this.open===open)return;
        const ms=animate&&this.open!==undefined?(open?250:167):0;
        this.open=open;
        this.extra=open?p.actionHeight+(d.expanded-d.paired-d.actionHeight)*f:0;
        if(open){
            this.root.add_style_pseudo_class('checked');
            this.reveal.show();
            if(this.reveal.height<1)this.action.translation_y=-9*f;
            this.action.set_position((d.width-5-d.actionInset-d.button)*f,0);
        }else this.root.remove_style_pseudo_class('checked');
        tween(this.action,{translation_y:open?0:-9*f},ms,open?enter:leave);
        this.mark.opacity=open?255:0;
        tween(this.mark,{scale_y:open?1:.25},ms?167:0);
        tween(this.reveal,{height:this.extra,onComplete:()=>{
            if(!this.open)this.reveal.hide();
        }},ms,open?existing:leave);
    }
}

class DevicePage extends RadioFrame {
    constructor(menu,sub,grid,f,source){
        super(menu,sub,grid,f,source);
        this.root.add_style_class_name('bd-panel');
        const scale=this.textScale;
        this.small='font-size:'+Math.round(12*scale)+'px;';
        this.row=Math.max(d.paired,Math.ceil(41*scale+9))*f;
        this.nearby=Math.max(d.nearby,Math.ceil(22*scale+12))*f;
        this.actionHeight=Math.max(d.actionHeight,Math.ceil(20*scale+10))*f;
        const heading=text=>new St.Bin({style_class:'bd-group',x_expand:true,
            child:label(text,'',{x_align:S,x_expand:true}),height:Math.max(d.group,Math.ceil(20*scale+10))*f});
        this.known=heading('你的设备');
        this.near=heading('新设备');
        this.divider=new St.Bin({height:10*f,x_expand:true,
            child:new St.Widget({style_class:'bd-divider',height:f,y_align:C,x_expand:true})});
        this.hint=label('正在搜索设备…','bd-sub',{height:this.nearby,style:this.small+'padding-left:11px;'});
        const text=label('显示所有设备','',{x_align:S,x_expand:true});
        this.showAll=button('bd-all',text.text,text,()=>{
            this.all=!this.all;
            text.text=this.showAll.accessible_name=this.all?'仅显示常用设备':'显示所有设备';
            this.sync();
            this.later(25,()=>this.ensure({root:this.showAll}));
        },{x_expand:true,height:this.nearby});
        for(const a of [this.known,this.divider,this.near,this.hint,this.showAll])this.list.add_child(a);
    }
    mount(animate){
        super.mount(animate);
        if(this.source.enabled)this.scan();
    }
    async scan(){
        const s=this.source;
        if(this.done||!this.sub.isOpen||!s.enabled||!s.controls||this.search)return;
        const token=this.search={};
        this.scanError=false;
        this.refresh.accessible_name='正在搜索设备…';
        enabled(this.refresh,false);
        this.schedule();
        try {
            const started=await s.discover();
            if(token!==this.search||this.done)return;
            if(!started){this.stopSearch();return;}
            this.later(15000,()=>{if(this.search===token)this.stopSearch();});
        }catch{
            if(token===this.search&&!this.done){
                this.scanError=true;
                this.stopSearch();
                this.message('无法搜索设备');
            }
        }
    }
    stopSearch(){
        if(!this.search)return;
        this.search=null;
        this.source.stop();
        this.refresh.accessible_name=this.source.refreshLabel??'刷新设备列表';
        this.schedule();
    }
    sync(first=false){
        const s=this.source;
        if(!s.present){this.sub.close({animate:false});return;}
        if(first||this.toggle.checked!==s.enabled){
            this.toggle.checked=s.enabled;
            tween(this.thumb,{translation_x:s.enabled?20*this.f:0},first?0:167);
        }
        enabled(this.toggle,s.controls&&!this.switching&&!this.pending);
        if(!s.enabled||this.adapter!==s.adapter){this.stopSearch();this.ready=false;}
        const now=s.enabled&&!s.turning;
        const resume=!first&&now&&(!this.active||this.adapter!==s.adapter);
        this.active=now;
        this.adapter=s.adapter;
        if(resume)this.scan();
        enabled(this.refresh,s.enabled&&s.controls&&!this.search);
        const list=s.devices.filter(n=>this.all||recognized(n));
        const live=new Set(list);
        let lost=false;
        for(const [device,c] of this.cards){
            if(live.has(device))continue;
            const key=global.stage.get_key_focus();
            if(key&&c.root.contains(key))lost=true;
            if(c===this.selected)this.selected=null;
            this.cards.delete(device);
            c.root.destroy();
        }
        const born=new Set();
        for(const dev of list){
            if(this.cards.has(dev))continue;
            const card=new DeviceCard(this,dev);
            this.list.add_child(card.root);
            this.cards.set(dev,card);
            born.add(card);
        }
        const groups=[[],[]];
        for(const c of this.cards.values())groups[paired(c.device)?0:1].push(c);
        const [known,newItems]=groups;
        if(first||!this.ready){
            known.sort((a,b)=>order(a)-order(b)||title(a.device).localeCompare(title(b.device)));
            this.ready=!!list.length;
        }else{
            const pos=new Map(this.ordered().map((c,i)=>[c,i]));
            known.sort((a,b)=>pos.get(a)-pos.get(b));
        }
        this.known.visible=this.divider.visible=known.length>0;
        this.body.visible=s.enabled;
        this.empty.visible=!s.enabled;
        this.empty.get_first_child().text=s.turning?'正在切换蓝牙…':'蓝牙已关闭';
        this.empty.get_last_child().text='打开蓝牙以连接设备';
        this.hint.visible=!newItems.length;
        this.hint.text=this.scanError?'无法搜索，请稍后重试':this.search?'正在搜索设备…':'未找到新设备';
        this.showAll.visible=s.devices.some(n=>!recognized(n))||!!this.all;
        const desired=[this.known,...known.map(c=>c.root),this.divider,this.near,
            ...newItems.map(c=>c.root),this.hint,this.showAll];
        for(const [i,child] of desired.entries()){
            if(this.list.get_child_at_index(i)!==child)this.list.set_child_at_index(child,i);
        }
        for(const c of this.cards.values()){
            const moved=c.saved!==undefined&&c.saved!==paired(c.device);
            c.saved=paired(c.device);
            c.update(this.selected===c,!first);
            if(!first&&(moved||born.has(c))&&duration(1)&&this.root.mapped){
                c.root.translation_y=7*this.f;
                tween(c.root,{translation_y:0},250,enter);
            }
        }
        if(lost)(known[0]?.choose??newItems[0]?.choose??this.toggle).grab_key_focus();
        if(this.selected&&this.selected.root.mapped&&this.selected.root.contains(global.stage.key_focus??this.root))
            this.later(30,()=>{if(this.selected)this.ensure(this.selected);});
    }
    select(c){
        if(this.pending||this.done||!this.sub.isOpen)return;
        if(this.selected&&this.selected!==c)this.selected.update(false,true);
        this.selected=c;
        c.choose.grab_key_focus();
        c.update(true,true);
        const token=this.follow={};
        const adj=this.body.vadjustment;
        let y=0;
        const byRoot=new Map([...this.cards.values()].map(x=>[x.root,x]));
        for(const child of this.list.get_children()){
            if(child===c.root)break;
            if(child.visible)y+=byRoot.get(child)?.base??child.height;
        }
        const target=Math.min(y,Math.max(adj.value,y+c.base+c.extra-this.body.height));
        adj.remove_transition('value');
        if(!duration(1))adj.value=target;
        else if(Math.abs(target-adj.value)>.5)
            adj.ease(target,{duration:250,progress_mode:K.AnimationMode.EASE_OUT_CUBIC});
        adj.get_transition('value')?.set_cubic_bezier_progress(...existing);
        this.later(duration(250)||34,()=>{
            if(this.follow!==token||!c.open||!this.cards.has(c.device))return;
            this.follow=null;
            this.ensure(c);
        });
    }
    async request(c){
        if(this.done||this.pending||this.switching||!this.sub.isOpen||!c.open)return;
        if(c.retryInSettings){this.more();return;}
        const verb=c.verb;
        const keyboard=this.root.has_style_class_name('wr-key');
        c.error=null;
        c.pending=verb;
        this.pending=c;
        if(verb==='配对')this.stopSearch();
        this.sync();
        try{
            await runAction(this.source,c.device,verb);
        }catch{
            if(this.done||!this.cards.has(c.device))return;
            c.error=verb==='配对'?'请在蓝牙设置中完成配对':verb+'失败，请重试';
            c.retryInSettings=verb==='配对'&&!!this.source.settings;
        }finally{
            this.pending=null;
            c.pending=null;
            this.schedule();
            if(!this.done)this.later(64,()=>{
                if(this.cards.get(c.device)!==c||this.selected!==c||!this.sub.isOpen)return;
                if(keyboard&&c.action.can_focus)c.action.grab_key_focus();
                this.ensure(c);
            });
        }
    }
    closing(){
        this.stopSearch();
        super.closing();
    }
    cleanup(){
        this.search=null;
        this.source.destroy();
        super.cleanup();
    }
}
export function bluetoothPage(menu,sub,grid,f){
    const source=radioFor(sub);
    return source?new DevicePage(menu,sub,grid,f,source):null;
}
