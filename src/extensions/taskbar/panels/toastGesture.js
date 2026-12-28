import {prefersReducedMotion} from '../ui/accessibility.js';
// Backport of FluentDE notifications.rs. The tray still owns queuing, sound,
// focus, critical alerts and the lifetime of the notification object.
import Clutter from 'gi://Clutter';
import {material} from '../ui/material.js';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {NotificationMessage} from 'resource:///org/gnome/shell/ui/messageList.js';
import {NotificationDestroyedReason, State, Urgency} from 'resource:///org/gnome/shell/ui/messageTray.js';

const pass=Clutter.EVENT_PROPAGATE, stop=Clutter.EVENT_STOP;
const E=Clutter.EventType;
const reduced=()=>!St.Settings.get().enable_animations ||
    prefersReducedMotion();
const point=(x,y)=>new Graphene.Point({x,y});
// FluentDE TaskArrange / FlyoutClose. Only the card translates. Leave the
// independent GNOME banner bin and its native show/hide transitions alone.
const arrange=[point(.55,.55),point(0,1)], exit=[point(1,0),point(1,1)];

export class ToastGesture {
    constructor(){
        this.tray=Main.messageTray;
        this.bin=this.tray._bannerBin;
        // The bin includes the taskbar margin and persists across messages.
        // Follow the live card instead, including its independent swipe offset.
        this.added=this.bin.connect('child-added',(_bin,card)=>this.decorate(card));
        this.removed=this.bin.connect('child-removed',(_bin,card)=>{
            if(card===this.card)this.decorate(null);
        });
        this.decorate(this.tray._banner);
        const date=Main.panel.statusArea.dateMenu;
        this.view=date?._messageList?._messageView;
        // The calendar owns a modal grab. Shell sends captured events to
        // its box pointer even when the actual target is a child card.
        this.calendar=date?.menu?.actor;
        this.hoverId=this.bin.connect_after('notify::hover',()=>this.hover());
        this.pressId=this.bin.connect('captured-event',(_a,e)=>this.press(e,true));
        this.viewId=this.calendar?.connect('captured-event',(_a,e)=>this.press(e,false));
        if(this.bin.hover)this.hover();
    }

    decorate(card){
        this.dropMaterial?.();
        this.card=card;
        this.dropMaterial=card?material(card):null;
    }

    hover(){
        const t=this.tray;
        if(!t._notification||t._notificationRemoved||
            ![State.SHOWING,State.SHOWN].includes(t._notificationState))return;
        // GNOME normally cancels the banner 200–800 ms after a leave. Cancel
        // only this grace timer. A press keeps the current banner alive even
        // when the pointer slips vertically outside the translated card.
        t._resetNotificationLeftTimeout();
        const held=this.swipe?.banner&&this.swipe.card===t._banner;
        t._pointerInNotification=!!(this.bin.hover||held);
        if(t._pointerInNotification){
            t._updateNotificationTimeout(0);
        }else if(t._notification.urgency!==Urgency.CRITICAL&&!t._busy){
            [t._lastSeenMouseX,t._lastSeenMouseY]=global.get_pointer();
            t._showNotificationCompleted(); // restart the full Shell timeout
        }
    }

