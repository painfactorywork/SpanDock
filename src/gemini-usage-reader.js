// Runs only inside the dedicated Gemini Web usage window.
// Reads explicitly labelled percentages in a visible usage dialog.
(() => {
  if(location.hostname!=='gemini.google.com')return;
  let previous='';
  setInterval(()=>{
    const panels=[...document.querySelectorAll('[role="dialog"],mat-dialog-container')]
      .filter(el=>el.getClientRects().length&&/usage limits|利用上限|使用量|使用上限/i.test(el.innerText));
    const rows=[];
    if(location.pathname==='/usage'){
      for(const item of document.querySelectorAll('main li, [role="main"] [role="listitem"]')){
        if(!item.getClientRects().length)continue;
        const text=item.innerText;
        const scope=/1\s*週間の上限|weekly limit/i.test(text)?'weekly':/現在の使用量|current usage/i.test(text)?'plan':null;
        const match=text.match(/(\d+(?:\.\d+)?)\s*%\s*(?:使用中|used)/i);
        if(!scope||!match)continue;
        const used=Number(match[1]);if(used>100)continue;
        let reset_iso=null;
        const date=text.match(/(?:(\d{1,2})月(\d{1,2})日(?:の)?)?(\d{1,2}):(\d{2})にリセット/);
        if(date){
          const now=new Date(),reset=new Date(now);
          if(date[1])reset.setMonth(Number(date[1])-1,Number(date[2]));
          reset.setHours(Number(date[3]),Number(date[4]),0,0);
          if(reset<=now){if(date[1])reset.setFullYear(reset.getFullYear()+1);else reset.setDate(reset.getDate()+1);}
          reset_iso=reset.toISOString();
        }
        if(!rows.some(row=>row.scope===scope))rows.push({scope,used_percent:used,reset_iso});
      }
    }
    for(const panel of panels){
      for(const meter of panel.querySelectorAll('[role="progressbar"]')){
        const label=[meter.getAttribute('aria-label'),meter.getAttribute('aria-valuetext')].filter(Boolean).join(' ');
        const raw=meter.getAttribute('aria-valuenow'),max=meter.getAttribute('aria-valuemax');
        if(!raw||max!=='100')continue;
        let used=Number(raw);
        if(!Number.isFinite(used)||used<0||used>100)continue;
        if(/remaining|left|残り|残量/i.test(label))used=100-used;
        else if(!/used|consumed|使用済|消費/i.test(label))continue;
        const scope=/week|週間|週次/i.test(label)?'weekly':/five.hour|5.hour|5\s*時間/i.test(label)?'plan':null;
        if(scope&&!rows.some(row=>row.scope===scope))rows.push({scope,used_percent:used});
      }
    }
    if(!rows.length)return;
    const key=JSON.stringify(rows);if(key===previous)return;previous=key;
    document.title='DualDockUsage:'+JSON.stringify({observed_at:new Date().toISOString(),rows});
  },3000);
})();
