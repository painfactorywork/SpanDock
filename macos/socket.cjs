'use strict'
const fs=require('node:fs'),net=require('node:net'),path=require('node:path')
module.exports=function listen(profile,handle,log){
 const file=path.join(profile,'panel.sock')
 if(Buffer.byteLength(file)>=104){log('Profile path exceeds macOS socket limit');return}
 try{
   if(fs.lstatSync(file).isSocket())fs.unlinkSync(file)
   else return
 }catch(e){if(e.code!=='ENOENT')return}
 const server=net.createServer(client=>{
   let data=''
   client.setTimeout(2000,()=>client.destroy())
   client.on('error',()=>{})
   client.setEncoding('utf8')
   client.on('data',chunk=>{
     data+=chunk
     if(data.length>8192)return client.destroy()
     if(!data.includes('\n'))return
     client.pause()
     try{client.end(JSON.stringify(handle(JSON.parse(data))??null))}
     catch{client.end('null')}
   })
 })
 server.on('error',()=>log('panel socket unavailable'))
 server.listen(file,()=>{try{fs.chmodSync(file,0o600)}catch{server.close()}})
 return server
}
