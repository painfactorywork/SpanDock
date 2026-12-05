(() => {
  if (window !== window.top || ![
    "music.youtube.com", "open.spotify.com", "music.apple.com",
    "music.amazon.co.jp", "music.amazon.com",
  ].includes(location.hostname) || location.protocol !== "https:") return;

  const prefix = "DualDockMusic:";
  const mediaSession = navigator.mediaSession;
  const handlers = new Map();
  if (mediaSession?.setActionHandler) {
    const setHandler = mediaSession.setActionHandler.bind(mediaSession);
    mediaSession.setActionHandler = (action, handler) => {
      setHandler(action, handler);
      if (handler) handlers.set(action, handler);
      else handlers.delete(action);
    };
  }
  const mediaElement = () => {
    const elements = [...document.querySelectorAll("audio,video")].filter(el => el.readyState > 0);
    return elements.find(el => !el.paused && !el.ended) || elements.find(el => el.currentTime > 0) || elements[0];
  };
  function playingVideo(){
    return [...document.querySelectorAll("video")].find(video =>
      video.videoWidth > 0 && video.videoHeight > 0 && !video.ended &&
      (!video.paused || video.currentTime > 0) && !(video.loop && video.muted) &&
      video.getBoundingClientRect().width > 1 && video.getBoundingClientRect().height > 1);
  }
  // Style the attached video in place; toggling popover hides it briefly and can pause WebKit playback.
  let compactVideo=null;
  function restoreVideo(){
    if(!compactVideo)return;
    const {video,controls}=compactVideo;
    compactVideo=null;

    video.removeAttribute("data-spandock-video");
    video.controls=controls;
  }
  function showCompactVideo(){
    const video=playingVideo();
    if(!video || compactVideo?.video===video)return;
    restoreVideo();
    if(!document.getElementById("spandock-video-style")){
      const style=document.createElement("style");style.id="spandock-video-style";
      style.textContent=":is(body,body *):has(video[data-spandock-video]){transform:none!important;filter:none!important;perspective:none!important;contain:none!important;overflow:visible!important;clip-path:none!important;z-index:2147483646!important}video[data-spandock-video]{z-index:2147483647!important;position:fixed!important;inset:0!important;margin:0!important;padding:0!important;border:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;object-fit:contain!important;background:black!important;transform:none!important}";
      document.head.append(style);
    }
    compactVideo={video,controls:video.controls};
    video.setAttribute("data-spandock-video","");
    video.controls=true;
  }
  window.addEventListener("spandock-video-compact",showCompactVideo);
  window.addEventListener("spandock-video-in-view",()=>{
    playingVideo()?.scrollIntoView({block:"center",inline:"center",behavior:"instant"});
  });
  window.addEventListener("spandock-video-restore",restoreVideo);
  window.addEventListener("pagehide",restoreVideo);
  document.addEventListener("ended",event=>{
    if(compactVideo?.video===event.target)restoreVideo();
  },true);
  const can = (action, media) => handlers.has(action) || !!media;
  const spotify = location.hostname === "open.spotify.com";
  const spotifyButton = () => spotify ? document.querySelector('button[data-testid="control-button-playpause"]') : null;
  function isPlaying(media, button) {
    const label = button?.getAttribute?.("aria-label")?.trim() || "";
    if (/^(pause|一時停止)$/i.test(label)) return true;
    if (/^(play|再生)$/i.test(label)) return false;
    return !!(media && !media.paused && !media.ended) || mediaSession?.playbackState === "playing";
  }
  const lineSelector = '[data-testid="lyrics-line"],[data-testid="fullscreen-lyric"],[data-testid="lyrics-line-active"],.lyrics-lyricsContent-lyric';
  // Spotify also ships compiled class names for its current-line state.
  const activeClass = '.lyrics-lyricsContent-active,.EhKgYshvOwpSrTv399Mw,.RL7r4lsMHxMySdFr,._gZrl2ExJwyxPy1pEUG2,.arY01KDGhWNgzlAHlhpd';
  const lyricScope = '[data-testid*="lyrics"],[style*="--lyrics-color-background"]';
  const activeLine = [
    '[data-testid="lyrics-line-active"]',activeClass,
    ':is('+lineSelector+'):is([aria-current="true"],[aria-current="step"],[data-active="true"],[data-state="active"])',
    ':is('+lyricScope+') [aria-current="true"]:not(button):not(a)',
    ':is('+lyricScope+') [data-active="true"]:not(button):not(a)',
  ].join(',');
  let colorContext;
  function currentLyric(media) {
    for (const track of Array.from(media?.textTracks || [])) {
      if (!["lyrics","captions","subtitles"].includes(track.kind)) continue;
      const cue=Array.from(track.activeCues || []).find(cue=>typeof cue.text==="string" && cue.text.trim());
      if(cue)return cue.text.trim().slice(0,300);
    }
    const active = document.querySelector(activeLine);
    if(active?.textContent.trim())return active.textContent.trim().slice(0,300);
    const scope=document.querySelector('[data-testid="lyrics-container"],[data-testid="lyrics-page"],[style*="--lyrics-color-active"]');
    if(!scope?.querySelectorAll)return "";
    const rows=[...scope.querySelectorAll(lineSelector+', [data-start-time-ms], [dir="auto"][role="button"]')];
    if(Number.isFinite(media?.currentTime)){
      const timed=rows.filter(row=>/^\d+$/.test(row.getAttribute("data-start-time-ms")||""));
      const now=media.currentTime*1000;
      const current=timed.filter(row=>Number(row.dataset.startTimeMs)<=now)
        .sort((a,b)=>Number(b.dataset.startTimeMs)-Number(a.dataset.startTimeMs))[0];
      if(current)return current.textContent.trim().slice(0,300);
    }
    const highlighted=rows.filter(row=>{
      const style=getComputedStyle(row);
      const color=style.getPropertyValue("--lyrics-color-active").trim();
      if(!color || !row.getClientRects().length)return false;
      const ctx=colorContext ||= document.createElement("canvas").getContext("2d");
      if(!ctx || !CSS.supports("color",color))return false;
      ctx.fillStyle=color;const expected=ctx.fillStyle;
      ctx.fillStyle=style.color;return ctx.fillStyle===expected;
    });
    return highlighted.length===1?highlighted[0].textContent.trim().slice(0,300):"";
  }
  let lastPageTitle = "", reportGeneration = 0;
  function report() {
    if (!document.head) return;
    const media = mediaElement();
    const metadata = mediaSession?.metadata;
    const player = location.hostname === "music.youtube.com" ? document.querySelector("ytmusic-player-bar") : null;
    const button = spotifyButton();
    const playing = isPlaying(media, button);
    const title = (metadata?.title || player?.querySelector(".title")?.textContent || (button ? "Spotify" : "")).trim().slice(0, 220);
    const artist = (metadata?.artist || player?.querySelector(".byline")?.textContent || "").trim().slice(0, 220);
    if (!title || (!media && !metadata && !button)) return;
    const art = metadata?.artwork?.[0]?.src || player?.querySelector("img.image")?.src || "";
    const original = document.title.startsWith(prefix) ? lastPageTitle : document.title;
    lastPageTitle = original;
    const generation = ++reportGeneration;
    document.title = prefix + JSON.stringify({
      title, artist, playing, position: Number.isFinite(media?.currentTime) ? media.currentTime : 0,
      duration: Number.isFinite(media?.duration) ? media.duration : 0,
      has_video: !!playingVideo(),
      lyrics: spotify ? currentLyric(media) : "",
      lyrics_open: spotify && (location.pathname === "/lyrics" || !!document.querySelector('[data-testid="lyrics-page"],[data-testid="lyrics-container"],[data-testid="lyrics-line"],[data-testid="fullscreen-lyric"],[style*="--lyrics-color-background"]')),
      artwork: art.slice(0, 1400),
      controls: {
        previous: handlers.has("previoustrack"),
        toggle: can(playing ? "pause" : "play", media) || !!button,
        stop: can("stop", media) || (spotify && playing && (handlers.has("pause") || !!button)),
        next: handlers.has("nexttrack"),
      },
    });
    setTimeout(() => {
      if (generation === reportGeneration && document.title.startsWith(prefix)) document.title = original;
    }, 180);
  }
  window.addEventListener("dualdock-music-action", async event => {
    const media = mediaElement();
    const button = spotifyButton();
    const playing = isPlaying(media, button);
    const action = {
      previous: "previoustrack", next: "nexttrack", stop: "stop",
      toggle: playing ? "pause" : "play",
    }[event.detail];
    try {
      if (handlers.has(action)) await handlers.get(action)({action});
      else if (button && (action === "play" || action === "pause" || (action === "stop" && playing))) {
        button.click();
      }
      else if (spotify && action === "stop" && playing && handlers.has("pause")) {
        await handlers.get("pause")({action:"pause"});
      }
      else if (media && action === "play") await media.play();
      else if (media && action === "pause") media.pause();
      else if (media && action === "stop") {
        media.pause();
        if (Number.isFinite(media.duration)) media.currentTime = 0;
      }
    } catch {}
    report();
  });
  for (const event of ["play", "pause", "loadedmetadata", "seeked", "ended"]) {
    document.addEventListener(event, report, true);
  }
  if (spotify && typeof MutationObserver !== "undefined") {
    const lyricNodes = lineSelector + "," + activeClass + "," + lyricScope;
    const containsLine = node => node.matches?.(lyricNodes) || node.querySelector?.(lyricNodes);
    const observer = new MutationObserver(changes => {
      if (changes.some(change => {
        const target = change.target.nodeType === 3 ? change.target.parentElement : change.target;
        return target?.closest?.(lyricNodes) || (change.type === "childList" &&
          ([...change.addedNodes, ...change.removedNodes].some(containsLine)));
      })) report();
    });
    observer.observe(document, {subtree:true, attributes:true, childList:true, characterData:true,
      attributeFilter:["class","aria-current","data-active","data-state","data-testid"]});
  }
  setInterval(report, spotify ? 450 : 1500);
})();
