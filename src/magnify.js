"use strict";
const useDockLayoutZoom=window.__DD_MACOS&&window.CSS?.supports('zoom','1.5');
let webKitUnzoomedRects;
function dockVisualRect(element){
 const rect=element.getBoundingClientRect();
 if(!useDockLayoutZoom)return rect;
 const zoomed=element.closest('.dock-hover-layout,.visual-stack .stack-entry > section.widget');
 const zoom=zoomed&&parseFloat(getComputedStyle(zoomed).zoom);
 if(!zoom||zoom===1)return rect;
 if(webKitUnzoomedRects===undefined){
  const probe=document.createElement('div');
  probe.style.cssText='position:absolute;visibility:hidden;pointer-events:none;width:10px;zoom:2';
  document.body.append(probe);
  webKitUnzoomedRects=probe.getBoundingClientRect().width<15;
  probe.remove();
 }
 // Older WebKit reports the rectangle in the zoomed element's CSS pixels.
 return webKitUnzoomedRects?new DOMRect(rect.x*zoom,rect.y*zoom,rect.width*zoom,rect.height*zoom):rect;
}
window.dockVisualRect=dockVisualRect;
window.installMagnify=function(invoke,settings){
 const mainApps=document.getElementById('apps'),dock=document.getElementById('dock');
 let apps=mainApps,inside=false,headroomReady=false,frame=0,leaveTimer=0,centers=[],lastX=0,epoch=0,native=Promise.resolve();
 let suspended=false,stackBounds=null;
 let widgetHover=null;
 let activatedItem=null;
 let pressedPointer=null;
 let scrollFrame=0,scrollPointer=null;
 let pointerX, pointerY;
 const menuButton=document.getElementById('dock-menu-button');
 const layoutProperties=['--widget-width','--widget-height','--widget-margins','--widget-x','--widget-y'];
 const enabled=(centered=false)=>!suspended&&settings()[centered?'center_pin_magnify':'hover_magnify']!==false;
 const launcherPinned=()=>!!apps.closest?.('.dock-center')&&!document.body?.classList.contains('secondary-display');
 const launcherEnabled=()=>enabled(launcherPinned());
 const reset=()=>{
  apps.querySelectorAll('.app').forEach(button=>{
   button.style.removeProperty('--app-scale');
   button.style.removeProperty('--app-offset');
  });
  apps.classList?.remove('launcher-magnifying','launcher-edge-fit');
 };
 const launcherViewport=()=>{
  const bounds=apps.getBoundingClientRect();
  const lane=(apps.closest?.('.dock-extension-view')||apps.closest?.('.dock-lane,.dock-center'))?.getBoundingClientRect();
  const outer=lane||dock.getBoundingClientRect?.()||bounds;
  const launcher=apps.closest?.('section.widget');
  if(!launcher&&!lane)return outer;
  const cut=launcher?.id==='w-apps'?parseFloat(launcher.style.getPropertyValue('--launcher-clip')):NaN;
  const clip=Number.isFinite(cut)?launcher.getBoundingClientRect().left+cut:Infinity;
  return {left:Math.max(bounds.left,outer.left),right:Math.min(bounds.right,outer.right,clip)};
 };
 const capture=()=>{
  const bounds=apps.getBoundingClientRect();
  const viewport=launcherViewport();
  const visibleLeft=Math.max(bounds.left,viewport.left);
  const visibleRight=Math.min(bounds.right,viewport.right);
  const left=bounds.left+apps.clientLeft-apps.scrollLeft;
  const previous=centers;
  centers=[...apps.querySelectorAll('.app')]
    .filter(button=>button.offsetWidth>0)
    .map(button=>({button,width:button.offsetWidth,x:left+button.offsetLeft+button.offsetWidth/2}))
    .filter(icon=>icon.x>=visibleLeft&&icon.x<visibleRight);
  const visible=new Set(centers.map(icon=>icon.button));
  for(const {button} of previous){
   if(visible.has(button))continue;
   button.style.removeProperty('--app-scale');
   button.style.removeProperty('--app-offset');
  }
 };
 const near=event=>[...apps.querySelectorAll('.app')].some(button=>{const r=button.getBoundingClientRect();return event.clientX>=r.left-10&&event.clientX<=r.right+10&&event.clientY>=r.top-10&&event.clientY<=r.bottom+10;});
 function clearWidgets(){
  if(!widgetHover)return;
  const {element,neighbors}=widgetHover;
  element.classList.remove('dock-hover-active','dock-hover-layout');
  element.style.removeProperty('--widget-scale');
  element.style.removeProperty('--widget-origin');
  for(const property of layoutProperties)element.style.removeProperty(property);
  for(const [neighbor] of neighbors){
   neighbor.classList.remove('dock-hover-shifted');
   neighbor.style.removeProperty('--widget-offset');
  }
  widgetHover=null;
 }
 function drawWidgetAtRenderSize(element,scale,origin){
  const base=element.getBoundingClientRect();
  const style=getComputedStyle(element);
  const margins=[style.marginTop,style.marginRight,style.marginBottom,style.marginLeft].map(value=>parseFloat(value)||0);
  if(style.position!=='absolute'&&style.position!=='fixed')margins[1]-=base.width*(scale-1);
  element.style.setProperty('--widget-width',base.width+'px');
  element.style.setProperty('--widget-height',base.height+'px');
  element.style.setProperty('--widget-margins',margins.map(value=>value/scale+'px').join(' '));
  element.classList.add('dock-hover-layout');
  const enlarged=dockVisualRect(element);
  const anchorY=settings().edge==='top'?base.top-enlarged.top:base.bottom-enlarged.bottom;
  element.style.setProperty('--widget-x',(base.left-origin*(scale-1)-enlarged.left)/scale+'px');
  element.style.setProperty('--widget-y',anchorY/scale+'px');
 }
 function drawWidget(){
  if(!widgetHover||!enabled(widgetHover.centered))return;
  const {element,scale,origin,neighbors}=widgetHover;
  element.style.setProperty('--widget-scale',scale);
  element.style.setProperty('--widget-origin',origin+'px');
  if(useDockLayoutZoom&&!element.classList.contains('dock-hover-layout'))drawWidgetAtRenderSize(element,scale,origin);
  element.classList.add('dock-hover-active');
  for(const [neighbor,offset] of neighbors){
   neighbor.style.setProperty('--widget-offset',offset+'px');
   neighbor.classList.add('dock-hover-shifted');
  }
 }
 function pointAtWidget(event,scrolling=false){
  const element=event.target?.closest('#dock section.widget:not(.launcher), #dock .dock-center > :is(button,[data-widget-control]), #dock-menu-button');
  if(!element)return false;
  const centered=element.parentElement?.classList.contains('dock-center');
  if(!enabled(centered))return false;
  clearTimeout(leaveTimer);
  if(widgetHover?.element===element)return true;
  if(inside)shrink(scrolling,scrolling);else clearWidgets();
  const compact=element.closest?.('#dock.has-compact-launcher');
  const fixed=element===menuButton||centered;
  const lane=element.closest('.dock-lane')||dock;
  const rect=element.getBoundingClientRect();
  const clippedLane=lane.classList?.contains("dock-lane-overflow");
  const area=centered||clippedLane?element.parentElement.getBoundingClientRect():
   fixed||compact?{left:0,right:document.documentElement.clientWidth}:lane.getBoundingClientRect();
  const width=rect.width;
  if(width<=0)return false;
  const left=rect.left;
  const right=left+width;
  if(clippedLane&&(left<area.left-1||right>area.right+1))return false;
  const anchor=settings().edge==='top'?rect.top:window.innerHeight-rect.bottom;
  const contentHeight=Math.max(rect.height,element.scrollHeight);
  const verticalLimit=(window.innerHeight-Math.max(0,anchor)-8)/contentHeight;
  const scale=Math.min(Math.max(1,Number(centered?settings().center_pin_scale:settings().hover_scale)||1.6),centered?1.6:2.2,(area.right-area.left)/width,Number.isFinite(verticalLimit)?verticalLimit:Infinity);
  if(!Number.isFinite(scale)||scale<=1)return false;
  const growth=width*(scale-1);
  const leftLimit=Math.min(growth,Math.max(0,left-area.left));
  const rightSpace=Math.max(0,area.right-right);
  const preferred=(event.clientX-left)*(scale-1);
  const leftGrowth=Math.min(leftLimit,Math.max(growth-rightSpace,preferred,0));
  const rightGrowth=growth-leftGrowth;
  const items=fixed?[]:[...lane.querySelectorAll(':scope > section.widget:not([hidden]):not([inert]), :scope > .divider')];
  const center=left+width/2;
  const neighbors=items.flatMap(item=>{
   if(item===element)return [];
   const box=item.getBoundingClientRect();
   return [[item,(box.left+box.right)/2<center?-leftGrowth:rightGrowth]];
  });
  const headroom=Math.ceil(Math.max(0,anchor)+contentHeight*scale+8);
  // A pinned item can grow inside its lane without reflowing other click targets.
  widgetHover={element,centered,scale,origin:leftGrowth/(scale-1),neighbors,left:left-leftGrowth,right:right+rightGrowth,headroom};
  resize(true).catch(()=>{});
  return true;
 }
 function resize(expanded){
  const token=++epoch;
  native=native.catch(()=>{}).then(async()=>{
   if(token!==epoch)return;
   if(stackBounds){await invoke("set_dock_hover",{expanded:true,stackOpen:true,launcherLeft:stackBounds.left,launcherRight:stackBounds.right,headroom:stackBounds.height,stackPanelHeight:stackBounds.panelHeight,stackPanelGap:stackBounds.gap});return;}
   const bounds=apps.getBoundingClientRect();
   let launcherLeft=bounds.left,launcherRight=bounds.right;
   if(expanded&&widgetHover){
    launcherLeft=widgetHover.left;launcherRight=widgetHover.right;
   }else if(expanded){
    capture();
    if(centers.length){
     const first=centers[0],last=centers.at(-1);
     launcherLeft=Math.max(bounds.left,first.x-first.width/2);
     launcherRight=Math.min(bounds.right,last.x+last.width/2);
    }
   }
   await invoke('set_dock_hover',{expanded,launcherLeft,launcherRight,centerPinned:widgetHover?.centered??launcherPinned(),headroom:expanded?widgetHover?.headroom:undefined});
   if(!expanded||token!==epoch||pressedPointer!==null)return;
   if(widgetHover)drawWidget();
   else if(inside){headroomReady=true;capture();draw();}
  });
  return native;
 }
 function draw(){
  frame=0;
  if(!inside||!headroomReady||!launcherEnabled()||!centers.length||pressedPointer!==null)return;
  const cfg=settings(),radius=Number(cfg.hover_range)||100;
  const pinned=launcherPinned();
  const peak=Math.max(1,Math.min(pinned?1.6:5,Number(pinned?cfg.center_pin_scale:cfg.hover_scale)||1.6));
  const weights=centers.map(icon=>{
    const distance=Math.abs(lastX-icon.x);
    return distance<radius?(Math.cos(distance/radius*Math.PI)+1)/2:0;
  });
  let first=weights.findIndex(weight=>weight>0);
  if(first<0){reset();return;}
  let last=weights.findLastIndex(weight=>weight>0);
  const viewport=launcherViewport();
  const clipped=!!apps.closest?.('.dock-lane,.dock-center');
  const edgePadding=clipped&&viewport.right-viewport.left>4?2:0;
  const leftLimit=viewport.left+edgePadding,rightLimit=viewport.right-edgePadding;
  const roomForGrowth=()=>rightLimit-leftLimit-
    (centers[last].x-centers[first].x+(centers[first].width+centers[last].width)/2);
  const focus=weights.indexOf(Math.max(...weights));
  const focusGrowth=centers[focus].width*weights[focus]*(peak-1);
  // A full row must still have room to enlarge the icon under the pointer.
  const minimumRoom=Math.min(focusGrowth,centers[focus].width*.25);
  while(first<last&&roomForGrowth()<minimumRoom){
    if(weights[first]<weights[last])weights[first++]=0;
    else weights[last--]=0;
  }
  const requested=centers.reduce((total,icon,index)=>total+icon.width*weights[index]*(peak-1),0);
  const room=Math.max(0,roomForGrowth());
  const ratio=requested?Math.min(1,room/requested):1;
  const icons=centers.map((icon,index)=>{
    const scale=Math.round((1+(peak-1)*weights[index]*ratio)*1000)/1000;
    return {...icon,scale,growth:icon.width*(scale-1)/2,offset:0};
  });
  for(let i=1;i<icons.length;i++){
    const previous=icons[i-1],current=icons[i];
    current.offset=previous.offset+previous.growth+current.growth;
  }
  // Keep the dock point under the pointer still while both sides fan out.
  const right=icons.findIndex(icon=>icon.x>=lastX);
  let anchorOffset=icons.at(-1).offset;
  if(right===0)anchorOffset=0;
  if(right>0){
    const a=icons[right-1],b=icons[right];
    const fraction=(lastX-a.x)/(b.x-a.x);
    anchorOffset=a.offset+(b.offset-a.offset)*fraction;
  }
  const expanded=icons.filter(icon=>icon.scale>1);
  if(!expanded.length){reset();return;}
  const edgeLeft=expanded[0],edgeRight=expanded.at(-1);
  const minShift=leftLimit-(edgeLeft.x+edgeLeft.offset-anchorOffset-edgeLeft.width*edgeLeft.scale/2);
  const maxShift=rightLimit-(edgeRight.x+edgeRight.offset-anchorOffset+edgeRight.width*edgeRight.scale/2);
  const edgeShift=Math.min(maxShift,Math.max(minShift,0));
  anchorOffset-=edgeShift;
  apps.classList?.toggle('launcher-edge-fit',clipped&&Math.abs(edgeShift)>.01);
  for(const {button,scale,offset} of icons){
    const zoom=scale.toFixed(3), shift=(offset-anchorOffset).toFixed(2)+'px';
    const style=button.style;
    if(style.getPropertyValue?.('--app-scale')!==zoom)style.setProperty('--app-scale',zoom);
    if(style.getPropertyValue?.('--app-offset')!==shift)style.setProperty('--app-offset',shift);
  }
  apps.classList?.add('launcher-magnifying');
 }
 function shrink(immediate=false,keepRegion=false){
  if(!keepRegion){cancelAnimationFrame(scrollFrame);scrollFrame=0;scrollPointer=null;}
  clearTimeout(leaveTimer);
  inside=false;headroomReady=false;cancelAnimationFrame(frame);frame=0;
  if(immediate)dock.classList?.add('dock-hover-reset');
  reset();clearWidgets();
  if(immediate){
   void dock.offsetWidth;
   dock.classList?.remove('dock-hover-reset');
  }
  if(!keepRegion)resize(false).catch(()=>{});
  else epoch++;
 }
 function move(event){
  if(pressedPointer!==null)return;
  // Moving an item under a stationary pointer can dispatch another mouse event.
  if(event.screenX===pointerX&&event.screenY===pointerY)return;
  pointerX=event.screenX;pointerY=event.screenY;
  if(scrollPointer)scrollPointer={clientX:event.clientX,clientY:event.clientY};
  if(activatedItem?.contains(event.target))return;
  activatedItem=null;
  track(event);
 }
 function track(event,scrolling=false){
  if(document.activeElement?.classList?.contains('dock-search-input'))return;
  const launcher=event.target?.closest('#apps,.launcher-continuation .apps');
  if(launcher&&launcher!==apps){
   if(inside||widgetHover)shrink(scrolling,scrolling);
   apps=launcher;
  }
  if(pointAtWidget(event,scrolling))return;
  if(launcherEnabled()&&apps.contains(event.target)&&near(event)){
   clearTimeout(leaveTimer);
   clearWidgets();
   lastX=event.clientX;
   if(!inside){inside=true;resize(true).catch(()=>{});}
   else if(scrolling){capture();draw();}
   else if(!frame)frame=requestAnimationFrame(draw);
  }else if(inside||widgetHover){
   clearTimeout(leaveTimer);
   if(scrolling)shrink(true,true);
   leaveTimer=setTimeout(shrink,100);
  }
 }
 function leave(){
  if(pressedPointer!==null)return;
  activatedItem=null;scrollPointer=null;clearTimeout(leaveTimer);leaveTimer=setTimeout(shrink,100);
 }
 function followScroll(event){
  if(event)scrollPointer={clientX:event.clientX,clientY:event.clientY};
  if(!scrollPointer||scrollFrame||suspended||pressedPointer!==null)return;
  scrollFrame=requestAnimationFrame(()=>{
   scrollFrame=0;
   if(!scrollPointer)return;
   const {clientX,clientY}=scrollPointer;
   const height=parseFloat(document.documentElement.style.getPropertyValue('--base-height'));
   const y=settings().edge==='top'?Math.min(clientY,height-4):Math.max(clientY,window.innerHeight-height+4);
   const target=document.elementFromPoint(clientX,y);
   track({target,clientX,clientY:y},true);
  });
 }
 dock.addEventListener('mousemove',move);
 dock.addEventListener('mouseleave',leave);
 dock.addEventListener('pointerdown',event=>{
  if(event.button!==0||!event.target?.closest('.app,.dock-center > :is(button,[data-widget-control],section.widget)'))return;
  pressedPointer=event.pointerId;
  clearTimeout(leaveTimer);
 },true);
 const releasePointer=event=>{
  if(event.pointerId!==pressedPointer)return;
  pressedPointer=null;
  leaveTimer=setTimeout(shrink,100);
 };
 window.addEventListener('pointerup',releasePointer,true);
 window.addEventListener('pointercancel',releasePointer,true);
 const collapseAfterActivation=event=>{
  activatedItem=event.target?.closest('.app,section.widget');
  setTimeout(()=>{if(inside||widgetHover)shrink();},0);
 };
 dock.addEventListener('click',collapseAfterActivation,true);
 dock.addEventListener('contextmenu',collapseAfterActivation,true);
 window.addEventListener('blur',()=>{pressedPointer=null;if(inside||widgetHover)shrink(true);});
 dock.addEventListener('scroll',()=>followScroll(),{capture:true,passive:true});
 menuButton?.addEventListener('mousemove',move);
 menuButton?.addEventListener('mouseleave',leave);
 function refresh(){const s=settings();document.documentElement.style.setProperty('--base-height',(Math.max(s.height||56,(s.icon_size||40)+12,44)+Math.min(64,s.padding_top||0)+Math.min(64,s.padding_bottom||0))+'px');shrink();}
 refresh();return {stackRegion(bounds){stackBounds=bounds;resize(!!bounds).catch(()=>{});},refreshSettings:refresh,collapse:()=>{if(inside||widgetHover)shrink();},scroll:followScroll,pause(){suspended=true;shrink();},resume(){suspended=false;}};
};
