"use strict";
(()=>{
  let hours=[],locationName="";
  let clockLocal,localHour,revision=0;
  document.addEventListener("basechange",()=>{
    revision++;hours=[];selectedWind=null;
    $("hour").replaceChildren(new Option("Fetch to compare hours"));
    $("hour").disabled=true;$("hourInfo").textContent="";
    $("windBadge").textContent="· Still air";
    $("weatherStatus").textContent="Starting point changed. Fetch a new forecast.";
  });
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
    const token=revision;
    const target=$("weatherPoint").selectedIndex?visible[0]:originPlace();
    if(!target){$("weatherStatus").textContent="Select Starting point or show at least one segment.";return;}
    const latitude=target.lat.toFixed(2),longitude=target.lon.toFixed(2);
    const query=new URLSearchParams({latitude,longitude,past_days:1,forecast_days:4,
      timezone:"auto",timeformat:"unixtime",wind_speed_unit:"kmh",hourly:"wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,precipitation"});
    $("forecast").disabled=true;
    $("weatherStatus").textContent="Loading forecast…";
    try{
      const response=await fetch("https://api.open-meteo.com/v1/forecast?"+query,{signal:AbortSignal.timeout(15000)});
      if(!response.ok) throw Error("Forecast HTTP "+response.status);
      const payload=await response.json();
      if(token!==revision)return;
      const timeZone=payload.timezone||"UTC", next=forecastHours(payload,Date.now());
      clockLocal=new Intl.DateTimeFormat("en-US",{timeZone,weekday:"short",month:"short",day:"numeric",hour:"numeric",timeZoneName:"short"});
      localHour=new Intl.DateTimeFormat("en-GB",{hour:"2-digit",hourCycle:"h23",timeZone});
      hours=next;
      locationName=latitude+", "+longitude;
      $("hour").replaceChildren(...hours.map((v,i)=>new Option(clockLocal.format(v.ms)+" · "+v.speed+" km/h",i)));
      $("hour").disabled=false;
      $("hour").selectedIndex=0;
      $("hour").onchange();
      $("weatherStatus").textContent="Forecast loaded · "+timeZone+". Change the hour to rerank all segments.";
    }catch(error){
      if(token!==revision)return;
      $("weatherStatus").textContent=error.message+" Current scenario unchanged. Manual wind is available.";
    }finally{$("forecast").disabled=false;}
  };

  const results=$("results");
  function invalidate(){results.replaceChildren();}
  document.addEventListener("shortlist",invalidate);
  $("windows").oninput=invalidate;
  $("compare").onclick=()=>{
    invalidate();
    if(!hours.length){results.textContent="Fetch a forecast first.";return;}
    const first=$("firstHour").valueAsNumber,last=$("lastHour").valueAsNumber;
    if(!Number.isInteger(first)||!Number.isInteger(last)||first<0||first>last||last>23||
       [...$("windows").querySelectorAll("input")].some(el=>!el.checkValidity())){
      results.textContent="Check the start hours and limits.";return;
    }
    const optional=id=>$(id).value===""?null:$(id).valueAsNumber;
    const limits={gust:optional("maxGust"),temp:optional("minTemp"),rain:optional("maxRain")};
    const group=$("mode").value==="Group";
    const profile=activeProfile();
    const best=[];
    const now=Date.now();
    const starts=hours.map((h,i)=>({i,ms:h.ms,local:Number(localHour.format(h.ms))}))
      .filter(v=>v.ms>now&&v.local>=first&&v.local<=last);
    for(const s of visible){
      if(!s.kom||s.kom>28801||s.surface==="Unknown"||(!s.path&&s.heading==null))continue;
      let winner=null;
      for(const start of starts){
        const series=completeWindow(hours,start.i,s.kom-1,limits);
        if(!series)continue;
        const row=estimate(s,profile,group,{series});
        if(row.reserve!=null&&(!winner||row.reserve>winner.reserve))winner={...row,start};
      }
      if(winner)best.push(winner);
    }
    best.sort((a,b)=>($("terrainMode").selectedIndex===0?
      Number(a.terrain==="Small field")-Number(b.terrain==="Small field"):0)||
      ($("texture").selectedIndex===1?Number(b.texture==="Smooth")-Number(a.texture==="Smooth"):0)||b.reserve-a.reserve);
    if(!best.length){
      results.textContent="No complete forecast windows. Check limits, direction, selected record, surface and filters.";return;
    }
    const caption=document.createElement("p");
    caption.textContent="Best modeled starts at "+locationName+" · "+best.length+" of "+visible.length+" visible segments · "+$("mode").selectedOptions[0].text;
    results.append(caption);
    for(const row of best){
      const line=document.createElement("div");
      line.className="windowRow";
      const name=document.createElement("strong");
      name.textContent=row.name;
      const details=document.createElement("span");
      details.textContent=clockLocal.format(row.start.ms)+" · "+watts(group?row.assisted:row.solo)+" · "+row.reserve.toFixed(1)+"% reserve";
      line.append(name,details);
      results.append(line);
    }
  };
})();
