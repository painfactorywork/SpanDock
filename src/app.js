"use strict";
(async function startDock() {

const visualRect=window.dockVisualRect ?? (element=>element.getBoundingClientRect());

// Tauri v2 global bridge (enabled via withGlobalTauri in tauri.conf.json).
const TAURI = window.__TAURI__ || {};
const invoke = TAURI.core ? (name,args)=>{
  if ((name.startsWith("open_") || name==="toggle_tray_popup") && Number.isFinite(args?.x) && extensionView) {
    const {left,right} = extensionView.getBoundingClientRect();
    args = {...args,x:Math.max(left,Math.min(right-1,args.x))};
  }
  const request = TAURI.core.invoke(name,args);
  if(name.startsWith("open_")||name==="toggle_tray_popup")window.magnifyController?.collapse();
  return request;
}:async()=>{};
window.ddPrompt = (message, initial = "") => invoke("open_prompt", {message, initial});
if(TAURI.core){
  let notices=Promise.resolve();
  window.alert=message=>{
    notices=notices.then(()=>invoke("open_prompt",{message:String(message).slice(0,2000),notice:true}))
      .catch(error=>console.warn("DualDock could not show its notice",error));
  };
}
function openAIUsage(element) {
  const box=visualRect(element);
  return invoke("open_ai_usage",{x:box.left+box.width/2,y:box.top+box.height/2});
}
const secondaryWidgets = (window.__DD_SAFE_MODE || window.__DD_MACOS) ? ["w-apps", "w-clock"] : ["w-apps", "w-clock", "w-tray"];
const secondaryDisplay = window.__DD_SECONDARY === true || new URLSearchParams(location.search).get("secondary") === "1";
const secondaryMonitor = secondaryDisplay || window.__DD_SECONDARY_MONITOR === true;
const hasSecondaryDock = window.__DD_HAS_SECONDARY_DOCK !== false;
const isSecondaryPlacement = placement => placement === "secondary" || placement === "secondary-left";
const localLauncherOnly = settings => !window.__DD_MACOS && !activeDockLayout && secondaryDisplay && !isSecondaryPlacement(settings.widget_display?.["w-apps"]);
document.body.classList.toggle("secondary-display", secondaryDisplay);
document.body.classList.toggle("macos-dock", Boolean(window.__DD_MACOS));
const loadIcon = window.createIconLoader(invoke, {maxEntries:secondaryDisplay?64:128});

const initialSettings = window.__DD_INITIAL_SETTINGS ?? (await invoke("get_settings").catch(() => ({})) || {});
const dockScreens = window.__DD_DOCK_SCREENS || [];
const extendedDock = initialSettings.secondary_display_mode === "extend" && dockScreens.length > 1;
const dockScreenIndex = window.__DD_DOCK_SCREEN_INDEX ?? 0;
const layoutKeyForScreen=screenIndex=>"spandock.docks.v1."+screenIndex;
const dockLayoutsKey=layoutKeyForScreen(dockScreenIndex);
function readDockLayouts(key=dockLayoutsKey){
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved?.layouts))return saved;
  }catch{}
  return {active:null,layouts:[]};
}
let dockLayouts=readDockLayouts();
let activeDockLayout=dockLayouts.layouts.find(layout=>layout.id===dockLayouts.active)||null;
let sharedDockSettings=initialSettings;
function persistDockLayouts(){
  localStorage.setItem(dockLayoutsKey,JSON.stringify(dockLayouts));
}
const extensionView = extendedDock ? Object.assign(document.createElement("div"), {className:"dock-extension-view"}) : null;
const extensionRail = extendedDock ? Object.assign(document.createElement("div"), {className:"dock-lane dock-extension-rail"}) : null;
const extensionChannel = extendedDock ? new BroadcastChannel("dualdock-extension-" + (window.__DD_DOCK_GENERATION ?? 0)) : null;
const extensionReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let extensionLayout;
let extensionMove = {from:0,to:0,startedAt:0};
let extensionFrame = 0;
if (extendedDock) {
  extensionView.append(extensionRail);
  document.getElementById("dock").append(extensionView);
  extensionChannel.onmessage = ({data}) => {
    if (!data || !Number.isFinite(data.from) || !Number.isFinite(data.to) ||
        !Number.isFinite(data.startedAt) || data.startedAt < extensionMove.startedAt) return;
    extensionMove = data;
    if (extensionLayout && !extensionFrame) extensionFrame = requestAnimationFrame(drawExtension);
  };
}
const initialHidden = new Set(initialSettings.hidden_widgets || []);
document.querySelectorAll("#dock > section.widget").forEach(widget => {
  widget.hidden = secondaryDisplay ? !secondaryWidgets.includes(widget.id) : initialHidden.has(widget.id) && widget.id !== "w-settings";
  if (extendedDock) widget.inert = true;
});
const jobs = [];
const dockLayoutNodes=["dock-lane dock-lane-start","dock-center","dock-lane dock-lane-end"]
  .map(className=>Object.assign(document.createElement("div"),{className}));
const [leftDockLane,centerDockLane,rightDockLane]=dockLayoutNodes;
let launcherContinuation=null;
let splitLauncher=null;
let launcherCut=0;
let launcherCopyFrame=0;
const launcherObserver=new MutationObserver(()=>{
  if(launcherCopyFrame)return;
  launcherCopyFrame=requestAnimationFrame(()=>{
    launcherCopyFrame=0;
    copyLauncherContinuation();
  });
});

function launcherCutAt(tile,available){
  if(tile.id!=="w-apps")return 0;
  const apps=tile.querySelector(".apps");
  if(!apps)return 0;
  const buttons=[...apps.children].filter(button=>button.offsetWidth);
  const origin=apps.offsetLeft-apps.scrollLeft;
  let cut=0;
  for(let i=1;i<buttons.length;i++){
    const previous=buttons[i-1],next=buttons[i];
    const previousEnd=origin+previous.offsetLeft+previous.offsetWidth;
    const nextStart=origin+next.offsetLeft;
    if(previousEnd>available)break;
    if(previousEnd>0&&nextStart<tile.offsetWidth)cut=Math.min(nextStart,available);
  }
  return cut;
}

function copyLauncherContinuation(){
  if(!splitLauncher)return;
  const originalApps=splitLauncher.querySelector(".apps");
  const clone=splitLauncher.cloneNode(true);
  clone.classList.add("launcher-continuation");
  clone.style.removeProperty("--launcher-clip");
  clone.classList.remove("dock-hover-active","dock-hover-shifted");
  clone.setAttribute("aria-hidden","true");
  const originals=[splitLauncher,...splitLauncher.querySelectorAll("*")];
  const sources=new WeakMap();
  [clone,...clone.querySelectorAll("*")].forEach((node,index)=>{
    sources.set(node,originals[index]);
    node.removeAttribute("id");
    if(node.matches("button,a,input,[tabindex]"))node.tabIndex=-1;
    node.style?.removeProperty("--app-scale");
    node.style?.removeProperty("--app-offset");
  });
  for(const type of ["click","contextmenu"])clone.addEventListener(type,event=>{
    const target=sources.get(event.target);
    if(!target?.isConnected)return;
    event.preventDefault();event.stopPropagation();
    target.dispatchEvent(new MouseEvent(type,{
      bubbles:true,cancelable:true,clientX:event.clientX,clientY:event.clientY,button:event.button,
    }));
  });
  if(launcherContinuation?.parentNode===rightDockLane)launcherContinuation.replaceWith(clone);
  else rightDockLane.append(clone);
  launcherContinuation=clone;
  syncLauncherContinuation(originalApps);
}

function syncLauncherContinuation(originalApps){
  if(!launcherContinuation)return;
  launcherContinuation.style.width=splitLauncher.offsetWidth+"px";
  launcherContinuation.style.setProperty("--dock-flow-x",-launcherCut+"px");
  launcherContinuation.querySelector(".apps").scrollLeft=originalApps.scrollLeft;
}

function showLauncherContinuation(tile,cut){
  launcherCut=cut;
  const sourceChanged=tile!==splitLauncher;
  if(sourceChanged){
    splitLauncher?.style.removeProperty("--launcher-clip");
    launcherObserver.disconnect();
    cancelAnimationFrame(launcherCopyFrame);
    launcherCopyFrame=0;
    splitLauncher=tile;
    if(!tile){launcherContinuation?.remove();launcherContinuation=null;return;}
    launcherObserver.observe(tile,{subtree:true,childList:true,attributes:true,attributeFilter:["src","class","title","aria-label"]});
  }
  if(!tile)return;
  tile.style.setProperty("--launcher-clip",cut+"px");
  if(sourceChanged)copyLauncherContinuation();
  else syncLauncherContinuation(tile.querySelector(".apps"));
}

let visualStack=null;
let centerControls=[];
let dockFlow=null;
let dockFlowX=0;
const flowSizeObserver=new ResizeObserver(()=>drawDockFlow());
const stackSizeObserver=new ResizeObserver(()=>positionVisualStack());
const defaultDockOrder=new Set();
const dockWidgets=dock=>[...dock.querySelectorAll("section.widget:not(.launcher-continuation,.stack-placeholder)")];
function restoreCenterControl(){
  for(const {button,placeholder} of centerControls){
    if(placeholder.isConnected)placeholder.replaceWith(button);
    else button.remove();
  }
  centerControls=[];
}
const readCenterPins=settings=>settings.center_pins?.length?settings.center_pins:
  settings.center_widget?[{widget:settings.center_widget,control:settings.center_control||null}]:[];
function centerControlKey(button){
  if(button?.dataset.path)return "app:"+button.dataset.path;
  if(button?.dataset.ms)return "quick:"+button.dataset.ms;
  if(button?.dataset.trayKey)return "tray:"+button.dataset.trayKey;
  if(button?.dataset.centerControl)return "control:"+button.dataset.centerControl;
  if(button?.id)return "id:"+button.id;
  return null;
}
function placeCenterPin(dock,widgets,pins){
  const centerItems=[];
  for(const {widget,control} of pins){
    if(widget==="dock-menu-button"&&!dockMenuButton.hidden){
      const placeholder=document.createComment("dock menu");
      dockMenuButton.replaceWith(placeholder);
      centerControls.push({button:dockMenuButton,placeholder,owner:dockMenuButton,key:"id:dock-menu-button"});
      centerItems.push(dockMenuButton);
      continue;
    }
    const owner=widgets.find(tile=>tile.id===widget&&!tile.hidden);
    if(!owner)continue;
    const button=control&&[...owner.querySelectorAll("button,[data-widget-control]")].find(button=>centerControlKey(button)===control);
    const item=control?button:owner;
    if(!item||centerItems.includes(item))continue;
    if(button){
      const placeholder=document.createComment("center control");
      button.replaceWith(placeholder);
      centerControls.push({button,placeholder,owner,key:control});
    }
    centerItems.push(item);
  }
  const placements=latestSettings.widget_display||{};
  const launcher=widgets.find(tile=>tile.id==="w-apps"&&!tile.hidden);
  const compact=secondaryDisplay;
  if(compact&&launcher&&!centerItems.includes(launcher))centerItems.unshift(launcher);
  dock.classList.toggle("has-compact-launcher",compact);
  dock.classList.toggle("has-center-pin",centerItems.length>0);
  flowSizeObserver.disconnect();
  showLauncherContinuation(null,0);
  if(!centerItems.length&&!compact){dockFlow=null;dockFlowX=0;return;}
  const key=JSON.stringify(pins);
  if(dockFlow?.key!==key)dockFlowX=0;
  const remaining=widgets.filter(tile=>!centerItems.includes(tile));
  centerDockLane.append(...centerItems);
  if(compact){
    leftDockLane.append(...remaining.filter(tile=>placements[tile.id]==="secondary-left"));
    rightDockLane.append(...remaining.filter(tile=>placements[tile.id]!=="secondary-left"));
  }else{
    leftDockLane.append(...remaining);
  }
  dock.querySelectorAll(":scope > .divider").forEach(divider=>divider.remove());
  dock.append(...dockLayoutNodes);
  dockFlow={dock,key,tiles:remaining,compact};
  for(const element of [...dockLayoutNodes,...remaining,...centerItems])flowSizeObserver.observe(element);
  drawDockFlow();
}
function centerSecondaryApps(dock){
  const apps=document.getElementById("apps");
  const appStyle=getComputedStyle(apps);
  const gap=parseFloat(appStyle.columnGap)||0;
  const basePadding=parseFloat(appStyle.getPropertyValue("--secondary-launcher-padding"));
  const widths=[...apps.children].map(button=>button.offsetWidth).filter(Boolean);
  const iconsWidth=widths.reduce((total,width)=>total+width,0)+Math.max(0,widths.length-1)*gap;
  const dockBounds=dock.getBoundingClientRect();
  const bounds=apps.getBoundingClientRect();
  // Use the unshifted padding so repeated measurements give the same result.
  const inset=dockBounds.left+dockBounds.right-bounds.left-bounds.right;
  const maxInset=Math.max(0,apps.clientWidth-iconsWidth-2*basePadding);
  apps.style.setProperty("--secondary-launcher-inset",Math.max(-maxInset,Math.min(inset,maxInset))+"px");
}

function updateCompactLaneOverflow(lane){
  const gap=parseFloat(getComputedStyle(lane).columnGap)||0;
  const widths=[...lane.children].map(item=>item.offsetWidth).filter(Boolean);
  const width=widths.reduce((sum,item)=>sum+item,0)+Math.max(0,widths.length-1)*gap;
  lane.classList.toggle("dock-lane-overflow",width>lane.clientWidth+1);
}
function drawDockFlow(){
  if(!dockFlow)return;
  const {dock,tiles}=dockFlow;
  if(dockFlow.compact){
    for(const lane of dockLayoutNodes)updateCompactLaneOverflow(lane);
    if(centerDockLane.contains(document.getElementById("w-apps")))centerSecondaryApps(dock);
    return;
  }
  const gap=parseFloat(getComputedStyle(dock).columnGap)||0;
  const boundary=leftDockLane.clientWidth;
  const rightWidth=rightDockLane.clientWidth;
  dock.style.setProperty("--dock-lane-width",Math.min(boundary,rightWidth)+"px");
  const stackHomes=new Map(visualStack?.widgets.map(entry=>[entry.tile,entry]));
  const items=[];
  for(const tile of tiles){
    const home=stackHomes.get(tile);
    if(home?home.hidden:tile.hidden)continue;
    const slot=home?.marker||tile;
    items.push({tile,slot,width:slot.offsetWidth});
  }
  const total=items.reduce((sum,item)=>sum+item.width+gap,0)-gap;
  const limit=Math.max(0,total-boundary-rightWidth);
  dockFlow.limit=limit;
  dockFlowX=Math.max(0,Math.min(dockFlowX,limit));

  let offset=-dockFlowX;
  for(const item of items){
    item.x=offset;
    offset+=item.width+gap;
  }
  let split=items.findIndex(item=>item.x>=boundary);
  if(split<0)split=items.length;
  let leftShift=0,rightShift=0,cut=0;
  const crossing=items[split-1];
  if(crossing&&crossing.x+crossing.width>boundary){
    const before=boundary-crossing.x;
    const after=crossing.width-before;
    const rightFits=offset-gap-crossing.x<=rightWidth;
    const atStart=dockFlowX===0;
    const atEnd=dockFlowX===limit;
    const moveRight=atEnd?rightFits:atStart||before<after;
    cut=crossing.slot===crossing.tile?launcherCutAt(crossing.tile,before):0;
    if(cut){
      rightShift=before-cut;
    }else if(moveRight){
      split--;
      // Pack toward the pinned area only as far as content already offscreen allows.
      leftShift=split?Math.min(before+gap,dockFlowX):0;
      rightShift=before;
    }else{
      // Keep the leading widget inside the left lane at scroll origin.
      leftShift=atStart?0:-after;
      rightShift=-after-gap;
    }
  }

  // Repack both sides at the seam so the whole widget changes lanes together.
  items.forEach(({tile,slot,x},index)=>{
    const onLeft=index<split;
    const lane=onLeft?leftDockLane:rightDockLane;
    const offset=(onLeft?x+leftShift:x-boundary+rightShift)+"px";
    if(slot===tile)tile.style.setProperty("--dock-flow-x",offset);
    else slot.style.left=offset;
    if(slot.parentNode!==lane)lane.append(slot);
  });
  showLauncherContinuation(cut?crossing.tile:null,cut);
}
const appOrderKey="dd.app-order.v1";
const quickOrderKey="dd.quick-order.v1";
const secondaryOrderKey="dd.secondary-order.v1";
function readOrder(key){
  if(key===appOrderKey&&activeDockLayout)return activeDockLayout.appOrder;
  try{
    const values=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(values))return values.filter(value=>typeof value==="string");
  }catch{}
  return [];
}
function ordered(items,order,identify){
  const positions=new Map(order.map((key,index)=>[key,index]));
  const rank=item=>positions.get(identify(item))??Number.MAX_SAFE_INTEGER;
  return items.sort((a,b)=>rank(a)-rank(b));
}
function widgetEnabled(id) { const element=document.getElementById(id);return !!element&&!element.hidden&&!element.inert; }
function scheduleWidget(id, task, period, enabled) {
  jobs.push({id,task,period,enabled,last:Date.now()});
}
// A single native snapshot can serve several tiles. Only notification jobs
// with an explicit predicate may run while the dock itself is hidden.
const runningWidgets=new Set();
function pollWidgets() {
  const now=Date.now(), due=new Set();
  for(const job of jobs) {
    if(now-job.last<job.period || runningWidgets.has(job.task))continue;
    if(job.enabled) {
      if(!job.enabled())continue;
    } else {
      if(document.hidden)continue;
      const tile=document.getElementById(job.id);
      if(!tile || tile.closest('[hidden],[inert]'))continue;
    }
    job.last=now;
    due.add(job.task);
  }
  for(const task of due) {
    runningWidgets.add(task);
    Promise.resolve().then(task).catch(()=>{}).finally(()=>runningWidgets.delete(task));
  }
}
setInterval(pollWidgets,1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)pollWidgets();});
// Same application identifier retains all existing DualDock local storage.
// Import missing values once; never overwrite an existing or intentionally empty value.
if (!window.__DD_SAFE_MODE && !secondaryMonitor && TAURI.core && !localStorage.getItem("dd.lumabar-import-v1")) {
  try {
    const migration = await invoke("lumabar_import");
    for (const [key, value] of Object.entries(migration.storage || {})) {
      if (key.startsWith("dd.") && localStorage.getItem(key) === null) {
        localStorage.setItem(key, value);
      }
    }
    localStorage.setItem("dd.lumabar-import-v1", "done");
  } catch (_) { /* Keep the existing dock usable; retry import on next start. */ }
}

const dockMenuButton=document.getElementById("dock-menu-button");
const dockLayoutButton=document.getElementById("dock-layout-button");
dockMenuButton.hidden=false;
dockLayoutButton.hidden=extendedDock;
let dockInsertionActions;
function openDockMenu(anchor={},target=dockMenuButton){
  dockInsertionActions=insertionActions({target,clientX:anchor.x??0});
  invoke("open_menu",anchor).catch(error=>alert("メニューを開けませんでした: "+error));
}
dockMenuButton.addEventListener("click",()=>{
  const box=visualRect(dockMenuButton);
  openDockMenu({x:box.left+box.width/2,y:box.top+box.height/2});
});
window.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const anchor={x:e.clientX,y:e.clientY};
  openDockMenu(anchor,e.target);
});
document.body.addEventListener("mousedown", event=>{
  if(event.button===1&&event.target.closest("#dock, #dock-menu-button"))event.preventDefault();
});
document.body.addEventListener("auxclick", event=>{
  if(event.button!==1||!event.target.closest("#dock, #dock-menu-button"))return;
  event.preventDefault();
  openTaskView({x:event.clientX,y:event.clientY}).catch(error=>alert("ウィンドウ一覧を開けませんでした: "+error));
});

