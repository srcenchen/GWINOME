// FluentDE menu.rs / quick.rs: a single viewport owns both pages. The
// native GNOME overlay must not add the detail's height to a grid row.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';

export function quickFrame(menu,f,monitor,reserve,undo){
    const {box,_grid:grid,_overlay:overlay}=menu;
    const parent=overlay.get_parent();
    const original=box.get_style(),tileStyle=grid.get_style();
    // The grid's minimum height can be zero even when the final action
    // row is visible. Give ScrollView the uncut control area as a floor.
    grid.set_style((tileStyle?tileStyle+';':'')+'min-height:338px;');
    const follow=reserve.enabled;
    const anchors=overlay.get_constraints().filter(c=>c.enabled);
    // Use a FixedLayout for the clip so natural heights from long lists
    // and changes to peripheral state can never resize the outer card.
    const clip=new St.Widget({clip_to_allocation:true,reactive:true});
    const home=new St.ScrollView({overlay_scrollbars:true});
    home.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
    const rows=new St.BoxLayout({orientation:Clutter.Orientation.VERTICAL,
        style:'padding:19px 19px 7px;'});
    reserve.enabled=false;
    for(const c of anchors)c.enabled=false;
    box.remove_child(grid);
    rows.add_child(grid);
    home.set_child(rows);
    clip.add_child(home);
    const visible=overlay.visible;
    parent.remove_child(overlay);
    clip.add_child(overlay);
    overlay.visible=visible;
    box.add_child(clip);
    let height=0;
    const resize=()=>{
        const screen=Main.layoutManager.findMonitorForActor(menu.sourceActor)??monitor;
        const logical=Math.max(180,Math.min(366,Math.floor(screen.height/f)-76));
        if(height===(logical-2)*f)return;
        height=(logical-2)*f;
        box.set_style((original?original+';':'')+'padding:0;width:358px;height:'+(logical-2)+'px;');
        for(const a of [clip,home,overlay])a.set_size(358*f,height);
    };
    resize();
    const opened=menu.connect('open-state-changed',(_m,open)=>{
        if(open){resize();home.vadjustment.value=0;}
    });
    const focus=global.stage.connect('notify::key-focus',()=>{
        const target=global.stage.get_key_focus();
        if(home.mapped&&home.opacity&&target?.mapped&&grid.contains(target)&&home.has_allocation())
            ensureActorVisibleInScrollView(home,target);
    });
    undo.push(()=>{
        global.stage.disconnect(focus);
        menu.disconnect(opened);
        clip.remove_child(overlay);
        overlay.set_size(-1,-1);
        parent.add_child(overlay);
        rows.remove_child(grid);
        box.add_child(grid);
        clip.destroy();
        box.set_style(original);
        grid.set_style(tileStyle);
        reserve.enabled=follow;
        for(const c of anchors)c.enabled=true;
    });
    return {home,get height(){return height;}};
}
