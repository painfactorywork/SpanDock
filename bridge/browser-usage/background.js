chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  let url;try{url=new URL(sender.url);}catch{return;}
  if(url.protocol!=='https:'||!['gemini.google.com','muse.ai','www.muse.ai','claude.ai'].includes(url.hostname))return;
  if(url.hostname==='claude.ai'&&!(url.pathname.startsWith('/settings/usage')||url.hash.startsWith('#settings/usage')))return;
  if(url.hostname==='gemini.google.com'&&!/^\/(?:usage|app)(?:\/|$)/.test(url.pathname))return;
  const provider=url.hostname==='claude.ai'?'claude-web':url.hostname==='gemini.google.com'?'gemini-web':'muse';
  if(message?.provider!==provider||!Array.isArray(message.rows))return;
  chrome.runtime.sendNativeMessage('com.dualdock.usage',message,result=>{
    const error=chrome.runtime.lastError;
    const ok=!error&&result?.ok===true;
    chrome.action.setBadgeText({text:ok?'✓':'!'});
    chrome.action.setBadgeBackgroundColor({color:ok?'#27815d':'#b84a4a'});
    chrome.action.setTitle({title:ok?'使用量をDualDockに反映しました':'DualDockへの使用量の反映に失敗しました'});
    reply({ok});
  });
  return true;
});
