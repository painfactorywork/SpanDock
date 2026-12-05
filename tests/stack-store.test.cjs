const {test}=require("node:test");
const assert=require("node:assert/strict");
const {read,append,defaultKey,membersKey,rename}=require("../src/stack-store");

function makeStorage(initial={}){
  const items=new Map(Object.entries(initial));
  return {
    get length(){return items.size;},
    key:index=>[...items.keys()][index],
    getItem:key=>items.get(key)??null,
    setItem:(key,value)=>items.set(key,String(value)),
  };
}

const clock={kind:"widget",id:"w-clock",name:"時計"};
const globe={kind:"widget",id:"w-world",name:"世界時計"};
const app={kind:"app",id:"player",name:"音楽"};

test("default stack merges existing main and secondary items without duplicating them",()=>{
  const storage=makeStorage({
    "spandock.docks.v1.0.stack.default":JSON.stringify([clock,app]),
    "spandock.docks.v1.1.stack.default":JSON.stringify([clock,globe]),
    "spandock.docks.v1.1.stack.default.stack-abc":JSON.stringify([{kind:"widget",id:"x-calc"}]),
    "spandock.docks.v1.2.stack.default":"corrupt",
  });
  const mainKey=defaultKey(storage);
  const secondaryKey=defaultKey(storage);
  assert.equal(mainKey,secondaryKey);
  assert.deepEqual(read(storage,mainKey),[clock,app,globe]);
  const weather={kind:"widget",id:"w-weather",name:"天気"};
  assert.equal(append(storage,secondaryKey,weather),true);
  assert.deepEqual(read(storage,mainKey),[clock,app,globe,weather]);
  assert.equal(append(storage,mainKey,weather),false);
});

test("an emptied shared stack does not restore migrated members again",()=>{
  const storage=makeStorage({"spandock.docks.v1.0.stack.default":JSON.stringify([clock])});
  storage.setItem(defaultKey(storage),"[]");
  assert.deepEqual(read(storage,defaultKey(storage)),[]);
});

test("shared stack also brings in members saved under custom dock layouts",()=>{
  const storage=makeStorage({
    "spandock.stack.shared-default.v1":JSON.stringify([clock]),
    "spandock.docks.v1.0.stack.default":JSON.stringify([app]),
    "spandock.docks.v1.1":JSON.stringify({layouts:[{id:"work"},{id:"editing"}]}),
    "spandock.docks.v1.1.stack.work":JSON.stringify([clock,globe]),
    "spandock.docks.v1.1.stack.editing.stack-abc":JSON.stringify([app]),
  });
  assert.deepEqual(read(storage,defaultKey(storage)),[clock,globe]);
});

test("named stacks keep distinct content and names even if the display labels match",()=>{
  const main="spandock.docks.v1.0.stack.default";
  const sub="spandock.docks.v1.1.stack.default";
  const storage=makeStorage({
    [main]:JSON.stringify([clock]),
    [main+".name"]:"仕事",
    [sub]:JSON.stringify([globe]),
    [sub+".name"]:"仕事",
  });
  assert.equal(membersKey(storage,main,true),main);
  assert.equal(membersKey(storage,sub,true),sub);
  assert.deepEqual(read(storage,main),[clock]);
  assert.deepEqual(read(storage,sub),[globe]);
  assert.deepEqual(read(storage,defaultKey(storage)),[]);
});

test("renaming an unnamed stack preserves its current items and creates an independent copy",()=>{
  const main="spandock.docks.v1.0.stack.default";
  const sub="spandock.docks.v1.1.stack.default";
  const storage=makeStorage({[main]:JSON.stringify([clock])});
  const shared=membersKey(storage,main,true);
  rename(storage,main,"仕事",true);
  assert.equal(storage.getItem(main+".name"),"仕事");
  assert.equal(membersKey(storage,main,true),main);
  assert.equal(membersKey(storage,sub,true),shared);
  append(storage,main,app);
  assert.deepEqual(read(storage,main),[clock,app]);
  assert.deepEqual(read(storage,shared),[clock]);
});
