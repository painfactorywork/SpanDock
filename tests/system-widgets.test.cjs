const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
test('system widgets show real units and distinguish missing Bluetooth batteries from zero',async()=>{
 function element(){return {textContent:'',handlers:{},style:{setProperty(){}},classList:{add(){}},append(child){this.bar=child;},querySelector(selector){return selector==='.extra-value'?this.value:this.bar;},addEventListener(name,handler){this.handlers[name]=handler;},value:{textContent:''}};}
 const records=[['x-top-cpu','sysproc'],['x-top-ram','sysproc'],['x-audio-output','audio'],['x-microphone','audio'],['x-now-playing','media'],['x-bluetooth','bluetooth']].map(([id,type])=>({id,type,status:'extra'}));
 const tiles=new Map(records.map(r=>[r.id,element()])),calls=[];
 const level={textContent:''},sound=element();sound.setAttribute=()=>{};
 sound.querySelector=selector=>selector==='.qs-volume'?level:null;
 const window={DD_CATALOG:records};const document={getElementById:id=>tiles.get(id),createElement:element,querySelector:selector=>selector.includes('"sound"')?sound:null};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/system-widgets.js'),'utf8'),{window,document,Date,Promise,Set,Map,Math,Number,String,structuredClone});
 const invoke=async(name,args)=>{calls.push([name,args]);if(name==='get_top_processes')return {cpu:[{name:'App',cpu:25,memory:104857600}],ram:[{name:'App',cpu:25,memory:104857600}]};if(name==='get_audio_snapshot')return {volume:60,muted:false,microphone_volume:50,microphone_muted:true};if(name==='adjust_audio_volume')return 65;if(name==='get_radio_snapshot')return {wifi:true,bluetooth:true};if(name==='get_media_snapshot')return {title:'Track',artist:'Artist',playing:true,position:15,duration:60};if(name==='get_bluetooth_devices')return [{name:'Headphones',battery:0},{name:'Mouse',battery:null}];};
 const widgets=window.installSystemWidgets({invoke,widgetEnabled:id=>tiles.has(id),scheduleWidget(){},getSettings:()=>({}),applySettings(){}});
 await new Promise(setImmediate);await widgets.refresh();
 assert.match(tiles.get('x-top-ram').value.textContent,/100 MB/);
 assert.match(tiles.get('x-bluetooth').value.textContent,/Headphones · 0%/);
 assert.match(tiles.get('x-bluetooth').value.textContent,/Mouse · 残量取得不可/);
 assert.match(tiles.get('x-now-playing').value.textContent,/Track.*Artist/);
 assert.ok(calls.every(([name])=>name.startsWith('get_')),'initial rendering must not change system state');
 const menu=widgets.menu(records.find(r=>r.id==='x-audio-output'));await menu[1][1]();
 assert.ok(calls.some(([name,args])=>name==='audio_control'&&args.action==='up'&&args.microphone===false));
 let prevented=false,stopped=false;
 sound.handlers.wheel({deltaY:-24,deltaX:0,deltaMode:0,preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});
 await new Promise(setImmediate);
 assert(prevented&&stopped);
 assert.ok(calls.some(([name,args])=>name==='adjust_audio_volume'&&args.steps===1&&!args.microphone));
 assert.match(tiles.get('x-audio-output').value.textContent,/65%/);
 assert.equal(level.textContent,'65%');
 const bluetooth=await widgets.quickMenu('bluetooth');
 assert(bluetooth.some(([label])=>label==='Headphones · 0%'));
 assert(bluetooth.some(([label])=>label==='Mouse · 残量取得不可'));
 const wifi=await widgets.quickMenu('network-wifi');
 assert.equal(wifi[0][0],'Wi-Fi をオフにする');
});

test('music widgets send controls only to their own service', async () => {
 const services = ['youtube-music', 'spotify', 'apple-music', 'amazon-music'];
 const records = services.map(service => ({id:'x-'+service,title:service,type:'media',status:'extra'}));
 const values = new Map(records.map(record => [record.id, {textContent:''}]));
 const element = () => ({
  children:[],handlers:{},dataset:{},
  append(...children){this.children.push(...children);},
  addEventListener(name,handler){this.handlers[name]=handler;},
  setAttribute(){},removeAttribute(){},
 });
 const tiles = new Map(records.map(({id}) => [id, {
  ...element(),
  querySelector: selector => selector === '.extra-value' ? values.get(id) : null,
  classList: {add(){}},
 }]));
 const calls = [];
 const window = {DD_CATALOG:records};
 const document = {
  querySelector: () => null,
  getElementById: id => tiles.get(id) || null,
  createElement:element,
 };
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/system-widgets.js'),'utf8'), {window,document,
  setTimeout(fn){pendingHover=fn;return 1;},clearTimeout(){pendingHover=null;}});
 let pendingHover=null;
 const widgets = window.installSystemWidgets({
  invoke: async (name, args) => {
   calls.push([name,args]);
   if (name === 'get_media_snapshot' && args.provider !== 'amazon-music') {
    return {title:args.provider,artist:'Artist',playing:true,duration:0,thumbnail:'data:image/png;base64,test',
      controls:{previous:true,toggle:true,stop:true,next:true}};
   }
   return null;
  },
  widgetEnabled: id => values.has(id),
  scheduleWidget(){},
  openMiniBrowser: (tile,address) => calls.push(['open_mini_browser',{tile,address}]),
 });
 await new Promise(setImmediate);
 for (const [i, service] of services.slice(0,3).entries()) {
  assert.match(values.get(records[i].id).textContent, new RegExp(service));
  await widgets.primary(records[i])();
  const next = widgets.menu(records[i]).find(([label]) => label === '次の曲');
  await next[1]();
  const [artwork,buttons] = tiles.get(records[i].id).children;
  assert.equal(artwork.children[0].src,'data:image/png;base64,test');
  assert.equal(buttons.children[1].title,'一時停止');
  assert.equal(buttons.children[2].disabled,false);
  buttons.children[2].handlers.click({stopPropagation(){}});
  await new Promise(setImmediate);
  assert.ok(calls.some(([name,args]) => name === 'media_control' && args.provider === service && args.action === 'toggle'));
  assert.ok(calls.some(([name,args]) => name === 'media_control' && args.provider === service && args.action === 'next'));
  assert.ok(calls.some(([name,args]) => name === 'media_control' && args.provider === service && args.action === 'stop'));
 }
 assert.match(values.get('x-amazon-music').textContent, /プレーヤーを開く/);
 const amazon = tiles.get('x-amazon-music').handlers;
 amazon.pointerenter();
 amazon.pointerleave();
 assert.equal(pendingHover,null);
 tiles.get('x-spotify').handlers.pointerenter();
 assert.equal(pendingHover,null);
 amazon.pointerenter();
 pendingHover();
 pendingHover=null;
 amazon.pointerenter();
 assert.equal(pendingHover,null);
 assert.deepEqual(calls.filter(([name,args])=>name==='open_mini_browser' && args.preload).map(([,args])=>args.address),['https://music.amazon.co.jp/']);
 await widgets.primary(records[3])();
 assert.ok(calls.some(([name,args]) => name === 'open_mini_browser' && args.address === 'https://music.amazon.co.jp/'));
 assert.ok(!calls.some(([name,args]) => name === 'media_control' && args.provider === 'amazon-music'));
});
