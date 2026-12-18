"use strict";
const api = window.__TAURI__;
const invoke = api.core.invoke;
const popup = api.window.getCurrentWindow();
const template = document.getElementById("volume-row");
const streams = document.getElementById("streams");
const noStreams = document.getElementById("no-streams");
const status = document.getElementById("status");
const controls = new Map();
let actions = Promise.resolve();
let timer;
let refreshing = false;
let generation = 0;

function makeRow(container,setLevel,setMute) {
  const row = template.content.firstElementChild.cloneNode(true);
  const label = row.querySelector(".volume-label");
  const slider = row.querySelector("input");
  const level = row.querySelector("output");
  const mute = row.querySelector(".mute");
  container.append(row);

  let dragging = false;
  let pending = 0;
  let muted = false;
  function change(action) {
    pending++;
    actions = actions.then(async ()=>{
      try {
        await action();
        status.textContent = "";
      } catch (error) {
        status.textContent = String(error);
      } finally {
        pending--;
        refresh();
      }
    });
  }
  slider.addEventListener("pointerdown",()=>{dragging = true;});
  for (const type of ["pointerup","pointercancel","blur"]) {
    slider.addEventListener(type,()=>{dragging = false;});
  }
  slider.addEventListener("input",()=>{level.value = slider.value+"%";});
  slider.addEventListener("change",()=>{
    const value = slider.valueAsNumber;
    change(()=>setLevel(value));
  });
  mute.addEventListener("click",()=>{
    muted = !muted;
    const next = muted;
    change(()=>setMute(next));
  });

  return {
    row,
    update(name,value,isMuted) {
      label.textContent = name;
      label.title = name;
      slider.setAttribute("aria-label",name+"の音量");
      mute.setAttribute("aria-label",name+"のミュート");
      if (dragging || pending) return;
      slider.disabled = mute.disabled = value == null;
      slider.value = value ?? 0;
      level.value = value == null ? "—" : value+"%";
      muted = isMuted;
      mute.textContent = muted ? "🔇" : "🔊";
      mute.setAttribute("aria-pressed",String(muted));
    }
  };
}

const masterName = "システム音量";
const master = makeRow(document.getElementById("system-volume"),
  level=>invoke("set_output_volume",{level}),
  ()=>invoke("audio_control",{microphone:false,action:"mute"}));
master.update(masterName,null,false);

async function refresh() {
  if (!timer || refreshing) return;
  refreshing = true;
  const opened = generation;
  try {
    const snapshot = await invoke("get_audio_mixer");
    if (opened !== generation) return;
    master.update(masterName,snapshot.volume,snapshot.muted);
    const active = new Set(snapshot.streams.map(stream=>stream.id));
    for (const [id,control] of controls) {
      if (active.has(id)) continue;
      control.row.remove();
      controls.delete(id);
    }
    for (const {id,name,volume,muted} of snapshot.streams) {
      if (!controls.has(id)) {
        controls.set(id,makeRow(streams,
          level=>invoke("set_stream_volume",{id,level,muted:null}),
          muted=>invoke("set_stream_volume",{id,level:null,muted})));
      }
      controls.get(id).update(name,volume,muted);
    }
    noStreams.hidden = snapshot.streams.length > 0;
    noStreams.textContent = window.__DD_MACOS
      ? (snapshot.volume == null ? "この出力機器では音量を調整できません" : "Macの出力音量を調整します")
      : (snapshot.volume == null ? "出力機器が見つかりません" : "再生アプリがありません");
  } catch (error) {
    if (opened === generation) status.textContent = String(error);
  } finally {
    refreshing = false;
  }
}

function show() {
  stop();
  timer = setInterval(refresh,2000);
  refresh();
}

function stop() {
  clearInterval(timer);
  timer = null;
  generation++;
}

function close() {
  stop();
  popup.hide();
}

document.getElementById("close").addEventListener("click",close);
document.addEventListener("keydown",event=>{if(event.key==="Escape")close();});
const applyTheme = window.DDWidgetTheme.popup;
window.dualdockContentReady(
  invoke("get_settings").then(applyTheme),
  api.event.listen("settings",event=>applyTheme(event.payload)),
  api.event.listen("volume-popup-opened",show)
);
