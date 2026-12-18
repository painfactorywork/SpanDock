"use strict";

const TAURI = window.__TAURI__ || {};
const invoke = TAURI.core ? TAURI.core.invoke : async () => ({});
let widgetLayout = window.__DD_SETTINGS_LAYOUT ?? null;
let widgetPicker = window.__DD_WIDGET_PICKER ?? null;
const nativeDockSetting = window.__DD_MACOS ? "hide_macos_dock" : "hide_taskbar";

function readWidgetLayout() {
  if (!widgetLayout) return null;
  try {
    const data = JSON.parse(localStorage.getItem(widgetLayout.key));
    const profile = data?.layouts?.find(entry => entry.id === widgetLayout.id);
    return profile ? {data, profile} : null;
  } catch (_) { return null; }
}

function editWidgetLayout(edit) {
  const record = readWidgetLayout();
  if (!record) {
    setNotice("ドックが見つかりません。ドックから設定を開き直してください。", true);
    return;
  }
  edit(record.profile);
  try {
    localStorage.setItem(widgetLayout.key, JSON.stringify(record.data));
  } catch (error) {
    setNotice(String(error), true);
  }
  renderWidgets();
}

const ACCENTS = {
  blue: "#78aaff",
  purple: "#b084ff",
  green: "#35c759",
  orange: "#ff9f0a",
  pink: "#ff6482",
  graphite: "#9aa0aa",
};

const DEFAULTS = {
  hidden_widgets: [],
  enabled_extras: [],
  hide_taskbar: true,
  video_gpu: "auto",
  hide_macos_dock: false,
  widget_order: [],
  height: 56,
  margin: 0,
  width_pct: 100,
  corner_radius: null,
  center_widget: null,
  center_control: null,
  center_pins: [],
  gap: 8,
  padding_top: 0,
  padding_bottom: 0,
  padding_left: 14,
  padding_right: 14,
  icon_size: 40,
  tray_icon_size: 18,
  secondary_tray_mode: "popup",
  tray_visible_icons: [],
  secondary_display_mode: "compact",
  hover_magnify: true,
  center_pin_magnify: true,
  center_pin_scale: 1.6,
  hover_scale: 1.6,
  hover_range: 100,
  running_indicator: true,
  show_running_apps: true,
  window_previews: true,
  preview_delay: 450,
  edge: "bottom",
  align: "center",
  accent: "blue",
  surface: "black",
  dock_opacity: 100,
  widget_surface: "match",
  widget_opacity: 25,
  reserve_dock_space: true,
  glass_tint: 14,
  glass_highlight: 45,
  icon_frame: "none",
  widget_frames: true,
  theme: "dark",
  clock: "digital",
  notify_sns: true,
  notify_ai: true,
  notify_ai_threshold: 20,
};

// Sliders: key -> [unit, changes window geometry?]
const SLIDERS = {
  height: ["px", true],
  width_pct: ["%", true],
  corner_radius: ["px", false],
  glass_tint: ["%", false],
  dock_opacity: ["%", false],
  widget_opacity: ["%", false],
  glass_highlight: ["%", false],
  margin: ["px", true],
  gap: ["px", false],
  padding_top: ["px", true],
  padding_bottom: ["px", true],
  padding_left: ["px", false],
  padding_right: ["px", false],
  icon_size: ["px", false],
  tray_icon_size: ["px", false],
  hover_scale: ["倍", false],
  center_pin_scale: ["倍", false],
  hover_range: ["px", false],
  preview_delay: ["ms", false],
  notify_ai_threshold: ["％", false],
};
const DIRECT_TOGGLES = {"notify-sns":"notify_sns","notify-ai":"notify_ai","widget-frames":"widget_frames","reserve-dock-space":"reserve_dock_space"};
// Segmented buttons that change window geometry
const GEOMETRY_SEGS = { edge: true, align: true, secondary_display_mode: true };

let cfg = Object.assign({}, DEFAULTS);
let pendingSave = Promise.resolve();
let previewFrame=0;
let queuedPreview;
let sendingPreview=false;
function flushPreview(){
  if(sendingPreview||!queuedPreview)return;
  sendingPreview=true;
  pendingSave=pendingSave.then(()=>{
    const settings=queuedPreview;
    queuedPreview=undefined;
    if(settings)return invoke("preview_dock_size",{settings});
  }).catch(error=>setNotice(String(error),true)).finally(()=>{
    sendingPreview=false;
    flushPreview();
  });
}
function previewSize(){
  if(previewFrame)return;
  previewFrame=requestAnimationFrame(()=>{
    previewFrame=0;
    queuedPreview=structuredClone(cfg);
    flushPreview();
  });
}

