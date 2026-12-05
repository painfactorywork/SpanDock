"use strict";
window.DDCloudStatus=(()=>{
  const providers={
    dropbox:/\bDropbox\b/i,
    onedrive:/\bOneDrive\b/i,
    "google-drive":/\bGoogle Drive\b|Google ドライブ/i,
    "icloud-drive":/\biCloud\b/i,
    box:/^Box(?: Drive)?(?:\s|$)/i,
    "amazon-photos":/\bAmazon Photos\b|Amazonフォト/i,
  };
  function providerIcon(icons,provider){
    const brand=providers[provider];
    if(!brand)return null;
    return icons.find(icon=>brand.test(String(icon.tooltip||"").normalize("NFKC")))||null;
  }
  function transfer(icons,provider){
    const brand=providers[provider];
    if(!brand)return null;
    for(const icon of icons){
      const text=String(icon.tooltip||"").normalize("NFKC");
      if(!brand.test(text)||/一時停止中|同期を一時停止|syncing paused|sync paused|sync is paused/i.test(text))continue;
      const phase=/ダウンロード(?:中|しています)|\bdownloading\b/i.test(text)?"ダウンロード中":
        /アップロード(?:中|しています)|\buploading\b/i.test(text)?"アップロード中":
        /同期(?:中|しています)|転送(?:中|しています)|\b(?:syncing|transferring)\b/i.test(text)?"同期中":null;
      if(!phase)continue;
      const percent=text.match(/(\d+(?:\.\d+)?)\s*%/);
      const count=text.match(/([\d,]+)\s*(?:件|個のファイル|\bfiles?\b|\bitems?\b)/i);
      const value=percent?Math.min(100,Number(percent[1])):null;
      const details=[value!==null?value+"%":"",count?count[1]+"件":""].filter(Boolean);
      return {value,label:[phase,...details].join(" ")};
    }
    return null;
  }
  function transferDetails(report){
    const files=new Set(),transfers=[];
    const lines=String(report||"").split(/\r?\n/).map(line=>line.trim());
    if(lines.some(line=>/一時停止|sync(?:ing)? (?:is )?paused/i.test(line)))return {files:[],transfers};
    for(const line of lines){
      const active=line.match(/^(?:(?:Dropbox|iCloud(?: Drive)?|OneDrive|Google Drive|Google ドライブ|Box(?: Drive)?|Amazon Photos)[\s:：–—-]+)?(?:(uploading|downloading|syncing|transferring)\b|(アップロード中|ダウンロード中|同期中|転送中))[\s:：…]*/i);
      if(!active)continue;
      const label={uploading:"アップロード",downloading:"ダウンロード",syncing:"同期",transferring:"転送"}[active[1]?.toLowerCase()]||active[2];
      const raw=line.slice(active[0].length);
      const text=raw.normalize("NFKC");
      const count=text.match(/([\d,]+)\s*(?:files?\b|items?\b|件|個のファイル|ファイル)(?=\s|[),…]|\.{3}|$)/i);
      const speed=text.match(/([\d,.]+\s*(?:[KMGT]i?B|B)\s*\/\s*(?:sec|s|秒))/i);
      const eta=text.match(/(?:残り時間|あと|残り)\s*[:：]?\s*((?:\d+\s*(?:日|時間|分|秒)\s*)+)|((?:\d+\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\s*)+)\s+(?:left|remaining)/i);
      const amount=text.match(/([\d,.]+\s*(?:[KMGT]i?B|B)\s*(?:\/|of)\s*[\d,.]+\s*(?:[KMGT]i?B|B))\b/i);
      const progress=text.match(/(\d+(?:\.\d+)?)\s*%/);
      const quoted=raw.match(/^(?:"([^"]+)"|「([^」]+)」|“([^”]+)”)/);
      const name=raw.replace(/\s+\(.*\)$/, "").replace(/(?:\.{3}|…)$/, "").trim();
      const hasMetrics=count||speed||eta||amount||progress;
      const filename=quoted?.slice(1).find(Boolean)||
        ((!hasMetrics||name!==raw)&&!count&&/(?:[\\/]|[.][\p{L}\p{N}]{1,16}$)/u.test(name)?name:null);
      if(filename)files.add(filename);
      const fields=[
        count&&[/remaining|残り|残っています/i.test(text)?"残り":"ファイル",count[1]+"件"],
        speed&&["速度",speed[1]],
        eta&&["残り時間",(eta[1]||eta[2]).trim()],
        amount&&["転送量",amount[1]],
        progress&&["進捗",Math.min(100,Number(progress[1]))+"%"],
      ].filter(Boolean);
      if(fields.length)transfers.push({label,fields});
    }
    return {files:[...files],transfers};
  }
  function driveFor(folder,disks){
    if(!folder)return null;
    const normalize=path=>path.replaceAll("/","\\").replace(/\\+$/,"").toLowerCase()+"\\";
    const path=normalize(folder);
    return disks.filter(item=>item.mount&&path.startsWith(normalize(item.mount)))
      .sort((a,b)=>b.mount.length-a.mount.length)[0]||null;
  }
  function renderProgress(bar,status){
    bar.hidden=!status;
    if(status?.value!=null)bar.value=status.value;
    else bar.removeAttribute("value");
  }
  return {providerIcon,transfer,transferDetails,driveFor,renderProgress};
})();
