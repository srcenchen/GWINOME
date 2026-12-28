import {prepareStyle} from './ui/prepareStyle.js';
import {Materials,material} from './ui/material.js';
import {ToastGesture} from './panels/toastGesture.js';
import {WheelMotion} from './ui/wheelMotion.js';
import {DialogSurfaces} from "./windows/dialogs.js";
import {FolderPanel,mosaic} from './start/folderPanel.js';
import {Snips} from './capture/snip.js';
import {Indicators} from './panels/indicators.js';
import {Finder} from './start/find.js';
import {Switcher} from './windows/switcher.js';
import {Bridge} from './bridge.js';
import {WindowCorners} from './windows/windowCorners.js';
import {WindowsMotion,enter,leave,move,press,existing} from './ui/motion.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {StartDeck,StartPages,startPicture} from './start/startDeck.js';
import {startMetrics} from './start/startMetrics.js';
import {StartActions} from './start/startActions.js';
import {quiet} from './bar/taskCycle.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const middle=Clutter.ActorAlign.CENTER;
const vertical=Clutter.Orientation.VERTICAL;
const box=(style_class,extra={})=>new St.BoxLayout({style_class,...extra});
const title=(text,extra={})=>new St.Label({text,y_align:middle,...extra});
const icon=(icon_name,icon_size)=>new St.Icon({icon_name,icon_size});
function button(name,child,action,style_class='flow-button'){
    const b=new St.Button({child,style_class,accessible_name:name,can_focus:true,
        track_hover:true,reactive:true,y_align:middle});
    b.connect('clicked',action);
    press(b,child,b);
    return b;
}
const pinned=['org.gnome.Nautilus','firefox','org.gnome.TextEditor','org.gnome.Ptyxis','org.gnome.Settings',
    'org.gnome.Calculator','org.gnome.Loupe','org.gnome.Showtime','org.gnome.Papers','org.gnome.Snapshot','org.gnome.DiskUtility',
    'local.winbar.TaskManager','local.winbar.Snip','org.gnome.FileRoller','org.gnome.baobab','Alacritty',
    'org.gnome.font-viewer','org.gnome.Logs','org.gnome.Shell.Extensions'];

