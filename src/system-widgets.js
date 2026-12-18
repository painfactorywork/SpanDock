"use strict";
window.installSystemWidgets=function(ctx){
  const {invoke,widgetEnabled,scheduleWidget,openMiniBrowser,getSettings,applySettings,restorePinsFor}=ctx;
  const types=new Set(['sysproc','brightness','theme','desktop','media','audio','bluetooth']);
  const records=window.DD_CATALOG.filter(r=>types.has(r.type)&&r.status==='extra');
  let processes=null,audio=null,bluetooth=[],brightness=null;
  const media=new Map();
  const musicControls=new Map();
  async function player(provider,action='read'){
    if(!window.__DD_MACOS)return null;
    try{return await invoke('mac_panel',{provider:provider||'all',action,target:null});}
    catch{return null;}
  }
  const musicSites={
    'x-youtube-music':'https://music.youtube.com/',
    'x-spotify':'https://open.spotify.com/',
    'x-apple-music':'https://music.apple.com/',
    'x-amazon-music':'https://music.amazon.co.jp/',
  };
  const mediaProvider=record=>Object.hasOwn(musicSites,record.id)?record.id.slice(2):null;
  const busy=new Set(),last=new Map();
  const enabled=type=>records.some(r=>r.type===type&&widgetEnabled(r.id));
  const quick=id=>document.querySelector('#w-quick button[data-ms="'+id+'"], .dock-center > button[data-ms="'+id+'"]');
  function item(id){return document.getElementById(id);}
  function value(id,text,percent=null){
    const tile=item(id);if(!tile||!widgetEnabled(id))return;
    const el=tile.querySelector('.extra-value');el.textContent=text;tile.classList.add('system-visual');
    let bar=tile.querySelector('.system-bar');
    if(percent!=null){if(!bar){bar=document.createElement('span');bar.className='system-bar';tile.append(bar);}bar.style.setProperty('--level',Math.max(0,Math.min(100,percent))+'%');bar.hidden=false;}
    else if(bar)bar.hidden=true;
  }
  function renderMusic(record,snapshot){
    const tile=item(record.id);
    if(!tile||!widgetEnabled(record.id))return;
    let controls=musicControls.get(record.id);
    if(!controls){
      tile.classList.add('music-widget');
      const artwork=document.createElement('button');
      artwork.className='music-artwork';
      artwork.dataset.centerControl='artwork';
      artwork.type='button';
      artwork.title='ミニプレーヤーを開く';
      artwork.setAttribute('aria-label',artwork.title);
      artwork.addEventListener('click',event=>{
        event.stopPropagation();
        openMusicPlayer(record).catch(error=>alert(String(error)));
      });
      artwork.textContent='♫';
      const cover=document.createElement('img');
      cover.alt='';
      cover.hidden=true;
      artwork.append(cover);
      const row=document.createElement('div');
      row.className='music-controls';
      const buttons={};
      for(const [action,icon,label] of [['previous','⏮','前の曲'],['toggle','▶','再生'],['stop','■','停止'],['next','⏭','次の曲']]){
        const button=document.createElement('button');
        button.type='button';button.textContent=icon;button.title=label;
        button.dataset.centerControl=action;
        button.setAttribute('aria-label',label);
        button.addEventListener('click',event=>{
          event.stopPropagation();
          controlMedia(action,mediaProvider(record)).catch(error=>alert(String(error)));
        });
        row.append(button);buttons[action]=button;
      }
      tile.append(artwork,row);
      controls={cover,buttons,thumbnail:null};
      musicControls.set(record.id,controls);
      restorePinsFor?.(record.id);
    }
    const thumbnail=snapshot?.thumbnail||null;
    if(controls.thumbnail!==thumbnail){
      controls.thumbnail=thumbnail;
      controls.cover.hidden=!thumbnail;
      if(thumbnail)controls.cover.src=thumbnail;
      else controls.cover.removeAttribute('src');
    }
    for(const [action,button] of Object.entries(controls.buttons)){
      button.disabled=!snapshot?.controls?.[action];
    }
    const toggle=controls.buttons.toggle;
    const label=snapshot?.playing?'一時停止':'再生';
    toggle.textContent=snapshot?.playing?'Ⅱ':'▶';
    toggle.title=label;
    toggle.setAttribute('aria-label',label);
  }
  const batteryText=device=>device.battery==null?'残量取得不可':device.battery+'%';
  function renderBluetooth(devices){
    bluetooth=devices;
    const label=devices.map(device=>device.name+' · '+batteryText(device));
    value('x-bluetooth',label.join(' / ')||'接続機器なし');
    item('x-bluetooth').title=label.join('\n')||'接続中の機器はありません';
    const button=quick('bluetooth');
    if(button){
      button.title='Bluetooth'+(label.length?'\n'+label.join('\n'):' · 接続機器なし');
      const battery=button.querySelector('.qs-battery');
      const known=devices.filter(device=>device.battery!=null);
      if(battery)battery.textContent=known.length===1?batteryText(known[0]):known.length>1?known.length+'台':'';
    }
  }
  function renderAudio(snapshot){
    audio=snapshot;
    value('x-audio-output',audio.volume==null?'出力機器なし':(audio.muted?'🔇 ':'🔊 ')+audio.volume+'%',audio.volume);
    value('x-microphone',audio.microphone_volume==null?'マイクなし':(audio.microphone_muted?'🎙 ミュート':'🎙 ')+(!audio.microphone_muted?audio.microphone_volume+'%':''),audio.microphone_muted?0:audio.microphone_volume);
    renderSoundButton(audio.volume,audio.muted);
  }
  function renderSoundButton(volume,muted){
    const button=quick('sound');
    if(!button)return;
    button.title=volume==null?'出力機器なし':('出力音量 '+volume+'%'+(muted?' · ミュート':'')+'（ホイールで変更）');
    button.setAttribute('aria-label',button.title);
    const icon=button.querySelector('.qs-speaker'), level=button.querySelector('.qs-volume');
    if(icon)icon.textContent=muted?'🔇':'🔊';
    if(level)level.textContent=volume==null?'':volume+'%';
  }
  async function update(type,force=false){
    const needed=enabled(type)||(widgetEnabled('w-quick')&&(type==='audio'||type==='bluetooth'&&(!window.__DD_MACOS||force)));
    if(!needed||busy.has(type)||(!force&&Date.now()-(last.get(type)||0)<2000))return;
    busy.add(type);last.set(type,Date.now());
    try{
      if(type==='sysproc'){
        processes=await invoke('get_top_processes');
        for(const id of ['x-top-cpu','x-top-ram']){const rows=id==='x-top-cpu'?processes.cpu:processes.ram,first=rows[0];value(id,first?first.name+' '+(id==='x-top-cpu'?first.cpu.toFixed(1)+'%':Math.round(first.memory/1048576)+' MB'):'取得できません',id==='x-top-cpu'&&first?first.cpu:null);item(id).title=rows.map(p=>p.name+' · '+p.cpu.toFixed(1)+'% · '+Math.round(p.memory/1048576)+' MB').join('\n');}
      }
      if(type==='audio'){
        renderAudio(await invoke('get_audio_snapshot'));
      }
      if(type==='media'){
        const active=records.filter(r=>r.type==='media'&&widgetEnabled(r.id));
        const providers=new Set(active.map(mediaProvider));
        for(const provider of providers){
          let snapshot;
          try{snapshot=await player(provider)||await invoke('get_media_snapshot',provider?{provider}:undefined);}
          catch{snapshot=null;}
          media.set(provider,snapshot);
          for(const r of active.filter(r=>mediaProvider(r)===provider)){
            const compact=r.id.includes('compact')||r.id.includes('mini');
            const track=snapshot?(snapshot.title||'再生情報')+(!compact&&snapshot.artist?' · '+snapshot.artist:''):'';
            value(r.id,track?(provider?'':snapshot.playing?'▶ ':'Ⅱ ')+track:provider?'プレーヤーを開く':'再生中のメディアなし',
              snapshot?.duration>0?snapshot.position/snapshot.duration*100:null);
            if((provider||window.__DD_MACOS)&&item(r.id)){
              item(r.id).title=track||r.title+'を開く';
              renderMusic(r,snapshot);
            }
          }
        }
      }
      if(type==='bluetooth'){
        renderBluetooth(await invoke('get_bluetooth_devices'));
      }
      if(type==='brightness'){brightness=await invoke('get_brightness');value('x-brightness','☀ '+brightness+'%',brightness);}
      if(type==='theme')value('x-theme-toggle',getSettings().theme==='light'?'☀ ライト':'☾ ダーク');
      if(type==='desktop')value('x-show-desktop','▱ デスクトップ');
    }catch(error){for(const r of records.filter(r=>r.type===type)){value(r.id,type==='brightness'?'この画面は未対応':'取得できません');item(r.id).title=String(error);}}
    finally{busy.delete(type);}
  }
  async function controlAudio(microphone,action){await invoke('audio_control',{microphone,action});await update('audio',true);}
  async function controlMedia(action,provider){
    provider=provider||media.get(null)?.source?.match(/^web:(.+)$/)?.[1];
    if(!await player(provider,action))await invoke('media_control',provider?{action,provider,source:media.get(provider)?.source||('web:'+provider)}:{action});
    await update('media',true);
  }
  // Only explicit actions should create a media browser. Each hidden site holds a renderer.
  const openMusic=record=>openMiniBrowser(item(record.id),musicSites[record.id]);
  function openMusicPlayer(record){
    const box=window.dockVisualRect?.(item(record.id))??item(record.id).getBoundingClientRect();
    return invoke('open_music_player',{provider:mediaProvider(record),x:box.left+box.width/2,y:box.top+box.height/2});
  }
  const openSettings=page=>window.__DD_MACOS
    ? invoke('open_system_settings',{panel:page})
    : invoke('launch_app',{path:'ms-settings:'+page});
  function audioItems(mic){
    const level=mic?audio?.microphone_volume:audio?.volume;
    const muted=mic?audio?.microphone_muted:audio?.muted;
    return [[(level==null?'':level+'% · ')+(muted?'ミュートを解除':'ミュート'),()=>controlAudio(mic,'mute')],
      ['音量 ＋1%',()=>controlAudio(mic,'up')],['音量 −1%',()=>controlAudio(mic,'down')]];
  }
  async function quickMenu(id,details){
    if(id==='sound'){
      await update('audio',true);
      return [...audioItems(false),['サウンド設定',()=>openSettings('sound')]];
    }
    if(id==='display'){
      const actions=[];
      let current;
      try{current=await invoke('get_brightness');}catch{}
      if(current!=null){
        actions.push(['明るさ '+current+'% · ＋10%',()=>invoke('set_brightness',{value:Math.min(100,current+10)})]);
        actions.push(['明るさ −10%',()=>invoke('set_brightness',{value:Math.max(0,current-10)})]);
      }
      return [...actions,['ディスプレイ設定',()=>openSettings('display')]];
    }
    const kind=id==='network-wifi'?'wifi':'bluetooth';
    const name=kind==='wifi'?'Wi-Fi':'Bluetooth';
    const items=[];
    let radio;
    try{radio=(await invoke('get_radio_snapshot'))[kind];}catch{}
    if(radio!=null&&(!window.__DD_MACOS||kind==="wifi")){
      items.push([name+' を'+(radio?'オフ':'オン')+'にする',async()=>{
        try{await invoke('set_radio_enabled',{kind,enabled:!radio});}
        catch(error){
          if(!window.__DD_MACOS)throw error;
          return openSettings(id);
        }
        if(kind==='bluetooth')await update('bluetooth',true);
      }]);
    }
    if(window.__DD_MACOS&&details){
      if(kind==="bluetooth"||radio!==false)items.push([
        kind==="wifi"?"周辺のWi-Fiネットワークを表示":"接続機器のバッテリーを表示",details
      ]);
      return [...items,[name+"設定",()=>openSettings(id)]];
    }
    if(kind==='wifi'&&radio!==false){
      try{
        const networks=await invoke('list_wifi_networks');
        if(!networks.length)items.push([window.__DD_MACOS?'SSIDを取得できません。位置情報の許可を確認':'周辺のSSIDが見つかりません',()=>openSettings('network-wifi')]);
        for(const network of networks){
          const detail=network.connected?'接続中':network.can_connect?network.signal+'%':'システム設定で接続';
          items.push([network.name+' · '+detail,()=>{
            if(network.connected)return;
            return network.can_connect?invoke('connect_wifi_network',{id:network.id,passwordRequired:network.password_required===true}):openSettings('network-wifi');
          }]);
        }
      }catch(error){items.push([String(error),()=>openSettings('network-wifi')]);}
    }
    if(kind==='bluetooth'){
      if(window.__DD_MACOS){
        try{renderBluetooth(await invoke('get_bluetooth_devices'));}
        catch(error){renderBluetooth([]);items.push([String(error),()=>openSettings('bluetooth')]);}
        if(!bluetooth.length&&!items.length)items.push(['電池情報に対応する接続機器がありません',()=>openSettings('bluetooth')]);
      }else await update('bluetooth',true);
      for(const device of bluetooth.slice(0,12)){
        items.push([device.name.slice(0,80)+' · '+batteryText(device),()=>openSettings('bluetooth')]);
      }
    }
    items.push([name+'設定',()=>openSettings(id)]);
    return items;
  }
  function bindVolumeWheel(element,microphone){
    if(!element)return;
    let residual=0, pending=0, busy=false, lastEvent=0;
    async function flush(){
      if(busy)return;
      busy=true;
      while(pending){
        const steps=pending;pending=0;
        try{
          const level=await invoke('adjust_audio_volume',{microphone,steps});
          if(audio)renderAudio({...audio,[microphone?'microphone_volume':'volume']:level});
          else if(!microphone)renderSoundButton(level,false);
        }catch{element.title='音量を変更できませんでした';}
      }
      busy=false;
    }
    element.addEventListener('wheel',event=>{
      if(event.ctrlKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
      event.preventDefault();event.stopPropagation();
      const now=Date.now();
      const fresh=now-lastEvent>250;
      lastEvent=now;
      const delta=-event.deltaY*(event.deltaMode===1?40:event.deltaMode===2?100:1);
      let steps;
      if(Math.abs(delta)>=40){
        residual=0;
        steps=Math.sign(delta)*Math.max(1,Math.round(Math.abs(delta)/100));
      }else if(fresh){
        residual=0;
        steps=Math.sign(delta);
      }else{
        residual+=delta;
        steps=Math.trunc(residual/100);
        residual-=100*steps;
      }
      if(!steps)return;
      pending=Math.max(-20,Math.min(20,pending+steps));
      flush();
    },{passive:false});
  }
  async function toggleTheme(){
    const settings=structuredClone(getSettings());
    settings.theme=settings.theme==='light'?'dark':'light';
    await applySettings(settings);
    await update('theme',true);
  }
  function primary(record){
    if(record?.type==='desktop')return ()=>invoke('show_desktop');
    if(record?.type==='theme')return toggleTheme;
    if(record?.type==='media'){
      const provider=mediaProvider(record);
      return async ()=>{
        if(provider)return media.get(provider)?.controls?.toggle?controlMedia('toggle',provider):openMusic(record);
        const current=await invoke('get_media_snapshot');
        const address=musicSites['x-'+(current?.source||'').replace(/^web:/,'')];
        if(current?.playing&&address)return openMiniBrowser(item(record.id),address);
        return openMusicPlayer(record);
      };
    }
    return null;
  }
  function menu(record){
    if(!types.has(record.type))return [];
    const items=[];
    if(record.type==='audio')items.push(...audioItems(record.id==='x-microphone'),['サウンド設定',()=>openSettings('sound')]);
    if(record.type==='media'){
      const provider=mediaProvider(record),snapshot=media.get(provider);
      items.push(['ミニプレーヤーを開く',()=>openMusicPlayer(record)]);
      if(!provider||snapshot?.controls?.toggle)items.push([snapshot?.playing?'一時停止':'再生',()=>controlMedia('toggle',provider)]);
      if(!provider||snapshot?.controls?.previous)items.push(['前の曲',()=>controlMedia('previous',provider)]);
      if(snapshot?.controls?.stop&&provider)items.push(['停止',()=>controlMedia('stop',provider)]);
      if(!provider||snapshot?.controls?.next)items.push(['次の曲',()=>controlMedia('next',provider)]);
      if(provider)items.push([record.title+'をミニブラウザーで開く',()=>openMusic(record)]);
    }
    if(record.type==='bluetooth'){
      for(const d of bluetooth)items.push([d.name+' · '+(d.battery==null?'残量取得不可':d.battery+'%'),()=>openSettings('bluetooth')]);
      items.push(['Bluetooth設定',()=>openSettings('bluetooth')]);
    }
    if(record.type==='brightness')items.push(['明るくする ＋10%',async()=>{if(brightness==null)await update('brightness',true);if(brightness==null)throw Error('この画面は明るさ調整に未対応です');await invoke('set_brightness',{value:Math.min(100,brightness+10)});await update('brightness',true);}],['暗くする −10%',async()=>{if(brightness==null)await update('brightness',true);if(brightness==null)throw Error('この画面は明るさ調整に未対応です');await invoke('set_brightness',{value:Math.max(0,brightness-10)});await update('brightness',true);}],['画面設定',()=>invoke('launch_app',{path:'ms-settings:display'})]);
    if(record.type==='theme')items.push(['SpanDockのライト／ダークを切り替え',toggleTheme]);
    if(record.type==='desktop')items.push(['デスクトップを表示／元に戻す',()=>invoke('show_desktop')]);
    items.push(['情報を更新',()=>update(record.type,true)]);return items;
  }
  for(const r of records){const period=r.type==='bluetooth'||r.type==='brightness'?60000:r.type==='sysproc'||r.type==='audio'||r.type==='media'?2500:30000;scheduleWidget(r.id,()=>update(r.type),period);}
  scheduleWidget('w-quick',()=>update('audio'),5000);
  scheduleWidget('w-quick',()=>update('bluetooth'),60000);
  bindVolumeWheel(quick('sound'),false);
  bindVolumeWheel(item('x-audio-output'),false);
  bindVolumeWheel(item('x-microphone'),true);
  for(const type of types)update(type);
  return {menu,primary,quickMenu,refresh:()=>Promise.all([...types].map(t=>update(t,true)))};
};
