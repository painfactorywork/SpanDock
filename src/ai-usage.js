"use strict";
const api=window.__TAURI__,invoke=api.core.invoke,model=window.DDUsage;
const $=id=>document.getElementById(id);
let rows=model.read(),automatic=[],editing=null,busy=false;
function button(label,action){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>Promise.resolve().then(action).catch(e=>{$('error').textContent=String(e);});return b;}
function render(){
  $('rows').replaceChildren();
  for(const row of rows){
    const v=model.resolve(row,automatic),card=document.createElement('article');card.className='usage-card';
    const title=document.createElement('h2');title.textContent=row.name;
    const value=document.createElement('div');value.className='value';
    const unit=row.mode==='auto'?'%':(row.unit||'');
    value.textContent=v.known?`残り ${Number(v.remaining.toFixed(2))}${unit} ／ ${v.limit}${unit}`:v.expired?'リセット時刻経過・更新待ち':'未取得・未入力';
    const progress=document.createElement('progress');progress.max=100;progress.value=v.percent;progress.hidden=!v.known;
    const info=document.createElement('p');info.textContent=v.source+(v.known?` · 使用 ${v.used}${unit}`:'')+(v.stale?' · 古い値':'')+(v.observed?' · 更新 '+new Date(v.observed).toLocaleString():'')+(v.reset?' · リセット '+new Date(v.reset).toLocaleString():'');if(v.stale)info.className='stale';
    const actions=document.createElement('div');actions.className='actions';actions.append(button('編集',()=>edit(row)));
    if(row.provider==='gemini-web')actions.append(button('Web使用量を接続',()=>invoke('open_gemini_usage')));
    if(row.mode==='auto'&&['claude','muse'].includes(row.provider)){
      actions.append(button('使用量を取得',()=>invoke('open_provider_usage',{provider:row.provider})));
    }
    if(row.url&&/^https:\/\//i.test(row.url))actions.append(button('公式画面を開く',()=>invoke('launch_app',{path:row.url})));
    actions.append(button('削除',()=>{rows=rows.filter(r=>r.id!==row.id);model.save(rows);render();}));
    card.append(window.createAIQuotaTile(row,automatic),progress,info,actions);$('rows').append(card);
  }
}
let manualPending=false;
async function refresh(force=false){
  if(busy){if(force===true)manualPending=true;return;}
  busy=true;
  const button=$('refresh');
  button.textContent='取得中…';
  button.disabled=force===true;
  try{
    automatic=await model.fetch(invoke,rows,force===true);
    $('error').textContent='';
    if(force===true){
      $('notice').textContent=new Date().toLocaleTimeString()+' に確認 · '+(automatic.length?'各項目にデータの取得元と観測時刻を表示しています。':'自動取得できるデータがありません。連携設定を確認してください。');
      await api.event.emit('ai-usage-refreshed',automatic);
    }
  }catch(e){$('error').textContent='更新できませんでした。'+e;}
  finally{
    busy=false;button.disabled=false;button.textContent='更新';render();
    if(manualPending){manualPending=false;refresh(true);}
  }
}
function edit(row){editing=row?.id||null;const r=row||{name:'',provider:'custom',mode:'manual',scope:'plan',unit:'%',limit:100};for(const key of ['name','provider','mode','scope','unit','url'])$(key).value=r[key]||'';for(const key of ['used','limit'])$(key).value=r[key]??'';$('reset').value=r.reset_at||'';$('form-error').textContent='';$('manual').disabled=r.mode==='auto';$('editor').showModal();}
$('mode').onchange=()=>{$('manual').disabled=$('mode').value==='auto';};
$('form').onsubmit=event=>{
  event.preventDefault();const r={id:editing||crypto.randomUUID(),name:$('name').value.trim(),provider:$('provider').value,mode:$('mode').value,scope:$('scope').value,unit:$('unit').value.trim(),url:$('url').value.trim(),reset_at:$('reset').value,updated_at:new Date().toISOString()};
  r.used=$('used').value===''?null:Number($('used').value);r.limit=$('limit').value===''?null:Number($('limit').value);
  if(!r.name)return;
  if(r.url&&!/^https:\/\//i.test(r.url)){$('form-error').textContent='確認ページはhttpsで指定してください。';return;}
  const autoScopes={chatgpt:['plan','secondary'],codex:['primary','secondary'],claude:['five_hour','seven_day'],gemini:['plan','weekly','flash'],'gemini-web':['plan','weekly'],muse:['weekly']};
  if(r.mode==='auto'&&!autoScopes[r.provider]?.includes(r.scope)){$('form-error').textContent='このサービス・枠は手入力を選択してください。';return;}
  const index=rows.findIndex(item=>item.id===editing);if(index<0)rows.push(r);else rows[index]=r;model.save(rows);$('editor').close();render();refresh();
};
$('cancel').onclick=()=>$('editor').close();$('add').onclick=()=>edit(null);$('refresh').onclick=()=>refresh(true);
function usageSetup(id, action, success) {
  $(id).onclick=async()=>{
    const status=$('setup-status'),value=$('setup-value');
    $('configure-claude').disabled=$('prepare-browser').disabled=true;
    value.hidden=true;
    status.textContent='連携を設定しています…';
    try {
      const [message,code]=success(await invoke(action));
      status.textContent=message;
      value.value=code||'';
      value.hidden=!code;
    } catch(error) {
      status.textContent='連携の設定に失敗しました。'+String(error);
    } finally {
      $('configure-claude').disabled=$('prepare-browser').disabled=false;
    }
  };
}
usageSetup('configure-claude','configure_claude_usage',result=>result.configured
  ? ['Claude Codeで次に使用量が更新されると反映します。']
  : ['設定済みのstatusLineがあります。現在のコマンドから次のコマンドにも同じJSONを渡すと、使用量を取得できます。',result.command]);
usageSetup('prepare-browser','prepare_browser_usage',path=>[
  'ブラウザーの拡張機能ページでこのフォルダーを選んでください。',path
]);
const hide=()=>api.window.getCurrentWindow().hide().catch(()=>{});
$('close').onclick=hide;
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('editor').open)hide();});
window.addEventListener('blur',()=>setTimeout(()=>{if(!document.hasFocus()&&!$('editor').open)hide();},160));
api.event.listen('ai-usage-opened',()=>{rows=model.read();render();refresh();});
api.event.listen('ai-usage-snapshot',async()=>{
  try {
    const snapshots=await invoke('get_ai_usage',{chatgpt:false,gemini:false});
    const affected=new Set(['claude','muse']);
    automatic=[...automatic.filter(row=>!affected.has(row.provider)),...snapshots.filter(row=>affected.has(row.provider))];
    render();
  } catch {}
});
api.event.listen('settings',event=>window.DDWidgetTheme.popup(event.payload));
const initialTheme=invoke('get_settings').then(settings=>window.DDWidgetTheme.popup(settings)).catch(()=>{});
window.addEventListener('storage',event=>{if(event.key===model.KEY){rows=model.read();render();}});
render();refresh();setInterval(()=>{if(!document.hidden)refresh();},60000);
window.dualdockContentReady?.(initialTheme);