function send(respawn) {
  cancelAnimationFrame(previewFrame);
  previewFrame=0;
  queuedPreview=undefined;
  const settings = JSON.parse(JSON.stringify(cfg));
  pendingSave = pendingSave.then(() => invoke("apply_settings", { settings, respawn: !!respawn }))
    .then(() => setNotice("保存しました"), error => setNotice("保存できませんでした: " + error, true));
  return pendingSave;
}

function render() {
  for(const [id,key] of Object.entries(DIRECT_TOGGLES)){
    document.getElementById(id).setAttribute("aria-pressed",String(cfg[key]));
  }
  document.getElementById("show-running-apps").setAttribute("aria-pressed",String(cfg.show_running_apps));
  document.getElementById("running-indicator").setAttribute("aria-pressed",String(cfg.running_indicator));
  document.getElementById("window-previews").setAttribute("aria-pressed",String(cfg.window_previews));
  document.getElementById("hover-magnify").setAttribute("aria-pressed",String(cfg.hover_magnify));
  document.getElementById("hide-taskbar").setAttribute("aria-pressed", String(cfg[nativeDockSetting]));
  document.getElementById("center-pin-magnify").setAttribute("aria-pressed",String(cfg.center_pin_magnify));
  document.getElementById("center_pin_scale").disabled=!cfg.center_pin_magnify;
  document.body.dataset.surface = cfg.surface;
  document.getElementById("widget-surface").value = cfg.widget_surface;
  document.body.classList.toggle("light", cfg.theme === "light");
  document.documentElement.style.setProperty("--accent", ACCENTS[cfg.accent] || ACCENTS.blue);
  document.documentElement.style.setProperty("--glass-tint", cfg.glass_tint + "%");
  document.documentElement.style.setProperty("--glass-highlight", cfg.glass_highlight + "%");

  for (const key of Object.keys(SLIDERS)) {
    const el = document.getElementById(key);
    el.value = cfg[key] ?? -1;
    const label=cfg[key] == null ? "自動" : cfg[key] + SLIDERS[key][0];
    if(key==="icon_size")document.getElementById("icon_size_px").value=el.value;
    else document.getElementById(key + "-out").textContent = label;
    if(key==="corner_radius")el.setAttribute("aria-valuetext",label);
  }

  document.querySelectorAll(".seg").forEach((seg) => {
    const key = seg.getAttribute("data-key");
    seg.querySelectorAll("button").forEach((b) => {
      const selected = b.getAttribute("data-v") === String(cfg[key]);
      b.classList.toggle("on", selected);
      b.setAttribute("aria-pressed", String(selected));
    });
  });

  document.querySelectorAll(".swatch").forEach((s) => {
    s.classList.toggle("on", s.getAttribute("data-v") === cfg.accent);
  });

}

