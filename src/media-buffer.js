(() => {
  if (window !== window.top || location.protocol !== "https:") return;
  function requestBuffer(event) {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement) || media.srcObject || media.preload === "auto") return;
    // Keep the active stream and playhead intact. Calling load() would restart playback.
    media.preload = "auto";
  }
  for (const event of ["play", "waiting", "seeking"]) {
    document.addEventListener(event, requestBuffer, true);
  }
})();
