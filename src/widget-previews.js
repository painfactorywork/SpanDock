"use strict";
window.makeWidgetPreview=function(item){
 const box=document.createElement('div');box.className='widget-preview';box.setAttribute('aria-hidden','true');
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 168 84');
 const draw=(tag,attrs,text)=>{const el=document.createElementNS(ns,tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,value);if(text!=null)el.textContent=text;svg.append(el);return el;};
 const rect=(x,y,w,h,fill,r=5)=>draw('rect',{x,y,width:w,height:h,rx:r,fill});
 const text=(x,y,value,size=12,color='#edf0f8',weight=500)=>draw('text',{x,y,fill:color,'font-size':size,'font-weight':weight,'font-family':'Segoe UI,Meiryo,sans-serif'},value);
 const line=(x1,y1,x2,y2,color='#78aaff',width=2)=>draw('line',{x1,y1,x2,y2,stroke:color,'stroke-width':width,'stroke-linecap':'round'});
 const id=item[0],name=item[1],category=item[2];const accent='var(--accent,#78aaff)';
 const snsIcon={'w-sns':'x','w-sns-youtube':'youtube','w-sns-instagram':'instagram','x-tiktok':'tiktok','x-whatsapp':'whatsapp'}[id];
 const brandImage=(file,x,y,size)=>draw('image',{href:'service-icons/'+file+'.png',x,y,width:size,height:size});
 rect(0,0,168,84,'#131720',9);text(10,13,'見本',8,'#7f899d');
 if(id==='w-tray'){
  text(12,31,'常駐アプリ',9,'#8c9db8');['#79baff','#a995ff','#79d6ac','#ffcc7e','#e994ac','#b6c2d9'].forEach((color,i)=>{rect(12+i*25,42,20,20,'#253045',5);draw('circle',{cx:22+i*25,cy:52,r:4,fill:color});});
 }else if(id==='x-language'){
  text(18,47,'日本語',25,accent,650);text(105,47,'ENG',14,'#8592aa');text(19,68,'入力言語の切り替え',8,'#8592aa');
 }else if(id==='x-temperature'){
  draw('circle',{cx:43,cy:48,r:24,fill:'#29242b',stroke:'#ffb572','stroke-width':3});text(25,54,'52°',19,'#ffbf80',650);text(84,43,'CPU温度',10,'#a6b1c5');text(84,62,'センサー',10,'#7b8ca8');
 }else if(id==='w-disk'){
  text(13,35,'C:',15,accent,650);text(49,35,'空き  128 GB',12);rect(13,48,140,10,'#283248',4);rect(13,48,86,10,accent,4);text(13,71,'ストレージ',8,'#8592aa');
 }else if(id==='w-quick'){
  ['Wi-Fi','BT','画面','音声'].forEach((label,i)=>{rect(10+i*38,30,33,31,i<2?'#324b70':'#283248',8);text(14+i*38,50,label,8,i<2?'#c5deff':'#95a4bb');});
 }else if(id==='w-cal'){
  rect(12,25,43,46,'#283248',6);text(24,42,'NOV',8,'#8aa9db');text(21,62,'17',21,'#f0f2ff',650);text(68,39,'次の予定',9,'#92a4bf');text(68,57,'14:00  会議',13);
 }else if(category==='時計'){
  if(id==='x-7-days'){
   [...'月火水木金土日'].forEach((day,i)=>{const x=9+22*i;rect(x,30,18,29,i===2?'#3a5a88':'#263145',4);text(x+4,49,day,10);});
  }else if(id==='x-today'){
   text(16,37,'今日',10,'#a6b1c5');text(16,62,'11月17日',22,'#edf0f8',650);
  }else if(id==='x-flip-clock'){
   ['13','45','08'].forEach((digits,i)=>{const x=11+i*50;rect(x,26,45,41,'#283145',5);text(x+7,56,digits,25,'#edf0f8',650);line(x,47,x+45,47,'#4d5a70',1);});
  }else if(id==='x-segment-clock'){
   rect(9,25,150,44,'#151c2c',5);text(18,56,'13:45:08',27,'#8fd5ff',650).setAttribute('font-family','Consolas, monospace');
  }else if(id==='x-clock-weather'){
   text(14,51,'13:45:08',22,'#edf0f8',650);draw('circle',{cx:122,cy:41,r:8,fill:'#ffd879'});text(112,65,'22°',13);
  }else if(/analog|アナログ/.test(id+name)){draw('circle',{cx:84,cy:47,r:26,fill:'#232b3c',stroke:'#4a5870'});for(let i=0;i<12;i++){const a=i*Math.PI/6;line(84+Math.sin(a)*22,47-Math.cos(a)*22,84+Math.sin(a)*24,47-Math.cos(a)*24,'#8f9bb1',1);}line(84,47,74,34,'#fff',3);line(84,47,101,42,accent,2);line(84,47,85,66,'#ffaf6e',1);}
  else if(/world|世界/.test(id+name)){['TOKYO','LONDON','NEW YORK'].forEach((city,i)=>{text(10+i*53,35,city,6,'#8191ac');text(10+i*53,56,['13:45','04:45','23:45'][i],15);});}
  else if(/Date|日付|Day Number/.test(name)){rect(62,22,44,54,'#edf0f7',6);rect(62,22,44,15,accent,4);text(72,33,'NOV',8,'#111');text(70,64,'17',27,'#263047',700);}
  else {text(15,55,'13:45:08',29,'#edf0f8',650);text(16,71,'秒まで表示 · クリックで拡大',9,'#8a96ad');}
 }else if(category==='天気'||id==='w-weather'){
  draw('circle',{cx:40,cy:42,r:12,fill:'#ffd879'});for(let i=0;i<8;i++){const a=i*Math.PI/4;line(40+Math.sin(a)*16,42+Math.cos(a)*16,40+Math.sin(a)*20,42+Math.cos(a)*20,'#ffd879',2);}
  text(76,51,'22°',30,'#edf0f8',650);text(76,67,'晴れ  18–25°',9,'#8e9cb4');
 }else if(/battery|Battery|バッテリー/.test(id+name)){
  rect(30,29,100,33,'#263145',7);rect(35,34,71,23,'#73d6a0',3);rect(132,39,5,13,'#53637d',2);text(64,51,'76%',16,'#102519',700);
 }else if(id==='w-sys'||category==='システム'||/Storage|ディスク/.test(name)){
  ['CPU','RAM','NET'].forEach((label,i)=>{text(13,30+i*19,label,8,'#a1afc6');rect(47,22+i*19,105,8,'#263145',3);rect(47,22+i*19,[57,78,36][i],8,[accent,'#b296fb','#65d1bb'][i],3);});
 }else if(category==='動画配信'){
  rect(9,24,150,46,'#253046',8);
  brandImage(id.slice(2),16,31,32);
  text(54,44,name,11,'#edf0f8',650);
  text(54,58,'ミニブラウザーで開く',9,'#a6b1c5');
 }else if(snsIcon){
  brandImage(snsIcon,17,30,32);
  if(id==='x-whatsapp'){text(65,46,'WhatsApp',13);text(65,62,'チャットを開く',9,'#8a96ad');}
  else {text(65,34,name,10,'#a6b1c5');text(65,55,'12.4K',19,'#edf0f8',650);text(113,55,id==='w-sns-youtube'?'登録者':'フォロワー',8,'#a6b1c5');}
 }else if(category==='メディア'){
  rect(10,23,148,48,'#242e42',7);
  if(/output|microphone/i.test(id+name)){
   text(20,41,name,10,'#a6b1c5');text(120,41,'65%',11);
   rect(20,53,128,6,'#3b4962',3);rect(20,53,83,6,accent,3);
  }else{
   rect(17,30,30,30,'#46649a',5);text(26,52,'♪',19);
   text(53,41,name.length>22?'Now Playing':name,9,'#a6b1c5');
   text(53,57,'サンプル曲',11);text(115,57,'◀ Ⅱ ▶',9);
  }
 }else if(category==='クラウドドライブ'){
  rect(9,23,150,48,'#242e42',7);text(16,40,name,11,'#edf0f8',650);
  text(16,55,id==='x-dropbox'?'同期中 · 3件':'ローカルフォルダーを開く',9,'#a6b1c5');
  if(id==='x-dropbox'){rect(16,61,135,4,'#3b4962',2);rect(16,61,84,4,accent,2);}
 }else if(id==='x-calculator'){
  rect(10,23,148,49,'#242e42',7);text(18,42,'電卓・単位換算',11,'#a6b1c5');text(18,61,'2.5 km  →  2,500 m',13);
 }else if(category==='AI'){
  text(13,33,name.length>22?name.slice(0,21)+'…':name,9,'#a5b1c8');text(116,34,'63%',14,accent,650);rect(13,45,141,9,'#283248',4);rect(13,45,89,9,accent,4);text(13,69,'次のリセット  2時間後',8,'#8695ad');
 }else if(/todo|ToDo|Todos/.test(id+name)){
  for(let i=0;i<3;i++){rect(15,24+i*18,9,9,i===0?'#70cfa1':'#273349',2);line(33,28+i*18,143-i*17,28+i*18,i===0?'#64758f':'#9aa7bb',3);}
 }else if(/memo|Notes|メモ/.test(id+name)){
  rect(28,21,112,53,'#332f28',5);text(39,38,'今日のメモ',11,'#f0d9aa');line(40,49,126,49,'#9e8863',2);line(40,60,103,60,'#9e8863',2);
 }else if(/pomo|timer|Timer|Stopwatch|ポモドーロ/.test(id+name)){
  draw('circle',{cx:45,cy:47,r:24,fill:'#262032',stroke:accent,'stroke-width':3});text(28,52,'25',19,'#eee',650);text(82,45,'集中タイム',10,'#b6bfd0');text(82,63,'25:00',20,accent,650);
 }else if(id==='x-search'){
  rect(12,31,136,28,'#253046',7);text(22,49,'アプリ・ファイルを検索',9,'#b6bfd0');text(151,51,'⌕',18,accent,650);
 }else if(/apps|Search|Commands|アプリ|検索/.test(id+name)){
  ['#64afff','#b68bfa','#69d5ae','#ffbd72'].forEach((color,i)=>{rect(14+i*37,31,28,28,'#263145',7);rect(20+i*37,37,16,16,color,4);});
 }else{
  const chart=/chart|株価|為替|暗号資産/i.test(id+name);
  text(12,31,name.length>23?name.slice(0,22)+'…':name,10,'#c1cde0',650);
  if(chart){
   draw('path',{d:'M12 65 L29 57 L43 60 L58 50 L73 54 L90 43 L105 47 L124 37 L143 43 L156 36',fill:'none',stroke:accent,'stroke-width':2.5,'stroke-linejoin':'round'});
   line(12,71,156,71,'#293348',1);
  }else{
   rect(11,42,146,25,'#242e42',6);
   text(18,59,category||'ウィジェット',10,'#c1cde0');
   text(142,59,'›',11,accent);
  }
 }
 box.append(svg);return box;
};