function bind() {
  const widgetSurface = document.getElementById("widget-surface");
  for (const button of document.querySelectorAll('.surface-picker button')) {
    widgetSurface.add(new Option(button.textContent, button.dataset.v));
  }
  widgetSurface.addEventListener("change", () => {
    cfg.widget_surface = widgetSurface.value;
    send(false);
  });
  for(const [id,key] of Object.entries(DIRECT_TOGGLES)){
    document.getElementById(id).addEventListener("click",()=>{cfg[key]=!cfg[key];render();send(false);});
  }
  document.getElementById("open-notification-history").addEventListener("click",event=>{
    const box=event.currentTarget.getBoundingClientRect();
    invoke("open_dock_notifications",{x:box.x+box.width/2,y:box.y+box.height/2})
      .catch(error=>setNotice("通知履歴を開けませんでした: "+error,true));
  });
  for(const [id,key] of [["running-indicator","running_indicator"],["window-previews","window_previews"],["show-running-apps","show_running_apps"]])document.getElementById(id).addEventListener("click",()=>{cfg[key]=!cfg[key];render();send(false);});
  document.getElementById("hover-magnify").addEventListener("click",()=>{cfg.hover_magnify=!cfg.hover_magnify;render();send(false);});
  document.getElementById("center-pin-magnify").addEventListener("click",()=>{cfg.center_pin_magnify=!cfg.center_pin_magnify;render();send(false);});
  document.getElementById("hide-taskbar").addEventListener("click", () => {
    cfg[nativeDockSetting] = !cfg[nativeDockSetting];render();send(false);
  });
  // sliders: live preview for look, apply geometry when released
  for (const key of Object.keys(SLIDERS)) {
    const el = document.getElementById(key);
    const readValue=()=>key==="corner_radius"&&Number(el.value)<0?null:Number(el.value);
    el.addEventListener("input", () => {
      cfg[key] = readValue();
      render();
      previewSize();
    });
    el.addEventListener("change", () => {
      cfg[key] = readValue();
      render();
      send(false);
    });
  }
  const iconSizeInput=document.getElementById("icon_size_px");
  iconSizeInput.addEventListener("change",()=>{
    const value=iconSizeInput.valueAsNumber;
    if(!Number.isFinite(value)){
      iconSizeInput.value=cfg.icon_size;
      return;
    }
    cfg.icon_size=Math.max(Number(iconSizeInput.min),Math.min(Number(iconSizeInput.max),Math.round(value)));
    render();
    send(false);
  });
  iconSizeInput.addEventListener("keydown",event=>{
    if(event.key==="Enter")iconSizeInput.blur();
  });

  document.getElementById("video-rendering").hidden=!!(window.__DD_MACOS||window.__DD_LINUX);
  // segmented buttons
  document.querySelectorAll(".seg").forEach((seg) => {
    const key = seg.getAttribute("data-key");
    seg.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        const value = b.getAttribute("data-v");
        cfg[key] = (key === "hover_range" || key === "tray_icon_size") ? Number(value) : value;
        if (key === "surface") cfg.theme = ["white","frost"].includes(cfg.surface) ? "light" : "dark";
        render();
        send(!!GEOMETRY_SEGS[key]);
      });
    });
  });

  // accent swatches
  const box = document.getElementById("accent");
  const accentLabels = { blue: "青", purple: "紫", green: "緑", orange: "オレンジ", pink: "ピンク", graphite: "グラファイト" };
  for (const name of Object.keys(ACCENTS)) {
    const s = document.createElement("button");
    s.className = "swatch";
    s.setAttribute("aria-label", accentLabels[name]);
    s.title = accentLabels[name];
    s.setAttribute("data-v", name);
    s.style.background = ACCENTS[name];
    s.addEventListener("click", () => {
      cfg.accent = name;
      render();
      send(false);
    });
    box.appendChild(s);
  }

  // autostart
  const auto = document.getElementById("autostart");
  invoke("plugin:autostart|is_enabled")
    .then((on) => auto.setAttribute("aria-pressed", on ? "true" : "false"))
    .catch(() => {});
  auto.addEventListener("click", async () => {
    const on = auto.getAttribute("aria-pressed") === "true";
    try {
      await invoke(on ? "plugin:autostart|disable" : "plugin:autostart|enable");
      auto.setAttribute("aria-pressed", on ? "false" : "true");
    } catch (error) { setNotice("自動起動を変更できませんでした: " + error, true); }
  });

  document.getElementById("reload").addEventListener("click", () => {
    invoke("reload_docks").catch(error => setNotice("再読み込みできませんでした: " + error, true));
  });
  bindSettingsTransfer();

  document.getElementById("reset").addEventListener("click", () => {
    cfg = Object.assign({}, DEFAULTS);
    render();
    renderWidgets();
    send(true);
  });
}

