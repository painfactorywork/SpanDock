const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {runInNewContext}=require("node:vm");
const assert=require("node:assert/strict");
const test=require("node:test");

function setup(){
  const storage=new Map();
  const localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
  let social=[], automatic=[];
  const calls=[];
  const settings={notify_sns:true,notify_ai:true,notify_ai_threshold:20};
  const window={DDSns:{snapshot:()=>social,meta:{x:{label:"X",unit:"フォロワー"}}}};
  for(const file of ["ai-usage-model.js","notifications-data.js"]){
    runInNewContext(readFileSync(join(__dirname,"../src",file),"utf8"),{window,localStorage});
  }
  const api=window.DDNotifications;
  const start=()=>api.install(async(command,args)=>{
    if(command==="get_ai_usage")return automatic;
    calls.push({command,args});
  },()=>settings);
  return {api,start,settings,calls,defaults:window.DDUsage.defaults(),
    setSocial:rows=>{social=rows;},setAi:rows=>{automatic=rows;}};
}

test("SNS notifications start with a baseline and count each fresh change once",()=>{
  const {api,start,settings,setSocial}=setup();
  let watcher=start();
  const row={platform:"x",id:"sample",count:100,updatedAt:"2026-01-01T12:00:00Z"};
  setSocial([row]);watcher.sns();
  assert.equal(api.history().length,0);
  watcher=start();
  setSocial([{...row,count:104,error:"通信エラー",updatedAt:"2026-01-01T12:15:00Z"}]);
  watcher.sns();
  assert.equal(api.history().length,0);
  setSocial([{...row,count:104,updatedAt:"2026-01-01T12:30:00Z"}]);
  watcher.sns();
  watcher.sns();
  assert.match(api.history()[0].body,/\+4（現在 104）/);
  assert.equal(api.history().length,1);
  setSocial([{...row,count:102,updatedAt:"2026-01-01T12:45:00Z"}]);
  watcher.sns();
  assert.match(api.history()[0].body,/−2（現在 102）/);
  settings.notify_sns=false;
  watcher.configChanged({notify_sns:true},settings);
  setSocial([{...row,count:105,updatedAt:"2026-01-01T13:00:00Z"}]);
  watcher.sns();
  settings.notify_sns=true;
  watcher.sns();
  assert.equal(api.history().length,2);
});

test("AI notifications ignore stale samples and merge equivalent ChatGPT and Codex limits",async()=>{
  const {api,start,setAi,defaults,calls}=setup();
  let watcher=start();
  const now=Date.now();
  const usage={provider:"chatgpt",scope:"plan",used_percent:80,resets_at:Math.ceil((now+3600000)/1000)};
  const codex={...usage,provider:"codex",scope:"primary"};
  setAi([{...usage,observed_at:new Date(now-16*60000).toISOString()}]);
  await watcher.fetchAi(defaults);
  assert.equal(api.history().length,0);
  const observed_at=new Date(now).toISOString();
  setAi([{...usage,observed_at},{...codex,observed_at}]);
  await watcher.fetchAi(defaults);
  assert.equal(api.history().length,1);
  assert.match(api.history()[0].body,/残り 20％/);
  watcher=start();
  await watcher.fetchAi(defaults);
  assert.equal(api.history().length,1);
  assert.equal(calls.length,1);
});

test("an AI metric without a reset time can rearm after its balance recovers",async()=>{
  const {api,start,setAi,defaults}=setup();
  const watcher=start();
  const usage={provider:"gemini",scope:"plan",observed_at:new Date().toISOString()};
  for(const used_percent of [85,78,85,60,85]){
    setAi([{...usage,used_percent}]);
    await watcher.fetchAi(defaults);
  }
  assert.equal(api.history().length,2);
});
