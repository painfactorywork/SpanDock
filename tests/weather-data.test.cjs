const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('weather detail starts at the selected city’s local hour and preserves seven daily rows',async()=>{
 const window={};
 const times=Array.from({length:48},(_,i)=>`2026-11-${20+Math.floor(i/24)}T${String(i%24).padStart(2,'0')}:00`);
 const daily=Array.from({length:7},(_,i)=>`2026-11-${20+i}`);
 let requested;
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/weather-data.js'),'utf8'),{
  window,URLSearchParams,
  fetch:async url=>{
   requested=new URL(url);
   return {ok:true,json:async()=>({
    current:{time:'2026-11-20T19:30',temperature_2m:17},
    hourly:{time:times,temperature_2m:times.map((_,i)=>i)},
    daily:{time:daily},
   })};
  },
 });
 const data=await window.DDWeather.forecast({lat:35.7,lon:139.7});
 assert.equal(requested.searchParams.get('timezone'),'auto');
 assert.equal(data.current.temperature_2m,17);
 assert.equal(data.hours.length,24);
 assert.equal(data.hours[0].time,'2026-11-20T19:00');
 assert.equal(data.hours[0].temperature,19);
 assert.equal(data.hours.at(-1).time,'2026-11-21T18:00');
 assert.equal(data.days.length,7);
});
