const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
test('macOS widget anchors use the visible rectangle on both WebKit zoom behaviors',()=>{
 const source=fs.readFileSync(require.resolve('../src/magnify.js'),'utf8');
 for(const [probeWidth,reported,expectedScale] of [[10,40,1.5],[20,60,1]]){
  const window={__DD_MACOS:true,CSS:{supports:()=>true}};
  const probe={style:{},getBoundingClientRect:()=>({width:probeWidth}),remove(){}};
  const document={createElement:()=>probe,body:{append(){}}};
  const DOMRect=class{constructor(x,y,width,height){Object.assign(this,{x,y,width,height});}};
  vm.runInNewContext(source,{window,document,DOMRect,getComputedStyle:()=>({zoom:'1.5'})});
  const rect={x:reported,y:10,width:reported,height:20};
  const widget={getBoundingClientRect:()=>rect,closest:()=>widget};
  const anchor=window.dockVisualRect(widget);
  assert.equal(anchor.x,reported*expectedScale);
  assert.equal(anchor.width,60);
  assert.equal(anchor.height,20*expectedScale);
 }
});
test('magnification allocates native headroom, supports 3x, and releases it on leave',async()=>{
 const events={apps:{},dock:{},window:{}},style=new Map(),neighborStyle=new Map(),surface=new Map(),surfaceClasses=new Set();
 const makeButton=(left,properties)=>({closest:()=>null,offsetWidth:40,offsetLeft:left-80,style:{setProperty:(k,v)=>properties.set(k,v),removeProperty:k=>properties.delete(k)},getBoundingClientRect:()=>({left,right:left+40,top:10,bottom:50,width:40})});
 const button=makeButton(90,style),neighbor=makeButton(136,neighborStyle);
 const apps={clientLeft:0,scrollLeft:0,contains:el=>el===button||el===neighbor,querySelectorAll:()=>[button,neighbor],getBoundingClientRect:()=>({left:80,right:180}),addEventListener:(n,f)=>events.apps[n]=f};
 const dock={getBoundingClientRect:()=>({left:0,right:420}),style:{setProperty:(k,v)=>surface.set(k,v)},
  classList:{add:label=>surfaceClasses.add(label),remove:label=>surfaceClasses.delete(label)},addEventListener:(n,f)=>events.dock[n]=f};
 const calls=[];
 const document={getElementById:id=>({apps,dock})[id],documentElement:{style:{setProperty(){}}}};
 const window={innerHeight:100,addEventListener:(name,handler)=>events.window[name]=handler};vm.runInNewContext(fs.readFileSync(require.resolve('../src/magnify.js'),'utf8'),{window,document,Math,Number,Promise,clearTimeout,setTimeout,requestAnimationFrame:f=>{f();return 1;},cancelAnimationFrame(){}});
 window.installMagnify(async(name,args)=>{calls.push([name,args]);return 144;},()=>({hover_magnify:true,hover_scale:3,hover_range:100,height:56}));
 const mouse={target:button,clientX:110,clientY:25,screenX:510,screenY:125};
 await new Promise(setImmediate);events.dock.mousemove(mouse);await new Promise(setImmediate);
 assert.equal(style.get('--app-scale'),'3.000');assert.equal(calls.at(-1)[1].expanded,true);assert.equal(calls.at(-1)[1].launcherLeft,90);
 assert.equal(calls.at(-1)[1].launcherRight,176);
 assert.equal(surface.has('--dock-hover-height'),false);
 assert.equal(surfaceClasses.has('dock-surface-follow'),false);
 const edge=110+parseFloat(style.get('--app-offset'))+20*Number(style.get('--app-scale'));
 const neighborEdge=156+parseFloat(neighborStyle.get('--app-offset'))-20*Number(neighborStyle.get('--app-scale'));
 assert(Math.abs(neighborEdge-edge-6)<0.01);
 events.dock.mouseleave();await new Promise(r=>setTimeout(r,130));await new Promise(setImmediate);assert.equal(calls.at(-1)[1].expanded,false);assert.equal(style.has('--app-scale'),false);
 assert.equal(surfaceClasses.has('dock-surface-follow'),false);
 const count=calls.length;
 events.dock.mousemove(mouse);await new Promise(setImmediate);
 assert.equal(calls.length,count);
 assert.equal(style.has('--app-scale'),false);
 events.dock.mousemove({...mouse,clientX:111,screenX:511});await new Promise(setImmediate);
 assert.equal(calls.at(-1)[1].expanded,true);
 events.window.blur();await new Promise(setImmediate);
 assert.equal(calls.at(-1)[1].expanded,false);assert.equal(style.has('--app-scale'),false);
});

