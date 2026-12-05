const {test}=require("node:test");
const assert=require("node:assert/strict");
const {fitStack}=require("../src/stack-layout");

test("vertical stack retains full size when its monitor has room",()=>{
  const items=Array.from({length:8},()=>({width:250,height:44}));
  const result=fitStack(items,{width:1000,height:650},{height:72,width:120},2);
  assert.equal(result.scale,1);
  assert(result.width>=250);
});

test("overlong stack fits every row while respecting a narrow monitor",()=>{
  const items=Array.from({length:26},()=>({width:700,height:56}));
  const limits={width:530,height:650};
  const chrome={height:72,width:120};
  const result=fitStack(items,limits,chrome,2);
  const rows=items.reduce((height,item)=>height+item.height*result.scale,0);
  assert(result.scale<1&&result.scale>0);
  assert(rows+chrome.height+27*result.gap<=limits.height);
  assert(result.width<=limits.width);
  assert(700*result.scale+22<=result.width);
});
