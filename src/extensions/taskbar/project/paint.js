// Draw two independent displays on a 34 × 16 logical grid.
import St from 'gi://St';
import Cairo from 'cairo';
function outline(c,x,y,w,h){
    const r=1.55;
    c.newSubPath();
    for(const [i,j,a] of [[x+w-r,y+r,-1],[x+w-r,y+h-r,0],[x+r,y+h-r,1],[x+r,y+r,2]])
        c.arc(i,j,r,a*Math.PI*.5,(a+1)*Math.PI*.5);
    c.closePath();
    c.stroke();
}
export function symbol(mode,f){
    const a=new St.DrawingArea({width:34*f,height:16*f,reactive:false});
    a.connect('repaint',w=>{
        const c=w.get_context();
        try{
            c.scale(f,f);c.setLineCap(Cairo.LineCap.ROUND);c.setLineJoin(Cairo.LineJoin.ROUND);
            c.setLineWidth(1);
            const tone=on=>c.setSourceRGBA(.1,.1,.1,on?1:.38);
            const path=(x,y,X,Y)=>{c.moveTo(x,y);c.lineTo(X,Y);c.stroke();};
            tone(mode!==3);outline(c,1.5,3.5,13,8);path(.5,13.5,15.5,13.5);
            if(mode!==3){c.arc(14.6,11.5,6,Math.PI,Math.PI*1.5);c.stroke();}
            tone(mode!==0);outline(c,18.5,.5,15,11);
            if(mode===1||mode===3){c.arc(33.4,11.5,7,Math.PI,Math.PI*1.5);c.stroke();}
            if(mode===2){c.arc(18.5,11.5,7,Math.PI*1.5,2*Math.PI);c.stroke();}
        }finally{c.$dispose();}
    });
    return a;
}
