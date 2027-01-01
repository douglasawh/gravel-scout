"use strict";
(()=>{
  const canvas=document.querySelector("#map canvas"),ctx=canvas.getContext("2d");
  let home=[originPlace().lat,originPlace().lon];
  let center=home,z=9,w=0,h=0,roads=[],match=null,selected=null,drag=null;
  let controls=null,markers=[];
  document.addEventListener("assessmentMap",e=>{
    const info=e.detail;
    if(!info.path)return;
    try{
      const result=traceInterruptions(info.path,controls);
      info.summary={events:result.events,mapped:!!controls,complete:!layerWarning(result)};
    }catch{info.summary=null;}
  });
  const colors={Gravel:"#af5600",Road:"#446ea3",Other:"#9468ba",Restricted:"#c4344c",Unknown:"#919c9a"};
  const world=()=>256*2**z;
  function project([lat,lon]){
    const phi=Math.max(-85,Math.min(85,lat))*DEG;
    return [world()*(lon/360+.5),world()*(1-Math.asinh(Math.tan(phi))/Math.PI)/2];
  }
  function pixel(point){
    const [x,y]=project(point),[a,b]=project(center);
    return [x-a+w/2,y-b+h/2];
  }
  function gps(x,y){
    const [a,b]=project(center);
    const u=Math.max(0,Math.min(1,(a+x-w/2)/world()));
    const v=Math.max(0,Math.min(1,(b+y-h/2)/world()));
    return [Math.atan(Math.sinh(Math.PI*(1-2*v)))/DEG,360*(u-.5)];
  }
  function tiles(){
    const layer=$("tileset");
    if(!$("tiles").checked){layer.replaceChildren();return;}
    const [a,b]=project(center),left=a-w/2,top=b-h/2;
    const old=new Map([...layer.children].map(el=>[el.src,el]));
    for(let x=Math.max(0,Math.floor(left/256));x<Math.min(2**z,(left+w)/256);x++)
      for(let y=Math.max(0,Math.floor(top/256));y<Math.min(2**z,(top+h)/256);y++){
        const url="https://tile.openstreetmap.org/"+z+"/"+x+"/"+y+".png";
        let img=old.get(url);
        if(!img){
          img=new Image(256,256);
          img.alt="";
          img.onerror=()=>{$("osmStatus").textContent="Some tiles failed. Local roads and pins are still available.";};
          img.src=url;
          layer.append(img);
        }
        old.delete(url);
        img.style.left=Math.round(256*x-left)+"px";
        img.style.top=Math.round(256*y-top)+"px";
      }
    for(const img of old.values()) img.remove();
  }
  function stroke(path,color,width){
    ctx.beginPath();
    path.forEach((p,i)=>i?ctx.lineTo(...pixel(p)):ctx.moveTo(...pixel(p)));
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
  }
  function pin(point,label,color){
    const [x,y]=pixel(point);
    ctx.fillStyle=color;ctx.strokeStyle="white";ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(x,y,13,0,2*Math.PI);ctx.fill();ctx.stroke();
    ctx.fillStyle="white";ctx.font="bold 12px system-ui";ctx.textAlign="center";ctx.fillText(label,x,y+4);
  }
  function render(){
    if(!$("atlas").open) return;
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w||!h) return;
    const scale=window.devicePixelRatio||1;
    canvas.width=w*scale;canvas.height=h*scale;ctx.scale(scale,scale);
    tiles();
    if(!$("tiles").checked){
      ctx.strokeStyle="#d3dfd5";ctx.lineWidth=1;
      for(let i=0;i<w;i+=50) ctx.strokeRect(i,0,50,h);
      for(let j=0;j<h;j+=50) ctx.strokeRect(0,j,w,50);
    }
    if(tripLine())stroke(tripLine(),"#9653ae",3);
    for(const r of roads) stroke(r.path,colors[r.kind],r.kind==="Gravel"?4:2);
    for(const s of visible) if(s.path) stroke(s.path,"#143c32",3);
    if(selected?.path) stroke(selected.path,"#01aba3",5);
    if(plan) for(const part of plan.parts) stroke(part.path,part.attempt?"#00857c":"#7522bf",5);
    for(const event of markers){
      const [x,y]=pixel(event.point);
      if(x<0||x>w||y<0||y>h)continue;
      ctx.beginPath();ctx.arc(x,y,6,0,2*Math.PI);
      ctx.fillStyle=event.type==="Sharp turn"?"#8443a0":"#b74213";ctx.fill();
      ctx.lineWidth=2;ctx.strokeStyle="white";ctx.stroke();
    }
    pin(home,"S","#61736c");
    visible.forEach((s,i)=>pin([s.lat,s.lon],i+1,s.i===selected?.i?"#00857c":"#153f35"));
    ctx.strokeStyle="#213c31";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(w/2-6,h/2);ctx.lineTo(w/2+6,h/2);
    ctx.moveTo(w/2,h/2-6);ctx.lineTo(w/2,h/2+6);ctx.stroke();
    const km=leg(gps(0,h/2),gps(w,h/2)).m/1000;
    $("mapState").textContent=center.map(v=>v.toFixed(4)).join(", ")+" · "+km.toFixed(2)+" km across · zoom "+z+" · S = start · "+(isDemo()?"Fictional pins":"My segments");
  }
  function fit(path){
    if(!path.length) return;
    let south=90,north=-90,west=180,east=-180;
    for(const [a,b] of path){south=Math.min(south,a);north=Math.max(north,a);west=Math.min(west,b);east=Math.max(east,b);}
    center=[(south+north)/2,(west+east)/2];
    z=16;
    while(z>3 && path.some(p=>{const [x,y]=pixel(p);return x<30||x>w-30||y<30||y>h-30;})) z--;
    render();
  }
  function eventSummary(events){
    const counts=new Map();
    for(const m of events)counts.set(m.type,(counts.get(m.type)||0)+1);
    return [...counts].map(([type,n])=>type+" × "+n).join(" · ")||"No flags found in available data.";
  }
  function layerWarning(result){
    if(!controls)return "Turns only. Load a full road layer for controls and junctions.";
    const warnings=[];
    if(result.extent==="outside")warnings.push("Trace extends beyond the loaded area. Results are partial.");
    if(result.extent==="unknown")warnings.push("Layer boundaries unknown. Check coverage along the trace.");
    if(!controls.controls)warnings.push("Control coverage unverified. Rebuild older layers with osm_extract.py.");
    if(!controls.topology)warnings.push("Missing road node IDs may hide major junctions.");
    return warnings.join(" ");
  }
  function showInterruptions(path,box,message){
    const result=traceInterruptions(path,controls);
    markers=result.events;
    const title=document.createElement("h3");
    title.textContent="Potential interruptions";
    box.append(title);
    message(eventSummary(markers));
    const warning=layerWarning(result);
    if(warning)message(warning);
    message("Orange marks nearby map features. Purple marks bends in the trace. Flags can overlap or apply to another direction. Missing flags do not mean a clear route. Obey all controls.");
    if(!markers.length)return;
    const list=document.createElement("div");
    list.className="interruptions";
    for(const m of markers){
      const line=document.createElement("div"),button=document.createElement("button");
      button.type="button";
      button.textContent=(m.at/1000).toFixed(2)+" km · "+m.type+(m.angle?" "+m.angle+"°":"");
      button.onclick=()=>{center=m.point;z=18;render();$("map").scrollIntoView({block:"center"});};
      line.append(button);
      if(m.id>0){
        const link=document.createElement("a");
        link.href="https://www.openstreetmap.org/node/"+m.id;link.target="_blank";link.rel="noreferrer";
        link.textContent=" OSM node "+m.id+" ↗";line.append(link);
      }
      list.append(line);
    }
    box.append(list);
  }
  function inspect(s){
    selected=s;markers=[];
    render();
    const box=$("inspection");
    box.replaceChildren();
    const heading=document.createElement("strong");
    heading.textContent=s.name+" · "+(s.kind||s.surface);
    box.append(heading);
    function message(text){const el=document.createElement("p");el.textContent=text;box.append(el);}
    function action(text,fn){const b=document.createElement("button");b.textContent=text;b.onclick=fn;box.append(b);}
    if(s.path){
      try{showInterruptions(s.path,box,message);}
      catch(err){message(err.message);return;}
      render();
    }
    if(s.kind){
      const link=document.createElement("a");
      link.href="https://www.openstreetmap.org/way/"+s.id;link.target="_blank";link.rel="noreferrer";
      link.textContent=" View OSM way ↗";box.append(link);
      message("Surface tag: "+s.surface+". A mapped road is not necessarily a Strava segment. Verify endpoints, access and direction.");
      if(s.kind==="Restricted") return;
      function draft(path){
        const km=coverage(path,()=>"Unknown").length/1000;
        segment(undefined,{name:String(s.name).slice(0,180),path,lat:path[0][0],lon:path[0][1],
          km:+km.toFixed(3),surface:["Road","Gravel"].includes(s.kind)?s.kind:"Unknown"});
      }
      const directions=allowedDirections(s.tags);
      if(directions.includes(1))action("Draft in mapped direction",()=>draft(s.path));
      if(directions.includes(-1))action("Draft reversed",()=>draft([...s.path].reverse()));
      if(!directions.length)message("Review conditional or unclear direction tags before drafting.");
      const middle=s.path[Math.floor((s.path.length-1)/2)];
      const point=middle===s.path[0]?[(s.path[0][0]+s.path.at(-1)[0])/2,(s.path[0][1]+s.path.at(-1)[1])/2]:middle;
      const command=document.createElement("code");
      command.textContent="python3 discover.py --authorize --lat "+point[0].toFixed(5)+" --lon "+point[1].toFixed(5)+" --km 3";
      message("Local Strava search near this road with STRAVA_CLIENT_ID set:");
      box.append(command);
      return;
    }
    if(!s.path) message("Start only. Import a segment with a trace to check its surface.");
    else if(!match) message("Load roads along this trace to check the surface.");
    else {
      const result=coverage(s.path,match);
      message(Object.entries(result.share).map(([k,v])=>k+" "+(100*v).toFixed(1)+"%").join(" · "));
      const mismatch=Math.abs(result.length/1000/s.km-1)>.15;
      if(mismatch) message("Trace length differs from the recorded distance by over 15%. Check the geometry.");
      else if(result.share.Restricted) message("Possible restricted access. Verify before riding.");
      else if(result.suggestion && !isDemo()){
        const suggestion=result.suggestion;
        action("Use "+suggestion+" for this segment",()=>{
          data.segments[s.i].surface=suggestion;
          $("surface").value="All";persist();
        });
      } else message("No single verified surface. Check missing coverage and mixed roads.");
    }
    if(!isDemo()) action("Edit details",()=>segment(s.i));
  }
  let prospects=[],limited=false;
  function roadList(){
    const list=$("prospectList");
    list.replaceChildren();
    const search=$("roadName").value.toLowerCase();
    const min=+$("minRoad").value;
    const sort=$("roadSort").selectedIndex;
    const preference=$("texture").selectedIndex;
    const fine=r=>["fine_gravel","compacted"].includes(r.way.surface);
    const line=tripLine(),width=+$("widthKm").value;
    const filtered=prospects.filter(r=>preference!==2||fine(r))
      .filter(r=>!line||tripGap(...r.way.path[0],line)<=width).filter(r=>r.km>=min && String(r.way.name).toLowerCase().includes(search))
      .sort((a,b)=>sort===0?b.km-a.km:sort===1?a.away-b.away:b.straightness-a.straightness);
    if(preference===1)filtered.sort((a,b)=>Number(fine(b))-Number(fine(a)));
    $("prospectTotal").textContent="· "+filtered.length+" of "+prospects.length;
    if(!filtered.length){list.textContent="No matching tagged roads in this layer.";return;}
    let shown=0;
    function more(){
      const end=Math.min(filtered.length,shown+30);
      for(;shown<end;shown++){
        const r=filtered[shown],row=document.createElement("div");
        row.className="windowRow";
        const desc=document.createElement("span");
        desc.textContent=r.way.name+" · "+r.way.surface+" · "+r.km.toFixed(2)+" km · "+r.away.toFixed(1)+" km away · "+Math.round(r.straightness*100)+"% straight";
        const button=document.createElement("button");
        button.textContent="Inspect road";
        button.onclick=()=>{
          fit(r.way.path);inspect(r.way);
          $("inspection").scrollIntoView({block:"center"});
        };
        row.append(desc,button);list.append(row);
      }
      if(shown<filtered.length){
        const next=document.createElement("button");next.textContent="Show more roads";
        next.onclick=()=>{next.remove();more();};list.append(next);
      }
    }
    more();
  }
  for(const id of ["roadName","minRoad","roadSort"])$(id).oninput=roadList;
  function load(payload,onlyGravel=false){
    const next=readWays(payload);
    if(!next.length) throw Error("No roads with geometry found.");
    const index=onlyGravel?null:surfaceIndex(next,next[0].path[0]);
    controls=onlyGravel?null:interruptionIndex(payload,next);
    markers=[];
    limited=onlyGravel;
    prospects=gravelRoads(next).map(r=>({...r,away:offset(...r.way.path[0],originPlace()).dist}));
    roadList();
    roads=next;match=limited?null:index;review.replaceChildren();resetPlan();
    $("osmStatus").textContent=roads.length+(roads.length===1?" road":" roads")+" loaded · "+roads.filter(r=>r.kind==="Gravel").length+" gravel or compacted. Select a road or numbered pin. Loading another area replaces this layer.";
    if(limited){
      $("osmStatus").textContent+=" Discovery layer only. Load all roads for matching and planning.";
      $("prospects").open=true;
    }
    if(selected && !selected.kind) inspect(selected);
    else {selected=null;$("inspection").replaceChildren();render();}
  }
  let nextRequest=0;
  $("roads").onclick=async()=>{
    const only=$("gravelOnly").checked,limit=only?20:6;
    const [south,west]=gps(0,h),[north,east]=gps(w,0);
    if(Math.max(leg([north,west],[south,west]).m,leg([north,west],[north,east]).m)>limit*1000){
      $("osmStatus").textContent="Zoom in until both dimensions are below "+limit+" km.";return;
    }
    if(Date.now()<nextRequest){$("osmStatus").textContent="Please wait 15 seconds between Overpass requests.";return;}
    nextRequest=Date.now()+15000;
    const bounds=[south,west,north,east].map(v=>v.toFixed(4)).join(",");
    const query=roadQuery(bounds,only);
    $("roads").disabled=true;$("osmStatus").textContent="Loading road geometry from Overpass…";
    try {
      const res=await fetch("https://overpass-api.de/api/interpreter",{method:"POST",body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(30000)});
      if(!res.ok) throw Error("Overpass HTTP "+res.status);
      const payload=await res.json();
      payload.scout={bounds:bounds.split(",").map(Number),controls:!only};
      load(payload,only);
    } catch(e){$("osmStatus").textContent=e.message+". Try later or open local Overpass JSON.";}
    finally{$("roads").disabled=false;}
  };
  $("osmFile").onclick=()=>$("osmInput").click();
  $("osmInput").onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try {
      if(file.size>25000000) throw Error("Choose a file below 25 MB");
      const payload=JSON.parse(await file.text());
      load(payload,payload?.scout?.gravelOnly===true);
      fit(roads.flatMap(r=>r.path));
    } catch(err){$("osmStatus").textContent=err.message;}
    e.target.value="";
  };
  function zoom(d){z=Math.min(18,Math.max(3,z+d));render();}
  $("zoomIn").onclick=()=>zoom(1);$("zoomOut").onclick=()=>zoom(-1);
  $("seeTrip").onclick=()=>{
    $("atlas").open=true;render();fit(tripLine());
    $("map").scrollIntoView({block:"center"});
  };
  $("mapBase").onclick=()=>{
    const name=prompt("Save this map center as",center.map(v=>v.toFixed(4)).join(", "));
    if(name)saveBase({name,lat:center[0],lon:center[1]});
  };
  document.addEventListener("basechange",()=>{
    const origin=originPlace();
    home=[origin.lat,origin.lon];center=home;z=10;
    for(const r of prospects)r.away=offset(...r.way.path[0],origin).dist;
    roadList();
  });
  $("home").onclick=()=>{center=home;z=10;render();};
  $("fit").onclick=()=>fit(visible.flatMap(traceOf));
  $("tiles").onchange=()=>{
    if(location.protocol==="file:" && $("tiles").checked){
      $("tiles").checked=false;$("osmStatus").textContent="Start the local HTTP server to use online tiles.";
    }
    render();
  };
  canvas.onkeydown=e=>{
    const moves={ArrowRight:[80,0],ArrowLeft:[-80,0],ArrowUp:[0,-80],ArrowDown:[0,80]};
    if(Object.hasOwn(moves,e.key)){
      const [x,y]=moves[e.key];center=gps(w/2+x,h/2+y);render();
    } else if(["+","=","-"].includes(e.key)) zoom(e.key==="-"?-1:1);
    else return;
    e.preventDefault();
  };
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY];};
  canvas.onpointercancel=()=>{drag=null;};
  canvas.onpointerup=e=>{
    if(!drag) return;
    const dx=e.clientX-drag[0],dy=e.clientY-drag[1];drag=null;
    if(Math.hypot(dx,dy)>5){center=gps(w/2-dx,h/2-dy);render();return;}
    const x=e.offsetX,y=e.offsetY;
    const s=visible.find(s=>{const [u,v]=pixel([s.lat,s.lon]);return Math.hypot(x-u,y-v)<15;});
    if(s){inspect(s);return;}
    let nearest=null,best=10;
    for(const r of roads){
      let [a,b]=pixel(r.path[0]);
      for(const point of r.path.slice(1)){
        const [u,v]=pixel(point),dx=u-a,dy=v-b;
        const t=Math.min(1,Math.max(0,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1)));
        const d=Math.hypot(x-a-t*dx,y-b-t*dy);
        if(d<best){best=d;nearest=r;}
        a=u;b=v;
      }
    }
    if(nearest) inspect(nearest);
    else {center=gps(x,y);render();}
  };
  $("rankRows").addEventListener("click",e=>{
    if(e.target.dataset.map==null)return;
    const s=visible.find(s=>s.i===+e.target.dataset.map);
    $("atlas").open=true;render();fit(traceOf(s));inspect(s);
    $("atlas").scrollIntoView({block:"start"});
  });
  $("goPoint").onclick=()=>{
    const lat=$("goLat").valueAsNumber,lon=$("goLon").valueAsNumber;
    if(!validPoint([lat,lon])||Math.abs(lat)>85){
      $("osmStatus").textContent="Check latitude (−85 to 85) and longitude (−180 to 180).";return;
    }
    center=[lat,lon];z=15;render();
  };
  $("useCenter").onclick=()=>{
    $("goLat").value=center[0].toFixed(5);$("goLon").value=center[1].toFixed(5);
  };
  const review=$("bulkRows");
  $("bulkSurface").onclick=()=>{
    review.replaceChildren();
    if(!match){review.textContent="Load roads before reviewing traces.";return;}
    if(isDemo()){review.textContent="Switch to My segments to review imported traces.";return;}
    const candidates=visible.filter(s=>s.path);
    if(!candidates.length){review.textContent="No traces in the current filters. Try All surfaces.";return;}
    const checks=[];
    for(const s of candidates){
      const line=document.createElement("div"),label=document.createElement("label");
      line.className="windowRow";label.className="inline";
      const result=coverage(s.path,match);
      const mismatch=Math.abs(result.length/1000/s.km-1)>.15;
      if(s.surface==="Unknown"&&!mismatch&&result.suggestion){
        const input=document.createElement("input");
        input.type="checkbox";label.append(input);checks.push({input,s,kind:result.suggestion});
      }
      const info=Object.entries(result.share).map(([k,v])=>k+" "+(100*v).toFixed(1)+"%").join(" · ");
      label.append(" "+s.name+" · "+info+(mismatch?" · check length":"")+" · current "+s.surface);
      const flags=traceInterruptions(s.path,controls);
      const detail=document.createElement("span");
      detail.textContent=eventSummary(flags.events)+" "+layerWarning(flags);
      label.append(document.createElement("br"),detail);
      const show=document.createElement("button");
      show.textContent="Inspect";
      show.onclick=()=>{fit(s.path);inspect(s);$("map").scrollIntoView({block:"center"});};
      line.append(label,show);review.append(line);
    }
    if(!checks.length)return;
    const accept=document.createElement("button");
    accept.textContent="Apply checked surfaces";
    accept.onclick=()=>{
      const checked=checks.filter(c=>c.input.checked);
      if(!checked.length)return;
      for(const {s,kind} of checked)data.segments[s.i].surface=kind;
      $("surface").value="All";
      persist();
      $("osmStatus").textContent=checked.length+" surface assignments saved. Edit individual entries to revise.";
    };
    review.append(accept);
  };
  let plan=null,picks=[];
  function resetPlan(clear=false){
    if(clear)review.replaceChildren();
    plan=null;
    $("downloadTrip").disabled=true;
    $("trip").replaceChildren();
    if(clear){
      picks=[];
      $("choices").replaceChildren();
      for(const s of visible.filter(s=>s.path)){
        const label=document.createElement("label"),input=document.createElement("input");
        label.className="inline";
        input.type="checkbox";
        input.onchange=()=>{
          if(input.checked&&picks.length>=8){input.checked=false;return;}
          if(input.checked)picks.push(s);else picks=picks.filter(x=>x!==s);
          resetPlan();
          $("trip").textContent=picks.length?"First effort: "+picks[0].name:"";
        };
        label.append(input," "+s.name+" · "+s.km+" km");
        $("choices").append(label);
      }
      if(!$("choices").childElementCount)$("choices").textContent="No visible traces yet. Import segments with geometry or draft from a mapped road.";
    }
    render();
  }
  $("loop").onchange=()=>resetPlan();
  $("buildTrip").onclick=()=>{
    resetPlan();
    try{
      if(limited)throw Error("Load a full road layer for route planning.");
      plan=planAttempts(picks,roads,$("loop").checked);
      const heading=document.createElement("strong");
      heading.textContent=(plan.total/1000).toFixed(2)+" km total · "+(plan.transfer/1000).toFixed(2)+" km connecting efforts";
      $("trip").append(heading);
      for(const part of plan.parts){
        const line=document.createElement("div");
        line.textContent=part.name+" · "+(part.m/1000).toFixed(2)+" km";
        $("trip").append(line);
      }
      $("downloadTrip").disabled=false;
      fit(plan.parts.flatMap(p=>p.path));
    }catch(err){$("trip").textContent=err.message;}
  };
  $("downloadTrip").onclick=()=>{
    if(!plan)return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([routeGPX(plan)],{type:"application/gpx+xml"}));
    link.download="gravel-scout-draft.gpx";link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  resetPlan(true);
  $("atlas").ontoggle=render;
  let priorLine=null,priorFilter="";
  document.addEventListener("shortlist",()=>{
    const filter=$("widthKm").value+"|"+$("texture").value;
    if(priorLine!==tripLine()||priorFilter!==filter){
      priorLine=tripLine();priorFilter=filter;roadList();
    }
    selected=null;markers=[];$("inspection").replaceChildren();resetPlan(true);});
  new ResizeObserver(render).observe(canvas);
})();
