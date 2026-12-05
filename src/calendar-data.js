"use strict";
window.DDCalendar = (() => {
  const key="dd.cal.feeds";
  const legacyKey="dd.cal";
  const palette=["#78aaff","#57c6ac","#ec9475","#bd9af2","#e7b55d","#ed94be"];
  function feeds(){
    try{
      const saved=JSON.parse(localStorage.getItem(key));
      if(Array.isArray(saved))return saved.filter(item=>item&&typeof item.url==="string");
    }catch{}
    const url=localStorage.getItem(legacyKey);
    return url?[{url,name:"",color:""}]:[];
  }
  function color(value){
    const candidate=(value||"").trim();
    if(/^#[0-9a-f]{6}$/i.test(candidate))return candidate;
    if(/^#[0-9a-f]{3}$/i.test(candidate))return "#"+[...candidate.slice(1)].map(ch=>ch+ch).join("");
    if(/^[a-z]+$/i.test(candidate)&&!(/^(transparent|currentcolor|inherit|initial|unset|revert)$/i.test(candidate))
       &&globalThis.CSS?.supports("color",candidate))return candidate;
    return "";
  }
  function property(lines,name){
    return lines.find(line=>line.split(/[;:]/,1)[0].toUpperCase()===name)?.replace(/^[^:]*:/,"").trim()||"";
  }
  function save(items){localStorage.setItem(key,JSON.stringify(items));}

  const dayKey=date=>[date.getFullYear(),date.getMonth()+1,date.getDate()].join("-");
  const clean=text=>text.replace(/\\([nN,;\\])/g,(_,escape)=>/[nN]/.test(escape)?"\n":escape);

  function parseDate(line){
    const parts=line.match(/^DT(?:START|END)([^:]*):(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/i);
    if(!parts)return null;
    const [,parameters,y,m,d,h,minute,second,z]=parts;
    const fields=[+y,+m-1,+d,+(h||0),+(minute||0),+(second||0)];
    if(!h)return {date:new Date(...fields),allDay:true};
    if(z)return {date:new Date(Date.UTC(...fields)),allDay:false};
    const zone=parameters.match(/;TZID="?([^";]+)"?/i)?.[1];
    if(zone){
      try{
        const formatter=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"numeric",day:"numeric",hour:"numeric",minute:"numeric",second:"numeric",hourCycle:"h23"});
        const target=Date.UTC(...fields);
        let guess=target;
        for(let i=0;i<2;i++){
          const p=Object.fromEntries(formatter.formatToParts(new Date(guess)).map(({type,value})=>[type,Number(value)]));
          guess+=target-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
        }
        return {date:new Date(guess),allDay:false};
      }catch{}
    }
    return {date:new Date(...fields),allDay:false};
  }
  function parse(text,feed={},index=0){
    const events=[];
    const unfolded=text.replace(/\r?\n[ \t]/g,"");
    const header=unfolded.split(/^BEGIN:(?:VEVENT|VTODO|VJOURNAL|VTIMEZONE)\s*$/im,1)[0].split(/\r?\n/);
    const name=feed.name||clean(property(header,"X-WR-CALNAME")||property(header,"NAME"))||"カレンダー "+(index+1);
    const calendarColor=color(feed.color)||color(property(header,"COLOR"))||color(property(header,"X-WR-CALCOLOR"))||palette[index%palette.length];
    for(const match of unfolded.matchAll(/^BEGIN:VEVENT\r?\n([\s\S]*?)^END:VEVENT\s*$/gim)){
      const lines=match[1].split(/\r?\n/);
      if(lines.some(line=>/^STATUS:CANCELLED$/i.test(line)))continue;
      const start=parseDate(lines.find(line=>/^DTSTART[;:]/i.test(line))||"");
      if(!start||!Number.isFinite(+start.date))continue;
      const end=parseDate(lines.find(line=>/^DTEND[;:]/i.test(line))||"")?.date;
      const title=lines.find(line=>/^SUMMARY[;:]/i.test(line))?.replace(/^[^:]*:/,"")||"予定";
      events.push({start:start.date,end,allDay:start.allDay,title:clean(title).slice(0,240),calendar:name,color:color(property(lines,"COLOR"))||calendarColor});
    }
    return events.sort((a,b)=>a.start-b.start);
  }
  async function read(invoke){
    const sources=feeds();
    const results=await Promise.allSettled(sources.map(async (feed,index)=>{
      const body=await invoke("http_get",{url:feed.url,bearer:null});
      if(!/^BEGIN:VCALENDAR\s*$/im.test(body))throw Error("Invalid calendar");
      return parse(body,feed,index);
    }));
    return {subscribed:sources.length>0,failed:results.filter(result=>result.status==="rejected").length,
      events:results.flatMap(result=>result.status==="fulfilled"?result.value:[]).sort((a,b)=>a.start-b.start)};
  }
  function onDay(event,day){
    const start=new Date(day.getFullYear(),day.getMonth(),day.getDate());
    const next=new Date(day.getFullYear(),day.getMonth(),day.getDate()+1);
    return event.start<next && (event.end>event.start ? event.end>start : event.start>=start);
  }
  return {key,legacyKey,dayKey,read,onDay,parse,feeds,save,palette};
})();