function bindSettingsTransfer(){
  const transfer=window.DDSettingsTransfer;
  const exportButton=document.getElementById("export-settings"),importButton=document.getElementById("import-settings");
  const fileInput=document.getElementById("settings-file"),confirm=document.getElementById("settings-import-confirm");
  let selection;
  const setBusy=busy=>{exportButton.disabled=importButton.disabled=busy;};
  const saveLocal=(key,value)=>value===null?localStorage.removeItem(key):localStorage.setItem(key,value);
  exportButton.onclick=async()=>{
    setBusy(true);
    try{
      const dock=await invoke("get_settings");
      const payload=transfer.make(dock,localStorage,window.DDUsage.read());
      const file=await invoke("save_settings_export",{payload});
      if(file)setNotice("設定を書き出しました。 "+file);
    }catch(error){setNotice("書き出しに失敗しました。 "+String(error),true);}
    finally{setBusy(false);}
  };
  importButton.onclick=()=>fileInput.click();
  fileInput.onchange=async()=>{
    const [file]=fileInput.files;
    fileInput.value="";
    if(!file)return;
    try{
      if(file.size>1024*1024)throw Error("設定ファイルは1 MB以内にしてください。");
      const [previous,raw]=await Promise.all([invoke("get_settings"),file.text()]);
      const incoming=transfer.parse(raw,previous);
      selection={previous,incoming};
      document.getElementById("settings-import-summary").textContent=
        `固定アプリ ${incoming.apps?.length??0}件、AI使用量項目 ${incoming.ai.length}件、SNSアカウント ${incoming.sns.length}件`;
      confirm.returnValue="";
      confirm.showModal();
    }catch(error){setNotice("設定ファイルを読み込めませんでした。 "+String(error),true);}
  };
  confirm.onclose=async()=>{
    const selected=selection;selection=null;
    if(!selected||confirm.returnValue!=="apply")return;
    setBusy(true);
    const {previous,incoming}=selected;
    const backup=new Map();
    let applying=false;
    try{
      for(const [key,value] of transfer.updates(incoming,localStorage)){
        backup.set(key,localStorage.getItem(key));
        saveLocal(key,value);
      }
      applying=true;
      await invoke("apply_settings",{settings:incoming.dock,respawn:true});
      setNotice("設定を取り込みました。追加したSNSアカウントは連携画面から認証してください。");
    }catch(error){
      try{
        for(const [key,value] of backup)saveLocal(key,value);
        if(applying&&JSON.stringify(await invoke("get_settings"))!==JSON.stringify(previous)){
          await invoke("apply_settings",{settings:previous,respawn:true});
        }
        setNotice("取り込みに失敗しました。 "+String(error),true);
      }catch(rollbackError){
        setNotice("取り込みに失敗し、以前の設定を復元できませんでした。 "+String(rollbackError),true);
      }
    }finally{setBusy(false);}
  };
}

function hidePopover() {
  try {
    const w = TAURI.window && TAURI.window.getCurrentWindow
      ? TAURI.window.getCurrentWindow()
      : null;
    if (w) w.close();
  } catch (_) {}
}

async function init() {
  if(window.__DD_MACOS){
    const hideDock = document.getElementById("hide-taskbar");
    const hideLabel = "起動中はMac標準のDockを自動的に隠す";
    hideDock.closest(".row").querySelector(".name").textContent = hideLabel;
    hideDock.setAttribute("aria-label", hideLabel);
    const autostart = document.getElementById("autostart");
    autostart.closest(".row").querySelector(".name").textContent = "Macへのログイン時に自動起動";
    autostart.setAttribute("aria-label", "Macへのログイン時に自動起動");
    for(const id of ["reserve-dock-space"]){
      const control=document.getElementById(id);
      if(control)control.disabled=true;
    }
  }
  bind();
  bindMenu();
  bindSettingsSearch();
  if (TAURI.event?.listen) TAURI.event.listen("settings", event => {
    cfg = Object.assign({}, DEFAULTS, event.payload);render();renderWidgets();
  });
  const requestedPage = window.__DD_SETTINGS_PAGE || new URLSearchParams(location.search).get("page");
  if (["home", "widgets", "appearance", "layout", "general", "search"].includes(requestedPage)) navigate(requestedPage, widgetLayout, widgetPicker);
  const closeBtn = document.getElementById("close");
  if (closeBtn) closeBtn.addEventListener("click", hidePopover);
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.ctrlKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      if (document.body.classList.contains("widgets-page") && TAURI.core) {
        invoke("open_settings", { page: "search" }).catch(error => setNotice(String(error), true));
      } else navigate("search");
    } else if (e.key === "Escape") {
      if (document.querySelector("dialog[open]")) return;
      hidePopover();
    }
  });
  try {
    const s = await invoke("get_settings");
    if (s && typeof s === "object") cfg = Object.assign({}, DEFAULTS, s);
  } catch (_) {}
  render();
  renderWidgets();
}

