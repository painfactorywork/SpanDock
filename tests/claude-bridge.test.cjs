const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const {spawnSync}=require('node:child_process');
test('Claude bridge exports only explicit quota fields, without session data',{skip:process.platform!=='win32'},()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dualdock-claude-bridge-'));
 try{
 const input={rate_limits:{five_hour:{used_percentage:23.5,resets_at:1800000000}},session_id:'PRIVATE_SESSION',transcript_path:'PRIVATE_PATH',secret:'PRIVATE_SECRET',context_window:{used_percentage:99}};
 const result=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve(__dirname,'../bridge/claude-statusline.ps1'),'-OutputDirectory',directory],{input:JSON.stringify(input),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const text=fs.readFileSync(path.join(directory,'claude-usage.json'),'utf8');
 assert.equal(text.includes('PRIVATE'),false);
 const data=JSON.parse(text);assert.equal(data.rate_limits.five_hour.used_percentage,23.5);
 assert.ok(Date.parse(data.observed_at));assert.equal(data.context_window,undefined);
 }finally{for(const file of fs.readdirSync(directory))fs.unlinkSync(path.join(directory,file));fs.rmdirSync(directory);}
});

