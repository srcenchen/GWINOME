import Clutter from 'gi://Clutter';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Atk from 'gi://Atk';
import Pango from 'gi://Pango';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {move,existing,press} from '../ui/motion.js';
import {quiet} from '../bar/taskCycle.js';
import {isNight} from '../look/palette.js';
import {dims as d,icons} from '../radio/shapes.js';

const K=Clutter,C=K.ActorAlign.CENTER,E=K.ActorAlign.END,S=K.ActorAlign.START;
const high=()=>St.Settings.get().high_contrast;
const duration=ms=>quiet()||high()?0:ms;
const cache=new Map();
const column=(style_class,props={})=>new St.BoxLayout({style_class,orientation:K.Orientation.VERTICAL,...props});
const line=(style_class,props={})=>new St.BoxLayout({style_class,...props});
function label(text,style_class='',props={}) {
    const a=new St.Label({text,style_class,y_align:C,...props});
    a.clutter_text.ellipsize=Pango.EllipsizeMode.END;
    return a;
}
function image(key,color='#181818') {
    const id=key+color;
    if (!cache.has(id)) {
        const data=new TextEncoder().encode(icons[key].replaceAll('currentColor',color));
        cache.set(id,Gio.BytesIcon.new(new GLib.Bytes(data)));
    }
    return cache.get(id);
}
// These are SVG byte icons, not symbolic theme assets. Keep the active
// glyph (including live battery and radio levels) on a palette change.
function paletteIcon(key,icon_size,render){
    const icon=new St.Icon({icon_size,style:'-st-icon-style:regular;',x_align:C,y_align:C});
    const sync=()=>{icon.gicon=render(key,isNight());};
    icon.setSymbol=next=>{if(key!==next){key=next;sync();}};
    St.Settings.get().connectObject('notify::color-scheme',sync,icon);
    sync();
    return icon;
}
const graphic=(name,size,color)=>paletteIcon(name,size,
    (key,dark)=>image(key,color??(dark?'#fafafa':'#181818')));
function button(cls,title,child,action,props={}) {
    const a=new St.Button({style_class:cls,accessible_name:title,can_focus:true,track_hover:true,child,...props});
    a.connect('clicked',action);
    return a;
}
function tool(key,title,click,f,size=16) {
    const icon=graphic(key,size*f);
    const a=button('wr-control',title,icon,click,{width:32*f,height:32*f,y_align:C});
    press(a,icon,a);
    return a;
}
function tween(a,opts,ms,curve=existing) {
    move(a,{...opts,duration:duration(ms)},curve);
}
function enabled(a,on) {
    a.reactive=!!on;
    a.can_focus=!!on;
    if(on)a.remove_style_pseudo_class('disabled');
    else a.add_style_pseudo_class('disabled');
}

export {K,C,E,S,high,duration,column,line,label,paletteIcon,graphic,button,tool,tween,enabled};

