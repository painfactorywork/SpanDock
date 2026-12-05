"use strict";
// A bounded queue: repeated renders share one request, failures expire.
(function (root) {
  function createIconLoader(invoke, { concurrency = 2, maxEntries = 256, now = Date.now } = {}) {
    const entries = new Map(), queue = [];
    let active = 0;
    function pump() {
      while (active < concurrency && queue.length) {
        const { path, entry, resolve } = queue.shift();
        active++;
        Promise.resolve().then(() => invoke("get_app_icon", { path })).catch(() => null)
          .then(value => {
            const source = typeof value === "string" && value.startsWith("data:image/png;base64,") ? value : null;
            entry.expires = now() + (source ? 300000 : 15000);
            resolve(source);
          }).finally(() => { active--; pump(); });
      }
    }
    return function load(path) {
      if (!path || typeof path !== "string") return Promise.resolve(null);
      const previous = entries.get(path);
      if (previous && previous.expires > now()) return previous.promise;
      entries.delete(path);
      if (entries.size >= maxEntries) {
        // Never evict pending requests (Infinity): that would allow duplicates.
        for (const [key, entry] of entries) {
          if (entry.expires !== Infinity) { entries.delete(key); break; }
        }
        if (entries.size >= maxEntries) return Promise.resolve(null);
      }
      let resolve;
      const entry = { expires: Infinity, promise: new Promise(done => { resolve = done; }) };
      entries.set(path, entry); queue.push({ path, entry, resolve }); pump();
      return entry.promise;
    };
  }
  function hasVisiblePixels(pixels) {
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) return true;
    return false;
  }
  // Decode off-screen. A valid PNG URL can still be broken or fully transparent.
  function decodeLauncherImage(source, doc = document) {
    return new Promise(resolve => {
      const image = doc.createElement("img");
      const timer = setTimeout(() => finish(null), 4000);
      function finish(value) {
        clearTimeout(timer); image.onload = image.onerror = null; resolve(value);
      }
      image.onload = () => {
        try {
          if (!image.naturalWidth || !image.naturalHeight) return finish(null);
          const canvas = doc.createElement("canvas");
          canvas.width = canvas.height = 64;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(image, 0, 0, 64, 64);
          finish(hasVisiblePixels(context.getImageData(0, 0, 64, 64).data) ? image : null);
        } catch (_) { finish(null); }
      };
      image.onerror = () => finish(null);
      image.alt = ""; image.className = "launcher-image"; image.src = source;
    });
  }
  root.hasVisibleIconPixels = hasVisiblePixels;
  root.decodeLauncherImage = decodeLauncherImage;
  root.createIconLoader = createIconLoader;
})(typeof window === "undefined" ? globalThis : window);
