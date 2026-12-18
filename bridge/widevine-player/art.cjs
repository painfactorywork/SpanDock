const {BrowserWindow,app, nativeImage}=require('electron')
const states=new Map(),views=new Map()
let panel,selected,server,report,open,last=''
function current(p){
 if(p!=='all')return states.get(p)
 return [...states.values()].sort((a,b)=>Number(b.playing)-Number(a.playing)||b.time-a.time)[0]
}
function info(p){return current(p)||null}
function command(p,a){
 const state=current(p), entry=views.get(state?.id||p)
 if(!entry||!entry.web.getURL().startsWith(entry.home))return false
 const sel={next:'ytmusic-player-bar .next-button,[data-testid=control-button-skip-forward]',previous:'ytmusic-player-bar .previous-button,[data-testid=control-button-skip-back]',toggle:'ytmusic-player-bar #play-pause-button,[data-testid=control-button-playpause]'}[a]
 if(!sel)return false
 entry.web.executeJavaScript(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(b)b.click();else if('${a}'==='toggle'){const m=document.querySelector('audio,video');if(m)m.paused?m.play():m.pause()}})()`).catch(()=>{})
 return true
}
function start(log){
 if(server)return
 server=require('./socket.cjs')(app.getPath('userData'),({provider,action,target})=>{
  if(action==='preview'||action==='hide'){
   const preview=require('./preview.cjs')
   if(action==='hide')preview.hide()
   else if(typeof target==='string')preview.show(target).catch(()=>log('preview unavailable'))
   return true
  }
  if(action==='read')return info(provider)
  if(['toggle','previous','next'].includes(action))return command(provider,action)
  return false
 },log)
}
function read(){
 const m=navigator.mediaSession?.metadata
 const b=document.querySelector('ytmusic-player-bar,[data-testid=now-playing-widget],.web-chrome-playback-lcd')
 const media=[...document.querySelectorAll('audio,video')],el=media.find(e=>!e.paused&&!e.ended)||media.find(e=>e.currentTime>0)
 const pick=s=>b?.querySelector(s)?.textContent?.trim()
 const title=m?.title||pick('.title,[data-testid=context-item-link],.web-chrome-playback-lcd__song-name')
 const artist=m?.artist||pick('.byline,[data-testid=context-item-info-artist],.web-chrome-playback-lcd__artist-name')
 const art=m?.artwork?.at(-1)?.src||b?.querySelector('img#img,img')?.src
 if(!title||(!el&&!m))return null
 return {title,artist,art,playing:el?!el.paused&&!el.ended:navigator.mediaSession.playbackState==='playing',position:el?.currentTime||0,duration:el?.duration||0}
}
async function artwork(url){
 if(!url)return null
 const u=new URL(url)
 if(u.protocol!=='https:'||u.username||u.password||u.port||!/(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com|scdn\.co|spotifycdn\.com|mzstatic\.com|media-amazon\.com|dzcdn\.net)$/.test(u.hostname))return null
 const r=await require('electron').net.fetch(u.href,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(6500)})
 if(!r.ok||!r.headers.get('content-type')?.startsWith('image/'))return null
 const bytes=Buffer.from(await r.arrayBuffer())
 if(bytes.length>6000000)return null
 const img=nativeImage.createFromBuffer(bytes)
 return img.isEmpty()?null:'data:image/jpeg;base64,'+img.resize({width:144}).toJPEG(85).toString('base64')
}
function attach(id,web,home,log){
 start(log)
 views.set(id,{web,home})
 let busy=false,lastURL='',img=null,retry=0
 const poll=async()=>{
 if(busy||web.isDestroyed())return
 if(!web.getURL().startsWith(home)){states.delete(id);return}
 busy=true
 try{
 const data=await web.executeJavaScript('('+read.toString()+')()')
 if(!data?.title){states.delete(id);return}
 const prev=states.get(id)
 if(lastURL!==data.art){lastURL=data.art;img=null;retry=0}
 const state={id,title:String(data.title).slice(0,300),artist:String(data.artist||'').slice(0,300),source:'web:'+id,playing:!!data.playing,position:Number(data.position)||0,duration:Number(data.duration)||0,thumbnail:img,controls:{toggle:true,previous:['spotify','youtube-music'].includes(id),next:['spotify','youtube-music'].includes(id)},time:prev&&prev.playing===data.playing&&prev.title===data.title?prev.time:Date.now()}
 states.set(id,state)
 if(!img&&lastURL&&Date.now()>retry){
 retry=Date.now()+30000
 img=await artwork(lastURL).catch(()=>null)
 state.thumbnail=img
 log(id+(img?' cover ready':' cover unavailable'))
 }
 }catch{}finally{busy=false}
 }
 const timer=setInterval(poll,1200)
 web.once('destroyed',()=>{clearInterval(timer);views.delete(id);states.delete(id)})
}
module.exports=attach;module.exports.start=start
module.exports.show=function(p,launch,log){
 start(log)
 selected=p
 if(panel&&!panel.isDestroyed()){panel.show();panel.focus();return}
 const win=panel=new BrowserWindow({title:'SpanDock · ミニプレイヤー',width:402,height:210,titleBarStyle:'hiddenInset',transparent:true,vibrancy:'hud',visualEffectState:'active',resizable:false,movable:true,alwaysOnTop:true,show:false,backgroundColor:'#00000000',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 require('./position.cjs').remember(win,log)
 const wc=win.webContents
 const focusStyle=(focused)=>{
  if(win.isDestroyed())return
  win.setVibrancy(focused?'hud':null)
  if(!wc.isLoading())wc.executeJavaScript("document.body.classList.toggle('selected',"+focused+")").catch(()=>{})
 }
 win.on('focus',()=>focusStyle(true))
 win.on('blur',()=>focusStyle(false))
 win.on('show',()=>focusStyle(win.isFocused()))
 wc.on('did-finish-load',()=>focusStyle(win.isFocused()))
 const homes={'youtube-music':'https://music.youtube.com/',spotify:'https://open.spotify.com/','apple-music':'https://music.apple.com/','amazon-music':'https://music.amazon.co.jp/'}
 wc.on('will-navigate',e=>e.preventDefault())
 wc.setWindowOpenHandler(({url})=>{
 const a=url.split('/')[2]
 if(Object.hasOwn(homes,a))launch(a,homes[a])
 else if(['previous','toggle','next'].includes(a))command(selected,a)
 return {action:'deny'}
 })
 let lastImage,ready=false
 let previousTheme=''
 const syncTheme=()=>{
  try{
   const settings=JSON.parse(require('fs').readFileSync(require('path').join(app.getPath('appData'),'com.dualdock.app','settings.json'),'utf8'))
   const match=!settings.widget_surface||settings.widget_surface==='match'
   const surface=match?settings.surface||'black':settings.widget_surface
   const values=JSON.stringify([surface,Math.max(0,Math.min(100,settings.widget_opacity??25)),match?settings.theme==='light':['white','frost'].includes(surface)])
   if(values!==previousTheme){previousTheme=values;wc.executeJavaScript('theme(...'+values+')').catch(()=>{})}
  }catch{}
 }
 const themeTimer=setInterval(()=>{if(ready&&!wc.isDestroyed())syncTheme()},3000)
 win.once('closed',()=>clearInterval(themeTimer))
 function update(){
 if(!ready||wc.isDestroyed())return
 const s=info(selected),pic=s?.thumbnail||''
 const data=[s?.title,s?.artist,s?.playing,s?.position,s?.duration,pic===lastImage?null:pic,s?.controls,selected]
 lastImage=pic
 wc.executeJavaScript('draw('+JSON.stringify(data)+')').catch(()=>{})
 }
 const timer=setInterval(update,800)
 win.once('closed',()=>{clearInterval(timer);panel=null})
 win.loadFile(require('path').join(__dirname,'now.html')).then(()=>{ready=true;syncTheme();update();win.show();log('movable player opened')}).catch(()=>log('player load failed'))
}
