"use strict";
(()=>{
  let hours=[],locationName="";
  const clockLocal=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",weekday:"short",month:"short",day:"numeric",hour:"numeric",timeZoneName:"short"});
  function setWind(value,label){
    selectedWind=value;
    $("windBadge").textContent="· "+(value?value.speed+" km/h from "+value.from+"° "+label:"Still air");
    draw();
  }
  $("applyWind").onclick=()=>{
    const from=$("direction").valueAsNumber,speed=$("windSpeed").valueAsNumber;
    if(!(from>=0&&from<=360&&speed>=0&&speed<=150)){
      $("weatherStatus").textContent="Enter a direction from 0 to 360 and speed from 0 to 150 km/h.";return;
    }
    $("hourInfo").textContent="";
    $("hour").selectedIndex=-1;
    setWind(speed?{from,speed}:null,"(manual)");
  };
  $("clearWind").onclick=()=>{
    $("hourInfo").textContent="";$("hour").selectedIndex=-1;setWind(null,"");
  };
  const fmt=(value,suffix)=>Number.isFinite(value)?value.toFixed(1)+suffix:"unknown";
  $("hour").onchange=()=>{
    const hour=hours[$("hour").selectedIndex];
    if(!hour)return;
    $("hourInfo").textContent=locationName+" · "+fmt(hour.temp," °C")+" · gusts "+fmt(hour.gust," km/h")+" · preceding 24 h precipitation "+fmt(hour.rain," mm");
    setWind(hour,clockLocal.format(hour.ms));
  };
  $("forecast").onclick=async()=>{
    const target=$("weatherPoint").selectedIndex?visible[0]:{lat:44.986,lon:-93.276};
    if(!target){$("weatherStatus").textContent="Select North Loop or show at least one segment.";return;}
    const latitude=target.lat.toFixed(2),longitude=target.lon.toFixed(2);
    const query=new URLSearchParams({latitude,longitude,past_days:1,forecast_days:4,
      timeformat:"unixtime",wind_speed_unit:"kmh",hourly:"wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,precipitation"});
    $("forecast").disabled=true;
    $("weatherStatus").textContent="Loading forecast…";
    try{
      const response=await fetch("https://api.open-meteo.com/v1/forecast?"+query,{signal:AbortSignal.timeout(15000)});
      if(!response.ok) throw Error("Forecast HTTP "+response.status);
      hours=forecastHours(await response.json(),Date.now());
      locationName=latitude+", "+longitude;
      $("hour").replaceChildren(...hours.map((v,i)=>new Option(clockLocal.format(v.ms)+" · "+v.speed+" km/h",i)));
      $("hour").disabled=false;
      $("hour").selectedIndex=0;
      $("hour").onchange();
      $("weatherStatus").textContent="Forecast loaded. Change the hour to rerank all segments.";
    }catch(error){
      $("weatherStatus").textContent=error.message+" Current scenario unchanged. Manual wind is available.";
    }finally{$("forecast").disabled=false;}
  };
})();