const WIDGETS = [
  ["w-tray", "タスクトレイ", "システム", "⋮", "常駐アプリのアイコンを表示・操作"],
  ["w-clock", "時計", "時計", "◷", "日付と時刻。3種類の表示に対応"],
  ["w-weather", "天気", "情報", "☀", "現在の天気と気温"],
  ["w-sys", "システム", "システム", "▥", "CPU・メモリー・通信速度"],
  ["w-sns", "SNS", "情報", "＠", "SNSのフォロワー数"],
  ["w-sns-youtube", "YouTube", "SNS", "▶", "YouTubeチャンネルの登録者数"],
  ["w-sns-instagram", "Instagram", "SNS", "◎", "Instagramのフォロワー数"],
  ["w-ai", "AI使用量・残り枠", "情報", "✦", "ChatGPT・Codex・Claude・Geminiの使用量と残り枠"],
  ["w-time-tools", "タイマー", "仕事", "⏱", "タイマーとストップウォッチ"],
  ["w-todo", "ToDo", "仕事", "✓", "今日のタスクと完了数"],
  ["w-memo", "メモ", "仕事", "▤", "すぐ書けるデスクトップメモ"],
  ["w-disk", "ディスク", "システム", "▣", "ドライブの空き容量"],
  ["w-crypto", "暗号資産", "情報", "₿", "BTC・ETHなどの価格"],
  ["w-fx", "為替", "情報", "⇄", "通貨ペアのレート"],
  ["w-world", "世界時計", "時計", "◎", "複数都市の現在時刻"],
  ["w-pomo", "ポモドーロ", "仕事", "◴", "集中と休憩のサイクル"],
  ["w-github", "GitHub", "情報", "⌘", "フォロワーと公開リポジトリ"],
  ["w-cal", "カレンダー", "仕事", "▦", "ICSカレンダーの次の予定"],
  ["w-quick", "クイック設定", "システム", "☷", "Wi-Fi・Bluetooth・画面・音声"],
  ["w-settings", "設定", "システム", "⚙", "いつでもメニューを開けます"],
  ["w-apps", "アプリ", "システム", "▧", "よく使うアプリのランチャー"],
];
const baseCategories = {"w-weather":"天気","w-sns":"SNS","w-sns-youtube":"SNS","w-sns-instagram":"SNS","w-ai":"AI","w-disk":"アプリ・ファイル","w-crypto":"株価","w-fx":"仕事","w-github":"メール・Web","w-apps":"アプリ・ファイル"};
WIDGETS.forEach(item => {if(baseCategories[item[0]])item[2]=baseCategories[item[0]];});
const existingWidgetIds = new Set(WIDGETS.map(w => w[0]));
for (const record of window.DD_CATALOG || []) {
  if (existingWidgetIds.has(record.id)) continue;
  existingWidgetIds.add(record.id);
  WIDGETS.push([record.id, record.title, record.category, record.status === "planned" ? "◌" : "◇", record.description || (record.status === "planned" ? "順次追加予定" : "追加ウィジェット"), record.status]);
}
let category = "すべて";
const widgetSearchAliases = {
  "w-weather": "てんき よほう weather",
  "w-clock": "とけい じかん clock",
  "w-cal": "よてい かれんだー calendar",
  "w-sys": "しすてむ しようりょう system",
  "w-tray": "つうちりょういき system tray",
  "w-quick": "おんりょう Wi-Fi Bluetooth quick settings",
  "w-memo": "めも ノート notes",
};
function setNotice(message, error = false) {
  const notice = document.getElementById("notice");
  notice.textContent = message;
  notice.classList.toggle("error", error);
}
function navigate(page, layout = widgetLayout, picker = null) {
  widgetLayout = layout;
  if (widgetPicker !== picker) {
    document.getElementById("widget-search").value = "";
    setWidgetCategory("すべて");
  }
  widgetPicker = page === "widgets" ? picker : null;
  const focusSearch = page === "search";
  if (focusSearch) page = "home";
  document.querySelector(".setting-match")?.classList.remove("setting-match");
  document.body.classList.toggle("widgets-page", page === "widgets");
  document.querySelectorAll("[data-panel]").forEach(el => el.hidden = el.dataset.panel !== page);
  document.querySelectorAll("nav [data-page]").forEach(el => {
    el.classList.toggle("active", el.dataset.page === page);
    el.setAttribute("aria-current", el.dataset.page === page ? "page" : "false");
  });
  document.getElementById("settings-content").scrollTop = 0;
  document.getElementById("widget-list").scrollTop = 0;
  if (page === "widgets") renderWidgets();
  if (focusSearch) document.getElementById("settings-search").focus();
}

function normalizeSearch(text) {
  return text.normalize("NFKC").toLocaleLowerCase().replace(/[ァ-ヶ]/g, char =>
    String.fromCharCode(char.charCodeAt(0) - 0x60));
}

