"use strict";
window.createAIQuotaTile=function(row,automatic){
  const v=window.DDUsage.resolve(row,automatic),tile=document.createElement('div');tile.className='ai-quota';tile.dataset.provider=row.provider||'custom';
  const ring=document.createElement('span');ring.className='quota-ring';
  const inner=document.createElement('span');inner.className='quota-ring-inner';
  inner.textContent=v.known?Math.round((1-v.used/v.limit)*100).toString().replace(/^-.*/, '0')+'%':'—';
  ring.append(inner);ring.style.setProperty('--remaining-angle',(v.known?Math.max(0,100-v.percent)*3.6:0)+'deg');
  tile.classList.toggle('unknown',!v.known);tile.classList.toggle('stale',v.stale);tile.classList.toggle('low',v.known&&v.remaining/v.limit<=0.2);
  const text=document.createElement('span');text.className='quota-copy';const label=document.createElement('strong');label.textContent=row.name;
  const value=document.createElement('span');value.textContent=v.known?'残り '+Number(v.remaining.toFixed(1))+(row.mode==='auto'?'%':row.unit||''):v.expired?'更新待ち':'未取得';
  const reset=document.createElement('small');
  if(v.stale)reset.textContent='古い観測値';
  else if(v.reset&&v.reset>Date.now()){const minutes=Math.ceil((v.reset-Date.now())/60000);reset.textContent='↻ '+(minutes>=60?Math.floor(minutes/60)+'時間'+minutes%60+'分':minutes+'分');}
  else reset.textContent=row.mode==='auto'?'自動・最終観測':'手入力';
  text.append(label,value,reset);tile.append(ring,text);
  tile.title=v.source+(v.observed?' · 更新 '+new Date(v.observed).toLocaleString():'')+(v.reset?' · リセット '+new Date(v.reset).toLocaleString():'');
  return tile;
};
window.createAISummary=function(rows,automatic){
  const group=document.createElement('div');group.className='ai-summary';
  const groups=new Map();
  for(const row of rows){const key=row.provider==='custom'?row.name:row.provider;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);}
  const names={chatgpt:'ChatGPT',codex:'Codex',claude:'Claude',gemini:'Gemini（Antigravity）','gemini-web':'Gemini Web',muse:'Muse（Meta）'};
  for(const [provider,options] of groups){
    const known=options.map(row=>({row,value:window.DDUsage.resolve(row,automatic)})).filter(r=>r.value.known).sort((a,b)=>a.value.remaining/a.value.limit-b.value.remaining/b.value.limit);
    const selected=known[0]?.row||options[0];
    const tile=window.createAIQuotaTile({...selected,name:names[provider]||selected.name},automatic);
    tile.title+=' · 表示枠: '+selected.name+'（取得済みの枠のうち最少残量）';group.append(tile);
  }
  if(!rows.length)group.textContent='AIを追加';return group;
};