async function openTaskView(anchor){
  if(!window.__DD_LINUX)return invoke("open_task_view");
  const groups=await invoke("list_app_windows",{paths:[],currentMonitorOnly:false});
  const rows=groups.flatMap(group=>group.windows.map(item=>[
    Array.from(group.name+" · "+item.title).slice(0,60).join(""),
    ()=>invoke("activate_app_window",{id:item.id})
  ]));
  return showLinuxQuickMenu(rows.length?rows:[["開いているウィンドウがありません",()=>{}]],anchor);
}

function showLinuxQuickMenu(rows,anchor,page=0){
  const pageSize=12;
  const start=page*pageSize;
  const items=rows.slice(start,start+pageSize);
  if(page>0)items.push(["前のページ",()=>showLinuxQuickMenu(rows,anchor,page-1)]);
  if(start+pageSize<rows.length)items.push(["次のページ",()=>showLinuxQuickMenu(rows,anchor,page+1)]);
  return widgetMenus.show(items,anchor);
}

// ---------------------------------------------------------------------------
// Appearance / layout settings (driven by the settings panel)
// ---------------------------------------------------------------------------
const ACCENTS = {
  blue: "#78aaff",
  purple: "#b084ff",
  green: "#35c759",
  orange: "#ff9f0a",
  pink: "#ff6482",
  graphite: "#9aa0aa",
};

let latestSettings = initialSettings;
const notices=secondaryMonitor||window.__DD_SAFE_MODE?null:window.DDNotifications.install(invoke,()=>latestSettings);
let clockStyle = "digital";
let lastClockStamp = "";
let digitalClockMinute = null;

function placementWhenAdded(id){
  const tile=document.getElementById(id);
  const current=latestSettings.widget_display?.[id];
  const target=extendedDock?"monitor:"+dockScreenIndex:secondaryMonitor?"secondary":"primary";
  if(!hasSecondaryDock && !extendedDock)return target;
  if(current==="both" || id==="x-stack")return "both";
  const enabled=tile && widgetIsEnabled(tile,latestSettings,new Set(latestSettings.hidden_widgets||[]));
  if(enabled && (current ? current!==target && !(target==="secondary"&&isSecondaryPlacement(current)) :
      secondaryMonitor || secondaryWidgets.includes(id) || extendedDock && tile.inert))return "both";
  return target;
}

function widgetIsEnabled(widget, settings, hidden) {
  if(widget.hasAttribute("data-stack-instance"))return true;
  return widget.classList.contains("extra-widget") ? (settings.enabled_extras||[]).includes(widget.id)
    : !hidden.has(widget.id)||widget.id==="w-settings";
}

function extensionPlan(widgets, settings, hidden) {
  const gap = settings.gap ?? 8;
  const widthById = { "w-quick": 240, "w-tray": 76, "w-settings": 64, "w-sys": 164, "w-clock": 108 };
  const items = widgets.filter(widget => activeDockLayout ? widget.hasAttribute("data-stack-instance")||activeDockLayout.visible.includes(widget.id) : widgetIsEnabled(widget, settings, hidden)).map(widget => ({
    id: widget.id,
    width: gap + (widget.id === "w-apps"
      ? Math.max(100, (getLauncherPins().length + (settings.show_running_apps === false ? 1 : 3)) * ((settings.icon_size ?? 40) + gap))
      : (widthById[widget.id] || 174)),
  }));
  const widthPct = Math.max(20, Math.min(100, settings.width_pct ?? 100)) / 100;
  const screens = dockScreens.map(screen => ({
    primary: screen.primary,
    width: Math.max(1, Math.round(screen.width * widthPct) - 42 - (settings.padding_left ?? 14) - (settings.padding_right ?? 14)),
  }));
  const placements = activeDockLayout ? Object.fromEntries(items.map(item=>[item.id,"monitor:"+dockScreenIndex])) : {...settings.widget_display};
  for(const tile of widgets.filter(el=>el.hasAttribute("data-stack-instance")))placements[tile.id]="monitor:"+dockScreenIndex;
  return { ...window.DDDockDisplay.planDockRail(items, screens, placements, dockScreenIndex), viewport:screens[dockScreenIndex].width,gap };
}

function clampExtension(offset) {
  return Math.max(extensionLayout.min, Math.min(extensionLayout.max, offset));
}

function drawExtension() {
  extensionFrame = 0;
  const {origin, viewport, entries} = extensionLayout;
  const offset = clampExtension(window.DDDockDisplay.scrollAt(extensionMove, Date.now(), extensionReducedMotion.matches));
  const left = origin + offset;
  extensionRail.style.transform = window.__DD_MACOS
    ? `translateX(${-left}px)`
    : `translate3d(${-left}px,0,0)`;
  for (const {widget,x,width} of entries) {
    const outside = x + width <= left || x >= left + viewport;
    const stacked=visualStack?.widgets.find(entry=>entry.tile===widget);
    if(stacked){
      stacked.inert=outside;
      if(stacked.marker instanceof HTMLElement)stacked.marker.classList.toggle("stack-placeholder-offscreen",outside);
      continue;
    }
    if (widget.inert === outside) continue;
    widget.inert = outside;
    if (!outside) {
      for (const job of jobs) if (job.id === widget.id) job.last = 0;
      if (widget.id === "w-apps") queueMicrotask(refreshMissingIcons);
    }
  }
  if (!extensionReducedMotion.matches && extensionMove.from !== extensionMove.to && Date.now() - extensionMove.startedAt < 240) {
    extensionFrame = requestAnimationFrame(drawExtension);
  }
}

function scrollExtension(delta) {
  if (!extensionLayout) return false;
  const to = clampExtension(extensionMove.to + delta);
  if (to === extensionMove.to) return false;
  const now = Date.now();
  extensionMove = {
    from:clampExtension(window.DDDockDisplay.scrollAt(extensionMove,now,extensionReducedMotion.matches)),to,startedAt:now,
  };
  extensionChannel.postMessage(extensionMove);
  if (!extensionFrame) extensionFrame = requestAnimationFrame(drawExtension);
  return true;
}

function applyExtension(widgets, settings, hidden) {
  const plan = extensionPlan(widgets,settings,hidden);
  const signature = JSON.stringify([plan.viewport,plan.origins,plan.gap,[...plan.positions]]);
  if (extensionLayout?.signature === signature) return;
  const entries = [];
  for (const widget of widgets) {
    const item = plan.positions.get(widget.id);
    widget.hidden = !item;
    if (widget.parentElement !== extensionRail) extensionRail.append(widget);
    if (!item) continue;
    widget.style.setProperty("--dock-flow-x",item.x+"px");
    widget.style.setProperty("--extension-item-width",Math.max(1,item.width-plan.gap)+"px");
    entries.push({widget,...item});
  }
  extensionLayout = {...plan,origin:plan.origins[dockScreenIndex],entries,signature};
  extensionMove.to = clampExtension(extensionMove.to);
  cancelAnimationFrame(extensionFrame);
  drawExtension();
}

function applySettings(s) {
  if (!s || typeof s !== "object") return;
  const openStack=visualStack?.trigger;
  const openStackKey=visualStack?.key;
  closeVisualStack();
  if(activeDockLayout)s={...s,...activeDockLayout.settings};
  notices?.configChanged(latestSettings,s);
  const refreshAi=notices&&s.notify_ai!==false&&(latestSettings.notify_ai===false||latestSettings.notify_ai_threshold!==s.notify_ai_threshold);
  const refreshSocial=notices&&s.notify_sns!==false&&latestSettings.notify_sns===false;
  const refreshAppList=latestSettings.show_running_apps!==s.show_running_apps||localLauncherOnly(latestSettings)!==localLauncherOnly(s);
  if(latestSettings.secondary_tray_mode!==s.secondary_tray_mode)trayCollapsed=false;
  latestSettings = s;
  document.body.classList.toggle("dock-align-right",s.align==="right");
  document.body.classList.toggle("secondary-launcher-full",secondaryDisplay&&!localLauncherOnly(s));
  if(refreshAi)queueMicrotask(renderAi);
  if(refreshSocial)queueMicrotask(()=>refreshSns("all").catch(()=>{}));
  if(refreshAppList)queueMicrotask(renderApps);
  document.body.classList.toggle("running-marks-off",s.running_indicator===false);
  document.body.dataset.iconFrame = s.icon_frame || "none";
  document.body.classList.toggle("widget-frames-off", s.widget_frames === false);
  queueMicrotask(()=>window.magnifyController?.refreshSettings());
  queueMicrotask(syncInlineTray);
  const root = document.documentElement.style;
  root.setProperty("--glass-tint-level",Math.min(70,Math.max(0,Number(s.glass_tint??14)))+"%");
  root.setProperty("--glass-highlight", Math.min(100, Math.max(0, Number(s.glass_highlight ?? 45))) + "%");
  const corner=s.corner_radius;
  document.body.classList.toggle("custom-dock-corners",corner!=null);
  if(corner==null)root.removeProperty("--dock-corner-radius");
  else root.setProperty("--dock-corner-radius",Math.min(48,Math.max(0,Number(corner)))+"px");
  for(const side of ["top","bottom","left","right"]){
    const fallback=side==="left"||side==="right"?14:0;
    root.setProperty("--pad-"+side,Math.min(64,Math.max(0,Number(s["padding_"+side]??fallback)))+"px");
  }
  root.setProperty("--content-height",Math.max(s.height||56,(s.icon_size||40)+12,44)+"px");
  root.setProperty("--accent", ACCENTS[s.accent] || ACCENTS.blue);
  if (s.gap != null) root.setProperty("--gap", s.gap + "px");
  if (s.icon_size != null){
    root.setProperty("--icon",s.icon_size+"px");
  }
  if (s.tray_icon_size != null) root.setProperty("--tray-icon", s.tray_icon_size + "px");
  document.body.classList.toggle("light", s.theme === "light");
  document.body.dataset.surface = s.surface || "black";
  window.DDWidgetTheme.apply(s);
  root.setProperty("--dock-opacity", Math.max(0, Math.min(100, s.dock_opacity ?? 100)) + "%");
  const dock = document.getElementById("dock");
  restoreShortcutTiles(dock);
  restoreStackTiles(dock);
  updateStackName();
  const hidden = new Set(s.hidden_widgets || []);
  const previouslyHidden = new Set([...dock.querySelectorAll("section[hidden]")].map(el => el.id));
  restoreCenterControl();
  const widgets = dockWidgets(dock);
  widgets.forEach(widget=>defaultDockOrder.add(widget.id));
  const configured=secondaryDisplay&&!activeDockLayout?[...readOrder(secondaryOrderKey),"w-apps","w-tray","w-clock"]:(s.widget_order||[]);
  const order=[...new Set([...configured,...defaultDockOrder])];
  ordered(widgets,order,widget=>widget.id);
  if (extendedDock) applyExtension(widgets,s,hidden);
  else {
    dock.querySelectorAll(".divider").forEach(el => el.remove());
    let visible = 0;
    widgets.forEach(widget => {
    const placement=s.widget_display?.[widget.id];
    const display=placement==="primary"||isSecondaryPlacement(placement)?placement:null;
    const enabled=widgetIsEnabled(widget,s,hidden);
    widget.hidden=widget.hasAttribute("data-stack-instance")?false:activeDockLayout?!activeDockLayout.visible.includes(widget.id)
      : placement==="both" ? !enabled
      : secondaryDisplay&&widget.id==="w-apps"&&display!=="primary" ? false
      : display ? !enabled||(secondaryMonitor?!isSecondaryPlacement(display):hasSecondaryDock&&isSecondaryPlacement(display))
      : secondaryDisplay?!secondaryWidgets.includes(widget.id):!enabled;
    if (!widget.hidden && visible++) {
      const divider = document.createElement("div");
      divider.className = "divider";
      dock.append(divider);
    }
    dock.append(widget);
    if (!widget.hidden && previouslyHidden.has(widget.id)) {
      const job = jobs.find(job => job.id === widget.id);
      if (job) job.last = 0;
    }
    });
    for(const lane of dockLayoutNodes)lane.remove();
    // App icons pinned to the main dock's center stay in the sub display's app row.
    placeCenterPin(dock,widgets,readCenterPins(s).filter(pin=>!(secondaryDisplay&&!activeDockLayout&&pin.widget==="w-apps"&&pin.control)));
  }
  // taskbar (flat, edge-to-edge) vs floating (rounded, inset)
  const taskbar = s.width_pct >= 100 && s.margin === 0;
  document.body.classList.toggle("floating", !taskbar);
  document.body.classList.toggle("edge-top", s.edge === "top");
  document.body.classList.toggle("flush-screen-edge", !s.margin);
  if (s.clock) {
    clockStyle = s.clock;
    if (typeof renderClock === "function") renderClock();
  }
  if(openStack?.isConnected&&!openStack.hidden&&!openStack.inert&&openStackKey===stackMembersKey(openStack.id)){
    toggleVisualStack(openStack);
  }
}

// initial load + live updates from the settings panel
queueMicrotask(() => applySettings(initialSettings));
if (TAURI.event && TAURI.event.listen) {
  TAURI.event.listen("settings", (e) => {sharedDockSettings=e.payload;applySettings(sharedDockSettings);});
  TAURI.event.listen("dock-size-preview", (e) => applySettings(e.payload));
}

// ---------------------------------------------------------------------------
// Clock / date (digital / analog / segment)
// ---------------------------------------------------------------------------
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

function analogSvg(now) {
  const s = now.getSeconds();
  const m = now.getMinutes();
  const h = now.getHours() % 12;
  const secA = s * 6;
  const minA = m * 6 + s * 0.1;
  const hrA = h * 30 + m * 0.5;
  const hand = (angle, len, w, color, op) => {
    const rad = ((angle - 90) * Math.PI) / 180;
    const x = 20 + len * Math.cos(rad);
    const y = 20 + len * Math.sin(rad);
    return `<line x1="20" y1="20" x2="${x.toFixed(1)}" y2="${y.toFixed(
      1
    )}" stroke="${color}" stroke-width="${w}" stroke-linecap="round" opacity="${op}"/>`;
  };
  return (
    `<svg width="40" height="40" viewBox="0 0 40 40">` +
    `<circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="2"/>` +
    hand(hrA, 9, 2.4, "currentColor", 0.9) +
    hand(minA, 13, 2, "currentColor", 0.9) +
    hand(secA, 15, 1, "var(--accent)", 1) +
    `<circle cx="20" cy="20" r="1.6" fill="var(--accent)"/>` +
    `</svg>`
  );
}

function renderClock() {
  if (!widgetEnabled("w-clock")) return;
  const box = document.getElementById("clock-render");
  const style = clockStyle;
  const now = new Date();
  const stamp = style + Math.floor(now.getTime()/1000);
  if (stamp === lastClockStamp) return;
  lastClockStamp = stamp;
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const date = `${now.getMonth() + 1}月${now.getDate()}日 (${WEEK[now.getDay()]})`;
  if (style === "analog") {
    box.className = "clock-analog";
    box.innerHTML = analogSvg(now);
  } else if (style === "segment") {
    box.className = "clock-segment";
    box.textContent = `${hh}:${mm}:${ss}`;
  } else {
    const minute=Math.floor(now.getTime()/60000);
    if(box.className!=="clock-digital"||digitalClockMinute!==minute){
      box.className="clock-digital";
      digitalClockMinute=minute;
      box.innerHTML=`<div class="clock-time">${hh}:${mm}<span class="clock-seconds"></span></div>`+
        `<div class="clock-date">${date}</div>`;
    }
    box.querySelector(".clock-seconds").textContent=":"+ss;
  }
}
renderClock();
scheduleWidget("w-clock", renderClock, 1000);

// ---------------------------------------------------------------------------
// Weather (Open-Meteo, no API key)
// ---------------------------------------------------------------------------
const getCity = window.DDWeather.city;

async function updateWeather() {
  if (!widgetEnabled("w-weather")) return;
  const city = getCity();
  document.getElementById("wx-city").textContent = city.name;
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}` +
      `&longitude=${city.lon}&current=temperature_2m,weather_code`;
    const r = await fetch(url);
    const j = await r.json();
    const t = Math.round(j.current.temperature_2m);
    const [label, icon] = window.DDWeather.code(j.current.weather_code);
    document.getElementById("wx-temp").textContent = `${t}°`;
    document.getElementById("wx-icon").textContent = icon;
    document.getElementById("wx-city").textContent = `${city.name} · ${label}`;
  } catch (e) {
    document.getElementById("wx-temp").textContent = "--°";
    document.getElementById("wx-icon").textContent = "⚠️";
  }
}

async function changeCity() {
  const name = await window.ddPrompt("都市名を入力してください（例: 大阪, Osaka）", getCity().name);
  if (!name) return;
  try {
    const url =
      `https://geocoding-api.open-meteo.com/v1/search?name=` +
      encodeURIComponent(name) + `&count=1&language=ja`;
    const r = await fetch(url);
    const j = await r.json();
    if (!j.results || !j.results.length) {
      alert("その都市は見つかりませんでした。");
      return;
    }
    const g = j.results[0];
    const city = { name: g.name, lat: g.latitude, lon: g.longitude };
    localStorage.setItem(window.DDWeather.key, JSON.stringify(city));
    updateWeather();
  } catch (e) {
    alert("都市を検索できませんでした。接続を確認してください。");
  }
}

function openWeather(event){
  const box=visualRect(event.currentTarget);
  invoke("open_weather_panel",{x:box.left+box.width/2,y:box.top+box.height/2})
    .catch(error=>alert("天気を開けませんでした: "+error));
}
document.getElementById("w-weather").addEventListener("click",openWeather);
updateWeather();
scheduleWidget("w-weather", updateWeather, 10 * 60 * 1000); // every 10 min

// ---------------------------------------------------------------------------
// System stats (CPU / RAM / network) via Rust command
// ---------------------------------------------------------------------------
function fmtRate(bytesPerSec) {
  const kb = bytesPerSec / 1024;
  if (kb < 1000) return `${kb.toFixed(0)} KB/s`;
  return `${(kb / 1024).toFixed(1)} MB/s`;
}

async function updateSystem() {
  if (!widgetEnabled("w-sys")) return;
  try {
    const s = await invoke("get_system_stats");
    const cpu = Math.min(100, Math.max(0, s.cpu));
    document.getElementById("cpu-bar").style.width = `${cpu}%`;
    document.getElementById("cpu-val").textContent = `${cpu.toFixed(0)}%`;

    const ramPct = s.mem_total ? (s.mem_used / s.mem_total) * 100 : 0;
    document.getElementById("ram-bar").style.width = `${ramPct}%`;
    document.getElementById("ram-val").textContent = `${ramPct.toFixed(0)}%`;

    document.getElementById("net-down").textContent = `↓ ${fmtRate(s.net_down)}`;
    document.getElementById("net-up").textContent = `↑ ${fmtRate(s.net_up)}`;
  } catch (e) {
    /* command not ready yet */
  }
}
function openSystemMonitor(event){
  const box=visualRect(event.currentTarget);
  invoke("open_system_panel",{x:box.left+box.width/2,y:box.top+box.height/2})
    .catch(error=>alert("システムモニターを開けませんでした: "+error));
}
document.getElementById("w-sys").addEventListener("click",openSystemMonitor);
updateSystem();
scheduleWidget("w-sys", updateSystem, 2000);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
async function httpGet(url, bearer) {
  const text = await invoke("http_get", { url, bearer: bearer || null });
  return JSON.parse(text);
}