function bindSettingsSearch() {
  const input = document.getElementById("settings-search");
  const results = document.getElementById("settings-search-results");
  const status = document.getElementById("settings-search-status");
  const categories = document.getElementById("settings-categories");
  const aliases = {
    "hide-taskbar": "taskbar タスクバー 復旧 戻す 表示 非表示",
    autostart: "startup ログイン スタートアップ",
    "export-settings": "バックアップ 移行 引き継ぎ JSON",
    "import-settings": "バックアップ 復元 移行 引き継ぎ JSON",
    "hover-magnify": "magnification ホバー マウスオーバー",
    hover_scale: "magnification ホバー マウスオーバー",
    gap: "spacing アイコン 隙間",
    accent: "accent color アクセントカラー 色",
    icon_frame: "icon frame outline アイコン 枠 枠線",
    "widget-frames": "widget frame outline ウィジェット 枠 枠線",
    glass_highlight: "glass highlight ガラス 光沢 反射",
    glass_tint: "glass tint ガラス 透明度 透け具合",
    surface: "theme テーマ スキン",
    secondary_display_mode: "monitor モニター マルチディスプレイ サブ画面",
    secondary_tray_mode: "tray タスクトレイ サブ画面",
  };
  const index = [];
  for (const page of ["appearance", "layout", "general"]) {
    const panel = document.querySelector(`[data-panel="${page}"]`);
    const section = panel.querySelector("h2").textContent;
    let group = section;
    for (const element of panel.children) {
      if (element.matches("h2")) group = element.textContent;
      for (const row of element.querySelectorAll(".row")) {
        const title = row.querySelector(".name")?.textContent.trim();
        const control = row.querySelector("input, button, [data-key], #accent");
        if (!title || !control) continue;
        const key = control.id || control.dataset.key || "";
        const path = group === section ? section : `${section} › ${group}`;
        index.push({ page, row, title, path, search: normalizeSearch(
          [title, path, key.replace(/[-_]/g, " "), aliases[key] || ""].join(" ")
        ) });
      }
    }
  }

  function update() {
    const words = normalizeSearch(input.value).trim().split(/\s+/).filter(Boolean);
    const matches = words.length ? index.filter(item => words.every(word => item.search.includes(word))) : [];
    categories.hidden = words.length > 0;
    results.hidden = matches.length === 0;
    status.textContent = words.length ? (matches.length ? `${matches.length}件` : "一致する設定がありません。") : "";
    results.replaceChildren(...matches.map(({ page, row, title, path }) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const context = document.createElement("small");
      button.type = "button";
      button.textContent = title;
      context.textContent = path;
      button.append(context);
      item.append(button);
      button.addEventListener("click", () => {
        input.value = "";
        update();
        navigate(page);
        row.classList.add("setting-match");
        row.scrollIntoView({ block: "nearest" });
        row.querySelector("input:not(:disabled), button:not(:disabled)")?.focus({ preventScroll: true });
      });
      return item;
    }));
  }
  input.addEventListener("input", update);
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    const first = results.querySelector("button");
    if (event.key === "Escape" && input.value) {
      event.preventDefault();
      input.value = "";
      update();
    } else if (first && ["Enter", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Enter") first.click();
      else first.focus();
    }
  });
}
function widgetOrder(profile = null) {
  const ids = WIDGETS.map(item => item[0]);
  const saved = profile?.settings?.widget_order ?? cfg.widget_order ?? [];
  return [...new Set([...saved.filter(id => ids.includes(id)), ...ids])];
}
function widgetPickerCard(item, picker, selected) {
  const [id, title, , , description] = item;
  const card = document.createElement("button");
  card.type = "button";
  card.className = "widget-card widget-picker-card";
  card.setAttribute("aria-label", title + (selected ? "をスタックから外す" : "を追加"));
  const label = document.createElement("span");
  label.className = "tile-label";
  const name = document.createElement("strong");
  name.textContent = title;
  const note = document.createElement("small");
  note.textContent = description;
  label.append(name, note);
  const state = document.createElement("span");
  state.className = "preview-status";

  state.textContent = selected ? "追加済み · 外す" : "追加";
  state.classList.toggle("enabled", selected);
  card.append(window.makeWidgetPreview(item), label, state);
  card.addEventListener("click", () => {
    try {
      if(picker.stackKey){
        const member={kind:"widget",id,name:title};
        if(selected)window.DDStackStore.remove(localStorage,picker.stackKey,member);
        else window.DDStackStore.append(localStorage,picker.stackKey,member);
      }
      else localStorage.setItem("dd.widget-catalog-selection.v1", JSON.stringify({token:picker.token, id}));
    } catch (error) {
      setNotice(String(error), true);
      return;
    }
    if (picker.stackKey) renderWidgets();
    else hidePopover();
  });
  return card;
}

