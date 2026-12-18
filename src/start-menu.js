"use strict";

const {core: {invoke}, event: {listen}, window: {getCurrentWindow}} = window.__TAURI__;
const panel = getCurrentWindow();
const apps = document.getElementById("apps");
const heading = document.getElementById("heading");
const switchView = document.getElementById("switch-view");
const close = document.getElementById("close");
const status = document.getElementById("status");
const error = document.getElementById("error");
const loadIcon = window.createIconLoader(invoke);
let pinned = [];
let all = false;
let view = 0;

const icons = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    icons.unobserve(target);
    loadIcon(target.dataset.path).then(async source => {
      if (!source || !target.isConnected) return;
      const image = await window.decodeLauncherImage(source);
      if (image && target.isConnected) target.replaceChildren(image);
    });
  }
}, {root: apps});

function draw(items) {
  icons.disconnect();
  const seen = new Set();
  apps.replaceChildren(...items.filter(({path}) => {
    if (seen.has(path)) return false;
    seen.add(path);
    return true;
  }).map(({name, path}) => {
    const button = document.createElement("button");
    const icon = document.createElement("span");
    const label = document.createElement("span");
    button.type = "button";
    button.title = name;
    icon.className = "app-icon";
    icon.dataset.path = path;
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "▪";
    label.className = "app-name";
    label.textContent = name;
    button.append(icon, label);
    button.addEventListener("click", async () => {
      error.textContent = "";
      try {
        await invoke("launch_app", {path});
        await panel.hide();
      } catch (reason) {
        error.textContent = String(reason);
      }
    });
    return button;
  }));
  apps.scrollTop = 0;
  for (const icon of apps.querySelectorAll(".app-icon")) icons.observe(icon);
  status.textContent = items.length ? "" : "表示できるアプリがありません";
}

async function show(allApps) {
  const request = ++view;
  all = allApps;
  heading.textContent = all ? "すべてのアプリ" : "スタート";
  switchView.textContent = all ? "固定済み" : "すべてのアプリ";
  apps.classList.toggle("grid", !all);
  error.textContent = "";
  if (!all) {
    draw(pinned);
    return;
  }
  draw([]);
  status.textContent = "読み込み中…";
  try {
    const installed = await invoke("list_start_menu_apps");
    if (request === view) draw(installed);
  } catch (reason) {
    if (request === view) {
      status.textContent = "";
      error.textContent = String(reason);
    }
  }
}

switchView.addEventListener("click", () => void show(!all));
close.addEventListener("click", () => panel.hide());
document.addEventListener("keydown", event => {
  if (event.key === "Escape") panel.hide();
});
const ready = listen("start-menu-opened", ({payload}) => {
  pinned = payload;
  void show(pinned.length === 0);
  switchView.focus();
});
const theme = invoke("get_settings").then(settings => window.DDWidgetTheme.popup(settings));
const themeUpdates = listen("settings", ({payload}) => window.DDWidgetTheme.popup(payload));
window.dualdockContentReady?.(ready, theme, themeUpdates);
