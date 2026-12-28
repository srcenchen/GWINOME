// Populate St's own immutable theme-node cache while menus are hidden.
// No popup is mapped, no grab taken, no device state requested. Resolve
// visible paths only, by index, since devices can disappear between slices.
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

function panelSlice(menu,state,visit){
    const root=menu.actor,box=menu._boxPointer;
    const area=Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
    const scale=St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const height=Math.round((area.height-root.margin_top-root.margin_bottom)/scale);
    const pseudo=root.pseudo_class,inner=box.pseudo_class,css=root.style;
    // Only CSS selectors, never stage focus. Both actors are unmapped.
    // Restore synchronously before yielding, even on a theme error.
    root.freeze_notify();
    if(box!==root)box.freeze_notify();
    try{
        root.style='max-height: '+height+'px;';
        root.pseudo_class=state[0];
        if(box!==root)box.pseudo_class=state[1];
        visit();
    }finally{
        if(box!==root)box.pseudo_class=inner;
        root.pseudo_class=pseudo;
        root.style=css;
        if(box!==root)box.thaw_notify();
        root.thaw_notify();
    }
}

// Share a single low-priority source across panels. Even during monitor
// changes we pay for at most one short slice per tick. No idle polling.
const pending=new Set();
let source=0;

function tick(){
    const job=pending.values().next().value;
    pending.delete(job);
    try{
        if(job())pending.add(job);
    }catch(e){
        console.warn('Winbar skipped menu preparation',e.message);
    }
    if(pending.size)return GLib.SOURCE_CONTINUE;
    source=0;
    return GLib.SOURCE_REMOVE;
}

export function prepareStyle(root,menu=null){
    if(!root||root.mapped)return ()=>{};
    // PanelMenu sets max-height on open. After the first paint St adds
    // :last-child to the popup, then :first-child and :last-child to the
    // nested quick-settings BoxPointer. An unmatched variant simply falls
    // back to normal St style resolution.
    const nested=menu&&menu._boxPointer!==root;
    const states=menu?[
        ['focus',null], ['focus last-child',null],
        ...(nested?[['focus last-child','first-child'],['focus last-child','first-child last-child']]:[]),
        ['last-child','first-child last-child'],
    ]:[null];
    const paths=[];
    let id=root.connect('destroy',cancel);
    let delay=0;
    function cancel(){
        if(delay){GLib.source_remove(delay);delay=0;}
        if(id){root.disconnect(id);id=0;}
        if(pending.delete(step)&&!pending.size&&source){
            GLib.source_remove(source);
            source=0;
        }
    }
    function visit(){
        if(!paths.length)paths.push([]);
        do{
            const path=paths.pop();
            let a=root;
            for(const i of path){
                if(i>=a.get_n_children()){a=null;break;}
                a=a.get_child_at_index(i);
                if(!a||(!a.visible&&a!==menu?._boxPointer)){a=null;break;}
            }
            if(!a)continue;
            if(a instanceof St.Widget){
                if(menu)a.get_theme_node().get_background_color();
                else a.ensure_style();
            }
            for(let i=a.get_n_children()-1;i>=0;i--)paths.push([...path,i]);
        }while(paths.length&&GLib.get_monotonic_time()<until);
        if(!paths.length)states.shift();
    }
    let until;
    function step(){
        let again=false;
        try{
            if(!root.get_stage()||root.mapped||menu?.isOpen||menu?._boxPointer.mapped)return false;
            until=GLib.get_monotonic_time()+1050;
            if(menu)panelSlice(menu,states[0],visit);
            else visit();
            again=states.length>0&&id!==0;
            return again;
        }finally{
            if(!again)cancel();
        }
    }
    delay=GLib.timeout_add(GLib.PRIORITY_LOW,menu?500:1,()=>{
        delay=0;
        pending.add(step);
        if(!source)source=GLib.timeout_add(GLib.PRIORITY_LOW,12,tick);
        return GLib.SOURCE_REMOVE;
    });
    return cancel;
}
