"use strict";
const api=window.__TAURI__,invoke=api.core.invoke,panel=api.window.getCurrentWindow();
const $=id=>document.getElementById(id);
let timer,sequence=0,data,clientShortcut,sampling=false,trafficStart,tray=[],trayRevision=0;
let linuxReport=null,linuxStatusAt=0,linuxStatusPending=false;
const recentRates=[];
const minimumScale=64*1024;
const trafficBytes=value=>value>=1073741824?(value/1073741824).toFixed(1)+" GiB":value>=1048576?(value/1048576).toFixed(1)+" MiB":Math.round(value/1024)+" KiB";
const bytes=value=>new Intl.NumberFormat("ja",{maximumFractionDigits:1}).format(value/1073741824)+" GiB";
function rate(value){
  if(!Number.isFinite(value))return "—";
  return value>=1048576?(value/1048576).toFixed(1)+" MiB/s":Math.round(value/1024)+" KiB/s";
}
function renderTraffic(receive,send){
  const rates=[receive,send].map(value=>Number.isFinite(value)&&value>=0?value:null);
  if(rates.some(value=>value!==null)){
    recentRates.push(Math.max(...rates));
    if(recentRates.length>15)recentRates.shift();
  }
  const scale=Math.max(minimumScale,...recentRates);
  for(const [index,direction] of ["receive","send"].entries()){
    const meter=$(direction+"-meter");
    const value=rates[index];
    meter.max=scale;
    meter.value=value??0;
    meter.setAttribute("aria-valuetext",value===null?"取得待ち":rate(value));
    $(direction+"-rate").textContent=rate(value);
  }
  $("traffic-scale").textContent=rates.every(value=>value===null)?"":"共通目盛り 0 ～ "+rate(scale);
}
function launch(path){
  if(path)invoke("launch_app",{path}).catch(error=>$("error").textContent=String(error));
}
async function sample(){
  if(sampling)return;
  if(data?.provider==="dropbox"&&!linuxStatusPending&&Date.now()>=linuxStatusAt){
    linuxStatusPending=true;
    linuxStatusAt=Date.now()+8000;
    const token=sequence;
    invoke(window.__DD_LINUX?"linux_dropbox_status":"windows_dropbox_files").catch(()=>({unavailable:true})).then(report=>{
      if(token!==sequence)return;
      linuxReport=report;
      renderSync();
    }).finally(()=>{linuxStatusPending=false;});
  }
  sampling=true;
  const token=sequence;
  try{
    const stats=await invoke("get_system_stats");
    if(token!==sequence)return;
    renderTraffic(stats.net_down,stats.net_up);
    const {net_total_received:received,net_total_sent:sent}=stats;
    if(Number.isFinite(received)&&Number.isFinite(sent)){
      trafficStart||={received,sent};
      $("transfer-total").textContent="表示中の累計　受信 "+trafficBytes(Math.max(0,received-trafficStart.received))+
        "　送信 "+trafficBytes(Math.max(0,sent-trafficStart.sent));
    }
  }catch{
    if(token===sequence){
      renderTraffic(null,null);
      $("traffic-scale").textContent="通信速度を取得できません";
    }
  }
  finally{sampling=false;}
}
function renderTransferDetails(tooltip,report){
  const {files,transfers}=window.DDCloudStatus.transferDetails(tooltip);
  const linuxFiles=report?.files||[];
  const paths=[...new Set([...files,...linuxFiles])];
  $("sync-files").replaceChildren(...paths.map(name=>{
    const row=document.createElement("li");
    row.textContent=name;
    return row;
  }));
  $("sync-file-note").textContent=report?.checked!=null
    ? (report.partial?"一部を確認":"ローカルのファイルを確認")+"（"+report.checked+"件）"+
        (paths.length?"":"　同期中のファイルは見つかりませんでした")
    : paths.length?"":data.name+"からファイル名を取得できると、ここに表示されます。";
  $("sync-transfers").replaceChildren(...transfers.map(({label,fields})=>{
    const row=document.createElement("li");
    row.textContent=label+"　"+fields.map(([name,value])=>name+" "+value).join("　");
    return row;
  }));
  $("sync-transfers").hidden=!transfers.length;
}
function renderSync(){
  const provider=data?.provider;
  const icon=window.DDCloudStatus.providerIcon(tray,provider);
  const dropbox=provider==="dropbox";
  const useLinux=dropbox&&window.__DD_LINUX;
  const tooltip=String((useLinux?linuxReport?.status:icon?.tooltip)||"").trim();
  const icons=useLinux?[{tooltip:"Dropbox\n"+tooltip}]:tray;
  const status=window.DDCloudStatus.transfer(icons,provider);
  $("dropbox-sync").hidden=!dropbox||!icon?.id;
  renderTransferDetails(tooltip,dropbox?linuxReport:null);
  $("recent-dropbox").hidden=!dropbox||!!window.__DD_LINUX;
  if(dropbox&&!window.__DD_LINUX){
    const files=linuxReport?.recent||[];
    $("recent-files").replaceChildren(...files.map(name=>{const li=document.createElement("li");li.textContent=name;return li;}));
    $("recent-note").textContent=files.length?"":!linuxReport?"確認中…":linuxReport.unavailable?"Windows検索から取得できません":"検索対象にファイルがありません";
    if(!$("sync-files").childElementCount)$("sync-file-note").textContent="転送中として報告されたファイルはありません。";
  }
  window.DDCloudStatus.renderProgress($("sync-progress"),status);
  $("transfer").textContent=status?.label||tooltip||
    (dropbox?"同期情報を取得できません。Dropboxアプリで確認できます。":"個別の転送状況はクライアントまたはWeb版で確認できます。");
  $("sync-report").textContent=status&&tooltip!==status.label?tooltip:"";
  $("sync-report").hidden=!$("sync-report").textContent;
}
const trayUpdates=api.event.listen("tray-icons",({payload})=>{
  trayRevision++;
  tray=payload;
  if(timer!=null)renderSync();
});
async function details(token){
  const current=data;
  const revision=trayRevision;
  const [disk,client,icons]=await Promise.allSettled([current.folder?invoke("get_disks"):[],
    invoke("cloud_drive_client",{provider:current.provider}),invoke("get_tray_icons")]);
  if(token!==sequence)return;
  if(icons.status==="fulfilled"&&revision===trayRevision)tray=icons.value;
  renderSync();
  const match=disk.status==="fulfilled"?window.DDCloudStatus.driveFor(current.folder,disk.value):null;
  $("storage").textContent=match?.total
    ?bytes(Math.max(0,match.total-match.available))+" 使用 / "+bytes(match.total)+"　空き "+bytes(match.available)
    :current.folder?"使用量を取得できません":"ローカルフォルダー未検出";
  const result=client.status==="fulfilled"?client.value:null;
  clientShortcut=result?.shortcut;
  $("view-client").hidden=!clientShortcut;
  $("client").textContent=window.__DD_LINUX&&current.provider==="dropbox"?"Dropbox CLI の同期状況":
    result?.running?"クライアント動作中":clientShortcut?"クライアント停止中":result?"クライアント未検出":"Web版で確認";
}
const opened=api.event.listen("cloud-drive-opened",({payload})=>{
  data=payload;
  const token=++sequence;
  $("provider").textContent=data.name;
  $("dropbox-quota").hidden=data.provider!=="dropbox";
  $("folder").textContent=data.folder||"";
  $("storage").textContent="確認中";
  recentRates.length=0;
  renderTraffic(null,null);
  $("transfer-total").textContent="—";
  trafficStart=null;
  linuxReport=null;
  linuxStatusAt=0;
  $("client").textContent="確認中";
  renderSync();
  $("error").textContent="";
  $("local").hidden=!data.folder;
  $("view-client").hidden=true;
  clearInterval(timer);
  timer=setInterval(sample,2000);
  sample();
  details(token);
});
function stop(){clearInterval(timer);timer=null;sequence++;}
const focus=panel.onFocusChanged(({payload})=>{if(!payload)stop();});
window.__TAURI__.event.listen("settings",event=>window.DDWidgetTheme.popup(event.payload));
const theme=invoke("get_settings").then(settings=>window.DDWidgetTheme.popup(settings));
window.dualdockContentReady?.(opened,theme,focus,trayUpdates);
$("local").addEventListener("click",()=>launch(data?.folder));
$("view-client").addEventListener("click",()=>launch(clientShortcut));
$("view-web").addEventListener("click",()=>launch(data?.url));
$("dropbox-quota").addEventListener("click",()=>launch("https://www.dropbox.com/account/plan"));
$("dropbox-sync").addEventListener("click",()=>{
  const icon=window.DDCloudStatus.providerIcon(tray,"dropbox");
  if(icon?.id)invoke("tray_action",{id:icon.id,action:"left"}).catch(error=>$("error").textContent=String(error));
});
function close(){stop();panel.hide();}
$("close").addEventListener("click",close);
document.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();close();}});
