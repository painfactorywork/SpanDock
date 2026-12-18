const {core:{invoke},event:{listen},window:{getCurrentWindow}}=window.__TAURI__;
const query=document.getElementById("query");
const results=document.getElementById("results");
const error=document.getElementById("error");
const externalActions=document.getElementById("external-actions");
const panel=getCurrentWindow();
const loadIcon=window.createIconLoader(invoke);
let apps=[],installed=[],listing=null,installedAt=0;
let rows=[];
let selected=0;
let supportsFileSearch=true;
let fileMode=false,fileRows=[],fileStatus="",fileRequest=0,fileTimer;
const pcStatus=document.getElementById("pc-status");
function stopFileSearch(){
clearTimeout(fileTimer);
fileRequest++;
invoke("cancel_pc_search").catch(()=>{});
}
function runFileSearch(){
stopFileSearch();
const value=query.value.trim();
fileMode=true;
fileRows=[];
fileStatus=Array.from(value).length>=2?"PC全体を検索中…":"2文字以上入力してください";
draw();
if(Array.from(value).length<2)return;
const request=fileRequest;
fileTimer=setTimeout(()=>invoke("search_pc_files",{query:value,request}).catch(reason=>{
if(request===fileRequest){fileStatus=String(reason);draw();}
}),250);
}
function closeSearch(){
if(fileMode)stopFileSearch();
fileMode=false;
return panel.hide();
}
const normalize=value=>value.normalize("NFKC").toLowerCase();
const searchable=app=>({...app,app:true,label:normalize(app.name),search:normalize(app.name+" "+app.path)});
function draw(){
const value=query.value.trim();
externalActions.hidden=false;
document.getElementById('search-web').disabled=!value;
updateAIButton();
const term=normalize(value);
const words=term.split(/\s+/).filter(Boolean);
const choices=term||!apps.length?[...apps,...installed]:apps;
const seen=new Set();
const matches=choices.filter(app=>{
if(seen.has(app.label)||!words.every(word=>app.search.includes(word)))return false;
seen.add(app.label);
return true;
});
const rank=app=>app.label===term?0:app.label.startsWith(term)?1:app.label.includes(term)?2:3;
matches.sort((a,b)=>rank(a)-rank(b));
rows=fileMode?[
{name:"アプリ・通常検索に戻る",symbol:"‹",back:true},
...fileRows.map(item=>({...item,symbol:"▤",file:true}))
]:matches.slice(0,7);
if(term&&!fileMode)rows.unshift(...[...aiProvider.options].filter(o=>term==='ai'||term.length>1&&normalize(o.text).startsWith(term)).map(o=>({name:o.text+' · Web',symbol:'✦',path:home(o.value)})));
pcStatus.textContent=fileMode?fileStatus:"";
if(value&&!fileMode){
if(/^(?:[a-z]:[\\/]|\\\\|https?:\/\/)/i.test(value))rows.unshift({name:"入力した場所を開く",symbol:"↗",path:value});
if(!window.__DD_MACOS&&!window.__DD_LINUX)rows.push({name:"Windowsでファイルを検索",symbol:"▤",path:"search-ms:query="+encodeURIComponent(value)});
if(supportsFileSearch)rows.push({name:window.__DD_MACOS?"Spotlightでファイルを検索":"PC全体のファイル・フォルダーを検索",symbol:"⌕",pc:true});
}
selected=0;
error.textContent="";
results.replaceChildren(...rows.map((row,index)=>{
const button=document.createElement("button");
const label=document.createElement("span");
label.textContent=row.name;
if(row.file){
const path=document.createElement("span");
path.textContent=row.path;
path.className="file-path";
label.title=row.path;
label.append(path);
}
button.type="button";
const icon=document.createElement("span");
icon.className="result-icon";
icon.setAttribute("aria-hidden","true");
icon.textContent=row.symbol||"▣";
button.append(icon,label);
if(row.app)loadIcon(row.path).then(async source=>{
if(!source||!icon.isConnected)return;
const decoded=await window.decodeLauncherImage(source);
if(decoded&&icon.isConnected)icon.replaceChildren(decoded);
});
button.addEventListener("click",()=>openRow(index));
return button;
}));
markSelected();
}
function markSelected(){
[...results.children].forEach((button,index)=>button.classList.toggle("selected",index===selected));
results.children[selected]?.scrollIntoView({block:"nearest"});
}
async function openRow(index){
const row=rows[index];
if(!row)return;
if(row.pc){runFileSearch();query.focus();return;}
if(row.back){stopFileSearch();fileMode=false;draw();query.focus();return;}
return launch(row.path);
}
async function launch(path){
try{
await invoke("launch_app",{path});
await closeSearch();
}catch(reason){error.textContent=String(reason);}
}
document.getElementById("search-web").addEventListener("click",()=>{
const value=query.value.trim();
if(value)launch("https://www.google.com/search?q="+encodeURIComponent(value));
});
const aiProvider=document.getElementById("ai-provider");
const aiButton=document.getElementById("search-ai");
const aiDestinations={
chatgpt:"https://chatgpt.com/?q=",
grok:"https://grok.com/?q=",
perplexity:"https://www.perplexity.ai/search?q="
};
const sites={chatgpt:'chatgpt.com',gemini:'gemini.google.com/app',grok:'grok.com',perplexity:'www.perplexity.ai',claude:'claude.ai/new',copilot:'copilot.microsoft.com',deepseek:'chat.deepseek.com',mistral:'chat.mistral.ai'};
function home(k){return 'https://'+sites[k]}
for(const k of ['Claude','Copilot','DeepSeek','Mistral'])aiProvider.add(new Option(k,k.toLowerCase()))
const preferredAIKey="dd.launcher.ai-provider";
const savedAI=localStorage.getItem(preferredAIKey);
if([...aiProvider.options].some(option=>option.value===savedAI))aiProvider.value=savedAI;
function updateAIButton(){
aiButton.textContent=!query.value.trim()?'AIを開く':aiDestinations[aiProvider.value]?'AI検索':'コピーして開く';
}
aiProvider.addEventListener("change",()=>{
localStorage.setItem(preferredAIKey,aiProvider.value);
updateAIButton();
});
updateAIButton();
aiButton.addEventListener("click",async()=>{
const value=query.value.trim();
const k=aiProvider.value;
if(!value)return launch(home(k));
const prompt="次のキーワードをウェブで検索し、回答と出典を日本語で示してください。\n"+value;
if(aiDestinations[k])return launch(aiDestinations[k]+encodeURIComponent(prompt));
try{await navigator.clipboard.writeText(prompt);await launch(home(k))}
catch{query.focus();query.select();error.textContent="⌘C でコピーしてください。";await invoke("launch_app",{path:home(k)})}
});
query.addEventListener("input",()=>fileMode?runFileSearch():draw());
document.getElementById("close").addEventListener("click",closeSearch);
document.addEventListener("keydown",event=>{
if(event.isComposing)return;
if(event.key==="Escape"){event.preventDefault();closeSearch();return;}
if(event.target!==query||!rows.length)return;
if(event.key==="Enter"){event.preventDefault();openRow(selected);}
if(event.key==="ArrowDown"||event.key==="ArrowUp"){
event.preventDefault();
selected=(selected+(event.key==="ArrowDown"?1:-1)+rows.length)%rows.length;
markSelected();
}
});
const ready=listen("launcher-search-opened",({payload})=>{
if(fileMode)stopFileSearch();
fileMode=false;
supportsFileSearch=payload.file_search!==false;
const label=supportsFileSearch?"アプリ・ファイル・Web・AIを検索":"アプリ・Web・AIを検索";
query.placeholder=label;
query.setAttribute("aria-label",label);
apps=payload.apps.map(searchable);
query.value=payload.query;
draw();
if(!payload.preview)query.focus();
if(!listing&&Date.now()-installedAt>60000){
listing=invoke("list_start_menu_apps").then(items=>{
installed=items.map(searchable);
installedAt=Date.now();
if(!fileMode&&(query.value.trim()||!apps.length))draw();
}).catch(()=>{}).finally(()=>{listing=null;});
}
});
window.__TAURI__.event.listen("settings",event=>window.DDWidgetTheme.popup(event.payload));
const theme=invoke("get_settings").then(settings=>window.DDWidgetTheme.popup(settings));
const fileUpdates=listen("pc-file-search",({payload})=>{
if(!fileMode||payload.request!==fileRequest)return;
fileRows=payload.matches;
fileStatus=payload.limit_reached?"先頭40件を表示。検索語で絞り込めます。"
:payload.done?(fileRows.length?fileRows.length+" 件":"一致する項目が見つかりませんでした")
:"PC全体を検索中… "+fileRows.length+" 件";
const previous=selected;
draw();
selected=Math.min(previous,rows.length-1);
markSelected();
});
const focus=panel.onFocusChanged(({payload})=>{if(payload)query.focus();});
window.dualdockContentReady?.(ready,theme,focus,fileUpdates);
