'use strict'
const fs=require('node:fs'),path=require('node:path')
function restore(saved,displays,primary,size){
 if(!Number.isInteger(saved?.x)||!Number.isInteger(saved?.y))return
 const display=displays.find(d=>d.id===saved.displayId)||primary
 const a=display.workArea
 const clamp=(v,lo,space)=>Math.max(lo,Math.min(v,lo+space))
 return [clamp(saved.x,a.x,a.width-size.width),clamp(saved.y,a.y,a.height-size.height)]
}
function remember(win,log){
 const {screen,app}=require('electron')
 const file=path.join(app.getPath('userData'),'music-panel-position.json')
 let timer
 try{
  const saved=JSON.parse(fs.readFileSync(file,'utf8'))
  const pos=restore(saved,screen.getAllDisplays(),screen.getPrimaryDisplay(),win.getBounds())
  if(pos)win.setPosition(...pos,false)
 }catch(e){if(e.code!=='ENOENT')log('panel position unavailable')}
 function save(){
  clearTimeout(timer)
  if(win.isDestroyed()||win.isMinimized()||win.isFullScreen())return
  const bounds=win.getNormalBounds()
  const {x,y}=bounds
  const displayId=screen.getDisplayMatching(bounds).id
  try{
   fs.writeFileSync(file+'.tmp',JSON.stringify({x,y,displayId}),{mode:0o600})
   fs.renameSync(file+'.tmp',file)
  }catch{log('panel position save failed')}
 }
 win.on('move',()=>{clearTimeout(timer);timer=setTimeout(save,180)})
 win.on('moved',save)
 win.on('close',save)
 win.once('closed',()=>clearTimeout(timer))
}
module.exports={remember,restore}
