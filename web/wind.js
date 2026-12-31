"use strict";
if(typeof module!=="undefined") var {leg}=require("./geo");

// Wind direction is the bearing FROM which air arrives, in degrees clockwise from north.
// Estimate along-track drag as relative airspeed magnitude times its forward component.
function relativeDrag(s,speed,wind){
  if(!wind?.speed) return {pressure:speed**2,head:0};
  let total=0,pressure=0,head=0;
  const windMs=wind.speed/3.6;
  function add(m,bearing){
    const component=windMs*Math.cos((bearing-wind.from)*Math.PI/180);
    const relative=Math.sqrt(Math.max(0,speed**2+windMs**2+2*speed*component));
    pressure+=Math.max(0,speed+component)*relative*m;
    head+=component*m;
    total+=m;
  }
  if(s.path){
    for(let i=1;i<s.path.length;i++){
      const d=leg(s.path[i-1],s.path[i]);
      add(d.m,d.bearing);
    }
  }else if(Number.isFinite(s.heading)) add(1,s.heading);
  if(!total)return null;
  return {pressure:pressure/total,head:3.6*head/total};
}

function forecastHours(payload,now){
  const h=payload?.hourly;
  if(!Array.isArray(h?.time)) throw Error("Missing forecast time series.");
  const result=[];
  for(let i=24;i<h.time.length;i++){
    const ms=h.time[i]*1000;
    if(!Number.isFinite(ms)||ms<now-3599999||ms>now+72*3600000)continue;
    const speed=h.wind_speed_10m?.[i],from=h.wind_direction_10m?.[i];
    if(!Number.isFinite(speed)||speed<0||speed>250||!Number.isFinite(from)||from<0||from>360) continue;
    const rain=h.precipitation?.slice(i-23,i+1);
    result.push({ms,speed,from,temp:h.temperature_2m?.[i],gust:h.wind_gusts_10m?.[i],
      rain:rain?.length===24 && rain.every(Number.isFinite)?rain.reduce((a,b)=>a+b,0):null});
  }
  if(!result.length) throw Error("No upcoming wind data found.");
  return result;
}
if(typeof module!=="undefined") module.exports={relativeDrag,forecastHours};

// Evaluate complete target efforts starting on forecast-hour boundaries.
// Integrate by distance, splitting trace legs at each hour boundary.
function effortWind(s,speed,series){
  if(!s.path&&!Number.isFinite(s.heading)) return null;
  const legs=[];
  if(s.path){
    for(let i=1;i<s.path.length;i++){
      const d=leg(s.path[i-1],s.path[i]);
      if(d.m>0) legs.push(d);
    }
  } else legs.push({m:1000*s.km,bearing:s.heading});
  const length=legs.reduce((sum,d)=>sum+d.m,0);
  if(!length)return null;
  let pressure=0,head=0,elapsed=0;
  const duration=s.kom-1;
  for(const d of legs){
    let remaining=duration*(d.m/length);
    while(remaining>1e-8){
      const index=Math.floor((elapsed+1e-8)/3600);
      const wind=series[index];
      if(!wind)return null;
      const dt=Math.min(remaining,3600*(index+1)-elapsed);
      const local=relativeDrag({heading:d.bearing},speed,wind);
      pressure+=local.pressure*dt;
      head+=local.head*dt;
      remaining-=dt;elapsed+=dt;
    }
  }
  return {pressure:pressure/duration,head:head/duration};
}
function completeWindow(hours,start,duration,limits={}){
  const n=Math.ceil(duration/3600);
  const window=hours.slice(start,start+n);
  if(window.length!==n||!n)return null;
  for(let i=0;i<n;i++){
    const h=window[i];
    if(h.ms!==window[0].ms+i*3600000)return null;
    if(limits.gust!=null&&(!Number.isFinite(h.gust)||h.gust>limits.gust))return null;
    if(limits.temp!=null&&(!Number.isFinite(h.temp)||h.temp<limits.temp))return null;
    if(limits.rain!=null&&(!Number.isFinite(h.rain)||h.rain>limits.rain))return null;
  }
  return window;
}
if(typeof module!=="undefined")Object.assign(module.exports,{effortWind,completeWindow});
