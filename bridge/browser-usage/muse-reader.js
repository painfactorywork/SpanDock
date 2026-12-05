(() => {
  if(window.top!==window||!['muse.ai','www.muse.ai'].includes(location.hostname))return;
  const weekly=/weekly (?:limit|usage|quota)|週間の?(?:使用量|利用量|上限)|週次(?:使用量|上限)|1\s*週間/i;
  const usageHeading=/^(?:usage|使用量|利用量|使用状況|利用状況)$/i;
  const normalize=text=>(text||'').normalize('NFKC').trim();
  let last='',pending=false;
  function percent(text){
    const used=text.match(/(\d{1,3}(?:\.\d+)?)\s*%\s*(?:使用済み?|使用中|消費|used\b)/i)
      ||text.match(/(?:使用済み?|使用率)\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)\s*%/i);
    if(used)return Number(used[1]);
    const left=text.match(/(\d{1,3}(?:\.\d+)?)\s*%\s*(?:残り|remaining\b|left\b)/i)
      ||text.match(/(?:残り|remaining)\s*(\d{1,3}(?:\.\d+)?)\s*%/i);
    if(left)return 100-Number(left[1]);
    const ratio=text.match(/([\d,]+(?:\.\d+)?)\s*([kmb万億])?\s*(?:tokens?|トークン)?\s*(?:[\/／]|of)\s*([\d,]+(?:\.\d+)?)\s*([kmb万億])?\s*(?:tokens?|トークン)/i);
    if(!ratio)return NaN;
    const units={k:1e3,m:1e6,b:1e9,万:1e4,億:1e8};
    const count=(value,unit)=>Number(value.replaceAll(',',''))*(units[unit?.toLowerCase()]||1);
    return 100*count(ratio[1],ratio[2])/count(ratio[3],ratio[4]);
  }
  function scan(){
    if(document.hidden)return;
    const settings=/^\/(?:settings|account)(?:\/|$)/i.test(location.pathname);
    const labels=[...document.querySelectorAll('h1,h2,h3,h4,[role="heading"],p,span,div')].filter(element=>
      element.childElementCount<=1&&element.getClientRects().length&&usageHeading.test(normalize(element.innerText)));
    const groups=new Set(document.querySelectorAll('[role="dialog"],dialog[open],[aria-modal="true"]'));
    for(const label of labels){
      let parent=label.parentElement;
      for(let n=0;parent&&n<5;n++,parent=parent.parentElement){
        const text=normalize(parent.innerText);
        if(text.length>1400)break;
        if(weekly.test(text)&&(settings||parent.closest('[role="dialog"],dialog[open],[aria-modal="true"]')||
          /(?:manage subscription|free plan|power plan|maximum plan|サブスクリプションを管理|無料プラン)/i.test(text)))groups.add(parent);
      }
    }
    const candidates=[...groups].filter(element=>element.getClientRects().length)
      .map(element=>normalize(element.innerText)).filter(text=>text.length<=1400&&weekly.test(text))
      .sort((a,b)=>a.length-b.length);
    const used=candidates.map(percent).find(value=>value>=0&&value<=100);
    if(used===undefined||pending)return;
    const rows=[{scope:'weekly',used_percent:Math.round(used*100)/100}],key=JSON.stringify(rows);
    if(key===last)return;
    if(window.__DD_USAGE_EMBEDDED===true){
      document.title='DualDockProviderUsage:'+key;
      last=key;
    }else if(chrome.runtime?.sendMessage){
      pending=true;
      chrome.runtime.sendMessage({provider:'muse',rows},result=>{
        pending=false;
        if(!chrome.runtime.lastError&&result?.ok)last=key;
      });
    }
  }
  setInterval(scan,4000);
  document.addEventListener('visibilitychange',scan);
})();
