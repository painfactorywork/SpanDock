"use strict";
window.DDSettingsTransfer=(()=>{
  const format="dualdock-settings";
  const lists=["dd.app-order.v1","dd.secondary-order.v1","dd.quick-order.v1"];
  const aiKey="dd.ai-usage.v1",snsKey="dd.sns";
  const text=(value,max=2048)=>typeof value==="string"?value.slice(0,max):"";
  const number=value=>typeof value==="number"&&Number.isFinite(value)?value:null;
  const object=value=>value&&typeof value==="object"&&!Array.isArray(value);
  const list=(value,convert)=>(Array.isArray(value)?value:[]).slice(0,500).map(convert).filter(Boolean);
  const strings=value=>list(value,item=>text(item));
  const read=(store,key)=>{
    try{return JSON.parse(store.getItem(key));}catch{return null;}
  };
  function cleanUrl(value,allowHttp=false){
    try{
      const url=new URL(text(value));
      if(url.protocol!=="https:"&&!(allowHttp&&url.protocol==="http:"))return "";
      url.username=url.password=url.search=url.hash="";
      return url.href;
    }catch{return "";}
  }
  function app(value){
    const name=text(value?.name,160),raw=text(value?.path);
    const path=/^https?:\/\//i.test(raw)?cleanUrl(raw,true):raw;
    return name&&path?{name,path,...(value.icon&&typeof value.icon==="string"?{icon:text(value.icon,32)}:{})}:null;
  }
  function aiItem(value){
    const id=text(value?.id,120),name=text(value?.name,80),provider=text(value?.provider,40),scope=text(value?.scope,40);
    if(!id||!name||!provider||!scope||!["auto","manual"].includes(value.mode))return null;
    const item={id,name,provider,scope,mode:value.mode,unit:text(value.unit,20),url:cleanUrl(value.url)};
    if(value.mode==="manual")Object.assign(item,{used:number(value.used),limit:number(value.limit),reset_at:text(value.reset_at,40),updated_at:text(value.updated_at,40)});
    return item;
  }
  function snsAccount(value){
    const id=text(value?.id,200),platform=value?.platform;
    if(!id||!["x","instagram","youtube"].includes(platform))return null;
    const account={id,platform};
    if(["x_bearer","x_oauth","instagram_login","facebook_login"].includes(value.auth_kind))account.auth_kind=value.auth_kind;
    if(platform==="instagram"&&/^\d{1,32}$/.test(value.ig_user_id||""))account.ig_user_id=String(value.ig_user_id);
    return account;
  }
  function widgetSettings(values){
    const result={};
    if(!object(values))return result;
    const city=values.city;
    if(text(city?.name,100)&&Number.isFinite(city.lat)&&Math.abs(city.lat)<=90&&Number.isFinite(city.lon)&&Math.abs(city.lon)<=180){
      result.city={name:text(city.name,100),lat:city.lat,lon:city.lon};
    }
    if(typeof values.timezone==="string"){
      try{new Intl.DateTimeFormat("ja-JP",{timeZone:values.timezone});result.timezone=values.timezone;}catch{}
    }
    if(["chatgpt","gemini","grok","perplexity"].includes(values.searchAi))result.searchAi=values.searchAi;
    if(Array.isArray(values.statusServices))result.statusServices=list(values.statusServices,item=>{
      const name=text(item?.name,100),url=cleanUrl(item?.url);
      return name&&url?{name,url}:null;
    });
    if(object(values.nas)){
      const url=cleanUrl(values.nas.url,true),path=text(values.nas.path);
      if(url||path)result.nas={...(url?{url}:{}),...(path?{path}:{})};
    }
    return result;
  }
  function make(dock,storage,aiItems){
    const apps=read(storage,"dd.apps");
    const order=Object.fromEntries(lists.map(key=>[key,strings(read(storage,key))]));
    return {format,version:1,exportedAt:new Date().toISOString(),dock,
      apps:Array.isArray(apps)?list(apps,app):null,order,
      ai:list(aiItems,aiItem),sns:list(read(storage,snsKey),snsAccount),
      widgets:widgetSettings({city:read(storage,"dd.city"),timezone:storage.getItem("dd.extra-timezone"),
        searchAi:storage.getItem("dd.launcher.ai-provider"),statusServices:read(storage,"dd.ai"),nas:read(storage,"dd.ugreen-nas.v1")})};
  }
  function parse(raw,current){
    const file=JSON.parse(raw.replace(/^\uFEFF/,""));
    if(file?.format!==format||file.version!==1||!object(file.dock)||
      !Array.isArray(file.ai)||!Array.isArray(file.sns)||(!Array.isArray(file.apps)&&file.apps!==null)||!object(file.order)){
      throw Error("対応するSpanDock設定ファイルを選んでください。");
    }
    const dock={...current};
    for(const key of Object.keys(current)){
      if(!Object.hasOwn(file.dock,key))continue;
      const value=file.dock[key],original=current[key];
      if(Array.isArray(original)?Array.isArray(value):original===null?value===null||["string","number"].includes(typeof value):
        value===null?["corner_radius","center_widget","center_control"].includes(key):typeof original===typeof value){
        dock[key]=value;
      }
    }
    return {dock,apps:file.apps===null?null:list(file.apps,app),
      order:Object.fromEntries(lists.map(key=>[key,strings(file.order[key])])),
      ai:list(file.ai,aiItem),sns:list(file.sns,snsAccount),widgets:widgetSettings(file.widgets)};
  }
  function updates(file,storage){
    const accounts=read(storage,snsKey);
    const merged=Array.isArray(accounts)?accounts.slice():[];
    const accountKey=account=>account.platform+"\n"+(account.platform==="youtube"?account.id:String(account.id).replace(/^@/,"").toLowerCase());
    const existing=new Set(merged.filter(Boolean).map(accountKey));
    for(const account of file.sns){
      const key=accountKey(account);
      if(existing.has(key))continue;
      merged.push({...account,key:"",requires_reauth:true});
      existing.add(key);
    }
    const values=new Map([
      ["dd.apps",file.apps===null?null:JSON.stringify(file.apps)],
      [aiKey,JSON.stringify(file.ai)],
      [aiKey+".providers-v2","1"],
      [snsKey,JSON.stringify(merged)],
      ...lists.map(key=>[key,JSON.stringify(file.order[key])]),
    ]);
    const fields={city:"dd.city",timezone:"dd.extra-timezone",searchAi:"dd.launcher.ai-provider",statusServices:"dd.ai",nas:"dd.ugreen-nas.v1"};
    for(const [field,value] of Object.entries(file.widgets)){
      values.set(fields[field],typeof value==="string"?value:JSON.stringify(value));
    }
    return values;
  }
  return {make,parse,updates};
})();
