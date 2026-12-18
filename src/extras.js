"use strict";
window.installExtras = function(ctx) {
  const {invoke,httpGet,getCity,scheduleWidget,widgetEnabled,initialSettings,secondaryDisplay,showMenu,openMiniBrowser} = ctx;
  const records = window.DD_CATALOG.filter(r=>r.status==='extra');
  const tiles=new Map();
  const dock=document.getElementById('dock');
  const screenshotModes=[
    ["範囲","四角形の範囲を切り取る",()=>invoke("launch_app",{path:"ms-screenclip://capture/image?rectangle"})],
    ["自由形","自由な形で切り取る",()=>invoke("launch_app",{path:"ms-screenclip://capture/image?freeform"})],
    ["窓","ウィンドウを選んで切り取る",()=>invoke("launch_app",{path:"ms-screenclip://capture/image?window"})],
    ["全画面","全画面のスクリーンショットを保存する",()=>invoke("capture_full_screen")]
  ];
  const cloudDrives=records.filter(record=>record.type==='cloud-drive');
  let cloudFolders={},cloudDisks=[],cloudTray=[],cloudScan,cloudScanAt=0,cloudTrayRevision=0;
  const freeSpace=new Intl.NumberFormat('ja',{maximumFractionDigits:1});
  function renderCloudDrives(){
    for(const record of cloudDrives){
      if(!widgetEnabled(record.id))continue;
      const status=window.DDCloudStatus.transfer(cloudTray,record.provider);
      const path=cloudFolders[record.provider];
      const drive=window.DDCloudStatus.driveFor(path,cloudDisks);
      const entry=tiles.get(record.id);
      const free=drive?.total>0?freeSpace.format(drive.available/1073741824)+' GiB':null;
      set(record,status?.label||(free?'空き '+free:path?'容量未取得':'Web'));
      window.DDCloudStatus.renderProgress(entry.progress,status);
      entry.tile.title=status?record.title+' · '+status.label:free?record.title+' · 同期先ドライブの空き '+free:record.title;
    }
  }
  function refreshCloudDrives(){
    if(!cloudDrives.some(record=>widgetEnabled(record.id)))return;
    if(cloudScan)return cloudScan;
    if(Date.now()-cloudScanAt<60000){renderCloudDrives();return;}
    const revision=cloudTrayRevision;
    cloudScan=Promise.allSettled([invoke('cloud_drive_folders'),invoke('get_disks'),invoke('get_tray_icons')]).then(([folders,disks,icons])=>{
      if(folders.status==='fulfilled')cloudFolders=folders.value||{};
      if(disks.status==='fulfilled')cloudDisks=disks.value||[];
      if(icons.status==='fulfilled'&&revision===cloudTrayRevision)cloudTray=icons.value||[];
      cloudScanAt=Date.now();
      renderCloudDrives();
    }).finally(()=>{cloudScan=null;});
    return cloudScan;
  }
  window.__TAURI__?.event.listen('tray-icons',({payload})=>{
    cloudTrayRevision++;
    cloudTray=payload;
    renderCloudDrives();
  }).catch(()=>{});
  function videoMenu(record){
    const tile=tiles.get(record.id).tile;
    return [
      ['ミニブラウザーで開く',()=>openMiniBrowser(tile,record.url)],
      ['既定のブラウザーで開く',()=>invoke('launch_app',{path:record.url})]
    ];
  }
  async function openCloudDetails(record,tile){
    await refreshCloudDrives();
    const box=window.dockVisualRect?.(tile)??tile.getBoundingClientRect();
    return invoke('open_cloud_drive_status',{provider:record.provider,name:record.title,url:record.url,
      folder:cloudFolders[record.provider]||null,x:box.left+box.width/2,y:box.top+box.height/2});
  }
  function cloudMenu(record){
    const path=cloudFolders[record.provider];
    const tile=tiles.get(record.id).tile;
    return [
      ['使用量・通信量・転送状況を開く',()=>openCloudDetails(record,tile)],
      ...(path?[['ローカルフォルダーを開く',()=>invoke('launch_app',{path})]]:[]),
      ['Web版をミニブラウザーで開く',()=>openMiniBrowser(tile,record.url)],
      ['Web版を既定のブラウザーで開く',()=>invoke('launch_app',{path:record.url})],
      ['ローカルフォルダーを再検出',()=>{cloudScanAt=0;return refreshCloudDrives();}]
    ];
  }
  for(const record of records) {
    const tile=document.createElement('section');tile.className='widget extra-widget widget-btn';tile.id=record.id;tile.title=record.title;
    tile.dataset.kind=record.name;
    if(record.type==='desktop-data'||record.type==='connected')tile.classList.add('catalog-data');
    tile.hidden=secondaryDisplay||!(initialSettings.enabled_extras||[]).includes(record.id);
    const label=document.createElement('span');label.className='extra-label';label.textContent=record.title;
    if(record.id==='x-tiktok'||record.id==='x-whatsapp'){
      const icon=document.createElement('span'),whatsapp=record.id==='x-whatsapp';
      icon.className='sns-brand sns-brand-'+(whatsapp?'whatsapp':'tiktok');
      icon.setAttribute('aria-hidden','true');
      label.classList.add('sns-app-label');label.prepend(icon);
    }
    const value=document.createElement('span');value.className='extra-value';value.textContent=record.type==='stack'?'▤':'…';
    const searchWidget=record.id==='x-search';
    const screenshotWidget=record.id==='x-screenshot-capture';
    if(searchWidget){
      tile.classList.add('dock-search');
      tile.setAttribute('role','search');
      const input=document.createElement('input');
      input.type='search';input.className='dock-search-input';
      input.placeholder='アプリ・ファイルを検索';input.setAttribute('aria-label','アプリ・ファイルを検索');
      input.maxLength=512;input.autocomplete='off';input.spellcheck=false;
      const button=document.createElement('button');
      button.type='button';button.className='dock-search-button';button.textContent='⌕';
      button.setAttribute('aria-label','検索結果を開く');
      let composing=false,updating=false,pending=null,previewing=false;
      async function updateSearch(query,preview){
        pending={query,preview};
        if(updating)return;
        updating=true;
        try{
          while(pending){
            const next=pending;
            pending=null;
            await ctx.openSearch(tile,next.query,next.preview);
          }
        }catch(error){alert(String(error));}
        finally{updating=false;}
      }
      const search=()=>{previewing=false;updateSearch(input.value.trim(),false);};
      function previewSearch(){
        if(composing)return;
        const query=input.value.trim();
        if(!query&&!previewing)return;
        previewing=!!query;
        updateSearch(query,true);
      }
      input.addEventListener('input',event=>{if(!event.isComposing)previewSearch();});
      input.addEventListener('compositionstart',()=>{composing=true;});
      input.addEventListener('compositionend',()=>{composing=false;previewSearch();});
      input.addEventListener('keydown',event=>{
        if(event.isComposing||composing||event.keyCode===229)return;
        if(event.key==='Escape'&&previewing){event.preventDefault();previewing=false;updateSearch("",true);return;}
        if(event.key!=='Enter'&&event.key!=='ArrowDown')return;
        event.preventDefault();
        search();
      });
      input.addEventListener('focus',()=>window.magnifyController?.collapse());
      input.addEventListener('contextmenu',event=>event.stopPropagation());
      button.addEventListener('click',search);
      tile.addEventListener('click',event=>{if(event.target===tile)input.focus();});
      tile.append(input,button);
    }else if(screenshotWidget){
      tile.classList.add('dock-capture');
      const buttons=document.createElement('div');
      buttons.className='capture-buttons';
      buttons.setAttribute('role','group');
      buttons.setAttribute('aria-label','スクリーンショットの撮影形式');
      for(const [label,description,capture] of screenshotModes){
        const button=document.createElement('button');
        button.type='button';button.textContent=label;button.title=description;
        button.setAttribute('aria-label',description);
        button.addEventListener('click',event=>{
          event.stopPropagation();
          capture().catch(error=>alert(String(error)));
        });
        buttons.append(button);
      }
      tile.append(label,buttons);
    }else{
      tile.append(label,value);
    }
    dock.append(tile);tiles.set(record.id,{record,tile,value});
    if(record.type==='calculator'){
      value.textContent='＋ − × ÷';
      tile.tabIndex=0;
      tile.setAttribute('role','button');
      const open=()=>{
        const bounds=window.dockVisualRect?.(tile)??tile.getBoundingClientRect();
        invoke("open_tool_widget",{x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2,tool:"calculator"})
          .catch(error=>alert(String(error)));
      };
      tile.addEventListener('click',open);
      tile.addEventListener('keydown',event=>{
        if(event.key==='Enter'||event.key===' '){event.preventDefault();open();}
      });
    }
    if(record.type==='video-service'){
      tile.classList.add('video-service-tile');
      const artwork=document.createElement('img');
      artwork.className='music-artwork video-service-icon';
      artwork.alt='';
      artwork.src='service-icons/'+record.id.slice(2)+'.png';
      tile.prepend(artwork);
      value.textContent='ミニブラウザーで開く';
      tile.tabIndex=0;
      tile.setAttribute('role','button');
      const openVideo=()=>openMiniBrowser(tile,record.url).catch(error=>alert(String(error)));
      tile.addEventListener('click',openVideo);
      tile.addEventListener('keydown',event=>{
        if(event.key!=='Enter'&&event.key!==' ')return;
        event.preventDefault();
        openVideo();
      });
    }
    if(record.type==='cloud-drive'){
      const progress=document.createElement('progress');
      progress.className='cloud-tile-progress';
      progress.max=100;progress.hidden=true;
      progress.setAttribute('aria-label','同期の進行状況');
      tiles.get(record.id).progress=progress;
      tile.classList.add('cloud-drive-tile');
      tile.append(progress);
      tile.tabIndex=0;
      tile.setAttribute('role','button');
      tile.setAttribute('aria-haspopup','dialog');
      tile.addEventListener('keydown',event=>{
        if(event.key==='Enter'||event.key===' '){event.preventDefault();tile.click();}
      });
      tile.addEventListener('click',()=>openCloudDetails(record,tile).catch(error=>alert(String(error))));
    }
    if(record.type==='action'&&!searchWidget&&!screenshotWidget)tile.addEventListener('click',()=>action(record.name).catch(error=>alert(String(error))));
    if(record.name==='Recycle Bin') {
      tile.tabIndex=0;tile.setAttribute('role','button');tile.setAttribute('aria-haspopup','menu');
      tile.title='ゴミ箱のメニューを開く';
      const openMenu=()=>invoke('open_recycle_menu').catch(error=>alert('メニューを開けませんでした: '+error));
      tile.addEventListener('click',openMenu);
      tile.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();openMenu();});
      tile.addEventListener('keydown',event=>{
        if(event.key==='Enter'||event.key===' '){event.preventDefault();openMenu();}
      });
    }
    if(record.name==='Language'){
      if(window.__DD_MACOS){
        tile.tabIndex=0;
        tile.setAttribute("role","button");
        tile.setAttribute("aria-haspopup","menu");
        tile.addEventListener("click",()=>openInputSources().catch(error=>alert(String(error))));
        tile.addEventListener("keydown",event=>{
          if(event.key==="Enter"||event.key===" "){event.preventDefault();tile.click();}
        });
      }else tile.addEventListener('click',()=>invoke('launch_app',{path:'ms-settings:regionlanguage'}));
    }
    if(record.type==='world')tile.addEventListener('click',async()=>{
      const timezone=await window.ddPrompt('タイムゾーン（例: America/New_York）',localStorage.getItem('dd.extra-timezone')||'America/New_York');
      if(!timezone)return;
      try {new Intl.DateTimeFormat('ja-JP',{timeZone:timezone}).format(new Date());localStorage.setItem('dd.extra-timezone',timezone);tickClock();}catch{alert('タイムゾーンを確認してください。');}
    });
  }
  function set(record,text) {const entry=tiles.get(record.id);if(entry&&widgetEnabled(record.id))if(entry.value.textContent!==text)entry.value.textContent=text;}
  function active(type) {return records.some(r=>r.type===type&&widgetEnabled(r.id));}
  async function action(name) {
    if(name==='Commands') {
      const command=await window.ddPrompt('起動するアプリ名、または実行ファイルのパス');if(command?.trim())invoke('launch_app',{path:command.trim()});
    } else {
      const paths={'Keyboard':'osk.exe','Notifications':'ms-actioncenter:'};
      if(paths[name])invoke('launch_app',{path:paths[name]});
    }
  }
  function tickClock() {
    const now=new Date();
    const time=[now.getHours(),now.getMinutes(),now.getSeconds()].map(n=>String(n).padStart(2,'0')).join(':');
    for(const r of records) {
      if(!widgetEnabled(r.id))continue;
      if(r.type==='clock'||r.type==='segment')set(r,time);
      if(r.name==='Clock & Weather')set(r,time+(weatherTemperature==null?'':' · '+weatherTemperature+'°'));
      if(r.type==='date') {
        if(r.name==='Day Number')set(r,String(now.getDate()));
        else if(r.name==='7 Days') {
          const day=now.getDay();set(r,['日','月','火','水','木','金','土'].map((d,i)=>i===day?'['+d+']':d).join(' '));
        } else set(r,now.toLocaleDateString('ja-JP',{month:'long',day:'numeric',weekday:'short'}));
      }
      if(r.type==='world') {
        const zone=localStorage.getItem('dd.extra-timezone')||'America/New_York';
        set(r,new Intl.DateTimeFormat('ja-JP',{timeZone:zone,hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(now));
      }
      if(r.type==='analog') {
        const item=tiles.get(r.id);item.value.innerHTML=ctx.analogSvg(now);
      }
      if(r.type==='progress') {
        const start=r.name==='Year Progress'?new Date(now.getFullYear(),0,1):r.name==='Month Progress'?new Date(now.getFullYear(),now.getMonth(),1):new Date(now.getFullYear(),now.getMonth(),now.getDate());
        const end=r.name==='Year Progress'?new Date(now.getFullYear()+1,0,1):r.name==='Month Progress'?new Date(now.getFullYear(),now.getMonth()+1,1):new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
        set(r,((now-start)/(end-start)*100).toFixed(1)+'%');
      }
      if(r.type==='action'&&!['x-search','x-screenshot-capture'].includes(r.id))set(r,r.name==='Keyboard'?'⌨':'↗');
    }
  }
  let nativeBusy=false, nativeUpdated=0, nativeCache=null;
  let recycleBusy=false;
  async function recycle() {
    const r=records.find(r=>r.name==='Recycle Bin');
    if(!r||!widgetEnabled(r.id)||recycleBusy)return;
    recycleBusy=true;
    try{set(r,(await invoke('get_recycle_count'))+' 件');}
    catch{set(r,'取得できません');}
    finally{recycleBusy=false;}
  }
  window.__TAURI__?.event.listen('recycle-bin-changed',event=>{
    if(event.payload)alert(event.payload);
    recycle();
  }).catch(()=>{});
  async function macInputSources(selected){
    if(selected)await invoke("mac_input_sources",{selected});
    const sources=await invoke("mac_input_sources");
    const record=records.find(record=>record.name==="Language");
    if(record)set(record,sources.find(source=>source.selected)?.name||"入力ソースなし");
    return sources;
  }
  async function openInputSources(){
    const sources=await macInputSources().catch(()=>[]);
    const rows=sources.slice(0,38).map(source=>[
      (source.selected?"✓ ":"")+source.name,()=>macInputSources(source.id)
    ]);
    rows.push(["キーボード設定",()=>invoke("open_system_settings",{panel:"keyboard"})]);
    return showMenu(rows);
  }
  async function native() {
    if(nativeBusy)return;
    if(!active('battery')&&!active('native'))return;
    if(window.__DD_MACOS){
      if(widgetEnabled("x-language"))await macInputSources().catch(()=>{});
      return;
    }
    let snapshot=nativeCache;
    if(!snapshot||Date.now()-nativeUpdated>=5000) {
      nativeBusy=true;
      try {snapshot=await invoke('get_native_snapshot');nativeCache=snapshot;nativeUpdated=Date.now();}catch{return;}finally{nativeBusy=false;}
    }
    if(!snapshot)return;
    for(const r of records) {
      if(!widgetEnabled(r.id))continue;
      if(r.type==='battery') {
        const n=snapshot.battery;
        set(r,n==null?'AC電源':(snapshot.charging?'⚡ ':'')+n+'%');
        const item=tiles.get(r.id);item.tile.style.setProperty('--charge',(n??100)+'%');item.tile.dataset.battery=r.name;
      }
      if(r.name==='Language')set(r,snapshot.language);
      if(r.name==='Temperature')set(r,snapshot.temperature==null?'センサー未対応':Math.round(snapshot.temperature)+'°C');
    }
  }
  let weatherBusy=false,weatherUpdated=0,weatherTemperature=null,weatherData=null;
  async function weather() {
    if(!active('weather')||weatherBusy)return;
    weatherBusy=true;
    try {
      const city=getCity();
      const url='https://api.open-meteo.com/v1/forecast?latitude='+encodeURIComponent(city.lat)+'&longitude='+encodeURIComponent(city.lon)+'&current=temperature_2m,wind_speed_10m,precipitation&hourly=temperature_2m&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset&forecast_days=4&timezone=auto';
      let data=weatherData;
      const now=new Date();
      if(!data||Date.now()-weatherUpdated>=600000) {
        data=await httpGet(url,null);weatherData=data;
        weatherUpdated=Date.now();
      }
      weatherTemperature=Math.round(data.current.temperature_2m);
      for(const r of records) {
        if(!widgetEnabled(r.id)||r.type!=='weather')continue;
        if(r.name==='Weather Details')set(r,Math.round(data.daily.temperature_2m_min[0])+'–'+Math.round(data.daily.temperature_2m_max[0])+'° · '+data.current.wind_speed_10m+' km/h');
        if(r.name==='Today & Forecast')set(r,data.daily.temperature_2m_max.slice(0,3).map((max,i)=>Math.round(data.daily.temperature_2m_min[i])+'–'+Math.round(max)+'°').join('  '));
        if(r.name==='Hourly') {
          const start=data.hourly.time.findIndex(t=>new Date(t)>=now);
          set(r,data.hourly.temperature_2m.slice(Math.max(0,start),Math.max(0,start)+6).map(n=>Math.round(n)+'°').join(' '));
        }
        if(r.name==='Sunrise & Sunset')set(r,'↑ '+data.daily.sunrise[0].slice(11,16)+'  ↓ '+data.daily.sunset[0].slice(11,16));
      }
    }catch {for(const r of records.filter(r=>r.type==='weather'))set(r,'取得できません');}
    finally {weatherBusy=false;}
  }
  async function usage(snapshot) {
    if(!active('aiusage'))return;
    let automatic=snapshot;if(!Array.isArray(automatic)){try{automatic=await window.DDUsage.fetch(invoke);}catch{automatic=[];}}
    const rows=window.DDUsage.read();
    const providers={'x-claude-usage':'claude','x-claude-plan-usage':'claude','x-chatgpt-usage':'chatgpt','x-muse-usage':'muse','x-gemini-web-usage':'gemini-web','x-gemini-usage':'gemini','x-codex-usage':'codex','x-grok-usage':'grok','x-glm-usage':'glm','x-opencode-usage':'opencode','x-opencode-plan-usage':'opencode-plan','x-cursor-usagepreview':'cursor'};
    for(const r of records.filter(r=>r.type==='aiusage'&&widgetEnabled(r.id))){
      const selected=rows.filter(row=>!providers[r.id]||row.provider===providers[r.id]);
      const entry=tiles.get(r.id);entry.tile.classList.add('ai-visual');entry.value.replaceChildren();
      if(r.id==='x-ai-limits')entry.value.append(window.createAISummary(selected,automatic));
      else for(const row of selected)entry.value.append(window.createAIQuotaTile(row,automatic));
      if(!selected.length)entry.value.textContent='項目を追加';
    }
  }
  window.addEventListener('storage',event=>{if(event.key===window.DDUsage.KEY)usage();});
  window.__TAURI__?.event?.listen('ai-usage-refreshed',event=>usage(event.payload));
  const videoServices=records.filter(record=>record.type==='video-service');
  let loadingVideoTitles=false;
  async function updateVideoTitles(){
    if(loadingVideoTitles||!videoServices.some(record=>widgetEnabled(record.id)))return;
    loadingVideoTitles=true;
    try{
      const titles=await invoke("video_titles");
      for(const record of videoServices.filter(record=>widgetEnabled(record.id))){
        const {tile,value}=tiles.get(record.id);
        const title=titles?.[record.id.slice(2)]||"";
        value.textContent=title||"ミニブラウザーで開く";
        tile.title=title?record.title+" · "+title:record.title;
        tile.setAttribute("aria-label",tile.title);
      }
    }catch{}finally{loadingVideoTitles=false;}
  }
  for(const record of videoServices)scheduleWidget(record.id,updateVideoTitles,3000);
  // One native snapshot / forecast feeds all corresponding variants.
  let lastTickSecond=-1;
  const ticker=()=>{
    const second=Math.floor(Date.now()/1000);
    if(second===lastTickSecond)return;
    lastTickSecond=second;
    tickClock();
  };
  for(const r of records) {
    if(r.type==='desktop-data'||r.type==='connected'||r.type==='video-service')continue;
    const task=r.type==='cloud-drive'?refreshCloudDrives:r.name==='Recycle Bin'?recycle:r.type==='aiusage'?usage:r.type==='battery'||r.type==='native'?native:r.type==='weather'?()=>{tickClock();return weather();}:ticker;
    const updatesEverySecond=['analog','clock','segment','world'].includes(r.type);
    scheduleWidget(r.id,task,updatesEverySecond?1000:r.type==='battery'||r.type==='native'?30000:60000);
    if(r.id==='x-clock-weather')scheduleWidget(r.id,ticker,1000);
  }
  const catalogWidgets=window.installCatalogWidgets({invoke,records,tiles,widgetEnabled,scheduleWidget});
  const nasId='x-ugreen-nas', nasKey='dd.ugreen-nas.v1';
  const nas=records.find(record=>record.id===nasId);
  let readingNas=false,searchingNas=false,autoSearchedNas=false;
  let nearbyNas=[];
  const nasFinderUrl='https://find.ugnas.com/';
  const openNasBrowser=address=>openMiniBrowser(tiles.get(nasId).tile,address,true);
  const openNasClient=()=>invoke('open_ugreen_client');
  const nasFinderActions=[
    ['UGREEN公式LAN検索を開く',()=>openNasBrowser(nasFinderUrl)],
    ['公式LAN検索を標準ブラウザーで開く',()=>invoke('launch_app',{path:nasFinderUrl})],
  ];
  function managementUrl(host){
    try{
      const url=new URL('http://'+host+':9999/');
      return url.port==='9999'&&!url.username&&!url.password&&url.pathname==='/'?url.href:'';
    }catch{return '';}
  }
  function savedManagementUrl({path,url}){
    return url||(path?.startsWith('\\\\')?managementUrl(path.split('\\')[2]):'');
  }
  function managementActions(url){
    return url?[
      ['UGOS管理画面を開く',()=>openNasBrowser(url)],
      ['UGOS管理画面を標準ブラウザーで開く',()=>invoke('launch_app',{path:url})],
    ]:[];
  }
  async function configureNasManagement(suggested='',connect=false){
    const address=await window.ddPrompt('UGOS管理画面のURL（空欄で解除）',nasConfig().url||suggested);
    if(address==null)return;
    const url=address.trim();
    if(url){
      try{const parsed=new URL(url);if(!/^https?:$/.test(parsed.protocol)||parsed.username||parsed.password)throw Error();}
      catch{alert('管理画面のURLは http:// または https:// で入力してください。');return;}
    }
    localStorage.setItem(nasKey,JSON.stringify({...nasConfig(),url}));
    if(connect&&url)await openNasBrowser(url);
  }
  function openNasDevice(host){
    const url=managementUrl(host);
    return showMenu([
      ...managementActions(url),
      ['管理画面のURLを登録',()=>configureNasManagement(url)],
      ['共有フォルダーを表示',()=>discoverNas(false,host)],
      ['機器一覧に戻る',()=>discoverNas()],
    ]);
  }
  function nasConfig(){
    try{return JSON.parse(localStorage.getItem(nasKey))||{};}catch{return {};}
  }
  async function refreshNas(){
    if(!nas||!widgetEnabled(nasId)||readingNas)return;
    const {path}=nasConfig();
    if(!path){
      if(!autoSearchedNas){autoSearchedNas=true;await discoverNas(true);}
      return;
    }
    readingNas=true;
    try{
      const {available,total}=await invoke('get_nas_storage',{path});
      if(nasConfig().path!==path)return;
      const amount=new Intl.NumberFormat('ja-JP',{maximumFractionDigits:1});
      const capacity=bytes=>bytes>=2**40?amount.format(bytes/2**40)+' TiB':amount.format(bytes/2**30)+' GiB';
      set(nas,'空き '+capacity(available));
      tiles.get(nasId).tile.title='UGREEN NAS · 空き '+capacity(available)+' / '+capacity(total);
    }catch{
      if(nasConfig().path===path)set(nas,'共有に接続できません');
    }finally{readingNas=false;}
  }
  async function connectNas(path){
    const previous=nasConfig();
    set(nas,'接続を確認中…');
    try{await invoke('get_nas_storage',{path});}
    catch{
      set(nas,previous.path?'共有に接続できません':'共有にサインインしてください');
      return showMenu([
        ['エクスプローラーで接続する',()=>invoke('launch_app',{path})],
        ['接続を再試行',()=>connectNas(path)],
        ['接続先を手動で設定',configureNas],
      ]);
    }
    if(nasConfig().path!==previous.path)return;
    localStorage.setItem(nasKey,JSON.stringify({...previous,path}));
    await refreshNas();
  }
  function nasCandidateMenu(candidates){
    const preferred=item=>/(?:ugreen|ugos|nas[-_]?dxp|dxp\d)/i.test(item.path);
    const ordered=[...candidates].sort((a,b)=>Number(preferred(b))-Number(preferred(a)));
    return ordered.filter((item,index)=>ordered.findIndex(other=>other.path.toLowerCase()===item.path.toLowerCase())===index)
      .map(item=>[item.name.slice(0,220),()=>item.kind==='host'?openNasDevice(item.path):connectNas(item.path)]);
  }
  async function discoverNas(automatic=false,host){
    if(searchingNas)return;
    searchingNas=true;
    const previous=nasConfig().path;
    if(!previous)set(nas,'ネットワークを検索中…');
    let candidates=[];
    try{
      candidates=await invoke('discover_nas',{host,mappedOnly:automatic});
    }catch{
      if(!previous)set(nas,'ネットワーク検索を再試行');
    }finally{searchingNas=false;}
    if(nasConfig().path!==previous)return;
    if(automatic){
      const mapped=candidates.filter(item=>item.kind==='mapped'&&/(?:ugreen|ugos|nas[-_]?dxp|dxp\d)/i.test(item.path));
      if(mapped.length===1){
        try{
          await invoke('get_nas_storage',{path:mapped[0].path});
          if(nasConfig().path!==previous)return;
          localStorage.setItem(nasKey,JSON.stringify({...nasConfig(),path:mapped[0].path}));
          await refreshNas();
          return;
        }catch{}
      }
      try{nearbyNas=await invoke('discover_nas',{});}catch{}
      if(nasConfig().path===previous)set(nas,nearbyNas.length?`${nearbyNas.length}件検出 · 接続先を選択`:'NASを検索');
      return;
    }
    if(!previous)set(nas,candidates.length?'接続先を選択':'共有が見つかりません');
    await showMenu([
      ...nasCandidateMenu(candidates),
      ['UGREEN NAS公式クライアントを開く',openNasClient],
      ...nasFinderActions,
      ['Windowsのネットワークを開く',()=>invoke('launch_app',{path:host?'\\\\'+host:'shell:NetworkPlacesFolder'})],
      [host?'機器一覧に戻る':'もう一度検索',()=>discoverNas()],
      ['接続先を手動で設定',configureNas],
    ]);
  }
  async function configureNas(){
    const prior=nasConfig();
    const input=await window.ddPrompt('UGREEN NASの共有フォルダー、またはネットワークドライブ\n例: \\\\ugreen-nas\\共有  または  Z:\\',prior.path||'');
    if(input==null)return;
    const path=input.trim();
    if(path&&!/^(?:[a-z]:\\?|\\\\[^\\/:?*"<>\u0000-\u001f]+\\[^\\/:?*"<>\u0000-\u001f]+\\?)$/i.test(path)){
      alert('共有フォルダーのルート、または割り当て済みドライブを入力してください。');
      return;
    }
    localStorage.setItem(nasKey,JSON.stringify({...nasConfig(),path}));
    set(nas,path?'接続を確認中…':'接続先を設定');
    await refreshNas();
  }
  function nasMenu(){
    const config=nasConfig();
    const {path}=config;
    const url=savedManagementUrl(config);
    const items=[['UGREEN NAS公式クライアントを開く',openNasClient],...managementActions(url)];
    if(!url)items.push(['管理画面のURLを入力して直接接続',()=>configureNasManagement('',true)]);
    if(path)items.push(['共有フォルダーを開く',()=>invoke('launch_app',{path:/^[a-z]:$/i.test(path)?path+'\\':path})]);
    items.push(...nasFinderActions,['管理画面のURLを設定',()=>configureNasManagement(url)]);
    if(!path)items.push(...nasCandidateMenu(nearbyNas));
    items.push(['NAS・共有フォルダーを自動検索',()=>discoverNas()],['接続先を手動で設定',configureNas]);
    if(path)items.push(['空き容量を更新',refreshNas]);
    return items;
  }
  scheduleWidget(nasId,refreshNas,60000);
  tickClock();native();weather();usage();recycle();refreshNas();
  return {refresh:()=>{tickClock();native();weather();usage();recycle();refreshNas();refreshCloudDrives();catalogWidgets.refresh();},
    menu:record=>record.id==='x-screenshot-capture'?screenshotModes.map(([,description,capture])=>[description,capture]):record.type==='cloud-drive'?cloudMenu(record):record.type==='video-service'?videoMenu(record):record.id===nasId?nasMenu():catalogWidgets.menu(record)};
};

