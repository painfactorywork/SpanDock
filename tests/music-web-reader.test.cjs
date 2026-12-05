const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const reader = fs.readFileSync(require.resolve('../src/music-web-reader.js'),'utf8');

test('music mini-browser reports only its player and handles supported controls', async () => {
 const listeners = new Map();
 const window = {addEventListener(name,fn){listeners.set(name,fn);}};
 window.top = window;
 const media = {
  paused:false,ended:false,readyState:4,currentTime:15,duration:120,
  pause(){this.paused=true;},
 };
 let lyric="Test lyric line";
 const document = {
  head:{}, title:'Music page',
  addEventListener(){},
  querySelector(selector){return selector.includes("lyrics-line-active")?{textContent:lyric}:null;},
  querySelectorAll(){return [media];},
 };
 const mediaSession = {
  metadata:{title:'Track',artist:'Artist',artwork:[{src:'https://i.scdn.co/image/cover'}]},
  setActionHandler(){},
 };
 let report;
 let next = false;
 vm.runInNewContext(reader,{
  window,document,location:{hostname:'open.spotify.com',protocol:'https:'},
  navigator:{mediaSession},setInterval(callback){report=callback;},setTimeout(){},
 });
 mediaSession.setActionHandler('nexttrack',() => {next=true;});
 report();
 const data = JSON.parse(document.title.slice('DualDockMusic:'.length));
 assert.equal(data.title,'Track');
 assert.equal(data.lyrics,'Test lyric line');
 assert.equal(data.playing,true);
 lyric='Next lyric line';
 report();
 assert.equal(JSON.parse(document.title.slice('DualDockMusic:'.length)).lyrics,lyric);
 assert.equal(data.position,15);
 assert.equal(data.controls.next,true);
 const action = listeners.get('dualdock-music-action');
 await action({detail:'next'});
 assert.equal(next,true);
 await action({detail:'stop'});
 assert.equal(media.paused,true);
 assert.equal(media.currentTime,0);
});

test('unrelated mini-browser pages do not expose music controls', () => {
 const window={};
 window.top=window;
 vm.runInNewContext(reader,{window,location:{hostname:'example.com',protocol:'https:'}});
});

function spotifyWebPlayer({button, mediaSession}) {
 const listeners = new Map();
 const window = {addEventListener(name, fn){listeners.set(name,fn);}};
 window.top=window;
 const document={head:{},title:'Spotify',addEventListener(){},querySelectorAll(){return [];},
  querySelector(selector){return selector.includes('control-button-playpause')?button:null;}};
 let report;
 vm.runInNewContext(reader,{
  window,document,location:{hostname:'open.spotify.com',protocol:'https:'},
  navigator:{mediaSession},setInterval(fn){report=fn;},setTimeout(){},
 });
 return {report:()=>{report();return JSON.parse(document.title.slice('DualDockMusic:'.length));},
  stop:()=>listeners.get('dualdock-music-action')({detail:'stop'})};
}

test('Spotify stop pauses a player with an off-DOM audio element without restarting it',async()=>{
 let label='一時停止', clicks=0;
 const button={getAttribute(){return label;},click(){clicks++;label='再生';}};
 const player=spotifyWebPlayer({button,mediaSession:{metadata:{title:'Track'},playbackState:'playing'}});
 assert.equal(player.report().controls.stop,true);
 await player.stop();
 assert.equal(player.report().playing,false);
 assert.equal(player.report().controls.stop,false);
 await player.stop();
 assert.equal(clicks,1);
});

test('Spotify stop uses a Media Session pause handler when there is no stop handler',async()=>{
 const mediaSession={metadata:{title:'Track'},playbackState:'playing',setActionHandler(){}};
 const player=spotifyWebPlayer({mediaSession});
 let requested;
 mediaSession.setActionHandler('pause',event=>{
  requested=event.action;
  mediaSession.playbackState='paused';
 });
 assert.equal(player.report().controls.stop,true);
 await player.stop();
 assert.equal(requested,'pause');
 assert.equal(player.report().playing,false);
});

test('Spotify lyric changes trigger a fresh report before the polling interval',()=>{
 const callbacks=[], listeners={};
 let observer, line='first';
 const window={addEventListener(name,fn){listeners[name]=fn;}};
 window.top=window;
 const document={head:{},title:'Spotify',addEventListener(){},querySelector(){return {textContent:line};},querySelectorAll(){return [];}};
 vm.runInNewContext(reader,{
  window, document, location:{hostname:'open.spotify.com',protocol:'https:'},
  navigator:{mediaSession:{metadata:{title:'Track'}}},setInterval(){},
  MutationObserver:class{constructor(fn){observer=fn;}observe(){}},
  setTimeout(fn,delay){callbacks.push({fn,delay});}
 });
 for(const text of ['first','second']){
  line=text;
  observer([{target:{closest(){return true;}}}]);
  assert.equal(JSON.parse(document.title.slice('DualDockMusic:'.length)).lyrics,text);
 }
});

test('scrolling unsynchronised lyrics cannot select the next verse',()=>{
 const window={addEventListener(){}};window.top=window;
 const document={head:{},title:'Spotify',addEventListener(){},querySelector(){return null;},
  querySelectorAll(selector){return selector==='audio,video'?[]:[{textContent:'Wrong verse',getBoundingClientRect:()=>({top:490,bottom:510,height:20})}];}};
 let report;
 vm.runInNewContext(reader,{window,document,innerHeight:1000,location:{hostname:'open.spotify.com',protocol:'https:'},
  navigator:{mediaSession:{metadata:{title:'Track'}}},setInterval(fn){report=fn;},setTimeout(){}});
 report();
 assert.equal(JSON.parse(document.title.slice('DualDockMusic:'.length)).lyrics,'');
});
