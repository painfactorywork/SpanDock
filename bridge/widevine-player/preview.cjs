const {BrowserWindow,screen,desktopCapturer,systemPreferences}=require('electron')
const {execFile}=require('child_process')
const path=require('path')
let win,epoch=0,timer
function hide(){epoch++;clearTimeout(timer);if(win&&!win.isDestroyed())win.hide()}
function owners(){
 return new Promise(resolve=>execFile('/usr/bin/ruby',['--disable-gems',path.join(__dirname,'owners.rb')],{timeout:3500},(e,out)=>{try{resolve(JSON.parse(out))}catch{resolve({})}}))
}
async function show(target){
 hide()
 if(!target||!target.startsWith('/')||!target.endsWith('.app'))return
 const token=epoch,origin=screen.getCursorScreenPoint(),area=screen.getDisplayNearestPoint(origin).workArea
 const name=path.basename(target,'.app')
 let pics=[],note=''
 if(systemPreferences.getMediaAccessStatus('screen')!=='granted')note='プレビューには画面収録の許可が必要です'
 else{
 const ids=await owners()
 if(epoch!==token)return
 if(Object.values(ids).includes(target)){
 const sources=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:360,height:230}})
 pics=sources.filter(s=>ids[s.id.split(':')[1]]===target&&!s.thumbnail.isEmpty()).slice(0,3).map(s=>s.thumbnail.toDataURL())
 }
 if(!pics.length)note='表示できるウィンドウがありません'
 }
 if(epoch!==token)return
 const width=Math.min(area.width,Math.max(300,pics.length*196+16)),height=pics.length?164:72
 if(!win||win.isDestroyed()){
 win=new BrowserWindow({width,height,show:false,frame:false,focusable:false,alwaysOnTop:true,skipTaskbar:true,resizable:false,transparent:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 win.setIgnoreMouseEvents(true)
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 win.readyPage=win.loadFile(path.join(__dirname,'preview.html'))
 }
 await win.readyPage
 if(epoch!==token)return
 const x=Math.min(area.x+area.width-width,Math.max(area.x,Math.round(origin.x-width/2)))
 const y=origin.y>area.y+height+90?origin.y-height-85:origin.y+85
 win.setBounds({x,y,width,height})
 await win.webContents.executeJavaScript('render('+JSON.stringify([name,note,pics])+')')
 if(epoch!==token)return
 win.showInactive()
 timer=setTimeout(hide,10000)
}
module.exports={show,hide}