export default class TaskbarStart extends Extension {
    enable(){
        // Both extensions reparent the stock panel. Leave the user's choice intact.
        if(global.dashToPanel)
            throw new Error('请先停用 Dash to Panel，再启用 GWINOME。');
        this._strips=[];
        this.motion=new WindowsMotion();
        this.wheelMotion=new WheelMotion();
        this.dialogSurfaces=new DialogSurfaces();
        this._align=Main.messageTray.bannerAlignment;
        this._bannerY=Main.messageTray._bannerBin.y_align;
        Main.messageTray.bannerAlignment=Clutter.ActorAlign.END;
        Main.messageTray._bannerBin.y_align=Clutter.ActorAlign.END;
        this._attention=Main.windowAttentionHandler;
        global.display.disconnectObject(this._attention);
        this.shortcuts=this.getSettings('org.gnome.shell.extensions.winbar');
        this.startDefaults=[...new Set(pinned.map(id=>id+'.desktop'))];
        this.materials=new Materials(this.shortcuts);
        this.bridge=new Bridge(this);
        this.corners=new WindowCorners(this.bridge.snapping);
        this.toastGesture=new ToastGesture();
        this.indicators=new Indicators(this);
        this.snips=new Snips(this);
        this.switcher=new Switcher(this);
        const active=()=>Main.layoutManager.currentMonitor??Main.layoutManager.primaryMonitor;
        Main.wm.addKeybinding('winbar-search',this.shortcuts,Meta.KeyBindingFlags.NONE,Shell.ActionMode.NORMAL,()=>this.toggle(active(),true));
        Main.wm.addKeybinding('winbar-view',this.shortcuts,Meta.KeyBindingFlags.NONE,Shell.ActionMode.NORMAL|Shell.ActionMode.OVERVIEW,()=>this.switcher.toggle(active()));
        Main.wm.addKeybinding('winbar-snap',this.shortcuts,Meta.KeyBindingFlags.NONE,Shell.ActionMode.NORMAL,()=>this.bridge.requestSnap());
        this.taskKey=Main.wm.addKeybinding('winbar-manager',this.shortcuts,Meta.KeyBindingFlags.NONE,Shell.ActionMode.NORMAL,()=>{
            this.bridge.getApp(this.bridge.managerApp()+'.desktop')?.activate();
        });
        Main.wm.addKeybinding('winbar-tools',this.shortcuts,Meta.KeyBindingFlags.NONE,Shell.ActionMode.NORMAL,()=>this.bridge.showTools(active().index));
        this._overlay=GObject.signal_handler_find(global.display,{signalId:'overlay-key'});
        if(this._overlay){
            GObject.signal_handler_block(global.display,this._overlay);
            this._key=global.display.connect('overlay-key',()=>{
                if(Main.overview.visible){Main.overview.hide();return;}
                if(this._modal){this.close();return;}
                if(Main.actionMode!==Shell.ActionMode.NORMAL)return;
                const m=Main.layoutManager.currentMonitor ?? Main.layoutManager.primaryMonitor;
                if(this._strips.length)this.toggle(m);
                else Main.overview.toggle();
            });
        }
    }
    clearCache(){
        if(this._warm){GLib.source_remove(this._warm);this._warm=0;}
        this._cache?.layer.destroy();this._cache=null;
        if(this._session)this._session.stale=true;
        if(this._closing)this._closing.stale=true;
    }
    prepareMenu(){
        if(this._warm||this._cache||this._session||this._closing)return;
        // Do the first icon lookups outside the key and pointer event handlers.
        // Hidden widgets own no input grab or focus, and contain no search data.
        this._warm=GLib.timeout_add(GLib.PRIORITY_LOW,800,()=>{
            this._warm=0;
            const m=Main.layoutManager.primaryMonitor;
            if(!this._cache&&!this._session&&!this._closing&&this.bridge?.monitors.has(m?.index)){
                this._cache=this.buildMenu(m);
                prepareStyle(this._cache?.layer);
            }
            return GLib.SOURCE_REMOVE;
        });
    }
    toggle(m,search=false) {
        if(!this.bridge.monitors.has(m.index))m=Main.layoutManager.primaryMonitor;
        this.bridge.behavior.reveal(this.bridge.monitors.get(m.index));
        this.bridge?.thumbnails.hide(true);
        this.bridge?.overflow?.close();
        if(this._modal){this.close();return;}
        if(Main.overview.visible){Main.overview.hide();return;}
        const area=this.bridge.behavior.area(m.index);
        const scale=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const size=startMetrics(area,scale,this.shortcuts.get_uint('start-layout'));
        // A pre-warmed menu may have been created before a work-area change.
        const matches=s=>s?.m===m&&s.factor===scale&&s.h===size.height*scale&&s.find.width===size.width;
        if(this._cache&&!matches(this._cache))this.clearCache();
        const reverse=!this._closing?.stale&&matches(this._closing)&&this._closing.search===search;
        let session;
        if(reverse){
            session=this._closing;
            this._closing=null;
            // The exit may not have painted its first frame. In that case
            // easing to the current value (zero) leaves it running offscreen.
            session.card.remove_transition('translation-y');
        }else{
            this.close(true);
            if(this._cache?.m===m){
                session=this._cache;this._cache=null;
            }else session=this.buildMenu(m);
        }
        if(!session)return;
        const {layer,card,entry,viewport,factor}=session;
        viewport.set_position(area.x,area.y);
        viewport.set_size(area.width,area.height);
        session.search=search;
        session.button=this.bridge.monitors.get(m.index)?.nodes.get('start')?.actor;
        this._layer=layer;this._card=card;this._session=session;
        Shell.util_set_hidden_from_pick(layer,false);
        Main.uiGroup.set_child_above_sibling(layer,null);
        layer.show();
        card.set_position(this.shortcuts.get_boolean('align-left')?12*factor:Math.round((area.width-card.width)/2),
            area.height-session.h-12*factor);
        if(!reverse)card.translation_y=session.h+12*factor;
        Main.wm.allowKeybinding('overlay-key',Shell.ActionMode.NORMAL|Shell.ActionMode.OVERVIEW|Shell.ActionMode.POPUP);
        this._modal=Main.pushModal(layer,{actionMode:Shell.ActionMode.POPUP});
        if(!this._modal){this.close(true);return;}
        const input=Main.extensionManager.lookup('kimpanel@gwinome.local')?.stateObj?.kimpanel?.inputpanel;
        input?.attachSearch?.(layer,entry);
        session.inputPanel=input;
        session.find.onOpen(search);
        this.reveal(session);
        entry.grab_key_focus();
    }
    buildMenu(m) {
        const factor=St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const area=this.bridge.behavior.area(m.index);
        const metrics=startMetrics(area,factor,this.shortcuts.get_uint('start-layout'));
        const {width,height,columns}=metrics;
        // A modal grab briefly focuses its root and restacking it changes
        // :last-child. A layout-only parent isolates both from the grid.
        const layer=new Clutter.Actor({layout_manager:new Clutter.FixedLayout(),
            reactive:true,x:0,y:0,width:global.stage.width,height:global.stage.height});
        const shade=new St.Button({x:0,y:0,width:global.stage.width,height:global.stage.height,reactive:true});
        shade.connect('clicked',()=>this.close());
        layer.add_child(shade);
        const card=box('flow-card',{orientation:vertical,reactive:true,width:width*factor,height:height*factor});
        material(card);
        const body=box('flow-body',{orientation:vertical,clip_to_allocation:true});
        const entry=new St.Entry({style_class:'flow-entry',hint_text:'在此键入以搜索',can_focus:true,
            width:(width-64)*factor,height:40*factor,
            primary_icon:icon('system-search-symbolic',16),x_expand:true});
        // St renders the straight part of an unequal rounded border using
        // the side color. Paint a separate 2 DIP rule across the full field.
        const field=new St.Widget({layout_manager:new Clutter.BinLayout(),height:40*factor,
            x_expand:true,y_expand:false,y_align:Clutter.ActorAlign.START});
        field.add_child(entry);
        const rule=new St.Widget({style_class:'sd-focus-rule',height:2*factor,
            x_expand:true,y_expand:true,y_align:Clutter.ActorAlign.END,reactive:false,scale_x:0});
        rule.set_pivot_point(.5,.5);
        field.add_child(rule);
        // key-focus-out is emitted while the stage can still report the
        // former focus. Use the signal's direction for that transition.
        const underline=active=>{
            if(!rule.mapped||quiet()){
                rule.remove_transition('scale-x');
                rule.scale_x=active?1:0;
            }else move(rule,{scale_x:active?1:0,duration:167},active?enter:leave);
        };
        const syncRule=()=>{
            const focus=global.stage.get_key_focus();
            underline(entry.mapped&&!!focus&&entry.contains(focus));
        };
        entry.clutter_text.connectObject('key-focus-in',()=>underline(true),
            'key-focus-out',()=>underline(false),rule);
        St.Settings.get().connectObject('notify::enable-animations',syncRule,'notify::reduced-motion',syncRule,rule);
        rule.connect('notify::mapped',syncRule);
        body.add_child(field);
        const pages=box('sd-pages',{orientation:vertical});
        const heading=box('flow-section',{height:68*factor});
        const caption=title('已固定',{style_class:'flow-heading',x_expand:true});
        heading.add_child(caption);
        const more=title('所有应用  ›');
        const software=Shell.AppSystem.get_default();
        const appName=app=>app.get_id()==='org.gnome.Nautilus.desktop'?'文件资源管理器':
            app.get_id()==='org.gnome.Ptyxis.desktop'?'终端':app.get_name();
        let find;
        const recommended=box('',{orientation:vertical});
        const open=app=>{
            if(!app)return;
            this.close();
            app.activate();
        };
        const deck=new StartDeck(this,{metrics,factor,entry,recommended});
        const {scroll,grid}=deck;
        const makeTile=(app,cell,home)=>{
            const group=Array.isArray(app.apps);
            const v=box('',{orientation:vertical,x_align:middle,y_align:Clutter.ActorAlign.START});
            const pix=group?mosaic(app,factor,m):startPicture(app,null,32,factor,m);
            pix.x_align=middle;
            v.add_child(pix);
            const text=title(appName(app),{x_align:middle});
            text.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
            text.clutter_text.set_single_line_mode(false);
            text.clutter_text.set_line_wrap(true);
            text.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
            text.clutter_text.set_line_alignment(Pango.Alignment.CENTER);
            text.set_style('max-width:'+Math.floor(cell/factor-6)+'px;max-height:34px;text-align:center;');
            // Two lines always occupy the same slot. A wrapped name
            // never lifts its icon above adjacent one-line names.
            text.y_align=Clutter.ActorAlign.START;
            const name=box('',{height:34*factor,width:cell-6*factor,orientation:vertical});
            name.add_child(text);
            v.add_child(name);
            const label=group?app.get_name()+'，文件夹，'+app.apps.length+' 个应用':appName(app);
            const b=button(label,v,()=>group?folders.open(app.id):open(app),'flow-square');
            this.bridge.pins.mark(b,app.get_id(),pix);
            b._startTile=home;
            if(group)b._group=app;
            b.width=cell;
            b.height=home?deck.pitch-4*factor:82*factor;
            return b;
        };
        const folders=new FolderPanel(this,makeTile);
        const positions=()=>new Map(grid.get_children().flatMap(row=>row.get_children())
            .filter(b=>b._startTile&&b.mapped).map(b=>[b._pinId,b.get_transformed_position()]));
        const fill=(refresh=false,focusId=null)=>{
            const available=this.bridge.catalog??[];
            const byId=new Map(available.map(a=>[a.get_id(),a]));
            const fav=this.bridge.pins.groups.display(byId);
            if(find?.active){
                find.query(true,true);
                return;
            }
            const page=deck.nav.current;
            const all=page!=='favorites';
            const suggestions=page==='recommended';
            const apps=suggestions?[]:all?available:fav;
            caption.text=suggestions?'推荐的项目':all?'所有应用':'已固定';
            more.text=all?'‹  返回':'所有应用  ›';
            deck.more.accessible_name=all?'返回':'所有应用';
            deck.before(refresh);
            if(focusId&&deck.restore)deck.restore.id=focusId;
            const old=refresh&&page==='favorites'&&grid.mapped?positions():new Map();
            grid.destroy_all_children();
            // Leave a small gutter above the footer. End the viewport at a
            // whole recommendation row instead of slicing the next icon.
            deck.catalog.height=suggestions?Math.floor((metrics.scrollHeight-8)/56)*56*factor:scroll.height;
            if(suggestions){
                grid.add_style_class_name('sd-suggestions');
                find.suggestionRows(grid,find.suggestions());
            }else grid.remove_style_class_name('sd-suggestions');
            const sections=page==='all'&&this.groups?.length ?
                this.groups.map(([label,ids])=>[label,ids.map(id=>byId.get(id)).filter(Boolean)]) : [['',apps]];
            for(const [section,apps] of sections) {
            if(!apps.length)continue;
            if(section)grid.add_child(title(section,{style_class:'flow-category'}));
            let row=null;
            for (let i=0;i<apps.length;i++){
                const app=apps[i];
                if (i%columns===0) {row=box('');grid.add_child(row);}
                const b=makeTile(app,deck.cell,page==='favorites');
                row.add_child(b);
                if(b._startTile&&old.size){
                    const origin=old.get(b._pinId);
                    let id=b.connect('notify::allocation',()=>{
                        b.disconnect(id);
                        if(!b.mapped)return;
                        if(origin){
                            const [x,y]=b.get_transformed_position();
                            if(![x,y,...origin].every(Number.isFinite))return;
                            b.translation_x=origin[0]-x;
                            b.translation_y=origin[1]-y;
                            move(b,{translation_x:0,translation_y:0,duration:250},existing);
                        }else{
                            b.set_pivot_point(.5,.5);
                            b.set_scale(0,0);
                            move(b,{scale_x:1,scale_y:1,duration:167},enter);
                        }
                    });
                }
            }
            }
            if(page==='favorites'&&!fav.length) {
                const empty=title('右键单击应用即可固定到开始菜单',{style_class:'flow-empty-start',x_align:middle});
                grid.add_child(empty);
            }
            deck.layout(all,apps.length,refresh);
            if(refresh)folders.sync(focusId);
            if(!all&&deck.recs)find?.recommend();
        };
        deck.nav=new StartPages(pages,factor,fill);
        deck.more=button('所有应用',more,()=>{
            deck.nav.go(deck.nav.target==='favorites'?'all':'favorites');
            entry.grab_key_focus();
        },'flow-small');
        deck.more.set_size(78*factor,24*factor);
        heading.add_child(deck.more);
        pages.add_child(heading);
        pages.add_child(scroll);
        body.add_child(pages);
        card.add_child(body);
        const foot=box('flow-foot',{height:63*factor});
        card.add_child(foot);
        const viewport=new St.Widget({x:area.x,y:area.y,width:area.width,height:area.height,clip_to_allocation:true});
        viewport.add_child(card);
        layer.add_child(viewport);
        const actions=new StartActions(this,foot,entry,viewport,factor,
            ()=>open(software.lookup_app('org.gnome.Settings.desktop')));
        const hidePower=()=>actions.close(true);
        layer.hide();
        Main.uiGroup.add_child(layer);
        find=new Finder(this,{m,entry,layer,body,heading,card,foot,scroll,grid,width,factor,appName,fill,pages,nav:deck.nav,
            recBox:deck.recs?recommended:null,capacity:deck.recs});
        layer.connect('captured-event',(_a,e)=>{
            // Crossing events must propagate even as a closing layer retires.
            if(e.type()===Clutter.EventType.ENTER||e.type()===Clutter.EventType.LEAVE)
                return Clutter.EVENT_PROPAGATE;
            if(this._layer!==layer)return Clutter.EVENT_STOP;
            // Leave composing keys and candidate clicks to Fcitx before
            // navigating search results or closing the whole menu.
            const input=this._session?.inputPanel;
            if(input?.visible&&input.kimpanel?.showLookupTable){
                if(e.type()===Clutter.EventType.KEY_PRESS&&(folders.current?.edit??entry).contains(global.stage.get_key_focus()))
                    return Clutter.EVENT_PROPAGATE;
                if(input.panel?.contains(global.stage.get_event_actor(e)))
                    return Clutter.EVENT_PROPAGATE;
            }
            if(folders.current)return folders.capture(e)?Clutter.EVENT_STOP:Clutter.EVENT_PROPAGATE;
            if(actions.capture(e))return Clutter.EVENT_STOP;
            if(actions.current)return Clutter.EVENT_PROPAGATE;
            if(find.capture(e))return Clutter.EVENT_STOP;
            if(this.bridge.pins.begin(e))return Clutter.EVENT_STOP;
            if(!find.active&&!find.popup&&!this.bridge.pins.popup&&e.type()===Clutter.EventType.BUTTON_PRESS&&e.get_button()===3){
                const hit=global.stage.get_event_actor(e);
                if(hit&&card.contains(hit)&&!entry.contains(hit)){
                    actions.show('personalize',...e.get_coords());
                    return Clutter.EVENT_STOP;
                }
            }
            if(e.type()===Clutter.EventType.BUTTON_PRESS&&e.get_button()===1&&!find.active&&
               entry.contains(global.stage.get_event_actor(e))){
                find.show();
                return Clutter.EVENT_STOP;
            }
            if(e.type()===Clutter.EventType.KEY_PRESS&&find.key(e))return Clutter.EVENT_STOP;
            if(!find.active&&!find.popup&&!this.bridge.pins.popup&&deck.wheel(e))return Clutter.EVENT_STOP;
            if(deck.key(e,find,actions))return Clutter.EVENT_STOP;
            if(e.type()===Clutter.EventType.KEY_PRESS && e.get_key_symbol()===Clutter.KEY_Escape) {
                this.close();return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        try {
            fill();
            const h=height*factor;
            return {layer,card,m,entry,shade,h,find,hidePower,viewport,factor,grid,scroll,columns,deck,actions,folders,page:()=>find.active?'results':deck.nav.current,refresh:focus=>fill(true,focus),
                reusable:()=>!find.active&&!deck.all&&!entry.get_text()&&!deck.index};
        }catch(e){
            layer.destroy();console.error('Winbar menu',e,e.stack);return null;
        }
    }
    reveal(session){
        const {card,button}=session;
        button?.add_style_pseudo_class('checked');
        move(card,{translation_y:0,duration:quiet()?0:250},enter);
    }
    close(immediate=false) {
        if(immediate&&this._closing){
            const c=this._closing;this._closing=null;
            c.layer.destroy();
        }
        if(!this._layer)return;
        this.bridge?.pins.finish(false);
        this.bridge?.pins.dismiss();
        const layer=this._layer,card=this._card,session=this._session;
        session?.folders?.close(true);
        session?.inputPanel?.detachSearch?.(layer);
        if(session)session.inputPanel=null;
        if(this._modal)Main.popModal(this._modal);
        Main.wm.allowKeybinding('overlay-key',Shell.ActionMode.NORMAL|Shell.ActionMode.OVERVIEW);
        this._layer=this._card=this._modal=this._session=null;
        session?.button?.remove_style_pseudo_class('checked');
        if(immediate||!session){layer.destroy();return;}
        session.deck.nav.stop();
        session.find.sleep();
        session.hidePower();
        // Exclude the whole exiting subtree from hit testing. Toggling
        // reactive also toggles :insensitive on each ancestor and forces
        // the entire visible menu to recompute styles during the slide.
        Shell.util_set_hidden_from_pick(layer,true);
        this._closing=session;
        const dy=session.h+12*session.factor;
        card.remove_transition('translation-y');
        move(card,{translation_y:dy,duration:quiet()?0:167,onStopped:()=>{
            if(this._closing!==session)return;
            this._closing=null;
            if(!session.stale&&!this._cache&&session.reusable()){
                layer.hide();this._cache=session;
            }else{
                layer.destroy();
                if(!this.bridge?.stopped)this.prepareMenu();
            }
        }},leave);
    }
    disable(){
        if(!this.motion)return;
        Main.wm.removeKeybinding('winbar-search');
        Main.wm.removeKeybinding('winbar-view');
        Main.wm.removeKeybinding('winbar-snap');
        if(this.taskKey!==Meta.KeyBindingAction.NONE)Main.wm.removeKeybinding('winbar-manager');
        Main.wm.removeKeybinding('winbar-tools');
        this.switcher?.destroy();this.switcher=null;
        this.snips?.destroy();this.snips=null;
        this.indicators?.destroy();this.indicators=null;
        this.toastGesture?.destroy();this.toastGesture=null;
        this.corners?.destroy();this.corners=null;
        this.bridge?.destroy();
        this.materials?.destroy();this.materials=null;
        this.bridge=null;
        if (this._key)global.display.disconnect(this._key);
        if (this._overlay)GObject.signal_handler_unblock(global.display,this._overlay);
        this.dialogSurfaces?.destroy();this.dialogSurfaces=null;
        this.wheelMotion?.destroy();this.wheelMotion=null;
        this.motion.destroy();this.motion=null;
        Main.messageTray.bannerAlignment=this._align;
        Main.messageTray._bannerBin.y_align=this._bannerY;
        for (const signal of ['window-demands-attention','window-marked-urgent'])
            global.display.connectObject(signal,this._attention._onWindowDemandsAttention.bind(this._attention),this._attention);
        this._attention=null;
    }
}
