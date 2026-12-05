"use strict";
const api=window.__TAURI__,invoke=api.core.invoke,popup=api.window.getCurrentWindow();
let generation=0,loading=0,selecting=false;
const hide=()=>popup.hide().catch(()=>{});
const nav=document.getElementById('items');
const trayButtons=new Map();
const manageTray=document.getElementById('tray-manage');
let trayEditing=false,includeVisible=false,trayIcons=[],trayVisible=new Set(),trayFixed=new Set();
function setTrayEditing(editing){
  trayEditing=editing;
  manageTray.textContent=editing?'完了':'表示を選ぶ';
  manageTray.setAttribute('aria-pressed',String(editing));
  renderTray(trayIcons);
}
function renderTray(icons) {
  trayIcons=icons;
  if (!document.body.classList.contains('tray-overflow')) return;
  icons=icons.filter(icon=>trayEditing||includeVisible||!trayVisible.has(icon.preference_key));
  nav.querySelector('.tray-empty')?.remove();
  const live=new Set(icons.map(icon=>icon.id));
  for (const [id, button] of trayButtons) {
    if (!live.has(id)) {button.remove();trayButtons.delete(id);}
  }
  for (const icon of icons) {
    let button=trayButtons.get(icon.id);
    if (!button) {
      button=document.createElement('button');
      button.className='tray-popup-icon';
      const image=document.createElement('img');
      image.alt='';
      button.append(image);
      const action=value=>invoke('tray_action',{id:icon.id,action:value})
        .catch(error=>document.getElementById('error').textContent=String(error));
      button.addEventListener('click',async()=>{
        if(!trayEditing){action('left');return;}
        if(button.disabled)return;
        button.disabled=true;
        try{await invoke('set_tray_icon_visible',{key:icon.preference_key,visible:!trayVisible.has(icon.preference_key)});}
        catch(error){document.getElementById('error').textContent=String(error);}
        finally{button.disabled=false;}
      });
      button.addEventListener('dblclick',()=>{if(!trayEditing)action('double');});
      button.addEventListener('contextmenu',event=>{
        event.preventDefault();
        if(!trayEditing){action('right');return;}
        invoke('toggle_tray_center_pin',{key:icon.preference_key})
          .catch(error=>document.getElementById('error').textContent=String(error));
      });
      button.addEventListener('auxclick',event=>{if(event.button===1)action('middle');});
      trayButtons.set(icon.id,button);
      nav.append(button);
    }
    const pinned=trayVisible.has(icon.preference_key);
    button.title=(icon.tooltip||'常駐アプリ')+(trayEditing?(pinned?' · ＾の中に戻す':' · 常に表示する')+(trayFixed.has(icon.preference_key)?' · 右クリックで中央固定を解除':' · 右クリックで中央に固定'):'');
    button.setAttribute('aria-label',button.title);
    if(trayEditing)button.setAttribute('aria-pressed',String(pinned));
    else button.removeAttribute('aria-pressed');
    if (button.firstChild.getAttribute('src')!==icon.image) button.firstChild.src=icon.image;
  }
  if (!icons.length) {
    const empty=document.createElement('p');
    empty.className='tray-empty';
    empty.textContent=trayEditing?'常駐アイコンなし':'非表示のアイコンなし';
    nav.append(empty);
  }
}
async function render(snapshot){
  const token=++loading;
  const data=snapshot||await invoke('get_widget_menu');if(token!==loading)return;
  generation=data.generation;selecting=false;
  nav.replaceChildren();trayButtons.clear();document.getElementById('error').textContent='';
  document.body.classList.toggle('tray-overflow',data.tray);
  manageTray.hidden=!data.tray;
  trayEditing=false;
  includeVisible=!!data.include_visible;
  trayIcons=[];
  manageTray.textContent='表示を選ぶ';
  manageTray.setAttribute('aria-pressed','false');
  document.body.classList.toggle('quick-menu',!!data.quick);
  nav.style.setProperty('--menu-columns',data.columns||1);
  document.querySelector('header span').textContent=data.tray?'通知領域':data.quick?'クイック設定':'操作メニュー';
  nav.setAttribute('role',data.tray?'group':'menu');
  nav.setAttribute('aria-label',data.tray?'常駐アプリ':'ウィジェットの操作');
  if(data.tray){
    const [icons,settings]=await Promise.all([invoke('get_tray_icons'),invoke('get_settings')]);
    if(token!==loading)return;
    applySettings(settings);
    renderTray(icons);
    nav.querySelector('button')?.focus();
    return;
  }
  for(const item of data.items){
    const button=document.createElement('button'),label=document.createElement('span');
    label.className='menu-label';label.textContent=item.label;button.append(label);
    button.setAttribute('role','menuitem');
    if(/空にする|削除|外す/.test(item.label))button.className='danger';
    button.addEventListener('click',async()=>{
      if(selecting)return;selecting=true;nav.querySelectorAll('button').forEach(b=>b.disabled=true);
      try{await invoke('select_widget_menu',{generation,id:item.id});}
      catch(error){document.getElementById('error').textContent=String(error);selecting=false;nav.querySelectorAll('button').forEach(b=>b.disabled=false);}
    });nav.append(button);
  }
  nav.querySelector('button')?.focus();
}
function applySettings(settings){
  document.body.classList.toggle('light',settings.theme==='light');
  document.documentElement.style.setProperty('--tray-icon', (settings.tray_icon_size ?? 18)+'px');
  trayVisible=new Set(settings.tray_visible_icons||[]);
  trayFixed=new Set((settings.center_pins||[]).filter(pin=>pin.widget==='w-tray'&&pin.control?.startsWith('tray:')).map(pin=>pin.control.slice(5)));
  renderTray(trayIcons);
}
const initialTheme=invoke('get_settings').then(applySettings).catch(()=>{});
api.event.listen('settings',event=>applySettings(event.payload));
const menuUpdates=api.event.listen('widget-menu-updated',event=>render(event.payload).catch(error=>document.getElementById('error').textContent=String(error)));
api.event.listen('tray-icons',event=>renderTray(event.payload));
document.getElementById('close').addEventListener('click',hide);
manageTray.addEventListener('click',()=>setTrayEditing(!trayEditing));
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();hide();}
  const tray=document.body.classList.contains('tray-overflow'),quick=document.body.classList.contains('quick-menu');
  const columns=tray?5:quick?Number(nav.style.getPropertyValue('--menu-columns')):1;
  const steps=columns>1?{ArrowDown:columns,ArrowUp:-columns,ArrowRight:1,ArrowLeft:-1}:{ArrowDown:1,ArrowUp:-1};
  if(Object.hasOwn(steps,event.key)){
    event.preventDefault();const buttons=[...document.querySelectorAll('nav button:not(:disabled)')];if(!buttons.length)return;
    const current=buttons.indexOf(document.activeElement),step=steps[event.key];
    buttons[(current+step+buttons.length)%buttons.length].focus();
  }
});
window.addEventListener('blur',()=>setTimeout(()=>{if(!document.hasFocus()&&!selecting)hide();},180));
const initialMenu=render().catch(error=>document.getElementById('error').textContent=String(error));
window.dualdockContentReady?.(initialTheme,initialMenu,menuUpdates);
