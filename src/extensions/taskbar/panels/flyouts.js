import {material} from '../ui/material.js';
import {attachPalette} from '../look/palette.js';
import {Projection} from '../project/panel.js';
import {quickPages} from './quickPages.js';
import {styleRange} from './range.js';
// Preserve GNOME's live actions, accessible names and input grabs. A refresh of
// the panel undoes all changes before rebuilding the actors on the new monitor.
import St from 'gi://St';
import Gio from 'gi://Gio';
import {QuickToggle} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {press} from '../ui/motion.js';
import Clutter from 'gi://Clutter';

const center = Clutter.ActorAlign.CENTER;
const vertical = Clutter.Orientation.VERTICAL;

export function styleFlyouts(status,monitor,scale,undo) {
    const {quickSettings:quick}=status;
    function apply(obj,props) {
        const saved=Object.fromEntries(Object.keys(props).map(k=>[k,obj[k]]));
        obj.set(props);
        undo.push(()=>obj.set(saved));
    }
    function mark(obj,cls) {
        obj.add_style_class_name(cls);
        undo.push(()=>obj.remove_style_class_name(cls));
    }
    mark(quick.menu.box,'win-controls');
    attachPalette(quick,undo);
    undo.push(material(quick.menu.box));
    const grid=quick.menu._grid, layout=grid?.layout_manager;
    if(!grid || !layout || layout.n_columns!==2)return;
    const old=grid.get_children();
    for(const item of old)styleRange(item,scale,undo);
    const full=old.filter(b=>layout.get_child_meta(grid,b)?.column_span===2);
    const end=quick._system.quickSettingsItems;
    const bottom=[...full.filter(b=>!end.includes(b)), ...full.filter(b=>end.includes(b))];
    layout.n_columns=3;
    for(const b of bottom){
        grid.set_child_above_sibling(b,null);
        layout.child_set_property(grid,b,'column-span',3);
    }
    const access=accessibility(quick,undo);
    quick.menu.insertItemBefore(access,bottom[0]??null);
    const project=new Projection(quick);
    const tile=new QuickToggle({title:'投影',icon_name:'video-display-symbolic'});
    tile.toggle_mode=false;
    tile.connect('clicked',()=>project.fromQuick());
    quick.menu.insertItemBefore(tile,bottom[0]??null);
    undo.push(()=>{project.destroy();tile.destroy();});
    const tracked=new Set(full);
    const signals=[];
    const track=grid.connect('child-added',(_g,b)=>{
        if(b.get_parent()!==grid)return;
        styleRange(b,scale,undo);
        const meta=layout.get_child_meta(grid,b);
        if(!meta)return;
        const sig=meta.connect('notify::column-span',()=>{
            if(meta.column_span===2 && layout.n_columns===3) {
                tracked.add(b);
                meta.column_span=3;
            }
        });
        signals.push([meta,sig]);
    });
    undo.push(()=>{
        grid.disconnect(track);
        for(const [meta,sig] of signals)meta.disconnect(sig);
        layout.n_columns=2;
        old.forEach((b,i)=>{ if(b.get_parent()===grid)grid.set_child_at_index(b,i); });
        for(const b of grid.get_children())if(tracked.has(b))layout.child_set_property(grid,b,'column-span',2);
    });
    for(const b of [...old,access,tile])if(!tracked.has(b))decorateQuick(b,apply,mark,undo);
    const footer=end[0]?.get_child();
    const settings=footer?.get_children()?.find(b=>b._settingsApp);
    if(settings){
        const at=footer.get_children().indexOf(settings);
        footer.set_child_above_sibling(settings,null);
        undo.push(()=>footer.set_child_at_index(settings,at));
        mark(footer,'wc-controls-footer');
    }
    // The native menu has a pair of empty overlay actors. Don't map
    // these zero-height actors on a new display until a submenu needs them.
    const layer=quick.menu._overlay, placeholder=layout._overlay;
    if(layer && placeholder){
        const prior=[layer.visible,placeholder.visible], children=new Map();
        // On session shutdown the grid can be disposed before the submenu
        // actors. Their removal must not update an already destroyed peer.
        let attached=true;
        const detach=()=>{attached=false;};
        const gridGone=placeholder.connect('destroy',detach);
        const layerGone=layer.connect('destroy',detach);
        const sync=()=>{
            if(attached)layer.visible=placeholder.visible=layer.get_children().some(b=>b.visible);
        };
        const watch=b=>{children.set(b,b.connect('notify::visible',sync));};
        layer.get_children().forEach(watch);
        const add=layer.connect('child-added',(_l,b)=>{watch(b);sync();});
        const drop=layer.connect('child-removed',(_l,b)=>{
            if(children.has(b))b.disconnect(children.get(b));
            children.delete(b);sync();
        });
        sync();
        undo.push(()=>{
            if(!attached)return;
            placeholder.disconnect(gridGone);layer.disconnect(layerGone);
            layer.disconnect(add);layer.disconnect(drop);
            for (const [b,id] of children)b.disconnect(id);
            [layer.visible,placeholder.visible]=prior;
        });
    }
    quickPages(quick.menu,scale,monitor,undo);
    layout.layout_changed();
}

