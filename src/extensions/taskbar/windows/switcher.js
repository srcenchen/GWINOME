import {AltSwitch} from './altSwitch.js';
import {ViewActions} from './viewActions.js';
import {quiet} from '../bar/taskCycle.js';
import {DesktopStrip} from './desktops.js';
import {pageStep} from '../ui/wheel.js';
// Window handles and clones never leave the compositor. The Rust worker only
// sees integers describing the available space and the sizes of the windows.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {enter,leave,move,standard,settle,slide} from '../ui/motion.js';

const keys=['switch-windows','switch-windows-backward'];
const center=Clutter.ActorAlign.CENTER;
const workspace=()=>global.workspace_manager.get_active_workspace();
const mod=(x,n)=>((x%n)+n)%n;
const valid=w=>w?.get_compositor_private()?.get_parent()!=null;
function windows(ws=workspace()){
    const list=global.display.get_tab_list(Meta.TabList.NORMAL_ALL,ws)
        .map(w=>w.is_attached_dialog()?w.get_transient_for():w);
    return list.filter((w,i)=>w&&!w.skip_taskbar&&valid(w)&&list.indexOf(w)===i);
}
function removeTimer(s,name){
    if(s[name])GLib.source_remove(s[name]);
    s[name]=0;
}
function after(s,name,ms,fn){
    removeTimer(s,name);
    s[name]=GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
        s[name]=0;fn();return GLib.SOURCE_REMOVE;
    });
}
function button(label,cls,props={}){
    return new St.Button({accessible_name:label,style_class:cls,reactive:true,
        track_hover:true,can_focus:true,...props});
}
// A live Wayland clone has a rectangular clip. Keep the two lower arcs
// continuous without a full-size shader or any per-frame repaint.
function previewEdges(tile,f){
    const edges=[];
    let selected=false;
    for(const right of [false,true]){
        const r=12*f;
        const corner=new St.DrawingArea({x:right?tile.width-r:0,y:tile.height-r,width:r,height:r});
        corner.connect('repaint',a=>{
            const c=a.get_context();
            try{
                if(right){c.translate(r,0);c.scale(-1,1);}
                c.scale(f,f);
                c.moveTo(0,0);c.lineTo(0,12);c.lineTo(12,12);
                c.arc(12,0,11,Math.PI/2,Math.PI);
                c.closePath();c.setSourceRGBA(.962,.963,.967,1);c.fill();
                c.arc(12,0,11,Math.PI/2,Math.PI);
                c.setLineWidth(2);
                if(selected)c.setSourceRGBA(0,103/255,192/255,1);
                else c.setSourceRGBA(1,1,1,1);
                c.stroke();
            }finally{c.$dispose();}
        });
        tile.add_child(corner);edges.push(corner);
    }
    return active=>{
        if(selected===active)return;
        selected=active;
        for(const a of edges)a.queue_repaint();
    };
}
export class Switcher {
    constructor(owner) {
        this.owner=owner;
        this.serial=0;
        this.retiring=new Set();
        this.kept=new Map();
        this.strip=new DesktopStrip(this);
        this.commands=new ViewActions(this);
        this.alt=new AltSwitch(this);
        this.defaultHandler=Main.wm._startSwitcher.bind(Main.wm);
        for(const name of keys) {
            Main.wm.setCustomKeybindingHandler(name,Shell.ActionMode.NORMAL,(...args)=>{
                try {
                    if(!this.open(false,name.endsWith('backward')||args[3].is_reversed()))
                        this.defaultHandler(...args);
                } catch(e){this.close(null,true);console.error('Winbar switcher',e,e.stack);this.defaultHandler(...args);}
            });
        }
        this.bindings={
            'winbar-desktop-next':()=>this.go(1),
            'winbar-desktop-prev':()=>this.go(-1),
            'winbar-desktop-new':()=>this.createDesktop(),
            'winbar-desktop-close':()=>this.closeDesktop(),
        };
        for(const [name,fn] of Object.entries(this.bindings))
            Main.wm.addKeybinding(name,owner.shortcuts,Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,Shell.ActionMode.NORMAL,fn);
        this.hooks=[];
        for (const [obj,sig] of [[Main.layoutManager,'monitors-changed'],[Main.layoutManager,'system-modal-opened'],
            [Main.overview,'showing'],[global.workspace_manager,'active-workspace-changed']]){
            const id=obj.connect(sig,()=>{if(!this.strip.sorting)this.close(null,true);});
            this.hooks.push(()=>obj.disconnect(id));
        }
    }
    // Mutter normally deletes an empty workspace when the user leaves it.
    // Explicitly created desks must remain selectable until the user closes them.
    keep(ws){
        if(!Meta.prefs_get_dynamic_workspaces()||!ws)return;
        if(this.kept.get(ws)===ws._keepAliveId&&ws._keepAliveId)return;
        Main.wm.keepWorkspaceAlive(ws,2_000_000_000);
        this.kept.set(ws,ws._keepAliveId);
    }
    release(ws){
        if(this.kept.has(ws)&&ws._keepAliveId&&ws._keepAliveId===this.kept.get(ws))
            Main.wm.keepWorkspaceAlive(ws,1);
        this.kept.delete(ws);
    }
    desks(){
        const wm=global.workspace_manager;
        const list=Array.from({length:wm.n_workspaces},(_,i)=>wm.get_workspace_by_index(i));
        for(const ws of this.kept.keys())if(!list.includes(ws))this.release(ws);
        if(!Meta.prefs_get_dynamic_workspaces())return list;
        return list.filter(ws=>ws===workspace()||this.kept.has(ws)||
            ws.list_windows().some(w=>!w.skip_taskbar&&!w.is_on_all_workspaces()));
    }
    go(delta){
        const list=this.desks();
        const dest=list[list.indexOf(workspace())+delta];
        if(!dest)return;
        this.close(null,true);
        dest.activate(global.get_current_time());
    }
    createDesktop(win=null){
        this.close(null,true);
        const wm=global.workspace_manager;
        const existing=this.desks();
        const last=wm.get_workspace_by_index(wm.n_workspaces-1);
        const dest=existing.includes(last)?wm.append_new_workspace(false,global.get_current_time()):last;
        if(!dest)return;
        for(const ws of existing)this.keep(ws);
        this.keep(dest);
        if(valid(win))win.change_workspace(dest);
        dest.activate(global.get_current_time());
    }
    closeDesktop(current=workspace()){
        const list=this.desks(),n=list.indexOf(current);
        if(n<0)return;
        const wasActive=current===workspace();
        const oldIndex=current.index();
        const dest=list[n-1]??list[n+1];
        if(!dest)return;
        this.close(null,true);
        this.keep(dest);
        this.release(current);
        // Mutter transfers the workspace's windows, including their dialogs.
        // No delete request is ever sent to a client when closing a desktop.
        global.workspace_manager.remove_workspace(current,global.get_current_time());
        // A removed workspace no longer has a valid index in Mutter.
        if(oldIndex>=global.workspace_manager.n_workspaces||
            global.workspace_manager.get_workspace_by_index(oldIndex)!==current)this.strip.removeName(oldIndex);
        if(wasActive&&dest.index()>=0&&dest!==workspace())dest.activate(global.get_current_time());
    }
    toggle(m){
        if(this.session){this.close();return;}
        if(Main.overview.visible){Main.overview.hide();return;}
        try {this.open(true,false,true,m);}
        catch(e){this.close(null,true);console.error('Winbar task view',e,e.stack);Main.overview.show();}
    }
    open(overview,backward=false,hold=false,monitor=null){
        if(this.session){this.select(this.session.index+(backward?-1:1));return true;}
        this.strip.dismiss(true);this.strip.hideLabel();
        const wins=windows();
        if(!overview&&!wins.length)return false;
        const m=monitor??Main.layoutManager.currentMonitor??Main.layoutManager.primaryMonitor;
        if(!m)return false;
        this.owner.bridge.thumbnails.hide(true);
        this.owner.bridge.overflow?.close();
        this.owner.bridge.context?.close();
        const f=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const root=new St.Widget({reactive:true,x:0,y:0,width:global.stage.width,height:global.stage.height,opacity:0});
        const area=this.owner.bridge.behavior.area(m.index);
        const s={root,wins:[...wins],m,f,area,overview,alt:!overview,hold,index:overview||wins.length<2?0:backward?wins.length-1:1,
            page:-1,drawn:false,tiles:[],ready:overview||hold,pointer:[...global.get_pointer()].slice(0,2)};
        this.owner.bridge.snapping.appendGroups(s,true);
        if(!overview&&backward&&s.wins.length>1)s.index=s.wins.length-1;
        this.session=s;
        Main.uiGroup.add_child(root);
        const backdrop=s.backdrop=new St.Widget({width:root.width,height:root.height,reactive:true});
        root.add_child(backdrop);
        if(overview){
            // The same backing surface stays behind the clones from the
            // first frame to the last. No opaque white page or late cover.
            const base=s.base=new St.Widget({width:root.width,height:root.height});
            root.insert_child_below(base,backdrop);
            for(const mon of Main.layoutManager.monitors){
                const a=this.owner.bridge.behavior.area(mon.index);
                const bounds={x:a.x,y:a.y,width:a.width,height:a.height};
                const clip=new St.Widget({...bounds,style_class:'win-view-base',clip_to_allocation:true});
                base.add_child(clip);
                const content=Main.layoutManager._bgManagers[mon.index]?.backgroundActor?.content;
                if(content?.background){
                    const bg=new Meta.BackgroundActor({meta_display:global.display,monitor:mon.index,
                        x:mon.x-a.x,y:mon.y-a.y,width:mon.width,height:mon.height});
                    bg.content.set({background:content.background,brightness:content.brightness,vignette:false});
                    clip.add_child(bg);
                }
                backdrop.add_child(new St.Widget({...bounds,style_class:'win-view-veil'}));
            }
            s.desks=this.desks();s.preview=workspace();
            this.owner.bridge.behavior.reveal(this.owner.bridge.monitors.get(m.index)??this.owner.bridge.monitors.get(Main.layoutManager.primaryIndex));
        }
        backdrop.connect('button-press-event',()=>{this.close();return Clutter.EVENT_STOP;});
        s.grab=Main.pushModal(root);
        root.connect('captured-event',(_a,event)=>this.handle(s,event));
        const ctrl=new Clutter.KeyController();
        ctrl.connect('modifier-change',c=>{
            if(s!==this.session||s.hold)return Clutter.EVENT_PROPAGATE;
            const [,pressed,latched,locked]=c.get_state();
            if(!((pressed|latched|locked)&Clutter.ModifierType.MOD1_MASK))this.finish();
            return Clutter.EVENT_PROPAGATE;
        });
        root.add_action(ctrl);
        if(!hold&&!(global.get_pointer()[2]&Clutter.ModifierType.MOD1_MASK)){this.finish();return true;}
        if(!s.ready)after(s,'timer',85,()=>{
            s.ready=true;
            try {this.paint(s);}catch(e){this.close(null,true);console.error('Winbar preview',e,e.stack);}
        });
        s.seen=new Set();
        // A pinned picker can stay open while a previous application
        // finishes starting. Keep the selected MRU entry in place.
        if(s.alt)global.window_manager.connectObject('map',(_manager,a)=>{
            if(s!==this.session||!s.hold)return;
            const w=a.meta_window;
            if(w.get_window_type()===Meta.WindowType.MODAL_DIALOG&&s.wins.includes(w.get_transient_for())){
                this.close(null,true);
                return;
            }
            if(w.skip_taskbar||s.wins.includes(w))return;
            after(s,'newWindow',76,()=>{
                if(s!==this.session||s.press)return;
                this.refreshView(s);
            });
        },root);
        this.observe(s,wins);
        this.layout(s);
        return true;
    }
    observe(s,wins){
        for(const win of wins){
            if(s.seen.has(win))continue;
            s.seen.add(win);
            win.connectObject('unmanaged',()=>{
                if(s!==this.session||!s.wins.includes(win))return;
                const cur=s.wins[s.index];
                s.wins=s.wins.filter((w,i)=>w!==win&&!s.snapGroups.has(i));
                this.owner.bridge.snapping.forget(win);
                this.owner.bridge.snapping.appendGroups(s,true);
                if(!s.wins.length&&!s.overview){this.close();return;}
                s.index=cur===win?Math.max(0,Math.min(s.index,s.wins.length-1)):Math.max(0,s.wins.indexOf(cur));
                this.layout(s);
            },s.root);
        }
    }
    previewWorkspace(s,ws){
        if(s!==this.session||!s.overview||s.preview===ws||s.press)return;
        s.direction=ws.index()>s.preview.index()?1:-1;
        s.preview=ws;
        s.wins=windows(ws);
        s.index=0;
        this.observe(s,s.wins);
        this.owner.bridge.snapping.appendGroups(s,true);
        this.layout(s);
    }
    refreshView(s){
        if(s!==this.session||(!s.alt&&!s.preview))return;
        const chosen=s.wins[s.index],priorGroup=s.snapGroups.get(s.index);
        const fresh=windows(s.alt?workspace():s.preview);
        // Keep MRU positions stable across stick/unstick and transfers.
        const wins=s.wins.filter((w,i)=>!s.snapGroups.has(i)&&fresh.includes(w));
        const updated=wins.concat(fresh.filter(w=>!wins.includes(w)));
        if(updated.length===s.wins.length&&updated.every((w,i)=>w===s.wins[i]))return;
        s.wins=updated;
        this.observe(s,s.wins);
        this.owner.bridge.snapping.appendGroups(s,true);
        const oldGroup=priorGroup&&[...s.snapGroups].find(([,g])=>g===priorGroup);
        s.index=oldGroup?oldGroup[0]:s.wins.includes(chosen)?s.wins.indexOf(chosen):Math.max(0,Math.min(s.wins.length-1,s.index));
        this.layout(s);
    }
    layout(s){
        if(s.overview)this.commands.close(s,true);
        s.serial=++this.serial;
        s.layout=null;
        const {area,f}=s;
        this.owner.bridge.send({type:'switcher',serial:s.serial,overview:s.overview,captionHeight:s.alt?this.alt.size(s):undefined,desks:s.desks?.length,screenH:Math.round(s.m.height/f),
            width:Math.floor(area.width/f),height:Math.floor(area.height/f),
            windows:s.wins.map((w,i)=>{
                const plan=s.snapGroups.get(i);
                if(plan)return plan.area.slice(2);
                const rect=w.get_frame_rect();return [rect.width,rect.height];
            })});
        // Never hold a keyboard grab indefinitely if a worker fails.
        after(s,'deadline',850,()=>{if(this.session===s&&!s.layout)this.close(null,true);});
    }
    receive(data){
        const s=this.session;
        if(data.viewMenu){this.commands.receive(s,data);return;}
        if(!s||s.serial!==data.serial)return;
        removeTimer(s,'deadline');
        s.layout=data;
        try {this.paint(s);}catch(e){this.close(null,true);console.error('Winbar preview',e,e.stack);}
    }
    paint(s) {
        if(s!==this.session||!s.layout||!s.ready)return;
        const {root,f,area,overview,layout:l}=s;
        this.stopMotion(s);
        this.endDrag(s);
        if(overview)this.strip.mount(s,l.strip);
        s.hovered=-1;
        const previous=s.drawn&&!s.direction&&!quiet()?new Map(s.tiles.filter(t=>t.tile.visible&&!t.group).map(t=>[t.win,t.tile.get_transformed_position()])):null;
        s.panel?.destroy();s.footer?.destroy();s.footer=null;s.page=-1;
        const panel=new St.Widget({style_class:overview?'win-view-grid':'as-stage',
            x:area.x+Math.round((area.width-l.w*f)/2),
            y:area.y+Math.round((area.height-(overview?(l.strip.reserve+(l.pages>1?24:0))*f:0)-l.h*f)/2),
            width:l.w*f,height:l.h*f,reactive:true});
        s.panel=panel;
        root.add_child(panel);
        s.tiles=l.cards.map((box,i)=>this.tile(s,box,i));
        s.pips=null;
        if(s.alt&&l.pages>1)this.alt.pager(s);
        else if(l.pages>1||!l.cards.length){
            const footer=new St.Label({style_class:'win-view-pager',text:'没有打开的窗口'});
            root.add_child(footer);s.footer=footer;
            footer.y=panel.y+panel.height+6*f;
        }
        this.select(s.index);
        if(quiet()){s.drawn=true;root.opacity=255;s.direction=0;return;}
        if(s.drawn){
            if(previous){
                for(const item of s.tiles){
                    if(!item.tile.visible)continue;
                    const a=item.tile,before=!item.group&&previous.get(item.win);
                    if(before){
                        a.translation_x=before[0]-panel.x-a.x;
                        a.translation_y=before[1]-panel.y-a.y;
                        move(a,{translation_x:0,translation_y:0,duration:250},standard);
                    }else{
                        a.opacity=0;a.set_pivot_point(.5,.5);a.set_scale(.93,.93);
                        move(a,{scale_x:1,scale_y:1,opacity:255,duration:250},settle);
                    }
                }
                return;
            }
            panel.opacity=64;
            panel.translation_x=(s.direction??0)*26*f;
            s.direction=0;
            move(panel,{opacity:255,translation_x:0,duration:250},enter);
            return;
        }
        s.drawn=true;
        root.opacity=255;
        if(s.alt){this.alt.show(s);return;}
        if(this.transition(s,false)){
            panel.opacity=0;
            move(panel,{opacity:255,delay:83,duration:83},settle);
            s.backdrop.opacity=0;
            move(s.backdrop,{opacity:255,duration:83},slide);
            return;
        }
        root.opacity=60;
        move(root,{opacity:255,duration:167},enter);
        panel.set_pivot_point(.5,.5);
        panel.set_scale(.95,.95);
        panel.opacity=85;
        move(panel,{opacity:255,scale_x:1,scale_y:1,duration:250},enter);
    }
    // Animate live surface clones between the frame rect and its exact
    // thumbnail. Never resize a real application or fence its redraws.
    stopMotion(s){
        const run=s.motion;
        if(!run)return;
        s.motion=null;
        for(const clip of run.hidden)clip.opacity=255;
        run.layer.destroy();
    }
    transition(s,back,target=null,interrupted=null){
        if(!s.overview||s.preview!==workspace()||!s.panel||quiet())return false;
        const {area:a,panel}=s;
        const layer=new St.Widget({x:a.x,y:a.y,width:a.width,height:a.height,clip_to_allocation:true});
        s.root.add_child(layer);
        const hidden=[],moves=[],shots=new Map();
        const items=s.tiles.filter(it=>it.clip&&it.tile.visible&&valid(it.win)&&
            it.win.get_monitor()===s.m.index&&!it.win.minimized&&it.win.showing_on_its_workspace());
        const ordered=global.display.sort_windows_by_stacking(items.map(it=>it.win));
        const at=ordered.indexOf(target);
        if(at>=0)ordered.push(...ordered.splice(at,1));
        for(const win of ordered){
            const it=items.find(item=>item.win===win);
            const r=win.get_frame_rect(),b=win.get_buffer_rect(),small=it.clip;
            if(r.width<=0||r.height<=0||!win.get_compositor_private()?.mapped)continue;
            const full={x:r.x-a.x,y:r.y-a.y,scale_x:1,scale_y:1};
            const mini={x:panel.x+it.tile.x+small.x-a.x,y:panel.y+it.tile.y+small.y-a.y,
                scale_x:small.width/r.width,scale_y:small.height/r.height};
            const from=back?(interrupted?.get(win)??mini):full;
            const shot=new St.Widget({width:r.width,height:r.height,clip_to_allocation:true,...from});
            shots.set(win,shot);
            const source=win.get_compositor_private();
            shot.add_child(new Clutter.Clone({source,x:b.x-r.x,y:b.y-r.y,width:b.width,height:b.height}));
            layer.add_child(shot);
            small.opacity=0;hidden.push(small);
            moves.push([shot,back?full:mini]);
        }
        if(!hidden.length){layer.destroy();return false;}
        s.motion={layer,hidden,shots};
        let left=moves.length;
        for(const [shot,destination] of moves){
            move(shot,{...destination,duration:250,onComplete:()=>{
                if(--left===0&&!back&&this.session===s&&s.motion?.layer===layer)this.stopMotion(s);
            }},standard);
        }
        return true;
    }
    groupTile(s,box,i,group){
        const [x,y,width,height,page]=box;
        const {f,panel}=s;
        const win=s.wins[i];
        const tile=new St.Widget({x:x*f,y:y*f,width:width*f,height:height*f,reactive:true,track_hover:true,visible:false});
        panel.add_child(tile);
        const names=[...group.members.values()].filter(valid).map(w=>this.owner.bridge.appForWindow(w)?.get_name()??w.get_wm_class());
        const surface=button('贴靠组，'+names.join('、'),'win-switch-item',{width:tile.width,height:tile.height});
        tile.add_child(surface);
        const [ax,ay,aw,ah]=group.area;
        const top=s.layout.scaled?27:34,extra=s.layout.scaled?30:44;
        const ratio=Math.min((width-(s.layout.scaled?6:18))*f/aw,(height-extra)*f/ah);
        const canvas=new St.Widget({style_class:'sn-mini',x:Math.round((tile.width-aw*ratio)/2),
            y:Math.round(top*f+((height-extra)*f-ah*ratio)/2),width:Math.round(aw*ratio),height:Math.round(ah*ratio),
            clip_to_allocation:true});
        if(!s.layout.list)tile.add_child(canvas);
        else canvas.destroy();
        let offset=s.layout.scaled?3:11;
        for(const [index,w] of [...group.members].sort(([a],[b])=>a-b)){
            if(!valid(w))continue;
            const app=this.owner.bridge.appForWindow(w);
            if(app){
                const pic=app.create_icon_texture(16);
                pic.set_position(offset*f,(s.layout.scaled?3:10)*f);tile.add_child(pic);
                offset+=18;
            }
            if(s.layout.list)continue;
            const [lx,ly,lw,lh]=group.slots[index];
            const clip=new St.Widget({style_class:'sn-mini-tile',clip_to_allocation:true,
                x:Math.round((lx-ax)*ratio)+1,y:Math.round((ly-ay)*ratio)+1,
                width:Math.max(1,Math.round(lw*ratio)-2),height:Math.max(1,Math.round(lh*ratio)-2)});
            canvas.add_child(clip);
            const r=w.get_frame_rect(),b=w.get_buffer_rect();
            const factor=Math.min(clip.width/Math.max(1,r.width),clip.height/Math.max(1,r.height));
            clip.add_child(new Clutter.Clone({source:w.get_compositor_private(),
                x:Math.round((b.x-r.x)*factor+(clip.width-r.width*factor)/2),
                y:Math.round((b.y-r.y)*factor+(clip.height-r.height*factor)/2),
                width:Math.max(1,Math.round(b.width*factor)),height:Math.max(1,Math.round(b.height*factor))}));
        }
        const label=new St.Label({text:'贴靠组',style_class:'win-switch-title',x:(offset+6)*f,y:(s.layout.scaled?2:8)*f,width:Math.max(1,width-offset-13)*f});
        label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        tile.add_child(label);
        const run=()=>{
            if(s===this.session)this.close(null,true);
            else this.owner.bridge.thumbnails.hide(true);
            this.owner.bridge.snapping.restoreGroup(group,win);
        };
        surface.connect('clicked',run);
        return {surface,tile,page,close:null,win,box,group,run};
    }
    tile(s,box,i){
        if(s.alt)return this.alt.tile(s,box,i);
        const group=s.snapGroups?.get(i);
        if(group)return this.groupTile(s,box,i,group);
        const [x,y,width,height,page]=box;
        const {panel,f}=s;
        const win=s.wins[i];
        const name=win.get_title()||win.get_wm_class()||'窗口';
        const tile=new St.Widget({x:x*f,y:y*f,width:width*f,height:height*f,reactive:true,track_hover:true,visible:false});
        panel.add_child(tile);
        const surface=button(name,'win-switch-item',{width:tile.width,height:tile.height});
        tile.add_child(surface);
        const app=this.owner.bridge.appForWindow(win);
        const scaled=s.layout.scaled;
        const size=scaled||s.overview?16:18;
        const pic=app?.create_icon_texture(size)??new St.Icon({icon_name:'application-x-executable',icon_size:size});
        pic.set_position((scaled?3:11)*f,(scaled?3:s.overview?11:9)*f);
        tile.add_child(pic);
        const label=new St.Label({text:name,style_class:'win-switch-title',x:(scaled?27:36)*f,y:(scaled?2:s.overview?10:8)*f,width:(width-(scaled?56:72))*f});
        label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        label.clutter_text.set_single_line_mode(true);
        tile.add_child(label);
        win.connectObject('notify::title',()=>{
            label.text=win.get_title()||name;
            surface.accessible_name=label.text;
        },tile);
        let preview=null;
        if(!s.layout.list){
            const actor=win.get_compositor_private();
            const rect=win.get_frame_rect(),buf=win.get_buffer_rect();
            const top=scaled?27:s.overview?39:34,extra=scaled?30:s.overview?41:44;
            const ratio=Math.min((width-(scaled?6:s.overview?4:20))*f/Math.max(1,rect.width),(height-extra)*f/Math.max(1,rect.height),1);
            const w=Math.max(1,Math.round(rect.width*ratio)),h=Math.max(1,Math.round(rect.height*ratio));
            const clip=new St.Widget({x:Math.round((tile.width-w)/2),y:top*f+Math.round(((height-extra)*f-h)/2),
                width:w,height:h,clip_to_allocation:true});
            if(actor)clip.add_child(new Clutter.Clone({source:actor,x:Math.round((buf.x-rect.x)*ratio),
                y:Math.round((buf.y-rect.y)*ratio),width:Math.max(1,Math.round(buf.width*ratio)),height:Math.max(1,Math.round(buf.height*ratio))}));
            preview=clip;tile.add_child(clip);
        }
        let close=null;
        if(win.can_close()){
            close=button('关闭 '+name,'win-switch-close',{x:(width-(scaled?25:34))*f,y:scaled?0:5*f,width:(scaled?25:28)*f,height:(scaled?22:24)*f,
                child:new St.Icon({icon_name:'window-close-symbolic',icon_size:12}),opacity:0});
            tile.add_child(close);
            close.connect('clicked',()=>this.dismiss(win));
        }
        surface.connect('clicked',()=>{
            if(s.choose&&valid(win))s.choose(win);
            else if(s===this.session&&valid(win))this.close(win);
            else this.owner.bridge?.thumbnails.activate(s,win);
        });
        const titleWidth=label.width;
        const reserve=visible=>{
            if(scaled&&close)label.width=visible?titleWidth:tile.width-31*f;
        };
        reserve(false);
        const edges=s.overview&&!scaled&&preview&&tile.width>=28*f?previewEdges(tile,f):null;
        return {surface,tile,page,close,win,box,clip:preview,reserve,edges};
    }
    under(actor,x,y){
        if(!actor?.mapped)return false;
        const [ax,ay]=actor.get_transformed_position();
        const [w,h]=actor.get_transformed_size();
        return x>=ax&&y>=ay&&x<ax+w&&y<ay+h;
    }
    hover(s,i){
        if(s.hovered===i)return;
        const prev=s.tiles[s.hovered]?.close;
        if(prev){
            s.tiles[s.hovered].reserve?.(false);
            if((s.overview||s.alt||s.layout?.scaled)&&!quiet())move(prev,{opacity:0,duration:83},settle);
            else prev.opacity=0;
        }
        s.hovered=i;
        const next=s.tiles[i]?.close;
        if(next){
            s.tiles[i].reserve?.(true);
            if((s.overview||s.alt||s.layout?.scaled)&&!quiet())move(next,{opacity:255,duration:83},settle);
            else next.opacity=255;
        }
    }
    drag(s,x,y){
        const press=s.press;
        if(!s.overview||!press||press.item.group||press.close||press.button!==1)return;
        if(!s.ghost){
            if(Math.hypot(x-press.x,y-press.y)<7*s.f)return;
            const tile=press.item.tile;
            const ratio=Math.min(1,200*s.f/tile.width,130*s.f/tile.height);
            s.ghost=new Clutter.Clone({source:tile,width:tile.width*ratio,height:tile.height*ratio,opacity:218});
            s.root.add_child(s.ghost);
        }
        s.ghost.set_position(Math.round(x-s.ghost.width/2),Math.round(y-s.ghost.height-7*s.f));
        for(const {button} of s.destinations){
            if(this.under(button,x,y))button.add_style_pseudo_class('drop');
            else button.remove_style_pseudo_class('drop');
        }
    }
    endDrag(s){
        s.press=null;
        s.ghost?.destroy();s.ghost=null;
        for(const {button} of s.destinations??[])button.remove_style_pseudo_class('drop');
    }
    pointer(s,type,event){
        const [x,y]=event.get_coords();
        const i=s.tiles.findIndex(t=>t.tile.visible&&this.under(t.tile,x,y));
        const item=s.tiles[i];
        if(type===Clutter.EventType.MOTION){
            if(s.press)this.drag(s,x,y);
            if(!s.press&&(x!==s.pointer[0]||y!==s.pointer[1])){
                s.pointer=[x,y];
                this.hover(s,i);
                if(i>=0&&s.deskFocus)this.strip.focus(s,s.cursor,false);
                if(i>=0&&i!==s.index)this.select(i);
            }
        }else if(type===Clutter.EventType.BUTTON_PRESS){
            const button=event.get_button();
            if(item&&button===3&&s.overview){
                this.commands.open(s,i,x,y);return Clutter.EVENT_STOP;
            }
            if(item&&(button===1||button===2)){
                this.hover(s,i);
                s.press={x,y,item,button,close:this.under(item.close,x,y)};
                return Clutter.EVENT_STOP;
            }
        }else if(s.press&&s.press.button===event.get_button()){
            const {item:source,button,close}=s.press;
            const dragged=!!s.ghost;
            this.endDrag(s);
            if(dragged){
                const dest=this.strip.at(s,x,y);
                if(dest&&valid(source.win)&&!source.win.is_on_all_workspaces()){
                    if(!dest.ws)this.createDesktop(source.win);
                    else if(dest.ws!==source.win.get_workspace()&&dest.ws.index()>=0){
                        this.close(null,true);
                        source.win.change_workspace(dest.ws);
                        dest.ws.activate(global.get_current_time());
                    }
                }
            }else if(item===source&&valid(item.win)){
                if(item.group){if(button===1)item.run();}
                else if(button===2||(close&&this.under(item.close,x,y)))this.dismiss(item.win);
                else if(!close)this.close(item.win);
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
    select(i){
        const s=this.session;
        if(!s)return;
        const n=s.wins.length;
        s.index=n?mod(i,n):0;
        if(!s.layout||!s.drawn&&!s.panel)return;
        const page=s.tiles[s.index]?.page??0;
        s.tiles.forEach((item,j)=>{
            item.tile.visible=item.page===page;
            if(s.alt){this.alt.select(item,j===s.index,s.page!==page);return;}
            item.edges?.(j===s.index);
            if(j===s.index)item.surface.add_style_pseudo_class('selected');
            else item.surface.remove_style_pseudo_class('selected');
        });
        if(s.alt)this.alt.page(s,page);
        s.page=page;
        if(s.footer){
            if(n)s.footer.text=(page+1)+' / '+s.layout.pages;
            s.footer.x=s.area.x+Math.round((s.area.width-s.footer.get_preferred_width(-1)[1])/2);
        }
    }
    row(delta){
        const s=this.session;
        if(!s?.tiles.length)return;
        const b=s.tiles[s.index]?.box;
        if(!b)return;
        const rows=s.tiles.at(-1).box[5]+1;
        const next=mod(b[5]+delta,rows);
        let best=s.index,gap=Infinity;
        s.tiles.forEach(({box},i)=>{
            const distance=Math.abs(2*b[0]+b[2]-2*box[0]-box[2]);
            if(box[5]===next&&distance<gap){best=i;gap=distance;}
        });
        this.select(best);
    }
    dismiss(w){
        if(valid(w)&&w.can_close())w.delete(global.get_current_time());
    }
    finish(){
        const s=this.session;
        if(s?.tiles[s.index]?.group)s.tiles[s.index].run();
        else if(s)this.close(s.wins[s.index]);
    }
    handle(s,event){
        if(s!==this.session)return Clutter.EVENT_PROPAGATE;
        const type=event.type();
        if(s.overview){
            const action=this.commands.event(s,event);
            if(action!==null)return action;
            const consumed=this.strip.event(s,event);
            if(consumed!==null)return consumed;
        }
        if(type===Clutter.EventType.MOTION||type===Clutter.EventType.BUTTON_PRESS||type===Clutter.EventType.BUTTON_RELEASE)
            return this.pointer(s,type,event);
        if(type===Clutter.EventType.SCROLL) {
            const dir=pageStep(s,event);
            if(dir)this.select(s.index+dir);
            return Clutter.EVENT_STOP;
        }
        if(type!==Clutter.EventType.KEY_PRESS)return Clutter.EVENT_PROPAGATE;
        const key=event.get_key_symbol(),state=event.get_state();
        if(s.alt&&this.alt.key(s,key,state))return Clutter.EVENT_STOP;
        const shift=(state&Clutter.ModifierType.SHIFT_MASK)!==0;
        const win=(state&(Clutter.ModifierType.SUPER_MASK|Clutter.ModifierType.MOD4_MASK))!==0;
        if(win&&(state&Clutter.ModifierType.CONTROL_MASK)){
            if(key===Clutter.KEY_d)this.createDesktop();
            if(key===Clutter.KEY_F4)this.closeDesktop();
            if(key===Clutter.KEY_Left||key===Clutter.KEY_Right)this.go(key===Clutter.KEY_Left?-1:1);
            return Clutter.EVENT_STOP;
        }
        switch(key){
            case Clutter.KEY_Escape:this.close();break;
            case Clutter.KEY_Return:case Clutter.KEY_KP_Enter:case Clutter.KEY_space:this.finish();break;
            case Clutter.KEY_Tab:case Clutter.KEY_ISO_Left_Tab:
                if(s.overview&&win)this.close();
                else this.select(s.index+(shift||key===Clutter.KEY_ISO_Left_Tab?-1:1));break;
            case Clutter.KEY_Left:this.select(s.index-1);break;
            case Clutter.KEY_Right:this.select(s.index+1);break;
            case Clutter.KEY_Up:this.row(-1);break;
            case Clutter.KEY_Down:this.row(1);break;
            case Clutter.KEY_Home:this.select(0);break;
            case Clutter.KEY_End:this.select(s.wins.length-1);break;
            case Clutter.KEY_Delete:case Clutter.KEY_F4:if(!s.snapGroups.has(s.index))this.dismiss(s.wins[s.index]);break;

        }
        return Clutter.EVENT_STOP;
    }
    close(target=null,immediate=false){
        const s=this.session;
        if(!s)return;
        this.session=null;
        if(s.overview){this.commands.close(s,true);this.strip.cleanup(s);}
        if(s.overview)this.strip.finishView();
        // A second click during entry reverses the clones at their current
        // positions instead of flashing their destination thumbnails.
        const interrupted=new Map();
        if(!immediate&&s.motion)for(const [win,a] of s.motion.shots){
            interrupted.set(win,{x:a.x,y:a.y,scale_x:a.scale_x,scale_y:a.scale_y});
        }
        this.stopMotion(s);
        removeTimer(s,'timer');removeTimer(s,'deadline');removeTimer(s,'newWindow');
        this.endDrag(s);
        if(s.grab)Main.popModal(s.grab);
        const root=s.root;
        root.reactive=false;
        if(immediate||!s.drawn||quiet())root.destroy();
        else{
            this.retiring.add(root);
            const off=a=>{
                if(a.reactive)a.reactive=false;
                for(const child of a.get_children())off(child);
            };
            off(root);
            if(s.alt&&s.panel){
                s.panel.set_pivot_point(.5,.5);
                move(s.panel,{scale_x:.94,scale_y:.94,duration:167,onStopped:()=>{
                    if(this.retiring.delete(root))root.destroy();
                }},leave);
            }else{
                const back=s.overview&&this.transition(s,true,target,interrupted);
                if(back){
                    move(s.panel,{opacity:0,duration:83},settle);
                    if(s.footer)move(s.footer,{opacity:0,duration:83},settle);
                    move(s.row,{opacity:0,translation_y:22*s.f,duration:167},leave);
                    move(s.backdrop,{opacity:0,duration:83},standard);
                }
                // Parent opacity is inherited by each child. Fading the root
                // blends the wallpaper through the returning window clones.
                // Keep those opaque through the handoff to the real windows.
                const finish=()=>{if(this.retiring.delete(root))root.destroy();};
                if(back)
                    move(s.base,{opacity:0,delay:250-83,duration:83,onStopped:finish},leave);
                else
                    move(root,{opacity:0,duration:83,onStopped:finish},leave);
            }
        }
        if(valid(target))Main.activateWindow(target);
    }
    destroy(){
        this.close(null,true);
        this.alt.destroy();
        this.commands.destroy();
        this.strip.destroy();
        for(const actor of this.retiring){this.retiring.delete(actor);actor.destroy();}
        for(const ws of this.kept.keys())this.release(ws);
        for(const off of this.hooks)off();
        for(const name in this.bindings)Main.wm.removeKeybinding(name);
        for(const name of keys)Main.wm.setCustomKeybindingHandler(name,Shell.ActionMode.NORMAL,this.defaultHandler);
    }
}
