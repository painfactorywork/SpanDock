"use strict";
window.DDWeather=(()=>{
  const key="dd.city";
  const codes={
    0:["快晴","☀️"],1:["晴れ","🌤️"],2:["一部曇り","⛅"],3:["曇り","☁️"],
    45:["霧","🌫️"],48:["霧","🌫️"],51:["霧雨","🌦️"],53:["霧雨","🌦️"],55:["霧雨","🌦️"],
    56:["着氷性の霧雨","🌧️"],57:["着氷性の霧雨","🌧️"],61:["雨","🌧️"],63:["雨","🌧️"],65:["強い雨","🌧️"],
    66:["着氷性の雨","🌧️"],67:["着氷性の雨","🌧️"],71:["雪","🌨️"],73:["雪","🌨️"],75:["大雪","❄️"],77:["雪","🌨️"],
    80:["にわか雨","🌦️"],81:["にわか雨","🌦️"],82:["激しい雨","⛈️"],85:["にわか雪","🌨️"],86:["強いにわか雪","🌨️"],
    95:["雷雨","⛈️"],96:["ひょうを伴う雷雨","⛈️"],99:["ひょうを伴う雷雨","⛈️"],
  };
  function city(){
    try {
      const saved=JSON.parse(localStorage.getItem(key));
      if(typeof saved?.name==="string"&&Number.isFinite(saved.lat)&&Number.isFinite(saved.lon))return saved;
    }catch{}
    return {name:"東京",lat:35.6895,lon:139.6917};
  }
  const code=value=>codes[value]||["不明","—"];
  async function forecast(location){
    const params=new URLSearchParams({
      latitude:location.lat,longitude:location.lon,timezone:"auto",forecast_days:7,
      current:"temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code",
      hourly:"temperature_2m,weather_code,precipitation_probability",
      daily:"weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    });
    const response=await fetch("https://api.open-meteo.com/v1/forecast?"+params);
    if(!response.ok)throw Error("予報を取得できません");
    const {current,hourly,daily}=await response.json();
    if(!current||!hourly?.time?.length||!daily?.time?.length)throw Error("予報データがありません");
    const localHour=current.time?.slice(0,13);
    const firstHour=Math.max(0,hourly.time.findIndex(time=>time.slice(0,13)>=localHour));
    const hours=hourly.time.slice(firstHour,firstHour+24).map((time,i)=>{
      const index=firstHour+i;
      return {time,code:hourly.weather_code?.[index],temperature:hourly.temperature_2m?.[index],
        rain:hourly.precipitation_probability?.[index]};
    });
    const days=daily.time.slice(0,7).map((date,i)=>({
      date,code:daily.weather_code?.[i],high:daily.temperature_2m_max?.[i],
      low:daily.temperature_2m_min?.[i],rain:daily.precipitation_probability_max?.[i],
    }));
    return {current,hours,days};
  }
  return {key,city,code,forecast};
})();
