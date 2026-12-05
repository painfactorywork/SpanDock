"use strict";
(()=>{
  const key="spandock.updates.v1";
  const defaultRepository="painfactorywork/SpanDock";
  function read(){
    let saved;
    try{saved=JSON.parse(localStorage.getItem(key));}catch{}
    if(!saved?.repository)return {auto:true,checked:0};
    return {auto:saved.auto!==false,checked:saved.repository===defaultRepository?saved.checked:0};
  }
  const invoke=install=>window.__TAURI__.core.invoke("release_update",{install});
  const auto=document.getElementById("update-auto");
  const store=cfg=>localStorage.setItem(key,JSON.stringify({...cfg,repository:defaultRepository}));
  if(window.__DD_LINUX){
    if(auto){
      const card=auto.closest(".card");
      card.previousElementSibling.hidden=true;
      card.hidden=true;
    }
    return;
  }
  if(!auto){
    if(window.__DD_SECONDARY_MONITOR || window.__DD_SAFE_MODE)return;
    async function check(){
      const cfg=read();
      if(!cfg.auto || Date.now()-(cfg.checked||0)<6*3600000)return;
      store({...cfg,checked:Date.now()});
      try{await invoke(true);}catch(error){console.warn("SpanDock update",error);}
    }
    setTimeout(check,30000);setInterval(check,60000);return;
  }
  const byId=id=>document.getElementById("update-"+id);
  const status=byId("status"),check=byId("check"),install=byId("install");
  auto.checked=read().auto;
  auto.onchange=()=>{
    store({auto:auto.checked,checked:0});
    status.textContent="保存しました。";
  };
  async function run(apply){
    store({auto:auto.checked,checked:Date.now()});
    check.disabled=install.disabled=auto.disabled=true;
    status.textContent=apply?"更新をダウンロードしています…":"更新を確認しています…";
    try{
      const version=await invoke(apply);
      status.textContent=version?"更新版 "+version+" が見つかりました。":"最新版です。";
      install.hidden=!version;
    }catch(error){status.textContent="更新できませんでした。"+String(error);}
    finally{check.disabled=install.disabled=auto.disabled=false;}
  }
  check.onclick=()=>run(false);install.onclick=()=>run(true);
})();