test('a tall widget reserves room for its measured enlarged content',async()=>{
 const calls=[], events={}, styles=new Map();
 const tile={scrollHeight:68,closest:selector=>selector.includes("section")?tile:null,getBoundingClientRect:()=>({left:90,right:230,top:135,bottom:179,width:140,height:44}),
  classList:{contains:()=>false,add(){},remove(){}},
  style:{setProperty:(key,value)=>styles.set(key,value),removeProperty:key=>styles.delete(key)}};
 const apps={querySelectorAll:()=>[],getBoundingClientRect:()=>({left:0,right:80}),addEventListener(){}};
 const dock={getBoundingClientRect:()=>({left:0,right:420}),querySelectorAll:()=>[tile],
  addEventListener:(name,handler)=>events[name]=handler};
 const document={getElementById:id=>({apps,dock})[id],documentElement:{style:{setProperty(){}}}};
 const window={innerHeight:200,addEventListener(){}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/magnify.js'),'utf8'),{
  window,document,clearTimeout,setTimeout,requestAnimationFrame:()=>1,cancelAnimationFrame(){},
 });
 window.installMagnify(async(name,args)=>calls.push([name,args]),()=>({hover_magnify:true,hover_scale:1.6,height:72}));
 await new Promise(setImmediate);
 events.mousemove({target:tile,clientX:150,screenX:450,screenY:160});
 await new Promise(setImmediate);
 assert.equal(styles.get('--widget-scale'),1.6);
 assert.equal(calls.at(-1)[1].headroom,138);
});

test('a centered control zooms around the pointer without changing the lane layout',async()=>{
 const events={}, style=new Map(), classes=new Set();
 const center={getBoundingClientRect:()=>({left:140,right:260}),classList:{contains:name=>name==="dock-center"}};
 const tile={parentElement:center,scrollHeight:44,closest:selector=>selector.includes("section")?tile:null,
  getBoundingClientRect:()=>({left:180,right:220,top:130,bottom:174,width:40,height:44}),
  classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)},
  style:{setProperty:(key,value)=>style.set(key,value),removeProperty:key=>style.delete(key)}};
 const apps={querySelectorAll:()=>[],getBoundingClientRect:()=>({left:0,right:80}),addEventListener(){}};
 const dock={clientWidth:400,addEventListener:(name,handler)=>events[name]=handler};
 const document={getElementById:id=>({apps,dock})[id],documentElement:{clientWidth:400,style:{setProperty(){}}}};
 const window={innerHeight:200,addEventListener:(name,handler)=>events[name]=handler};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/magnify.js'),'utf8'),{
  window,document,clearTimeout,setTimeout,requestAnimationFrame:()=>1,cancelAnimationFrame(){},
 });
 window.installMagnify(async()=>{},()=>({hover_magnify:true,hover_scale:1.6,height:72}));
 await new Promise(setImmediate);
 events.mousemove({target:tile,clientX:214,screenX:514,screenY:160});
 await new Promise(setImmediate);
 assert.equal(classes.has('dock-hover-active'),true);
 assert.ok(Math.abs(parseFloat(style.get('--widget-origin'))-34)<0.001);
 assert.equal(style.has('--center-grow'),false);
 events.pointerdown({button:0,pointerId:1,target:{closest:()=>tile}});
 events.mouseleave();
 await new Promise(resolve=>setTimeout(resolve,130));
 assert.equal(classes.has('dock-hover-active'),true);
 events.pointerup({pointerId:1});
 await new Promise(resolve=>setTimeout(resolve,130));
 assert.equal(classes.has('dock-hover-active'),false);
});
 
