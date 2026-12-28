// Bluetooth lives entirely on the desktop. Keep device names, addresses and
// object paths out of subprocess arguments, logs and persistent settings.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Bluetooth from 'gi://GnomeBluetooth?version=3.0';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const BLUEZ='org.bluez',ADAPTER=BLUEZ+'.Adapter1',DEVICE=BLUEZ+'.Device1',BATTERY=BLUEZ+'.Battery1';
const PROPS='org.freedesktop.DBus.Properties';
function call(bus,path,iface,method,args=null,timeout=4800) {
    return new Promise((resolve,reject)=>{
        bus.call(BLUEZ,path,iface,method,args,null,Gio.DBusCallFlags.NO_AUTO_START,timeout,null,(c,r)=>{
            try {resolve(c.call_finish(r).recursiveUnpack());} catch(e) {reject(e);}
        });
    });
}
function ownConnection(){
    // Discovery belongs to one D-Bus client at a time. Use our own connection
    // so leaving the page cannot stop another application's discovery.
    return new Promise((ok,fail)=>{
        const flags=Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION;
        const address=Gio.dbus_address_get_for_bus_sync(Gio.BusType.SYSTEM,null);
        Gio.DBusConnection.new_for_address(address,flags,null,null,(_o,result)=>{
            try {ok(Gio.DBusConnection.new_for_address_finish(result));} catch (e) {fail(e);}
        });
    });
}
function drop(bus){
    if(bus&&!bus.is_closed())bus.close(null,(c,r)=>{try{c.close_finish(r);}catch{/* already closed */}});
}
async function release(scan) {
    if(!scan.started||scan.released)return;
    scan.released=true;
    try {await call(scan.bus,scan.adapter,ADAPTER,'StopDiscovery');}
    catch {/* the adapter may have been physically removed */}
    finally {drop(scan.bus);}
}

export function radioFor(sub){
    const tray=Main.panel.statusArea.quickSettings?._bluetooth;
    const toggle=tray?.quickSettingsItems?.find(item=>item.menu===sub);
    if(!toggle||!toggle.visible||!Main.sessionMode.allowSettings||!Main.sessionMode.hasWindows)return null;
    const client=toggle._client?._client;
    if(!client?.get_devices||client.num_adapters>1)return null;
    const access=new Gio.Settings({schema_id:'org.gnome.desktop.a11y.applications'});
    if(access.get_boolean('screen-reader-enabled'))return null;
    return new Bluez(toggle,client);
}
class Bluez {
    constructor(toggle,client) {
        this.title='蓝牙';
        this.moreLabel='更多蓝牙设置';
        this.refreshLabel='重新搜索设备';
        this.origin=toggle;
        this.manager=toggle._client;
        this.client=client;
        this.power=new BatteryMonitor();
        this.settings=Shell.AppSystem.get_default().lookup_app('gnome-bluetooth-panel.desktop');
    }
    get adapter() {return this.client.default_adapter;}
    get enabled() {return !!(this.manager.active&&this.adapter&&this.manager.available);}
    get turning() {
        const state=this.manager.adapter_state;
        return state===Bluetooth.AdapterState.TURNING_OFF||state===Bluetooth.AdapterState.TURNING_ON;
    }
    get controls() {return !this.done&&this.origin.reactive&&this.manager.available&&!this.turning;}
    get present() {return !this.done&&this.manager.available&&this.client.num_adapters<=1&&Main.sessionMode.hasWindows;}
    watch(sync,close,owner) {
        this.manager.connectObject('devices-changed',sync,'notify::active',sync,
            'notify::adapter-state',sync,'notify::available',sync,owner);
        this.client.connectObject('notify::default-adapter',sync,'notify::num-adapters',sync,
            'device-added',sync,'device-removed',sync,owner);
        Main.sessionMode.connectObject('updated',close,owner);
    }
    get devices() {
        if(!this.enabled)return [];
        const store=this.client.get_devices(),out=[];
        for(let i=0;i<store.get_n_items();i++) {
            const item=store.get_item(i);
            if(item&&item.get_object_path().startsWith(this.adapter+'/'))out.push(item);
        }
        return out;
    }
    toggle() {if(this.controls)this.manager.toggleActive();}
    more() {if(Main.sessionMode.allowSettings)this.settings?.activate();}
    async discover() {
        if(!this.enabled||!this.controls||this.scan)return false;
        const entry=this.scan={adapter:this.adapter};
        try {
            const bus=entry.bus=await ownConnection();
            if(this.scan!==entry||!this.enabled||this.adapter!==entry.adapter){drop(bus);return false;}
            await call(bus,entry.adapter,ADAPTER,'StartDiscovery');
            entry.started=true;
            if(this.scan!==entry){await release(entry);return false;}
            return true;
        }catch(e){
            drop(entry.bus);
            if(this.scan===entry)this.scan=null;
            throw e;
        }
    }
    stop(){
        const scan=this.scan;
        this.scan=null;
        if(scan)release(scan);
    }
    destroy(){this.done=true;this.stop();this.power.destroy();}
}