function renderWidgets() {
  const list = document.getElementById("widget-list");
  if (!list) return;
  list.replaceChildren();
  const search = normalizeSearch(document.getElementById("widget-search").value).trim().split(/\s+/).filter(Boolean);
  const profile = readWidgetLayout()?.profile;
  const heading = document.getElementById("widget-heading");
  heading.textContent = widgetLayout ? (profile ? profile.name + " のウィジェット" : "ドックが見つかりません") : "ウィジェットを選ぶ";
  if (widgetPicker) heading.textContent = widgetPicker.title;
  document.getElementById("widget-list-hint").textContent = widgetPicker
    ? widgetPicker.stackKey
      ? "見本を押して追加できます。追加済みの項目を押すとスタックから外れます。"
      : "見本からウィジェットを追加できます。"
    : "見本を押すと拡大できます。スイッチをオンにするとドックに表示します。";
  if (!widgetPicker && widgetLayout && !profile) return;
  const visible = new Set(profile?.visible);
  const order = widgetOrder(profile);
  const stackSelected = new Set(widgetPicker?.stackKey
    ? window.DDStackStore.read(localStorage,widgetPicker.stackKey).filter(item=>item?.kind==="widget").map(item=>item.id)
    : []);
  const saveOrder = reordered => {
    if (profile) editWidgetLayout(layout => { layout.settings.widget_order = reordered; });
    else { cfg.widget_order = reordered; renderWidgets(); send(false); }
  };
  const hidden = new Set(cfg.hidden_widgets || []);
  order.forEach((id, index) => {
    const item = WIDGETS.find(w => w[0] === id);
    if (category !== "すべて" && item[2] !== category) return;
    const searchable = normalizeSearch(`${item.join(" ")} ${widgetSearchAliases[id] || ""}`);
    if (search.length && !search.every(word => searchable.includes(word))) return;
    if (widgetPicker) {
      if (widgetPicker.ids.includes(id) && item[5] !== "planned") list.append(widgetPickerCard(item, widgetPicker, stackSelected.has(id)));
      return;
    }
    const card = document.createElement("div");
    card.className = "widget-card";
    card.classList.toggle("planned", item[5] === "planned");
    card.draggable = item[5] !== "planned";
    card.addEventListener("dragstart", event => {
      window.draggingWidget = true;
      event.dataTransfer.setData("application/x-dualdock-widget", id);
      event.dataTransfer.effectAllowed = "copyMove";
    });
    card.addEventListener("dragend", () => {
      window.draggingWidget = false;
    });
    card.addEventListener("dragover", event => { if(item[5] !== "planned") event.preventDefault(); });
    card.addEventListener("drop", event => {
      event.preventDefault();
      const dragged = event.dataTransfer.getData("application/x-dualdock-widget");
      if(!order.includes(dragged) || item[5] === "planned") return;
      const reordered = order.filter(key => key !== dragged);
      reordered.splice(reordered.indexOf(id), 0, dragged);
      saveOrder(reordered);
    });
    const icon = window.makeWidgetPreview(item);
    const label = document.createElement("div");
    label.className = "tile-label";
    const title = document.createElement("strong");
    title.textContent = item[1];
    const description = document.createElement("small");
    description.textContent = item[4];
    label.append(title, description);
    card.append(label);
    for (const [delta, symbol, direction] of [[-1, "↑", "前"], [1, "↓", "後ろ"]]) {
      const move = document.createElement("button");
      move.className = "move";
      move.textContent = symbol;
      move.disabled = item[5] === "planned" || index + delta < 0 || index + delta >= order.length;
      move.setAttribute("aria-label", item[1] + "を" + direction + "へ移動");
      move.addEventListener("click", () => {
        [order[index], order[index + delta]] = [order[index + delta], order[index]];
        saveOrder(order);
      });
      card.append(move);
    }
    const toggle = document.createElement("button");
    toggle.className = "toggle";
    toggle.setAttribute("aria-label", item[1] + "を表示");
    const displayed = profile ? visible.has(id) :
      id === "w-settings" || (item[5] === "extra" ? (cfg.enabled_extras || []).includes(id) : item[5] !== "planned" && !hidden.has(id));
    toggle.setAttribute("aria-pressed", String(displayed));
    toggle.disabled = (!profile && id === "w-settings") || item[5] === "planned";
    if (toggle.disabled) toggle.title = item[5] === "planned" ? "順次追加予定です" : "設定ボタンは常に表示されます";
    toggle.append(document.createElement("i"));
    const state=document.createElement("span");state.className="preview-status";
    const enabled=toggle.getAttribute("aria-pressed")==="true";
    state.textContent=item[5]==="planned"?"追加予定":enabled?"表示中":"非表示";
    state.classList.toggle("enabled",enabled);card.append(state);
    toggle.addEventListener("click", () => {
      if (profile) {
        editWidgetLayout(layout => {
          const selected = new Set(layout.visible);
          if (selected.has(id)) selected.delete(id); else selected.add(id);
          layout.visible = [...selected];
        });
        return;
      }
      if (item[5] === "extra") {
        const enabled = new Set(cfg.enabled_extras || []);
        if (enabled.has(id)) enabled.delete(id); else enabled.add(id);
        cfg.enabled_extras = [...enabled];
      } else if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
      cfg.hidden_widgets = [...hidden];
      renderWidgets();
      send(false);
    });
    card.append(toggle);
    if(!profile && item[5]!=="planned"){
      const placement=document.createElement("select");
      placement.className="widget-placement";
      placement.setAttribute("aria-label",item[1]+"の表示先");
      const current=cfg.widget_display?.[id]||"auto";
      const options=[["auto","自動配置"],["primary","メイン"],["secondary","サブ"],["both","メインとサブ"]];
      if(!options.some(([key])=>key===current)){
        options.push([current,current==="secondary-left"?"サブ（左）":"指定した画面"]);
      }
      for(const [key,text] of options)placement.add(new Option(text,key));
      placement.value=current;
      placement.addEventListener("change",()=>{
        cfg.widget_display={...cfg.widget_display};
        if(placement.value==="auto")delete cfg.widget_display[id];
        else cfg.widget_display[id]=placement.value;
        cfg.hidden_widgets=(cfg.hidden_widgets||[]).filter(key=>key!==id);
        if(item[5]==="extra")cfg.enabled_extras=[...new Set([...(cfg.enabled_extras||[]),id])];
        renderWidgets();
        send(false);
      });
      card.append(placement);
    }
    if (item[5] === "planned") {
      card.append(icon);
    } else {
      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "widget-preview-button";
      preview.title = "見本を拡大";
      preview.setAttribute("aria-label", item[1] + "の見本を拡大");
      preview.setAttribute("aria-haspopup", "dialog");
      preview.append(icon);
      preview.addEventListener("click", () => {
        document.getElementById("widget-preview-title").textContent = item[1];
        document.getElementById("widget-preview-image").replaceChildren(window.makeWidgetPreview(item));
        document.getElementById("widget-preview-description").textContent = item[4];
        document.getElementById("widget-preview-dialog").showModal();
      });
      card.append(preview);
    }
    list.append(card);
  });
  if (!list.children.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "一致するウィジェットがありません。";
    list.append(empty);
  }
}
function setWidgetCategory(name) {
  category = name;
  for (const button of document.getElementById("widget-filters").children) {
    const active = button.textContent === name;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}
function bindMenu() {
  document.querySelectorAll("[data-page]").forEach(button => {
    button.addEventListener("click", () => {
      const page=button.dataset.page;
      if((page==="widgets")!==document.body.classList.contains("widgets-page")){
        invoke("open_settings", {page}).catch(error=>setNotice(String(error),true));
      }else navigate(page);
    });
  });
  document.getElementById("widget-search").addEventListener("input", renderWidgets);
  const filters = document.getElementById("widget-filters");
  for (const name of ["すべて", ...new Set(WIDGETS.map(w => w[2]))]) {
    const button = document.createElement("button");
    button.textContent = name;
    button.classList.toggle("active", name === category);
    button.setAttribute("aria-pressed", String(name === category));
    button.addEventListener("click", () => {
      setWidgetCategory(name);
      renderWidgets();
    });
    filters.append(button);
  }
}

init();
window.addEventListener("storage", event => {
  if ((widgetLayout && event.key === widgetLayout.key) || (widgetPicker?.stackKey && event.key === widgetPicker.stackKey)) renderWidgets();
});

