// Keep the same network identities, security classification and activation path
// as Shell. No SSIDs in logs, settings, subprocess arguments, or cached files.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import NM from 'gi://NM';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Shell 51 exposes a list; 50 keeps the network objects as Map keys.
// Always read the live collection so a removed network cannot be activated.
function networksOf(item) {
    if (Array.isArray(item._networks)) return item._networks;
    if (item._networkItems instanceof Map) return [...item._networkItems.keys()];
    return null;
}

export function sourceFor(sub) {
    const wifi=Main.panel.statusArea.quickSettings?._network?._wirelessToggle;
    if (!wifi || sub!==wifi.menu || !wifi._client || wifi._items?.size!==1 ||
        !Main.sessionMode.hasWindows || !Main.sessionMode.allowSettings) return null;
    // Retain the stock network menu's full ATK hierarchy for screen readers.
    const access=new Gio.Settings({schema_id:'org.gnome.desktop.a11y.applications'});
    if (access.get_boolean('screen-reader-enabled')) return null;
    const [item]=wifi._items.values();
    if (item.is_hotspot || !networksOf(item) ||
        typeof item._device?.request_scan_async!=='function' || (typeof wifi._toggleWirelessEnabled!=='function' && typeof wifi.activate!=='function')) return null;
    return new Wireless(wifi,item);
}

class Wireless {
    constructor(wifi,item) {
        this.wifi=wifi;
        this.item=item;
        this.device=item._device;
        this.client=wifi._client;
        this.settings=Shell.AppSystem.get_default().lookup_app('gnome-wifi-panel.desktop');
    }
    get present() {
        return this.wifi._items.size===1 && this.wifi._items.get(this.device)===this.item &&
            this.client===this.wifi._client && !this.item.is_hotspot && Main.sessionMode.hasWindows && Main.sessionMode.allowSettings;
    }
    get enabled() {
        return this.present && this.client.networking_enabled && this.client.wireless_enabled && this.client.wireless_hardware_enabled;
    }
    get mutable() {
        return this.present && this.wifi.reactive && this.client.networking_enabled && this.client.wireless_hardware_enabled;
    }
    get scanning() { return this.device.last_scan; }
    get networks() {
        if (!this.enabled) return [];
        return (networksOf(this.item)??[]).filter(n=>n.hasAccessPoints()).sort((a,b)=>Number(b.is_active)-Number(a.is_active)||a.compare(b));
    }
    watch(schedule,close,owner) {
        this.client.connectObject('notify::wireless-enabled',schedule,'notify::wireless-hardware-enabled',schedule,
            'notify::networking-enabled',schedule,'notify::connectivity',schedule,
            'device-added',schedule,'device-removed',schedule,owner);
        this.device.connectObject('access-point-added',schedule,'access-point-removed',schedule,
            'notify::last-scan',schedule,'notify::active-access-point',schedule,
            'notify::active-connection',schedule,'notify::available-connections',schedule,
            'state-changed',schedule,owner);
        this.wifi.connectObject('notify::reactive',schedule,owner);
        Main.sessionMode.connectObject('updated',close,owner);
    }
    status(n) {
        const security=n.secure?'安全':'开放';
        if (!n.is_active) return security;
        if (this.device.state===NM.DeviceState.DEACTIVATING) return '正在断开连接…';
        if (this.device.state!==NM.DeviceState.ACTIVATED) return '正在连接…';
        const noRoute=this.item.icon_name==='network-wireless-no-route-symbolic';
        return (noRoute?'无 Internet，':'已连接，')+security;
    }
    async toggle() {
        if (!this.mutable) return;
        if (typeof this.wifi._toggleWirelessEnabled==='function')
            await this.wifi._toggleWirelessEnabled();
        else
            this.wifi.activate();
    }
    async refresh() {
        if (this.mutable && this.enabled) await this.device.request_scan_async(null);
    }
    more() {
        if (Main.sessionMode.allowSettings) this.settings?.activate();
    }
    async action(n,wasActive,automatic) {
        if (!this.mutable || !this.enabled || !networksOf(this.item)?.includes(n) ||
            !n.hasAccessPoints() || n.is_active!==wasActive) return;
        if (wasActive) {
            const active=this.device.active_connection;
            if (!active || this.device.state===NM.DeviceState.DEACTIVATING) return;
            // Target this connection only. Never turn off Wi-Fi to disconnect.
            await new Promise((ok,fail)=>this.client.deactivate_connection_async(active,null,(c,r)=>{
                try {c.deactivate_connection_finish(r);ok();} catch (e) {fail(e);}
            }));
        } else if (automatic || n.hasConnections() || !n.canAutoconnect()) {
            // Includes the native 802.1X dialogue and saved profile handling.
            n.activate();
        } else {
            // A new, per-user profile only. Never rewrite an existing connection
            // or request secrets. NM's normal agent handles authentication.
            const setting=new NM.SettingConnection({autoconnect:false});
            setting.add_permission('user',GLib.get_user_name(),null);
            const connection=new NM.SimpleConnection();
            connection.add_setting(setting);
            const path=n._bestAp.get_path();
            await new Promise((ok,fail)=>this.client.add_and_activate_connection_async(
                connection,this.device,path,null,(c,r)=>{
                    try {c.add_and_activate_connection_finish(r);ok();} catch (e) {fail(e);}
                }));
        }
    }
}
