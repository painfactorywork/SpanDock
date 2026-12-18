const {app,Menu}=require('electron')
const labels=['YouTube Music','Spotify','Apple Music','Amazon Music']
const homes={'youtube-music':'https://music.youtube.com/',spotify:'https://open.spotify.com/','apple-music':'https://music.apple.com/','amazon-music':'https://music.amazon.co.jp/'}
module.exports=(open,log)=>{
 let quitting=false
 const has=name=>Object.hasOwn(homes,name)
 app.on('before-quit',()=>quitting=true)
 app.whenReady().then(()=>Menu.setApplicationMenu(Menu.buildFromTemplate([
 {label:'SpanDock',submenu:[{role:'quit'}]},
 {label:'音楽',submenu:Object.keys(homes).map((id,i)=>({label:labels[i],accelerator:'CmdOrCtrl+Shift+'+'YSAM'[i],click:()=>open(id,homes[id])}))},
 {role:'editMenu'},{role:'viewMenu'},{role:'windowMenu'}
 ])))
 function attach(name,w){
 const web=w.webContents;require('./art.cjs')(name,web,homes[name],log)
 web.setBackgroundThrottling(false)
 w.on('close',event=>{
   if(!quitting){event.preventDefault();w.hide()}
 })
 web.on('did-finish-load',()=>log(name+' host '+new URL(web.getURL()).hostname))
 }
 return {has,attach}
}
