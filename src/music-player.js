"use strict";
const api=window.__TAURI__,invoke=api.core.invoke,playerWindow=api.window.getCurrentWindow();
const provider=window.__DD_MUSIC_PROVIDER==="all"?null:window.__DD_MUSIC_PROVIDER;
const services={
  "youtube-music":["YouTube Music","https://music.youtube.com/"],
  "spotify":["Spotify","https://open.spotify.com/"],
  "apple-music":["Apple Music","https://music.apple.com/"],
  "amazon-music":["Amazon Music","https://music.amazon.co.jp/"],
};
const buttons=[...document.querySelectorAll("button[data-action]")];
const cover=document.getElementById("cover"),track=document.getElementById("track");
const artist=document.getElementById("artist"),timeline=document.getElementById("timeline");
const errorText=document.getElementById("error"),openService=document.getElementById("open-service");
let snapshot=null,reading=false,controlling=false,opened=false;

function timeLabel(seconds){
  const value=Math.max(0,Math.floor(seconds));
  return Math.floor(value/60)+":"+String(value%60).padStart(2,"0");
}
function render(){
  track.textContent=snapshot?.title||"再生中の曲はありません";
  artist.textContent=snapshot?.artist||"";
  if(provider==="spotify"){
    document.getElementById("service").textContent=snapshot?.source&&snapshot.source!=="web:spotify"?"Spotify · アプリ":"Spotify · Web";
    const lyrics=document.getElementById("lyrics");
    lyrics.hidden=false;
    const line=snapshot?.lyrics || (snapshot?.lyrics_open ? "歌詞画面は開いています。現在行を取得できていません。" :
      snapshot?.source==="web:spotify" ? "" : "Spotify Webで曲を再生してください。");
    lyrics.hidden=!line || snapshot?.has_video;
    if(lyrics.textContent!==line){lyrics.textContent=line;lyrics.scrollTop=0;}
  }
  track.title=track.textContent;
  artist.title=artist.textContent;
  cover.hidden=!snapshot?.thumbnail;
  if(snapshot?.thumbnail){
    if(cover.getAttribute("src")!==snapshot.thumbnail)cover.src=snapshot.thumbnail;
  }else cover.removeAttribute("src");
  timeline.hidden=!(snapshot?.duration>0);
  if(!timeline.hidden){
    const progress=document.getElementById("progress");
    progress.max=snapshot.duration;
    progress.value=Math.min(snapshot.duration,snapshot.position);
    document.getElementById("elapsed").textContent=timeLabel(snapshot.position);
    document.getElementById("duration").textContent=timeLabel(snapshot.duration);
  }
  for(const button of buttons){
    const startSpotify=provider==="spotify"&&!snapshot&&button.dataset.action==="toggle";
    button.disabled=controlling||(!startSpotify&&!snapshot?.controls?.[button.dataset.action]);
    if(button.dataset.action==="toggle"){
      const label=startSpotify?"Spotify Webを開く":snapshot?.playing?"一時停止":"再生";
      button.textContent=snapshot?.playing?"Ⅱ":"▶";
      button.setAttribute("aria-label",label);
      button.title=label;
    }
  }
}
let lyricUpdatePending=false;
async function refresh(){
  if(reading)return;
  reading=true;
  try{
    snapshot=await invoke("get_media_snapshot",provider?{provider}:undefined);
    const service=services[snapshot?.source?.replace(/^web:/,"")];
    if(opened && snapshot?.has_video && service){
      await invoke("open_mini_browser",{address:service[1],x:innerWidth/2,y:innerHeight/2,compactVideo:true});
      await playerWindow.hide();
      opened=false;
    }
  }
  catch{snapshot=null;}
  finally{reading=false;render();if(lyricUpdatePending){lyricUpdatePending=false;void refresh();}}
}
for(const button of buttons)button.addEventListener("click",async()=>{
  const action=button.dataset.action;
  if(controlling)return;
  if(provider==="spotify"&&!snapshot&&action==="toggle"){
    controlling=true;
    render();
    try{
      await invoke("open_mini_browser",{address:services[provider][1],x:innerWidth/2,y:innerHeight/2});
      errorText.textContent="Webプレーヤーで曲を選んでください。";
    }catch(error){errorText.textContent=String(error);}
    finally{controlling=false;await refresh();render();}
    return;
  }
  if(!snapshot?.controls?.[action])return;
  controlling=true;
  errorText.textContent="";
  render();
  try{await invoke("media_control",{action,provider,source:snapshot.source});}
  catch(error){errorText.textContent=String(error);}
  finally{controlling=false;await refresh();render();}
});
if(services[provider]){
  const [name,address]=services[provider];
  document.getElementById("service").textContent=name;
  openService.hidden=false;
  if(provider==="spotify"){
    openService.textContent="Spotifyの歌詞を開く";
  }
  openService.addEventListener("click",()=>{
    invoke("open_mini_browser",{address:provider==="spotify"?"https://open.spotify.com/lyrics":address,x:window.innerWidth/2,y:window.innerHeight/2})
      .catch(error=>{errorText.textContent=String(error);});
  });
}
const close=async()=>{
  opened=false;
  try{await playerWindow.hide();}
  catch(error){opened=true;errorText.textContent=String(error);}
};
document.getElementById("close").addEventListener("click",close);
document.addEventListener("keydown",event=>{if(event.key==="Escape")close();});
const applySettings=settings=>window.DDWidgetTheme.popup(settings);
api.event.listen("settings",event=>applySettings(event.payload));
if(provider==="spotify")api.event.listen("spotify-line-changed",()=>{
  if(!opened)return;
  if(reading)lyricUpdatePending=true;else void refresh();
});
const ready=api.event.listen("music-player-opened",()=>{opened=true;refresh();});
render();
window.dualdockContentReady?.(ready,invoke("get_settings").then(applySettings));
setInterval(()=>{if(opened&&!document.hidden)refresh();},provider==="spotify"?300:2000);
