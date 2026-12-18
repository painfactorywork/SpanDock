const {test}=require("node:test");
const assert=require("node:assert/strict");
const {read,append,remove,membersKey,rename}=require("../src/stack-store");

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

const main="spandock.docks.v1.0.stack.default";
const sub="spandock.docks.v1.1.stack.default";
const shared="spandock.stack.shared-default.v2";

test("keeps the previous main and secondary stacks separate",()=>{
  const storage=makeStorage({
    [main]:JSON.stringify([clock,app]),
    [sub]:JSON.stringify([clock,globe]),
    [shared]:JSON.stringify([clock,app,globe]),
  });
  const mainKey=membersKey(storage,main,true);
  const secondaryKey=membersKey(storage,sub,true);
  assert.equal(mainKey,main);
  assert.equal(secondaryKey,sub);
  assert.equal(append(storage,secondaryKey,app),true);
  assert.deepEqual(read(storage,mainKey),[clock,app]);
  assert.deepEqual(read(storage,secondaryKey),[clock,globe,app]);
});

test("copies a shared stack independently when screen-specific data is missing",()=>{
  const storage=makeStorage({[shared]:JSON.stringify([clock])});
  const mainKey=membersKey(storage,main,true);
  const secondaryKey=membersKey(storage,sub,true);
  append(storage,mainKey,app);
  assert.deepEqual(read(storage,mainKey),[clock,app]);
  assert.deepEqual(read(storage,secondaryKey),[clock]);
  assert.deepEqual(read(storage,shared),[clock]);
});

test("does not refill an emptied screen stack from the shared stack",()=>{
  const storage=makeStorage({[shared]:JSON.stringify([clock]),[sub]:"[]"});
  assert.deepEqual(read(storage,membersKey(storage,sub,true)),[]);
});

test("removing a member preserves later additions and other stacks",()=>{
  const sameIdApp={kind:"app",id:clock.id,name:"別の項目"};
  const storage=makeStorage({[main]:JSON.stringify([clock,sameIdApp]),[sub]:JSON.stringify([clock])});
  append(storage,main,globe);
  assert.equal(remove(storage,main,{...clock,name:"以前の名前"}),true);
  assert.deepEqual(read(storage,main),[sameIdApp,globe]);
  assert.deepEqual(read(storage,sub),[clock]);
  assert.equal(remove(storage,main,clock),false);
});

test("named stacks keep distinct content and names even if the display labels match",()=>{
  const storage=makeStorage({
    [main]:JSON.stringify([clock]),
    [main+".name"]:"仕事",
    [sub+".name"]:"仕事",
    [shared]:JSON.stringify([app]),
  });
  assert.deepEqual(read(storage,membersKey(storage,main,true)),[clock]);
  assert.deepEqual(read(storage,membersKey(storage,sub,true)),[]);
});

test("renaming a migrated stack retains its members without affecting other layouts",()=>{
  const legacy="spandock.stack.shared-default.v1";
  const custom="spandock.docks.v1.1.stack.work";
  const storage=makeStorage({[legacy]:JSON.stringify([clock]),[custom]:JSON.stringify([globe])});
  rename(storage,main,"仕事",true);
  assert.equal(storage.getItem(main+".name"),"仕事");
  append(storage,main,app);
  assert.deepEqual(read(storage,main),[clock,app]);
  assert.deepEqual(read(storage,membersKey(storage,custom,true)),[globe]);
  assert.deepEqual(read(storage,legacy),[clock]);
});
