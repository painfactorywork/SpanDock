"use strict";
function calculate(expression){
  const text=expression.replace(/\s/g,"").replaceAll("×","*").replaceAll("÷","/").replaceAll("−","-");
  const tokens=text.match(/\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|[()+*/-]/gi)||[];
  let index=0;
  const invalid=()=>{throw new Error("式を確認してください。");};
  if(!tokens.length||tokens.join("")!==text||text.length>128)invalid();
  function factor(){
    const token=tokens[index++];
    if(token==="+")return factor();
    if(token==="-")return -factor();
    if(token==="("){
      const value=sum();
      if(tokens[index++]!==")")invalid();
      return value;
    }
    if(!token||!Number.isFinite(Number(token)))invalid();
    return Number(token);
  }
  function product(){
    let value=factor();
    while(tokens[index]==="*"||tokens[index]==="/"){
      const operator=tokens[index++];
      const operand=factor();
      value=operator==="*"?value*operand:value/operand;
    }
    return value;
  }
  function sum(){
    let value=product();
    while(tokens[index]==="+"||tokens[index]==="-"){
      const operator=tokens[index++];
      const operand=product();
      value=operator==="+"?value+operand:value-operand;
    }
    return value;
  }
  const value=sum();
  if(index!==tokens.length)invalid();
  if(!Number.isFinite(value))throw new Error("計算結果を表示できません。");
  return value;
}
const units={
  length:{mm:[.001],cm:[.01],m:[1],km:[1000],in:[.0254],ft:[.3048],mi:[1609.344]},
  mass:{mg:[.000001],g:[.001],kg:[1],oz:[.028349523125],lb:[.45359237]},
  temperature:{"°C":[1,0],"°F":[5/9,-32*5/9],K:[1,-273.15]},
  volume:{mL:[.001],L:[1],"US gal":[3.785411784]},
};
function convert(value,group,from,to){
  const [scale,offset=0]=units[group][from];
  const [targetScale,targetOffset=0]=units[group][to];
  return (value*scale+offset-targetOffset)/targetScale;
}
const formatNumber=value=>Number(value.toPrecision(12)).toString();
const expression=toolById("expression");
const answer=toolById("answer");
const calculator=toolById("calculator");
const converter=toolById("converter");
function solve(){
  try{answer.value=formatNumber(calculate(expression.value));}
  catch(error){answer.value=error.message;}
}
calculator.onsubmit=event=>{event.preventDefault();solve();};
for(const key of ["7","8","9","÷","(", "4","5","6","×",")", "1","2","3","−","⌫", "0",".","=","+","C"]){
  const button=document.createElement("button");
  button.type=key==="="?"submit":"button";
  button.textContent=key;
  if(key!=="=")button.onclick=()=>{
    if(key==="C"){expression.value="";answer.value="0";}
    else if(key==="⌫")expression.value=expression.value.slice(0,-1);
    else if(expression.value.length<128)expression.value+=key;
    expression.focus();
  };
  toolById("keys").append(button);
}
const dimension=toolById("dimension"),amount=toolById("amount"),from=toolById("from"),to=toolById("to");
function updateConversion(){
  const value=convert(amount.valueAsNumber,dimension.value,from.value,to.value);
  toolById("converted").value=Number.isFinite(value)?formatNumber(value)+" "+to.value:"—";
}
function updateUnits(){
  const labels=Object.keys(units[dimension.value]);
  for(const select of [from,to])select.replaceChildren(...labels.map(label=>new Option(label,label)));
  to.selectedIndex=1;
  updateConversion();
}
dimension.onchange=updateUnits;
converter.oninput=updateConversion;
converter.onsubmit=event=>event.preventDefault();
toolById("swap").onclick=()=>{[from.value,to.value]=[to.value,from.value];updateConversion();};
function showConverter(enabled){
  calculator.hidden=enabled;converter.hidden=!enabled;
  toolById("calculator-tab").setAttribute("aria-pressed",String(!enabled));
  toolById("converter-tab").setAttribute("aria-pressed",String(enabled));
  (enabled?amount:expression).focus();
}
toolById("calculator-tab").onclick=()=>showConverter(false);
toolById("converter-tab").onclick=()=>showConverter(true);
updateUnits();
window.dualdockContentReady(toolThemeReady,toolsApi.event.listen("tool-widget-opened",()=>{
  (converter.hidden?expression:amount).focus();
}));
