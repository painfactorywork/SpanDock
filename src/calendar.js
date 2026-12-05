"use strict";
const api=window.__TAURI__, invoke=api.core.invoke, popup=api.window.getCurrentWindow();
const {dayKey,onDay,read,key,legacyKey,feeds,save,palette}=window.DDCalendar;
const $=id=>document.getElementById(id);
const monthText=new Intl.DateTimeFormat("ja-JP",{year:"numeric",month:"long"});
const dateText=new Intl.DateTimeFormat("ja-JP",{year:"numeric",month:"long",day:"numeric",weekday:"long"});
const timeText=new Intl.DateTimeFormat("ja-JP",{hour:"2-digit",minute:"2-digit"});
let selected=new Date(),month=new Date(selected.getFullYear(),selected.getMonth(),1);
let events=[], status="読み込み中…", request=0;

function selectDate(date,focus=false){
  selected=date;
  month=new Date(date.getFullYear(),date.getMonth(),1);
  render();
  if(focus)$("days").querySelector('[aria-pressed="true"]')?.focus();
}
function render(){
  $("month").textContent=monthText.format(month);
  $("days").replaceChildren();
  const today=dayKey(new Date());
  for(let i=0;i<42;i++){
    const date=new Date(month.getFullYear(),month.getMonth(),i+1-month.getDay());
    const button=document.createElement("button");
    button.type="button";button.textContent=date.getDate();
    button.setAttribute("aria-label",dateText.format(date));
    button.setAttribute("aria-pressed",String(dayKey(date)===dayKey(selected)));
    if(dayKey(date)===today)button.setAttribute("aria-current","date");
    button.classList.toggle("other-month",date.getMonth()!==month.getMonth());
    const colors=[...new Set(events.filter(event=>onDay(event,date)).map(event=>event.color))];
    if(colors.length){
      const dots=document.createElement("span");
      dots.className="calendar-dots";dots.setAttribute("aria-hidden","true");
      for(const color of colors.slice(0,5)){
        const dot=document.createElement("i");
        dot.style.backgroundColor=color;
        dots.append(dot);
      }
      button.append(dots);
    }
    button.addEventListener("click",()=>selectDate(date,true));
    $("days").append(button);
  }
  const dayEvents=events.filter(event=>onDay(event,selected));
  $("selected").textContent=dateText.format(selected);
  $("agenda").replaceChildren();
  $("calendar-status").textContent=status||(!dayEvents.length?"予定なし":"");
  for(const event of dayEvents){
    const entry=document.createElement("li"), time=document.createElement("time"), title=document.createElement("span");
    time.textContent=event.allDay?"終日":dayKey(event.start)===dayKey(selected)?timeText.format(event.start):"継続";
    time.dateTime=event.start.toISOString();
    title.textContent=event.title;
    entry.style.borderInlineStartColor=event.color;
    const summary=document.createElement("div");
    const calendar=document.createElement("small");
    calendar.textContent=event.calendar;
    summary.append(title,calendar);
    entry.append(time,summary);
    $("agenda").append(entry);
  }
}
async function refresh(){
  const token=++request;
  try{
    const response=await read(invoke);
    if(token!==request)return;
    events=response.events;
    status=response.failed?response.failed+"件のカレンダーを取得できませんでした。":response.subscribed?"":"「購読」からカレンダーのURLを設定できます。";
  }catch{
    if(token!==request)return;
    events=[];status="予定を取得できません。購読URLを確認してください。";
  }
  render();
}
function addFeed({name="",url="",color=""}={}){
  const row=document.createElement("fieldset");
  const input=(label,type,value)=>{
    const wrap=document.createElement("label");
    const field=document.createElement("input");
    field.type=type;field.value=value;field.autocomplete="off";
    wrap.append(label,field);row.append(wrap);
    return field;
  };
  const nameField=input("表示名","text",name);
  nameField.placeholder="自動";
  nameField.maxLength=100;
  const urlField=input("iCal 購読 URL","password",url);
  urlField.placeholder="https://…";
  const override=input("色を指定","checkbox","");
  override.checked=!!color;
  const picker=input("表示色","color",color||palette[$("calendar-feeds").children.length%palette.length]);
  picker.disabled=!override.checked;
  override.addEventListener("change",()=>{picker.disabled=!override.checked;});
  const remove=document.createElement("button");
  remove.type="button";remove.textContent="削除";
  remove.addEventListener("click",()=>row.remove());
  row.append(remove);
  row.readFeed=()=>({name:nameField.value.trim(),url:urlField.value.trim(),color:override.checked?picker.value:""});
  $("calendar-feeds").append(row);
}
function editFeeds(open){
  $("calendar-view").hidden=open;
  $("calendar-editor").hidden=!open;
  if(!open)return;
  $("calendar-feeds").replaceChildren();
  $("feed-error").textContent="";
  (feeds().length?feeds():[{}]).forEach(addFeed);
}
$("edit-feeds").addEventListener("click",()=>editFeeds(true));
$("add-feed").addEventListener("click",()=>addFeed());
$("cancel-feeds").addEventListener("click",()=>editFeeds(false));
$("calendar-editor").addEventListener("submit",event=>{
  event.preventDefault();
  const items=[...$("calendar-feeds").children].map(row=>row.readFeed()).filter(feed=>feed.url);
  try{
    if(items.some(feed=>new URL(feed.url).protocol!=="https:"))throw Error();
  }catch{$("feed-error").textContent="https の購読 URL を指定してください。";return;}
  save([...new Map(items.map(feed=>[feed.url,feed])).values()]);
  editFeeds(false);
  refresh();
});
const go=step=>selectDate(new Date(month.getFullYear(),month.getMonth()+step,1));
$("previous").addEventListener("click",()=>go(-1));
$("next").addEventListener("click",()=>go(1));
$("today").addEventListener("click",()=>selectDate(new Date(),true));
const hide=()=>popup.hide().catch(()=>{});
$("close").addEventListener("click",hide);
document.addEventListener("keydown",event=>{
  if(event.key==="Escape"){if(!$("calendar-editor").hidden)editFeeds(false);else hide();return;}
  const steps={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
  if(!event.target.closest("#days")||!Object.hasOwn(steps,event.key))return;
  event.preventDefault();
  selectDate(new Date(selected.getFullYear(),selected.getMonth(),selected.getDate()+steps[event.key]),true);
});
window.addEventListener("storage",event=>{if(event.key===key||event.key===legacyKey)refresh();});
window.addEventListener("blur",()=>setTimeout(()=>{if($("calendar-editor").hidden&&!document.hasFocus())hide();},160));
const opened=api.event.listen("calendar-opened",({payload})=>{editFeeds(!!payload?.edit);selectDate(new Date());refresh();});
api.event.listen("settings",event=>window.DDWidgetTheme.popup(event.payload));
const initialTheme=invoke("get_settings").then(settings=>window.DDWidgetTheme.popup(settings)).catch(()=>{});
render();
refresh();
window.dualdockContentReady?.(initialTheme,opened);
