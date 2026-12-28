import {prefersReducedMotion} from '../ui/accessibility.js';
// The two footer popups live inside Start's existing modal grab.
// Ask GNOME for available session actions and recheck them on activation.
import AccountsService from 'gi://AccountsService';
import K from 'gi://Clutter';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import {Avatar} from 'resource:///org/gnome/shell/ui/userWidget.js';
import {move,press,enter,leave} from '../ui/motion.js';

const mid=K.ActorAlign.CENTER;
const icon=(icon_name,icon_size=16)=>new St.Icon({icon_name,icon_size,y_align:mid});
const label=(text,style_class='')=>new St.Label({text,style_class,y_align:mid});
const reduce=()=>!St.Settings.get().enable_animations||prefersReducedMotion();
const E=K.EventType;
const button=(child,name,style_class,handler)=>{
    const b=new St.Button({child,accessible_name:name,style_class,reactive:true,can_focus:true,track_hover:true,y_align:mid});
    b.connect('clicked',handler);
    return b;
};
function userPicture(user,size) {
    const pic=new Avatar(user,{iconSize:size,styleClass:'sd-avatar',reactive:false});
    pic.update();
    return pic;
}
export class StartActions {
    constructor(owner,foot,entry,viewport,f,settings){
        this.owner=owner;this.viewport=viewport;this.f=f;this.entry=entry;
        this.current=null;
        this.user=AccountsService.UserManager.get_default().get_user(GLib.get_user_name());
        const row=new St.BoxLayout({style_class:'sd-name'});
        const pic=new St.Bin({width:32*f,height:32*f,y_align:mid,x_align:mid});
        const name=label('','sd-username');
        row.add_child(pic);row.add_child(name);
        this.account=button(row,'帐户','sd-user',()=>this.show('account'));
        press(this.account,pic,this.account);
        const sync=()=>{
            this.title=this.user.get_real_name()||GLib.get_user_name();
            name.text=this.title;
            this.account.accessible_name='帐户，'+this.title;
            if(this.user.get_icon_file()){
                pic.child=userPicture(this.user,32);
            }else{
                const badge=new St.Bin({width:32*f,height:32*f,style_class:'sd-initial'});
                const initial=label(Array.from(this.title)[0]?.toUpperCase()??'本');
                initial.x_align=mid;badge.child=initial;pic.child=badge;
            }
        };
        this.user.connectObject('notify::is-loaded',sync,'changed',sync,foot);
        sync();
        const end=(name,symbol,on)=>{
            const image=icon(symbol,18);
            const b=button(image,name,'flow-button sd-tool',on);
            press(b,image,b);
            return b;
        };
        this.power=end('电源','system-shutdown-symbolic',()=>this.show('power'));
        const F=GLib.UserDirectory;
        const places=[
            ['settings','设置','emblem-system-symbolic'],
            ['files','文件资源管理器','folder-open-symbolic'],
            ['documents','文档','folder-documents-symbolic',F.DIRECTORY_DOCUMENTS],
            ['downloads','下载','folder-download-symbolic',F.DIRECTORY_DOWNLOAD],
            ['music','音乐','folder-music-symbolic',F.DIRECTORY_MUSIC],
            ['pictures','图片','folder-pictures-symbolic',F.DIRECTORY_PICTURES],
            ['videos','视频','folder-videos-symbolic',F.DIRECTORY_VIDEOS],
            ['network','网络','network-workgroup-symbolic'],
            ['home','个人文件夹','user-home-symbolic'],
        ];
        const shortcuts=[];
        for(const [id,title,symbol,type] of places){
            if(!owner.shortcuts.get_boolean('start-show-'+id))continue;
            let run=settings;
            if(id!=='settings'){
                const path=id==='network'?'network:///':type==null?GLib.get_home_dir():
                    GLib.get_user_special_dir(type)??GLib.build_filenamev([GLib.get_home_dir(),title]);
                run=()=>{
                    owner.close();
                    const app='/usr/bin/nautilus';
                    try{Gio.Subprocess.new([app,path],Gio.SubprocessFlags.NONE);}
                    catch(_error){Main.notifyError('无法打开'+title,'请检查 GNOME 文件是否可用。');}
                };
            }
            shortcuts.push({title,symbol,run});
        }
        const width=Math.min(640,Math.floor(viewport.width/f)-24);
        const slots=Math.max(1,Math.floor((width-244)/39));
        const more=shortcuts.length>slots;
        this.extra=more?shortcuts.splice(slots-1):[];
        const items=shortcuts.map(({title,symbol,run})=>end(title,symbol,run));
        if(more){
            this.more=end('更多文件夹','view-more-symbolic',()=>this.show('extras'));
            items.push(this.more);
        }
        this.buttons=[this.account,...items,this.power];
        // Keep long login names from pushing Power off the right edge.
        name.set_style('max-width:'+Math.max(34,Math.min(166,width-216-39*items.length))+'px;');
        foot.add_child(this.account);
        foot.add_child(new St.Widget({x_expand:true}));
        for(const item of items)foot.add_child(item);
        foot.add_child(this.power);
    }
    close(immediate=false,refocus=false){
        if(immediate)this.retiring?.destroy();
        const p=this.current;
        if(!p)return;
        this.current=null;
        p.anchor.remove_style_pseudo_class('checked');
        if(refocus)(['account','personalize'].includes(p.id)?this.entry:p.anchor).grab_key_focus();
        if(immediate||reduce()){p.box.destroy();return;}
        this.retiring=p.box;
        p.box.connect('destroy',()=>{if(this.retiring===p.box)this.retiring=null;});
        p.box.reactive=false;
        for(const child of p.rows){child.reactive=false;child.can_focus=false;}
        move(p.box,{translation_y:20*this.f,duration:167,onComplete:()=>p.box.destroy()},leave);
    }
    show(id,px,py){
        const same=this.current?.id===id;
        this.close(true,same);
        if(same)return;
        const account=id==='account',anchor=account?this.account:id==='extras'?this.more:this.power;
        const actions=SystemActions.getDefault(),f=this.f,rows=[];
        const box=new St.BoxLayout({style_class:'flow-power sd-flyout',reactive:true,
            orientation:K.Orientation.VERTICAL,width:(account?248:192)*f});
        const run=(name,symbol,callback)=>{
            const row=new St.BoxLayout({style_class:'flow-power-row',y_align:mid,x_align:K.ActorAlign.START,x_expand:true});
            row.add_child(icon(symbol));
            row.add_child(label(name));
            const b=button(row,name,'sd-row',()=>{
                if(this.current?.box!==box)return;
                this.owner.close(true);
                callback();
            });
            rows.push(b);
            box.add_child(b);
        };
        const system=(name,symbol,what)=>{
            const can='can'+what,activate='activate'+what;
            if(!actions[can]||typeof actions[activate]!=='function')return;
            run(name,symbol,()=>{if(actions[can])actions[activate]();});
        };
        const settings=(...path)=>Gio.Subprocess.new(['gnome-control-center',...path],Gio.SubprocessFlags.NONE);
        if(id==='personalize'){
            run('开始菜单设置','emblem-system-symbolic',()=>
                Gio.Subprocess.new([this.owner.path+'/winbar-settings','start'],Gio.SubprocessFlags.NONE));
        }else if(id==='extras'){
            for(const item of this.extra){
                const row=new St.BoxLayout({style_class:'flow-power-row',y_align:mid,x_align:K.ActorAlign.START,x_expand:true});
                row.add_child(icon(item.symbol));row.add_child(label(item.title));
                const b=button(row,item.title,'sd-row',()=>{if(this.current?.box===box)item.run();});
                rows.push(b);box.add_child(b);
            }
        }else if(account){
            const badge=new St.BoxLayout({style_class:'sd-badge'});
            badge.add_child(userPicture(this.user,40));
            badge.add_child(label(this.title,'sd-username'));
            box.add_child(badge);
            run('更改帐户设置','avatar-default-symbolic',()=>settings('system','users'));
            system('锁定','system-lock-screen-symbolic','LockScreen');
            system('切换用户','system-switch-user-symbolic','SwitchUser');
            // GNOME hides Log Out for a single local user. Offer the
            // standard confirmation dialog when the session permits it.
            const lockdown=new Gio.Settings({schema_id:'org.gnome.desktop.lockdown'});
            const allowed=()=>!Main.sessionMode.isLocked&&!Main.sessionMode.isGreeter&&
                !lockdown.get_boolean('disable-log-out');
            if(allowed())run('注销','system-log-out-symbolic',()=>{
                if(!allowed())return;
                if(actions.canLogout)actions.activateLogout();
                else Gio.Subprocess.new(['/usr/bin/gnome-session-quit','--logout'],Gio.SubprocessFlags.NONE);
            });
        }else{
            system('锁定','system-lock-screen-symbolic','LockScreen');
            system('睡眠','weather-clear-night-symbolic','Suspend');
            system('关机','system-shutdown-symbolic','PowerOff');
            system('重启','system-reboot-symbolic','Restart');
            if(!actions.canPowerOff&&!actions.canRestart&&!actions.canSuspend)run('电源设置','preferences-system-symbolic',()=>settings('power'));
        }
        this.current={id,box,anchor,rows};
        if(id!=='personalize')anchor.add_style_pseudo_class('checked');
        this.viewport.add_child(box);
        const [ax,ay]=anchor.get_transformed_position(),[x,y]=this.viewport.get_transformed_position();
        const w=box.width,h=box.get_preferred_height(w)[1];
        box.set_position(Math.round(Math.max(4*f,Math.min(ax-x+(account?-8*f:anchor.width+8*f-w),this.viewport.width-w-4*f))),
                         Math.round(Math.max(4*f,ay-y-h-5*f)));
        if(id==='personalize')box.set_position(
            Math.round(Math.max(6*f,Math.min(px-x,this.viewport.width-w-6*f))),
            Math.round(Math.max(6*f,Math.min(py-y,this.viewport.height-h-6*f))));
        if(!reduce()){
            box.translation_y=20*f;
            move(box,{translation_y:0,duration:250},enter);
        }
        if(id!=='personalize'&&anchor.has_key_focus())rows[0].grab_key_focus();
        else box.grab_key_focus();
    }
    capture(e){
        const p=this.current;
        if(!p)return false;
        const kind=e.type();
        if(kind===E.BUTTON_PRESS||kind===E.TOUCH_BEGIN){
            const hit=global.stage.get_event_actor(e);
            if(!p.box.contains(hit)&&(p.id==='personalize'||!p.anchor.contains(hit))){
                this.close(false,true);
                return !this.buttons.some(b=>b.contains(hit));
            }
        }
        if(kind===E.SCROLL)return true;
        if(kind!==E.KEY_PRESS)return false;
        const k=e.get_key_symbol();
        if(k===K.KEY_Escape){this.close(false,true);return true;}
        if(k===K.KEY_Return||k===K.KEY_KP_Enter||k===K.KEY_space){
            if(p.box.has_key_focus()){p.rows[0].grab_key_focus();return true;}
            return false;
        }
        const at=p.rows.indexOf(global.stage.get_key_focus()),count=p.rows.length;
        if(k===K.KEY_Up||k===K.KEY_Down||k===K.KEY_Tab||k===K.KEY_ISO_Left_Tab){
            const dir=k===K.KEY_Up||k===K.KEY_ISO_Left_Tab||k===K.KEY_Tab&&(e.get_state()&K.ModifierType.SHIFT_MASK)?-1:1;
            p.rows[at<0?(dir<0?count-1:0):(at+dir+count)%count].grab_key_focus();
        }else if(k===K.KEY_Home||k===K.KEY_End)p.rows[k===K.KEY_Home?0:count-1].grab_key_focus();
        return true;
    }
}