export function paired(d){return d.paired||d.trusted||d.connected;}
export function kind(d){
    const T=Bluetooth.Type;
    if(/stylus|pen-tablet/.test(d.icon??''))return 'pen';
    if(/earbud/i.test(d.alias??''))return 'earbuds';
    switch(d.type){
    case T.MOUSE:return 'mouse';
    case T.KEYBOARD:return 'keyboard';
    case T.HEADSET:case T.HEADPHONES:return 'headphones';
    case T.OTHER_AUDIO:case T.SPEAKERS:return 'speaker';
    case T.PHONE:case T.TABLET:return 'phone';
    case T.COMPUTER:return 'computer';
    case T.CAMERA:case T.VIDEO:return 'camera';
    case T.DISPLAY:return 'display';
    case T.JOYPAD:return 'controller';
    case T.PRINTER:case T.SCANNER:return 'printer';
    case T.WEARABLE:return 'watch';
    default:return 'bluetooth';
    }
}
export function title(d){
    return (d.alias||d.name||'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').trim()||'未知设备';
}
export function recognized(d){
    return paired(d)||!!(d.name&&d.name!==d.address&&kind(d)!=='bluetooth');
}
// Three subscriptions per open panel, regardless of how many devices are nearby.
class BatteryMonitor {
    constructor(){
        this.readings=new Map();
        this.bus=Gio.DBus.system;
        const subscribe=(iface,event,path,key,handler)=>this.bus.signal_subscribe(
            BLUEZ,iface,event,path,key,0,(_c,_s,p,_i,_e,args)=>handler(p,...args.recursiveUnpack()));
        const om='org.freedesktop.DBus.ObjectManager';
        this.ids=[
            subscribe(PROPS,'PropertiesChanged',null,BATTERY,(path,_type,props,invalid)=>{
                const item=this.readings.get(path);
                if('Percentage' in props)item?.set(props.Percentage);
                else if(invalid.includes('Percentage'))item?.fetch();
            }),
            subscribe(om,'InterfacesAdded','/',null,(_p,path,added)=>{
                if(BATTERY in added)this.readings.get(path)?.fetch();
            }),
            subscribe(om,'InterfacesRemoved','/',null,(_p,path,gone)=>{
                if(gone.includes(BATTERY))this.readings.get(path)?.set(null);
            }),
        ];
    }
    observe(device,root,changed){
        const path=device.get_object_path();
        let serial=0,percent=null;
        const render=()=>{
            const value=device.battery_type===Bluetooth.BatteryType.PERCENTAGE?device.battery_percentage:percent;
            changed(device.connected&&Number.isFinite(value)&&value>=0&&value<=100?Math.round(value):null);
        };
        const set=value=>{serial++;percent=value;render();};
        const fetch=()=>{
            set(null);
            if(!device.connected)return;
            const version=serial;
            call(this.bus,path,PROPS,'Get',new GLib.Variant('(ss)',[BATTERY,'Percentage'])).then(([v])=>{
                if(this.readings.get(path)===entry&&version===serial)set(v);
            }).catch(()=>{}); // Battery1 is optional.
        };
        const entry={set,fetch};
        this.readings.set(path,entry);
        device.connectObject('notify::battery-type',render,'notify::battery-percentage',render,
            'notify::battery-level',render,'notify::connected',fetch,root);
        root.connect('destroy',()=>{if(this.readings.get(path)===entry)this.readings.delete(path);});
        fetch();
    }
    destroy(){
        this.ids.forEach(id=>this.bus.signal_unsubscribe(id));
        this.readings.clear();
    }
}

export async function runAction(source,d,verb){
    if(!source.enabled||!source.controls||!source.devices.includes(d)||intent(d)!==verb)return false;
    if(verb==='配对'){
        // Only an explicit press on this row initiates pairing. Keep all PIN,
        // consent and trust decisions with the system's registered agent.
        await call(Gio.DBus.system,d.get_object_path(),DEVICE,'Pair',null,75000);
    }else{
        await source.client.connect_service(d.get_object_path(),verb==='连接',null);
    }
    return true;
}
export function intent(d){
    return d.connected?'断开连接':paired(d)?'连接':'配对';
}