// Compact Japanese number: 12345 -> "1.2万"
function fmtCount(n) {
  if (n == null || isNaN(n)) return "--";
  n = Number(n);
  if (n >= 100000000) return (n / 100000000).toFixed(1) + "億";
  if (n >= 10000) return (n / 10000).toFixed(1) + "万";
  return String(n);
}

// ---------------------------------------------------------------------------
// SNS follower counts (X / Instagram / YouTube)
// ---------------------------------------------------------------------------
const {meta:SNS_META, accountsKey:snsAccountsKey, metricsKey:snsMetricsKey}=window.DDSns;
function renderSns() {
  const targets={ "w-sns":["sns","x"], "w-sns-youtube":["sns-youtube","youtube"], "w-sns-instagram":["sns-instagram","instagram"] };
  for(const [widget,[id,platform]] of Object.entries(targets)){
    if(!widgetEnabled(widget))continue;
    const box=document.getElementById(id), rows=window.DDSns.snapshot(platform);
    box.replaceChildren();
    const meta=SNS_META[platform], row=rows[0];
    const item=document.createElement("div"), icon=document.createElement("span"), count=document.createElement("span");
    item.className="sns-item";
    item.title=rows.length===1?meta.label+" · "+row.id:rows.length?meta.label+" · "+rows.length+" アカウント":meta.label+"を追加";
    icon.className="sns-brand sns-brand-"+platform;icon.setAttribute("aria-hidden","true");
    count.className="sns-count";
    if(!rows.length){count.className="sns-empty";count.textContent=meta.label+"を追加";}
    else if(platform==="instagram"&&rows.length>1){
      const short=row=>row.needsAuth?"要認証":row.count===null?"—":fmtCount(row.count)+(row.error?"*":"");
      count.textContent=rows.map(short).join(" / ");
      item.title=rows.map(row=>"@"+row.id+" · "+(row.needsAuth?"認証が必要です":
        row.count===null?"未取得":row.count.toLocaleString("ja-JP")+" フォロワー"+(row.error?"（前回取得）":""))).join("\n");
    }
    else if(platform==="x"&&rows.every(entry=>entry.needsAuth||xApiRestricted(entry))&&rows.some(xApiRestricted)){
      count.textContent="API制限";
      item.title=rows.find(xApiRestricted).error;
    }
    else if(rows.every(entry=>entry.needsAuth)) count.textContent=platform==="x"?"API要認証":"要認証";
    else if(rows.length>1) count.textContent=rows.length+" アカウント";
    else count.textContent=row.count===null?"—":fmtCount(row.count)+(row.error?"*":"");
    item.append(icon,count);
    box.append(item);
  }
}
const snsRefreshes=new Map();
function refreshSns(platform="all"){
  if(snsRefreshes.has("all"))return snsRefreshes.get("all");
  if(snsRefreshes.has(platform))return snsRefreshes.get(platform);
  const refresh=window.DDSns.refresh(invoke,platform).finally(()=>{
    snsRefreshes.delete(platform);renderSns();notices?.sns();
  });
  snsRefreshes.set(platform,refresh);
  return refresh;
}

function openSnsPanel(element,platform,authorize=false){
  const box=visualRect(element);
  return invoke("open_sns_panel",{x:box.left+box.width/2,y:box.top+box.height/2,platform,authorize});
}
function xApiRestricted(row){
  return /HTTP 40[23]\b/.test(row.error||"");
}
const snsWidgets=[["w-sns","x"],["w-sns-youtube","youtube"],["w-sns-instagram","instagram"]];
function shouldRefreshSns(id){
  return widgetEnabled(id)
    || (!secondaryMonitor && !latestSettings.hidden_widgets?.includes(id))
    || Boolean(notices&&latestSettings.notify_sns!==false);
}
for(const [id,scope] of snsWidgets){
  document.getElementById(id).addEventListener("click",event=>{
    const rows=window.DDSns.snapshot(scope);
    const needsAuth=scope!=="youtube"&&rows.every(row=>row.needsAuth);
    const open=scope==="x"?openXMini("home"):
      scope==="instagram"&&!needsAuth?openMiniBrowser(event.currentTarget,instagramAddress(rows)):
      scope==="youtube"?openMiniBrowser(event.currentTarget,youtubeAddress(rows)):
      openSnsPanel(event.currentTarget,scope,needsAuth);
    open.catch(error=>alert((scope==="x"?"Xを開けませんでした: ":"SNSを開けませんでした: ")+error));
  });
  if(!secondaryMonitor)scheduleWidget("w-settings",()=>{
    if(shouldRefreshSns(id))return refreshSns(scope);
  },15 * 60 * 1000,()=>true);
}
renderSns();
for(const [id,scope] of snsWidgets){
  if(!secondaryMonitor&&shouldRefreshSns(id))refreshSns(scope).catch(()=>{});
}

// ---------------------------------------------------------------------------
// AI service status (Statuspage v2 — no key)
// ---------------------------------------------------------------------------
const DEFAULT_AI = [
  { name: "OpenAI", url: "https://status.openai.com/api/v2/status.json" },
  { name: "Claude", url: "https://status.anthropic.com/api/v2/status.json" },
];

function getAi() {
  try {
    const s = localStorage.getItem("dd.ai");
    if (s) return JSON.parse(s);
  } catch (_) {}
  return DEFAULT_AI.slice();
}

function saveAi(list) {
  localStorage.setItem("dd.ai", JSON.stringify(list));
}

function indicatorClass(ind) {
  switch (ind) {
    case "none":
      return "ai-ok";
    case "minor":
      return "ai-minor";
    case "major":
      return "ai-major";
    case "critical":
      return "ai-critical";
    default:
      return "ai-unknown";
  }
}

async function refreshAiUsageNow(){
  const samples=await window.DDUsage.fetch(invoke,window.DDUsage.read(),true);
  await window.__TAURI__.event.emit('ai-usage-refreshed',samples);
}
async function renderAi() {
  if(!widgetEnabled("w-ai")&&(secondaryDisplay||!notices||latestSettings.notify_ai===false))return;
  const box=document.getElementById("ai");
  const rows=window.DDUsage.read();
  let automatic=[];
  try { automatic=await (notices?notices.fetchAi(rows):window.DDUsage.fetch(invoke,rows)); } catch (_) {}
  if(!widgetEnabled("w-ai"))return;
  box.replaceChildren();
  box.append(window.createAISummary(rows,automatic));
  if(!box.children.length)box.textContent="AI使用量を追加";
}

async function configAi() {
  const action = await window.ddPrompt(
    "AIモニター設定\n1 = サービスを追加\n2 = 既定に戻す\n番号を入力:",
    "1"
  );
  if (action === "2") {
    saveAi(DEFAULT_AI.slice());
    renderAi();
    return;
  }
  if (action !== "1") return;
  const name = (await window.ddPrompt("表示名（例: Gemini）") || "").trim();
  if (!name) return;
  const url = (await window.ddPrompt(
    "ステータスページの status.json URL\n（例: https://status.openai.com/api/v2/status.json）"
  ) || "").trim();
  if (!url) return;
  const list = getAi();
  list.push({ name, url });
  saveAi(list);
  renderAi();
}

document.getElementById("w-ai").addEventListener("click",event=>openAIUsage(event.currentTarget).catch(error=>alert(String(error))));
window.__TAURI__.event.listen('ai-usage-refreshed',()=>renderAi());
renderAi();
scheduleWidget("w-ai", renderAi, 60 * 1000,()=>widgetEnabled("w-ai")||!!(notices&&latestSettings.notify_ai!==false));

