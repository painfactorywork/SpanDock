const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=file=>fs.readFileSync(require.resolve('../'+file),'utf8');
test('polling skips hidden tiles and groups shared data without interrupting notifications',async()=>{
 const code=source('src/app.js');
 let now=0,visible=0,hidden=0,background=0;
 const document={hidden:false,addEventListener(){},getElementById:id=>({closest:()=>id==='hidden'})};
 const ctx={document,jobs:[],setInterval(){},Date:{now:()=>now}};
 vm.runInNewContext(code.slice(code.indexOf('function scheduleWidget'),code.indexOf('// Same application identifier')),ctx);
 const task=()=>visible++;
 ctx.scheduleWidget('one',task,1000);ctx.scheduleWidget('two',task,1000);
 ctx.scheduleWidget('hidden',()=>hidden++,1000);
 ctx.scheduleWidget('notify',()=>background++,1000,()=>true);
 now=1000;ctx.pollWidgets();await new Promise(setImmediate);
 assert.deepEqual([visible,hidden,background],[1,0,1]);
 document.hidden=true;now=2000;ctx.pollWidgets();await new Promise(setImmediate);
 assert.deepEqual([visible,hidden,background],[1,0,2]);
 document.hidden=false;ctx.pollWidgets();await new Promise(setImmediate);assert.equal(visible,2);
});
test('GPU override keeps existing service profiles and controls acceleration',()=>{
 const code=source('bridge/widevine-player/main.cjs');
 for(const service of ['netflix','hulu','u-next','apple-tv','spotify']){
  for(const mode of ['auto','software','hardware']){
   const flags=[];
   const ctx={service,process:{platform:'win32',env:{SPANDOCK_VIDEO_GPU:mode}},
    app:{commandLine:{appendSwitch:f=>flags.push(f)},disableHardwareAcceleration:()=>flags.push('off')}};
   vm.runInNewContext(code.slice(code.indexOf('const gpuProfile'),code.indexOf('const profile =')),ctx);
   const soft=mode==='software'||(mode==='auto'&&['apple-tv','spotify'].includes(service));
   assert.deepEqual(flags,soft?['disable-gpu','disable-accelerated-video-decode','off']:[]);
  }
 }
});
test('automatic update failures retry after 15 minutes and a success waits six hours',async()=>{
 let now=1e9,check,stored,count=0;
 const ctx={window:{__TAURI__:{core:{invoke:async()=>{if(++count===1)throw Error('offline')}}}},
 document:{getElementById:()=>null},Date:{now:()=>now},localStorage:{getItem:()=>stored,setItem:(_,v)=>stored=v},
 console:{warn(){}},setInterval:fn=>check=fn,setTimeout(){}};
 vm.runInNewContext(source('src/updates.js'),ctx);
 await check();now+=60000;await check();assert.equal(count,1);
 now+=14*60000;await check();assert.equal(count,2);
 now+=3600000;await check();assert.equal(count,2);
 now+=5*3600000;await check();assert.equal(count,3);
});
