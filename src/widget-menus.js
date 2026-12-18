"use strict";
window.installWidgetMenus = function(invoke) {
  let sequence=0;
  const actions=new Map();
  const ready=window.__TAURI__.event.listen('widget-menu-action',event=>{
    const action=actions.get(event.payload);actions.clear();
    if(action)Promise.resolve().then(action).catch(error=>alert(String(error)));
  });
  async function show(items,anchor) {
    await ready;actions.clear();
    const entries=items.filter(Boolean).map(([label,action])=>{
      const id=String(++sequence);actions.set(id,action);return {id,label:window.SpanDockLocale?.t(label)??label};
    });
    await invoke('open_widget_menu',anchor?{items:entries,...anchor}:{items:entries});
  }
  function bind(element,items,{left=true,context=()=>true}={}) {
    if(!element)return;
    element.tabIndex=0;element.setAttribute('aria-haspopup','menu');
    let bypass=false;
    const original=(id,type='click')=>{
      bypass=true;
      try {document.getElementById(id)?.dispatchEvent(new MouseEvent(type,{bubbles:true}));}
      finally {bypass=false;}
    };
    const open=event=>{
      if(bypass)return;
      if(event.type==='click'&&event.shiftKey){event.preventDefault();event.stopImmediatePropagation();return;}
      if(event.type==='click'&&event.target.closest('button,input,a,[data-widget-control]'))return;
      if(event.type==='contextmenu'&&!context(event))return;
      if(event.type==='contextmenu'&&event.target.closest('#w-quick button[data-ms]'))return;
      if(event.type==='contextmenu'&&event.target.closest('[data-tray-id]'))return;
      event.preventDefault();event.stopImmediatePropagation();
      show(items(original,event)).catch(error=>alert('メニューを開けませんでした: '+error));
    };
    if(left)element.addEventListener('click',open,true);
    element.addEventListener('contextmenu',open,true);
    element.addEventListener('keydown',event=>{
      if(event.target!==element||(event.key!=='Enter'&&event.key!==' '))return;
      if(left)open(event);
      else {event.preventDefault();element.click();}
    },true);
  }
  return {show,bind};
};
