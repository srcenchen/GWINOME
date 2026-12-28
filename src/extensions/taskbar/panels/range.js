import {prefersReducedMotion} from '../ui/accessibility.js';
// Keep the native GNOME slider responsible for keyboard access, panning,
// snapping, wheel input and volume limits. The thumb has no input region.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {move,enter} from '../ui/motion.js';

const center=Clutter.ActorAlign.CENTER;
export function rangeLane(slider,f){
    const lane=new St.Widget({layout_manager:new Clutter.BinLayout(),x_expand:true,y_align:center,height:26*f});
    const dot=new St.Widget({style_class:'mx-core',width:10*f,height:10*f,x_align:center,y_align:center});
    const thumb=new St.Bin({style_class:'mx-thumb',width:20*f,height:20*f,
        x_align:center,y_align:center,child:dot,reactive:false});
    dot.set_pivot_point(.5,.5);
    let dragging=false;
    const align=()=>{
        const value=slider.value/Math.max(1,slider.maximumValue);
        const ratio=slider.get_text_direction()===Clutter.TextDirection.RTL?1-value:value;
        thumb.translation_x=Math.round(Math.max(0,slider.width-20*f)*(ratio-.5));
    };
    const animate=(immediate=false)=>{
        // WinUI SliderInnerThumb uses a 12px base with scale factors
        // .86 (rest), 1.167 (over) and .71 (down).
        const target=1.2*(dragging ? .71:slider.hover?1.167:.86);
        const st=St.Settings.get();
        if(immediate||!slider.mapped||!st.enable_animations||prefersReducedMotion()){
            dot.remove_transition('scale-x');dot.remove_transition('scale-y');
            dot.set_scale(target,target);
        }else move(dot,{scale_x:target,scale_y:target,duration:dragging||slider.hover?250:167},enter);
    };
    lane.add_child(slider);lane.add_child(thumb);
    slider.connectObject('notify::allocation',align,'notify::value',align,'notify::maximum-value',align,
        'notify::hover',()=>animate(),
        'notify::mapped',()=>{if(!slider.mapped)dragging=false;animate(true);},
        'drag-begin',()=>{dragging=true;animate();},
        'drag-end',()=>{dragging=false;animate();},lane);
    animate(true);
    return lane;
}

// The quick-settings item owns its slider and slider-bin. Restore the exact
// same objects on disable, including items added after monitor changes.
export function styleRange(item,scale,undo){
    const slider=item?.slider;
    if(!slider?.get_parent||!slider.has_style_class_name?.('slider'))return;
    const bin=slider.get_parent();
    if(!bin?.has_style_class_name?.('slider-bin')||bin.get_child?.()!==slider)return;
    bin.set_child(null);
    let lane;
    try{
        lane=rangeLane(slider,scale);
        bin.set_child(lane);
    }catch(error){
        slider.get_parent()?.remove_child(slider);
        bin.set_child(slider);
        throw error;
    }
    let alive=true;
    lane.connect('destroy',()=>{alive=false;});
    undo.push(()=>{
        if(!alive||bin.get_child()!==lane)return;
        const focused=slider.has_key_focus();
        lane.remove_child(slider);
        bin.set_child(slider);
        lane.destroy();
        if(focused)slider.grab_key_focus();
    });
}
