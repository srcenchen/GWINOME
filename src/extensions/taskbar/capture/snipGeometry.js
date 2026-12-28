// Stage-space geometry shared by the interactive overlay and the PNG
// encoder. Do not ask the Rust helper for pointer-by-pointer updates.
const clamp=(n,l,h)=>Math.max(l,Math.min(h,n));

export function editorLocation(plans,preferred,box) {
    const [x,y,w,h]=box;
    // Use the output containing most of the selection. Crossing a seam
    // should never split the toolbar between two displays.
    let plan=preferred, max=0;
    for(const candidate of [preferred,...plans]){
        const [l,t,mw,mh]=candidate.bounds;
        const area=Math.max(0,Math.min(l+mw,x+w)-Math.max(l,x))*
                   Math.max(0,Math.min(t+mh,y+h)-Math.max(t,y));
        if(area>max){max=area;plan=candidate;}
    }
    const [l,t,mw,mh]=plan.bounds,f=plan.scale;
    const width=plan.editor.width*f,height=plan.editor.height*f;
    const gap=8*f,margin=6*f;
    const cx=(Math.max(l,x)+Math.min(x+w,l+mw))/2;
    const left=clamp(Math.round(cx-width/2),l+margin,l+mw-width-margin);
    const below=y+h+gap,above=y-gap-height;
    let top=below;
    if(below+height>t+mh-margin)
        top=above>=t+margin?above:Math.min(y+h,t+mh)-height-gap;
    return {plan,rect:[left,clamp(top,t+margin,t+mh-height-margin),width,height]};
}

export function shapeEnd(start,point,tool,box,shift){
    const [x,y]=start,[l,t,w,h]=box;
    let [u,v]=point;
    u=clamp(u,l,l+w);v=clamp(v,t,t+h);
    if(shift){
        const dx=u-x,dy=v-y;
        if(tool==='line'||tool==='arrow'){
            if(Math.abs(dy)<Math.abs(dx)*Math.tan(Math.PI/8))v=y;
            else if(Math.abs(dx)<Math.abs(dy)*Math.tan(Math.PI/8))u=x;
            else {
                const n=Math.min(Math.abs(dx),Math.abs(dy));
                u=x+Math.sign(dx)*n;v=y+Math.sign(dy)*n;
            }
        }else if(['rectangle','ellipse','mosaic'].includes(tool)){
            const n=Math.min(Math.abs(dx),Math.abs(dy));
            u=x+Math.sign(dx)*n;v=y+Math.sign(dy)*n;
        }
    }
    return [u,v];
}

export function boundsOf([[x,y],[u,v]]){
    return [Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)];
}

export function pathOf({tool,points},unit){
    if(points.length<2)return points;
    const [[x,y],[u,v]]=points;
    switch(tool){
    case 'rectangle':
        return [[x,y],[u,y],[u,v],[x,v],[x,y]];
    case 'ellipse':{
        const cx=(x+u)/2,cy=(y+v)/2,rx=(u-x)/2,ry=(v-y)/2;
        const n=clamp(4*Math.ceil(Math.sqrt(Math.max(Math.abs(rx),Math.abs(ry)))),24,192);
        const poly=Array.from({length:n},(_,i)=>{
            const angle=i*2*Math.PI/n;
            // Keep path headers bounded even for a page of large ellipses.
            return [Math.round((cx+rx*Math.cos(angle))*100)/100,
                    Math.round((cy+ry*Math.sin(angle))*100)/100];
        });
        return [...poly,poly[0]];
    }
    case 'arrow':{
        const dx=u-x,dy=v-y,len=Math.hypot(dx,dy);
        if(!len)return points;
        const ratio=Math.min(16*unit/len,.42);
        const wing=k=>[u-dx*ratio+k*dy*ratio*.52,v-dy*ratio-k*dx*ratio*.52];
        return [[x,y],[u,v],wing(-1),[u,v],wing(1)];
    }
    default:return points;
    }
}
