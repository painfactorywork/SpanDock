"use strict";
window.DDNotifications = (() => {
  const historyKey="dd.notifications.history.v1";
  const stateKey="dd.notifications.state.v1";
  const format=new Intl.NumberFormat("ja-JP");
  function read(key,fallback){
    try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}
  }
  function history(){
    const rows=read(historyKey,[]);
    return Array.isArray(rows)?rows:[];
  }
  function install(invoke,settings){
    const state=read(stateKey,{});
    let pending=null;
    let deliveries=Promise.resolve();
    function commit(rows){
      localStorage.setItem(stateKey,JSON.stringify(state));
      if(!rows.length)return;
      localStorage.setItem(historyKey,JSON.stringify([...rows,...history()].slice(0,50)));
      deliveries=deliveries.then(()=>invoke("show_dock_notification",{count:rows.length})).catch(()=>{});
    }
    function sns(){
      if(settings().notify_sns===false){delete state.sns;return commit([]);}
      const previous=state.sns||{};
      const next=Object.create(null), notices=[];
      for(const row of window.DDSns.snapshot()){
        const key=row.platform+"\n"+row.id;
        const old=previous[key];
        if(row.needsAuth||row.error||row.count===null||!Number.isFinite(Date.parse(row.updatedAt))){
          if(old)next[key]=old;
          continue;
        }
        if(old&&Date.parse(row.updatedAt)<=Date.parse(old.at)){next[key]=old;continue;}
        next[key]={count:row.count,at:row.updatedAt};
        if(!old||row.count===old.count)continue;
        const delta=row.count-old.count;
        const meta=window.DDSns.meta[row.platform];
        const change=(delta>0?"+":"−")+format.format(Math.abs(delta));
        notices.push({title:meta.label+" · "+row.id,body:meta.unit+" "+change+"（現在 "+format.format(row.count)+"）",at:Date.now()});
      }
      state.sns=next;commit(notices);
    }
    function observeAi(rows,automatic){
      if(settings().notify_ai===false){delete state.ai;return commit([]);}
      const threshold=settings().notify_ai_threshold??20, now=Date.now();
      const previous=state.ai||{}, next=Object.create(null), notices=[];
      const observed=new Set();
      const autoRows=rows.filter(row=>row.mode==="auto");
      for(const row of autoRows){
        const provider=row.provider==="chatgpt"?"codex":row.provider;
        const scope=row.provider==="chatgpt"&&row.scope==="plan"?"primary":row.scope;
        const key=provider+"\n"+scope;
        const sample=window.DDUsage.resolve(row,automatic,now), old=previous[key];
        if(!sample.known||sample.stale){
          if(old&&!observed.has(key))next[key]=old;
          continue;
        }
        if(observed.has(key))continue;
        observed.add(key);
        const percent=100-sample.percent;
        const low=percent<=threshold;
        const reset=Number.isFinite(sample.reset)?sample.reset:null;
        const at=Date.parse(sample.observed);
        if(old&&at<old.at){next[key]=old;continue;}
        const newWindow=(old?.reset&&reset&&old.reset!==reset&&at>=old.reset)
          || (old?.reset==null&&reset==null&&percent>threshold+5);
        const announced=old?.announced&&!newWindow;
        next[key]={announced:!!announced||low,reset,at};
        if(low&&!announced){
          const remaining=percent>0&&percent<1?"1％未満":format.format(Math.floor(percent))+"％";
          notices.push({title:row.name+" の残量",body:"残り "+remaining+(reset?" · リセット "+new Date(reset).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):""),at:now});
        }
      }
      state.ai=next;commit(notices);
    }
    function fetchAi(rows){
      if(pending)return pending;
      pending=window.DDUsage.fetch(invoke,rows).then(automatic=>{
        observeAi(rows,automatic);
        return automatic;
      }).finally(()=>{pending=null;});
      return pending;
    }
    function configChanged(previous,current){
      const stopSns=previous.notify_sns!==false&&current.notify_sns===false;
      const stopAi=previous.notify_ai!==false&&current.notify_ai===false;
      if(stopSns)delete state.sns;
      if(stopAi)delete state.ai;
      if(stopSns||stopAi)commit([]);
    }
    return {sns,fetchAi,configChanged};
  }
  return {install,history,historyKey};
})();
