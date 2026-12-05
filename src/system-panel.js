"use strict";
const api=window.__TAURI__,invoke=api.core.invoke,popup=api.window.getCurrentWindow();
const $=id=>document.getElementById(id);
const rates={cpu:[],ram:[],download:[],upload:[]};
const list=$("processes").tBodies[0];
let sort="cpu", processData=null, clock=null, polling=false, session=0;
function bitrate(value){
  if(!Number.isFinite(value))return "—";
  const kb=value/1024;
  return kb>=1024?(kb/1024).toFixed(1)+" MB/s":Math.round(kb)+" KB/s";
}
function updateGraph(id, values, max){
  const pixels=values.map((number,index)=>[1+248*index/Math.max(1,values.length-1),60-58*Math.min(1,number/max)].join(","));
  $(id).setAttribute("points",pixels.join(" "));
}
function drawProcesses(){
  list.replaceChildren();
  for(const process of processData?.[sort]||[]){
    const row=list.insertRow(), name=row.insertCell();
    name.textContent=process.name;name.title=process.name;
    row.insertCell().textContent=process.cpu.toFixed(1)+"%";
    row.insertCell().textContent=Math.round(process.memory/1048576)+" MB";
  }
}
async function sample(){
  if(polling||clock===null)return;
  polling=true;
  const token=session;
  try{
    const [stats,processes]=await Promise.allSettled([invoke("get_system_stats"),invoke("get_top_processes")]);
    if(token!==session)return;
    if(stats.status==="fulfilled"){
      const s=stats.value;
      const ram=s.mem_total?100*s.mem_used/s.mem_total:0;
      $("cpu").textContent=Math.round(s.cpu)+"%";
      $("ram").textContent=s.mem_total?Math.round(ram)+"%":"—";
      $("ram-total").textContent=s.mem_total?(s.mem_used/1073741824).toFixed(1)+" / "+(s.mem_total/1073741824).toFixed(1)+" GB":"";
      $("network").textContent="↓ "+bitrate(s.net_down)+"\n↑ "+bitrate(s.net_up);
      const values={cpu:s.cpu,ram,download:s.net_down,upload:s.net_up};
      for(const [key,value] of Object.entries(values)){
        rates[key].push(Math.max(0,value));
        if(rates[key].length>60)rates[key].shift();
      }
      const networkMax=Math.max(1024,...rates.download,...rates.upload);
      updateGraph("cpu-history",rates.cpu,100);
      updateGraph("ram-history",rates.ram,100);
      updateGraph("download-history",rates.download,networkMax);
      updateGraph("upload-history",rates.upload,networkMax);
    }
    if(processes.status==="fulfilled"){
      processData=processes.value;
      drawProcesses();
    }
    $("monitor-status").textContent=stats.status==="rejected"?"利用状況を取得できません":processes.status==="rejected"?"プロセス情報を取得できません":"";
  }finally{polling=false;}
}
function start(){
  if(clock===null)clock=setInterval(sample,2000);
  return sample();
}
function hide(){
  clearInterval(clock);
  clock=null;session++;
  popup.hide().catch(()=>{});
}
for(const name of ["cpu","ram"]){
  $("sort-"+name).addEventListener("click",()=>{
    sort=name;
    for(const column of ["cpu","ram"])$("sort-"+column).setAttribute("aria-pressed",String(column===sort));
    drawProcesses();
  });
}
$("close").addEventListener("click",hide);
document.addEventListener("keydown",event=>{if(event.key==="Escape")hide();});
window.addEventListener("blur",()=>setTimeout(()=>{if(!document.hasFocus())hide();},160));
api.event.listen("system-panel-opened",start);
api.event.listen("settings",event=>window.DDWidgetTheme.popup(event.payload));
const initialTheme=invoke("get_settings").then(settings=>window.DDWidgetTheme.popup(settings)).catch(()=>{});
const initialSample=start();
window.dualdockContentReady?.(initialTheme,initialSample);
