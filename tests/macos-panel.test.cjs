const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),net=require('node:net')
const {restore}=require('../bridge/widevine-player/position.cjs')
const listen=require('../bridge/widevine-player/socket.cjs')
test('restore moved panel and handle detached displays',()=>{
 const d={id:1,workArea:{x:0,y:25,width:1200,height:800}}
 const size={width:402,height:210}
 assert.deepEqual(restore({x:119,y:110,displayId:1},[d],d,size),[119,110])
 assert.deepEqual(restore({x:-1900,y:870,displayId:3},[d],d,size),[0,615])
})
test('panel IPC uses owner-only socket and handles partial JSON',{skip:process.platform==='win32'},async t=>{
 const dir=fs.mkdtempSync('/tmp/spandock-')
 const server=listen(dir,({action})=>action==='read'?{title:'test'}:null,()=>{})
 await require('node:events').once(server,'listening')
 t.after(()=>server.close(()=>fs.rmdirSync(dir)))
 assert.equal(fs.statSync(dir+'/panel.sock').mode&511,384)
 const client=net.connect(dir+'/panel.sock')
 let result=''
 client.on('data',b=>result+=b)
 client.write('{"act');client.write('ion":"read"}\n')
 await require('node:events').once(client,'end')
 assert.equal(JSON.parse(result).title,'test')
})
