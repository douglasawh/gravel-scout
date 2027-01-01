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
        if(!pass||lo>1e-8){pass={event,distance:Infinity,entryKm:km[i-1]+length*lo};hits.push(pass);}
        pass.exitKm=km[i-1]+length*hi;
        if(distance<pass.distance)Object.assign(pass,{km:at,distance,eta:start+at*hour/speed});
        if(hi<1-1e-8)pass=null;
      }
    }
    return hits.sort((a,b)=>a.eta-b.eta);
  }

  function localMinute(ms){
    const date=new Date(ms);
    return new Date(ms-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }

  // Clip the route once for the union of all candidate start times. A pass
  // conflicts if its arrival/departure interval touches the buffered event.
  function compareStarts(points,km,events,options,flexMinutes=120){
    const {start,speed,buffer}=options;
    if(!events.length||!km.at(-1)||!Number.isFinite(start)||!(speed>0)||
       !Number.isInteger(flexMinutes)||flexMinutes<0||flexMinutes>360)return [];
    const day=localMinute(start).slice(0,10);
    const passes=conflicts(points,km,events,{...options,buffer:buffer+flexMinutes});
    const rows=[];
    const steps=Math.floor(flexMinutes/15);
    for(let i=-steps;i<=steps;i++){
      const departure=start+i*15*60000;
      const value=localMinute(departure);
      // Never change the selected ride date or offer an ambiguous second
      // occurrence of a local time that datetime-local cannot represent.
      if(!value.startsWith(day)||Date.parse(value)!==departure)continue;
      const names=[];
      for(const {event,entryKm,exitKm} of passes){
        const first=(event.start-buffer*60000-departure)*speed/hour;
        const last=(event.end+buffer*60000-departure)*speed/hour;
        if(exitKm>=first-1e-9&&entryKm<=last+1e-9)names.push(event.name);
      }
      rows.push({departure,value,finish:departure+km.at(-1)*hour/speed,names});
    }
    return rows;
  }

  function bestStart(rows,start){
    // Prefer the smallest schedule change. On an exact tie, favor leaving earlier.
    return rows.slice().sort((a,b)=>a.names.length-b.names.length||
      Math.abs(a.departure-start)-Math.abs(b.departure-start)||a.departure-b.departure)[0];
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
    const planner=$("eventPlan"),table=$("departureRows"),hint=$("departureHint");
    const time=new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit",timeZoneName:"short"});
    function drawStarts(events,options){
      const rows=compareStarts(route,km,events,options,Number($("eventFlex").value));
      const best=bestStart(rows,options.start);
      const current=rows.find(row=>row.departure===options.start);
      if(!current)return;
      planner.hidden=false;
      const change=best.names.length<current.names.length;
      hint.textContent=change
        ?"Leaving at "+time.format(best.departure)+" reduces flagged passes from "+current.names.length+" to "+best.names.length+"."
        :current.names.length?"No tested departure has fewer conflicts.":"No conflicts with loaded events at your selected time.";
      const button=$("useDeparture");
      button.hidden=!change;
      const select=row=>{
        $("eventDeparture").value=row.value;
        render();
        $("eventDeparture").focus();
      };
      button.onclick=()=>select(best);
      button.textContent="Use "+time.format(best.departure);
      for(const row of rows){
        const tr=table.insertRow();
        const selected=row===current;
        const label=time.format(row.departure);
        const startCell=tr.insertCell();
        if(selected){
          tr.setAttribute("aria-current","true");
          startCell.textContent=label+" · Selected";
        }else{
          const pick=document.createElement("button");
          pick.type="button";pick.textContent=label;
          pick.setAttribute("aria-label","Depart at "+label);
          pick.onclick=()=>select(row);
          startCell.append(pick);
        }
        tr.insertCell().textContent=localMinute(row.finish).slice(0,10)===row.value.slice(0,10)
          ?time.format(row.finish):fmt(row.finish);
        const count=tr.insertCell();
        count.textContent=String(row.names.length);
        tr.insertCell().textContent=row.names.join(" · ")||"None in loaded events";
      }
    }
    function render(){
      planner.hidden=true;table.replaceChildren();hint.textContent="";
      $("useDeparture").onclick=null;
      results.replaceChildren();
      const events=manual.concat(found);
      const start=Date.parse($("eventDeparture").value),speed=$("eventSpeed").valueAsNumber;
      const radius=$("eventRadius").valueAsNumber,buffer=$("eventBuffer").valueAsNumber;
      if(!km.at(-1))return status.textContent="Load a GPX or RideWithGPS route first.";
      if(!Number.isFinite(start)||!(speed>0&&speed<=150&&radius>=1&&radius<=10000&&buffer>=0&&buffer<=720))
        return status.textContent="Enter departure, speed (up to 150 km/h), radius (1–10,000 m) and buffer (0–720 min).";
      if(!events.length)return status.textContent="No events loaded. Search a city or add an event below.";
      const options={start,speed,radius,buffer};
      if(localMinute(start)!==$("eventDeparture").value)
        return status.textContent="Choose a valid local departure time in whole minutes.";
      const hits=conflicts(route,km,events,options);
      drawStarts(events,options);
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
    $("eventFlex").onchange=render;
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
  return {conflicts,compareStarts,bestStart,venueEvent,search,bind};
})();
if(typeof module!=="undefined")module.exports=rideEvents;
