"use strict";
(function(root){
  const KEY='dd.ai-usage.v1';
  const defaults=()=>[
    {id:'chatgpt',name:'ChatGPT（Codex枠）',provider:'chatgpt',scope:'plan',mode:'auto',unit:'%',limit:100,url:'https://chatgpt.com/codex/settings/usage'},
    {id:'codex-5h',name:'Codex 5時間',provider:'codex',scope:'primary',mode:'auto',unit:'%',limit:100,url:'https://chatgpt.com/codex/settings/usage'},
    {id:'codex-week',name:'Codex 週間',provider:'codex',scope:'secondary',mode:'auto',unit:'%',limit:100,url:'https://chatgpt.com/codex/settings/usage'},
    {id:'claude-5h',name:'Claude 5時間',provider:'claude',scope:'five_hour',mode:'auto',unit:'%',limit:100,url:'https://claude.ai/settings/usage'},
    {id:'claude-week',name:'Claude 週間',provider:'claude',scope:'seven_day',mode:'auto',unit:'%',limit:100,url:'https://claude.ai/settings/usage'},
    {id:'gemini',name:'Gemini（Antigravity）',provider:'gemini',scope:'plan',mode:'auto',unit:'%',limit:100,url:'https://antigravity.google/docs/plans'},
    {id:'gemini-web',name:'Gemini Web',provider:'gemini-web',scope:'plan',mode:'auto',unit:'%',limit:100,url:'https://gemini.google.com/app'},
    {id:'gemini-web-weekly',name:'Gemini Web 週間',provider:'gemini-web',scope:'weekly',mode:'auto',unit:'%',limit:100,url:'https://gemini.google.com/usage'},
    {id:'muse',name:'Muse（Meta）',provider:'muse',scope:'weekly',mode:'auto',unit:'%',limit:100,url:'https://muse.ai/'}
  ];
  function read(){
    try{
      const rows=JSON.parse(localStorage.getItem(KEY));
      if(Array.isArray(rows)){
        const builtIns=defaults();
        const migrated=rows.map(row=>{
          if(['chatgpt','gemini'].includes(row.id)&&row.mode==='manual'&&row.used==null&&!row.updated_at){
            return builtIns.find(item=>item.id===row.id);
          }
          if(row.id==='gemini'&&row.name==='Gemini')return {...row,name:'Gemini（Antigravity）'};
          if(row.id==='muse'&&row.mode==='manual'&&row.used==null&&!row.updated_at)return builtIns.find(item=>item.id==='muse');
          return row;
        });
        if(!localStorage.getItem(KEY+'.providers-v2')){
          for(const id of ['muse','gemini-web','gemini-web-weekly'])if(!migrated.some(row=>row.id===id))migrated.push(builtIns.find(row=>row.id===id));
          localStorage.setItem(KEY,JSON.stringify(migrated));localStorage.setItem(KEY+'.providers-v2','1');
        }
        return migrated;
      }
    }catch{}
    return defaults();
  }
  function fetch(invoke,rows=read(),force=false){
    return invoke('get_ai_usage',{
      ...(force?{force:true}:{}),
      chatgpt:rows.some(row=>row.mode==='auto'&&['chatgpt','codex'].includes(row.provider)),
      gemini:rows.some(row=>row.mode==='auto'&&['gemini','gemini-web'].includes(row.provider)),
    });
  }
  function save(rows){localStorage.setItem(KEY,JSON.stringify(rows));}
  function resolve(row,automatic=[],now=Date.now()){
    const auto=row.mode==='auto';
    const found=auto?automatic.reduce((latest,sample)=>{
      if(sample.provider!==row.provider||sample.scope!==row.scope)return latest;
      return !latest||Date.parse(sample.observed_at)>(Date.parse(latest.observed_at)||0)?sample:latest;
    },null):null;
    const used=auto?found?.used_percent:row.used;
    const limit=auto?100:row.limit;
    const observed=auto?found?.observed_at:row.updated_at;
    const reset=auto?(found?.resets_at?found.resets_at*1000:found?.reset_iso?Date.parse(found.reset_iso):null):(row.reset_at?Date.parse(row.reset_at):null);
    const valid=typeof used==='number'&&Number.isFinite(used)&&used>=0&&typeof limit==='number'&&Number.isFinite(limit)&&limit>0;
    const expired=Number.isFinite(reset)&&reset>0&&reset<=now;
    const stale=!!(auto&&found&&(!observed||!Number.isFinite(Date.parse(observed))||now-Date.parse(observed)>15*60000));
    return {known:valid&&!expired,used,limit,remaining:valid?Math.max(0,limit-used):null,
      percent:valid?Math.min(100,used/limit*100):0,reset,observed,stale,expired,
      source:auto?(found?.source||'自動データ未取得'):'手入力'};
  }
  root.DDUsage={KEY,defaults,read,save,resolve,fetch};
})(typeof window==='undefined'?globalThis:window);