function accessibility(quick,undo) {
    const item=new QuickToggle({title:'辅助功能',icon_name:'preferences-desktop-accessibility-symbolic',hasMenu:true});
    const icon=Gio.icon_new_for_string('preferences-desktop-accessibility-symbolic');
    item.menu.setHeader(icon,'辅助功能');
    item.connect('clicked',()=>item.menu.open());
    item.connect('popup-menu',()=>item.menu.open());
    const signals=[];
    for(const [schema,key,title] of [
        ['applications','screen-magnifier-enabled','放大镜'],
        ['applications','screen-keyboard-enabled','屏幕键盘'],
        ['keyboard','stickykeys-enable','粘滞键'],
        ['interface','high-contrast','高对比度'],
    ]){
        const settings=new Gio.Settings({schema_id:'org.gnome.desktop.a11y.'+schema});
        const toggle=new PopupMenu.PopupSwitchMenuItem(title,settings.get_boolean(key));
        toggle.setSensitive(settings.is_writable(key));
        toggle.connect('toggled',(_item,state)=>settings.set_boolean(key,state));
        const id=settings.connect('changed::'+key,()=>toggle.setToggleState(settings.get_boolean(key)));
        signals.push(()=>settings.disconnect(id));
        item.menu.addMenuItem(toggle);
    }
    item.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    item.menu.addAction('更多辅助功能设置',()=>{
        quick.menu.close();
        Gio.Subprocess.new(['gnome-control-center','universal-access'],Gio.SubprocessFlags.NONE);
    });
    undo.push(()=>{
        signals.forEach(disconnect=>disconnect());
        item.menu.close({animate:false});
        item.menu.destroy();
        item.destroy();
    });
    return item;
}

function decorateQuick(b,apply,mark,undo) {
    const t=b._title ? b : b._box?.get_first_child();
    if(!t?._icon||!t?._title||!(t._box instanceof St.BoxLayout))return;
    // Retain the original switch, icon bindings, labels and submenu. Its
    // caption moves below both halves so the network name is centered.
    const text=t._title.get_parent(), face=t._box;
    const original=b.get_child();
    const at=face.get_children().indexOf(text);
    const group=new St.BoxLayout({orientation:vertical,style_class:'wc-toggle-stack',x_expand:true});
    face.remove_child(text);
    b.set_child(null);
    group.add_child(original);
    group.add_child(text);
    b.set_child(group);
    undo.push(()=>{
        b.set_child(null);
        group.remove_child(original);
        group.remove_child(text);
        b.set_child(original);
        face.insert_child_at_index(text,at);
        group.destroy();
    });
    apply(face,{x_align:Clutter.ActorAlign.FILL,y_align:center,x_expand:true});
    apply(t._icon,{x_align:center,y_align:center,x_expand:true});
    apply(text,{x_align:center});
    apply(t._title,{x_align:center});
    if(t._subtitle)apply(t._subtitle,{height:0,opacity:0});
    mark(b,'wc-toggle');
    mark(t,'wc-toggle-content');
    mark(face,'wc-face');
    mark(text,'wc-caption');
    if(b!==t){
        mark(original,'wc-split');
        const separator=t.get_next_sibling();
        if(separator)mark(separator,'wc-divider');
    }
    // The temporary stack owns both bindings. It is destroyed on refresh,
    // while GNOME retains the original icon and menu button.
    // Keep the tile and its divider stationary. StatusGlyphs may replace
    // the icon with several layers, so animate their common slot.
    const slot=new St.Widget({layout_manager:new Clutter.BinLayout(),x_expand:true,y_align:center});
    const icon=t._icon,index=face.get_children().indexOf(icon);
    face.remove_child(icon);
    face.insert_child_at_index(slot,index);
    slot.add_child(icon);
    undo.push(()=>{
        slot.remove_child(icon);
        face.insert_child_at_index(icon,index);
        slot.destroy();
    });
    press(t,slot,group);
    if(b._menuButton)press(b._menuButton,b._menuButton.get_child(),group);
}