    press(e,banner){
        if(e.type()!==E.BUTTON_PRESS||e.get_button()!==1)return pass;
        let card=global.stage.get_event_actor(e);
        // Skip nested buttons (including close and actions) and media cards.
        while(card&&!(card instanceof St.Button))card=card.get_parent();
        if(!(card instanceof NotificationMessage)||!card.notification)return pass;
        if(banner&&(this.tray._banner!==card||this.tray._notificationState!==State.SHOWN))return pass;
        // Closing a collapsed GNOME stack would clear unrelated notifications.
        if(!banner&&!this.view?.contains(card))return pass;
        const group=card.get_parent()?.get_parent();
        if(!banner&&group?._notificationToMessage&&!group.expanded)return pass;
        if(this.swipe?.closing){
            if(this.swipe.card===card)return stop;
            this.swipe.complete();
        }
        const offset=this.swipe?.card===card?card.translation_x:0;
        this.clear();
        const [x]=e.get_coords();
        const d=this.swipe={card,banner,start:x,offset,f:St.ThemeContext.get_for_stage(global.stage).scale_factor};
        card.translation_x=offset;
        d.unmap=card.connect('notify::mapped',()=>{if(!card.mapped)this.clear();});
        d.destroy=card.connect('destroy',()=>this.clear());
        // Applications sometimes replace a notification in place. A drag
        // initiated on the previous contents may never close the new ones.
        d.title=card.connect('notify::title',()=>this.clear());
        d.body=card.connect('notify::body',()=>this.clear());
        d.scope=banner?global.stage:this.calendar;
        d.events=d.scope.connect('captured-event',(_a,ev)=>this.track(d,ev));
        // Wayland can direct a release outside the Shell input region.
        d.watch=GLib.timeout_add(GLib.PRIORITY_DEFAULT,40,()=>{
            const [px,,mods]=global.get_pointer();
            if(!(mods&Clutter.ModifierType.BUTTON1_MASK)){
                d.watch=0;
                this.finish(d);
                return GLib.SOURCE_REMOVE;
            }
            if(d.last!==px)this.drag(d,px);
            return GLib.SOURCE_CONTINUE;
        });
        if(banner)this.hover();
        return pass;
    }

    drag(d,x){
        d.last=x;
        if(!d.moved){
            if(Math.abs(x-d.start)<=6*d.f)return;
            d.moved=true;
            d.card.fake_release(); // cancel St.Button's click gesture
            const link=d.card._bodyLabel?._clickGesture;
            if(link?.get_n_points())link.cancel();
        }
        d.card.translation_x=d.offset+x-d.start;
    }

    track(d,e){
        const type=e.type();
        if(type===E.KEY_PRESS&&e.get_key_symbol()===Clutter.KEY_Escape){
            if(!d.moved)return pass;
            this.finish(d,true);
            return stop;
        }
        const up=type===E.BUTTON_RELEASE&&e.get_button()===1;
        if(!up&&type!==E.MOTION)return pass;
        const [x]=e.get_coords();
        this.drag(d,x);
        if(up)this.finish(d);
        return d.moved?stop:pass;
    }

    stopTracking(d){
        if(d.events)d.scope.disconnect(d.events);
        if(d.watch)GLib.Source.remove(d.watch);
        d.events=d.watch=0;
    }

    finish(d,cancel=false){
        this.stopTracking(d);
        const a=d.card,dx=a.translation_x;
        if(!d.moved&&!d.offset){this.clear();return;}
        // SwipeControl Execute uses the displacement at release, not peak.
        d.closing=!cancel&&d.moved&&Math.abs(dx)>Math.min(100*d.f,a.width);
        const notification=a.notification;
        d.complete=()=>{
            if(this.swipe!==d)return;
            const dismiss=d.closing&&notification&&a.notification===notification;
            this.clear();
            if(dismiss)notification.destroy(NotificationDestroyedReason.DISMISSED);
        };
        if(reduced()||(!d.closing&&!dx)){d.complete();return;}
        const [x]=a.get_transformed_position();
        const left=d.banner?this.tray.get_transformed_position()[0]:x-dx;
        const to=dx<0?Math.min(dx,left-(x-dx)-a.width-32*d.f):Math.max(dx,a.width+32*d.f);
        a.ease({translation_x:d.closing?to:0,duration:d.closing?167:250,
            mode:Clutter.AnimationMode.LINEAR,onComplete:d.complete});
        if(this.swipe===d)a.get_transition('translation-x')?.set_cubic_bezier_progress(...(d.closing?exit:arrange));
    }

    clear(){
        const d=this.swipe;
        if(!d)return;
        this.swipe=null;
        this.stopTracking(d);
        d.card.disconnect(d.unmap);
        d.card.disconnect(d.destroy);
        d.card.disconnect(d.title);
        d.card.disconnect(d.body);
        d.card.remove_transition('translation-x');
        d.card.translation_x=0;
        if(d.banner)this.hover();
    }

    destroy(){
        this.clear();
        this.bin.disconnect(this.added);
        this.bin.disconnect(this.removed);
        this.decorate(null);
        this.bin.disconnect(this.hoverId);
        this.bin.disconnect(this.pressId);
        if(this.viewId)this.calendar.disconnect(this.viewId);
    }
}
