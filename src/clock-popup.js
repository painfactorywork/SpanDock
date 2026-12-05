"use strict";
const api = window.__TAURI__;
const popup = api.window.getCurrentWindow();
const time = document.getElementById("clock-time");
const date = document.getElementById("clock-date");
const face = document.getElementById("clock-face");
const hour = document.getElementById("hour");
const minute = document.getElementById("minute");
const second = document.getElementById("second");
const dateFormat = new Intl.DateTimeFormat("ja-JP",{month:"long",day:"numeric",weekday:"long"});
const labels = {digital:"デジタル時計",flip:"フリップ時計",segment:"セグメント時計",analog:"アナログ時計"};
let style;
let timer;
let digits;

function tick() {
  const now = new Date();
  const h = now.getHours(), m = now.getMinutes(), s = now.getSeconds();
  const parts = [h,m,s].map(value=>String(value).padStart(2,"0"));
  const text = parts.join(":");
  if (style === "analog") {
    face.setAttribute("aria-label",text);
    hour.style.setProperty("--angle",(h%12*30+m/2)+"deg");
    minute.style.setProperty("--angle",(m*6+s/10)+"deg");
    second.style.setProperty("--angle",s*6+"deg");
  } else if (style === "flip") {
    parts.forEach((value,index)=>{
      const block = digits[index];
      if (block.textContent === value) return;
      if (block.textContent && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        block.animate([{transform:"perspective(400px) rotateX(-22deg)"},{transform:"none"}],180);
      }
      block.textContent = value;
    });
  } else {
    time.textContent = text;
  }
  date.textContent = dateFormat.format(now);
}

function show(nextStyle) {
  style = nextStyle;
  document.body.dataset.style = style;
  document.getElementById("clock-name").textContent = labels[style];
  time.hidden = style === "analog";
  face.hidden = style !== "analog";
  time.replaceChildren();
  if (style === "flip") {
    digits = Array.from({length:3},()=>document.createElement("span"));
    digits.forEach(block=>block.className="flip-digits");
    time.append(digits[0],":",digits[1],":",digits[2]);
  }
  clearInterval(timer);
  tick();
  timer = setInterval(tick,1000);
}

function close() {
  clearInterval(timer);
  popup.hide();
}
document.getElementById("close").addEventListener("click",close);
document.addEventListener("keydown",event=>{if(event.key==="Escape")close();});
const applyTheme = settings=>window.DDWidgetTheme.popup(settings);
window.dualdockContentReady(
  api.core.invoke("get_settings").then(applyTheme),
  api.event.listen("settings",event=>applyTheme(event.payload)),
  api.event.listen("clock-popup-opened",event=>show(event.payload))
);
