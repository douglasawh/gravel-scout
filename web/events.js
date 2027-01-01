"use strict";
const rideEvents=(()=>{
  const hour=3600000;
  // Each checkpoint ends a moving leg and optionally holds the rider there.
  // Times are elapsed milliseconds, so a plan can be reused for any departure.
  function rideClock(total,speed,splits=[]){
    const validSpeed=v=>Number.isFinite(v)&&v>=1&&v<=150;
    if(!Number.isFinite(total)||total<=0||!validSpeed(speed))
      throw Error("Load a route and enter a speed from 1 to 150 km/h.");
    const legs=[];
    let from=0,begin=0,stopped=0;
    for(const split of [...splits,{km:total,minutes:0,speed}]){
      const end=split.km;
      if(!Number.isFinite(end)||end<=from||end>total||!validSpeed(split.speed)||
         !Number.isFinite(split.minutes)||split.minutes<0||split.minutes>720)
        throw Error("Use increasing distances inside the route, stops of 0–720 minutes and speeds of 1–150 km/h.");
      const arrive=begin+(end-from)*hour/speed;
      const leave=arrive+split.minutes*60000;
      legs.push({from,end,begin,arrive,leave,speed});
      stopped+=leave-arrive;
      from=end;begin=leave;speed=split.speed;
    }
    function distanceAt(ms){
      if(ms<0)return -Infinity;
      for(const leg of legs){
        if(ms<leg.arrive)return leg.from+(ms-leg.begin)*leg.speed/hour;
        if(ms<=leg.leave)return leg.end;
      }
      return Infinity;
    }
    function arrivalAt(km){
      const leg=legs.find(l=>km<=l.end)||legs.at(-1);
      return leg.begin+(km-leg.from)*hour/leg.speed;
    }
    function requiredFinalSpeed(goalMinutes){
      const last=legs.at(-1),remaining=goalMinutes*60000-last.begin;
      if(!(remaining>0))return null;
      return (last.end-last.from)*hour/remaining;
    }
    return {legs,elapsed:begin,stopped,distanceAt,arrivalAt,requiredFinalSpeed};
  }

  function parseElapsed(value){
    const m=/^(\d{1,4}):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
    if(!m)throw Error("Use elapsed hours and minutes, such as 2:05 or 2:05:30.");
    return Number(m[1])*hour+Number(m[2])*60000+Number(m[3]||0)*1000;
  }

  // Anchor the unmodified plan at a measured arrival or departure. Never
  // charge a completed stop twice or count a later stop as moving time.
  function progressAt(clock,km,actual,leaving,goalMinutes){
    const total=clock.legs.at(-1).end;
    if(!Number.isFinite(km)||km<0||km>total)throw Error("Enter a distance between zero and the route finish.");
    if(!Number.isFinite(actual)||actual<0||(actual===0&&km>0))throw Error("Enter your elapsed time including stops.");
    const here=clock.legs.find(l=>l.end===km);
    const planned=here&&leaving?here.leave:clock.arrivalAt(km);
    const remaining=total-km;
    const stops=clock.legs.reduce((sum,l)=>sum+Math.max(0,l.leave-Math.max(planned,l.arrive)),0);
    const delta=actual-planned;
    const finish=clock.elapsed+delta;
    const goal=Number.isFinite(goalMinutes)&&goalMinutes>0?goalMinutes*60000:null;
    const budget=goal==null?null:goal-actual-stops;
    const required=remaining>0&&budget>0?remaining*hour/budget:null;
    return {planned,delta,finish,remaining,stops,goal,required};
  }

  // Clip each leg to the time window before checking its distance to the venue.
  // This catches sparse tracks, repeated passes and arrivals during a long leg.
  function conflicts(points,km,events,options){
    if(!km.at(-1))return [];
    const {start,speed,radius,buffer,splits}=options;
    const clock=options.clock??rideClock(km.at(-1),speed,splits);
    const hits=[];
    for(const event of events){
      const earliest=Math.max(event.start-buffer*60000,start+(options.minElapsed??0));
      if(earliest>event.end+buffer*60000)continue;
      const first=clock.distanceAt(earliest-start);
      const last=clock.distanceAt(event.end+buffer*60000-start);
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
        if(distance<pass.distance)Object.assign(pass,{km:at,distance,eta:Math.max(earliest,start+clock.arrivalAt(at))});
        if(hi<1-1e-8)pass=null;
      }
    }
    return hits.sort((a,b)=>a.eta-b.eta);
  }

  // Only explicit labels and timing data enter the sheet. Never copy the page,
  // route geometry, file name, account fields or provider request into it.
  function rideRows(clock,start,hits,labels=[],interval=0){
    const rows=[{km:0,ms:0,label:"Start",note:"Ride at "+clock.legs[0].speed+" km/h"}];
    clock.legs.forEach((leg,i)=>{
      const next=clock.legs[i+1];
      const label=next?labels[i]||"Checkpoint "+(i+1):"Finish";
      const note=next?"Next leg at "+next.speed+" km/h":"";
      if(leg.leave>leg.arrive){
        rows.push({km:leg.end,ms:leg.arrive,label,note:"Stop for "+Number(((leg.leave-leg.arrive)/60000).toFixed(2))+" min"});
        rows.push({km:leg.end,ms:leg.leave,label:"Leave · "+label,note});
      }else rows.push({km:leg.end,ms:leg.arrive,label,note});
    });
    const total=clock.legs.at(-1).end;
    if([10,20,25,50].includes(interval)){
      for(let km=interval;km<total;km+=interval){
        if(clock.legs.some(leg=>Math.abs(leg.end-km)<0.05))continue;
        rows.push({km,ms:clock.arrivalAt(km),label:"Distance check",note:""});
      }
    }
    for(const hit of hits){
      rows.push({km:hit.km,ms:hit.eta-start,label:hit.event.name,warning:true,
        note:"Event nearby · "+Math.round(hit.distance)+" m away"+(hit.event.estimated?" · end time estimated":"")});
    }
    return rows.sort((a,b)=>a.ms-b.ms||a.km-b.km);
  }

  function sheetHtml(title,summary,coverage,start,rows,formatTime,duration){
    const doc=document.implementation.createHTMLDocument(title);
    const meta=doc.createElement("meta");
    meta.name="viewport";meta.content="width=device-width, initial-scale=1";
    doc.head.append(meta);
    const charset=doc.createElement("meta");
    charset.setAttribute("charset","utf-8");doc.head.prepend(charset);
    doc.documentElement.lang="en";
    function add(parent,tag,text){
      const el=doc.createElement(tag);
      el.textContent=text;
      parent.append(el);
      return el;
    }
    add(doc.head,"style",`
      body{font:15px/1.4 system-ui,sans-serif;color:#16342e;margin:4%;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
      h1{font-size:1.65rem;line-height:1.15;margin:.3em 0}
      small{font-weight:700;letter-spacing:.1em}
      table{width:100%;border-collapse:collapse}
      th,td{text-align:left;vertical-align:top;padding:.6em .35em;border-bottom:1px solid #becbc6}
      th{border-bottom:2px solid #16342e}td:first-child{font-weight:700}
      td:nth-last-child(2){white-space:nowrap}td:last-child{width:42%}
      strong{display:block}tr{break-inside:avoid}
      .warning{color:#8d330b;background:#fff2e8}
      @media screen and (max-width:540px){
        body{font-size:13px;margin:3%}td:last-child{width:35%}th,td{padding:.5em .2em}
      }
      @media print{body{font-size:10pt;margin:0}thead{display:table-header-group}h1,p{break-after:avoid}}
      @page{margin:14mm}
    `);
    add(doc.body,"small","GRAVEL SCOUT / RIDE SHEET");
    add(doc.body,"h1",title);
    add(doc.body,"strong",summary);
    add(doc.body,"p",coverage);
    const table=doc.createElement("table");doc.body.append(table);
    const header=table.createTHead().insertRow();
    const columns=formatTime?["Km","Local time","Elapsed","Cue"]:["Km","Elapsed","Cue"];
    for(const name of columns)add(header,"th",name);
    const body=table.createTBody();
    for(const item of rows){
      const tr=body.insertRow();
      if(item.warning)tr.className="warning";
      tr.insertCell().textContent=item.km.toFixed(1);
      if(formatTime)tr.insertCell().textContent=formatTime(start+item.ms);
      tr.insertCell().textContent=duration(item.ms);
      const cue=tr.insertCell();
      add(cue,"strong",(item.warning?"Check · ":"")+item.label);
      cue.append(item.note);
    }
    add(doc.body,"p","Times are estimates. Verify closures and access before departure. This sheet contains no navigation instructions.");
    return "<!doctype html>"+doc.documentElement.outerHTML;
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
    const clock=options.clock??rideClock(km.at(-1),speed,options.splits);
    const passes=conflicts(points,km,events,{...options,clock,buffer:buffer+flexMinutes});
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
        const first=clock.distanceAt(event.start-buffer*60000-departure);
        const last=clock.distanceAt(event.end+buffer*60000-departure);
        if(exitKm>=first-1e-9&&entryKm<=last+1e-9)names.push(event.name);
      }
      rows.push({departure,value,finish:departure+clock.elapsed,names});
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

  // Match the ordered track, not its name or just its length. The digest is
  // a compatibility check, not a secret or proof of ownership.
  async function trackId(points){
    if(!globalThis.crypto?.subtle)throw Error("Open Gravel Scout on localhost or HTTPS for pacing files.");
    const coords=JSON.stringify(points.map(p=>[p.lat,p.lon]));
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(coords));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
  }

  function checkedPacing(input,track,total){
    if(input?.format!=="scout-pacing-1")throw Error("Choose a Gravel Scout pacing JSON file.");
    if(!track||input.track!==track)throw Error("Route mismatch. Load the original track in the same direction.");
    const {speed,goal,splits}=input;
    if(goal!==null&&!(Number.isFinite(goal)&&goal>=1&&goal<=10080))
      throw Error("Enter a goal of 1–10,080 minutes or leave it blank.");
    if(!Array.isArray(splits)||splits.length>250||splits.some(s=>!s||typeof s!=="object"))
      throw Error("Use a list of up to 250 checkpoints.");
    const clean=splits.map(({km,minutes,speed})=>({km,minutes,speed}));
    rideClock(total,speed,clean);
    return {format:"scout-pacing-1",track,speed,goal,splits:clean};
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
    const checkpoints=$("paceRows"),summary=$("paceSummary");
    function readSplits(){
      return Array.from(checkpoints.children,row=>{
        const [km,minutes,speed]=Array.from(row.querySelectorAll('input[type="number"]'),el=>el.valueAsNumber);
        return {km,minutes,speed};
      });

    }
    function duration(ms){
      const seconds=Math.round(Math.abs(ms)/1000);
      const pad=n=>String(n).padStart(2,"0");
      return Math.floor(seconds/3600)+":"+pad(Math.floor(seconds/60)%60)+":"+pad(seconds%60);
    }
    function showPlan(clock,start){
      const goal=$("paceGoal").valueAsNumber;
      let note=km.at(-1).toFixed(2)+" km · "+duration(clock.elapsed)+" elapsed · "+
        duration(clock.stopped)+" stopped"+(start===null?"":" · finish "+fmt(start+clock.elapsed));
      if(goal>0&&Number.isFinite(goal)){
        const diff=goal*60000-clock.elapsed;
        note+=Math.round(diff/1000)===0?" · On goal": " · "+duration(diff)+(diff>0?" inside goal":" over goal");
        const required=clock.requiredFinalSpeed(goal);
        if(required==null)note+=" · Goal time used up before the last leg.";
        else if(required>150)note+=" · Required speed exceeds the planner’s range.";
        else note+=" · "+(clock.legs.length>1?"Last leg":"Ride")+" needs "+
          (Math.ceil(required*10-1e-9)/10).toFixed(1)+" km/h to meet goal.";
      }
      summary.textContent=note;
      Array.from(checkpoints.children).forEach((row,i)=>{
        const leg=clock.legs[i];
        const when=ms=>start===null?"+"+duration(ms):fmt(start+ms);
        row.querySelector("output").textContent="Arrive "+when(leg.arrive)+" · Leave "+when(leg.leave);
      });
    }
    function appendCheckpoint(split){
      const row=$("paceTemplate").content.firstElementChild.cloneNode(true);
      const [at,stop,next]=row.querySelectorAll('input[type="number"]');
      at.value=split.km;stop.value=split.minutes;next.value=split.speed;
      row.querySelector("button").onclick=()=>{row.remove();render();};
      checkpoints.append(row);
      return at;
    }
    $("paceAdd").onclick=()=>{
      if(!km.at(-1))return;
      const prev=checkpoints.lastElementChild;
      const origin=prev?prev.querySelector("input").valueAsNumber:0;
      const speed=prev?prev.querySelector(".nextSpeed").value:$("eventSpeed").value;
      const at=appendCheckpoint({km:Math.round((origin+km.at(-1))*500)/1000,minutes:0,speed});
      render();at.focus();
    };
    checkpoints.oninput=render;
    $("paceGoal").oninput=render;
    const preview=$("sheetPreview"),sheet=$("rideSheet");
    let currentPlan=null;
    const tracker=$("rideProgress"),report=$("progressResult");
    const distance=$("progressKm"),elapsed=$("progressTime"),leaving=$("progressLeaving");
    function clearProgress(){
      distance.value="";elapsed.value="";leaving.checked=false;
      $("progressAt").value="";
      report.replaceChildren();
      $("progressStop").hidden=true;
    }
    function refreshProgress(){
      report.replaceChildren();
      $("progressStop").hidden=true;
      if(!currentPlan||!tracker.open)return;
      const {clock,start,radius,buffer}=currentPlan;
      const at=distance.valueAsNumber;
      const stop=clock.legs.find(leg=>leg.end===at&&leg.leave>leg.arrive);
      $("progressStop").hidden=!stop;
      if(!stop)leaving.checked=false;
      if(!elapsed.value&&!distance.value)return;
      function line(text){
        const p=document.createElement("p");p.textContent=text;report.append(p);
      }
      let result;
      try{
        result=progressAt(clock,at,parseElapsed(elapsed.value),leaving.checked,$("paceGoal").valueAsNumber);
      }catch(err){line(err.message);return;}
      const {planned,delta,finish,remaining,stops,goal,required}=result;
      const offset=(ms,early,late)=>Math.round(Math.abs(ms)/1000)===0?"On time":
        duration(ms)+(ms<0?early:late);
      line(offset(delta," ahead of plan"," behind plan")+" · "+remaining.toFixed(2)+" km left · "+duration(stops)+" remaining stop time");
      line((remaining?"Projected finish ":"Finished in ")+duration(finish)+(start===null?"":" · "+fmt(start+finish)));
      if(goal!==null){
        line("Goal · "+offset(finish-goal," to spare"," over goal"));
        if(remaining){
          if(required===null)line("No moving time remains within the goal after planned stops.");
          else if(required>150)line("Required speed exceeds the planner’s range.");
          else line("Average moving speed needed · "+(Math.ceil(required*10-1e-9)/10).toFixed(1)+" km/h");
        }
      }
      if(!remaining)return;
      const next=clock.legs.find(leg=>leg.end>at);
      if(next.end<km.at(-1))line("Next checkpoint · "+next.end+" km at +"+duration(next.arrive+delta));
      const events=manual.concat(found);
      if(start===null||!events.length){line("Remaining route not checked for events.");return;}
      const hits=conflicts(route,km,events,{clock,start:start+delta,radius,buffer,minElapsed:planned});
      line("Potential conflicts ahead · "+hits.length+" (loaded events at planned speeds)");
      for(const hit of hits)line(hit.km.toFixed(1)+" km · "+fmt(hit.eta)+" · "+hit.event.name);
    }
    function syncProgress(){
      const choice=$("progressAt");
      choice.replaceChildren(new Option("Custom distance",""));
      currentPlan.clock.legs.forEach((leg,i,legs)=>{
        const name=i===legs.length-1?"Finish":"Checkpoint "+(i+1);
        choice.add(new Option(name+" · "+leg.end.toFixed(2)+" km",String(leg.end)));
      });
      choice.value=Array.from(choice.options).some(o=>o.value===distance.value)?distance.value:"";
      tracker.hidden=false;
      refreshProgress();
    }
    tracker.ontoggle=refreshProgress;
    $("progressAt").onchange=e=>{
      distance.value=e.target.value;leaving.checked=false;refreshProgress();
    };
    distance.oninput=()=>{$("progressAt").value="";leaving.checked=false;refreshProgress();};
    elapsed.oninput=leaving.onchange=refreshProgress;
    $("progressClear").onclick=clearProgress;

    const message=$("paceFileStatus"),review=$("paceReview");
    let pending=null,revision=0;
    function discardPreview(){
      revision++;pending=null;review.hidden=true;message.textContent="";
    }
    $("paceSave").onclick=async()=>{
      discardPreview();
      const token=revision;
      try{
        const speed=$("eventSpeed").valueAsNumber;
        const goal=$("paceGoal").value===""?null:$("paceGoal").valueAsNumber;
        const splits=readSplits();
        const track=await trackId(route);
        if(token!==revision)return;
        const data=checkedPacing({format:"scout-pacing-1",track,speed,goal,splits},track,km.at(-1));
        download(JSON.stringify(data,null,2),"application/json","gravel-pacing.json");
        message.textContent="Saved pacing only. Load this same track to reopen the file.";
      }catch(err){if(token===revision)message.textContent=err.message;}
    };
    $("paceLoad").onchange=async e=>{
      const file=e.target.files[0];e.target.value="";
      if(!file)return;
      discardPreview();
      const token=revision;
      try{
        if(file.size>131072)throw Error("Choose a pacing file under 128 KiB.");
        const [track,text]=await Promise.all([trackId(route),file.text()]);
        if(token!==revision)return;
        const data=checkedPacing(JSON.parse(text),track,km.at(-1));
        const clock=rideClock(km.at(-1),data.speed,data.splits);
        pending=data;
        message.textContent="Matching route · "+data.speed+" km/h initially · "+data.splits.length+
          " checkpoints · "+duration(clock.elapsed)+" elapsed · "+(data.goal===null?"no goal":data.goal+" min goal")+
          ". Applying replaces speeds, stops, checkpoint names and goal. Your current departure stays unchanged.";
        review.hidden=false;
      }catch(err){
        if(token===revision)message.textContent=err instanceof SyntaxError?"Invalid JSON. Check your pacing file.":err.message;
      }
    };
    $("paceCancel").onclick=discardPreview;
    $("paceApply").onclick=()=>{
      if(!pending)return;
      const data=pending;
      discardPreview();
      checkpoints.replaceChildren();
      $("eventSpeed").value=data.speed;
      $("paceGoal").value=data.goal??"";
      for(const split of data.splits)appendCheckpoint(split);
      clearProgress();sheet.open=false;resetSheet();
      render();
      message.textContent="Pacing applied. Check the stops and goal before riding.";
    };

    function updateSheet(){
      if(!currentPlan||!sheet.open)return;
      const {clock,start,hits,radius,buffer}=currentPlan;
      const personal=start!==null&&$("sheetMode").value==="personal";
      $("titleField").hidden=!personal;
      const title=personal&&$("sheetTitle").value.trim()||"Ride plan";
      const labels=Array.from(checkpoints.querySelectorAll(".cueLabel"),el=>el.value.trim());
      const rows=rideRows(clock,start,hits,personal?labels:[],Number($("sheetInterval").value));
      if(!personal)for(const row of rows)if(row.warning)row.label="Nearby event";
      const coverage=status.textContent+" · "+radius+" m radius · "+buffer+" min buffer. "+
        (personal&&source.textContent?source.textContent+" ":"")+"Only loaded events are checked.";
      const goal=$("paceGoal").valueAsNumber;
      const neutral=clock.legs.at(-1).end.toFixed(2)+" km · "+duration(clock.elapsed)+" elapsed · "+
        duration(clock.stopped)+" stopped";
      const text=(personal?summary.textContent:neutral)+(goal>0?" · Goal "+duration(goal*60000):"");
      const dates=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit",timeZoneName:"short"});
      $("printSheet").disabled=true;
      preview.srcdoc=sheetHtml(title,text,coverage,start,rows,personal?ms=>dates.format(ms):null,duration);
    }
    preview.onload=()=>{$("printSheet").disabled=!currentPlan;};
    function resetSheet(){
      $("sheetMode").value="elapsed";
      $("titleField").hidden=true;
      $("sheetTitle").value="";
      preview.removeAttribute("srcdoc");
    }
    sheet.ontoggle=()=>sheet.open?updateSheet():resetSheet();
    $("sheetMode").onchange=updateSheet;
    $("sheetInterval").onchange=updateSheet;
    $("sheetTitle").oninput=updateSheet;
    $("printSheet").onclick=()=>preview.contentWindow.print();
    $("saveSheet").onclick=()=>{
      if(!currentPlan)return;
      download(preview.srcdoc,"text/html;charset=utf-8",$("sheetMode").value==="personal"?"personal-ride-sheet.html":"ride-sheet.html");
    };
    function download(content,type,name){
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([content],{type}));
      link.download=name;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    };
    function render(){
      discardPreview();
      $("paceSave").disabled=$("paceLoad").disabled=!km.at(-1);
      currentPlan=null;sheet.hidden=true;tracker.hidden=true;report.replaceChildren();
      summary.textContent="";
      for(const out of checkpoints.querySelectorAll("output"))out.textContent="";
      $("paceAdd").disabled=!km.at(-1);
      planner.hidden=true;table.replaceChildren();hint.textContent="";
      $("useDeparture").onclick=null;
      results.replaceChildren();
      const events=manual.concat(found);
      const start=$("eventDeparture").value?Date.parse($("eventDeparture").value):null,speed=$("eventSpeed").valueAsNumber;
      const radius=$("eventRadius").valueAsNumber,buffer=$("eventBuffer").valueAsNumber;
      if(!km.at(-1))return status.textContent="Load a GPX or RideWithGPS route first.";
      if(!(speed>=1&&speed<=150&&radius>=1&&radius<=10000&&buffer>=0&&buffer<=720))
        return status.textContent="Enter speed (1–150 km/h), radius (1–10,000 m) and buffer (0–720 min).";

      if(start!==null&&(!Number.isFinite(start)||localMinute(start)!==$("eventDeparture").value))
        return status.textContent="Choose a valid local departure time in whole minutes.";
      let clock;
      try{clock=rideClock(km.at(-1),speed,readSplits());}catch(err){status.textContent=err.message;return;}
      showPlan(clock,start);
      $("sheetMode").disabled=start===null;
      if(start===null){
        $("sheetMode").value="elapsed";
        status.textContent="Events not checked. Enter a departure to check conflicts.";
        currentPlan={clock,start,hits:[],radius,buffer};
        syncProgress();sheet.hidden=false;updateSheet();return;
      }

      const options={start,speed,radius,buffer,clock};
      const hits=conflicts(route,km,events,options);
      if(events.length)drawStarts(events,options);
      status.textContent=events.length+" events checked · "+hits.length+" potential conflicts";
      if(!events.length)status.textContent="No events loaded. Search a city or add an event below.";
      currentPlan={clock,start,hits,radius,buffer};
      syncProgress();sheet.hidden=false;
      updateSheet();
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
      source.textContent="Searching Ticketmaster…";updateSheet();$("eventSearch").disabled=true;
      try{
        const data=await search(city,key,date);
        if(id!==generation)return;
        found=data.events;
        source.textContent=city+" · "+found.length+" Ticketmaster events in the search window · "+data.skipped+" missing coordinates or time."+
          (data.partial?" Results truncated at 1,000.":"");
        render();
      }catch{
        if(id===generation)source.textContent="Ticketmaster unavailable. Check your key and connection, or add events manually.";
      }finally{if(id===generation){$("eventSearch").disabled=false;updateSheet();}}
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
    return points=>{clearProgress();tracker.open=false;sheet.open=false;resetSheet();checkpoints.replaceChildren();route=points;km=points?routeCumulativeKm(points):[];clearSearch();};
  }
  return {progressAt,parseElapsed,checkedPacing,rideRows,rideClock,conflicts,compareStarts,bestStart,venueEvent,search,bind};
})();
if(typeof module!=="undefined")module.exports=rideEvents;
