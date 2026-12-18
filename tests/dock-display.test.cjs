"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { planDockExtension, planDockRail, scrollAt } = require("../src/dock-display.js");

const screens = [{width:1000}, {width:1000,primary:true}, {width:1000}];
const items = Array.from({length:9}, (_, index) => ({id:`widget-${index}`,width:100}));

test("extension gives each of three displays a contiguous part of the dock", () => {
  const assignment = planDockExtension(items, screens);
  assert.deepEqual(items.map(item => assignment.get(item.id)),[0,0,0,1,1,1,2,2,2]);
});

test("extension gives a wider display more items and retains every item once", () => {
  const result = planDockExtension(items, [{width:600,primary:true},{width:1200}]);
  assert.deepEqual(items.map(item => result.get(item.id)),[0,0,0,1,1,1,1,1,1]);
  assert.equal(result.size,items.length);
});

test("explicit moves apply once and unplugged destinations return to automatic placement", () => {
  const moved = planDockExtension(items, screens, {
    "widget-0":"monitor:2",
    "widget-1":"secondary-left",
    "widget-2":"primary",
    "widget-3":"monitor:8",
  });
  assert.equal(moved.get("widget-0"),2);
  assert.equal(moved.get("widget-1"),0);
  assert.equal(moved.get("widget-2"),1);
  assert.ok(moved.has("widget-3"));
  assert.equal(moved.size,items.length);
});

test("an unpinned item stays on the primary monitor when all items fit there", () => {
  assert.equal(planDockExtension(items.slice(0,1),screens).get("widget-0"),1);
});

test("extended viewports share one strip with predictable neighbor positions", () => {
  const rail = planDockRail(items, screens);
  assert.deepEqual(rail.origins,[0,1000,2000]);
  assert.deepEqual(rail.positions.get("widget-3"),{x:1000,width:100});
  assert.deepEqual(rail.positions.get("widget-6"),{x:2000,width:100});
  assert.ok(rail.min <= -1000 && rail.max >= 1000);
  assert.equal(rail.positions.size,items.length);
});

test("scroll timing uses the same offset in every window and honors reduced motion", () => {
  const move = {from:-50,to:200,startedAt:1000};
  assert.equal(scrollAt(move,1000),-50);
  assert.ok(scrollAt(move,1045)>-50 && scrollAt(move,1045)<200);
  assert.equal(scrollAt(move,1240),200);
  assert.equal(scrollAt(move,1000,true),200);
});

test("each screen gets its own stack on the same extended rail",()=>{
  const tiles=[{id:"x-stack",width:90},{id:"clock",width:80}];
  for(let index=0;index<screens.length;index++){
    const rail=planDockRail(tiles,screens,{"x-stack":"both",clock:"primary"},index);
    assert.equal(rail.positions.get("x-stack").x,rail.origins[index]);
    assert.equal(rail.positions.size,2);
  }
});

test("default and named stacks use separate storage on each screen and layout",()=>{
  const vm=require("node:vm"),fs=require("node:fs");
  const app=fs.readFileSync(require.resolve("../src/app.js"),"utf8");
  const storage=new Map();
  const scope={localStorage:{get length(){return storage.size;},key:i=>[...storage.keys()][i],getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    window:{DDStackStore:require("../src/stack-store")},visualStack:null,
    dockLayoutsKey:"screen0",activeDockLayout:null};
  vm.createContext(scope);
  vm.runInContext(app.slice(app.indexOf("function readStackMembers("),app.indexOf("function restoreStackTiles("))+
    app.slice(app.indexOf("function stackDrop("),app.indexOf("function restoreShortcutTiles(")),scope);
  const add=(id,widget)=>scope.stackDrop({id},{kind:"widget",id:widget,name:widget});
  const contents=id=>Array.from(scope.readStackMembers(scope.stackMembersKey(id)),item=>item.id);
  add("x-stack","clock");add("x-stack","weather");add("x-stack","weather");add("stack-a","clock");
  assert.deepEqual(contents("x-stack"),["clock","weather"]);assert.deepEqual(contents("stack-a"),["clock"]);
  scope.activeDockLayout={id:"work"};assert.deepEqual(contents("stack-a"),[]);assert.deepEqual(contents("x-stack"),[]);
  scope.activeDockLayout=null;scope.dockLayoutsKey="screen1";assert.deepEqual(contents("x-stack"),[]);assert.deepEqual(contents("stack-a"),[]);
  add("x-stack","calendar");assert.deepEqual(contents("x-stack"),["calendar"]);
  scope.dockLayoutsKey="screen0";assert.deepEqual(contents("x-stack"),["clock","weather"]);
});

test("shared clock and weather occupy both monitors while a moved widget stays on one",()=>{
  const widgets=["clock","weather","apps"].map(id=>({id,width:80}));
  const monitors=[{primary:true,width:800},{primary:false,width:800}];
  for(const i of [0,1]){
    const rail=planDockRail(widgets,monitors,{clock:"both",weather:"both",apps:"primary"},i);
    assert.equal(rail.positions.get("clock").x,i*800);
    assert.equal(rail.positions.get("weather").x,i*800+80);
    assert.equal(rail.positions.get("apps").x,160);
  }
});

test("a wide leading widget stays aligned to the visible left edge",()=>{
  const vm=require("node:vm"),fs=require("node:fs");
  const app=fs.readFileSync(require.resolve("../src/app.js"),"utf8");
  const style=()=>new Map();
  const lane=()=>({clientWidth:100,append(tile){tile.parentNode=this;}});
  const widget=width=>{
    const properties=style();
    return {offsetWidth:width,properties,style:{setProperty:(key,value)=>properties.set(key,value)}};
  };
  const first=widget(140),next=widget(40);
  const scope={
    dockFlow:{dock:{style:{setProperty(){}}},tiles:[first,next],compact:false},
    dockFlowX:0,visualStack:null,
    leftDockLane:lane(),rightDockLane:lane(),
    getComputedStyle:()=>({columnGap:"8px"}),
    launcherCutAt:()=>0,showLauncherContinuation(){},
  };
  vm.createContext(scope);
  vm.runInContext(app.slice(app.indexOf("function drawDockFlow("),app.indexOf("const appOrderKey"))+
    "\ndrawDockFlow();",scope);
  assert.equal(first.parentNode,scope.leftDockLane);
  assert.equal(first.properties.get("--dock-flow-x"),"0px");
  assert.equal(next.parentNode,scope.rightDockLane);
});

test("macOS shows native Dock pins in order and keeps compatible SpanDock shortcuts",()=>{
  const vm=require("node:vm"),fs=require("node:fs");
  const app=fs.readFileSync(require.resolve("../src/app.js"),"utf8");
  const start={name:"スタート",path:"dualdock:start"};
  const defaults=[start,{name:"ファイル",path:"."}];
  const chrome={name:"Chrome",path:"/Applications/Google Chrome.app"};
  const finder={name:"Finder",path:"/System/Library/CoreServices/Finder.app"};
  const custom={name:"Bookmark",path:"https://example.com/"};
  const windows={name:"Windows Store",path:"shell:AppsFolder\\Microsoft.WindowsStore"};
  const scope={
    window:{},macDockApps:[finder,chrome],START_APP_PATH:start.path,DEFAULT_APPS:defaults,
    getPinnedApps:()=>[...defaults,chrome,windows,custom],
  };
  vm.createContext(scope);
  vm.runInContext(app.slice(app.indexOf("function getLauncherPins("),app.indexOf("function getApps(")),scope);
  assert.deepEqual(Array.from(scope.getLauncherPins()),[start,finder,chrome,custom]);
});
