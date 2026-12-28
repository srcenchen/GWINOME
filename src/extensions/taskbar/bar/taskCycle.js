import {prefersReducedMotion} from '../ui/accessibility.js';
// Reuse the taskbar's keyboard grab and live thumbnails. The window manager
// keeps the real active window until the user confirms a choice.
import K from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {move,settle} from '../ui/motion.js';

export const quiet=()=>!St.Settings.get().enable_animations||prefersReducedMotion();
// A focus change changes the MRU order in the taskbar model. Keep each
// preview in its original spot across mouse and keyboard invocations.
export const orderOf=node=>[...(node?.windows??[])].sort((a,b)=>a-b);
const mask=K.ModifierType.SUPER_MASK|K.ModifierType.MOD4_MASK;
const held=()=>!!(global.get_pointer()[2]&mask);
const valid=w=>w?.get_compositor_private()?.get_parent()!=null;
const seq=w=>w?.get_stable_sequence();
function cancel(s,id){
    if(s[id])GLib.source_remove(s[id]);
    s[id]=0;
}
function later(s,id,ms,fn){
    cancel(s,id);
    s[id]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        s[id]=0;
        fn();
        return GLib.SOURCE_REMOVE;
    });
}
export class TaskCycle{
    constructor(nav){this.nav=nav;this.b=nav.b;}
    get thumbs(){return this.b.thumbnails;}
    get popup(){
        const p=this.thumbs.popup;
        return p?.host&&p.host===this.nav.session?p:null;
    }
    visible(s){
        return this.nav.session===s&&!this.b.stopped&&!Main.sessionMode.isLocked&&!Main.overview.visible;
    }
    // The Rust response may arrive just after the modifier was lifted. In
    // that case the quick tap needs neither a popup nor a temporary grab.
    number(item,id,target,slot){
        if(Main.sessionMode.isLocked||Main.overview.visible||Main.actionMode!==Shell.ActionMode.NORMAL)return;
        const w=this.b.handles.get(target);
        if(!valid(w))return;
        if(!held()){Main.activateWindow(w);return;}
        this.nav.begin('tasks',1,{item,id,slot,target});
    }
    arm(s){
        if(!s.number)return;
        // Cover a key release in the one frame between receiving the Rust
        // reply and the modal seat acquiring the keyboard.
        s.guard=GLib.timeout_add(GLib.PRIORITY_DEFAULT,64,()=>{
            if(this.visible(s)&&held())return GLib.SOURCE_CONTINUE;
            s.guard=0;
            if(this.visible(s))this.confirm(s);
            else if(this.nav.session===s)this.nav.close();
            return GLib.SOURCE_REMOVE;
        });
    }
    stop(s){
        cancel(s,'wait');cancel(s,'guard');
        if(this.thumbs.popup?.host===s)this.thumbs.hide(true);
        s.inside=false;s.choice=null;s.pick=null;
    }
    task(s){
        const previous=!!this.popup?.panel;
        this.stop(s);
        if(s.group!=='tasks'||s.id==='start')return;
        s.inside=!!s.number;
        if(s.number)s.ring.hide();
        s.pos=0;s.choice=s.target??null;s.target=null;
        if(!s.inside&&!this.b.behavior.get('hover-previews'))return;
        later(s,'wait',s.number?158:previous?95:338,()=>this.open(s));
    }
    open(s){
        if(!this.visible(s)||s.group!=='tasks'||!s.item.nodes.has(s.id))return;
        cancel(s,'wait');
        this.thumbs.open(s.item,s.id,s);
    }
    enter(s){
        const n=s.item.nodes.get(s.id);
        if(!n?.windows?.length)return false;
        s.inside=true;
        s.choice=orderOf(n)[0];
        if(!this.popup)this.open(s);
        this.paint(s);
        return true;
    }
    back(s){
        s.inside=false;s.choice=null;s.pick=null;
        if(this.popup)this.thumbs.hide(true);
        s.root.accessible_name=s.item.nodes.get(s.id)?.actor.accessible_name??'任务栏';
        s.ring.show();
    }
    paint(s){
        const p=this.popup;
        if(!s.inside||!p?.layout||p.host!==s)return;
        let index=s.pick?[...p.snapGroups].find(([_,g])=>g===s.pick)?.[0]:
            p.wins.findIndex(w=>seq(w)===s.choice);
        if(index==null||index<0)index=Math.min(p.wins.length-1,s.pos??0);
        this.choose(s,index);
    }
    choose(s,index){
        const p=this.popup;
        if(!p?.layout||!p.wins.length)return;
        const n=p.wins.length;
        index=(index%n+n)%n;
        const win=p.wins[index];
        if(!valid(win))return;
        s.inside=true;
        s.pos=index;s.choice=seq(win);s.pick=p.snapGroups.get(index)??null;
        const page=p.layout.cards[index][4];
        if(p.page!==page)this.thumbs.page(p,page);
        const tile=p.tiles.find(t=>t.box[5]===index);
        if(!tile)return;
        p.selected=index;
        for(const t of p.tiles){
            if(t===tile)t.surface.add_style_pseudo_class('selected');
            else t.surface.remove_style_pseudo_class('selected');
        }
        s.root.accessible_name=tile.surface.accessible_name+'，第 '+(index+1)+' 项，共 '+n+' 项';
        s.ring.hide();
        const [x,y,width,height]=tile.box.map(v=>v*p.f);
        const inset=p.layout.scaled?p.f:0;
        const dest={x:x-inset,y:y-inset,width:width+2*inset,height:height+2*inset};
        if(!p.cursor){
            p.cursor=this.nav.outline('win-preview-cursor');
            p.panel.add_child(p.cursor);
            p.cursor.set(dest);
            p.cursor.opacity=0;
        }
        if(quiet())p.cursor.set({...dest,opacity:255});
        else move(p.cursor,{...dest,opacity:255,duration:83},settle);
        if(p.hovered>=0)this.thumbs.hover(p,-1);
        this.thumbs.schedulePeek(p,tile);
    }
    step(s,delta){
        const p=this.popup;
        if(p?.layout){this.choose(s,(p.selected??0)+delta);return;}
        // A fast second tap can precede layout, even on an idle system.
        const ids=orderOf(s.item.nodes.get(s.id));
        if(!ids.length){this.nav.close();return;}
        s.choice=ids[(Math.max(0,ids.indexOf(s.choice))+delta+ids.length)%ids.length];
        this.open(s);
    }
    page(s,to){
        const p=this.popup;
        if(!p?.layout)return;
        const page=Math.min(p.layout.pages-1,Math.max(0,to));
        const first=p.layout.cards.findIndex(c=>c[4]===p.page);
        const next=p.layout.cards.filter(c=>c[4]===page);
        const offset=Math.max(0,(p.selected??first)-first);
        this.choose(s,next[Math.min(next.length-1,offset)][5]);
    }
    confirm(s){
        if(!this.visible(s)){this.nav.close();return;}
        const w=this.b.handles.get(s.choice),group=s.pick;
        this.nav.close();
        if(!valid(w))return;
        if(group)this.b.snapping.restoreGroup(group,w);
        else Main.activateWindow(w);
    }
    key(s,e){
        const k=e.get_key_symbol();
        if(e.type()===K.EventType.KEY_RELEASE){
            if(s.number&&(k===K.KEY_Super_L||k===K.KEY_Super_R))this.confirm(s);
            return true;
        }
        if(!s.inside)return false;
        if(!s.number&&(e.get_state()&mask)&&(e.get_state()&K.ModifierType.MOD1_MASK)&&
           (k===K.KEY_Return||k===K.KEY_KP_Enter))return false;
        const p=this.popup;
        if(k===K.KEY_Escape){
            if(s.number)this.nav.close();
            else this.back(s);
        }else if(s.number&&k>=K.KEY_0&&k<=K.KEY_9){
            const slot=(k-K.KEY_0+9)%10;
            if(e.get_flags()&K.EventFlags.FLAG_REPEATED)return true;
            if(slot===s.slot)this.step(s,1);
            else{
                this.nav.close();
                this.b.slots.fire(slot,'switch');
            }
        }else if(k===K.KEY_Return||k===K.KEY_KP_Enter||k===K.KEY_space){
            this.confirm(s);
        }else if(k===K.KEY_Right||k===K.KEY_Left){
            this.step(s,k===K.KEY_Left?-1:1);
        }else if(k===K.KEY_Up||k===K.KEY_Down){
            if(k===K.KEY_Down&&!p?.layout?.list&&!s.number)this.back(s);
            else this.step(s,k===K.KEY_Down?1:-1);
        }else if(k===K.KEY_Home||k===K.KEY_End){
            if(p?.layout)this.choose(s,k===K.KEY_Home?0:p.wins.length-1);
        }else if(k===K.KEY_Page_Up||k===K.KEY_Page_Down){
            if(p?.layout)this.page(s,p.page+(k===K.KEY_Page_Up?-1:1));
        }else if(!s.number&&(k===K.KEY_Tab||k===K.KEY_ISO_Left_Tab))return false;
        else if(!s.number&&(k===K.KEY_Menu||k===K.KEY_F10&&e.get_state()&K.ModifierType.SHIFT_MASK))
            this.nav.activate(true,false,e);
        else if((e.get_state()&mask)&&[K.KEY_t,K.KEY_T,K.KEY_b,K.KEY_B].includes(k)){
            s.number=false;
            this.back(s);
            return false;
        }
        return true;
    }
}
