(() => {
  if(window.top!==window||location.hostname!=='claude.ai')return;
  const scopes=[
    ['five_hour',/^(?:current session|現在の(?:セッション|使用量)|5\s*時間(?:の上限|枠)?)$/i],
    ['seven_day',/^(?:all models|すべてのモデル|全モデル)$/i],
  ];
  const visible=element=>element.getClientRects().length>0;
  const normalize=text=>(text||'').normalize('NFKC').trim();
  let last='',pending=false;
  function scan(){
    if(document.hidden||!(/^\/settings\/usage\/?$/.test(location.pathname)||location.hash.startsWith('#settings/usage')))return;
    const labels=[...document.querySelectorAll('h2,h3,h4,h5,span,p,div,[role="heading"]')]
      .filter(element=>element.childElementCount<=1&&visible(element));
    const rows=[];
    for(const [scope,label] of scopes){
      const heading=labels.find(element=>label.test(normalize(element.innerText)));
      if(!heading)continue;
      let group=heading.parentElement;
      for(let level=0;group&&level<5;level++,group=group.parentElement){
        const text=normalize(group.innerText);
        if(text.length>550||scopes.some(([other,pattern])=>other!==scope&&text.split('\n').some(line=>pattern.test(line.trim()))))break;
        const value=[...text.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%\s*(?:used\b|使用済み?|使用中|消費)|(?:使用済み?|使用率|使用量)\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)\s*%/gi)];
        if(value.length>1)break;
        if(value.length===1){
          const used=Number(value[0][1]??value[0][2]);
          if(used<=100)rows.push({scope,used_percent:used});
          break;
        }
      }
    }
    if(!rows.length||pending)return;
    const key=JSON.stringify(rows);
    if(key===last)return;
    if(window.__DD_USAGE_EMBEDDED===true){
      document.title='DualDockProviderUsage:'+key;
      last=key;
    }else if(chrome.runtime?.sendMessage){
      pending=true;
      chrome.runtime.sendMessage({provider:'claude-web',rows},result=>{
        pending=false;
        if(!chrome.runtime.lastError&&result?.ok)last=key;
      });
    }
  }
  setInterval(scan,3000);
  document.addEventListener('visibilitychange',scan);
})();
