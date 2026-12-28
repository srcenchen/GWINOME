// Port of FluentDE crates/shell/src/menu/{start.rs,../menu.rs}.
// All inputs and results are logical pixels. Do not measure the content to
// position Start: the results, number of pins and loaded fonts are mutable.
export function startMetrics(area,scale,layout){
    const width=Math.min(640,Math.floor(area.width/scale)-24);
    const height=Math.min(724,Math.floor(area.height/scale)-24);
    const columns=width>=580?6:width>=504?5:4;
    const rows=height>=462?3:height>=378?2:1;
    const pins=layout===1&&height>=546?4:layout===2?Math.min(rows,2):rows;
    const pitch=Math.max(64,Math.min(84,Math.floor((height-204)/pins)));
    // The extra-pins layout can still fit two full rows of recommendations
    // at 724 DIP. The 44 DIP heading starts just after the last pinned tile.
    const reserve=pins===4?612:530-(3-pins)*84;
    // On a 720p desktop, retain the More link in the four-row mode by
    // reclaiming 24 DIP of footer whitespace. Never cut a tile or a row.
    const compact=pins===4&&height>=reserve+56-24&&height<reserve+56;
    const recommended=compact?1:Math.max(0,Math.min(layout===2?4:3,Math.floor((height-reserve)/56)));
    const first=height-64-(compact?8:32)-recommended*56;
    return {width,height,columns,rows:pins,pitch,recs:recommended*2,
        recommendationTop:first-44,scrollHeight:height-140-64};
}
