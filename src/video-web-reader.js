(() => {
  if (window !== window.top || location.protocol !== "https:") return;
  const host=location.hostname;
  const matches=domain=>host===domain||host.endsWith("."+domain);
  const streamingSite=["netflix.com","primevideo.com","disneyplus.com","hulu.jp","unext.jp","tv.apple.com"].some(matches);
  if (!streamingSite && !["www.amazon.co.jp","www.amazon.com"].includes(host)) return;

  const prefix="SpanDockVideo:";
  const brands=/^(?:netflix|prime video|amazon prime video|disney\+|hulu|u[-‐‑–]next|ユーネクスト|apple tv\+?)$/i;
  const normalize=title=>String(title||"").replace(/\s+/g," ").trim().slice(0,180);
  const useful=title=>title&&!brands.test(title)&&!/^(?:loading|読み込み中|ログイン|sign in)$/i.test(title);
  function cleanPageTitle(title){
    return normalize(title.replace(/^(?:prime video|netflix|disney\+|hulu|u[-‐‑–]next|apple tv\+?)\s*[:|：]\s*/i,"")
      .replace(/\s*(?:[|｜:：–—-])\s*(?:netflix|amazon prime video|prime video|disney\+|hulu|u[-‐‑–]next|apple tv\+?).*$/i,""));
  }
  function contentTitle(original){
    const validPath=streamingSite||location.pathname.startsWith("/gp/video");
    if(!validPath)return null;
    const session=navigator.mediaSession;
    const videos=[...document.querySelectorAll("video")];
    const current=videos.find(video=>video.readyState>0&&!video.ended&&!video.paused)||
      videos.find(video=>video.readyState>0&&!video.ended&&video.currentTime>0);
    if(!current && session?.playbackState!=="playing")return null;
    const mediaTitle=normalize(session?.metadata?.title);
    if(useful(mediaTitle))return mediaTitle;
    const playerTitle=normalize(document.querySelector(
      '[data-uia="video-title"], .atvwebplayersdk-title-text, [data-testid="player-title"]'
    )?.textContent);
    if(useful(playerTitle))return playerTitle;
    const page=cleanPageTitle(original);
    return useful(page)?page:null;
  }

  function report(){
    if(!document.head||document.title.startsWith(prefix))return;
    const original=document.title;
    const message=prefix+JSON.stringify({title:contentTitle(original)});
    document.title=message;
    setTimeout(()=>{if(document.title===message)document.title=original;},100);
  }
  for(const event of ["play","pause","ended","emptied"])document.addEventListener(event,report,true);
  setInterval(report,3000);
})()
