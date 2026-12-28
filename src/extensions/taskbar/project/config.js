// Projection plans only carry indices and modes. Connector names, display
// properties and the current configuration serial stay with the compositor.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
const name='org.gnome.Mutter.DisplayConfig',path='/org/gnome/Mutter/DisplayConfig';
const planner=Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('winbar-project').get_path();
const flag=Gio.SubprocessFlags;
const variant=(kind,v)=>new GLib.Variant(kind,v);
let remembered=null;

function call(method,params,cancel,iface=name){
    return new Promise((resolve,reject)=>{
        Gio.DBus.session.call(name,path,iface,method,params,null,Gio.DBusCallFlags.NONE,2800,cancel,(bus,res)=>{
            try{resolve(bus.call_finish(res).recursiveUnpack());}catch(e){reject(e);}
        });
    });
}
function solve(request,cancel){
    return new Promise((resolve,reject)=>{
        const child=Gio.Subprocess.new([planner],flag.STDIN_PIPE|flag.STDOUT_PIPE|flag.STDERR_SILENCE);
        let timer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,1400,()=>{
            timer=0;child.force_exit();reject(new Error('Projection planner timeout'));return GLib.SOURCE_REMOVE;
        });
        child.communicate_utf8_async(JSON.stringify(request),cancel,(p,r)=>{
            if(timer)GLib.source_remove(timer);
            try{
                const [,out]=p.communicate_utf8_finish(r);
                if(!p.get_successful())throw new Error('Projection planner failed');
                resolve(JSON.parse(out));
            }catch(e){reject(e);}
        });
    });
}
export async function inspect(cancel){
    const [[serial,raw,rows,props],[permission]]=await Promise.all([
        call('GetCurrentState',null,cancel),
        call('Get',variant('(ss)',[name,'ApplyMonitorsConfigAllowed']),cancel,'org.freedesktop.DBus.Properties')
    ]);
    const closed=global.backend.is_lid_closed?.()??false;
    const ports=raw.filter(p=>!p[2]['is-for-lease']&&!(closed&&p[2]['is-builtin']))
        .sort((a,b)=>a[0][0].localeCompare(b[0][0]));
    const index=c=>ports.findIndex(p=>p[0][0]===c[0]);
    const outputs=ports.map(p=>p[1].map(m=>[...m.slice(0,6),!!m[6]['is-current'],!!m[6]['is-preferred'],!!m[6]['is-interlaced']]));
    const live=rows.map(r=>[...r.slice(0,5),r[5].map(index)]);
    if(!ports.length||!rows.length||live.some(r=>r[5].some(id=>id<0)))throw new Error('No eligible outputs');
    // Retain the original placement across temporary single/clone modes and
    // panel rebuilds. Never re-use it for a different set of connectors.
    const key=JSON.stringify([ports.map(p=>[p[0][0],p[0][1],p[0][2]]),props['layout-mode']]);
    if(remembered?.key!==key)remembered={key};
    const full=rows.length===ports.length&&rows.every(r=>r[5].length===1);
    const builtin=ports.findIndex(p=>p[2]['is-builtin']);
    const primary=builtin>=0?builtin:(full?live.find(r=>r[4])?.[5][0]:remembered.primary)??0;
    remembered.primary=primary;
    if(full&&ports.length>1){
        const saved=live.map(r=>[...r.slice(0,5),r[5].map(id=>[id,outputs[id].find(m=>m[6])?.[0]])]);
        if(saved.every(r=>r[5][0][1]))remembered.saved=saved;
    }
    const allowed=permission===true;
    const info=await solve({outputs,live,allowed,primary,saved:remembered.saved,
        global:props['global-scale-required']===true,physical:props['layout-mode']===2,
        mirror:props['supports-mirroring']!==false},cancel);
    if(!info||!Array.isArray(info.plans)||info.plans.length!==4)throw new Error('Cannot compute display layout');
    const options={};
    if(props['supports-changing-layout-mode']&&props['layout-mode'])
        options['layout-mode']=variant('u',props['layout-mode']);
    const convert=target=>target.map(([x,y,s,t,first,pairs])=>[x,y,s,t,first,pairs.map(([i,m])=>{
        const [spec,modes,details]=ports[i];
        if(!modes.some(d=>d[0]===m))throw new Error('Invalid mode');
        const extra={};
        if(details['is-underscanning']!==undefined)extra.underscanning=variant('b',details['is-underscanning']);
        if(details['color-mode']!==undefined)extra['color-mode']=variant('u',details['color-mode']);
        if(details['rgb-range']!==undefined)extra['rgb-range']=variant('u',details['rgb-range']);
        return [spec[0],m,extra];
    })]);
    // Verify a proposed layout with the same serial. Only a subsequent
    // explicit activation may request the native confirm/timeout flow.
    const change=(i,method,token)=>{
        if(!allowed||i===info.selected||!info.plans[i])throw new Error('No change available');
        const msg=variant('(uua(iiduba(ssa{sv}))a{sv})',[serial,method,convert(info.plans[i]),options]);
        return call('ApplyMonitorsConfig',msg,token);
    };
    return {...info,allowed,verify:i=>change(i,0,cancel),apply:i=>{
        if(cancel.is_cancelled()||Main.sessionMode.isLocked||Main.sessionMode.isGreeter)
            throw new Error('Session changed');
        return change(i,2,null);
    }};
}
