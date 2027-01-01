"use strict";
// Regional planning lines only. For finer filtering load the actual drive as GPX.
const duluthLine=[[44.986,-93.276],[45.08,-93.18],[45.25,-93.05],[45.39,-92.99],
  [45.73,-92.99],[45.83,-92.99],[46.01,-92.95],[46.46,-92.75],[46.67,-92.47],[46.73,-92.22],[46.786,-92.1]];
const shoreLine=duluthLine.concat([[46.84,-92.02],[46.89,-91.82],[47.02,-91.67],[47.14,-91.47],
  [47.29,-91.27],[47.47,-91.12],[47.58,-90.83],[47.66,-90.61],[47.75,-90.33],[47.81,-90.05],[47.97,-89.69],[48,-89.58]]);

function tripGap(lat,lon,path){
  // Project onto finite line segments in local kilometers.
  const scale=111.195*Math.cos(lat*Math.PI/180);
  let closest=Infinity,x=(path[0][1]-lon)*scale,y=(path[0][0]-lat)*111.195;
  for(let i=1;i<path.length;i++){
    const u=(path[i][1]-lon)*scale,v=(path[i][0]-lat)*111.195;
    const dx=u-x,dy=v-y;
    const t=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
    closest=Math.min(closest,(x+t*dx)**2+(y+t*dy)**2);
    x=u;y=v;
  }
  return Math.sqrt(closest);
}
function checkedRecords(rows){
  if(!Array.isArray(rows)||rows.length>5000)throw Error("Check record list.");
  return rows.map(r=>{
    if(!r||typeof r.name!=="string"||!r.name.trim()||r.name.length>300||
      !Number.isFinite(r.km)||r.km<=0||r.km>1500||!Number.isInteger(r.seconds)||r.seconds<1||r.seconds>604800||
      !Number.isFinite(r.elev)||r.elev<0||r.elev>50000||typeof r.date!=="string"||
      !/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!Number.isFinite(Date.parse(r.date))||
      new Date(r.date).toISOString().slice(0,10)!==r.date)throw Error("Invalid record entry.");
    const {name,km,seconds,elev,date}=r;
    return {name,km,seconds,elev,date};
  });
}
function recordIndex(rows){
  const index=new Map();
  const key=name=>name.trim().toLowerCase().replace(/\s+/g," ");
  for(const r of rows){
    const k=key(r.name);
    if(!index.has(k))index.set(k,[]);
    index.get(k).push(r);
  }
  return s=>{
    const hits=index.get(key(s.name))?.filter(r=>Math.abs(r.km-s.km)<=.010001);
    return hits?.length===1?hits[0]:null;
  };
}
if(typeof module!=="undefined")module.exports={tripGap,duluthLine,shoreLine,checkedRecords,recordIndex};

const northLoop={name:"North Loop",lat:44.986,lon:-93.276};
function checkedPlaces(places){
  if(!Array.isArray(places)||places.length>100)throw Error("Use up to 100 saved starts.");
  return places.map(place=>{
    if(!place||typeof place.name!=="string"||!place.name.trim()||place.name.length>120||
       !Number.isFinite(place.lat)||Math.abs(place.lat)>85||!Number.isFinite(place.lon)||Math.abs(place.lon)>180)
      throw Error("Check the location name, latitude and longitude.");
    return {name:place.name.trim(),lat:place.lat,lon:place.lon};
  });
}
if(typeof module!=="undefined")Object.assign(module.exports,{northLoop,checkedPlaces});

function checkedPlacements(rows){
  return checkedRecords(rows).map((r,i)=>{
    const {sport,rank}=rows[i];
    if(!["Ride","Run","Virtual Ride"].includes(sport)||!Number.isInteger(rank)||rank<2||rank>10)
      throw Error("Check sport and placement (2–10).");
    return {...r,sport,rank};
  });
}
function parsePlacements(input){
  const lines=input.trim().split(/\r?\n/).filter(l=>l.trim());
  if(/^sport\s*\|/i.test(lines[0]))lines.shift();
  if(!lines.length||lines.length>5000)throw Error("Paste 1–5,000 result rows.");
  return checkedPlacements(lines.map((line,i)=>{
    const cols=line.split("|").map(s=>s.trim());
    const [sport,rank,name,km,elev,time,date]=cols;
    if(cols.length!==7||!elev||!/^(?:\d+:[0-5]\d|\d{1,2}):[0-5]\d$/.test(time))
      throw Error("Check result row "+(i+1)+".");
    const seconds=time.split(":").reduce((n,t)=>n*60+Number(t),0);
    return {sport,rank:Number(rank),name,km:Number(km),elev:Number(elev),seconds,date};
  }));
}
function placementIndex(rows,sport){
  return recordIndex(rows.filter(r=>r.sport===sport));
}
// Compare the listed effort itself, independently of today's map and PR.
function placementComparisons(rows,segments,category,sort){
  const find=recordIndex(segments);
  const compared=rows.map(r=>{
    const match=r.sport==="Ride"?find(r):null;
    const time=match?.[category==="QOM"?"qom":"kom"]??null;
    const gap=time==null?null:r.seconds-time;
    const gain=gap==null||gap<0?null:gap+1;
    return {r,match,time,gap,gain,percent:gain==null?null:100*gain/r.seconds};
  });
  const key=sort==="percent"?"percent":sort==="gain"?"gain":null;
  return compared.sort((a,b)=>
    (key?((a[key]??Infinity)-(b[key]??Infinity)):0) ||
    a.r.rank-b.r.rank||b.r.date.localeCompare(a.r.date));
}
if(typeof module!=="undefined")module.exports.placementComparisons=placementComparisons;

