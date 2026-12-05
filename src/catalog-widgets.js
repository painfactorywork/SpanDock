"use strict";
window.installCatalogWidgets = function({invoke, records, tiles, widgetEnabled, scheduleWidget}) {
  const services = {
    "x-deepseek-balance":"deepseek", "x-gmail":"gmail", "x-resend":"resend",
    "x-supabase":"supabase", "x-plausible":"plausible", "x-search-console":"search-console",
    "x-datafast-chart":"datafast", "x-dub":"dub", "x-linear":"linear", "x-tiktok":"tiktok",
    "x-github":"github", "x-github-overview":"github", "x-github-activity":"github-events",
    "x-stock-chart":"alphavantage", "x-stock-watchlist":"alphavantage",
  };
  const payments = {
    "x-polar":"polar", "x-polar-chart":"polar", "x-stripe":"stripe", "x-stripe-chart":"stripe",
    "x-dodo-payments":"dodo", "x-dodo-chart":"dodo", "x-shopify":"shopify", "x-shopify-chart":"shopify",
    "x-lemon-squeezy":"lemon", "x-lemon-squeezy-chart":"lemon",
    "x-paddle":"paddle", "x-paddle-chart":"paddle", "x-gumroad":"gumroad", "x-gumroad-chart":"gumroad",
  };
  const accountLabels = {
    "github":"GitHubユーザー名", "github-events":"GitHubユーザー名",
    "plausible":"Plausibleのサイトドメイン", "search-console":"Search ConsoleのプロパティURLまたは sc-domain:…",
    "shopify":"ストアのホスト名（店舗名.myshopify.com）",
    "alphavantage":"銘柄コード（ウォッチリストはカンマ区切り、最大5銘柄）",
  };
  const destinations = {
    "x-whatsapp":"https://web.whatsapp.com/", "x-leetcode-stats":"https://leetcode.com/",
    "x-gmail":"https://mail.google.com/", "x-linear":"https://linear.app/",
  };
  const connectionNames = {
    deepseek:"DEEPSEEK_API_KEY", stripe:"STRIPE_API_KEY", polar:"POLAR_ACCESS_TOKEN",
    dodo:"DODO_PAYMENTS_API_KEY", paddle:"PADDLE_API_KEY", lemon:"LEMON_SQUEEZY_API_KEY",
    gumroad:"GUMROAD_ACCESS_TOKEN", shopify:"SHOPIFY_ACCESS_TOKEN", gmail:"GMAIL_ACCESS_TOKEN",
    resend:"RESEND_API_KEY", supabase:"SUPABASE_ACCESS_TOKEN", plausible:"PLAUSIBLE_API_KEY",
    alphavantage:"ALPHA_VANTAGE_API_KEY", datafast:"DATAFAST_API_KEY", dub:"DUB_API_KEY",
    linear:"LINEAR_API_KEY", tiktok:"TIKTOK_ACCESS_TOKEN", "search-console":"SEARCH_CONSOLE_ACCESS_TOKEN",
  };
  const cache = new Map(), detail = new Map(), pending = new Map();
  const ja = new Intl.NumberFormat("ja-JP",{maximumFractionDigits:2});
  const count = value => ja.format(value);
  const number = value => (typeof value === "number" || (typeof value === "string" && value.trim())) && Number.isFinite(Number(value)) ? Number(value) : null;
  const from = (object, key) => Array.isArray(object?.[key]) ? object[key] : null;
  const sum = values => values.reduce((total,value)=>total+value,0);
  const accountKey = (r, service) => "dd.widget-account."+ (service==="github-events" ? "github" : service==="alphavantage" ? r.id : service);
  const localDate = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
  const day = new Date();
  const formatTime = seconds => seconds>=3600 ? Math.floor(seconds/3600)+"時間 "+Math.floor(seconds%3600/60)+"分" : Math.floor(seconds/60)+"分";

  function publish(r, summary, lines=[], series=[]) {
    const tile = tiles.get(r.id);
    if (!tile || !widgetEnabled(r.id)) return;
    tile.value.textContent = String(summary).slice(0,200);
    tile.tile.querySelector(".catalog-sparkline")?.remove();
    detail.set(r.id, lines);
    if (series.length<2) return;
    const points=series.slice(-36), low=Math.min(...points), range=Math.max(...points)-low||1;
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("class","catalog-sparkline");svg.setAttribute("viewBox","0 0 84 14");svg.setAttribute("aria-hidden","true");
    const line=document.createElementNS(svg.namespaceURI,"polyline");
    line.setAttribute("points",points.map((value,i)=>[1+82*i/(points.length-1),13-12*(value-low)/range].join(",")).join(" "));
    svg.append(line);tile.tile.append(svg);
  }

  function showFeed(r, feed) {
    if (typeof feed?.value!=="string" && number(feed?.value)===null) throw new Error("フィードの value が無効です");
    const series=Array.isArray(feed.series)?feed.series.map(number).filter(value=>value!==null):[];
    const lines=Array.isArray(feed.items)?feed.items.slice(0,12).map(String):[];
    if (typeof feed.updated_at==="string") {
      const date=new Date(feed.updated_at);
      if(Number.isFinite(date.getTime()))lines.push("取得時刻 "+date.toLocaleString("ja-JP"));
    }
    publish(r, String(feed.value)+(typeof feed.unit==="string"?" "+feed.unit:""), lines, series);
  }

  function get(service, account="") {
    const key=service+"\n"+account, prior=cache.get(key);
    if(prior&&Date.now()-prior.at<300_000)return Promise.resolve(prior.value);
    if(pending.has(key))return pending.get(key);
    const dates=[localDate(new Date(Date.now()-33*864e5)),localDate(new Date(Date.now()-3*864e5))];
    const request=invoke("get_widget_service",{service,account,dates})
      .then(value=>{cache.set(key,{at:Date.now(),value});return value;})
      .finally(()=>pending.delete(key));
    pending.set(key,request);
    return request;
  }

  function currency(code) {
    if(!/^[A-Z]{3}$/.test(code||""))return null;
    try{return new Intl.NumberFormat("ja-JP",{style:"currency",currency:code});}catch{return null;}
  }
  function sale(amount, rawCode, date, minor=true) {
    const code=String(rawCode||"").toUpperCase(), format=currency(code), value=number(amount);
    if(!format||value===null)return null;
    return {code, value:minor?value/10**format.resolvedOptions().maximumFractionDigits:value,
      date:typeof date==="number"?date*1000:Date.parse(date)};
  }
  function sales(service,data) {
    const result = {
      stripe:()=>from(data,"data")?.filter(row=>row.paid&&row.captured&&!row.disputed).map(row=>sale((number(row.amount_captured)??row.amount)-(number(row.amount_refunded)??0),row.currency,row.created)),
      polar:()=>from(data,"items")?.filter(row=>row.paid===true).map(row=>sale(row.total_amount-(number(row.refunded_amount)??0),row.currency,row.created_at)),
      dodo:()=>from(data,"items")?.filter(row=>row.status==="succeeded").map(row=>sale(row.total_amount,row.currency,row.created_at)),
      paddle:()=>from(data,"data")?.filter(row=>row.status==="completed").map(row=>sale(row.details?.totals?.total,row.currency_code,row.billed_at||row.created_at)),
      lemon:()=>from(data,"data")?.map(row=>row.attributes).filter(row=>row?.status==="paid").map(row=>sale(row.total,row.currency,row.created_at)),
      gumroad:()=>from(data,"sales")?.filter(row=>!row.refunded&&!row.disputed).map(row=>sale(row.price,row.currency,row.created_at)),
      shopify:()=>data.data?.orders?.nodes?.map(row=>sale(row.currentTotalPriceSet?.shopMoney?.amount,row.currentTotalPriceSet?.shopMoney?.currencyCode,row.createdAt,false)),
    }[service]();
    if(!Array.isArray(result))throw new Error("取引データ形式を確認してください");
    return result.filter(Boolean);
  }
  function revenue(r, rows, label) {
    const totals = new Map();
    for (const row of rows) totals.set(row.code,(totals.get(row.code)||0)+row.value);
    const lines = [label,...Array.from(totals,([code,value])=>code+" "+currency(code).format(value))];
    const chartCode = totals.keys().next().value;
    const byDate = new Map();
    for(const row of rows) {
      if(row.code!==chartCode||!Number.isFinite(row.date))continue;
      const key=localDate(new Date(row.date));
      byDate.set(key,(byDate.get(key)||0)+row.value);
    }
    const values = [...byDate.keys()].sort().map(key=>byDate.get(key));
    if(totals.size>1&&r.id.endsWith("-chart"))lines.push("グラフ通貨 "+chartCode);
    publish(r,totals.size===0?"対象取引なし":totals.size===1?lines[1]:totals.size+" 通貨",lines,r.id.endsWith("-chart")?values:[]);
  }

  function summary(r, service, data) {
    if (payments[r.id]) {
      const gross = ["dodo","paddle","lemon","gumroad"].includes(service);
      return revenue(r,sales(service,data),gross?"直近の支払額・返金の完全反映なし":"直近の支払額・手数料控除前");
    }
    if (service==="deepseek") {
      const balances=from(data,"balance_infos")?.filter(row=>number(row.total_balance)!==null);
      if(!balances)throw new Error("残高の応答形式が異なります");
      const formatted=balances.map(row=>row.currency+" "+count(number(row.total_balance)));
      return publish(r,formatted.join(" · ")||"残高データなし",formatted);
    }
    if (service==="github") {
      if(typeof data.login!=="string")throw new Error("GitHubユーザーを取得できません");
      return publish(r,r.id.endsWith("-overview")?count(data.public_repos)+" リポジトリ":"@"+data.login,
        [count(data.public_repos)+" 公開リポジトリ",count(data.followers)+" フォロワー"]);
    }
    if (service==="github-events") {
      if(!Array.isArray(data))throw new Error("公開アクティビティを取得できません");
      const recent=data.filter(event=>Date.now()-Date.parse(event.created_at)<7*864e5);
      return publish(r,recent.length+" 件 / 公開7日",recent.slice(0,8).map(event=>event.type+" · "+(event.repo?.name||"")));
    }
    if (service==="alphavantage") {
      const series=data["Time Series (Daily)"];
      const dates=Object.keys(series||{}).sort().slice(-30);
      const values=dates.map(date=>number(series[date]["4. close"])).filter(value=>value!==null);
      if(!values.length)throw new Error("終値を取得できません。銘柄・API上限を確認してください。");
      return {value:values.at(-1), date:dates.at(-1), values};
    }
    if (service==="gmail" && number(data.messagesUnread)!==null) return publish(r,count(data.messagesUnread)+" 件未読",["受信トレイ"]);
    if (service==="plausible" && number(data.results?.[0]?.metrics?.[0])!==null) {
      const [visitors, pages]=data.results[0].metrics;
      return publish(r,count(visitors)+" 人 / 30日",[count(pages)+" ページビュー"]);
    }
    if (service==="search-console" && Array.isArray(data.rows||[])) {
      const rows=data.rows||[];
      const values=rows.map(row=>number(row.clicks)).filter(value=>value!==null);
      return publish(r,count(sum(values))+" クリック / 31日",[count(sum(rows.map(row=>number(row.impressions)||0)))+" 表示"],values);
    }
    if (service==="datafast" && number(data.totals?.visitors)!==null) {
      const points=Array.isArray(data.data)?data.data:Array.isArray(data.timeseries)?data.timeseries:[];
      return publish(r,count(data.totals.visitors)+" 人 / 30日",[],points.map(row=>number(row.visitors)).filter(value=>value!==null));
    }
    if (service==="dub" && number(data.clicks)!==null) return publish(r,count(data.clicks)+" クリック / 30日");
    if (service==="resend" && Array.isArray(data.data)) {
      const totals = new Map();
      for (const item of data.data) if(item.last_event)totals.set(item.last_event,(totals.get(item.last_event)||0)+1);
      return publish(r,data.data.length+" 件 / 直近送信",[...totals].map(([state,total])=>state+" "+total));
    }
    if (service==="linear" && Array.isArray(data.data?.viewer?.assignedIssues?.nodes)) {
      const issues=data.data.viewer.assignedIssues;
      return publish(r,issues.nodes.length+(issues.pageInfo?.hasNextPage?"+":"")+" 件 / 担当中",issues.nodes.map(item=>item.identifier+" "+item.title));
    }
    if (service==="supabase" && Array.isArray(data)) return publish(r,data.length+" プロジェクト",data.slice(0,8).map(item=>item.name+" · "+item.status));
    if (service==="tiktok" && number(data.data?.user?.follower_count)!==null) {
      const profile=data.data.user;
      return publish(r,count(profile.follower_count)+" フォロワー",[profile.display_name,count(profile.likes_count)+" いいね"]);
    }
    throw new Error("接続先の応答形式を確認してください");
  }

  async function connected(r) {
    const feed=await invoke("get_widget_feed",{id:r.id});
    if(feed)return showFeed(r,feed);
    if(r.id==="x-total-revenue"){
      const configured=[...new Set(Object.values(payments))].map(service=>[service,localStorage.getItem(accountKey(r,service))||""]);
      const results=await Promise.allSettled(configured.map(async ([service,account])=>{
        const response=await get(service,account);
        return response?sales(service,response):null;
      }));
      const available=results.filter(item=>item.status==="fulfilled"&&item.value!==null);
      if(!available.length){
        if(results.some(item=>item.status==="rejected"))throw new Error("決済サービスから取得できません");
        return publish(r,"決済サービス未接続");
      }
      return revenue(r,available.flatMap(item=>item.value),"取得済み "+available.length+" サービスの直近取引（通貨別・重複照合なし）");
    }
    const service=payments[r.id]||services[r.id];
    if(!service)return publish(r,"フィード未接続");
    const account=localStorage.getItem(accountKey(r,service))||"";
    if(service==="alphavantage"){
      const symbols=[...new Set(account.toUpperCase().split(",").map(value=>value.trim()).filter(value=>/^[A-Z0-9.^:-]{1,20}$/.test(value)))].slice(0,r.id==="x-stock-chart"?1:5);
      if(!symbols.length)return publish(r,"銘柄未設定");
      const quotes=[];
      for(const symbol of symbols){
        const data=await get(service,symbol);
        if(data)quotes.push({symbol,...summary(r,service,data)});
      }
      if(!quotes.length)return publish(r,"APIキー未設定");
      const formatted=quotes.map(quote=>quote.symbol+" "+count(quote.value));
      return publish(r,formatted.join(" · "),quotes.map((quote,i)=>formatted[i]+" · "+quote.date+" 終値"),r.id==="x-stock-chart"?quotes[0].values:[]);
    }
    const data=await get(service,account);
    if(!data)return publish(r,accountLabels[service]&&!account?"接続先未設定":"API認証未設定");
    return summary(r,service,data);
  }

  const activityKey="dd.screen-time.v1";
  let activity, lastSample=0, activityBusy=false;
  const activeIds=["x-day-timeline","x-screen-time"];
  async function sampleActivity() {
    const enabled=activeIds.filter(widgetEnabled);
    if(!enabled.length){lastSample=0;return;}
    if(activityBusy)return;
    activityBusy=true;
    try{
      const now=new Date(), date=localDate(now);
      if(activity?.date!==date){
        try{activity=JSON.parse(localStorage.getItem(activityKey));}catch{}
        if(activity?.date!==date)activity={date,seconds:0,hours:Array(24).fill(0),apps:{}};
        lastSample=0;
      }
      const elapsed=Math.min(8,Math.max(0,(+now-lastSample)/1000));
      const name=await invoke("sample_screen_time");
      if(lastSample&&name&&Date.now()-lastSample<15000){
        activity.seconds+=elapsed;activity.hours[now.getHours()]+=elapsed;
        const app=String(name).slice(0,100);
        if(Object.hasOwn(activity.apps,app))activity.apps[app]+=elapsed;
        else if(Object.keys(activity.apps).length<100)Object.defineProperty(activity.apps,app,{value:elapsed,writable:true,enumerable:true});
        localStorage.setItem(activityKey,JSON.stringify(activity));
      }
      lastSample=+now;
      const apps=Object.entries(activity.apps).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,time])=>name+" · "+formatTime(time));
      const hours=activity.hours.map((time,hour)=>[String(hour).padStart(2,"0")+":00",time]).filter(([,time])=>time>=60).map(([hour,time])=>hour+" · "+formatTime(time));
      for(const id of enabled)publish(records.find(r=>r.id===id),activity.seconds>0?formatTime(activity.seconds):"計測中",id==="x-screen-time"?apps:hours.slice(-12),id==="x-day-timeline"&&activity.seconds?activity.hours:[]);
    } catch {
      for(const id of enabled)publish(records.find(r=>r.id===id),"計測できません");
    } finally {activityBusy=false;}
  }

  const files=new Map();
  async function desktop(r) {
    if(activeIds.includes(r.id))return sampleActivity();
    if(r.id==="x-do-not-disturb"){
      const status=await invoke("notification_availability");
      return publish(r,status===5?"通知を受け付け中":status===6?"静かな時間":status===1?"離席中":"通知を制限中",["Windowsの通知可否"]);
    }
    const recent=r.id==="x-recently-opened";
    const results=await invoke("list_widget_files",{kind:recent?"recent":"wallpaper",folder:recent?null:localStorage.getItem("dd.wallpaper-folder")});
    files.set(r.id,results);
    publish(r,results.length?recent?results[0].name:results.length+" 枚":"項目なし");
  }

  async function refresh(r) {
    if(!widgetEnabled(r.id))return;
    try{await (r.type==="connected"?connected(r):desktop(r));}
    catch(error){publish(r,"取得できません",[String(error).slice(0,180)]);}
  }
  const catalog=records.filter(r=>r.type==="desktop-data"||r.type==="connected");
  for(const r of catalog){
    scheduleWidget(r.id,()=>refresh(r),activeIds.includes(r.id)?5000:r.type==="desktop-data"?30000:300000);
  }
  const refreshEnabled=()=>{for(const r of catalog)if(widgetEnabled(r.id))refresh(r);};
  function explain(r) {
    const service=payments[r.id]||services[r.id], key=connectionNames[service];
    const feed="%APPDATA%\\com.dualdock.app\\widget-feeds\\"+r.id+".json";
    alert((key?"API トークンは起動時の環境変数 "+key+" に設定します。\n\n":"")
      +"ローカルJSONフィード: "+feed+"\n例: "+JSON.stringify({value:32,unit:"件",series:[20,26,32],updated_at:day.toISOString()}));
  }
  function menu(r) {
    if(!catalog.includes(r))return [];
    const actions=[];
    if(r.type==="connected"){
      const service=payments[r.id]||services[r.id];
      if(accountLabels[service])actions.push(["接続先を設定",async()=>{
        const key=accountKey(r,service);
        const value=await window.ddPrompt(accountLabels[service],localStorage.getItem(key)||"");
        if(value!==null&&value!==undefined){localStorage.setItem(key,value.trim());await refresh(r);}
      }]);
      actions.push(["接続方法を表示",()=>explain(r)]);
      if(destinations[r.id])actions.push([r.title+" を開く",()=>invoke("launch_app",{path:destinations[r.id]})]);
    }
    if(r.id==="x-do-not-disturb")actions.push(["Windowsの通知設定",()=>invoke("launch_app",{path:"ms-settings:notifications"})]);
    if(r.id==="x-wallpaper-gallery")actions.push(["壁紙フォルダーを指定",async()=>{
      const value=await window.ddPrompt("壁紙フォルダーの絶対パス（空欄でWindows標準）",localStorage.getItem("dd.wallpaper-folder")||"");
      if(value!==null&&value!==undefined){localStorage.setItem("dd.wallpaper-folder",value.trim());await refresh(r);}
    }]);
    for(const item of (files.get(r.id)||[]).slice(0,12)){
      actions.push([item.name.slice(0,80),()=>invoke(r.id==="x-wallpaper-gallery"?"set_widget_wallpaper":"launch_app",{path:item.path})]);
    }
    const lines=detail.get(r.id);
    if(lines?.length)actions.push(["詳細を表示",()=>alert(lines.join("\n"))]);
    actions.push(["データを更新",async()=>{cache.clear();await refresh(r);}]);
    return actions;
  }
  refreshEnabled();
  return {menu,refresh:refreshEnabled};
};
