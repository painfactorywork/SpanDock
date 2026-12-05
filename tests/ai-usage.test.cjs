const {test}=require('node:test');const assert=require('node:assert/strict');
require('../src/ai-usage-model.js');
test('unknown usage is never presented as zero used or full remaining',()=>{
 const row=DDUsage.defaults().find(r=>r.provider==='gemini');
 assert.equal(DDUsage.resolve(row).known,false);
 assert.equal(DDUsage.resolve({mode:'auto',provider:'codex',scope:'primary'},[]).known,false);
});
test('quota percent becomes remaining with a timestamp and expires at reset',()=>{
 const now=1800000000000,row={mode:'auto',provider:'codex',scope:'primary'};
 const data=[{provider:'codex',scope:'primary',used_percent:60,resets_at:1800000600,observed_at:new Date(now).toISOString()}];
 const v=DDUsage.resolve(row,data,now);assert.equal(v.remaining,40);assert.equal(v.known,true);assert.equal(v.stale,false);
 assert.equal(DDUsage.resolve(row,data,now+600001).known,false);
});
test('stale measurements are labeled and manual units support additional services',()=>{
 const row={mode:'auto',provider:'claude',scope:'five_hour'};
 assert.equal(DDUsage.resolve(row,[{provider:'claude',scope:'five_hour',used_percent:50,observed_at:'2020-01-01T00:00:00Z'}]).stale,true);
 const manual=DDUsage.resolve({mode:'manual',used:120,limit:100,unit:'回'});
 assert.equal(manual.remaining,0);assert.equal(manual.percent,100);assert.equal(manual.source,'手入力');
});
test('negative or absent limits are not treated as quotas',()=>{
 assert.equal(DDUsage.resolve({mode:'manual',used:-1,limit:100}).known,false);
 assert.equal(DDUsage.resolve({mode:'manual',used:20,limit:0}).known,false);
});
