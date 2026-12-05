"use strict";
const {core,event,window:tauriWindow}=window.__TAURI__||{};
const toast=Number.isInteger(window.__DD_NOTIFICATION_COUNT);
const list=document.getElementById("notice-list");
const summary=document.getElementById("summary");
const empty=document.getElementById("empty");
const hide=()=>tauriWindow?.getCurrentWindow().hide().catch(()=>{});
const timeFormat=new Intl.DateTimeFormat("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const accents={blue:"#78aaff",purple:"#b084ff",green:"#35c759",orange:"#ff9f0a",pink:"#ff6482",graphite:"#9aa0aa"};
let hideTimer;
let displayed;

function render(count=0){
  const rows=window.DDNotifications.history();
  const visible=toast?rows.slice(0,1):rows;
  empty.hidden=visible.length>0||toast;
  summary.textContent=toast&&count>1?"ほか "+(count-1)+" 件":"";
  list.replaceChildren(...visible.map(row=>{
    const item=document.createElement("li");
    const header=document.createElement("div");
    header.className="notice-heading";
    const title=document.createElement("strong");
    title.textContent=row.title;
    header.append(title);
    if(!toast&&Number.isFinite(row.at)){
      const time=document.createElement("time");
      time.dateTime=new Date(row.at).toISOString();
      time.textContent=timeFormat.format(row.at);
      header.append(time);
    }
    const message=document.createElement("p");
    message.textContent=row.body;
    item.append(header,message);
    return item;
  }));
}

function showToast(count){
  displayed=count;
  render(count);
  clearTimeout(hideTimer);
  hideTimer=setTimeout(hide,7500);
}

function applyTheme(settings){
  window.DDWidgetTheme.popup(settings);
  document.documentElement.style.setProperty("--notification-accent",accents[settings?.accent]||accents.blue);
}

document.getElementById("close").addEventListener("click",hide);
document.addEventListener("keydown",event=>{if(event.key==="Escape")hide();});
window.addEventListener("storage",event=>{
  if(event.key===window.DDNotifications.historyKey)render(displayed);
});
event?.listen("settings",message=>applyTheme(message.payload)).catch(()=>{});
const initialTheme=core?.invoke("get_settings").then(applyTheme).catch(()=>{});
if(toast){
  document.body.classList.add("notification-toast");
  document.getElementById("heading").textContent="SpanDock 通知";
  event?.listen("dock-notification",message=>showToast(message.payload)).catch(()=>{});
  showToast(window.__DD_NOTIFICATION_COUNT);
}else{
  event?.listen("notification-history-opened",()=>render()).catch(()=>{});
  render();
}

window.dualdockContentReady?.(initialTheme);