function recordGap(seconds,kom){
  if(!kom || !seconds)return "";
  const gap=seconds-kom;
  if(gap<0)return " · Faster than saved record by "+(-gap)+" s · Verify record";
  return (gap?" · "+gap+" s behind":" · Tied")+" · "+(gap+1)+" s to gain for outright lead";
}
function placementLabel(r,kom){
  if(!r)return "";
  const time=[Math.floor(r.seconds/3600),Math.floor(r.seconds/60)%60,r.seconds%60]
    .map(t=>String(t).padStart(2,"0")).join(":").replace(/^00:/,"");
  return " · Possible #"+r.rank+" · "+time+" ("+r.date+")"+
    recordGap(r.seconds,kom);
}
if(typeof module!=="undefined")Object.assign(module.exports,{checkedPlacements,parsePlacements,placementIndex,placementLabel,recordGap});

function bindPlaceSearch(input,search,box,choose){
  search.onclick=async()=>{
    const name=input.value.trim();
    if(name.length<2){box.textContent="Enter a city or postal code.";return;}
    search.disabled=true;box.textContent="Looking up…";
    try{
      const response=await fetch("https://geocoding-api.open-meteo.com/v1/search?"+new URLSearchParams({name,count:8}),{signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error();
      const hits=(await response.json()).results||[];
      box.replaceChildren();
      for(const hit of hits){
        const entry={name:[hit.name,hit.admin1,hit.country].filter(Boolean).join(", ").slice(0,120),lat:hit.latitude,lon:hit.longitude};
        const button=document.createElement("button");button.textContent=entry.name;
        button.onclick=()=>choose(entry);box.append(button);
      }
      if(!hits.length)box.textContent="No matches. Try a nearby city or enter coordinates.";
    }catch{box.textContent="Lookup unavailable. Enter coordinates instead.";}
    finally{search.disabled=false;}
  };
  input.onkeydown=e=>{if(e.key==="Enter")search.click();};
}

// One-way travel estimates are tab-local. No routing service or physical effort inference.
const scoutTravel=(()=>{
  const modes=["Transit","Rideshare","Drive","Walk","Bike","Run","Mixed"];
  const key=(origin,s)=>"scout-travel:"+JSON.stringify([origin.lat,origin.lon,s.lat,s.lon]);
  function read(origin,s){
    try{
      const value=JSON.parse(sessionStorage.getItem(key(origin,s)));
      if(value&&modes.includes(value.mode)&&Number.isInteger(value.minutes)&&value.minutes>=0&&value.minutes<=1440)
        return {mode:value.mode,minutes:value.minutes};
    }catch{ /* Missing or inaccessible session storage */ }
    return null;
  }
  function label(plan){
    return plan?" · "+plan.mode+" "+plan.minutes+" min":"";
  }
  function edit(origin,s,redraw){
    const plan=read(origin,s),dialog=document.createElement("dialog");
    dialog.innerHTML='<form><h2>Travel to start</h2><p></p><label>Mode<select name="methodName"></select></label>'+
      '<label>One-way minutes including waits<input name="minutes" type="number" min="0" max="1440" required></label>'+
      '<p>Manual estimate for this pair of locations. Stored only in this browser tab. Set athletic approach separately.</p>'+
      '<nav><button type="button">Cancel</button><button type="button">Forget</button><button class="primary">Save travel</button></nav></form>';
    const form=dialog.querySelector("form");
    form.querySelector("p").textContent=origin.name+" → "+s.name;
    const [cancel,forget]=form.querySelectorAll("button");
    const mode=form.elements.namedItem("methodName"),minutes=form.elements.namedItem("minutes");
    for(const name of modes)mode.add(new Option(name,name));
    mode.value=plan?.mode||modes[0];minutes.value=plan?.minutes??"";
    cancel.onclick=()=>dialog.close();
    forget.disabled=!plan;
    function change(entry){
      try{
        const k=key(origin,s);
        if(entry)sessionStorage.setItem(k,JSON.stringify(entry));
        else sessionStorage.removeItem(k);
      }catch{alert("Tab storage unavailable.");return;}
      dialog.close();redraw();
    }
    forget.onclick=()=>change(null);
    form.onsubmit=e=>{e.preventDefault();change({mode:mode.value,minutes:minutes.valueAsNumber});};
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);dialog.showModal();
  }
  return {read,label,edit,key};
})();
if(typeof module!=="undefined")module.exports.scoutTravel=scoutTravel;
