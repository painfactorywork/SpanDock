"use strict";
const api=window.__TAURI__, invoke=api.core.invoke, popup=api.window.getCurrentWindow();
const data=window.DDSns, scope=window.__DD_SNS_SCOPE||"all";
const profiles={
  youtube:row=>"https://www.youtube.com/channel/"+encodeURIComponent(row.id),
  x:row=>"https://x.com/"+encodeURIComponent(row.id),
  instagram:row=>row.id&&!/^\d+$/.test(row.id)?"https://www.instagram.com/"+encodeURIComponent(row.id)+"/":null,
};
const countFormat=new Intl.NumberFormat("ja-JP");
const timeFormat=new Intl.DateTimeFormat("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const list=document.getElementById("accounts"), status=document.getElementById("sns-status"), refresh=document.getElementById("refresh");
const authButton=document.getElementById("x-auth"), authForm=document.getElementById("x-auth-form");
const username=document.getElementById("x-username"), token=document.getElementById("x-token"), authStatus=document.getElementById("x-auth-status");
const connect=document.getElementById("x-connect");
const identity=document.getElementById("sns-identity"), consoleButton=document.getElementById("x-console");
const igLoginKind=document.getElementById("ig-login-kind");
const xLoginKind=document.getElementById("x-login-kind"), callbackCode=document.getElementById("x-callback");
const callbackCopy=document.getElementById("x-copy-callback"), manualCallback=document.getElementById("x-manual-callback");
const linkStatus=document.getElementById("sns-link-status");
const returnAddress=document.getElementById("x-return-address"), submitReturn=document.getElementById("x-submit-return");
const xPendingPanel=document.getElementById("x-pending-authorization"), xPendingStatus=document.getElementById("x-pending-status");
const xRetry=document.getElementById("x-retry-profile"), xDiscard=document.getElementById("x-discard-pending");
const setup={
  x:{label:"Xユーザー名（Bearer Token利用時のみ・Client IDは空欄可）",placeholder:"@ユーザー名（Client ID認可時は空欄で自動取得）",key:"OAuth 2.0 Client ID または Bearer Token",url:"https://console.x.com/",
    help:"下のURLはDeveloper ConsoleのCallback URIに登録します。直接開かず、Client IDを入力して「認可・接続して保存」を押してください。認証中はSpanDockを終了しないでください。"},
  youtube:{label:"YouTubeチャンネル",placeholder:"@ハンドル、チャンネルURL、またはID",key:"YouTube Data API キー",url:"https://console.cloud.google.com/apis/credentials",
    help:"Google CloudでYouTube Data API v3を有効にしたプロジェクトのAPIキーを入力します。チャンネルURL、@ハンドル、チャンネルIDに対応しています。"},
  instagram:{label:"Instagramアカウント（任意・空欄で自動取得）",placeholder:"空欄で自動取得（または @ユーザー名 / プロアカウントID）",key:"Instagram長期アクセストークン",url:"https://developers.facebook.com/apps/",
    help:"Metaのアプリで発行したプロアカウント用トークンを使います。期限切れの場合は新しいトークンを発行してください。アカウント欄を空欄にすると自動取得します。"}
};
let editing=null;
let removing=null;
let pendingState=null;
const browserAuth=scope==="x", clientIdKey="dd.x-oauth-client-id";
const facebookTokenPage="https://developers.facebook.com/tools/explorer/";
const cancel=document.getElementById("x-cancel");
document.getElementById("sns-heading").textContent=data.meta[scope]?.label||"SNS";
authButton.hidden=!setup[scope];
let loading=false, resultMessage="";
function render(){
  const rows=data.snapshot(scope);
  const pending=browserAuth&&data.pendingXStatus();
  xPendingPanel.hidden=!pending||!authForm.hidden;
  xRetry.disabled=xDiscard.disabled=loading;
  xPendingStatus.textContent=pending?"ブラウザーの認可を保存しました。アカウント情報の確認待ちです。 "+pending:"";
  list.replaceChildren();
  refresh.disabled=loading||!rows.length||!authForm.hidden;
  status.textContent=loading?"取得中…":resultMessage||(rows.length||pending?"":"「アカウントを連携」から追加できます。");
  status.hidden=!status.textContent||!authForm.hidden;
  for(const row of rows){
    const meta=data.meta[row.platform];
    const entry=document.createElement("li");
    entry.className="sns-account";
    const logo=document.createElement("span");
    logo.className="sns-account-logo sns-brand sns-brand-"+row.platform;logo.setAttribute("aria-hidden","true");
    const identity=document.createElement("div");
    identity.className="sns-account-name";
    const profile=profiles[row.platform](row);
    const name=document.createElement(profile?"button":"strong");
    name.textContent=meta.label+" · "+row.id;
    if(profile)name.addEventListener("click",()=>invoke("launch_app",{path:profile}).catch(()=>{}));
    const detail=document.createElement("small");
    detail.className="sns-detail";
    const apiRestricted=row.platform==="x"&&/HTTP 40[23]\b/.test(row.error||"");
    detail.textContent=apiRestricted?row.error:row.needsAuth?(row.error||"認証の設定が必要です"):row.error
      ||(row.updatedAt?"取得 "+timeFormat.format(new Date(row.updatedAt)):row.count!==null?"保存済みの値":"未取得");
    detail.title=detail.textContent;
    identity.append(name,detail);
    if(row.platform===scope){
      const actions=document.createElement("div");
      actions.className="sns-account-actions";
      const action=(label,handler)=>{
        const button=document.createElement("button");
        button.type="button";button.textContent=label;button.addEventListener("click",handler);
        actions.append(button);
        return button;
      };
      if(removing===row.id){
        const question=document.createElement("small");
        question.className="sns-detail";question.textContent="このアカウントの連携を解除しますか？";
        identity.append(question);
        action("解除する",()=>{data.disconnect(row.platform,row.id);removing=null;render();}).classList.add("sns-remove","sns-remove-confirm");
        action("戻る",()=>{removing=null;render();});
      }else{
        action(!apiRestricted&&(row.needsAuth||row.error)?"認証を更新":"連携を編集",()=>openAuth(row));
        if(apiRestricted)action("X Developer Console",()=>invoke("launch_app",{path:setup.x.url}).catch(()=>{}));
        if(row.platform==="instagram"&&row.authKind==="facebook_login"&&!row.needsAuth){
          action("紐付いたアカウントを取得",()=>importLinked(row.id)).disabled=loading;
        }
        action("連携を解除",()=>{removing=row.id;render();list.querySelector(".sns-remove-confirm")?.focus();}).classList.add("sns-remove");
      }
      identity.append(actions);
    }
    const metric=document.createElement("div");
    metric.className="sns-metric";
    metric.textContent=row.count===null?"—":countFormat.format(row.count);
    const unit=document.createElement("small");unit.textContent=meta.unit;
    metric.append(unit);entry.append(logo,identity,metric);list.append(entry);
  }
}
function openAuth(row=null){
  const config=setup[scope];
  if(!config||connect.disabled||loading)return;
  resultMessage="";
  editing=row;
  removing=null;
  const legacy=scope==="instagram"&&row&&row.authKind!=="instagram_login";
  identity.hidden=!config.label&&!legacy;
  username.required=!identity.hidden&&scope!=="instagram"&&scope!=="x";
  username.placeholder=config.placeholder||"InstagramプロアカウントID";
  document.getElementById("sns-identity-label").textContent=config.label||"InstagramプロアカウントID";
  document.getElementById("sns-key-label").textContent=config.key;
  document.getElementById("sns-auth-help").textContent=config.help;
  authForm.hidden=false;
  document.getElementById("x-login-mode").hidden=!browserAuth;
  document.getElementById("ig-login-mode").hidden=scope!=="instagram";
  igLoginKind.value=scope==="instagram"&&["instagram_login","facebook_login"].includes(row?.authKind)?row.authKind:"";
  updateTokenPage();
  list.hidden=true;
  username.value=row?.id||"";
  token.type="password";
  token.value="";
  if(browserAuth){
    xLoginKind.value=row?.authKind==="x_bearer"||(row&&!row.authKind&&!row.needsAuth)?"bearer":"browser";
    setXLoginMode();
  }
  authStatus.textContent="";
  linkStatus.textContent="";
  render();
  (scope==="instagram"||scope==="x"||identity.hidden||username.value?token:username).focus();
}
function leaveAuth(){
  manualCallback.hidden=true;manualCallback.open=false;returnAddress.value="";
  authForm.hidden=true;list.hidden=false;token.value="";editing=null;removing=null;render();
}
function linkedSummary(result){
  return [result.added+"件追加",result.existing?"登録済み "+result.existing+"件":"",result.unavailable?"フォロワー数未取得 "+result.unavailable+"件":"",result.incomplete?"一部のFacebookページを取得できませんでした":""].filter(Boolean).join(" · ");
}
async function importLinked(id){
  if(loading)return;
  loading=true;resultMessage="";render();
  try{resultMessage=linkedSummary(await data.importLinkedInstagram(invoke,id));}
  catch(error){resultMessage=error.message||String(error);}
  finally{loading=false;render();}
}
authButton.addEventListener("click",()=>openAuth());
function setXLoginMode(){
  const useBrowser=xLoginKind.value==="browser";
  identity.hidden=useBrowser;
  callbackCode.hidden=!useBrowser;
  callbackCopy.hidden=!useBrowser;
  token.type=useBrowser?"text":"password";
  token.value=useBrowser?localStorage.getItem(clientIdKey)||"":"";
  document.getElementById("sns-key-label").textContent=useBrowser?"OAuth 2.0 Client ID":"アクセストークン（Bearer Token）";
  document.getElementById("sns-auth-help").textContent=useBrowser?
    "X Developer Consoleでアプリの種類を「Native App」にし、下のCallback URIを登録してください。画面にはOAuth 2.0 Client IDだけを入力します。":
    "Developer Consoleの「Bearer Token」をXの @ユーザー名 と一緒に入力してください。OAuth 2.0のユーザートークンは、名前を空欄にすると自動取得します。";
  connect.textContent=useBrowser?"認可・接続して保存":"接続を確認して保存";
  authStatus.textContent="";
}
xLoginKind.addEventListener("change",setXLoginMode);
callbackCopy.addEventListener("click",async()=>{
  try {
    await invoke("copy_x_callback");
    linkStatus.textContent="コールバックURLをコピーしました。";
  } catch {
    const selection=window.getSelection();
    const range=document.createRange();range.selectNodeContents(callbackCode);
    selection.removeAllRanges();selection.addRange(range);
    linkStatus.textContent="URLを選択しました。Ctrl+Cでコピーしてください。";
  }
});
submitReturn.addEventListener("click",async()=>{
  const state=pendingState;
  if(!state||submitReturn.disabled)return;
  submitReturn.disabled=true;
  try{
    await invoke("submit_x_oauth_redirect",{state,address:returnAddress.value.trim()});
    returnAddress.value="";
    if(pendingState===state)authStatus.textContent="認可結果を受け取りました。Xへの接続を確認しています…";
  }catch(error){
    if(pendingState===state)authStatus.textContent=error.message||String(error);
    submitReturn.disabled=false;
  }
});
returnAddress.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();submitReturn.click();}});
async function cancelAuth(){
  const state=pendingState;
  if(state){
    pendingState=null;
    await invoke("cancel_x_oauth",{state}).catch(()=>{});
  }
  leaveAuth();
}
cancel.addEventListener("click",cancelAuth);
function updateTokenPage(){
  consoleButton.textContent=scope==="youtube"?"Google CloudでAPIキーを確認 ↗":scope==="x"?"X Developer Consoleを開く ↗":
    igLoginKind.value==="facebook_login"?"Graph API Explorerでトークンを発行 ↗":"MetaでInstagramトークンを発行 ↗";
}
igLoginKind.addEventListener("change",updateTokenPage);
consoleButton.addEventListener("click",async()=>{
  const path=scope==="instagram"&&igLoginKind.value==="facebook_login"?facebookTokenPage:setup[scope].url;
  try {
    await invoke("launch_app",{path});
    linkStatus.textContent="既定のブラウザーで開きました。";
  } catch {
    linkStatus.textContent="ブラウザーで開けませんでした。 "+path;
  }
});
authForm.addEventListener("submit",async event=>{
  event.preventDefault();
  if(connect.disabled)return;
  const rawInput=token.value.trim();
  const useBrowser=browserAuth&&xLoginKind.value==="browser";
  connect.disabled=true;authStatus.textContent=useBrowser?"ブラウザーでの認可を待っています…":"接続を確認中…";
  token.disabled=true;username.disabled=true;xLoginKind.disabled=true;
  let state;
  try{
    if(useBrowser){
      const clientId=rawInput;
      if(!/^[A-Za-z0-9_.:+/=-]{8,256}$/.test(clientId)||/^AAAA/.test(clientId))throw Error("OAuth 2.0 Client IDを入力してください。Bearer Tokenの場合は認証方法を切り替えてください。");
      const encode=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
      const verifier=encode(crypto.getRandomValues(new Uint8Array(32)));
      state=encode(crypto.getRandomValues(new Uint8Array(32)));
      pendingState=state;
      const challenge=encode(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))));
      if(pendingState!==state)return;
      localStorage.setItem(clientIdKey,clientId);
      manualCallback.hidden=false;submitReturn.disabled=false;
      await data.authorizeX(invoke,clientId,{state,verifier,challenge},()=>pendingState===state,editing?.id);
      if(pendingState!==state)return;
    }else{
      const result=await data.authorize(invoke,scope,username.value,rawInput,{existingId:editing?.id,authKind:editing?.authKind,loginKind:scope==="instagram"?igLoginKind.value:undefined,allLinked:scope==="instagram"});
      if(result&&typeof result==="object")resultMessage=linkedSummary(result);
    }
    leaveAuth();
  }catch(error){if(!state||pendingState===state)authStatus.textContent=error.message||String(error);}
  finally{pendingState=null;connect.disabled=false;token.disabled=false;username.disabled=false;xLoginKind.disabled=false;manualCallback.hidden=true;manualCallback.open=false;returnAddress.value="";}
});
refresh.addEventListener("click",async()=>{
  if(loading)return;
  loading=true;resultMessage="";render();
  try{await data.refresh(invoke,scope);}
  finally{loading=false;render();}
});
xRetry.addEventListener("click",async()=>{
  if(loading)return;
  loading=true;resultMessage="";render();
  try{await data.retryPendingX(invoke);resultMessage="Xアカウントの連携を保存しました。";}
  catch(error){if(!data.pendingXStatus())resultMessage=error.message||String(error);}
  finally{loading=false;render();}
});
xDiscard.addEventListener("click",()=>{data.clearPendingX();resultMessage="";render();});
const hide=()=>popup.hide().catch(()=>{});
const dismiss=()=>{if(browserAuth&&pendingState)cancelAuth();hide();};
document.getElementById("close").addEventListener("click",dismiss);
document.addEventListener("keydown",event=>{if(event.key==="Escape")dismiss();});
window.addEventListener("blur",()=>setTimeout(()=>{if(!document.hasFocus()&&!pendingState&&authForm.hidden)hide();},160));
window.addEventListener("storage",event=>{if([data.accountsKey,data.metricsKey].includes(event.key))render();});
function openRequestedAuth(requested){
  const rows=data.snapshot(scope);
  if(!requested&&browserAuth&&data.pendingXStatus())return;
  if(!requested&&rows.length)return;
  if(scope==="x"&&rows.length>1&&rows.every(row=>row.needsAuth))return;
  openAuth(scope==="x"&&rows.length===1&&rows[0].needsAuth?rows[0]:null);
}
api.event.listen("sns-panel-opened",event=>{if(authForm.hidden)openRequestedAuth(event.payload);});
api.event.listen("x-oauth-callback-received",event=>{
  if(pendingState&&event.payload===pendingState)authStatus.textContent="ブラウザーから認可を受け取りました。Xのアカウント情報を確認しています…";
});
api.event.listen("settings",event=>window.DDWidgetTheme.popup(event.payload));
render();
openRequestedAuth(window.__DD_SNS_AUTH_OPEN);
window.dualdockContentReady?.(invoke("get_settings").then(settings=>window.DDWidgetTheme.popup(settings)));
