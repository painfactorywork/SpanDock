'use strict';

const { app, BrowserWindow, components, screen } = require('electron');
const { spawn } = require('node:child_process');
const { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { fitWindow, savedSize } = require('./window-bounds.cjs');
const { services, allowedAddress, isHome, playerAddress } = require('./services.cjs');
const [service, profilePath, legacyBoundsPath, address] = process.argv.slice(2);
const gpuProfile = process.platform === 'win32' && { netflix: 'NetflixChromium', hulu: 'HuluChromium', 'u-next': 'UNextChromium' }[service];
const gpuMode = process.env.SPANDOCK_VIDEO_GPU;
const software = gpuMode === 'software' || (gpuMode !== 'hardware' && !gpuProfile);
if (process.platform === 'win32' && software) {
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-accelerated-video-decode');
  app.disableHardwareAcceleration();
}
const profile = profilePath || path.join(path.dirname(app.getPath('exe')), '../../../spandock-profile');
const savedPath = path.join(profile, 'mini-browser-windows.json');
const windows = new Map();
const music = process.platform==='darwin'?require("./music.cjs")(openService, report):{has:name=>name==='spotify',attach(){}};
const failedNavigation = new WeakSet();
const videoReader = readFileSync(path.join(__dirname, 'video-web-reader.js'), 'utf8');

function report(message) {
  appendFileSync(path.join(profile, 'diagnostics.log'), `${new Date().toISOString()} ${message}\n`);
}

function readBounds(file) {
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  } catch {
    return {};
  }
}

function placement(name, mode) {
  const saved = readBounds(savedPath)[name];
  const existingDisplay = screen.getAllDisplays().find(display => display.id === saved?.displayId);
  const display = existingDisplay || screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const previous = savedSize(saved) ? saved : readBounds(legacyBoundsPath)[name];
  return fitWindow(display.workArea, previous, mode, Boolean(existingDisplay));
}

function rememberWindow(name, win) {
  let timer;
  const save = () => {
    clearTimeout(timer);
    if (win.isDestroyed()) return;
    const bounds = win.getNormalBounds();
    if (!savedSize(bounds)) return;
    const state = readBounds(savedPath);
    state[name] = { ...bounds, displayId: screen.getDisplayMatching(bounds).id };
    try {
      const staging = savedPath + '.tmp';
      writeFileSync(staging, JSON.stringify(state), { mode: 0o600 });
      renameSync(staging, savedPath);
    } catch {
      report('window bounds save failed');
    }
  };
  const schedule = () => {
    if (win.isFullScreen() || win.isMaximized() || win.isMinimized()) return;
    clearTimeout(timer);
    timer = setTimeout(save, 250);
  };
  win.on('resize', schedule);
  win.on('move', schedule);
  win.on('close', save);
  win.on('closed', () => clearTimeout(timer));
}

