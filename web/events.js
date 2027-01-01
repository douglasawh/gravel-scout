"use strict";
const rideEvents=(()=>{
  const hour=3600000;
  // Clip each leg to the time window before checking its distance to the venue.
  // This catches sparse tracks, repeated passes and arrivals during a long leg.
  function conflicts(points,km,events,{start,speed,radius,buffer}){
    const hits=[];
    for(const event of events){
      const first=(event.start-buffer*60000-start)*speed/hour;
      const last=(event.end+buffer*60000-start)*speed/hour;
      const scale=111195*Math.cos(event.lat*Math.PI/180);
      let pass=null;
      for(let i=1;i<km.length;i++){
        const length=km[i]-km[i-1];
        if(km[i]<first||!length)continue;
        if(km[i-1]>last)break;
        const a=points[i-1],b=points[i];
        const wrap=x=>((x+540)%360)-180;
        const x=wrap(a.lon-event.lon)*scale,y=(a.lat-event.lat)*111195;
        const dx=wrap(b.lon-a.lon)*scale,dy=(b.lat-a.lat)*111195;
        const norm=dx*dx+dy*dy;
        if(!norm)continue;
        const projection=-(x*dx+y*dy)/norm;
        const perpendicular=Math.hypot(x+projection*dx,y+projection*dy);
        if(perpendicular>radius){pass=null;continue;}
        const span=Math.sqrt((radius*radius-perpendicular*perpendicular)/norm);
        const lo=Math.max(0,projection-span,(first-km[i-1])/length);
        const hi=Math.min(1,projection+span,(last-km[i-1])/length);
        if(lo>hi){pass=null;continue;}
        const t=Math.min(hi,Math.max(lo,projection));
        const distance=Math.hypot(x+t*dx,y+t*dy);
        const at=km[i-1]+length*t;
        if(!pass||lo>1e-8){pass={event,distance:Infinity};hits.push(pass);}
        if(distance<pass.distance)Object.assign(pass,{km:at,distance,eta:start+at*hour/speed});
        if(hi<1-1e-8)pass=null;
      }
    }
    return hits.sort((a,b)=>a.eta-b.eta);
  }

  function venueEvent(item){
    const loc=item?._embedded?.venues?.[0]?.location;
    const lat=parseFloat(loc?.latitude),lon=parseFloat(loc?.longitude);
    const start=Date.parse(item?.dates?.start?.dateTime),end=Date.parse(item?.dates?.end?.dateTime);
    if(!(Math.abs(lat)<=90&&Math.abs(lon)<=180&&Number.isFinite(start)))return null;
    return {name:item.name||"Unnamed event",lat,lon,start,end:end>start?end:start+3*hour,estimated:!(end>start)};
  }

  async function search(city,key,date,request=fetch){
    // Use calendar dates only. Never put route coordinates or rider details in the URL.
    const day=Date.parse(date+"T00:00:00Z");
    const stamp=offset=>new Date(day+offset*24*hour).toISOString().replace(".000Z","Z");
    const params=new URLSearchParams({apikey:key,city,startDateTime:stamp(-1),endDateTime:stamp(3),size:"200",sort:"date,asc"});
    const events=[];
    let skipped=0,partial=false;
    for(let page=0;page<5;page++){
      params.set("page",String(page));
      const r=await request("https://app.ticketmaster.com/discovery/v2/events.json?"+params,
        {credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
      if(!r.ok)throw Error("Search failed");
      const data=await r.json();
      if(!Number.isInteger(data.page?.totalPages))throw Error("Missing page information");
      for(const item of data._embedded?.events||[]){
        if(item.dates?.status?.code==="cancelled")continue;
        const event=venueEvent(item);
        if(event)events.push(event);else skipped++;
      }
      partial=page+1<data.page.totalPages;
      if(!partial)break;
    }
    return {events,skipped,partial};
  }

  function bind($){
    let route=null,km=[],manual=[],found=[],generation=0;
    const status=$("eventStatus"),results=$("eventHits"),source=$("eventSource");
    const fmt=ms=>new Date(ms).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
    function render(){
      results.replaceChildren();
      const events=manual.concat(found);
      const start=Date.parse($("eventDeparture").value),speed=$("eventSpeed").valueAsNumber;
      const radius=$("eventRadius").valueAsNumber,buffer=$("eventBuffer").valueAsNumber;
      if(!km.at(-1))return status.textContent="Load a GPX or RideWithGPS route first.";
      if(!Number.isFinite(start)||!(speed>0&&speed<=150&&radius>=1&&radius<=10000&&buffer>=0&&buffer<=720))
        return status.textContent="Enter departure, speed (up to 150 km/h), radius (1–10,000 m) and buffer (0–720 min).";
      if(!events.length)return status.textContent="No events loaded. Search a city or add an event below.";
      const hits=conflicts(route,km,events,{start,speed,radius,buffer});
      status.textContent=events.length+" events checked · "+hits.length+" potential conflicts · estimated finish "+fmt(start+km.at(-1)*hour/speed);
      for(const hit of hits){
        const li=document.createElement("li"),e=hit.event;
        li.textContent=hit.km.toFixed(1)+" km · "+fmt(hit.eta)+" · "+Math.round(hit.distance)+" m from "+e.name+
          " · "+fmt(e.start)+" – "+fmt(e.end)+(e.estimated?" (3 h assumed)":"");
        results.append(li);
      }
    }
    function clearSearch(){
      generation++;found=[];source.textContent="";$("eventSearch").disabled=false;render();
    }
    for(const id of ["eventSpeed","eventRadius","eventBuffer"])$(id).oninput=render;
    let day=$("eventDeparture").value.slice(0,10);
    $("eventCity").oninput=clearSearch;
    $("eventDeparture").oninput=()=>{
      const next=$("eventDeparture").value.slice(0,10);
      if(next===day)return render();
      day=next;clearSearch();
    };
    $("eventSearch").onclick=async()=>{
      clearSearch();
      const id=generation,city=$("eventCity").value.trim(),key=$("eventKey").value.trim();
      const date=$("eventDeparture").value.slice(0,10);
      if(!city||!key||!date)return source.textContent="Enter a city, departure and Ticketmaster key.";
      source.textContent="Searching Ticketmaster…";$("eventSearch").disabled=true;
      try{
        const data=await search(city,key,date);
        if(id!==generation)return;
        found=data.events;
        source.textContent=city+" · "+found.length+" Ticketmaster events in the search window · "+data.skipped+" missing coordinates or time."+
          (data.partial?" Results truncated at 1,000.":"");
        render();
      }catch{
        if(id===generation)source.textContent="Ticketmaster unavailable. Check your key and connection, or add events manually.";
      }finally{if(id===generation)$("eventSearch").disabled=false;}
    };
    $("eventAdd").onclick=()=>{
      const name=$("eventName").value.trim(),lat=$("eventLat").valueAsNumber,lon=$("eventLon").valueAsNumber;
      const start=Date.parse($("eventStart").value),end=Date.parse($("eventEnd").value);
      const note=$("eventManual");
      if(!name||!(Math.abs(lat)<=90&&Math.abs(lon)<=180&&end>start))
        return note.textContent="Enter a name, valid coordinates and an end after the start.";
      manual.push({name,lat,lon,start,end});note.textContent=manual.length+" manual events added.";render();
    };
    $("eventClear").onclick=()=>{
      manual=[];$("eventManual").textContent="";
      for(const id of ["eventName","eventLat","eventLon","eventStart","eventEnd","eventKey","eventCity"])$(id).value="";
      clearSearch();
    };
    return points=>{route=points;km=points?routeCumulativeKm(points):[];clearSearch();};
  }
  return {conflicts,venueEvent,search,bind};
})();
if(typeof module!=="undefined")module.exports=rideEvents;
