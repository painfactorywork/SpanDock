"use strict";
const api=window.__TAURI__, invoke=api.core.invoke, popup=api.window.getCurrentWindow();
const weather=window.DDWeather;
const table=document.getElementById("forecast"), body=table.tBodies[0];
const status=document.getElementById("weather-status"), reload=document.getElementById("refresh");
const details=document.getElementById("weather-details"), currentWeather=document.getElementById("current-weather");
const hoursList=document.getElementById("weather-hours");
const day=new Intl.DateTimeFormat("ja-JP",{timeZone:"UTC",month:"numeric",day:"numeric",weekday:"short"});
const degrees=value=>Number.isFinite(value)?Math.round(value)+"°":"—";
let sequence=0, cached=null;
const percent=value=>Number.isFinite(value)?Math.round(value)+"%":"—";
function render({current,hours,days}){
  const [condition,icon]=weather.code(current.weather_code);
  const main=document.createElement("strong");
  main.textContent=icon+" "+degrees(current.temperature_2m)+" · "+condition;
  const measurements=document.createElement("span");
  const wind=Number.isFinite(current.wind_speed_10m)?Math.round(current.wind_speed_10m)+" km/h":"—";
  measurements.textContent="体感 "+degrees(current.apparent_temperature)+"　湿度 "+percent(current.relative_humidity_2m)+"　風速 "+wind;
  currentWeather.replaceChildren(main,measurements);
  hoursList.replaceChildren();
  for(const [index,hour] of hours.entries()){
    const item=document.createElement("li");
    const label=document.createElement("span");
    label.textContent=index===0?"現在":hour.time.slice(11,16);
    const conditions=document.createElement("span");
    const [name,symbol]=weather.code(hour.code);
    conditions.textContent=symbol;
    conditions.setAttribute("role","img");
    conditions.setAttribute("aria-label",name);
    const temperature=document.createElement("strong");
    temperature.textContent=degrees(hour.temperature);
    const rain=document.createElement("small");
    rain.textContent=percent(hour.rain);
    rain.setAttribute("aria-label","降水確率 "+rain.textContent);
    item.append(label,conditions,temperature,rain);
    hoursList.append(item);
  }
  body.replaceChildren();
  for(const [index,item] of days.entries()){
    const row=body.insertRow(), date=row.insertCell(), condition=row.insertCell();
    const [name,icon]=weather.code(item.code);
    date.textContent=index===0?"今日":day.format(new Date(item.date+"T00:00:00Z"));
    const symbol=document.createElement("span");
    symbol.className="weather-code";symbol.setAttribute("aria-hidden","true");symbol.textContent=icon;
    condition.append(symbol,name);
    row.insertCell().textContent=degrees(item.high)+" / "+degrees(item.low);
    row.insertCell().textContent=percent(item.rain);
  }
  table.hidden=false;
  details.hidden=false;
}
async function refresh(force=false){
  const location=weather.city(), key=location.lat+" "+location.lon, token=++sequence;
  document.getElementById("weather-city").textContent=location.name;
  if(!force&&cached?.key===key&&Date.now()-cached.at<600000){
    render(cached.forecast);status.textContent="";reload.disabled=false;return;
  }
  status.textContent="読み込み中…";reload.disabled=true;
  if(cached?.key!==key)details.hidden=true;
  try{
    const forecast=await weather.forecast(location);
    if(token!==sequence)return;
    cached={key,forecast,at:Date.now()};
    render(forecast);status.textContent="";
  }catch{
    if(token!==sequence)return;
    status.textContent=details.hidden?"天気を取得できません。接続を確認してください。":"更新できません。前回の予報を表示しています。";
  }finally{if(token===sequence)reload.disabled=false;}
}
const hide=()=>popup.hide().catch(()=>{});
reload.addEventListener("click",()=>refresh(true));
document.getElementById("close").addEventListener("click",hide);
document.getElementById("source").addEventListener("click",()=>invoke("launch_app",{path:"https://open-meteo.com/"}).catch(()=>{}));
document.addEventListener("keydown",event=>{if(event.key==="Escape")hide();});
window.addEventListener("blur",()=>setTimeout(()=>{if(!document.hasFocus())hide();},160));
window.addEventListener("storage",event=>{if(event.key===weather.key)refresh();});
api.event.listen("weather-panel-opened",()=>refresh());
api.event.listen("settings",event=>window.DDWidgetTheme.popup(event.payload));
const initialTheme=invoke("get_settings").then(settings=>window.DDWidgetTheme.popup(settings)).catch(()=>{});
refresh();
window.dualdockContentReady?.(initialTheme);
