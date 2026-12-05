"use strict";
const profileForm=toolById("profile-form");
const accountInput=toolById("username");
const profileButton=toolById("profile");
const toolStatus=toolById("tool-status");
const repositoryList=toolById("repositories");
const activityList=toolById("activities");
const profileKey="dd.github";
let revision=0;
function readProfile(){
  try{return JSON.parse(localStorage.getItem(profileKey))||{};}catch{return {};}
}
const repoUrl=name=>"https://github.com/"+name.split("/").map(encodeURIComponent).join("/");
const openGitHub=url=>toolsApi.core.invoke("launch_app",{path:url}).catch(error=>{toolStatus.textContent=String(error);});
async function githubRequest(path,token){
  const fetchJson=bearer=>toolsApi.core.invoke("http_get",{url:"https://api.github.com/"+path,bearer})
    .then(JSON.parse);
  try{return await fetchJson(token||null);}
  catch(error){if(token&&String(error).includes("HTTP 401:"))return fetchJson(null);throw error;}
}
function actionItem(label,url,note){
  const item=document.createElement("li");
  const button=document.createElement("button");
  button.type="button";button.textContent=label;button.onclick=()=>openGitHub(url);
  const detail=document.createElement("small");detail.textContent=note||"";
  item.append(button,detail);
  return item;
}
function updateList(element,items,emptyMessage){
  element.replaceChildren(...items);
  if(!items.length){const line=document.createElement("li");line.textContent=emptyMessage;element.append(line);}
}
function renderActivity(event){
  const name=event.repo?.name;
  if(!name)return null;
  const url=repoUrl(name);
  const type=event.type;
  const payload=event.payload||{};
  const shortDate=event.created_at?new Date(event.created_at).toLocaleDateString("ja-JP"):"";
  if(type==="PushEvent"){
    const target=/^[a-f0-9]{7,64}$/i.test(payload.head||"")?url+"/commit/"+payload.head:url+"/commits";
    return actionItem(name+"にプッシュ",target,shortDate);
  }
  if(type==="PullRequestEvent"||type==="IssuesEvent"){
    const pr=type==="PullRequestEvent";
    const entry=pr?payload.pull_request:payload.issue;
    const number=entry?.number||payload.number;
    const target=url+(pr?"/pulls":"/issues");
    const direct=Number.isInteger(number)?url+(pr?"/pull/":"/issues/")+number:target;
    return actionItem((pr?"PR":"Issue")+(number?" #"+number:"")+" "+(entry?.title||name),direct,shortDate);
  }
  const labels={CreateEvent:"作成",ReleaseEvent:"リリース",ForkEvent:"フォーク",WatchEvent:"スター"};
  return labels[type]?actionItem(name+" · "+labels[type],type==="ReleaseEvent"?url+"/releases":url,shortDate):null;
}
async function refreshProfile(account){
  const current=++revision;
  if(!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(account)){
    profileButton.hidden=true;
    updateList(repositoryList,[],"—");updateList(activityList,[],"—");
    toolStatus.textContent="GitHubのユーザー名を入力してください。";return;
  }
  const saved=readProfile();
  const token=String(saved.user||"").toLowerCase()===account.toLowerCase()?saved.token:null;
  const user=encodeURIComponent(account);
  profileButton.hidden=true;
  repositoryList.replaceChildren();activityList.replaceChildren();
  toolStatus.textContent="公開情報を取得しています…";
  const [profile,repos,events]=await Promise.allSettled([
    githubRequest("users/"+user,token),
    githubRequest("users/"+user+"/repos?sort=pushed&per_page=8",token),
    githubRequest("users/"+user+"/events/public?per_page=30",token),
  ]);
  if(current!==revision)return;
  if(profile.status==="rejected"){toolStatus.textContent="プロフィールを取得できませんでした。ユーザー名か接続を確認してください。";return;}
  const data=profile.value;
  localStorage.setItem(profileKey,JSON.stringify({user:data.login,token:token||""}));
  profileButton.onclick=()=>openGitHub("https://github.com/"+encodeURIComponent(data.login));
  profileButton.hidden=false;
  toolStatus.textContent="@"+data.login+" · 公開リポジトリ "+data.public_repos+"件 · フォロワー "+data.followers+"人";
  updateList(repositoryList,repos.status==="fulfilled"?repos.value.map(repo=>actionItem(
    repo.name,repoUrl(repo.full_name),[repo.language,"★ "+repo.stargazers_count].filter(Boolean).join(" · ")
  )):[],repos.status==="fulfilled"?"公開リポジトリはありません。":"リポジトリを取得できませんでした。");
  updateList(activityList,events.status==="fulfilled"?events.value.map(renderActivity).filter(Boolean).slice(0,8):[],
    events.status==="fulfilled"?"最近の公開アクティビティはありません。":"アクティビティを取得できませんでした。");
}
profileForm.onsubmit=event=>{event.preventDefault();refreshProfile(accountInput.value.trim());};
window.dualdockContentReady(toolThemeReady,toolsApi.event.listen("tool-widget-opened",()=>{
  accountInput.value=readProfile().user||"";
  refreshProfile(accountInput.value);
}));