async function navigate(win, target, name) {
  const retryHome = name === 'hulu' && process.platform === 'win32' &&
    isHome(target, services.get(name));
  for (let attempt = 0; !win.isDestroyed(); attempt++) {
    let frameError;
    const capture = (_event, code, _description, url, main) => {
      if (main && url === target) frameError = code;
    };
    win.webContents.on('did-fail-load', capture);
    try {
      await win.loadURL(target);
      return;
    } catch (error) {
      if (win.isDestroyed()) return;
      const code = frameError ?? error.code ?? error.errno ?? 'unknown';
      report(`${name} navigation failed: ${code}`);
      const current = win.webContents.getURL();
      const failedPage = url => !url || url === target || url === 'chrome-error://chromewebdata/';
      if (!retryHome || attempt >= 2 || !failedPage(current) ||
          !['ERR_CONNECTION_RESET', 'ERR_CONNECTION_CLOSED', 'ERR_TIMED_OUT',
            'ERR_FAILED', -101, -100, -118, -2].includes(code)) {
        failedNavigation.add(win);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
      if (win.isDestroyed() || !failedPage(win.webContents.getURL())) return;
    } finally {
      if (!win.isDestroyed()) win.webContents.removeListener('did-fail-load', capture);
    }
  }
}

function openService(name, address) {
 if(process.platform==='darwin'&&name==='spotify'&&address==='https://open.spotify.com/#sd-preview')return require('./art.cjs').start(report)
  if (process.platform==='darwin'&&name === 'spotify') {
    const mini=/^https:\/\/open\.spotify\.com\/#sd-player-(all|youtube-music|apple-music|amazon-music|spotify)$/.exec(address)
    if(mini)return require('./art.cjs').show(mini[1],openService,report)

  }
  const mode = services.get(name);
  if (!mode || !allowedAddress(address, mode)) return;
  const target = playerAddress(name, address);
  const current = windows.get(name);
  if (current) {
    if (current.isMinimized()) current.restore();
    if (current.isVisible()) current.focus();
    else current.show();
    if (!isHome(target, mode) || failedNavigation.has(current)) {
      navigate(current, target, name);
    }
    return;
  }
  const win = new BrowserWindow({
    title: `SpanDock · ${mode.title}`,
    ...placement(name, mode),
    autoHideMenuBar: name === 'netflix',
    backgroundColor: '#121212',
    show: name === 'hulu',
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      partition: `persist:spandock-${name}`,
    },
  });
  windows.set(name, win);
  if (music.has(name)) music.attach(name, win);
  if (name === 'netflix') {
    const fitNetflix = () => {
      const currentUrl = win.webContents.getURL();
      if (!allowedAddress(currentUrl, mode)) return;
      const watching = new URL(currentUrl).pathname.startsWith('/watch/');
      const [width] = win.getContentSize();
      const zoom = watching ? 1 : Math.min(1.25, Math.max(1, 1000 / Math.max(width, 1)));
      if (Math.abs(win.webContents.getZoomFactor() - zoom) > 0.01) {
        win.webContents.setZoomFactor(zoom);
      }
    };
    win.on('resize', fitNetflix);
    win.webContents.on('did-finish-load', fitNetflix);
    win.webContents.on('did-navigate-in-page', fitNetflix);
  }
  rememberWindow(name, win);
  if (name === 'apple-tv') {
    let closing = false;
    win.on('close', () => { closing = true; });
    win.webContents.on('will-prevent-unload', event => {
      if (closing) event.preventDefault();
    });
  }
  const titlePath = path.join(profile, `video-title-${name}.json`);
  const saveTitle = title => {
    try {
      writeFileSync(titlePath + '.tmp', JSON.stringify({ title }), { mode: 0o600 });
      renameSync(titlePath + '.tmp', titlePath);
    } catch {
      report(`${name} title save failed`);
    }
  };
  win.on('closed', () => {
    windows.delete(name);
    if (!music.has(name)) saveTitle(null);
  });
  win.on('page-title-updated', (event, title) => {
    event.preventDefault();
    if (music.has(name) || !title.startsWith('SpanDockVideo:') || title.length > 2048) return;
    try {
      const value = JSON.parse(title.slice('SpanDockVideo:'.length)).title;
      saveTitle(typeof value === 'string' ? value.slice(0, 180) : null);
    } catch {}
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const enforceService = (event, target) => {
    if (!allowedAddress(target, mode)) {
      event.preventDefault();
      let host;
      try { host = new URL(target).hostname; } catch { return; }
      report(`${name} blocked navigation host: ${host}`);
    }
  };
  win.webContents.on('will-navigate', (event, target) => enforceService(event, event.url ?? target));
  win.webContents.on('will-redirect', (event, target, _isInPlace, isMainFrame) => {
    if (event.isMainFrame ?? isMainFrame) enforceService(event, event.url ?? target);
  });
  const partition = win.webContents.session;
  const isMac = process.platform === 'darwin';
  if (name === 'youtube-music') {
    const web = win.webContents;
    const original = web.getUserAgent();
    const mediaUA = original.replace(/ (?:Electron|spandock-widevine-player)\/[^ ]+/gi, '');
    const choose = url => web.setUserAgent(String(url).startsWith('https://music.youtube.com/') ? mediaUA : original);
    choose(target);
    for (const event of ['will-navigate', 'will-redirect']) {
      web.on(event, (e, url, inPlace, main) => {
        if ((e.isMainFrame ?? main) !== false) choose(e.url ?? url);
      });
    }
  }
  const allowsFullscreen = (contents, permission, origin, details) =>
    isMac && contents === win.webContents && permission === 'fullscreen' &&
    details.isMainFrame !== false && allowedAddress(origin, mode);
  partition.setPermissionRequestHandler((contents, permission, reply, details) => {
    reply(allowsFullscreen(contents, permission, details.requestingUrl, details));
  });
  partition.setPermissionCheckHandler(allowsFullscreen);
  if (name === 'spotify' || (name === 'hulu' && process.platform === 'win32') || (name === 'u-next' && (isMac || process.platform === 'win32'))) {
    let browserUserAgent = win.webContents.getUserAgent().replace(/ Electron\/[^ ]+/g, '');
    if (name === 'hulu' && process.platform === 'win32') {
      const major = process.versions.chrome.split('.')[0];
      browserUserAgent = browserUserAgent.replace(/ spandock-widevine-player\/[^ ]+/g, '')
        .replace(/ Chrome\/[\d.]+/, ` Chrome/${major}.0.0.0`);
    }
    if (name === 'u-next' || name === 'hulu') partition.setUserAgent(browserUserAgent, 'ja-JP,ja,en-US,en');
    win.webContents.setUserAgent(browserUserAgent);
  }
  win.once('ready-to-show', () => {
    if (!win.isVisible() && !win.isMinimized()) win.show();
  });
  win.webContents.on('did-finish-load', () => {
    failedNavigation.delete(win);
    report(`${name} page loaded`);
    if (!music.has(name)) {
      win.webContents.executeJavaScript(videoReader).catch(() => report(`${name} title reader failed`));
    }
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    report(`${name} renderer ended: ${details.reason}`);
  });
  win.webContents.on('media-started-playing', () => report(`${name} media started`));
  navigate(win, target, name);
}

function startPlayer() {
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  const userData = gpuProfile ? path.join(profile, gpuProfile) : profile;
  mkdirSync(userData, { recursive: true });
  app.setPath('userData', userData);
  if (!app.requestSingleInstanceLock({ service, address })) {
    app.exit(0);
  } else {
    process.once('SIGTERM', () => app.quit());
    app.on('child-process-gone', (_event, details) => {
      if (details.type === 'GPU' && details.reason !== 'clean-exit') {
        report(`GPU process ended: ${details.reason}`);
      }
    });
    if (process.platform === 'win32') {
      app.once('gpu-info-update', () => {
        const status = app.getGPUFeatureStatus();
        report(`Chromium rendering: ${status.gpu_compositing}; video decode: ${status.video_decode}`);
      });
    }
    const ready = app.whenReady().then(() => components.whenReady());
    app.on('second-instance', (_event, _args, _cwd, requested) => {
      ready.then(() => openService(requested.service, requested.address)).catch(() => {});
    });
    app.on('window-all-closed', () => app.quit());
    ready.then(() => {
      if (process.platform === 'darwin') app.dock.hide();
      report(`Chromium ${process.versions.chrome}; Widevine component ready`);
      openService(service, address);
    }).catch(() => {
      report('Widevine component failed to initialize');
      app.exit(1);
    });
  }
}

function openVideoInEdge() {
  if (process.platform !== 'win32' || service !== 'apple-tv') return false;
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(root => path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find(existsSync);
  if (!edge) return false;

  const edgeProfile = path.join(profile, 'EdgeMiniBrowser');
  const target = playerAddress(service, address);
  const child = spawn(edge, [
    `--user-data-dir=${edgeProfile}`,
    '--no-first-run',
    ...(software ? ['--disable-gpu','--disable-accelerated-video-decode'] : []),
    `--app=${target}`,
    '--window-size=920,720',
  ], { stdio: 'ignore' });
  child.once('error', startPlayer);
  child.once('exit', code => app.exit(code ?? 1));
  return true;
}

if (!services.has(service) || !allowedAddress(address, services.get(service))) {
  app.exit(2);
} else if (!openVideoInEdge()) {
  startPlayer();
}
