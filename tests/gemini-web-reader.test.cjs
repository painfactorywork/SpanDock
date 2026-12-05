const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../src/gemini-usage-reader.js'),'utf8');
function read(texts,hostname='gemini.google.com'){
 let tick;const document={title:'',querySelectorAll(selector){return selector.startsWith('main li')?texts.map(innerText=>({innerText,getClientRects:()=>[{}]})):[];}};
 vm.runInNewContext(source,{location:{hostname,pathname:'/usage'},document,Date,setInterval:fn=>tick=fn});
 tick?.();return document.title?JSON.parse(document.title.slice('DualDockUsage:'.length)):null;
}
test('Gemini Web reads separate explicit current and weekly usage including zero',()=>{
 const result=read(['現在の使用量0% 使用中6:25にリセット','1 週間の上限11月25日の23:25にリセットされます0% 使用中']);
 assert.deepEqual(result.rows.map(row=>[row.scope,row.used_percent]),[['plan',0],['weekly',0]]);
 assert(result.rows.every(row=>Number.isFinite(Date.parse(row.reset_iso))));
});
test('Gemini Web ignores unrelated values, invalid percentages and non-Gemini pages',()=>{
 assert.equal(read(['AI Ultra なら使用量が 5 倍に 月額 14500','現在の使用量101% 使用中']),null);
 assert.equal(read(['現在の使用量20% 使用中'],'accounts.google.com'),null);
 assert.equal(read(['現在の使用量 —']),null);
});