// Shared radio chrome, key routing, clipping, and motion. Each native service
// owns its list, timing and actions. Shell retains the original focus grab.
export class RadioFrame {
    constructor(menu,sub,grid,f,source) {
        Object.assign(this,{menu,sub,grid,source,f});
        this.cards=new Map();
        this.ids=new Set();
        const settings=new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
        const scale=Math.min(1.8,Math.max(1,settings.get_double('text-scaling-factor')));
        const size=px=>'font-size:'+Math.round(px*scale)+'px;';
        this.button=Math.max(d.button,Math.ceil(scale*20+8))*f;
        this.row=Math.max(d.row,Math.ceil(scale*40+8))*f;
        this.surface=new St.Widget({style_class:'wm-detail-surface',x_expand:true,y_expand:true});
        const root=this.root=column('wr-surface',{reactive:true,clip_to_allocation:true,style:size(14)});
        this.surface.add_child(root);
        if (high()) root.add_style_class_name('wr-contrast');
        this.textScale=scale;
        const title=source.title??'Wi-Fi';
        const head=line('wr-heading',{height:d.header*f});
        this.back=tool('back','返回快捷设置',()=>sub.close(),f,16);
        head.add_child(this.back);
        head.add_child(label(title,'wr-title',{x_expand:true}));
        const track=new St.Widget({style_class:'wr-track',width:d.toggle*f,height:d.track*f,x_align:C,y_align:C});
        this.thumb=new St.Widget({style_class:'wr-handle',width:12*f,height:12*f,x:4*f,y:4*f});
        track.add_child(this.thumb);
        this.thumb.set_pivot_point(.5,.5);
        const toggle=this.toggle=button('wr-toggle',title,track,()=>this.togglePower(),
            {accessible_role:Atk.Role.TOGGLE_BUTTON,width:46*f,height:34*f,y_align:C});
        const hover=()=>{
            const s=toggle.pressed?1.24:toggle.hover?1.14:1;
            tween(this.thumb,{scale_x:s,scale_y:s},167);
        };
        toggle.connect('notify::hover',hover);
        toggle.connect('notify::pressed',hover);
        head.add_child(toggle);
        root.add_child(head);
        this.body=new St.ScrollView({style_class:'wm-scroller wr-scroll',overlay_scrollbars:true,x_expand:true,y_expand:true});
        this.body.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        this.list=column('wr-networks',{x_expand:true});
        this.body.set_child(this.list);
        root.add_child(this.body);
        this.empty=column('wr-empty',{y_expand:true,style:'padding:12px;spacing:5px;'});
        this.empty.add_child(label('','wr-title'));
        this.empty.add_child(label('','wr-subtle'));
        root.add_child(this.empty);
        const foot=line('wr-footer',{height:d.footer*f});
        const more=source.moreLabel??'更多 Wi-Fi 设置';
        this.moreButton=button('wr-more',more,label(more),()=>this.more(),
            {y_align:C,height:34*f,style:size(12)});
        enabled(this.moreButton,source.settings);
        foot.add_child(this.moreButton);
        this.note=label('','wr-subtle',{style:size(12),x_expand:true,x_align:E});
        foot.add_child(this.note);
        this.refresh=tool('refresh',source.refreshLabel??'刷新网络列表',()=>this.scan(),f,19);
        foot.add_child(this.refresh);
        root.add_child(foot);
        this.size=()=>root.set_size((d.width-2)*f,grid.height);
        this.size();
        source.watch(()=>this.schedule(),()=>sub.close({animate:false}),root);
        sub.actor.connectObject('captured-event',(_a,e)=>this.key(e),root);
        global.stage.connectObject('notify::key-focus',()=>{
            const t=global.stage.get_key_focus();
            if(!this.follow&&t&&t.mapped&&this.list.contains(t)) this.ensure({root:t});
        },root);
    }
    later(delay,fn) {
        const id=GLib.timeout_add(GLib.PRIORITY_DEFAULT,delay,()=>{
            this.ids.delete(id);
            if (!this.done) fn();
            return GLib.SOURCE_REMOVE;
        });
        this.ids.add(id);
        return id;
    }
    schedule() {
        if (this.queued||this.done) return;
        this.queued=this.later(24,()=>{this.queued=0;this.sync();});
    }
    ensure(card) {
        if (!this.done&&card.root.mapped&&card.root.has_allocation()&&this.body.has_allocation()) {
            if (quiet()||high()) {
                const adj=this.body.vadjustment;
                const [,top]=card.root.get_transformed_position();
                const [,view]=this.body.get_transformed_position();
                adj.value+=Math.min(0,top-view)+Math.max(0,top+card.root.height-view-this.body.height);
            } else ensureActorVisibleInScrollView(this.body,card.root);
        }
    }
    async togglePower() {
        if (this.switching||this.pending||this.done||!this.sub.isOpen) return;
        this.switching=true;
        enabled(this.toggle,false);
        try {await this.source.toggle();}
        catch {this.message('无法切换开关');}
        finally {this.switching=false;this.schedule();}
    }
    message(text) {
        if (this.done) return;
        this.note.text=text;
        const token=this.messageToken={};
        this.later(2800,()=>{if (token===this.messageToken) this.note.text='';});
    }
    more() {if(this.sub.isOpen){this.menu.close();this.source.more();}}
    ordered() {
        const lookup=new Map([...this.cards.values()].map(c=>[c.root,c]));
        return this.list.get_children().map(r=>lookup.get(r)).filter(Boolean);
    }
    key(e) {
        if(e.type()===K.EventType.SCROLL) this.follow=null;
        if(e.type()===K.EventType.BUTTON_PRESS) this.root.remove_style_class_name('wr-key');
        if(e.type()!==K.EventType.KEY_PRESS) return K.EVENT_PROPAGATE;
        this.root.add_style_class_name('wr-key');
        const k=e.get_key_symbol();
        if ([K.KEY_Escape,K.KEY_BackSpace,K.KEY_Left].includes(k)) {
            this.sub.close();
            (this.source.origin??this.source.wifi)._menuButton?.grab_key_focus();
            return K.EVENT_STOP;
        }
        const ordered=this.ordered();
        const choices=[this.back,this.toggle,...ordered.flatMap(c=>[c.choose,c.info,c.auto,c.action]),this.showAll,this.moreButton,this.refresh]
            .filter(a=>a?.can_focus&&a.mapped);
        this.follow=null;
        const current=global.stage.get_key_focus();
        const hit=ordered.find(c=>current&&c.root.contains(current));
        if(k===K.KEY_Tab||k===K.KEY_ISO_Left_Tab) {
            const delta=(e.get_state()&K.ModifierType.SHIFT_MASK)||k===K.KEY_ISO_Left_Tab?-1:1;
            choices[(choices.indexOf(current)+delta+choices.length)%choices.length]?.grab_key_focus();
        } else if(k===K.KEY_Down||k===K.KEY_Up||k===K.KEY_Home||k===K.KEY_End) {
            const i=ordered.indexOf(hit);
            const idx=k===K.KEY_Home?0:k===K.KEY_End?ordered.length-1:k===K.KEY_Down?i+1:(i<0?ordered.length-1:i-1);
            (ordered[idx]?.choose??(idx<0?this.back:this.moreButton)).grab_key_focus();
        } else if(k===K.KEY_Right&&hit) {
            this.select(hit);
            if(hit.action.can_focus) hit.action.grab_key_focus();
        } else return K.EVENT_PROPAGATE;
        return K.EVENT_STOP;
    }
    mount(){this.size();}
    closing(){}
    cleanup() {
        this.done=true;
        for (const id of this.ids) GLib.source_remove(id);
        this.ids.clear();
        this.cards.clear();
    }
}
