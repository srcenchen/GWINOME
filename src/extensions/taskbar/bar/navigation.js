// Keyboard focus lives on a temporary Shell grab, separate from pointer
// hover, so moving between tasks never activates a window by itself.
import {TaskCycle,quiet} from './taskCycle.js';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,settle} from '../ui/motion.js';

const C=Clutter,E=C.EventType,stop=C.EVENT_STOP,pass=C.EVENT_PROPAGATE;
const scale=()=>St.ThemeContext.get_for_stage(global.stage).scale_factor;
export class Navigation {
    constructor(bridge){
        this.b=bridge;
        this.cycle=new TaskCycle(this);
        this.bindings={
            'winbar-focus':()=>this.begin('tasks',1),
            'winbar-backward':()=>this.begin('tasks',-1),
            'winbar-status':()=>this.begin('status',1),
        };
        for(const [name,fn] of Object.entries(this.bindings))
            Main.wm.addKeybinding(name,bridge.owner.shortcuts,Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,Shell.ActionMode.NORMAL,fn);
    }
    get active(){return !!this.session;}
    outline(style_class){return new St.Widget({style_class,reactive:false});}
    begin(group,step,number=null){
        if(this.active){this.select(group,step);return;}
        const b=this.b;
        const primary=Main.layoutManager.primaryIndex;
        const item=number?.item??b.monitors.get(group==='status'?primary:Main.layoutManager.currentMonitor?.index)??b.monitors.get(primary);
        if(!item||!item.bar.mapped||b.stopped||Main.overview.visible)return;
        b.thumbnails.reset();
        b.overflow?.close();
        b.context?.close();
        b.behavior.reveal(item);
        const root=new St.Widget({width:global.stage.width,height:global.stage.height,reactive:true,can_focus:true});
        const ring=this.outline('win-focus-ring');
        root.add_child(ring);
        Main.uiGroup.add_child(root);
        const grab=Main.pushModal(root,{actionMode:Shell.ActionMode.POPUP});
        if(!grab){root.destroy();return;}
        const s={root,grab,ring,item,number:!!number,slot:number?.slot,target:number?.target};
        this.session=s;
        root.connect('captured-event',(_a,e)=>{
            if(this.session!==s)return pass;
            if(e.type()===E.BUTTON_PRESS||e.type()===E.TOUCH_BEGIN){
                const p=this.cycle.popup;
                if(p?.panel?.contains(global.stage.get_event_actor(e)))return pass;
                this.close();
                return stop;
            }
            if(e.type()!==E.KEY_PRESS&&e.type()!==E.KEY_RELEASE)return pass;
            try{if(!this.cycle.key(s,e))this.input(e);}catch(err){this.close();console.error('Winbar keyboard',err);}
            return stop;
        });
        root.grab_key_focus();
        this.select(group,step,null,number?.id);
        if(this.session===s)this.cycle.arm(s);
    }
    members(group){
        const {item}=this.session;
        if(group==='tasks')return item.order.length?item.order:['start'];
        const tray=this.b.overflow;
        if(group==='hidden')return tray?.rows.flatMap(r=>r.get_children()).filter(a=>a.visible)??[];
        const icons=[...(this.b.glyphs?.keys.keys()??[])].filter(a=>a.mapped);
        const entries=group==='status'?['tray',...(tray?.pinned.get_children()??[]),'language',
            ...(icons.length?icons:['system']),'clock','desktop']:['start','view'];
        return entries.filter(id=>typeof id==='string'?item.nodes.has(id):id.visible);
    }
    select(group,delta=0,edge=null,target=null){
        const s=this.session;
        if(!s)return;
        const changed=s.group!==group;
        if(changed&&s.group==='hidden')this.b.overflow?.close();
        const list=this.members(group);
        if(!list.length){this.close();return;}
        const prev=list.indexOf(s.id);
        let n=prev<0||changed?(delta<0?list.length-1:0):(prev+delta+list.length)%list.length;
        if(edge)n=edge==='first'?0:list.length-1;
        s.group=group;
        s.id=target??list[n];
        s.ring.show();
        this.cycle.task(s);
        if(group==='tasks'&&!s.item.nodes.has(s.id)){
            this.b.reveal=s.id;
            this.b.queue();
        }else this.refresh();
    }
    refresh(){
        const s=this.session;
        if(!s)return;
        if(!this.members(s.group).includes(s.id)){
            if(s.number)this.close();
            else this.select(s.group,0);
            return;
        }
        if(s.inside&&!s.item.nodes.get(s.id)?.windows?.length){
            if(s.number){this.close();return;}
            this.cycle.back(s);
        }
        const a=typeof s.id==='string'?s.item.nodes.get(s.id)?.actor:s.id;
        if(!a)return;
        const f=scale(),ring=s.ring;
        let x,y;
        if(typeof s.id==='string'){
            x=s.item.bar.x+a.x;
            y=s.item.bar.y+a.y;
        }else{
            if(!a.has_allocation()){
                if(s.group==='hidden')s.ring.opacity=0;
                return;
            }
            [x,y]=a.get_transformed_position();
            if(s.group==='hidden')y-=this.b.overflow.box.translation_y;
        }
        this.b.tips.focus(s,a);
        const height=a.has_style_class_name?.('win-task-target')?a.get_child().height:a.height;
        const next={x:Math.round(x),y:Math.round(y),width:a.width,height};
        if(s.last&&Object.keys(next).every(k=>next[k]===s.last[k])&&ring.opacity>0)return;
        s.root.accessible_name=a.accessible_name??(typeof s.id==='string'?s.id:'通知区域');
        if(quiet())ring.set({...next,opacity:255});
        else if(!s.last||Math.abs(s.last.x-x)>140*f||Math.abs(s.last.y-y)>48*f){
            ring.set(next);
            ring.opacity=45;
            move(ring,{opacity:255,duration:83},settle);
        }else move(ring,{...next,opacity:255,duration:83},settle);
        s.last=next;
    }
    input(e){
        const s=this.session,k=e.get_key_symbol(),mods=e.get_state();
        const shift=!!(mods&C.ModifierType.SHIFT_MASK);
        const meta=!!(mods&(C.ModifierType.SUPER_MASK|C.ModifierType.MOD4_MASK));
        const alt=!!(mods&C.ModifierType.MOD1_MASK);
        if(k===C.KEY_Escape){
            if(s.group==='hidden')this.select('status',0,'first');
            else this.close();
        }else if(meta&&(k===C.KEY_t||k===C.KEY_T))this.select('tasks',shift?-1:1);
        else if(meta&&(k===C.KEY_b||k===C.KEY_B))this.select('status',0,'first');
        else if(k===C.KEY_Tab||k===C.KEY_ISO_Left_Tab){
            const groups=['main','tasks','status'];
            this.select(groups[(groups.indexOf(s.group)+(shift?2:1))%3],0,'first');
        }else if(k===C.KEY_Home||k===C.KEY_End)this.select(s.group,0,k===C.KEY_Home?'first':'last');
        else if(k===C.KEY_Left||k===C.KEY_Right)this.select(s.group,k===C.KEY_Left?-1:1);
        else if(k===C.KEY_Up||k===C.KEY_Down){
            if(s.group==='hidden'){
                const n=this.members('hidden').length;
                if(n)this.select('hidden',n>5?(k===C.KEY_Up?-5:5):(k===C.KEY_Up?-1:1));
                else this.close();
            }
            else if(s.id==='tray')this.activate(false,false,e);
            else if(s.group==='tasks'&&s.item.nodes.get(s.id)?.windows?.length)this.cycle.enter(s);
            else this.select(s.group,k===C.KEY_Up?-1:1);
        }else if(k===C.KEY_Menu||(shift&&k===C.KEY_F10))this.activate(true,false,e);
        else if(k===C.KEY_Return||k===C.KEY_KP_Enter||k===C.KEY_space){
            if(meta&&alt){this.close();this.b.openSettings();}
            else this.activate(false,shift,e);
        }else if(s.group==='tasks'&&!meta){
            const char=String.fromCodePoint(C.keysym_to_unicode(k)).toLowerCase();
            if(!/^[a-z0-9]$/.test(char))return;
            const list=this.members('tasks'),pos=list.indexOf(s.id);
            for(let j=1;j<=list.length;j++){
                const id=list[(pos+j)%list.length];
                if(this.b.getApp(id)?.get_name().toLowerCase().startsWith(char)){
                    this.select('tasks',j);
                    break;
                }
            }
        }
    }
    activate(context,shift,e){
        const s=this.session,b=this.b,{id,item}=s;
        if(id==='tray'&&b.overflow&&!context){
            const o=b.overflow;
            if(!o.open)o.toggle(false);
            this.select('hidden',0,'first');
            if(this.session===s){
                // St allocates tray children during this frame. Read their real
                // centers once layout has finished, including fractional scale.
                s.draw=global.stage.connect('after-paint',()=>{
                    global.stage.disconnect(s.draw);
                    s.draw=0;
                    if(this.session===s)this.refresh();
                    return false;
                });
            }
            return;
        }
        const node=item.nodes.get(id);
        if(!context&&!shift&&s.group==='tasks'&&node?.windows?.length>1&&this.cycle.enter(s))return;
        const indicator=typeof id==='string'?null:b.overflow?.entries.get(id);
        const index=item.monitor.index;
        this.close();
        const kind=b.glyphs?.keys.get(id);
        if(kind){
            if(context)b.mixer.statusMenu(kind,id);
            else b.dispatch(index,['system']);
            return;
        }
        if(indicator){
            if(indicator.launch)indicator.launch();
            else if(indicator.i?._indicator){
                const {i}=indicator;
                if(context||i._indicator.supportsActivation===false||i._indicator._proxy?.ItemIsMenu)i.menu?.toggle();
                else {
                    const [x,y]=id.get_transformed_position();
                    i._indicator.open(Math.round(x),Math.round(y),e.get_time());
                }
            }
        }else if(node?.windows){
            if(context)b.showMenu(item,id,node.windows,node.pinned);
            else b.dispatch(index,shift||!node.windows.length?['launch',id]:['activate',node.windows[0]]);
        }else if(id==='start'&&context)b.showTools(index);
        else if(id==='language'&&context)b.layouts.settings();
        else if(id==='clock'&&context)b.clockMenu(item);
        else if(context)b.barMenu(item,item.bar.x+(node?.actor.x??0));
        else if(node)b.dispatch(index,[id]);
    }
    close(){
        const s=this.session;
        if(!s)return;
        this.cycle.stop(s);
        this.b.tips.focus(null);
        this.session=null;
        if(s.draw)global.stage.disconnect(s.draw);
        if(s.group==='hidden')this.b.overflow?.close();
        Main.popModal(s.grab);
        s.root.destroy();
    }
    destroy(){
        this.close();
        for(const name of Object.keys(this.bindings))Main.wm.removeKeybinding(name);
    }
}