// ---------------------------------------------------------------------------
// Timer & Stopwatch
// ---------------------------------------------------------------------------
function fmtMMSS(totalSec) {
  totalSec = Math.max(0, Math.floor(totalSec));
  const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

// Timer
let timerTotal = 5 * 60; // seconds configured
let timerRemain = timerTotal;
let timerRunning = false;
let timerTick = null;
const timerValEl = document.getElementById("timer-val");

function renderTimer() {
  timerValEl.textContent = fmtMMSS(timerRemain);
  timerValEl.classList.toggle("running", timerRunning);
  timerValEl.classList.toggle("done", timerRemain <= 0);
}
function timerToggle() {
  if (timerRemain <= 0) timerRemain = timerTotal;
  timerRunning = !timerRunning;
  if (timerRunning && !timerTick) {
    timerTick = setInterval(() => {
      if (!timerRunning) return;
      timerRemain -= 1;
      if (timerRemain <= 0) {
        timerRemain = 0;
        timerRunning = false;
        try {
          new Audio(
            "data:audio/wav;base64,UklGRl9vT19XQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="
          ).play();
        } catch (_) {}
        alert("タイマー終了");
      }
      renderTimer();
    }, 1000);
  }
  renderTimer();
}
async function timerSetLength() {
  const cur = Math.round(timerTotal / 60);
  const v = await window.ddPrompt("タイマーの長さ（分）", String(cur));
  if (v == null) return;
  const mins = parseInt(v, 10);
  if (isNaN(mins) || mins <= 0) return;
  timerTotal = mins * 60;
  timerRemain = timerTotal;
  timerRunning = false;
  renderTimer();
}
document.getElementById("tt-timer").addEventListener("click", (e) => {
  if (e.target.id === "timer-reset") return;
  timerToggle();
});
document.getElementById("tt-timer").addEventListener("dblclick", (e) => {
  e.preventDefault();
  timerSetLength();
});
document.getElementById("timer-reset").addEventListener("click", (e) => {
  e.stopPropagation();
  timerRunning = false;
  timerRemain = timerTotal;
  renderTimer();
});
renderTimer();

// Stopwatch
let swElapsed = 0;
let swRunning = false;
let swTick = null;
const swValEl = document.getElementById("sw-val");
function renderSw() {
  swValEl.textContent = fmtMMSS(swElapsed);
  swValEl.classList.toggle("running", swRunning);
}
function swToggle() {
  swRunning = !swRunning;
  if (swRunning && !swTick) {
    swTick = setInterval(() => {
      if (!swRunning) return;
      swElapsed += 1;
      renderSw();
    }, 1000);
  }
  renderSw();
}
document.getElementById("tt-sw").addEventListener("click", (e) => {
  if (e.target.id === "sw-reset") return;
  swToggle();
});
document.getElementById("sw-reset").addEventListener("click", (e) => {
  e.stopPropagation();
  swRunning = false;
  swElapsed = 0;
  renderSw();
});
renderSw();

// ---------------------------------------------------------------------------
// ToDo (local)
// ---------------------------------------------------------------------------
function getTodos() {
  try {
    const s = localStorage.getItem("dd.todos");
    if (s) return JSON.parse(s);
  } catch (_) {}
  return []; // [{text, done}]
}
function saveTodos(list) {
  localStorage.setItem("dd.todos", JSON.stringify(list));
}
function renderTodos() {
  if (!widgetEnabled("w-todo")) return;
  const list = getTodos();
  const done = list.filter((t) => t.done).length;
  document.getElementById("todo-count").textContent = `${done}/${list.length}`;
  const top = list.find((t) => !t.done);
  const topEl = document.getElementById("todo-top");
  topEl.textContent = top ? top.text : list.length ? "すべて完了" : "タスクなし";
  topEl.title = top ? "クリックで完了" : "";
}
document.getElementById("todo-top").addEventListener("click", () => {
  const list = getTodos();
  const idx = list.findIndex((t) => !t.done);
  if (idx === -1) {
    // all done (or empty) -> clear completed
    saveTodos(list.filter((t) => !t.done));
    renderTodos();
    return;
  }
  list[idx].done = true;
  saveTodos(list);
  renderTodos();
});
document.getElementById("todo-add").addEventListener("click", async () => {
  const text = await window.ddPrompt("新しいToDo");
  if (!text || !text.trim()) return;
  const list = getTodos();
  list.push({ text: text.trim(), done: false });
  saveTodos(list);
  renderTodos();
});
renderTodos();

// ---------------------------------------------------------------------------
// Memo (local)
// ---------------------------------------------------------------------------
function renderMemo() {
  if (!widgetEnabled("w-memo")) return;
  const s = localStorage.getItem("dd.memo") || "";
  const first = s.split("\n")[0].trim();
  document.getElementById("memo-preview").textContent = first || "メモ";
}
document.getElementById("w-memo").addEventListener("click", async () => {
  const cur = localStorage.getItem("dd.memo") || "";
  const v = await window.ddPrompt("メモ", cur);
  if (v == null) return;
  localStorage.setItem("dd.memo", v);
  renderMemo();
});
renderMemo();

// ---------------------------------------------------------------------------
// Disk free space
// ---------------------------------------------------------------------------
function fmtGB(bytes) {
  const gb = bytes / 1024 / 1024 / 1024;
  if (gb >= 1024) return (gb / 1024).toFixed(1) + " TB";
  return gb.toFixed(0) + " GB";
}
async function renderDisks() {
  if (!widgetEnabled("w-disk")) return;
  const box = document.getElementById("disks");
  try {
    const list = await invoke("get_disks");
    // de-duplicate by mount, keep drives with real size, cap at 3
    const seen = new Set();
    const drives = [];
    for (const d of list) {
      if (!d.total || seen.has(d.mount)) continue;
      seen.add(d.mount);
      drives.push(d);
    }
    drives.sort((a, b) => a.mount.localeCompare(b.mount));
    box.innerHTML = "";
    drives.slice(0, 3).forEach((d) => {
      const usedPct = ((d.total - d.available) / d.total) * 100;
      const name = d.mount.replace(/\\$/, "").replace(/:$/, ":");
      const el = document.createElement("div");
      el.className = "disk";
      el.title = `${d.mount}  空き ${fmtGB(d.available)} / ${fmtGB(d.total)}`;
      el.innerHTML =
        `<span class="disk-name">${name}</span>` +
        `<div class="bar"><i style="width:${usedPct.toFixed(0)}%"></i></div>` +
        `<span class="disk-free">${fmtGB(d.available)}</span>`;
      box.appendChild(el);
    });
    if (!drives.length) box.innerHTML = `<span class="disk-free">--</span>`;
  } catch (e) {
    box.innerHTML = `<span class="disk-free">--</span>`;
  }
}
renderDisks();
scheduleWidget("w-disk", renderDisks, 60 * 1000); // every minute

// ---------------------------------------------------------------------------
// Crypto (Binance public API, no key)
// ---------------------------------------------------------------------------
function getCrypto() {
  try {
    const s = localStorage.getItem("dd.crypto");
    if (s) return JSON.parse(s);
  } catch (_) {}
  return ["BTCUSDT", "ETHUSDT"];
}
function fmtPrice(p) {
  p = Number(p);
  if (p >= 1000) return p.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (p >= 1) return p.toFixed(2);
  return p.toFixed(4);
}
async function renderCrypto() {
  if (!widgetEnabled("w-crypto")) return;
  const box = document.getElementById("crypto");
  const syms = getCrypto();
  if (!syms.length) {
    box.innerHTML = `<span class="cr-empty">暗号資産</span>`;
    return;
  }
  box.innerHTML = syms
    .map(
      (s) =>
        `<div class="cr-item"><span class="cr-sym">${s.replace(
          /USDT$/,
          ""
        )}</span><span class="cr-price" data-s="${s}">…</span>` +
        `<span class="cr-pct" data-p="${s}"></span></div>`
    )
    .join("");
  for (const s of syms) {
    try {
      const j = await httpGet(
        `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(s)}`,
        null
      );
      const price = box.querySelector(`[data-s="${s}"]`);
      const pct = box.querySelector(`[data-p="${s}"]`);
      if (price) price.textContent = fmtPrice(j.lastPrice);
      const ch = Number(j.priceChangePercent);
      if (pct) {
        pct.textContent = `${ch >= 0 ? "+" : ""}${ch.toFixed(1)}%`;
        pct.className = ch >= 0 ? "cr-up" : "cr-down";
      }
    } catch (e) {
      const price = box.querySelector(`[data-s="${s}"]`);
      if (price) price.textContent = "⚠️";
    }
  }
}
document.getElementById("w-crypto").addEventListener("click", async () => {
  const cur = getCrypto().join(", ");
  const v = await window.ddPrompt(
    "銘柄（Binanceの表記、カンマ区切り）\n例: BTCUSDT, ETHUSDT, SOLUSDT",
    cur
  );
  if (v == null) return;
  const list = v
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  localStorage.setItem("dd.crypto", JSON.stringify(list));
  renderCrypto();
});
renderCrypto();
scheduleWidget("w-crypto", renderCrypto, 60 * 1000);

// ---------------------------------------------------------------------------
// FX (frankfurter.app, no key)
// ---------------------------------------------------------------------------
function getFx() {
  try {
    const s = localStorage.getItem("dd.fx");
    if (s) return JSON.parse(s);
  } catch (_) {}
  return [["USD", "JPY"], ["EUR", "JPY"]];
}
async function renderFx() {
  if (!widgetEnabled("w-fx")) return;
  const box = document.getElementById("fx");
  const pairs = getFx();
  box.innerHTML = pairs
    .map(
      ([a, b]) =>
        `<div class="fx-item"><span class="cr-sym">${a}/${b}</span>` +
        `<span class="cr-price" data-fx="${a}_${b}">…</span></div>`
    )
    .join("");
  // group by base to reduce calls
  const bases = {};
  pairs.forEach(([a, b]) => {
    (bases[a] = bases[a] || []).push(b);
  });
  for (const base of Object.keys(bases)) {
    try {
      const j = await httpGet(
        `https://api.frankfurter.app/latest?from=${base}&to=${bases[base].join(",")}`,
        null
      );
      for (const to of bases[base]) {
        const el = box.querySelector(`[data-fx="${base}_${to}"]`);
        if (el && j.rates && j.rates[to] != null)
          el.textContent = Number(j.rates[to]).toFixed(2);
      }
    } catch (e) {
      /* leave as … */
    }
  }
}
document.getElementById("w-fx").addEventListener("click", async () => {
  const cur = getFx().map((p) => p.join("/")).join(", ");
  const v = await window.ddPrompt(
    "通貨ペア（カンマ区切り、from/to）\n例: USD/JPY, EUR/JPY, GBP/USD",
    cur
  );
  if (v == null) return;
  const list = v
    .split(",")
    .map((s) => s.trim().toUpperCase().split("/"))
    .filter((p) => p.length === 2 && p[0] && p[1]);
  localStorage.setItem("dd.fx", JSON.stringify(list));
  renderFx();
});
renderFx();
scheduleWidget("w-fx", renderFx, 30 * 60 * 1000);

// ---------------------------------------------------------------------------
// World clock
// ---------------------------------------------------------------------------
function getWorld() {
  try {
    const s = localStorage.getItem("dd.world");
    if (s) return JSON.parse(s);
  } catch (_) {}
  return [
    { label: "NY", tz: "America/New_York" },
    { label: "LDN", tz: "Europe/London" },
  ];
}
function renderWorld() {
  if (!widgetEnabled("w-world")) return;
  const box = document.getElementById("world");
  const list = getWorld();
  const now = new Date();
  if(box.children.length!==list.length){
    box.replaceChildren(...list.map(()=>{
      const item=document.createElement("div");
      item.className="world-item";
      for(const className of ["world-city","world-time"]){
        const node=document.createElement("span");
        node.className=className;
        item.append(node);
      }
      return item;
    }));
  }
  list.forEach((city,index)=>{
    const [label,time]=box.children[index].children;
    if(label.textContent!==city.label)label.textContent=city.label;
    try{
      time.textContent=now.toLocaleTimeString("en-GB",{timeZone:city.tz,hour:"2-digit",minute:"2-digit",second:"2-digit"});
    }catch(_){time.textContent="--:--:--";}
  });
}
document.getElementById("w-world").addEventListener("click", async () => {
  const cur = getWorld().map((c) => `${c.label}:${c.tz}`).join(", ");
  const v = await window.ddPrompt(
    "都市（ラベル:タイムゾーン、カンマ区切り）\n例: NY:America/New_York, 台北:Asia/Taipei",
    cur
  );
  if (v == null) return;
  const list = v
    .split(",")
    .map((s) => s.trim().split(":"))
    .filter((p) => p.length === 2)
    .map((p) => ({ label: p[0].trim(), tz: p[1].trim() }));
  localStorage.setItem("dd.world", JSON.stringify(list));
  renderWorld();
});
renderWorld();
scheduleWidget("w-world", renderWorld, 1000);

// ---------------------------------------------------------------------------
// Pomodoro
// ---------------------------------------------------------------------------
const POMO_WORK = 25 * 60;
const POMO_BREAK = 5 * 60;
let pomoPhase = "work";
let pomoRemain = POMO_WORK;
let pomoRunning = false;
let pomoTick = null;
const pomoValEl = document.getElementById("pomo-val");
const pomoPhaseEl = document.getElementById("pomo-phase");
const pomoIcon = document.getElementById("pomo-ico");
function renderPomo() {
  pomoValEl.textContent = fmtMMSS(pomoRemain);
  pomoValEl.classList.toggle("running", pomoRunning);
  pomoPhaseEl.textContent = pomoPhase === "work" ? "集中" : "休憩";
  const duration = pomoPhase === "work" ? POMO_WORK : POMO_BREAK;
  pomoIcon.style.setProperty("--pomo-progress", (100*pomoRemain/duration)+"%");
}
function pomoToggle() {
  pomoRunning = !pomoRunning;
  if (pomoRunning && !pomoTick) {
    pomoTick = setInterval(() => {
      if (!pomoRunning) return;
      pomoRemain -= 1;
      if (pomoRemain <= 0) {
        if (pomoPhase === "work") {
          pomoPhase = "break";
          pomoRemain = POMO_BREAK;
          alert("集中終了 — 休憩しましょう");
        } else {
          pomoPhase = "work";
          pomoRemain = POMO_WORK;
          alert("休憩終了 — 集中に戻りましょう");
        }
      }
      renderPomo();
    }, 1000);
  }
  renderPomo();
}
document.getElementById("w-pomo").addEventListener("click", (e) => {
  if (e.target.id === "pomo-reset") return;
  pomoToggle();
});
document.getElementById("pomo-reset").addEventListener("click", (e) => {
  e.stopPropagation();
  pomoRunning = false;
  pomoPhase = "work";
  pomoRemain = POMO_WORK;
  renderPomo();
});
renderPomo();

// ---------------------------------------------------------------------------
// GitHub (REST, token optional for higher rate limit)
// ---------------------------------------------------------------------------
function getGh() {
  try {
    const s = localStorage.getItem("dd.github");
    if (s) return JSON.parse(s);
  } catch (_) {}
  return null; // {user, token}
}
async function renderGithub() {
  if (!widgetEnabled("w-github")) return;
  const box = document.getElementById("gh");
  const cfg = getGh();
  if (!cfg || !cfg.user) {
    box.innerHTML = `<span class="gh-empty">GitHub</span>`;
    return;
  }
  try {
    const j = await httpGet(
      `https://api.github.com/users/${encodeURIComponent(cfg.user)}`,
      cfg.token || null
    );
    box.innerHTML =
      `<span class="gh-user">@${j.login}</span>` +
      `<span class="gh-stat" title="フォロワー">👤${fmtCount(j.followers)}</span>` +
      `<span class="gh-stat" title="公開リポジトリ">📦${j.public_repos}</span>`;
  } catch (e) {
    box.innerHTML = `<span class="gh-empty">⚠️ GitHub</span>`;
  }
}
document.getElementById("w-github").addEventListener("click", event => {
  const bounds=visualRect(event.currentTarget);
  invoke("open_tool_widget",{x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2,tool:"github-panel"})
    .catch(error=>alert(String(error)));
});
window.addEventListener("storage",event=>{if(event.key==="dd.github")renderGithub();});
renderGithub();
scheduleWidget("w-github", renderGithub, 15 * 60 * 1000);

// ---------------------------------------------------------------------------
// Calendar (ICS subscription, minimal parser)
// ---------------------------------------------------------------------------

async function renderCal() {
  if (!widgetEnabled("w-cal")) return;
  const element=document.getElementById("cal-next");
  try {
    const {subscribed,events,failed}=await window.DDCalendar.read(invoke);
    const now=new Date();
    const event=events.find(item=>item.start>=now || item.end>now || item.allDay && window.DDCalendar.onDay(item,now));
    element.style.removeProperty("border-inline-start");
    if(!event){element.textContent=failed?"購読を確認":subscribed?"予定なし":"カレンダー";return;}
    element.style.setProperty("border-inline-start","3px solid "+event.color);
    const options={month:"numeric",day:"numeric",...(event.allDay?{}:{hour:"2-digit",minute:"2-digit"})};
    const time=new Intl.DateTimeFormat("ja-JP",options).format(event.start);
    element.textContent=time+" "+event.title;
  }catch {element.textContent="予定を取得できません";}
}
function configureCalendar(){return showCalendar(document.getElementById("w-cal"),true);}
function showCalendar(tile,edit=false){
  const box=visualRect(tile);
  return invoke("open_calendar",{x:box.left+box.width/2,y:box.top+box.height/2,edit})
    .catch(error=>alert("カレンダーを開けませんでした: "+error));
}
function openCalendar(event){showCalendar(event.currentTarget);}
document.getElementById("w-cal").addEventListener("click",openCalendar);
function showClockPopup(tile, style){
  if(style==="segment"||style==="analog"||style==="flip"||style==="digital"){
    const box=visualRect(tile);
    return invoke("open_clock_popup",{x:box.left+box.width/2,y:box.top+box.height/2,style})
      .catch(error=>alert("時計を開けませんでした: "+error));
  }
}
const clockPopupStyles={clock:"flip",segment:"segment",analog:"analog"};
document.getElementById("w-clock").addEventListener("click",event=>{
  if(!event.shiftKey)showClockPopup(event.currentTarget,clockStyle);
});
renderCal();
scheduleWidget("w-cal", renderCal, 15 * 60 * 1000);

// ---------------------------------------------------------------------------
// Settings (autostart toggle, reload docks)
// ---------------------------------------------------------------------------
async function autostartEnabled() {
  try {
    return await invoke("plugin:autostart|is_enabled");
  } catch (_) {
    return false;
  }
}
document.getElementById("w-settings").addEventListener("click", () => {
  settingsPage(activeDockLayout ? "widgets" : "home").catch(error => alert("設定画面を開けませんでした: " + error));
});

// ---------------------------------------------------------------------------
// App launcher
// ---------------------------------------------------------------------------
const START_APP_PATH = "dualdock:start";
const DEFAULT_APPS = (window.__DD_LINUX || window.__DD_MACOS) ? [
  { name: "スタート", path: START_APP_PATH },
  { name: "ファイル", path: "." },
  { name: "ブラウザー", path: "https://www.google.com/" },
] : [
  { name: "スタート", path: START_APP_PATH },
  { name: "エクスプローラー", path: "explorer" },
  { name: "メモ帳", path: "notepad" },
  { name: "電卓", path: "calc" },
  { name: "ブラウザー", path: "msedge" },
  { name: "ターミナル", path: "wt" },
];
let runningWindowsByPath = new Map();
let extraRunningApps = [];
let lastWindowSignature = "";
let renderedLauncherSignature;
let launcherReady=false;
let appPreviewTimer = 0;
let appPreviewEpoch = 0;
let currentPreviewPath = null;
const appAdd = document.getElementById("app-add");
let refreshingRunningApps=false, refreshRunningAppsPending=false;
let macRunningPaths = new Set();
let macDockApps = null;
let macDockAppsSignature;

async function refreshMacDockApps() {
  if(window.__DD_SAFE_MODE || window.__DD_TEST_APP)return;
  const apps=await invoke("list_dock_apps").catch(()=>null);
  if(!Array.isArray(apps))return;
  const signature=JSON.stringify(apps);
  if(signature===macDockAppsSignature)return;
  macDockApps=apps;
  macDockAppsSignature=signature;
  if(extendedDock)applySettings(latestSettings);
  renderApps();
}
const isAppRunning = path => window.__DD_MACOS
  ? macRunningPaths.has(path)
  : Boolean(runningWindowsByPath.get(path)?.length);

async function refreshMacRunningApps() {
  const apps = await invoke("list_running_apps");
  if (!Array.isArray(apps)) return;
  const paths = new Set(apps.map(app => app.path));
  const pinned = new Set(getLauncherPins().map(app => app.path));
  const extras = apps.filter(app => !pinned.has(app.path)).map(app => ({...app, transient:true}));
  const changed = JSON.stringify(extras) !== JSON.stringify(extraRunningApps);
  macRunningPaths = paths;
  extraRunningApps = extras;
  if (changed && latestSettings.show_running_apps !== false) renderApps();
  renderRunningMarks();
}

function renderRunningMarks() {
  document.querySelectorAll("#apps .app[data-path], .dock-center > .app[data-path]").forEach(button=>{
    button.classList.toggle("running",isAppRunning(button.dataset.path)&&latestSettings.running_indicator!==false);
  });
}
async function refreshRunningApps() {
  if (!widgetEnabled("w-apps") || (!window.__DD_MACOS && !secondaryDisplay && latestSettings.show_running_apps === false && latestSettings.running_indicator === false && latestSettings.window_previews === false)) return;
  if(refreshingRunningApps){refreshRunningAppsPending=true;return;}
  refreshingRunningApps=true;
  try {
    if (window.__DD_MACOS) {
      await refreshMacDockApps();
      if(latestSettings.show_running_apps !== false || latestSettings.running_indicator !== false)await refreshMacRunningApps();
      return;
    }
    const groups=await invoke("list_app_windows",{paths:[...new Set(getPinnedApps().map(app=>app.path))],currentMonitorOnly:secondaryDisplay});
    if (!Array.isArray(groups)) return;
    // Z-order changes can reorder the same windows without changing any icon source.
    const windowSignature=JSON.stringify(groups.map(group=>[group.path,[...(group.windows||[])]
      .sort((a,b)=>a.id-b.id).map(window=>[window.id,window.process,window.app_id])]));
    runningWindowsByPath=new Map(groups.map(group=>[group.path,group.windows||[]]));
    const extras=groups.filter(group=>group.extra&&group.windows?.length).map(group=>({path:group.path,name:group.name||"アプリ",transient:true}));
    const changed=JSON.stringify(extras)!==JSON.stringify(extraRunningApps);
    extraRunningApps=extras;
    const iconSourcesChanged = windowSignature !== lastWindowSignature;
    lastWindowSignature = windowSignature;
    if(iconSourcesChanged||(changed&&(secondaryDisplay||latestSettings.show_running_apps!==false)))renderApps();
    renderRunningMarks();
    const hovered=document.querySelector("#apps .app[data-path]:hover");
    if(hovered&&!currentPreviewPath)startAppPreview(hovered,hovered.dataset.path);
  }catch(_){}
  finally{
    refreshingRunningApps=false;
    if(refreshRunningAppsPending){
      refreshRunningAppsPending=false;
      queueMicrotask(refreshRunningApps);
    }
  }
}
function startAppPreview(button,path) {
    if(currentPreviewPath===path||latestSettings.window_previews===false)return;
    clearTimeout(appPreviewTimer);const token=++appPreviewEpoch;currentPreviewPath=path;
    appPreviewTimer=setTimeout(()=>{
      const windows=runningWindowsByPath.get(path)||[];
      if(token!==appPreviewEpoch||latestSettings.window_previews===false)return;
      if(!windows.length){currentPreviewPath=null;return;}
      if(!button.isConnected){currentPreviewPath=null;return;}
      const {left,top,right,bottom}=visualRect(button);
      invoke("show_app_previews",{ids:windows.map(window=>window.id),anchor:{left,top,right,bottom}})
        .then(()=>{if(token!==appPreviewEpoch)invoke("hide_app_previews").catch(()=>{});}).catch(()=>{});
    },Math.max(200,Math.min(1500,latestSettings.preview_delay||450)));
}
let previewBoot=0
const previewEnabled=()=>latestSettings.window_previews!==false
async function previewMac(path='',epoch=appPreviewEpoch){
 const request=()=>invoke('mac_panel',{provider:'all',action:path?'preview':'hide',target:path})
 try{await request()}catch{
 if(!path)return
 if(Date.now()-previewBoot>12000){
 previewBoot=Date.now()
 try{await TAURI.core.invoke('open_mini_browser',{address:'https://open.spotify.com/#sd-preview',x:0,y:0})}catch{return}
 }
 for(let i=0;i<25;i++){
 await new Promise(r=>setTimeout(r,400))
 if(epoch!==appPreviewEpoch||!previewEnabled())return
 try{await request();return}catch{}
 }
 }
}

function bindMacPreview(button,path){
 const enter=()=>{
 if(currentPreviewPath===path||!previewEnabled()||!isAppRunning(path))return
 clearTimeout(appPreviewTimer)
 const epoch=++appPreviewEpoch
 currentPreviewPath=path
 appPreviewTimer=setTimeout(()=>{
 if(epoch===appPreviewEpoch&&button.isConnected&&previewEnabled())previewMac(path,epoch)
 },Math.max(200,Math.min(1500,latestSettings.preview_delay||450)))
 }
 const leave=()=>{if(currentPreviewPath!==path)return;appPreviewEpoch++;currentPreviewPath=null;clearTimeout(appPreviewTimer);previewMac()}
 button.addEventListener('mouseenter',enter)
 button.addEventListener('mouseleave',leave)
 button.addEventListener('click',leave)
}

function bindAppPreview(button,path) {
  if(window.__DD_MACOS)return bindMacPreview(button,path);
  button.addEventListener("mouseenter",()=>startAppPreview(button,path));
  button.addEventListener("mousemove",()=>startAppPreview(button,path));
  button.addEventListener("mouseleave",()=>{currentPreviewPath=null;appPreviewEpoch++;clearTimeout(appPreviewTimer);appPreviewTimer=setTimeout(()=>invoke("hide_app_previews").catch(()=>{}),180);});
}

function getPinnedApps() {
  if(window.__DD_TEST_APP)return [window.__DD_TEST_APP];
  if(activeDockLayout)return activeDockLayout.apps;
  try {
    const s = localStorage.getItem("dd.apps");
    if (s) return JSON.parse(s);
  } catch (_) {}
  return DEFAULT_APPS.slice();
}
function getLauncherPins() {
  const pinned=getPinnedApps();
  if(!macDockApps || window.__DD_TEST_APP)return pinned;
  const start=pinned.filter(app=>app.path===START_APP_PATH);
  const custom=pinned.filter(app=>(app.path==="." || app.path.startsWith("/") || /^https?:\/\//i.test(app.path)) &&
    !macDockApps.some(native=>native.path===app.path) &&
    !DEFAULT_APPS.some(fallback=>fallback.path===app.path && fallback.name===app.name));
  return [...start,...macDockApps,...custom];
}
function getApps(){
  const pinned=getLauncherPins();
  const visible=localLauncherOnly(latestSettings)&&!window.__DD_TEST_APP
    ?pinned.filter(app=>app.path===START_APP_PATH||runningWindowsByPath.get(app.path)?.length)
    :pinned;
  const showRunning=secondaryDisplay&&!activeDockLayout&&!window.__DD_MACOS?!window.__DD_TEST_APP:latestSettings.show_running_apps!==false;
  const apps=showRunning?[...visible,...extraRunningApps.filter(app=>!visible.some(pin=>pin.path===app.path))]:visible;
  const order=readOrder(appOrderKey);
  if(macDockApps && !window.__DD_TEST_APP){
    const nativePaths=new Set([START_APP_PATH,...macDockApps.map(app=>app.path)]);
    return ordered(apps,[...nativePaths,...order.filter(path=>!nativePaths.has(path))],app=>app.path);
  }
  return ordered(apps,order,app=>app.path);
}

function saveApps(apps) {
  if(activeDockLayout){activeDockLayout.apps=apps;persistDockLayouts();return;}
  localStorage.setItem("dd.apps", JSON.stringify(apps));
  if(extendedDock)queueMicrotask(()=>applySettings(latestSettings));
}

const taskbarImportKey = "dd.taskbar-import-v1";
let taskbarImportPending;
function importTaskbarPins() {
  if(activeDockLayout)return Promise.resolve();
  if (taskbarImportPending) return taskbarImportPending;
  taskbarImportPending = (async () => {
    const pins = await invoke("list_taskbar_pins", {existingPaths: getPinnedApps().map(app => app.path)});
    const apps = getPinnedApps();
    const paths = new Set(apps.map(app => app.path.toLowerCase()));
    const added = pins.filter(pin => !paths.has(pin.path.toLowerCase()));
    if (added.length) {
      saveApps([...apps, ...added]);
      renderApps();
    }
    localStorage.setItem(taskbarImportKey, "1");
    return added.length;
  })().finally(() => { taskbarImportPending = undefined; });
  return taskbarImportPending;
}

function iconFor(app) {
  if (app.path === START_APP_PATH) return "⊞";
  if (app.icon) return app.icon;
  // fall back to first letter of the name
  return (app.name || "?").trim().charAt(0).toUpperCase();
}

async function loadLauncherIcon(app) {
  const groups = runningWindowsByPath.get(app.path) || [];
  const candidates = [app.path];
  for (const running of groups) {
    if (running.app_id) candidates.push("shell:AppsFolder\\" + running.app_id);
    if (running.process) candidates.push(running.process);
  }
  candidates.push(...groups.map(running=>"window:"+running.id));
  const size=image=>image?Math.min(image.naturalWidth,image.naturalHeight):0;
  let best=null;
  for (const candidate of [...new Set(candidates.filter(Boolean))]) {
    try {
      const source = await loadIcon(candidate);
      if (!source) continue;
      const image = await window.decodeLauncherImage(source);
      if (!image) continue;
      if (candidate===app.path) return image;
      if (size(image)>size(best)) best=image;
      if (size(best)>=192) break;
    } catch (_) {}
  }
  if(best)return best;
  return app.icon_data_url&&/^data:image\/png;base64,/.test(app.icon_data_url)
    ?window.decodeLauncherImage(app.icon_data_url):null;
}

function updateLauncherIcon(btn) {
  if (!btn.isConnected || btn._iconPending || btn._iconLoaded) return;
  btn._iconPending = true;
  loadLauncherIcon(btn._iconApp).then(icon => {
    if (!icon || !btn.isConnected) return;
    btn.querySelectorAll("img.launcher-image").forEach(node => node.remove());
    btn.prepend(icon);
    btn.querySelectorAll(".launcher-placeholder").forEach(node => node.remove());
    btn._iconLoaded = true;
  }).catch(() => {}).finally(() => { btn._iconPending = false; });
}
function refreshMissingIcons() {
  if(!widgetEnabled("w-apps"))return;
  document.querySelectorAll("#apps .app[data-path], .dock-center > .app[data-path]").forEach(updateLauncherIcon);
}

function renderApps() {
  const apps=getApps();
  const signature=JSON.stringify(apps.map(app=>[
    app, [...new Set((runningWindowsByPath.get(app.path)||[]).map(window=>JSON.stringify([window.process,window.app_id])))].sort(),
  ]));
  if(signature===renderedLauncherSignature)return;
  renderedLauncherSignature=signature;
  const pinnedApp=(!secondaryDisplay||activeDockLayout)&&readCenterPins(latestSettings).some(pin=>pin.widget==="w-apps"&&pin.control);
  if(pinnedApp)restoreCenterControl();
  currentPreviewPath=null;appPreviewEpoch++;clearTimeout(appPreviewTimer);
  const box = document.getElementById("apps");
  box.innerHTML = "";
  apps.forEach(app => {
    const btn = document.createElement("button");
    btn.className = "app";
    btn.dataset.path = app.path;
    btn.classList.toggle("running",isAppRunning(app.path)&&latestSettings.running_indicator!==false);
    const name = app.name?.trim() || app.path.split(/[\\/]/).pop() || "アプリ";
    btn.title = name;
    btn.setAttribute("aria-label",name);
    if(app.path===START_APP_PATH){
      if(window.__DD_MACOS){
        const logo=document.createElementNS("http://www.w3.org/2000/svg","svg");
        logo.setAttribute("viewBox","0 0 24 24");
        logo.setAttribute("class","start-logo-macos");
        logo.setAttribute("aria-hidden","true");
        const silhouette=document.createElementNS(logo.namespaceURI,"path");
        silhouette.setAttribute("d","M12.2 6.1c-.1-2.2 1.6-4 3.8-4.3.2 2.1-1.5 4.4-3.8 4.3z M12 7.7c1.3 0 2.4-1.1 4.2-1.1 1.7 0 3.1.8 4 2.1-3.3 1.9-3 6.1.7 7.5-.5 1.4-1.3 2.9-2.3 4.1-.9 1.1-1.6 1.9-2.8 1.9-1.3 0-2.1-.9-3.7-.9-1.7 0-2.5.9-3.8.9-1.2 0-2.1-1.1-3-2.2-2.1-2.6-3.5-6.8-1.6-10.3.9-1.8 2.6-3 4.6-3 1.6 0 2.7 1 3.7 1z");
        logo.append(silhouette);
        btn.append(logo);
      }else{
        const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
        svg.setAttribute("viewBox","0 0 24 24");
        svg.setAttribute("class","start-logo");
        svg.setAttribute("aria-hidden","true");
        for(const [x,y]of [[1,1],[13,1],[1,13],[13,13]]){
          const square=document.createElementNS(svg.namespaceURI,"rect");
          square.setAttribute("x",x);
          square.setAttribute("y",y);
          square.setAttribute("width",10);
          square.setAttribute("height",10);
          svg.append(square);
        }
        btn.append(svg);
      }
      btn._iconLoaded=true;
    }else{
      const placeholder = document.createElement("span");
      placeholder.className = "launcher-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      placeholder.textContent = iconFor(app) || "?";
      btn.append(placeholder);
    }
    btn._iconApp = app;
    if(launcherReady&&widgetEnabled("w-apps"))queueMicrotask(() => updateLauncherIcon(btn));

    btn.addEventListener("click", () => {
      if(app.path===START_APP_PATH){
        if(window.__DD_LINUX||window.__DD_MACOS){
          openSearch(btn).catch(error=>alert(String(error)));
        }else if(secondaryMonitor){
          const box=btn.getBoundingClientRect();
          const apps=getPinnedApps().filter(app=>app.path!==START_APP_PATH);
          invoke("open_secondary_start",{x:box.left+box.width/2,y:box.top+box.height/2,apps})
            .catch(error=>alert(String(error)));
        }else{
          invoke("launch_app",{path:START_APP_PATH}).catch(error=>alert(String(error)));
        }
        return;
      }
      const windows=runningWindowsByPath.get(app.path)||[];
      if(windows.length)invoke("activate_app_window",{id:windows[0].id}).catch(()=>{});
      else invoke("launch_app",{path:app.path});
    });
    bindAppPreview(btn,app.path);
    box.appendChild(btn);
  });
  box.append(appAdd);
  if(pinnedApp)applySettings(latestSettings);
  if(secondaryDisplay)drawDockFlow();
}

async function addApp() {
  const name = await window.ddPrompt("表示名（例: VS Code）");
  if (!name) return;
  const path = await window.ddPrompt(
    "コマンドまたは実行ファイルのパス\n（例: code  または  C:\\\\Program Files\\\\App\\\\app.exe）"
  );
  if (!path) return;
  const icon = await window.ddPrompt("アイコン（絵文字1文字・任意。空なら頭文字）", "");
  const list = getPinnedApps();
  list.push({
    name: name.trim(),
    path: path.trim(),
    icon: (icon || "").trim(),
  });
  saveApps(list);
  renderApps();
}

appAdd.addEventListener("click", addApp);
renderApps();
scheduleWidget("w-apps",refreshRunningApps,5000);
scheduleWidget("w-apps",refreshMissingIcons,30000);
TAURI.event?.listen("app-window-layout-changed",()=>refreshRunningApps()).catch(()=>{});
const trayToggle=document.getElementById("tray-overflow-toggle");
const inlineTray=document.getElementById("tray-inline");
const inlineTrayButtons=new Map();
let trayRevision=0;
let trayLoaded=false;
let trayLoading=false;
let cachedTrayIcons=[];
let trayCollapsed=false;
const trayIsInline=()=>secondaryMonitor&&latestSettings.secondary_tray_mode==="inline";
function renderInlineTray(icons){
  const inline=trayIsInline();
  const showAll=inline&&!trayCollapsed;
  const marker=inline?(showAll?"›":"‹"):"⌃";
  if(trayToggle.firstElementChild.textContent!==marker)trayToggle.firstElementChild.textContent=marker;
  const title=inline?(showAll?"通知領域を折りたたむ":"通知領域を展開"):"通知領域のアイコンを表示";
  if(trayToggle.title!==title){trayToggle.title=title;trayToggle.setAttribute("aria-label",title);}
  if(inline){
    trayToggle.setAttribute("aria-expanded",String(showAll));
    trayToggle.setAttribute("aria-controls","tray-inline");
    trayToggle.removeAttribute("aria-haspopup");
  }else{
    trayToggle.removeAttribute("aria-expanded");
    trayToggle.removeAttribute("aria-controls");
    trayToggle.setAttribute("aria-haspopup","dialog");
  }
  const visible=new Set(latestSettings.tray_visible_icons||[]);
  const trayPins=new Set(readCenterPins(latestSettings).filter(pin=>pin.widget==="w-tray"&&pin.control?.startsWith("tray:")).map(pin=>pin.control.slice(5)));
  const selected=icons.filter(icon=>showAll||(!secondaryMonitor&&visible.has(icon.preference_key))||trayPins.has(icon.preference_key));
  const previousPins=centerControls.filter(entry=>entry.key?.startsWith("tray:")).map(entry=>entry.button);
  const hidden=selected.every(icon=>trayPins.has(icon.preference_key));
  let layoutChanged=inlineTray.hidden!==hidden;
  if(layoutChanged)inlineTray.hidden=hidden;
  const active=new Set(selected.map(icon=>icon.id));
  for(const [id,button] of inlineTrayButtons){
    if(!active.has(id)){
      layoutChanged=true;
      centerControls.find(entry=>entry.button===button)?.placeholder.remove();
      button.remove();
      inlineTrayButtons.delete(id);
    }
  }
  for(const icon of selected){
    let button=inlineTrayButtons.get(icon.id);
    if(!button){
      layoutChanged=true;
      button=document.createElement("button");
      button.type="button";button.className="tray-icon";button.dataset.trayId=icon.id;button.dataset.trayKey=icon.preference_key;
      const image=document.createElement("img");image.alt="";button.append(image);
      const action=value=>invoke("tray_action",{id:icon.id,action:value}).catch(error=>alert(String(error)));
      button.addEventListener("click",()=>action("left"));
      button.addEventListener("dblclick",()=>action("double"));
      button.addEventListener("contextmenu",event=>{
        event.preventDefault();event.stopPropagation();
        widgetMenus.show([centerPinItem("w-tray",centerControlKey(button)),["常駐アプリのメニューを開く",()=>action("right")]])
          .catch(error=>alert(String(error)));
      });
      inlineTrayButtons.set(icon.id,button);
      inlineTray.append(button);
    }
    const tooltip=icon.tooltip||"常駐アプリ";
    if(button.title!==tooltip){button.title=tooltip;button.setAttribute("aria-label",tooltip);}
    if(button.firstChild.getAttribute("src")!==icon.image)button.firstChild.src=icon.image;
  }
  const targetPins=widgetEnabled("w-tray")?[...new Set(trayPins)].map(key=>[...inlineTrayButtons.values()].find(button=>button.dataset.trayKey===key)).filter(Boolean):[];
  if(layoutChanged)queueMicrotask(drawDockFlow);
  if(previousPins.some(button=>!targetPins.includes(button))||targetPins.some(button=>!previousPins.includes(button))){
    applySettings(latestSettings);
  }
}
function syncInlineTray(){
  trayToggle.hidden=false;
  renderInlineTray(cachedTrayIcons);
  if(trayLoaded||trayLoading)return;
  trayLoading=true;
  const revision=trayRevision;
  invoke("get_tray_icons").then(icons=>{
    if(revision===trayRevision&&Array.isArray(icons))acceptTraySnapshot(icons);
  }).catch(()=>{}).finally(()=>{trayLoading=false;});
}
function acceptTraySnapshot(icons){
  trayRevision++;
  trayLoaded=true;
  cachedTrayIcons=icons;
  renderInlineTray(icons);
}
{
  TAURI.event.listen("tray-icons",event=>acceptTraySnapshot(event.payload));
  inlineTray.addEventListener("wheel",event=>{
    if(inlineTray.scrollWidth<=inlineTray.clientWidth)return;
    event.preventDefault();event.stopPropagation();
    inlineTray.scrollLeft+=(event.deltaX||event.deltaY)*(event.deltaMode===1?20:event.deltaMode===2?inlineTray.clientWidth:1);
  },{passive:false});
}
function openTrayPopup(){
  const box=visualRect(trayToggle);
  return invoke("toggle_tray_popup",{x:box.left+box.width/2,y:box.top+box.height/2,includeVisible:secondaryMonitor});
}
trayToggle.addEventListener("click",()=>{
  if(trayIsInline()){
    trayCollapsed=!trayCollapsed;
    renderInlineTray(cachedTrayIcons);
    return;
  }
  openTrayPopup().catch(error=>alert("通知領域を開けませんでした: "+error));
});

const dropDock=document.getElementById("dock");
const externalWidget="application/x-dualdock-widget";
let dragSource=null;
let suppressDockClick=false;
const dropMarker=document.createElement("div");
dropMarker.className="dock-drop-marker";
dropMarker.hidden=true;
document.body.append(dropMarker);
function showDropMarker(target, before) {
  dropMarker.hidden=!target;
  if(!target)return;
  const rect=visualRect(target);
  const bounds=dropDock.getBoundingClientRect();
  const x=Math.min(bounds.right-3,Math.max(bounds.left+3,before?rect.left:rect.right));
  dropMarker.style.left=x+"px";
  dropMarker.style.top=(rect.top+3)+"px";
  dropMarker.style.height=Math.max(8,rect.height-6)+"px";
}
function restoreQuickOrder(){
  const quick=document.getElementById("w-quick");
  quick.append(...ordered([...quick.querySelectorAll("button[data-ms]")],readOrder(quickOrderKey),button=>button.dataset.ms));
}
restoreQuickOrder();

function stopWidgetDrag(){
  const source=dragSource;
  if(!source)return;
  dragSource=null;
  showDropMarker(null);
  document.body.classList.remove("dock-dragging");
  source.element.classList.remove("dragging-widget");
  if(source.element.hasPointerCapture(source.pointerId))source.element.releasePointerCapture(source.pointerId);
  if(source.started)window.magnifyController?.resume();
}

dropDock.addEventListener("pointerdown",event=>{
  stopWidgetDrag();
  suppressDockClick=false;
  if(event.button!==0||event.target.closest("input,textarea")||(!event.shiftKey&&!document.querySelector("#x-stack:not([hidden]):not([inert]),[data-stack-instance]:not([hidden]):not([inert])")))return;
  const centerItem=centerPinElement(event.target);
  const widget=centerItem?.owner||event.target.closest("section.widget");
  if(!widget||widget.classList.contains("launcher-continuation"))return;
  const element=centerItem?.item||event.target.closest("button,[data-widget-control]")||widget;
  if(event.shiftKey)event.preventDefault();
  dragSource={stackOnly:!event.shiftKey,widget,element,center:!!centerItem,pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:false};
},true);
window.addEventListener("pointermove",event=>{
  const source=dragSource;
  if(!source||event.pointerId!==source.pointerId)return;
  if(!source.started){
    if(Math.hypot(event.clientX-source.x,event.clientY-source.y)<6)return;
    source.started=true;
    if(source.element.isConnected)source.element.setPointerCapture(source.pointerId);
    source.element.classList.add("dragging-widget");
    document.body.classList.add("dock-dragging");
    window.magnifyController?.pause();
  }
  const under=document.elementFromPoint(event.clientX,event.clientY);
  const stackTarget=under?.closest("#x-stack,[data-stack-instance]");
  const destination=stackTarget?{target:stackTarget}:source.stackOnly?null:dragDestination(source,under);
  showDropMarker(destination?.target,destination&&beforeTarget(destination.target,event.clientX));
  event.preventDefault();
},true);
window.addEventListener("pointerup",event=>{
  const source=dragSource;
  if(!source||event.pointerId!==source.pointerId)return;
  const target=source.started?document.elementFromPoint(event.clientX,event.clientY):null;
  suppressDockClick=source.started;
  stopWidgetDrag();
  if(!source.started)return;
  event.preventDefault();
  const stackTarget=target?.closest("#x-stack,[data-stack-instance]")||(target?.closest(".visual-stack")&&visualStack?.trigger);
  if(stackTarget){
    const app=source.element.closest(".app[data-path]");
    stackDrop(stackTarget,app?{kind:"app",id:app.dataset.path,name:app.title||app.dataset.path}:
      {kind:"widget",id:source.widget.id,name:window.DD_CATALOG.find(r=>r.id===source.widget.id)?.title||source.widget.title||source.widget.id});
    return;
  }
  if(source.stackOnly)return;
  if(target&&dropDock.contains(target)){
    if(!source.center&&!activeDockLayout&&secondaryDisplay&&dockFlow?.compact&&source.widget.id!=="w-apps"){
      const {left,right}=dropDock.getBoundingClientRect();
      const placement=event.clientX<(left+right)/2?"secondary-left":"secondary";
      const targetLane=target.closest(".dock-lane");
      const currentLane=source.widget.closest(".dock-lane");
      if(!targetLane||targetLane!==currentLane){
        moveWidgetToDisplay(source.widget.id,placement).catch(error=>alert(String(error)));
        return;
      }
    }
    reorderDock(source,target,event.clientX);
    return;
  }
  if(source.center&&source.element!==source.widget)return;
  transferDockWidget(source.widget.id).catch(error=>alert(String(error)));
},true);
window.addEventListener("pointercancel",stopWidgetDrag);
window.addEventListener("blur",()=>{if(!dragSource?.started)stopWidgetDrag();});
dropDock.addEventListener("click",event=>{
  if(suppressDockClick||event.shiftKey){
    suppressDockClick=false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
},true);
function moveWidgetToDisplay(id,display){
  return invoke("move_dock_widget",{id,display});
}
async function transferDockWidget(id){
  const destination=await invoke("widget_drop_display");
  if(!destination)return;
  const destinationKey=layoutKeyForScreen(destination.screen_index);
  const targetLayouts=readDockLayouts(destinationKey);
  const targetLayout=targetLayouts.layouts.find(layout=>layout.id===targetLayouts.active);
  const sourceLayout=activeDockLayout;
  if(!sourceLayout||!targetLayout)await moveWidgetToDisplay(id,destination.display);
  if(targetLayout&&!targetLayout.visible.includes(id)){
    targetLayout.visible.push(id);
    localStorage.setItem(destinationKey,JSON.stringify(targetLayouts));
  }
  if(sourceLayout){
    sourceLayout.visible=sourceLayout.visible.filter(widget=>widget!==id);
    sourceLayout.settings.center_pins=readCenterPins(sourceLayout.settings).filter(pin=>pin.widget!==id);
    sourceLayout.settings.center_widget=null;
    sourceLayout.settings.center_control=null;
    persistDockLayouts();
    applySettings(sharedDockSettings);
  }
}
function beforeTarget(target,x) {
  const rect=visualRect(target);
  return x<rect.left+rect.width/2;
}
function centerPinElement(target){
  const item=target?.closest(".dock-center > *");
  if(!item)return null;
  const moved=centerControls.find(entry=>entry.button===item);
  const owner=moved?.owner||item;
  const control=moved&&owner.id!=="dock-menu-button"?moved.key:null;
  const index=readCenterPins(latestSettings).findIndex(pin=>pin.widget===owner.id&&(pin.control||null)===control);
  return index<0?null:{item,owner,index};
}
function dragDestination({widget,element,center},target) {
  if(!target||!dropDock.contains(target))return null;
  if(center){
    const anchor=centerPinElement(target)?.item;
    return anchor&&anchor!==element?{moving:element,target:anchor}:null;
  }
  let moving=widget, anchor=target.closest("section.widget");
  if(element.matches(".app[data-path]")&&target.closest("#apps")){
    moving=element;
    anchor=target.closest(".app[data-path]")||[...document.querySelectorAll("#apps .app[data-path]")].at(-1);
    if(macDockApps && [moving,anchor].some(button=>button?.dataset.path===START_APP_PATH ||
      macDockApps.some(app=>app.path===button?.dataset.path)))return null;
  }else if(element.matches("#w-quick button[data-ms]")&&target.closest("#w-quick")){
    moving=element;
    anchor=target.closest("button[data-ms]");
  }
  const sameKind=anchor&&(anchor.parentElement===moving.parentElement||moving.matches("section.widget")&&anchor.matches("section.widget"));
  return sameKind&&anchor!==moving?{moving,target:anchor}:null;
}
function moveRelative(moving,target,x){
  if(!target||moving===target)return false;
  target.parentElement.insertBefore(moving,beforeTarget(target,x)?target:target.nextSibling);
  return true;
}
function reorderDock(source,target,x){
  const destination=dragDestination(source,target);
  if(!destination||!moveRelative(destination.moving,destination.target,x))return;
  if(source.center){
    const pins=readCenterPins(latestSettings);
    const visible=[...centerDockLane.children].map(centerPinElement).filter(Boolean).map(entry=>entry.index);
    const positions=[...visible].sort((a,b)=>a-b);
    const reordered=pins.slice();
    positions.forEach((index,offset)=>{reordered[index]=pins[visible[offset]];});
    saveDockLayoutSettings({...latestSettings,center_widget:null,center_control:null,center_pins:reordered})
      .catch(error=>{applySettings(latestSettings);alert(String(error));});
    return;
  }
  if(destination.moving.matches(".app[data-path]")){
    const current=[...document.querySelectorAll("#apps .app[data-path]")].map(button=>button.dataset.path);
    const order=[...new Set([...current,...readOrder(appOrderKey)])].slice(0,500);
    if(activeDockLayout){activeDockLayout.appOrder=order;persistDockLayouts();}
    else localStorage.setItem(appOrderKey,JSON.stringify(order));
    return;
  }
  if(destination.moving.matches("#w-quick button[data-ms]")){
    localStorage.setItem(quickOrderKey,JSON.stringify([...document.querySelectorAll("#w-quick button[data-ms]")].map(button=>button.dataset.ms)));
    return;
  }
  const order=dockWidgets(dropDock).filter(tile=>!secondaryDisplay||!tile.hidden).map(tile=>tile.id);
  if(secondaryDisplay&&!activeDockLayout){localStorage.setItem(secondaryOrderKey,JSON.stringify(order));return;}
  const settings=structuredClone(latestSettings);
  settings.widget_order=order;
  saveDockLayoutSettings(settings).catch(error=>{
    applySettings(latestSettings);alert("並び順を保存できませんでした: "+error);
  });
}
function externalDropTarget(target){
  return target.closest("section.widget")||dockWidgets(dropDock).filter(tile=>!tile.hidden).at(-1);
}
dropDock.addEventListener("dragover",event=>{
  if(!event.dataTransfer.types.includes(externalWidget))return;
  event.preventDefault();
  event.dataTransfer.dropEffect="move";
  const target=externalDropTarget(event.target);
  showDropMarker(target,target===event.target.closest("section.widget")&&beforeTarget(target,event.clientX));
});
dropDock.addEventListener("dragleave",event=>{if(!dropDock.contains(event.relatedTarget))showDropMarker(null);});
dropDock.addEventListener("drop",event=>{
  if(!event.dataTransfer.types.includes(externalWidget))return;
  event.preventDefault();
  showDropMarker(null);
  const id=event.dataTransfer.getData(externalWidget);
  const tile = document.getElementById(id);
  if(!tile || !tile.classList.contains("widget"))return;
  const settings = structuredClone(latestSettings);
  if(!activeDockLayout)settings.widget_display={...settings.widget_display,[id]:placementWhenAdded(id)};
  settings.hidden_widgets = (settings.hidden_widgets || []).filter(key => key !== id);
  if(tile.classList.contains("extra-widget"))settings.enabled_extras=[...new Set([...(settings.enabled_extras||[]),id])];
  const target = externalDropTarget(event.target);
  const order=[...(settings.widget_order || []), ...[...dropDock.querySelectorAll("section.widget")].map(el=>el.id)];
  settings.widget_order=[...new Set(order)].filter(key=>key!==id);
  const index=target?settings.widget_order.indexOf(target.id):-1;
  const before=target===event.target.closest("section.widget")&&beforeTarget(target,event.clientX);
  settings.widget_order.splice(index<0?settings.widget_order.length:index+Number(!before),0,id);
  if(activeDockLayout&&!activeDockLayout.visible.includes(id))activeDockLayout.visible.push(id);
  saveDockLayoutSettings(settings).catch(()=>{});
});
const resizeDock=document.getElementById("dock");
let resizeHoverTarget;
let dockResize;
let previewPending=false;
let queuedDockSize;
let resizeWork=Promise.resolve();
function flushDockSize(){
  if(previewPending||!queuedDockSize)return;
  const settings=queuedDockSize;
  queuedDockSize=null;
  previewPending=true;
  resizeWork=resizeWork.then(()=>invoke("preview_dock_size",{settings}))
    .catch(error=>console.warn("Dock resize preview",error)).finally(()=>{
      previewPending=false;
      flushDockSize();
    });
}
function resizeFrameBounds(){
  const frame=getComputedStyle(resizeDock,"::before");
  const width=document.documentElement.clientWidth;
  const height=document.documentElement.clientHeight;
  const frameHeight=parseFloat(frame.height);
  const top=frame.top==="auto"?height-parseFloat(frame.bottom)-frameHeight:parseFloat(frame.top);
  return {left:parseFloat(frame.left),right:width-parseFloat(frame.right),top,bottom:top+frameHeight};
}
function resizeSurface(event){
  const target=event.target;
  if(window.__DD_SAFE_MODE || !(target instanceof Element))return false;
  if(!resizeDock.contains(target) && target!==document.body && target!==document.documentElement)return false;
  if(target.closest("button,input,select,a,[role=button],[draggable=true],.app,section.widget:not(.launcher):not(.launcher-continuation)"))return false;
  const {left,right,top,bottom}=resizeFrameBounds();
  const {clientX:x,clientY:y}=event;
  if(x<left || x>=right || y<top || y>=bottom)return false;
  const border=5;
  return Math.min(x-left,right-x,y-top,bottom-y)<border;
}
function resizeDirection(event){
  const {left:frameLeft,right:frameRight}=resizeFrameBounds();
  const left=latestSettings.align==="right" || (latestSettings.align==="center" && event.clientX<(frameLeft+frameRight)/2);
  return {left,cursor:left===(latestSettings.edge==="top")?"nesw-resize":"nwse-resize"};
}
function clearResizeHover(){
  resizeHoverTarget?.classList.remove("dock-resize-hover");
  resizeHoverTarget=null;
}
function indicateResize(event){
  if(dockResize)return;
  if(!resizeSurface(event)){clearResizeHover();return;}
  if(resizeHoverTarget!==event.target){
    clearResizeHover();
    resizeHoverTarget=event.target;
    resizeHoverTarget.classList.add("dock-resize-hover");
  }
  document.body.style.setProperty("--dock-resize-cursor",resizeDirection(event).cursor);
}
document.addEventListener("pointerover",indicateResize,true);
document.addEventListener("pointermove",indicateResize,true);
document.addEventListener("pointerout",event=>{
  if(!event.relatedTarget && !dockResize)clearResizeHover();
});
function dockSizeAt(event){
  const {settings,x,y,screenWidth,left}=dockResize;
  const dx=(event.screenX-x)*(left?-1:1)*(settings.align==="center"?2:1);
  const dy=(event.screenY-y)*(settings.edge==="top"?1:-1);
  const clamp=(value,min,max)=>Math.min(max,Math.max(min,Math.round(value)));
  return {...settings,width_pct:clamp(settings.width_pct+100*dx/screenWidth,30,100),
    height:clamp(settings.height+dy,36,160)};
}
document.addEventListener("pointerdown",event=>{
  if(dockResize || event.button!==0 || !resizeSurface(event))return;
  indicateResize(event);
  event.stopImmediatePropagation();
  event.preventDefault();
  stopWidgetDrag();
  dockResize={pointerId:event.pointerId,settings:structuredClone(activeDockLayout?sharedDockSettings:latestSettings),x:event.screenX,y:event.screenY,screenWidth:screen.width,left:resizeDirection(event).left};
  resizeDock.setPointerCapture(event.pointerId);
  document.body.classList.add("dock-resizing");
  window.magnifyController?.pause();
},true);
resizeDock.addEventListener("pointermove",event=>{
  if(dockResize?.pointerId!==event.pointerId)return;
  const next=dockSizeAt(event);
  if(next.width_pct===dockResize.lastWidth && next.height===dockResize.lastHeight)return;
  dockResize.lastWidth=next.width_pct;
  dockResize.lastHeight=next.height;
  queuedDockSize=next;
  flushDockSize();
});
function finishDockResize(event,commit){
  if(dockResize?.pointerId!==event.pointerId)return;
  const initial=dockResize.settings;
  const settings=commit?dockSizeAt(event):null;
  const changed=settings&&(settings.width_pct!==initial.width_pct||settings.height!==initial.height);
  dockResize=null;
  clearResizeHover();
  queuedDockSize=null;
  document.body.classList.remove("dock-resizing");
  window.magnifyController?.resume();
  resizeWork=resizeWork.then(()=>changed?invoke("apply_settings",{settings,respawn:false})
    :invoke("preview_dock_size",{settings:null})).catch(error=>alert(String(error)));
}
resizeDock.addEventListener("pointerup",event=>finishDockResize(event,true));
resizeDock.addEventListener("lostpointercapture",event=>finishDockResize(event,false));

function openSearch(tile=document.getElementById("dock"),query="",preview=false){
  const box=visualRect(tile);
  const apps=new Map([...getPinnedApps(),...getApps()].map(app=>[app.path,app]));
  apps.delete(START_APP_PATH);
  return invoke("open_launcher_search",{x:box.left+box.width/2,y:box.top+box.height/2,apps:[...apps.values()],query,preview});
}
const extraWidgets = window.installExtras({invoke,httpGet,getCity,scheduleWidget,widgetEnabled,initialSettings,secondaryDisplay,analogSvg,openMiniBrowser,openSearch,showMenu:items=>widgetMenus.show(items)});
const systemWidgets=window.installSystemWidgets({invoke,widgetEnabled,scheduleWidget,openMiniBrowser,
  restorePinsFor:id=>{if(readCenterPins(latestSettings).some(pin=>pin.widget===id&&pin.control))applySettings(latestSettings);},
  getSettings:()=>latestSettings,applySettings:settings=>invoke("apply_settings",{settings,respawn:false})});

async function openMiniBrowser(tile,address,nas=false){
  if(!address)address=(await window.ddPrompt("ミニブラウザーで開くURL（http:// または https://）","https://"))?.trim();
  if(!address||address==="https://")return;
  const box=visualRect(tile);
  return invoke("open_mini_browser",{address,x:box.left+box.width/2,y:box.top+box.height/2,nas});
}
TAURI.event.listen("recycle-mini-browser",()=>openMiniBrowser(document.getElementById("x-recycle-bin")).catch(error=>alert(String(error))));
TAURI.event.listen("recycle-center-pin",()=>toggleCenterPin("x-recycle-bin").catch(error=>alert(String(error))));
const miniBrowserSites={
  "w-ai":"https://chatgpt.com/",
  "w-github":"https://github.com/",
  "x-tiktok":"https://www.tiktok.com/",
  "x-whatsapp":"https://web.whatsapp.com/",
  "x-gemini-web-usage":"https://gemini.google.com/",
  "x-muse-usage":"https://muse.ai/",
};

// Each implemented widget gets actions plus its settings and visibility controls.
const widgetMenus=window.installWidgetMenus(invoke);

async function saveDockLayoutSettings(settings){
  if(!activeDockLayout)return invoke("apply_settings",{settings,respawn:false});
  activeDockLayout.settings={
    ...activeDockLayout.settings,
    widget_order:settings.widget_order||[],
    center_widget:null,
    center_control:null,
    center_pins:readCenterPins(settings),
  };
  persistDockLayouts();
  applySettings(sharedDockSettings);
}
function selectDockLayout(id){
  dockLayouts.active=id;
  activeDockLayout=dockLayouts.layouts.find(layout=>layout.id===id)||null;
  persistDockLayouts();
  applySettings(sharedDockSettings);
  renderedLauncherSignature=null;
  renderApps();
}
async function createDockLayout(){
  const name=(await window.ddPrompt("新しいドックの名前", ""))?.trim().slice(0,40);
  if(!name)return;
  const id=crypto.randomUUID();
  dockLayouts.layouts.push({
    id,name,visible:["w-apps"],
    apps:[],appOrder:[],
    settings:{widget_order:[],center_widget:null,center_control:null,center_pins:[],show_running_apps:false},
  });
  selectDockLayout(id);
}
function showDockLayouts(){
  if(extendedDock){alert("画面をまたいで連結している場合は、個別ドックへ切り替えてから利用できます。");return;}
  const box=visualRect(dockLayoutButton);
  const mark=id=>dockLayouts.active===id?"✓ ":"";
  return widgetMenus.show([
    [mark(null)+"標準ドック",()=>selectDockLayout(null)],
    ...dockLayouts.layouts.map(layout=>[mark(layout.id)+layout.name,()=>selectDockLayout(layout.id)]),
    dockLayouts.layouts.length<12?["＋ 新しいドックを作る",createDockLayout]:null,
    activeDockLayout?["表示ウィジェットを選ぶ",()=>settingsPage("widgets")]:null,
  ],{x:box.left+box.width/2,y:box.top+box.height/2});
}
dockLayoutButton.addEventListener("click",()=>{
  showDockLayouts()?.catch(error=>alert(String(error)));
});
TAURI.event.listen("dock-layout-menu-requested",()=>showDockLayouts()?.catch(error=>alert(String(error))));
dockMenuButton.addEventListener("contextmenu",event=>{
  event.preventDefault();event.stopPropagation();
  widgetMenus.show([
    ["ドックメニューを開く",()=>dockMenuButton.click()],
    ["ドックを切り替え",showDockLayouts],
    centerPinItem("dock-menu-button"),
    ["SpanDock を終了",()=>invoke("quit_app")],
  ])
    .catch(error=>alert(String(error)));
});
for(const button of document.querySelectorAll("#w-quick button[data-ms]")){
  const show=event=>{
    event.preventDefault();event.stopPropagation();
    const box=visualRect(button);
    const anchor={x:box.left+box.width/2,y:box.top+box.height/2};
    const pane = button.dataset.ms;
    if(window.__DD_MACOS && pane==="display"){
      const open = () => invoke("open_system_settings",{panel:pane});
      const action = event.type==="contextmenu"
        ? widgetMenus.show([["Macのシステム設定を開く",open],centerPinItem("w-quick",centerControlKey(button))],anchor)
        : open();
      action.catch(error=>alert(String(error)));
      return;
    }
    if(pane==="sound"&&event.type==="click"){
      openVolumePopup(button);
      return;
    }
    if(button.dataset.ms==="task-view"){
      const open=()=>openTaskView(anchor);
      const action=event.type==="contextmenu"?widgetMenus.show([["ウィンドウ一覧を開く",open],["ミニブラウザーでURLを開く…",()=>openMiniBrowser(button)],centerPinItem("w-quick",centerControlKey(button))],anchor):open();
      action.catch(error=>alert("ウィンドウ一覧を開けませんでした: "+error));
      return;
    }
    const details=window.__DD_MACOS&&(pane==="network-wifi"||pane==="bluetooth")
      ? async()=>showLinuxQuickMenu(await systemWidgets.quickMenu(pane),anchor)
      : undefined;
    systemWidgets.quickMenu(pane,details).then(items=>{
      if(event.type==="contextmenu")items.push(["ミニブラウザーでURLを開く…",()=>openMiniBrowser(button)],centerPinItem("w-quick",centerControlKey(button)));
      return (window.__DD_LINUX||window.__DD_MACOS)?showLinuxQuickMenu(items,anchor):widgetMenus.show(items,anchor);
    })
      .catch(error=>alert("クイック設定を開けませんでした: "+error));
  };
  if(window.__DD_MACOS){
    const labels={"network-wifi":"Wi-Fi設定","bluetooth":"Bluetooth設定","display":"ディスプレイ設定","sound":"サウンド設定","task-view":"Mission Control"};
    button.title=labels[button.dataset.ms];
    button.setAttribute("aria-label",button.title);
  }
  button.addEventListener("click",show);
  button.addEventListener("contextmenu",show);
}
function openVolumePopup(tile){
  const box=visualRect(tile);
  return invoke("open_volume_popup",{x:box.left+box.width/2,y:box.top})
    .catch(error=>alert("音量コントロールを開けませんでした: "+error));
}
const openTarget=path=>invoke("launch_app",{path});
const settingsPage=page=>invoke("open_settings",{page,layoutId:activeDockLayout?.id});
TAURI.event.listen("dock-insert-requested",({payload})=>{
  const index=["stack","widget","app"].indexOf(payload);
  const action=dockInsertionActions?.[index]?.[1];
  if(action)Promise.resolve().then(action).catch(error=>alert(String(error)));
});
TAURI.event.listen("dock-widget-settings-requested",()=>settingsPage("widgets").catch(error=>alert(String(error))));
const refreshWidget=async id=>{for(const job of jobs.filter(j=>j.id===id))await job.task();};
const hideWidget=async id=>{
  if(activeDockLayout)activeDockLayout.visible=activeDockLayout.visible.filter(key=>key!==id);
  const settings=structuredClone(latestSettings);
  settings.hidden_widgets=[...new Set([...(settings.hidden_widgets||[]),id])];
  settings.enabled_extras=(settings.enabled_extras||[]).filter(key=>key!==id);
  await saveDockLayoutSettings(settings);
};
const isCenterPinned=(id,control=null)=>readCenterPins(latestSettings).some(pin=>pin.widget===id&&(pin.control||null)===control);
function toggleCenterPin(id,control=null){
  let pins=readCenterPins(latestSettings);
  if(isCenterPinned(id,control))pins=pins.filter(pin=>pin.widget!==id||(pin.control||null)!==control);
  else pins=[...pins.filter(pin=>pin.widget!==id||control&&pin.control),{widget:id,control}];
  return saveDockLayoutSettings({...latestSettings,center_widget:null,center_control:null,center_pins:pins});
}
function centerPinItem(id,control=null){
  if(extendedDock)return null;
  const label=isCenterPinned(id,control)?"中央固定を解除":control?.startsWith("app:")?"このアイコンを中央に固定":control?"このボタンを中央に固定":id==="w-apps"?"アプリ欄を中央に固定":"このウィジェットを中央に固定";
  return [label,()=>toggleCenterPin(id,control)];
}
function openXMini(view){
  const box=visualRect(document.getElementById("w-sns"));
  return invoke("open_x_mini",{view,x:box.left+box.width/2,y:box.top+box.height/2});
}
function instagramAddress(rows){
  const username=rows.length===1?rows[0].id:"";
  return username&&!/^\d+$/.test(username)?"https://www.instagram.com/"+encodeURIComponent(username)+"/":"https://www.instagram.com/";
}
function youtubeAddress(rows){
  const channel=rows.length===1?rows[0].id:"";
  if(/^UC[A-Za-z0-9_-]{22}$/.test(channel))return "https://www.youtube.com/channel/"+encodeURIComponent(channel);
  if(channel.startsWith("@"))return "https://www.youtube.com/@"+encodeURIComponent(channel.slice(1));
  return "https://www.youtube.com/";
}
function snsServiceMenu(id,platform){
  const tile=document.getElementById(id);
  const snapshots=window.DDSns.snapshot(platform);
  let address="https://x.com/home";
  if(platform==="youtube")address=youtubeAddress(snapshots);
  if(platform==="instagram")address=instagramAddress(snapshots);
  const items=[["ミニブラウザーで開く",()=>platform==="x"?openXMini("home"):openMiniBrowser(tile,address)]];
  if(platform==="x")items.push(
    ["DMを見る（ミニウィンドウ）",()=>openXMini("messages")],
    ["リプライ・メンションを見る（ミニウィンドウ）",()=>openXMini("mentions")],
    ["通知を見る（ミニウィンドウ）",()=>openXMini("notifications")],
    ["DMを通常のブラウザーで開く",()=>openTarget("https://x.com/messages")]
  );
  items.push(
    ["通常のブラウザーで開く",()=>openTarget(address)],
    ["アカウント一覧",()=>openSnsPanel(tile,platform)],
    ["アカウント設定",()=>openSnsPanel(tile,platform,true)],
    [platform==="youtube"?"チャンネル登録者数を更新":"フォロワー数を更新",()=>refreshSns(platform)]
  );
  return items;
}
const menuActions={
  "w-clock":()=>[["時計を拡大",()=>showClockPopup(document.getElementById("w-clock"),clockStyle)],["カレンダーを開く",()=>showCalendar(document.getElementById("w-clock"))],["日付と時刻の設定",()=>openTarget("ms-settings:dateandtime")],["時計の外観",()=>settingsPage("appearance")]],
  "w-weather":original=>[["天気の詳細を開く",()=>original("w-weather")],["都市を変更",changeCity],["天気を更新",updateWeather]],
  "w-sys":original=>[["システムモニターを開く",()=>original("w-sys")],["使用状況を更新",updateSystem],["Windowsのシステム情報",()=>openTarget("ms-settings:about")]],
  "w-sns":()=>snsServiceMenu("w-sns","x"),
  "w-sns-youtube":()=>snsServiceMenu("w-sns-youtube","youtube"),
  "w-sns-instagram":()=>snsServiceMenu("w-sns-instagram","instagram"),
  "w-ai":()=>[["使用量・残り枠を管理／追加",()=>openAIUsage(document.getElementById("w-ai"))],["使用量を更新",renderAi],["ChatGPTを開く",()=>openTarget("https://chatgpt.com/")],["Claudeを開く",()=>openTarget("https://claude.ai/")],["Geminiを開く",()=>openTarget("https://gemini.google.com/")]],
  "w-time-tools":(original,event)=>{
    const control=event.target.closest("[data-widget-control]")?.id;
    const timer=[[timerRunning?"タイマーを一時停止":"タイマーを開始",timerToggle],["タイマーの時間を変更",timerSetLength],["タイマーをリセット",()=>original("timer-reset")]];
    const stopwatch=[[swRunning?"ストップウォッチを一時停止":"ストップウォッチを開始",swToggle],["ストップウォッチをリセット",()=>original("sw-reset")]];
    return control==="tt-timer"?timer:control==="tt-sw"?stopwatch:[...timer,...stopwatch];
  },
  "w-todo":original=>[["タスクを追加",()=>original("todo-add")],["先頭の未完了タスクを完了",()=>{const list=getTodos(),i=list.findIndex(t=>!t.done);if(i>=0){list[i].done=true;saveTodos(list);renderTodos();}}],["完了タスクを一覧から除外",()=>{saveTodos(getTodos().filter(t=>!t.done));renderTodos();}]],
  "w-memo":original=>[["メモを編集",()=>original("w-memo")]],
  "w-disk":()=>[["エクスプローラー",()=>openTarget("shell:MyComputerFolder")],["ストレージ設定",()=>openTarget("ms-settings:storagesense")],["更新",renderDisks]],
  "w-crypto":original=>[["銘柄を変更",()=>original("w-crypto")],["更新",renderCrypto]],
  "w-fx":original=>[["通貨ペアを変更",()=>original("w-fx")],["更新",renderFx]],
  "w-world":original=>[["都市・タイムゾーンを変更",()=>original("w-world")],["更新",renderWorld]],
  "w-pomo":original=>[[pomoRunning?"一時停止":"開始",pomoToggle],["集中時間にリセット",()=>original("pomo-reset")]],
  "w-github":original=>[["GitHubアカウントを設定",()=>original("w-github")],["GitHubを開く",()=>openTarget("https://github.com/")],["更新",renderGithub]],
  "w-cal":original=>[["カレンダーを開く",()=>original("w-cal")],["購読カレンダーと色を設定",configureCalendar],["予定を更新",renderCal]],
  "w-quick":()=>[["Wi-Fi",()=>openTarget("ms-settings:network-wifi")],["Bluetooth",()=>openTarget("ms-settings:bluetooth")],["画面",()=>openTarget("ms-settings:display")],["サウンド",()=>openTarget("ms-settings:sound")],["ウィンドウ一覧",()=>openTaskView()]],
  "w-tray":()=>[["常駐アプリのポップアップを開く",openTrayPopup],["Windowsタスクバーの設定",()=>openTarget("ms-settings:taskbar")]],
  "w-apps":(original,event)=>{
    const items=[["アプリ・ファイルを検索",()=>openSearch(document.getElementById("w-apps"))],["アプリを追加",addApp],["Windowsタスクバーの固定アプリを取り込む",async()=>{
      try {
        const added=await importTaskbarPins();
        alert(added?"Windowsタスクバーから "+added+" 件の固定アプリを取り込みました。":"新しく取り込める固定アプリはありません。");
      } catch (error) {
        alert("固定アプリを取得できませんでした: " + error);
      }
    }],["アプリ一覧を更新",async()=>{await refreshRunningApps();refreshMissingIcons();}],["インストール済みアプリ",()=>openTarget("ms-settings:appsfeatures")]];
    if(window.__DD_MACOS)items.splice(2,1,["標準Dockのアプリを再読み込み",refreshMacDockApps]);
    const button=event.target.closest('.app[data-path]');
    if(button){
      items.length=0;
      items.push(["アプリ・ファイルを検索",()=>openSearch(button)]);
      const path=button.dataset.path;
      items.unshift(["アプリを新しく起動",()=>openTarget(path)]);
      const pinned=getPinnedApps().find(app=>app.path===path);
      if(macDockApps?.some(app=>app.path===path))items.push(["標準Dockのアプリを再読み込み",refreshMacDockApps]);
      else if(pinned)items.unshift(["ドックから外す",()=>{saveApps(getPinnedApps().filter(app=>app.path!==path));renderApps();}]);
      else items.unshift(["ドックに固定",()=>{const app=getApps().find(app=>app.path===path);if(app){const copy={...app};delete copy.transient;saveApps([...getPinnedApps(),copy]);renderApps();}}]);
      if(window.__DD_MACOS&&isAppRunning(path))items.push(["アプリに切り替え",()=>openTarget(path)]);
      if(runningWindowsByPath.get(path)?.length)items.push(["アプリを閉じる",()=>invoke("close_app_windows",{path})]);
      for(const item of runningWindowsByPath.get(path)||[])items.push(["ウィンドウに切り替え: "+(item.title||'アプリ').slice(0,40),()=>invoke("activate_app_window",{id:item.id})]);
    }
    return items.slice(0,30);
  },
  "w-settings":()=>[["一般設定",()=>settingsPage("general")],["ウィジェット",()=>settingsPage("widgets")],["外観",()=>settingsPage("appearance")],["サイズと位置",()=>settingsPage("layout")]]
};
const extrasActions={
  Language:window.__DD_MACOS?[]:[["言語とキーボード設定","ms-settings:regionlanguage"]],
  Temperature:[["タスクマネージャー","taskmgr.exe"]],
  Storage:[["ストレージ設定","ms-settings:storagesense"],["エクスプローラー","shell:MyComputerFolder"]],
  Notifications:[["通知センターを開く","ms-actioncenter:"],["通知設定","ms-settings:notifications"]],
  Keyboard:[["スクリーンキーボード","osk.exe"],["入力設定","ms-settings:typing"]]
};

function closeVisualStack(){
  if(!visualStack)return;
  for(const {tile,marker,hidden,inert} of visualStack.widgets){
    marker.replaceWith(tile);
    tile.hidden=hidden;
    tile.inert=inert;
  }
  stackSizeObserver.disconnect();
  visualStack.strip.remove();
  window.magnifyController?.stackRegion(null);
  visualStack.trigger.setAttribute("aria-expanded","false");
  visualStack=null;
  drawDockFlow();
}
function readStackMembers(key){
  return window.DDStackStore.read(localStorage,key);
}
function stackKey(id="x-stack"){
  const base=dockLayoutsKey+".stack."+(activeDockLayout?.id||"default");
  return id==="x-stack"?base:base+"."+id;
}
function stackMembersKey(id){
  return window.DDStackStore.membersKey(localStorage,stackKey(id),id==="x-stack");
}
function restoreStackTiles(dock){
  const template=document.getElementById("x-stack");
  if(!template)return;
  const ids=readStackMembers(stackKey()+".instances");
  for(const tile of dock.querySelectorAll("[data-stack-instance]")){
    if(!ids.includes(tile.id))tile.remove();
  }
  for(const id of ids){
    if(typeof id!=="string"||!/^stack-[a-f0-9-]+$/.test(id)||document.getElementById(id))continue;
    const tile=template.cloneNode(true);
    tile.id=id;tile.dataset.stackInstance="true";tile.hidden=false;tile.inert=false;
    tile.setAttribute("aria-expanded","false");
    tile.onclick=()=>toggleVisualStack(tile);
    tile.addEventListener("contextmenu",closeVisualStack,true);
    widgetMenus.bind(tile,(_original,event)=>[...stackMenu(tile),...insertionActions(event),
      ["このスタックを外す",()=>{
        localStorage.setItem(stackKey()+".instances",JSON.stringify(readStackMembers(stackKey()+".instances").filter(key=>key!==id)));
        applySettings(sharedDockSettings);
      }]],{left:false});
    dock.append(tile);
    updateStackName(tile);
  }
}
function updateStackName(tile=document.getElementById("x-stack")){
  if(!tile)return;
  const name=localStorage.getItem(stackKey(tile.id)+".name")||"スタック";
  tile.title=name;
  tile.setAttribute("aria-label",name);
  const label=tile.querySelector(".extra-label");
  if(label)label.textContent=name;
}
function reserveStackSlot(tile){
  if(tile.hidden)return document.createComment("stack widget");
  const marker=tile.cloneNode(true);
  marker.removeAttribute("id");
  marker.querySelectorAll("[id]").forEach(element=>element.removeAttribute("id"));
  marker.querySelectorAll("[data-path],[data-tray-id]").forEach(element=>{
    element.removeAttribute("data-path");
    element.removeAttribute("data-tray-id");
  });
  marker.classList.remove("dock-hover-active","dock-hover-shifted","dock-hover-layout");
  marker.classList.add("stack-placeholder");
  marker.classList.toggle("stack-placeholder-offscreen",tile.inert);
  marker.dataset.stackSource=tile.id;
  marker.setAttribute("aria-hidden","true");
  marker.inert=true;
  const style=getComputedStyle(tile);
  for(const key of ["position","left","marginTop","marginRight","marginBottom","marginLeft","alignSelf","order","flexGrow","flexShrink","flexBasis","paddingTop","paddingRight","paddingBottom","paddingLeft"]){
    marker.style[key]=style[key];
  }

  if(style.position==="absolute"){
    const edge=document.body.classList.contains("edge-top")?"top":"bottom";
    marker.style[edge]=style[edge];
  }
  marker.style.width=tile.offsetWidth+"px";
  marker.style.minWidth=style.minWidth;
  marker.style.maxWidth=style.maxWidth;
  marker.style.height=tile.offsetHeight+"px";
  return marker;
}
function addVisualStackEntry(strip,item,key,member){
  const entry=document.createElement("div");
  entry.className="stack-entry";
  entry.removeStackMember=()=>removeStackMember(key,member);
  entry.addEventListener("contextmenu",event=>{
    if(event.defaultPrevented)return;
    event.preventDefault();
    event.stopPropagation();
    const anchor={x:event.clientX,y:event.clientY};
    widgetMenus.show([["スタックから外す",entry.removeStackMember]],anchor)
      .catch(error=>alert(String(error)));
  });
  entry.append(item);
  strip.append(entry);
  stackSizeObserver.observe(item);
}
function magnifyStackEntry(event){
  const panel=visualStack?.strip;
  const entry=event.target.closest(".stack-entry");
  if(!panel||!entry||!panel.contains(entry))return;
  const frame=panel.getBoundingClientRect(),box=entry.getBoundingClientRect();
  const zoom=Math.max(1,Math.min(1.65,(frame.width-12)/box.width,(frame.height-12)/box.height));
  const shift=(center,extent,start,end)=>Math.max(start+extent/2,Math.min(end-extent/2,center))-center;
  entry.style.setProperty("--stack-zoom",zoom);
  entry.style.setProperty("--stack-x",shift((box.left+box.right)/2,box.width*zoom,frame.left+6,frame.right-6)+"px");
  entry.style.setProperty("--stack-y",shift((box.top+box.bottom)/2,box.height*zoom,frame.top+6,frame.bottom-6)+"px");
}
function toggleVisualStack(trigger){
  if(visualStack){const same=visualStack.trigger===trigger;closeVisualStack();if(same)return;}
  const key=stackMembersKey(trigger.id);
  const members=readStackMembers(key);
  const strip=document.createElement("div");
  strip.className="visual-stack";
  strip.setAttribute("role","region");
  strip.addEventListener("pointerover",magnifyStackEntry);
  strip.addEventListener("focusin",magnifyStackEntry);
  strip.setAttribute("aria-label",trigger.title+"の内容");
  document.body.append(strip);
  visualStack={trigger,strip,key,anchor:visualRect(trigger),widgets:[]};
  trigger.setAttribute("aria-expanded","true");
  const heading=document.createElement("strong");
  heading.className="visual-stack-title";
  heading.textContent=trigger.title;
  strip.append(heading);
  for(const member of members){
    if(member?.kind==="widget"){
      const tile=document.getElementById(member.id);
      if(!tile||tile===trigger||tile.contains(trigger)||strip.contains(tile))continue;
      const marker=reserveStackSlot(tile);
      tile.before(marker);
      visualStack.widgets.push({tile,marker,hidden:tile.hidden,inert:tile.inert});
      addVisualStackEntry(strip,tile,key,member);
      tile.hidden=false;
      tile.inert=false;
      refreshWidget(tile.id).catch(console.error);
    }else if(member?.kind==="app"&&member.id){
      const app=getApps().find(item=>item.path===member.id)||{path:member.id,name:member.name};
      const button=document.createElement("button");
      button.type="button";button.className="app";button.title=member.name;
      button.setAttribute("aria-label",member.name);
      const original=()=>[...document.querySelectorAll(".app[data-path]")].find(el=>el.dataset.path===member.id);
      const image=original()?.querySelector("img,svg");
      if(image)button.append(image.cloneNode(true));
      else{
        const placeholder=document.createElement("span");
        placeholder.className="launcher-placeholder";placeholder.textContent=iconFor(app)||String(member.name||member.id).slice(0,1);
        button.append(placeholder);button._iconApp=app;
      }
      addVisualStackEntry(strip,button,key,member);
      if(!image)updateLauncherIcon(button);
      button.onclick=()=>{const source=original();if(source)source.click();else invoke("launch_app",{path:app.path}).catch(error=>alert(String(error)));};
    }
  }
  if(strip.children.length===1){
    const empty=document.createElement("p");
    empty.className="visual-stack-empty";
    empty.textContent="ウィジェットやアプリがありません";
    strip.append(empty);
  }
  const addButton=document.createElement("button");
  addButton.type="button";
  addButton.className="stack-add-widget";
  addButton.textContent="ウィジェットを編集";
  addButton.addEventListener("click",()=>pickStackWidgets(trigger).catch(error=>alert(String(error))));
  strip.append(addButton);
  positionVisualStack();
}
function positionVisualStack(){
  if(!visualStack)return;
  const {strip,anchor}=visualStack;
  const children=[...strip.children];
  const entries=children.filter(child=>child.classList.contains("stack-entry"));
  const controls=children.filter(child=>!child.classList.contains("stack-entry"));
  const sizes=entries.map(entry=>{
    const item=entry.firstElementChild;
    return {width:Math.max(item.offsetWidth,item.scrollWidth),height:Math.max(item.offsetHeight,item.scrollHeight)};
  });
  const chrome={
    width:Math.max(0,...controls.map(item=>item.scrollWidth)),
    height:20+controls.reduce((sum,item)=>sum+item.offsetHeight,0),
  };
  const dockHeight=parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--base-height"))||56;
  const viewportWidth=Math.min(innerWidth,document.documentElement.clientWidth);
  const screenHeight=dockScreens[dockScreenIndex]?.height||screen.height||innerHeight;
  const gap=6;
  const height=Math.max(1,screenHeight-dockHeight-(latestSettings.margin||0)-gap-8);
  const plan=window.DDStackLayout.fitStack(sizes,{width:Math.max(1,viewportWidth-16),height},chrome,controls.length);
  strip.style.width=plan.width+"px";
  strip.style.rowGap=plan.gap+"px";
  strip.style.setProperty("--stack-fit",plan.scale);
  entries.forEach((entry,index)=>{
    entry.style.width=sizes[index].width*plan.scale+"px";
    entry.style.height=sizes[index].height*plan.scale+"px";
  });
  const alignEnd=(anchor.left+anchor.right)>viewportWidth;
  strip.classList.toggle("stack-align-end",alignEnd);
  const left=alignEnd?anchor.right-strip.offsetWidth:anchor.left;
  const upper=document.body.classList.contains("edge-top");
  const panelHeight=strip.offsetHeight;
  strip.style.left=Math.max(8,Math.min(viewportWidth-strip.offsetWidth-8,left))+"px";
  strip.style.top=upper?(dockHeight+gap)+"px":"auto";
  strip.style.bottom=upper?"auto":(dockHeight+gap)+"px";
  window.magnifyController?.stackRegion({
    left:strip.offsetLeft,right:strip.offsetLeft+strip.offsetWidth,height:Math.ceil(dockHeight+gap+panelHeight+4),panelHeight,gap
  });
}
document.addEventListener("pointerdown",e=>{
  if(visualStack&&!e.target.closest(".visual-stack,#x-stack,[data-stack-instance]"))closeVisualStack();
},true);
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeVisualStack();});
window.addEventListener("resize",()=>{
  if(!visualStack)return;
  visualStack.anchor=visualRect(visualStack.trigger);
  positionVisualStack();
});
function refreshVisualStack(){
  if(!visualStack)return;
  const {trigger}=visualStack;
  closeVisualStack();
  toggleVisualStack(trigger);
}
window.addEventListener("storage",event=>{
  if(visualStack&&event.key===visualStack.key)refreshVisualStack();
});
function stackDrop(tile,member){
  const key=stackMembersKey(tile.id);
  if(!member.id||(member.kind==="widget"&&(member.id==="x-stack"||member.id.startsWith("stack-"))))return;
  if(window.DDStackStore.append(localStorage,key,member)&&visualStack?.trigger===tile)refreshVisualStack();
}
function removeStackMember(key,member){
  if(window.DDStackStore.remove(localStorage,key,member)&&visualStack?.key===key)refreshVisualStack();
}
function restoreShortcutTiles(dock){
  for(const app of readStackMembers("spandock.shortcut-tiles")){
    if(document.getElementById(app.id))continue;
    const tile=document.createElement("section"),button=document.createElement("button");
    tile.id=app.id;tile.className="widget";tile.title=app.name;
    button.type="button";button.className="app";button.dataset.path=app.path;
    button.title=app.name;button.setAttribute("aria-label",app.name);button._iconApp=app;
    button.textContent="";const letter=document.createElement("span");letter.className="launcher-placeholder";letter.textContent=app.name.slice(0,1);button.append(letter);
    button.onclick=()=>invoke("launch_app",{path:app.path}).catch(error=>alert(String(error)));
    tile.append(button);dock.append(tile);updateLauncherIcon(button);
  }
}
function insertionActions(event){
  const x=event.clientX;
  const hit=event.target.closest("section.widget");
  const tiles=dockWidgets(dropDock).filter(tile=>!tile.hidden&&!tile.inert);
  const ref=hit||tiles.reduce((best,tile)=>{
    const box=visualRect(tile),dist=Math.min(Math.abs(x-box.left),Math.abs(x-box.right));
    return !best||dist<best.dist?{tile,dist}:best;
  },null)?.tile;
  const after=ref&&!beforeTarget(ref,x),appTarget=event.target.closest(".app[data-path]");
  const appAfter=appTarget&&!beforeTarget(appTarget,x);
  const insert=(order,id,anchor,onRight)=>{
    const result=[...new Set(order)].filter(key=>key!==id);
    const index=result.indexOf(anchor);
    result.splice(index<0?result.length:index+Number(onRight),0,id);
    return result;
  };
  async function place(id){
    const settings=structuredClone(latestSettings);
    const order=insert([...dockWidgets(dropDock).map(el=>el.id),...(settings.widget_order||[])],id,ref?.id,after);
    settings.widget_order=order;
    settings.hidden_widgets=(settings.hidden_widgets||[]).filter(key=>key!==id);
    if(document.getElementById(id)?.classList.contains("extra-widget"))settings.enabled_extras=[...new Set([...(settings.enabled_extras||[]),id])];
    if(activeDockLayout){if(!activeDockLayout.visible.includes(id))activeDockLayout.visible.push(id);}
    else{
      settings.widget_display={...settings.widget_display,[id]:placementWhenAdded(id)};
      if(secondaryDisplay)localStorage.setItem(secondaryOrderKey,JSON.stringify(order));
    }
    await saveDockLayoutSettings(settings);
  }
  const ids=dockWidgets(dropDock).filter(el=>!el.id.startsWith("shortcut-")&&!el.hasAttribute("data-stack-instance")).map(el=>el.id);
  const addWidget=async id=>{
    if(id!=="x-stack"){await place(id);return;}
    const name=(await window.ddPrompt("新しいスタックの名前","スタック"))?.trim().slice(0,40);
    if(!name)return;
    const key=stackKey()+".instances";
    const stackId="stack-"+crypto.randomUUID();
    localStorage.setItem(key,JSON.stringify([...readStackMembers(key),stackId]));
    localStorage.setItem(stackKey(stackId)+".name",name);
    restoreStackTiles(dropDock);
    await place(stackId);
  };
  return [["新しいスタックを追加",()=>addWidget("x-stack")],
    ["ここにウィジェットを追加",()=>pickWidgets("ここにウィジェットを追加",ids,addWidget)],
    ["ここにアプリアイコンを追加",async()=>{
      const path=(await window.ddPrompt("実行ファイルのパスまたはコマンド",""))?.trim();
      if(!path)return;
      const name=(await window.ddPrompt("表示名",path.split(/[\\/]/).pop()))?.trim();
      if(!name)return;
      if(appTarget?.closest("#apps")){
        const pins=getPinnedApps().filter(app=>app.path!==path);
        const order=insert(getApps().map(app=>app.path),path,appTarget.dataset.path,appAfter);
        if(activeDockLayout){activeDockLayout.appOrder=order;}else localStorage.setItem(appOrderKey,JSON.stringify(order));
        saveApps([...pins,{path,name}]);renderApps();return;
      }
      const shortcuts=readStackMembers("spandock.shortcut-tiles"),id="shortcut-"+crypto.randomUUID();
      shortcuts.push({id,path,name});localStorage.setItem("spandock.shortcut-tiles",JSON.stringify(shortcuts));
      restoreShortcutTiles(dropDock);await place(id);
    }]];
}
let catalogPicker=null;
async function pickWidgets(title, ids, add){
  const token=crypto.randomUUID();
  catalogPicker={token,ids,add};
  try{
    await invoke("open_settings",{page:"widgets",widgetPicker:{token,title,ids}});
  }catch(error){
    if(catalogPicker?.token===token)catalogPicker=null;
    throw error;
  }
}
window.addEventListener("storage",event=>{
  if(!catalogPicker||event.key!=="dd.widget-catalog-selection.v1"||!event.newValue)return;
  let choice;
  try{choice=JSON.parse(event.newValue);}catch{return;}
  const {token,ids,add}=catalogPicker;
  if(choice?.token!==token||!ids.includes(choice.id))return;
  catalogPicker=null;
  Promise.resolve().then(()=>add(choice.id)).catch(error=>alert(String(error)));
});
function pickStackWidgets(tile){
  const stackKeyForPicker=stackMembersKey(tile.id);
  const items=[...dockWidgets(dropDock),...(visualStack?.widgets||[]).map(entry=>entry.tile)]
    .filter(el=>el.id&&!el.matches("#x-stack,[data-stack-instance],[id^='shortcut-']"));
  const ids=[...new Set(items.map(el=>el.id))];
  return invoke("open_settings",{page:"widgets",widgetPicker:{
    title:tile.title+"のウィジェットを編集",ids,stackKey:stackKeyForPicker
  }});
}

function stackMenu(tile=document.getElementById("x-stack")) {
  const key=stackMembersKey(tile.id);
  const members=readStackMembers(key);
  const choose=(rows,page=0)=>{
    const size=24,offset=page*size;
    const items=rows.slice(offset,offset+size);
    if(page>0)items.push(["前のページ",()=>choose(rows,page-1)]);
    if(offset+size<rows.length)items.push(["次のページ",()=>choose(rows,page+1)]);
    return widgetMenus.show(items.length?items:[["追加できる項目はありません",()=>{}]]);
  };
  const addApps=()=>{
    const selected=new Set(readStackMembers(key).filter(member=>member?.kind==="app").map(member=>member.id));
    return choose([["完了",()=>{}],...getApps().map(app=>{
      const member={kind:"app",id:app.path,name:app.name||app.path};
      const included=selected.has(member.id);
      return [(included?"✓ ":"")+member.name,()=>{
        if(included)removeStackMember(key,member);
        else stackDrop(tile,member);
        return addApps();
      }];
    })]);
  };
  const manage=[
    ["スタックの名前を変更",async()=>{
      const answer=await window.ddPrompt("スタックの名前",localStorage.getItem(key+".name")||"スタック");
      const name=answer?.trim().slice(0,40);
            if(name){
        window.DDStackStore.rename(localStorage,stackKey(tile.id),name,tile.id==="x-stack");
        updateStackName(tile);
      }
    }],
    ["ウィジェットを編集",()=>pickStackWidgets(tile)],
    ["アプリアイコンを追加",addApps],
  ];
  if(members.length)manage.push(["スタックから外す",()=>choose(members.map(member=>[member.name,()=>removeStackMember(key,member)]))]);
  return manage;
}
const directWidgets=new Set([
  "x-stack","w-clock","w-weather","w-sys","w-sns","w-sns-youtube","w-sns-instagram","w-ai",
  "w-memo","w-crypto","w-fx","w-world","w-pomo","w-github","w-cal","w-settings","x-ai-limits",
]);
for(const tile of dockWidgets(document.getElementById("dock"))) {
  if(tile.id==="x-stack"){
    tile.setAttribute("aria-expanded","false");
    tile.addEventListener("click",()=>toggleVisualStack(tile));
    tile.addEventListener("contextmenu",closeVisualStack,true);
  }
  if(tile.id==="x-recycle-bin")continue;
  const record=window.DD_CATALOG.find(r=>r.id===tile.id&&r.status==='extra');
  const specific=menuActions[tile.id];
  const primary=tile.id==="x-audio-output"?()=>openVolumePopup(tile):systemWidgets.primary(record);
  const popupStyle=clockPopupStyles[record?.type];
  if(popupStyle)tile.addEventListener("click",event=>{
    if(!event.shiftKey)showClockPopup(tile,popupStyle);
  });
  if(primary)tile.addEventListener("click",()=>Promise.resolve().then(primary).catch(error=>alert(String(error))));
  if(record?.type==="aiusage")tile.addEventListener("click",()=>openAIUsage(tile).catch(error=>alert(String(error))));
  if(record?.type==="weather")tile.addEventListener("click",openWeather);
  if(record?.type==="sysproc")tile.addEventListener("click",openSystemMonitor);
  widgetMenus.bind(tile,(original,event)=>{
    let items=specific?specific(original,event):[];
    if(record){
      items=[...systemWidgets.menu(record),...extraWidgets.menu(record),...(extrasActions[record.name]||[]).map(([label,path])=>[label,()=>openTarget(path)])];
      if(record.type==="aiusage")items.push(["使用量・残り枠を管理／追加",()=>openAIUsage(tile)]);
      if(record.id==="x-gemini-web-usage")items.push(["Gemini Web使用量を接続",()=>invoke("open_gemini_usage")]);
      if(record.id==="x-muse-usage")items.push(["Muse（Meta）を開く",()=>openTarget("https://muse.ai/")]);
      if(record.type==="world")items.push(["タイムゾーンを変更",()=>original(tile.id)]);
      if(record.id==="x-search")items.push(["検索画面を開く",()=>openSearch(tile,tile.querySelector("input").value)]);
      else if(record.type==="action"&&!items.length)items.push(["コマンドを入力",()=>original(tile.id)]);
      if(record.type==="battery")items.push(["電源とバッテリー設定",()=>openTarget("ms-settings:batterysaver")]);
      if(popupStyle)items.push(["時計を拡大",()=>showClockPopup(tile,popupStyle)]);
      if(["clock","segment","analog","date","progress"].includes(record.type))items.push(["カレンダーを開く",()=>showCalendar(tile)],["日付と時刻の設定",()=>openTarget("ms-settings:dateandtime")]);
      if(record.type==="weather")items.push(["天気の詳細を開く",()=>original(tile.id)],["天気の都市を変更",changeCity]);
      if(record.type==="sysproc")items.unshift(["システムモニターを開く",()=>original(tile.id)]);
      if(["aiusage","weather","native","battery","clock","segment","analog","date","progress"].includes(record.type))items.push(["表示を更新",()=>record.type==="aiusage"?refreshAiUsageNow():refreshWidget(tile.id)]);
    }
    if(record?.type==="stack")items=stackMenu();
    if(event.type==="contextmenu"){
      const remove=tile.closest(".stack-entry")?.removeStackMember;
      if(remove)return [["スタックから外す",remove],...items];
      items.unshift(...insertionActions(event));
      const site=miniBrowserSites[tile.id];
      if(site)items.push(["関連サイトをミニブラウザーで開く",()=>openMiniBrowser(tile,site)]);
      items.push(["ミニブラウザーでURLを開く…",()=>openMiniBrowser(tile)]);
      const control=centerControlKey(event.target.closest("button,[data-widget-control]"));
      if(control)items.push(centerPinItem(tile.id,control));
      items.push(centerPinItem(tile.id));
      if(!activeDockLayout&&hasSecondaryDock){
        items.push(["メインとサブの両方に表示",()=>moveWidgetToDisplay(tile.id,"both")]);
      }
      if(!activeDockLayout&&extendedDock){
        if(latestSettings.widget_display?.[tile.id]){
          items.push(["表示位置を自動配置に戻す",()=>moveWidgetToDisplay(tile.id,"auto")]);
        }
        dockScreens.forEach((screen,index)=>{
          if(index===dockScreenIndex)return;
          const screenName=screen.primary?"メイン画面":`画面 ${index+1}`;
          const label=tile.id==="w-apps"?`アプリ列を${screenName}へ移動`:`${screenName}へ移動`;
          items.push([label,()=>moveWidgetToDisplay(tile.id,`monitor:${index}`)]);
        });
      }else if(!activeDockLayout&&tile.id==="w-apps"){
        if(secondaryMonitor){
          items.push(["アプリ列をメイン画面に戻す",()=>moveWidgetToDisplay(tile.id,"primary")]);
        }else if(!secondaryMonitor&&hasSecondaryDock){
          items.push(["アプリ列をサブ画面へ移動",()=>moveWidgetToDisplay(tile.id,"secondary")]);
        }
      }else if(!activeDockLayout){
        if(secondaryMonitor)items.push(["メイン画面へ移動",()=>moveWidgetToDisplay(tile.id,"primary")]);
        if(hasSecondaryDock)items.push(["サブ画面の左へ移動",()=>moveWidgetToDisplay(tile.id,"secondary-left")],
          ["サブ画面の右へ移動",()=>moveWidgetToDisplay(tile.id,"secondary")]);
      }
      if(tile.id!=="w-settings"&&!event.target.closest('.app[data-path]'))items.push(["このウィジェットを非表示",()=>hideWidget(tile.id)]);
    }
    return items;
  },{context:event=>!event.target.closest(".dock-search-input")&&(!secondaryMonitor||tile.id!=="w-apps"||!!event.target.closest(".app")),
    left:!(secondaryDisplay&&tile.id==="w-apps")&&!directWidgets.has(tile.id)&&!primary&&!popupStyle&&!["action","aiusage","weather","sysproc","cloud-drive","video-service","calculator"].includes(record?.type)});
}
centerDockLane.addEventListener("contextmenu",event=>{
  const centerControl=centerControls.find(control=>control.button.contains(event.target));
  if(!centerControl||centerControl.key.startsWith("quick:")||centerControl.key.startsWith("tray:"))return;
  event.preventDefault();event.stopPropagation();
  const {owner,key}=centerControl;
  const items=key.startsWith("app:")?menuActions["w-apps"](null,event):[];
  items.push(centerPinItem(owner.id,key));
  widgetMenus.show(items).catch(error=>alert(String(error)));
});

window.magnifyController=window.installMagnify(invoke,()=>latestSettings);
const dockScroller=document.getElementById("dock");
const wheelAnimations=new WeakMap();
const reduceWheelMotion=window.matchMedia("(prefers-reduced-motion: reduce)");
function animateWheel(target,delta,position,limit,write,isCurrent){
  const clamp=value=>Math.max(0,Math.min(value,limit()));
  const pending=wheelAnimations.get(target);
  const destination=clamp((pending?.destination??position)+delta);
  if(pending){pending.destination=destination;return;}
  if(reduceWheelMotion.matches){write(destination);return;}
  const state={destination,position,time:performance.now()};
  wheelAnimations.set(target,state);
  const frame=now=>{
    if(!isCurrent()){wheelAnimations.delete(target);return;}
    state.destination=clamp(state.destination);
    const remaining=state.destination-state.position;
    if(Math.abs(remaining)<.75){
      write(state.destination);
      wheelAnimations.delete(target);
      return;
    }
    state.position=clamp(state.position+remaining*(1-Math.exp(-Math.max(1,now-state.time)/48)));
    state.time=now;
    write(state.position);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
function scrollElement(scroller,delta){
  animateWheel(scroller,delta,scroller.scrollLeft,()=>scroller.scrollWidth-scroller.clientWidth,
    offset=>{scroller.scrollLeft=offset;if(dockFlow&&!dockFlow.compact)drawDockFlow();window.magnifyController.scroll();},()=>scroller.isConnected);
}
function canScroll(element,delta){
  if(!element)return false;
  const position=wheelAnimations.get(element)?.destination??element.scrollLeft;
  return delta<0?position>1:position<element.scrollWidth-element.clientWidth-1;
}
dockScroller.addEventListener("wheel", event => {
  if(event.defaultPrevented||event.ctrlKey)return;
  const apps=event.target.closest("#apps")||(event.target.closest(".launcher-continuation")?document.getElementById("apps"):null);
  const delta=Math.abs(event.deltaX)>Math.abs(event.deltaY)?event.deltaX:event.deltaY;
  if(!delta)return;
  const unit=event.deltaMode===1?20:event.deltaMode===2?dockScroller.clientWidth:1;
  if(extendedDock&&!event.shiftKey){
    if(scrollExtension(delta*unit)){
      event.preventDefault();
      window.magnifyController.collapse();
    }
    return;
  }
  if(canScroll(apps,delta)){
    event.preventDefault();
    window.magnifyController.scroll(event);
    scrollElement(apps,delta*unit);
    return;
  }
  if(dockFlow?.compact){
    const viewport=document.getElementById("apps");
    const hoveredLane=event.target.closest(".dock-lane,.dock-center");
    const scroller=[hoveredLane,viewport,rightDockLane,leftDockLane,centerDockLane].find(element=>canScroll(element,delta));
    if(!scroller)return;
    event.preventDefault();
    window.magnifyController.scroll(event);
    scrollElement(scroller,delta*unit);
    return;
  }
  if(dockFlow&&event.shiftKey){
    const scroller=event.target.closest(".dock-center");
    if(canScroll(scroller,delta)){
      event.preventDefault();window.magnifyController.scroll(event);scrollElement(scroller,delta*unit);return;
    }
  }
  if(dockFlow){
    const position=wheelAnimations.get(dockFlow)?.destination??dockFlowX;
    if(delta<0?position<=1:position>=(dockFlow.limit||0)-1)return;
    event.preventDefault();
    window.magnifyController.scroll(event);
    const flow=dockFlow;
    animateWheel(flow,delta*unit,dockFlowX,()=>flow.limit||0,
      offset=>{dockFlowX=offset;drawDockFlow();window.magnifyController.scroll();},()=>dockFlow===flow);
    return;
  }
  const scroller=dockScroller;
  if(!canScroll(scroller,delta))return;
  event.preventDefault();
  window.magnifyController.scroll(event);
  scrollElement(scroller,delta*unit);
}, {passive:false});
window.addEventListener("storage", event => {
  if(event.key===dockLayoutsKey){
    dockLayouts=readDockLayouts();
    activeDockLayout=dockLayouts.layouts.find(layout=>layout.id===dockLayouts.active)||null;
    applySettings(sharedDockSettings);
    renderedLauncherSignature=null;
    renderApps();
  }
  if (event.key === window.DDUsage.KEY) renderAi();
  if (event.key === "dd.apps" || event.key === appOrderKey) {
    if(extendedDock && event.key==="dd.apps")applySettings(latestSettings);
    renderApps();
  }
  if (event.key === quickOrderKey) restoreQuickOrder();
  if (event.key === secondaryOrderKey && secondaryDisplay) applySettings(latestSettings);
  if (event.key === "dd.todos") renderTodos();
  if (event.key === "dd.memo") renderMemo();
  if (event.key === window.DDCalendar.key || event.key === window.DDCalendar.legacyKey) renderCal();
  if (event.key === snsAccountsKey || event.key === snsMetricsKey) {
    renderSns();
    notices?.sns();
  }
});
window.dualdockContentReady?.();
setTimeout(()=>{
  launcherReady=true;
  refreshRunningApps().finally(refreshMissingIcons);
  if(!secondaryMonitor&&!window.__DD_MACOS&&!window.__DD_SAFE_MODE&&!window.__DD_TEST_APP&&!localStorage.getItem(taskbarImportKey)){
    importTaskbarPins().catch(()=>{});
  }
},80);
})().catch(() => console.error("Dock initialization failed"));
