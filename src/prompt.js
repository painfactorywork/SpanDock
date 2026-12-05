"use strict";
const api=window.__TAURI__,invoke=api.core.invoke;let id=0,submitting=false;
async function render(){
  const data=await invoke('get_prompt_data');
  id=data.id;submitting=false;
  const input=document.getElementById('value'),cancel=document.getElementById('cancel'),ok=document.querySelector('button[type=submit]');
  document.getElementById('message').textContent=data.message;
  input.hidden=cancel.hidden=data.notice;
  input.value=data.initial||'';
  input.type=/トークン|API.*キー|Bearer|アクセストークン/.test(data.message)?'password':'text';
  document.getElementById('error').textContent='';
  requestAnimationFrame(()=>{if(data.notice)ok.focus();else{input.focus();input.select();}});
}
async function submit(value){if(submitting)return;submitting=true;try{await invoke('submit_prompt',{id,value});}catch(error){document.getElementById('error').textContent=String(error);}finally{submitting=false;}}
document.getElementById('form').addEventListener('submit',event=>{event.preventDefault();submit(document.getElementById('value').value);});
document.getElementById('cancel').addEventListener('click',()=>submit(null));document.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();submit(null);}});
api.event.listen('prompt-updated',()=>render().catch(error=>document.getElementById('error').textContent=String(error)));invoke('get_settings').then(s=>document.body.classList.toggle('light',s.theme==='light')).catch(()=>{});render().catch(()=>{});
