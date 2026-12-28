// Session-only, explicit opt-in. Never read PRIMARY or a pre-existing selection.
// No clipboard data is sent to the Rust layout process, logs, a file or the network.
import Gio from 'gi://Gio';
import St from 'gi://St';
import Meta from 'gi://Meta';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const clip=Meta.SelectionType.SELECTION_CLIPBOARD;
const textMimes=['text/plain;charset=utf-8','text/plain','UTF8_STRING'];
export function picture(bytes,mime){
    const b=bytes.get_data();
    if(b.length<24)return false;
    const v=new DataView(b.buffer,b.byteOffset,b.length);
    let w,h;
    if(mime==='image/png'&&v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a){
        w=v.getUint32(16); h=v.getUint32(20);
    }else if(mime==='image/gif'&&v.getUint32(0)===0x47494638){
        w=v.getUint16(6,true); h=v.getUint16(8,true);
    }
    return w>0&&h>0&&w<=8192&&h<=8192&&w*h<=12000000;
}
export function copyItem(item){
    const cb=St.Clipboard.get_default();
    if(item.bytes)cb.set_content(St.ClipboardType.CLIPBOARD,item.mime,item.bytes);
    else cb.set_text(St.ClipboardType.CLIPBOARD,item.text);
}
export class LocalHistory {
    constructor(changed){
        this.changed=changed;
        this.rows=[];
        this.counter=0;
        this.serial=0;
        this.selection=global.display.get_selection();
    }
    enable(){
        if(this.signal||Main.sessionMode.isLocked)return;
        this.signal=this.selection.connect('owner-changed',(_sel,type,src)=>{
            if(type!==clip)return;
            this.abort();
            if(!src||Main.sessionMode.isLocked||Main.sessionMode.isGreeter)return;
            try{
                const types=src.get_mimetypes();
                if(types.some(t=>/secret|sensitive|password|keepass|bitwarden|exclude|ignore|concealed|private|transient|copied-files|uri-list/i.test(t)))return;
                const mime=textMimes.find(t=>types.includes(t))??['image/png','image/gif'].find(t=>types.includes(t));
                if(mime)this.read(mime);
            }catch{/* Source disappeared during negotiation. */}
        });
        this.changed();
    }
    abort(){
        this.serial++;
        this.token?.cancel();
        this.token=null;
        if(this.expire)GLib.source_remove(this.expire);
        this.expire=0;
    }
    read(mime){
        const serial=this.serial,image=mime.startsWith('image/'),max=image?4*1024*1024:256*1024;
        const out=Gio.MemoryOutputStream.new_resizable();
        this.token=new Gio.Cancellable();
        this.expire=GLib.timeout_add(GLib.PRIORITY_DEFAULT,1800,()=>{
            this.expire=0;this.abort();return GLib.SOURCE_REMOVE;
        });
        this.selection.transfer_async(clip,mime,max+1,out,this.token,(sel,res)=>{
            try{
                if(!sel.transfer_finish(res)||serial!==this.serial||!this.signal||Main.sessionMode.isLocked)return;
                out.close(null);
                const bytes=out.steal_as_bytes();
                if(!bytes.get_size()||bytes.get_size()>max)return;
                if(image){
                    if(picture(bytes,mime))this.add({mime,bytes});
                }else{
                    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.get_data());
                    if(text.trim()&&!text.includes('\0'))this.add({text});
                }
            }catch{/* A cancelled transfer must not replace a newer one. */}
            finally{
                if(serial===this.serial)this.abort();
            }
        });
    }
    add(item){
        const same=this.rows.findIndex(v=>item.bytes?v.bytes?.equal(item.bytes):v.text===item.text);
        if(same===0)return;
        if(same>0)item=this.rows.splice(same,1)[0];
        while(this.rows.length>=25){
            const i=this.rows.findLastIndex(r=>!r.pinned);
            if(i<0)return;
            this.rows.splice(i,1);
        }
        item.id??=++this.counter;
        this.rows.unshift(item);
        this.changed();
    }
    pin(item){
        if(!item.pinned&&this.rows.filter(t=>t.pinned).length>=24)return;
        item.pinned=!item.pinned;this.changed();
    }
    remove(item){
        this.abort();
        this.rows=this.rows.filter(r=>item?r!==item:r.pinned);
        this.changed();
    }
    clear(){
        this.abort();this.rows=[];this.changed();
    }
    disable(){
        if(this.signal)this.selection.disconnect(this.signal);
        this.signal=0;this.clear();
    }
}
