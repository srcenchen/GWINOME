// A folder only annotates the ordered pins. Search, jump lists, older shells
// and the application catalog always see ordinary desktop identifiers.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
export class PinGroups{
    constructor(pins){
        this.pins=pins;
        this.bridge=pins.bridge;
        this.queue=[];
        this.serial=0;
    }
    get settings(){return this.bridge.owner.shortcuts;}
    read(){
        const pins=this.pins.startList(),allowed=new Set(pins),index=new Map();
        const folders=this.settings.get_value('start-folders').deep_unpack();
        for(const [id,[name,items]] of Object.entries(folders)){
            if(!id.startsWith('folder:'))continue;
            const apps=[...new Set(items)].filter(k=>allowed.has(k)&&!index.has(k));
            if(apps.length<2)continue;
            const folder={id,apps,name};
            for(const k of apps)index.set(k,folder);
        }
        return [...new Set(pins.map(id=>index.get(id)??{id,apps:[id]}))];
    }
    display(byId){
        const list=[];
        for(const t of this.read()){
            const apps=t.apps.map(id=>byId.get(id)).filter(Boolean);
            if(!apps.length)continue;
            // Temporary catalog gaps must not destroy a folder or its name.
            list.push(t.apps.length===1?apps[0]:{...t,apps,get_id:()=>t.id,get_name:()=>t.name||'文件夹'});
        }
        return list;
    }
    edit(op){
        if(op.kind==='join')op.key='folder:'+GLib.uuid_string_random();
        this.queue.push(op);
        this.send();
    }
    send(){
        if(this.pending||!this.queue.length||this.bridge.stopped)return;
        const msg={type:'organize',op:this.queue.shift(),seq:++this.serial,tiles:this.read()};
        this.pending=msg;
        this.bridge.send(msg);
    }
    reset(){
        this.pending=null;this.queue=[];
    }
    receive({seq,result}){
        const msg=this.pending;
        if(!msg||seq!==msg.seq)return;
        this.pending=null;
        if(!result||JSON.stringify(msg.tiles)!==JSON.stringify(this.read())){
            // Ignore stale replies after a concurrent user or settings edit.
            this.send();return;
        }
        const s=Gio.Settings.new_full(this.settings.settings_schema,null,null);
        s.delay();
        if(s.set_strv('start-pins',result.pins)&&
            s.set_value('start-folders',new GLib.Variant('a{s(sas)}',result.folders))){
            this.saving=true;
            try{s.apply();}finally{this.saving=false;}
            this.changed(result.focus);
        }else s.revert();
        this.send();
    }
    changed(focus=null){
        if(this.saving)return;
        const bridge=this.bridge;
        bridge.owner.clearCache();
        bridge.menuDirty=true;
        bridge.refreshMenu(focus);
    }
}