test('a full centered launcher still enlarges the focused icon within its viewport',async()=>{
 const events={}, calls=[];
 const buttons=[20,60,100].map(x=>{
  const style=new Map();
  return {x,offsetLeft:x-20,offsetWidth:40,style,closest:()=>null,
   getBoundingClientRect:()=>({left:x-20,right:x+20,top:10,bottom:50}),
  };
 });
 for(const button of buttons){
  button.style.setProperty=(key,value)=>button.style.set(key,value);
  button.style.removeProperty=key=>button.style.delete(key);
 }
 const bounds=()=>({left:0,right:120});
 const center={getBoundingClientRect:bounds};
 const apps={clientLeft:0,scrollLeft:0,contains:button=>buttons.includes(button),querySelectorAll:()=>buttons,
  closest:selector=>selector.includes('.dock-center')?center:null,getBoundingClientRect:bounds,addEventListener(){}};
 const dock={getBoundingClientRect:bounds,addEventListener:(name,callback)=>events[name]=callback};
 const document={getElementById:id=>({apps,dock})[id],body:{classList:{contains:()=>false}},
  documentElement:{style:{setProperty(){}}}};
 const window={addEventListener(){}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/magnify.js'),'utf8'),{
  window,document,clearTimeout,setTimeout,requestAnimationFrame:()=>1,cancelAnimationFrame(){},
 });
 window.installMagnify(async(name,args)=>calls.push(args),()=>({
  hover_magnify:false,center_pin_magnify:true,center_pin_scale:1.6,hover_range:100,
 }));
 await new Promise(setImmediate);
 events.mousemove({target:buttons[1],clientX:60,clientY:30,screenX:160,screenY:130});
 await new Promise(setImmediate);
 assert.equal(calls.at(-1).centerPinned,true);
 assert.ok(Number(buttons[1].style.get('--app-scale'))>1);
 for(const button of buttons){
  const scale=Number(button.style.get('--app-scale'));
  if(scale<=1)continue;
  const x=button.x+parseFloat(button.style.get('--app-offset'));
  assert.ok(x-20*scale>=-0.05&&x+20*scale<=120.05);
 }
});

test('wheel animation re-centers magnification under a stationary pointer',async()=>{
 const events={},frames=new Map(),positions=[30,90];
 let serial=0,scrolled=0;
 const buttons=positions.map(left=>{
  const props=new Map();
  return {props,closest:()=>null,offsetLeft:left,offsetWidth:30,
   style:{setProperty:(key,value)=>props.set(key,value),removeProperty:key=>props.delete(key)},
   getBoundingClientRect:()=>({left:left-scrolled,right:left-scrolled+30,top:132,bottom:162,width:30})};
 });
 const apps={clientLeft:0,get scrollLeft(){return scrolled;},contains:node=>buttons.includes(node),
  querySelectorAll:()=>buttons,getBoundingClientRect:()=>({left:0,right:220})};
 const dock={getBoundingClientRect:()=>({left:0,right:220}),addEventListener:(name,fn)=>events[name]=fn};
 const styles=new Map();
 const doc={getElementById:id=>({apps,dock})[id],documentElement:{style:{setProperty:(k,v)=>styles.set(k,v),getPropertyValue:k=>styles.get(k)}},
  elementFromPoint:x=>buttons.find(button=>{const rect=button.getBoundingClientRect();return x>=rect.left&&x<rect.right;})};
 const win={innerHeight:180,addEventListener(){}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/magnify.js'),'utf8'),{window:win,document:doc,
  clearTimeout,setTimeout,requestAnimationFrame:fn=>{frames.set(++serial,fn);return serial;},cancelAnimationFrame:id=>frames.delete(id)});
 const controller=win.installMagnify(async()=>{},()=>({hover_scale:2,hover_range:40,height:56}));
 events.mousemove({target:buttons[0],clientX:45,clientY:148,screenX:345,screenY:948});
 await new Promise(setImmediate);
 assert.equal(buttons[0].props.get('--app-scale'),'2.000');
 controller.scroll({clientX:45,clientY:148});
 scrolled=60;
 controller.scroll();
 for(const [id,fn] of frames){frames.delete(id);fn();}
 await new Promise(setImmediate);
 assert.equal(buttons[1].props.get('--app-scale'),'2.000');
 assert.equal(buttons[0].props.has('--app-scale'),false);
});
