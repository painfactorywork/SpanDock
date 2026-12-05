"use strict";

(function(root){
  function fitStack(items, limits, chrome, controls){
    const widest=Math.max(1,chrome.width,...items.map(item=>item.width));
    const height=items.reduce((sum,item)=>sum+item.height,0);
    const width=Math.min(limits.width,Math.max(220,Math.ceil(widest*1.55)+24));
    const gaps=Math.max(0,items.length+controls-1);
    const room=Math.max(1,limits.height-chrome.height);
    const gap=Math.min(8,room/Math.max(1,gaps*3));
    const scale=Math.min(1,Math.max(1,width-22)/widest,Math.max(1,room-gaps*gap)/Math.max(1,height));
    return {width,gap,scale};
  }

  if(typeof module==="object"&&module.exports)module.exports={fitStack};
  else root.DDStackLayout={fitStack};
})(globalThis);
