// Scroll one page per notch. Mutter supplies a second, emulated event for
// compatibility. With a wheel it is smooth, with a touchpad it is discrete.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

export function pageStep(owner,event){
    if(event.get_flags()&Clutter.EventFlags.FLAG_POINTER_EMULATED)return 0;
    const dir=event.get_scroll_direction(),D=Clutter.ScrollDirection;
    if(dir!==D.SMOOTH){
        owner.scrollDistance=0;
        return dir===D.UP||dir===D.LEFT?-1:1;
    }
    const [dx,dy]=event.get_scroll_delta();
    const value=Math.abs(dx)>Math.abs(dy)?dx:dy;
    const now=GLib.get_monotonic_time();
    if(now-(owner.scrollTime??0)>230000||value*owner.scrollDistance<0)
        owner.scrollDistance=0;
    owner.scrollTime=now;
    owner.scrollDistance=(owner.scrollDistance??0)+value;
    const delta=Math.trunc(owner.scrollDistance);
    owner.scrollDistance-=delta;
    return Math.sign(delta);
}
