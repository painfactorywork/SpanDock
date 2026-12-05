"use strict";
const api=window.__TAURI__;
const hide=()=>api?.window?.getCurrentWindow().hide().catch(()=>{});
document.getElementById("close-dock-menu").addEventListener("click",hide);
const gap=document.getElementById("dock-gap"),output=document.getElementById("dock-gap-value"),errorText=document.getElementById("error");
let savedGap=0, saving=false;
const showGap=()=>output.textContent=gap.value+" px";
function showSettings(config){
  document.body.classList.toggle("light",config.theme==="light");
  savedGap=config.gap;
  if(document.activeElement!==gap||gap.disabled){gap.value=savedGap;showGap();}
  if(!saving)gap.disabled=false;
}
api?.core.invoke("get_settings").then(showSettings).catch(error=>{errorText.textContent=String(error);});
api?.event.listen("settings",event=>showSettings(event.payload)).catch(()=>{});
gap.addEventListener("input",showGap);
gap.addEventListener("change",async()=>{
  if(saving)return;
  const value=Number(gap.value);
  saving=true;gap.disabled=true;errorText.textContent="";
  try{await api.core.invoke("set_dock_gap",{gap:value});savedGap=value;}
  catch(error){errorText.textContent=String(error);gap.value=savedGap;showGap();}
  finally{saving=false;gap.disabled=false;}
});
let ownerLabel;
api?.event.listen("dock-menu-opened",event=>{ownerLabel=event.payload;});
for(const button of document.querySelectorAll("[data-insert]")){
  button.addEventListener("click",async()=>{
    const owner=ownerLabel;
    if(!owner)return;
    try{await hide();await api.event.emitTo(owner,"dock-insert-requested",button.dataset.insert);}
    catch(error){errorText.textContent=String(error);}
  });
}
document.getElementById("dock-switch").addEventListener("click",async()=>{
  if(!ownerLabel)return;
  try{await hide();await api.event.emitTo(ownerLabel,"dock-layout-menu-requested");}
  catch(error){errorText.textContent=String(error);}
});
document.querySelectorAll("button[data-page],button[data-command]").forEach(button=>button.addEventListener("click",async()=>{
  button.disabled=true;
  errorText.textContent="";
  try{
    if(button.dataset.page==="widgets"&&ownerLabel){
      await hide();
      await api.event.emitTo(ownerLabel,"dock-widget-settings-requested");
    }else{
      await api.core.invoke(button.dataset.page?"open_settings":button.dataset.command,button.dataset.page?{page:button.dataset.page}:{});
      hide();
    }
  }
  catch(error){errorText.textContent=String(error);}
  finally{button.disabled=false;}
}));
document.addEventListener("keydown",event=>{
  if(event.key==="Escape"){hide();return;}
  if(event.target===gap)return;
  const steps={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1};
  if(!Object.hasOwn(steps,event.key))return;
  const buttons=[...document.querySelectorAll("button:not(:disabled)")];
  if(!buttons.length)return;
  event.preventDefault();
  const index=buttons.indexOf(document.activeElement),step=steps[event.key];
  buttons[index<0?(step>0?0:buttons.length-1):(index+step+buttons.length)%buttons.length].focus();
});
window.addEventListener("blur",()=>setTimeout(()=>{if(!document.hasFocus())hide();},80));
