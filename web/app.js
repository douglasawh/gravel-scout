"use strict";
const $ = id=>document.getElementById(id);
const dialog = document.querySelector("dialog"), form = document.querySelector("form");
const data=readData();
const p = data.profile;
function activeProfile(){
  const factor=Number($("gravelFactor").value);
  const percent=Number($("readiness").value)||100;
  const pair=Object.fromEntries(Object.keys(pairDefaults).map(k=>[k,+$(k).value]));
  const position=$("position").value;
  const bikes=p.bikes.map(b=>({...b,crr:b.crr*factor,
    cda:position==="Hoods"?(b.hoods??.38):position==="Drops"?(b.drops??.33):b.cda}));
  return {...p,origin:originPlace(),pair,watts:p.watts.map(w=>w*percent/100),bikes};
}
const demo = [
  ["Orchard straight",1.8,0.1,178,45.11,-93.7],
  ["Quarry rollers",8.6,0.5,930,44.71,-93.53],
  ["Prairie dash",0.19,0,14,45.29,-93.33],
  ["Old mill grade",2.8,3.1,362,44.8,-92.84],
  ["Lake country loop",78,0,8970,45.23,-93.87],
  ["Ridge crossing",22,0.2,2310,44.59,-93.75],
  ["Paved connector",5,0,400,45.09,-93.58,"Road"]
].map(([name,km,grade,kom,lat,lon,surface="Gravel"],i)=>({name,km,grade,kom,qom:[193,996,16,391,9600,2463,425][i],lat,lon,surface,athletes:i===3?16:undefined,heading:[85,205,270,180,45,135,310][i]}));
const escapeText = v=>String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const clock = t=>t ? [Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(v=>String(v).padStart(2,"0")).join(":").replace(/^00:/,"") : "—";
const watts = v=>v==null?"—":Math.round(v)+" W";
const isDemo = ()=>$("collection").value==="demo";
function persist(){
  if(!$("storageStatus").hidden){draw();return;}
  try { localStorage.setItem("gravel-v1",JSON.stringify(data)); }
  catch {
    $("storageStatus").textContent="Browser storage unavailable or full. Download a private backup before leaving.";
    $("storageStatus").hidden=false;
  }
  draw();
}
let visible=[],selectedWind=null,drivePath=null;
function originPlace(){return data.places?.[data.base-1]||northLoop;}
function refreshBase(){
  const origin=originPlace();
  $("base").replaceChildren(...[northLoop,...data.places||[]].map((r,i)=>new Option(r.name,i)));
  $("base").value=String(data.base||0);
  $("deleteBase").disabled=!data.base;
  $("baseName").textContent=origin.name;
  $("weatherPoint").options[0].text=origin.name;
  $("baseInfo").textContent=origin.name+" · "+origin.lat.toFixed(5)+", "+origin.lon.toFixed(5)+
    " · Import starred segments with client ID configured, or import a GPX file";
  $("baseCommand").textContent="python3 discover.py --authorize --starred > starred.json";
  $("goLat").value=origin.lat;$("goLon").value=origin.lon;
}
function changeBase(index){
  data.base=index;
  $("corridor").value="radius";
  if($("requirement").value==="Possible record")$("requirement").selectedIndex=0;
  $("radius").value=80;
  refreshBase();
  document.dispatchEvent(new Event("basechange"));
  persist();
}
function saveBase(place){
  try{
    const [entry]=checkedPlaces([place]);
    const places=data.places||[];
    let index=places.findIndex(x=>x.lat===entry.lat&&x.lon===entry.lon);
    if(index<0){
      data.places=checkedPlaces([...places,entry]);
      index=places.length;
    }
    changeBase(index+1);$("cityResults").replaceChildren();
    $("travel").open=true;
  }catch(err){alert(err.message);}
}
$("base").onchange=()=>changeBase(+$("base").value);
$("deleteBase").onclick=()=>{
  if(!data.base||!confirm("Forget this starting point? Your segments will stay saved."))return;
  data.places.splice(data.base-1,1);changeBase(0);
};
$("saveBase").onclick=()=>saveBase({name:$("placeName").value,lat:$("placeLat").valueAsNumber,lon:$("placeLon").valueAsNumber});
bindPlaceSearch($("city"),$("citySearch"),$("cityResults"),saveBase);
refreshBase();
function tripLine(){
  return {duluth:duluthLine,shore:shoreLine,custom:drivePath}[$("corridor").value]||null;
}
function showTop(){
  const all=data.placements||[],sport=$("topSport").value,query=$("topSearch").value.trim().toLowerCase();
  const category=data.recordType==="QOM"?"QOM":"KOM";
  $("topRecord").textContent=category;
  const filtered=all.filter(r=>(sport==="All"||sport===r.sport)&&r.rank<=+$("topRank").value&&r.name.toLowerCase().includes(query));
  const rows=placementComparisons(filtered,data.segments,category,$("topOrder").value);
  $("topBadge").textContent="· "+all.length+" saved";
  $("topStatus").textContent=rows.length+" shown · "+rows.filter(x=>x.r.rank===2).length+" second places · "+rows.filter(x=>x.gain!=null).length+" comparable rides";
  $("topClear").disabled=!all.length;
  $("topRows").replaceChildren();
  for(const {r,match,time,gap,gain,percent} of rows){
    const row=$("topRows").insertRow();
    const record=r.sport!=="Ride"?"—":!match?"No unique match":time?clock(time):"Unknown";
    for(const v of [r.name,r.sport,r.rank,r.km.toFixed(2),r.elev,clock(r.seconds),r.date,record,
        gap==null?"—":gap<0?"Verify":gap===0?"Tied":gap+" s",gain==null?"—":gain+" s",
        percent==null?"—":percent<.01?"<0.01%":percent.toFixed(2)+"%"])row.insertCell().textContent=v;
  }
}
for(const id of ["topSport","topRank","topSearch","topOrder"])$(id).oninput=showTop;
$("topImport").onclick=()=>{
  try{
    const rows=parsePlacements($("topInput").value);
    if(data.placements?.length&&!confirm("Replace the top 10 list with "+rows.length+" results?"))return;
    data.placements=rows;$("topInput").value="";$("topSearch").value="";
    $("topRank").selectedIndex=$("topSport").selectedIndex=0;
    showTop();persist();
  }catch(err){$("topStatus").textContent=err.message;}
};
$("topClear").onclick=()=>{
  if(!confirm("Remove all saved top 10 results?"))return;
  delete data.placements;showTop();persist();
};
showTop();
$("topList").ontoggle=()=>{if($("topList").open)showTop();};
function showRecords(){
  const rows=data.records||[];
  $("recordBadge").textContent="· "+rows.length+" saved";
  $("recordInfo").textContent=rows.length?
    rows.filter(r=>r.seconds<60).length+" under a minute · "+rows.filter(r=>r.seconds>=3600).length+
    " at least an hour. Matches use name and distance within 10 m. Verify before marking Held. Elevation is copied as displayed.":
    "Import a private list to flag possible matches. Records without coordinates stay off the map.";
  $("forgetRecords").disabled=$("reviewRecords").disabled=!rows.length;
  $("recordRows").replaceChildren();
  for(const r of rows){
    const row=$("recordRows").insertRow();
    for(const value of [r.name,r.km,r.elev,clock(r.seconds),(3600*r.km/r.seconds).toFixed(1),r.date])
      row.insertCell().textContent=value;
  }
}
function importKit(input){
  const kit=checkedBackup({profile:input.profile,segments:[],records:input.records});
  if(!kit.records?.length)throw Error("Missing record list.");
  const existing=new Map((data.records||[]).map(r=>[r.name+"|"+r.km,r]));
  for(const r of kit.records)existing.set(r.name+"|"+r.km,r);
  const merged=checkedRecords([...existing.values()]);
  if(!confirm("Merge "+kit.records.length+" records into your private list? Matching names and distances will be updated. Your segments stay unchanged."))return;
  data.records=merged;
  if(confirm("Also apply the included rider mass, height, power curve and bike? Existing bikes are retained. Cancel to import records only.")){
    const bikes=p.bikes.slice(), bike=kit.profile.bikes[kit.profile.active];
    let index=bikes.findIndex(b=>JSON.stringify(b)===JSON.stringify(bike));
    if(index<0)index=bikes.push(bike)-1;
    if(!kit.profile.cp&&p.cp)kit.profile.cp=p.cp;
    for(const key of Object.keys(p))delete p[key];
    Object.assign(p,kit.profile,{bikes,active:index});
  }
  showRecords();$("personalList").open=true;persist();
}
$("recordImport").onclick=()=>$("file").click();
$("forgetRecords").onclick=()=>{
  if(!confirm("Clear the private record list? Segment statuses will stay unchanged."))return;
  delete data.records;showRecords();persist();
};
$("reviewRecords").onclick=()=>{
  $("excludeTerms").value=$("maxRiders").value="";
  showReal();$("requirement").value="Possible record";$("state").value="All";

  $("terrainMode").selectedIndex=2;$("mode").value="Solo";$("corridor").value="radius";$("texture").selectedIndex=0;
  $("refine").open=true;draw();$("count").scrollIntoView();
};
$("loadTrip").onclick=()=>$("driveFile").click();
$("driveFile").onchange=async e=>{
  try{
    const file=e.target.files[0];if(!file)return;
    if(file.size>10000000)throw Error("Choose a GPX file under 10 MB.");
    drivePath=gpxCandidate(await file.text(),file.name).path;
    $("corridor").options[3].disabled=false;$("corridor").value="custom";draw();
  }catch(err){alert(err.message);}
  finally{e.target.value="";}
};
for(const id of ["corridor","texture","widthKm"])$(id).onchange=()=>{
  if(!$("widthKm").value||!$("widthKm").checkValidity())$("widthKm").value=20;
  draw();
};
showRecords();
function draw(){
  if($("topList").open)showTop();
  const category=data.recordType==="QOM"?"QOM":"KOM";
  const targetMode=$("targetMode").value;
  $("recordType").value=category;
  $("recordHeading").textContent=targetMode==="top10"?"Top 10":category;
  $("bike").replaceChildren(...p.bikes.map((b,i)=>new Option(b.name,i,false,i===p.active)));
  const group = $("mode").value==="Group", radius = +$("radius").value||80;
  const surface = $("surface").value, duration = $("duration").selectedIndex;
  const current=activeProfile();
  $("strategyBadge").textContent="· "+$("position").value+" · CdA "+current.bikes[p.active].cda+
    " · pair ≥ "+current.pair.minMinutes+" min";
  const options={rehearsal:$("ttRange").selectedIndex===1,maxTravel:$("maxTravel").valueAsNumber,exclude:$("excludeTerms").value,maxAthletes:$("maxRiders").valueAsNumber,query:$("query").value,status:$("state").value,requirement:$("requirement").value,sort:$("sort").value};
  const line=tripLine(),width=+$("widthKm").value,texture=$("texture").selectedIndex;
  const findRecord=recordIndex(data.records||[]),findTop=placementIndex(data.placements||[],"Ride");
  const reviewing=!line&&options.requirement==="Possible record";
  $("radius").disabled=!!line||reviewing;$("seeTrip").disabled=!line;
  $("tripBadge").textContent="· "+originPlace().name+" · "+$("corridor").selectedOptions[0].text+(line?" ± "+width+" km":"")+" · "+$("texture").value;
  const candidates = filterRows((isDemo()?demo:data.segments)
    .map((s,i)=>estimate({...targetView(s,category,targetMode),i,travel:isDemo()?null:scoutTravel.read(current.origin,s),record:isDemo()?null:findRecord(s),placement:isDemo()?null:findTop(s),gap:line?tripGap(s.lat,s.lon,line):null},current,group,selectedWind))
    .filter(s=>texture!==2||s.texture==="Smooth")
    .filter(s=>!group||(s.kom&&s.kom>=current.pair.minMinutes*60))
    .filter(s=>(line?s.gap<=width:reviewing||s.dist<=radius) && (surface==="All"||surface===s.surface)
      && (!duration || (s.kom && duration===(s.kom<60?1:s.kom<1200?2:s.kom<3600?3:4))))
    .filter(s=>!$("historyFilter").selectedIndex || $("historyFilter").selectedIndex===(s.pr||s.local?2:1))
    .sort((a,b)=>(b.reserve??-Infinity)-(a.reserve??-Infinity)),options);
  const mode=$("terrainMode").selectedIndex;
  const grade=$("gradeLimit").valueAsNumber, riders=$("fieldLimit").valueAsNumber;
  const rows=candidates.filter(s=>{
    s.terrain=terrainTag(s,grade,riders);
    return mode===2 || (s.terrain!=="Outside limits" && (mode===0 || s.terrain!=="Small field"));
  });
  if(texture===1&&options.sort==="Reserve")rows.sort((a,b)=>
    Number(a.reserve==null)-Number(b.reserve==null)||Number(b.texture==="Smooth")-Number(a.texture==="Smooth"));
  if(mode===0&&options.sort!=="Travel time")rows.sort((a,b)=>Number(a.terrain==="Small field")-Number(b.terrain==="Small field"));
  $("terrainSummary").textContent="· "+$("terrainMode").value+" · "+(candidates.length-rows.length)+" hidden";
  $("filterBadge").textContent="· "+options.status+" · "+options.sort+(options.requirement==="All"?"":" · "+options.requirement)+(options.query?" · search active":"");
  $("reserveHeading").textContent=options.sort==="Reserve"?"Reserve ↓":"Reserve";
  visible=rows;
  document.dispatchEvent(new Event("shortlist"));
  $("refreshIds").disabled=isDemo()||!rows.some(s=>s.id);
  if(options.rehearsal)$("filterBadge").textContent+=" · 20–45 km";
  if(Number.isFinite(options.maxTravel))$("filterBadge").textContent+=" · ≤ "+options.maxTravel+" min travel";
  $("save").disabled=isDemo() || !data.segments.length;
  const top = rows.find(s=>s.reserve!=null);
  const partial=p.sources?.some(v=>v==="Example"||v==="Unverified"||v==="Estimated"||v==="Interrupted");
  $("lead").textContent=(isDemo()?"Fictional demo":"My segments")+"  /  "+(p.curveName||(p.custom?(partial||!p.sources?"Partly unverified curve":"Custom power curve"):"Example power curve"));
  $("winner").textContent=top?.name || (rows.length?"Review segment details":"No matching segments");
  $("detail").textContent=top ? "Beat "+category+" "+clock(top.kom)+" with "+clock(top.kom-1)+" at "+(top.speed*3.6).toFixed(1)+" km/h" : "Add a segment or adjust the filters.";
  $("summary").textContent=top ? $("mode").selectedOptions[0].text+" · "+watts(group?top.assisted:top.solo)+" required · "+watts(top.available)+" available · "+top.source : "Set the "+category+" and surface to rank a segment.";
  const scale=line||reviewing?rows.reduce((n,s)=>Math.max(n,s.dist),1):radius;
  $("count").textContent=reviewing?rows.length+" possible matches across all locations":rows.length+" starts within "+(line?width+" km of "+$("corridor").selectedOptions[0].text:radius+" km of "+originPlace().name);
  $("note").textContent=(isDemo()?"All demo locations and records are invented. ":"")+
    "Unranked entries need a surface and "+category+", a target within your power curve and positive modeled power. Check the route before attempting.";
  $("radar").innerHTML='<g stroke="#79a89a" fill="none" opacity=".6"><circle r="99"/><circle r="66"/><circle r="33"/><path d="M-99 0H99M0 -99V99"/></g><text x="-5" y="-104" fill="white" font-size="12">N</text><circle r="4" fill="white"/>'+
    rows.map(s=>'<circle cx="'+99*s.east/scale+'" cy="'+(-99*s.north/scale)+'" r="'+(s===top?8:4)+'" fill="'+(s===top?"#c4f16a":"#a1cabe")+'"><title>'+escapeText(s.name)+'</title></circle>').join("");
  $("rankRows").innerHTML=rows.map(s=>{
    const label=escapeText(s.name)+placementLabel(s.placement,s.kom)+(s.record?" · Possible record "+clock(s.record.seconds)+" ("+s.record.date+")":"")+
      (s.gap==null?"":" · "+s.gap.toFixed(1)+" km off route")+(s.texture?" · "+s.texture:"")+(s.status?" · "+s.status:"")+scoutTravel.label(s.travel);
    const link=s.id?'<a target="_blank" rel="noreferrer" href="https://www.strava.com/segments/'+s.id+'">'+label+' ↗</a>':label;
    const reserve=s.needsTop10?"Needs Top 10":s.outsideCurve?"Outside curve":s.missingBearing?"Add bearing":s.reserve==null?"Review":'<b class="'+(s.reserve>=0?"good":"bad")+'">'+(s.reserve>0?"+":"")+s.reserve.toFixed(1)+'%</b>';
    const action=(s.reserve==null?"":'<button data-analyze="'+s.i+'">Compare</button> ')+'<button data-map="'+s.i+'">Map</button> '+(isDemo()?"":'<button data-edit="'+s.i+'">Edit</button> <button data-travel="'+s.i+'">Travel</button>');
    return '<tr><td><strong>'+link+'</strong><span>'+s.dist.toFixed(1)+' km away · '+s.surface+' · '+s.grade+'% · '+s.terrain+(s.ttValue?' · TT '+s.ttValue.score:'')+(s.effortType?' · '+s.effortType:'')+(s.opportunityOverride?' · Override':'')+(s.local?' · Local '+clock(s.local.seconds)+' ('+s.local.count+'×)':'')+(s.pr?' · PR '+clock(s.pr)+recordGap(s.pr,s.kom):'')+(s.athletes?' · '+s.athletes+' riders':'')+(selectedWind && s.head!=null?' · '+Math.abs(s.head).toFixed(1)+' km/h '+(s.head>0?'headwind':'tailwind'):'')+'</span></td>'+
      [s.km+" km",clock(s.kom)+(s.komSource==="strava"?"<span>Strava</span>":""),s.speed?(3.6*s.speed).toFixed(1)+" km/h":"—",watts(s.solo),watts(s.assisted),watts(s.available)+(s.source?"<span>"+escapeText(s.source)+"</span>":""),reserve,action].map(c=>"<td>"+c+"</td>").join("")+"</tr>";
  }).join("");
}
$("strategy").onchange=()=>{
  for(const el of $("strategy").querySelectorAll("input"))
    if(!el.value||!el.checkValidity())el.value=el.defaultValue;
  draw();
};
$("resetStrategy").onclick=()=>{
  for(const el of $("strategy").querySelectorAll("input"))el.value=el.defaultValue;
  $("position").selectedIndex=0;
  draw();
};
$("terrain").onchange=()=>{
  for(const el of $("terrain").querySelectorAll("input"))if(el.type==="number"&&(!el.value||!el.checkValidity()))el.value=el.defaultValue;
  draw();
};
$("excludeTerms").oninput=draw;
$("maxRiders").oninput=draw;
$("skipParkways").onclick=()=>{
  const input=$("excludeTerms");
  const preset="summit ave, minnehaha pkwy, minnehaha parkway, victory memorial";
  input.value=parseExcludeTerms(input.value+","+preset).join(", ");
  draw();
};
$("batchIds").onclick=()=>{
  const ids=segmentIds($("resultLinks").value);
  $("matchInfo").textContent=ids.length?ids.length+" unique IDs for lookup.":"Paste segment links or IDs first.";
  if(ids.length)downloadJSON(ids,"segment-ids.json");
};
$("matchRecords").onclick=()=>{
  const ids=new Set(segmentIds($("resultLinks").value));
  const status=$("resultKind").value;
  const matches=data.segments.filter(s=>s.id&&ids.delete(s.id));
  const changed=matches.filter(s=>s.status!==status&&(status==="Held"||!["Held","Skip"].includes(s.status)));
  const report=matches.length+" matched, "+ids.size+" missing"+(ids.size?" · missing IDs "+[...ids].join(", "):"");
  $("matchInfo").textContent=report;
  if(changed.length&&confirm("Mark "+changed.length+" segments as "+status+"?")){
    changed.forEach(s=>s.status=status);
    $("resultLinks").value="";
    showReal();persist();
    $("matchInfo").textContent=report+" · "+changed.length+" updated";
  }
};
$("resultLinks").onpaste=e=>{
  const html=e.clipboardData.getData("text/html");
  if(!html)return;
  const links=segmentIds(html).map(id=>"https://www.strava.com/segments/"+id);
  if(links.length){
    e.preventDefault();
    $("resultLinks").value=links.join("\n");
  }
};
$("rankRows").addEventListener("click",e=>{
  if(e.target.dataset.travel==null||isDemo())return;
  const s=visible.find(row=>row.i===+e.target.dataset.travel);
  if(s)scoutTravel.edit(originPlace(),s,draw);
});
$("refreshIds").onclick=()=>{
  if(isDemo())return;
  const ids=[...new Set(visible.map(s=>s.id).filter(Boolean))];
  if(ids.length)downloadJSON(ids,"segment-ids.json");
};
function clearRefine(){
  $("maxTravel").value="";
  $("query").value="";
  for(const el of document.querySelectorAll("#refine select"))el.selectedIndex=0;
}
$("clearRefine").onclick=()=>{clearRefine();draw();};
$("refine").oninput=draw;
for (const el of document.querySelectorAll(".filters select,.filters input")) el.onchange=()=>{
  data.recordType=$("recordType").value;
  p.active=+$("bike").value;
  persist();
};
function field(key,label,value,min,max,optional=false){
  const type=min==null?'type="text" maxlength="180"':'type="number" step="any" min="'+min+'" max="'+max+'"';
  return '<label>'+label+'<input name="'+key+'" '+type+' value="'+escapeText(value??"")+'" '+(optional?"":"required")+'></label>';
}
function edit(title,html,submit){
  $("title").textContent=title;
  $("fields").innerHTML=html;
  form.onsubmit=e=>{
    e.preventDefault();
    try { submit(Object.fromEntries(new FormData(form))); dialog.close(); persist(); }
    catch(err){ alert(err.message); }
  };
  dialog.showModal();
}
$("cancel").onclick=()=>dialog.close();
function showReal(){
  clearRefine();
  $("collection").value="real";
  $("surface").value="All";
  $("duration").selectedIndex=0;
  $("historyFilter").selectedIndex=0;
  if(!data.places?.length&&!tripLine())$("radius").value=Math.ceil(data.segments.reduce((d,s)=>Math.max(d,offset(s.lat,s.lon).dist),+$("radius").value));
}
function segment(i,seed){
  const s=data.segments[i]||seed||{surface:"Gravel",grade:0};
  edit(i==null?"Add segment":"Edit segment",field("name","Name",s.name)+
    '<div class="grid">'+field("km","Length · km",s.km,.001,1000)+field("grade","Average grade · %",s.grade,-40,40)+
    field("lat","Start latitude",s.lat,-90,90)+field("lon","Start longitude",s.lon,-180,180)+
    field("qom","QOM · seconds or h:mm:ss",s.qom?clock(s.qom):"",null,null,true)+
    field("kom","KOM · seconds or h:mm:ss",s.kom?clock(s.kom):"",null,null,true)+
    field("top10","Top 10 cutoff · s, m:ss or h:mm:ss",s.top10?clock(s.top10):"",null,null,true)+
    '<label>Surface<select name="surface">'+["Gravel","Road","Unknown"].map(v=>'<option '+(v===s.surface?"selected":"")+'>'+v+'</option>').join("")+'</select></label></div>'+
    '<label>Gravel condition<select name="texture">'+["Unknown","Smooth","Mixed","Rough"].map(t=>'<option '+(s.texture===t?"selected":"")+'>'+t+'</option>').join("")+'</select></label>'+
    field("gain","Total ascent · m (optional)",s.gain,0,100000,true)+
    field("heading","Travel bearing · degrees (optional)",s.heading,0,360,true)+
    field("id","Strava segment ID or URL (optional)",s.id,null,null,true)+
    (s.id?'<p><a target="_blank" rel="noreferrer" href="https://www.strava.com/segments/'+escapeText(s.id)+'">Open Strava leaderboard ↗</a></p>':"")+
    '<label>Paste Top 10 (offline parser, ranks 1–10)<textarea id="pasteTop10Bike" rows="2" placeholder="1  Rider A  4:12  42.0 km/h&#10;...&#10;10 Rider J  4:55  36.0 km/h"></textarea></label>'+
    '<p><button type="button" id="extractTop10Bike">Extract 10th place</button> <span id="top10BikeStatus" role="status"></span></p>'+
    '<label>Upload leaderboard screenshot<input type="file" id="uploadTop10Bike" accept="image/*"></label>'+
    '<p><button type="button" id="applyTop10BikeVision" hidden>Apply #10</button> <span id="top10BikeVisionStatus" role="status"></span></p>'+
    '<div class="grid">'+field("pr","PR · seconds or h:mm:ss",s.pr?clock(s.pr):"",null,null,true)+
    field("athletes","Rider count (optional)",s.athletes,1,100000000,true)+
    '<label>Status<select name="status">'+["Scouting","Priority","Held","Skip"].map(k=>'<option '+(s.status===k?"selected":"")+'>'+k+'</option>').join("")+'</select></label>'+
    '<label>Effort type<select name="effortType">'+effortTypes.map(k=>'<option '+((s.effortType||"unknown")===k?"selected":"")+'>'+k+'</option>').join("")+'</select></label>'+
    '<label><input style="width:auto;display:inline" type="checkbox" name="opportunityOverride" '+(s.opportunityOverride?"checked":"")+'> Manual opportunity override</label>'+
    '<label>QOM last checked<input type="date" name="qomChecked" value="'+escapeText(s.qomChecked||"")+'"></label>'+
    '<label>KOM last checked<input type="date" name="checked" value="'+escapeText(s.checked||"")+'"></label></div>'+
    '<div class="grid">'+
    '<label>Approach mode<select name="approachMode"><option value="">Unspecified</option>'+approachModes.map(m=>'<option '+(s.approach?.mode===m?"selected":"")+'>'+m+'</option>').join("")+'</select></label>'+
    field("travelMinutes","Travel time · min (optional)",s.approach?.travelMinutes,0,1440,true)+
    field("warmupKm","Warm-up · km (optional)",s.approach?.warmupKm,0,200,true)+'</div>'+
    field("fatigueNotes","Approach fatigue notes (optional)",s.approach?.fatigueNotes,null,null,true)+
    field("returnNotes","Return logistics (optional)",s.approach?.returnNotes,null,null,true)+
    '<label>Notes<textarea name="notes" maxlength="500" rows="2">'+escapeText(s.notes||"")+'</textarea></label>'+
    (i==null?"":'<p><button type="button" id="remove">Remove segment</button></p>'),v=>{
      const kom=parseTime(v.kom),qom=parseTime(v.qom),id=parseId(v.id);
      const komSource=kom===s.kom && id===s.id?s.komSource:undefined;
      const qomSource=qom===s.qom && id===s.id?s.qomSource:undefined;
      const approach=checkedApproach({mode:v.approachMode||undefined,travelMinutes:v.travelMinutes===""?undefined:+v.travelMinutes,warmupKm:v.warmupKm===""?undefined:+v.warmupKm,fatigueNotes:v.fatigueNotes,returnNotes:v.returnNotes});
      const item=validate({...s,...v,approach,effortType:v.effortType==="unknown"?undefined:v.effortType,opportunityOverride:v.opportunityOverride==="on",komSource,qom,qomSource,top10:parseTime(v.top10),gain:v.gain===""?null:+v.gain,heading:v.heading===""?null:+v.heading,id,km:+v.km,lat:+v.lat,lon:+v.lon,grade:+v.grade,kom,pr:parseTime(v.pr),athletes:+v.athletes||null});
      if(item.local && (item.id!==s.id||item.lat!==s.lat||item.lon!==s.lon||item.km!==s.km))delete item.local;
      if(item.id && data.segments.some((r,j)=>j!==i&&r.id===item.id)) throw Error("Segment ID already exists.");
      data.segments[i??data.segments.length]=item;
      showReal();
      if(item.status==="Held"||item.status==="Skip")$("state").value="All";
    });
  if($("extractTop10Bike"))$("extractTop10Bike").onclick=()=>{
    try{
      const parsed=parseTop10Leaderboard($("pasteTop10Bike").value);
      form.elements.namedItem("top10").value=clock(parsed.top10);
      $("top10BikeStatus").textContent="Extracted "+parsed.count+" rows · #1: "+clock(parsed.rank1)+" · #10: "+clock(parsed.top10)+". Save to keep.";
    }catch(err){ $("top10BikeStatus").textContent=err.message; }
  };
  let pendingBikeTop10=null;
  if($("applyTop10BikeVision"))$("applyTop10BikeVision").onclick=()=>{
    if(pendingBikeTop10==null)return;
    form.elements.namedItem("top10").value=clock(pendingBikeTop10);
    $("top10BikeVisionStatus").textContent="Applied #10 ("+clock(pendingBikeTop10)+"). Click Save to keep.";
    $("applyTop10BikeVision").hidden=true;
    pendingBikeTop10=null;
  };
  if($("uploadTop10Bike"))$("uploadTop10Bike").onchange=async e=>{
    const file=e.target.files?.[0];
    const status=$("top10BikeVisionStatus"),applyBtn=$("applyTop10BikeVision");
    pendingBikeTop10=null;applyBtn.hidden=true;
    if(!file)return;
    status.textContent="Reading screenshot and calling vision model…";
    try{
      const imageDataUrl=await readImageFileAsDataUrl(file);
      const settings=readStoredLLMSettings();
      if(!confirm("Send only this screenshot ("+file.name+", "+Math.ceil(file.size/1024)+" KiB) to "+settings.baseUrl+" using "+settings.model+"? Crop out private details first.")){
        status.textContent="Cancelled. No image sent.";return;
      }
      const res=await extractTop10FromScreenshot({imageDataUrl,settings,sport:"Cycling"});
      pendingBikeTop10=res.top10;
      const parts=["Preview ("+res.confidence+" confidence, "+res.count+" rows)"];
      if(res.rank1!=null)parts.push("#1: "+clock(res.rank1));
      parts.push("#10: "+clock(res.top10));
      if(res.notes)parts.push(res.notes);
      status.textContent=parts.join(" · ")+". Click Apply #10 to populate the field.";
      applyBtn.hidden=false;
    }catch(err){
      status.textContent=err.message;
    }finally{
      e.target.value="";
    }
  };
  if(i!=null) $("remove").onclick=()=>{
    if(confirm("Remove this segment?")){data.segments.splice(i,1);dialog.close();persist();}
  };
}
$("add").onclick=()=>segment();
$("rankRows").onclick=e=>{if(e.target.dataset.edit!=null) segment(+e.target.dataset.edit);};
$("profile").onclick=()=>editRider(p);
$("loadStarter").onclick=()=>{
  editRider({...p,...starterRider()});
  $("fields").querySelector("p").textContent="Preview · Save changes replaces weight, power curve and threshold settings. Cancel keeps your current values.";
};
function editRider(draft){
  const times=draft.seconds||durations;
  const b=p.bikes[p.active];
  const tires=b.tires||{width:35,tubeless:true};
  edit("Rider & bikes",'<p>Edit your weight and power as they change. The 2026 preset uses 85.0 kg (187.4 lb, 90-day median) without kit.</p>'+
    field("name","Bike name",b.name)+'<label><input style="width:auto;display:inline" type="checkbox" name="newBike"> Save as a separate bike or tire setup</label><div class="grid">'+
    field("kg","Bike + cargo · kg",b.kg,1,100)+field("mass","Rider + kit · kg",draft.mass,20,300)+
    field("cda","Rider + bike CdA · m²",b.cda,.1,1.5)+field("crr","Gravel rolling coefficient",b.crr,.001,.1)+
    field("roadCrr","Road rolling coefficient",b.roadCrr??.005,.001,.1)+
    field("hoods","Hoods CdA · m²",b.hoods??.38,.1,1.5)+field("drops","Drops CdA · m²",b.drops??.33,.1,1.5)+
    field("height","Height · cm (optional)",draft.height,80,250,true)+
    '<div style="grid-column:1/-1"><small>Equipment presets (keeps rider mass &amp; durability curve):</small><br>'+equipmentPresets.map(x=>'<button type="button" data-equip-preset="'+x.key+'">'+escapeText(x.label)+'</button> ').join("")+'</div>'+
    '<div style="grid-column:1/-1">'+warakinTirePresets.map(x=>'<button type="button" data-tire-preset="'+x.key+'">'+escapeText(x.label)+'</button> ').join("")+'</div>'+
    field("tire","Tire model (optional)",tires.model,null,null,true)+
    field("width","Tire width · mm",tires.width,15,150)+
    field("front","Front PSI (optional)",tires.front,.1,250,true)+field("rear","Rear PSI (optional)",tires.rear,.1,250,true)+
    '<label><input style="width:auto;display:inline" name="tubeless" type="checkbox" '+(tires.tubeless?"checked":"")+'> Tubeless</label>'+
    '<p>Setup notes only. Set CdA and rolling resistance separately.</p>'+
    field("draft","Drag reduction while following · %",p.draft,0,60)+
    '</div><b>Optional threshold estimate</b><p>Reference only. Enter mFTP and FRC together. This does not replace your curve.</p><div class="grid">'+
    field("mftp","mFTP · W (optional)",draft.cp?.mftp,50,1000,true)+
    field("frcKj","FRC · kJ (optional)",draft.cp?.frcKj,1,100,true)+
    field("pmax","Pmax · W (optional)",draft.cp?.pmax,100,3500,true)+
    field("tteSeconds","TTE · seconds (optional)",draft.cp?.tteSeconds,60,14400,true).replace('step="any"','step="1"')+
    '</div><b>Best average power · W</b><p>Mark efforts with recovery stops as Interrupted. Auto keeps the source for unchanged watts and labels edits Manual.</p><div class="grid">'+
    times.map((t,i)=>'<div>'+field("w"+i,t<60?t+" sec":clock(t),draft.watts[i],1,3500)+
      '<select aria-label="Power source at '+t+' seconds" name="source'+i+'"><option value="">'+
      (draft.sources?.[i]||(draft.custom?"Unverified":"Example"))+' · auto</option>'+
      '<option>Observed</option><option>Estimated</option><option>Interrupted</option></select></div>').join("")+"</div>",v=>{
      const curve=times.map((_,i)=>+v["w"+i]);
      if(curve.some((w,i)=>i&&w>curve[i-1])) throw Error("Power should stay level or decrease with duration.");
      if(!v.name.trim()) throw Error("Enter a bike name.");
      const setup=checkedTires({model:v.tire.trim(),width:+v.width,tubeless:!!v.tubeless,front:+v.front||null,rear:+v.rear||null});
      const cp={};
      for(const key of ["mftp","frcKj","pmax","tteSeconds"])if(v[key]!=="")cp[key]=Number(v[key]);
      if(Object.keys(cp).length){
        if(!cp.mftp||!cp.frcKj)throw Error("Enter both mFTP and FRC or clear all threshold fields.");
        p.cp=checkedBackup({segments:[],profile:{...p,cp}}).profile.cp;
      }else delete p.cp;
      if(v.height)p.height=+v.height;else delete p.height;
      if(v.newBike) p.active=p.bikes.length;
      p.bikes[p.active]={name:v.name,kg:+v.kg,cda:+v.cda,crr:+v.crr,roadCrr:+v.roadCrr,hoods:+v.hoods,drops:+v.drops,tires:setup};
      p.mass=+v.mass;p.draft=+v.draft;
      p.sources=curve.map((w,i)=>{
        if(v["source"+i])return v["source"+i];
        if(form.elements["w"+i].dataset.imported===String(w))return form.elements["w"+i].dataset.source||"Imported";
        if(w!==draft.watts[i])return "Manual";
        return draft.sources?.[i]||(draft.custom?"Unverified":"Example");
      });
      if(draft.seconds)p.seconds=times.slice();
      if(draft.curveName&&curve.every((w,i)=>w===draft.watts[i]))p.curveName=draft.curveName;
      else delete p.curveName;
      p.custom=p.custom||p.sources.some(v=>!["Example","Unverified"].includes(v));
      p.watts=curve;
    });
  for(const btn of form.querySelectorAll("[data-equip-preset]")){
    btn.onclick=()=>{
      const preset=equipmentPresets.find(x=>x.key===btn.dataset.equipPreset);
      if(!preset)return;
      const f=form.elements;
      f.kg.value=preset.kg;
      f.cda.value=preset.cda;
      f.hoods.value=preset.hoods;
      f.drops.value=preset.drops;
      f.crr.value=preset.crr;
      f.roadCrr.value=preset.roadCrr;
      const tire=warakinTirePresets.find(x=>x.key===preset.tireKey);
      if(tire){
        f.tire.value=tire.model;
        f.width.value=tire.width;
        f.tubeless.checked=tire.tubeless;
        f.front.value=tire.front??"";
        f.rear.value=tire.rear??"";
      }
      f.kg.focus();
    };
  }
  for(const btn of form.querySelectorAll("[data-tire-preset]")){
    btn.onclick=()=>{
      const preset=warakinTirePresets.find(x=>x.key===btn.dataset.tirePreset);
      if(!preset)return;
      const f=form.elements;
      f.tire.value=preset.model;
      f.width.value=preset.width;
      f.tubeless.checked=preset.tubeless;
      f.front.value=preset.front??"";
      f.rear.value=preset.rear??"";
      if(preset.key==="gravel")f.crr.value=preset.crr;
      f.tire.focus();
    };
  }
};
$("upload").onclick=()=>$("file").click();
$("file").onchange=async e=>{
  try {
    const file=e.target.files[0];
    if(!file) return;
    if(/\.gpx$/i.test(file.name)){
      if(file.size>10000000) throw Error("Choose a GPX file under 10 MB.");
      segment(undefined,gpxCandidate(await file.text(),file.name));return;
    }
    if(file.size>10000000) throw Error("Choose a JSON file under 10 MB.");
    const items=JSON.parse(await file.text());
    if(items?.format==="scout-kit-1"){importKit(items);return;}
    if(Array.isArray(items?.localEfforts)){
      const updated=data.segments.slice();
      let count=0;
      for(const item of items.localEfforts){
        const matches=updated.map((s,i)=>({s,i})).filter(({s})=>
          ["id","name","lat","lon","km"].every(key=>(s[key]??null)===(item.segment?.[key]??null)));
        if(matches.length!==1)continue;
        const {s,i}=matches[0];
        updated[i]=validate({...s,local:item});
        count++;
      }
      if(!count)throw Error("No matching local efforts. Check the current segments and source export.");
      data.segments=updated;
      showReal();persist();
      return;
    }
    if(items?.format==="scout-power-1"){
      const profile=checkedBackup({segments:[],profile:{...p,custom:true,mass:items.massKg??p.mass,
        seconds:items.seconds,watts:items.watts,sources:items.sources,curveName:items.name}}).profile;
      editRider(profile);
      $("fields").querySelector("p").textContent=(profile.curveName||"Personal curve")+
        ". Replaces only rider mass and power data. Check kit weight. No estimates outside this time range.";
      return;
    }
    if(items?.wattsBySecond){
      const previous=p.seconds||durations;
      const extra=Object.entries(items.wattsBySecond)
        .filter(([key,w])=>/^[1-9]\d{0,4}$/.test(key)&&+key<=28800&&Number.isFinite(w)&&w>0&&w<=3500)
        .map(([key])=>Number(key));
      const times=[...new Set([...previous,...extra])].sort((a,b)=>a-b);
      if(!extra.length||times.length>100)throw Error("Check power durations and values.");
      const incoming=importedPowerSources(items,extra);
      const indices=times.map(t=>previous.indexOf(t));
      editRider({...p,seconds:times,watts:indices.map(i=>p.watts[i]),
        sources:indices.map(i=>p.sources?.[i]||(p.custom?"Unverified":"Example"))});
      const review=document.createElement("details"),table=document.createElement("table");
      const title=document.createElement("summary");
      title.textContent="Compare power with saved profile";
      const header=table.insertRow();
      for(const label of ["Duration","Saved W","Prior source","Incoming W","Incoming source","Change W"]){
        const th=document.createElement("th");th.textContent=label;header.append(th);
      }
      const scroll=document.createElement("div");
      scroll.className="recordScroll";scroll.append(table);review.append(title,scroll);
      $("fields").querySelector("p").after(review);
      let count=0;
      times.forEach((t,i)=>{
        const w=items.wattsBySecond[t],prior=p.watts[indices[i]];
        const row=table.insertRow(),hasIncoming=extra.includes(t);
        const change=hasIncoming&&prior!=null?Math.round((w-prior)*10)/10:null;
        for(const value of [clock(t),prior??"—",prior==null?"—":(p.sources?.[indices[i]]||(p.custom?"Unverified":"Example")),
            hasIncoming?w:"Kept",items.missingBySecond?.[t]?"Interrupted · "+items.missingBySecond[t]+" s missing":incoming.get(t)??"—",change==null?"—":(change>0?"+":"")+change])
          row.insertCell().textContent=value;
        if(hasIncoming){
          form.elements["w"+i].value=w;
          form.elements["w"+i].dataset.imported=String(w);
          form.elements["w"+i].dataset.source=incoming.get(t);
          form.elements["source"+i].options[0].text=incoming.get(t)+" · auto";
          count++;
        }
      });
      $("fields").querySelector("p").textContent=(items.estimated===true?"Estimated curve. ":"")+"Loaded "+count+" of "+times.length+" power values. Missing durations retain saved values and sources. Check every value before saving.";
      return;
    }
    if(!Array.isArray(items)||!items.length) throw Error("Expected a nonempty segment array.");
    const key=s=>s.id||JSON.stringify(s);
    const known=new Map(data.segments.map(s=>[key(s),s]));
    for(const s of items.map(validate)){
      const prior=known.get(key(s));
      known.set(key(s),prior?mergeSegment(prior,s):s);
    }
    data.segments=[...known.values()];
    showReal();persist();
  } catch(err){alert(err.message);}
  finally { e.target.value=""; }
};
$("save").onclick=()=>downloadJSON(data.segments,"segments.json");
$("backup").onclick=()=>downloadJSON({format:"gravel-scout-1",...data},"gravel-scout-private.json");
$("restore").onclick=()=>$("restoreFile").click();
$("restoreFile").onchange=async e=>{
  try{
    const file=e.target.files[0];
    if(!file)return;
    if(file.size>20000000)throw Error("Choose a backup smaller than 20 MB.");
    const input=JSON.parse(await file.text());
    if(input.format!=="gravel-scout-1")throw Error("Choose a Gravel Scout private backup.");
    const restored=checkedBackup(input);
    const ok=confirm("Replace your current bikes, rider settings and segments with "+restored.profile.bikes.length+" bikes and "+restored.segments.length+" segments? Save a backup first if needed.");
    if(!ok)return;
    delete p.cp;delete p.height;delete p.sources;delete p.seconds;delete p.curveName;
    Object.assign(p,restored.profile);
    data.recordType=restored.recordType;
    data.places=restored.places;data.base=restored.base;$("corridor").value="radius";
    refreshBase();document.dispatchEvent(new Event("basechange"));
    data.segments=restored.segments;data.records=restored.records;data.placements=restored.placements;showRecords();showTop();
    $("storageStatus").hidden=true;
    showReal();persist();
  }catch(err){alert(err.message);}
  finally{e.target.value="";}
};
if(data.segments.length) showReal();
draw();

(()=>{
  if(!$("routeMatchPanel"))return;
  const setEventRoute=rideEvents.bind($);
  let lastRoutePoints=null,lastRouteName="",lastRouteResult=null;
  const renderRouteMatches=()=>{
    const tbody=$("rwgpsRows"),table=$("rwgpsTable"),status=$("rwgpsStatus");
    tbody.replaceChildren();
    lastRouteResult=null;
    $("rwgpsSummaryBar").textContent="";
    if(!lastRoutePoints){table.hidden=true;return;}
    try{
      const corridor=Math.max(10,Math.min(5000,+$("rwgpsCorridor").value||250));
      const sort=$("rwgpsSort").value;
      const targetMode=$("targetMode")?.value||"record";
      const recordType=data?.recordType||"KOM";
      const pool=visible;
      const kjPerKm=Math.max(0,Math.min(80,Number($("rwgpsKjPerKm").value||23)));
      const penalty=Number($("routePenalty").value);
      const swing=Math.max(0,Math.min(100,Number($("routeSwing").value||20)));
      const windMph=Math.max(0,Math.min(60,+$("rwgpsWindMph")?.value||0));
      const windFrom=$("rwgpsWindFrom")?.value||"N";
      const surfaceOverride=$("rwgpsSurfaceOverride")?.value||"default";
      const tempFRaw=$("rwgpsTempF")?.value??"";
      const tempC=fahrenheitToCelsius(tempFRaw);
      const filter=$("rwgpsFilter")?.value||"all";
      const rho=tempC!=null?airDensityKgM3(tempC):(selectedWind?.temp!=null?airDensityKgM3(selectedWind.temp):1.225);
      saveRoutePrefs({kjPerKm,penalty,swing,windMph,windFrom,surfaceOverride,tempF:tempFRaw,filter,sort});
      const prof=activeProfile(),bk=prof.bikes[p.active];
      const res=matchSegmentsToRoute(pool,lastRoutePoints,{corridorMeters:corridor,sort:"route",targetMode,recordType,kjPerKm,penalty,swing,crr:bk.crr,roadCrr:bk.roadCrr,windMph,windFrom,surfaceOverride,totalMassKg:prof.mass+bk.kg,cda:bk.cda,rho,group:$("mode")?.value==="Group",durability:prof.durability||defaultDurabilityProfile});
      const shown=filterAndSortMatches(res.matches,filter,sort);
      lastRouteResult={...res,matches:shown};
      const rhoNote=tempC!=null?" · "+tempFRaw+"°F (ρ "+rho.toFixed(3)+")":"";
      status.textContent=lastRouteName+" · "+res.totalKm.toFixed(1)+" km · "+shown.length+(shown.length!==res.matches.length?"/"+res.matches.length:"")+" segment"+(shown.length===1?"":"s")+" within "+res.corridorMeters+" m"+rhoNote+".";
      const sum=summarizeRouteMatches(shown);
      const sumBar=$("rwgpsSummaryBar");
      if(sumBar)sumBar.textContent=sum.count?sum.count+" matched · "+shown.filter(m=>m.closeCall).length+" close · "+sum.goCount+" Go (≥0%) · "+sum.deepFatigueCount+" Deep fatigue"+(sum.topReserve?" · Best: "+sum.topReserve.name+" ("+sum.topReserve.kmIntoRoute.toFixed(1)+" km, "+(sum.topReserve.reserve>=0?"+":"")+sum.topReserve.reserve.toFixed(1)+"%)":""):"";
      table.hidden=shown.length===0;
      for(const m of shown){
        const tr=document.createElement("tr");
        const nameCell=document.createElement("td");
        const btn=document.createElement("button");
        btn.type="button";btn.textContent=m.name;btn.dataset.analyze=String(m.index);
        btn.onclick=()=>{
          const rowBtn=document.querySelector('#rankRows button[data-analyze="'+m.index+'"]');
          if(rowBtn)rowBtn.click();
          else segment(m.index);
        };
        nameCell.append(btn);
        const cells=[
          m.kmIntoRoute.toFixed(1)+" km",
          m.fatigue,
          null,
          (m.km??0).toFixed(2)+" km",
          m.targetLabel,
          m.reserve==null?"—":(m.reserve>=0?"+":"")+m.reserve.toFixed(1)+"% → "+(m.fatigueAdjustedReserve>=0?"+":"")+m.fatigueAdjustedReserve.toFixed(1)+"% (~"+m.estimatedPriorKj+" kJ)",
          m.marginW==null?"—":(m.marginW>0?"+":"")+m.marginW.toFixed(1)+" W",
          ((m.windDeltaW?(m.windDeltaW>0?"+":"")+m.windDeltaW+" W "+(m.windDeltaW>0?"head":"tail"):"")+(m.windDeltaW&&m.surfaceDeltaW?" · ":"")+(m.surfaceDeltaW?(m.surfaceDeltaW>0?"+":"")+m.surfaceDeltaW+" W Crr":""))||"—",
          m.ttScore==null?"—":m.ttScore+"/100",
          m.interruptions==null?"—":String(m.interruptions),
          [m.worthTrying?"Worth trying":"",...(m.badges||[])].filter(Boolean).join(" · ")||"—"
        ];
        cells.forEach((val,i)=>{
          if(i===2){tr.append(nameCell);return;}
          const td=document.createElement("td");td.textContent=val;tr.append(td);
        });
        tbody.append(tr);
      }
    }catch(err){
      status.textContent=err.message;
      table.hidden=true;
    }
  };
  const loadRwgpsFromUrl=async url=>{
    const status=$("rwgpsStatus");
    $("rwgpsUrl").value=url;
    status.textContent="Fetching RideWithGPS route…";
    try{
      lastRoutePoints=null;
      renderRouteMatches();
      setEventRoute(null);
      const r=await fetchRwgpsRoutePoints(url);
      lastRoutePoints=r.points;lastRouteName=r.name+" ("+r.source.toUpperCase()+")";
      setEventRoute(lastRoutePoints);
      renderRouteMatches();
    }catch(err){
      status.textContent=err.message;
    }
  };
  $("rwgpsMatchBtn").onclick=()=>loadRwgpsFromUrl($("rwgpsUrl").value);
  $("rwgpsGpxFile").onchange=async e=>{
    const file=e.target.files?.[0];if(!file)return;
    try{
      lastRoutePoints=null;
      renderRouteMatches();
      setEventRoute(null);
      const xml=await file.text();
      lastRoutePoints=parseGpxPoints(xml);
      lastRouteName=file.name;
      setEventRoute(lastRoutePoints);
      renderRouteMatches();
    }catch(err){
      $("rwgpsStatus").textContent=err.message;
    }finally{e.target.value="";}
  };
  document.addEventListener("shortlist",renderRouteMatches);
  $("routePenalty").onchange=renderRouteMatches;
  $("routeSwing").oninput=renderRouteMatches;
  $("rwgpsCorridor").oninput=renderRouteMatches;
  if($("rwgpsKjPerKm"))$("rwgpsKjPerKm").oninput=renderRouteMatches;
  if($("rwgpsWindMph"))$("rwgpsWindMph").oninput=renderRouteMatches;
  if($("rwgpsWindFrom"))$("rwgpsWindFrom").onchange=renderRouteMatches;
  if($("rwgpsSurfaceOverride"))$("rwgpsSurfaceOverride").onchange=renderRouteMatches;
  if($("rwgpsTempF"))$("rwgpsTempF").oninput=renderRouteMatches;
  if($("rwgpsFilter"))$("rwgpsFilter").onchange=renderRouteMatches;
  $("rwgpsSort").onchange=renderRouteMatches;
  const savedPrefs=readRoutePrefs();
  $("routePenalty").value=String(savedPrefs.penalty);
  $("routeSwing").value=String(savedPrefs.swing);
  $("rwgpsKjPerKm").value=String(savedPrefs.kjPerKm);
  if($("rwgpsWindMph"))$("rwgpsWindMph").value=String(savedPrefs.windMph);
  if($("rwgpsWindFrom"))$("rwgpsWindFrom").value=savedPrefs.windFrom;
  if($("rwgpsSurfaceOverride"))$("rwgpsSurfaceOverride").value=savedPrefs.surfaceOverride;
  if($("rwgpsTempF")&&savedPrefs.tempF!=="")$("rwgpsTempF").value=savedPrefs.tempF;
  if($("rwgpsFilter"))$("rwgpsFilter").value=savedPrefs.filter;
  if($("rwgpsSort"))$("rwgpsSort").value=savedPrefs.sort;
  if($("rwgpsCopyTargets"))$("rwgpsCopyTargets").onclick=async()=>{
    if(!lastRouteResult){$("rwgpsStatus").textContent="Match a route first before copying targets.";return;}
    const sheet=formatTargetSheet(lastRouteName,lastRouteResult);
    try{
      await navigator.clipboard.writeText(sheet);
      $("rwgpsStatus").textContent="Copied "+lastRouteResult.matches.length+" target(s) to clipboard.";
    }catch{
      $("rwgpsStatus").textContent=sheet;
    }
  };
  if($("rwgpsResetPrefs"))$("rwgpsResetPrefs").onclick=()=>{
    const d=clearRoutePrefs();
    $("routePenalty").value=String(d.penalty);
    $("routeSwing").value=String(d.swing);
    if($("rwgpsKjPerKm"))$("rwgpsKjPerKm").value=String(d.kjPerKm);
    if($("rwgpsWindMph"))$("rwgpsWindMph").value=String(d.windMph);
    if($("rwgpsWindFrom"))$("rwgpsWindFrom").value=d.windFrom;
    if($("rwgpsSurfaceOverride"))$("rwgpsSurfaceOverride").value=d.surfaceOverride;
    if($("rwgpsTempF"))$("rwgpsTempF").value=d.tempF;
    if($("rwgpsFilter"))$("rwgpsFilter").value=d.filter;
    if($("rwgpsSort"))$("rwgpsSort").value=d.sort;
    renderRouteMatches();
    $("rwgpsStatus").textContent="Route settings reset to defaults.";
  };
  if($("tpEventsPanel")&&typeof parseTpEventsFile==="function"){
    let loadedEvents=[],activeFinderEvent=null;
    const todayIso=()=>{
      const now=new Date();
      return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
    };
    let importVersion=0;
    const resetFinder=()=>{
      activeFinderEvent=null;
      $("tpEventFinder").hidden=true;
      $("tpFinderTitle").textContent="";
      $("tpFinderLink").removeAttribute("href");
      $("tpFinderCandidates").value="";
      $("tpFinderRankOut").textContent="";
      $("tpFinderConfirm").replaceChildren();
      $("tpFinderConfirm").hidden=true;
    };
    const renderTpEvents=()=>{
      resetFinder();
      const listEl=$("tpEventsList"),st=$("tpEventsStatus");
      listEl.replaceChildren();
      const upcomingOnly=$("tpEventsUpcomingOnly")?.checked;
      const cutoff=todayIso();
      const shown=upcomingOnly?loadedEvents.filter(ev=>ev.date>=cutoff):loadedEvents;
      if(!loadedEvents.length){
        st.textContent="Upload a TrainingPeaks .ics export or tp-events.json (from trainingpeaks-auto-scheduler export-events). All-day events are kept.";
        return;
      }
      st.textContent=`Showing ${shown.length} of ${loadedEvents.length} event(s)${upcomingOnly?" (upcoming)":""}.`;
      if(!shown.length)return;
      const ul=document.createElement("ul");
      for(const ev of shown){
        const li=document.createElement("li");
        const label=document.createElement("span");
        label.textContent=`${ev.date}${ev.allDay?" (all-day)":""} · ${ev.title}${ev.location?" — "+ev.location:""} `;
        li.append(label);
        if(ev.rwgpsUrls&&ev.rwgpsUrls.length){
          const btn=document.createElement("button");
          btn.type="button";btn.textContent="Load route";
          btn.onclick=()=>loadRwgpsFromUrl(ev.rwgpsUrls[0]);
          li.append(btn);
        }else{
          const btn=document.createElement("button");
          btn.type="button";btn.textContent="Find route";
          btn.onclick=()=>{
            resetFinder();
            activeFinderEvent=ev;
            const q=buildEventSearchQuery(ev);
            $("tpFinderTitle").textContent=`Find route for ${ev.title} (${ev.date}): ${q}`;
            $("tpFinderLink").href=`https://duckduckgo.com/?q=${encodeURIComponent(q)}`;
            $("tpFinderRankOut").textContent="";
            $("tpFinderConfirm").hidden=true;
            $("tpFinderConfirm").replaceChildren();
            $("tpEventFinder").hidden=false;
          };
          li.append(btn);
        }
        ul.append(li);
      }
      listEl.append(ul);
    };
    $("tpEventsFile").onchange=async e=>{
      const f=e.target.files?.[0];if(!f)return;
      const version=++importVersion;
      e.target.value="";
      loadedEvents=[];
      renderTpEvents();
      try{
        if(f.size>16*1024*1024)throw Error("Choose a calendar up to 16 MiB.");
        const content=await f.text();
        if(version!==importVersion)return;
        loadedEvents=parseTpEventsFile(content,f.name);
        $("tpEventFinder").hidden=true;
        renderTpEvents();
      }catch(err){
        if(version===importVersion)$("tpEventsStatus").textContent=err.message;
      }
    };
    $("tpEventsUpcomingOnly").onchange=renderTpEvents;
    $("tpEventsClear").onclick=()=>{
      importVersion++;
      loadedEvents=[];
      $("tpEventFinder").hidden=true;
      renderTpEvents();
    };
    $("tpFinderCopy").onclick=async()=>{
      if(!activeFinderEvent)return;
      const q=buildEventSearchQuery(activeFinderEvent);
      try{await navigator.clipboard.writeText(q);$("tpFinderRankOut").textContent="Copied search query.";}
      catch{$("tpFinderRankOut").textContent=q;}
    };
    $("tpFinderGpx").onclick=()=>$("rwgpsGpxFile")?.click();
    $("tpFinderRank").onclick=()=>{
      if(!activeFinderEvent)return;
      const out=$("tpFinderRankOut"),conf=$("tpFinderConfirm");
      conf.hidden=true;conf.replaceChildren();
      const lines=String($("tpFinderCandidates").value||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      if(!lines.length){out.textContent="Paste 1 or more candidate URLs or snippets first.";return;}
      const urls=rankRouteCandidates(activeFinderEvent,lines);
      out.textContent=urls.length?"Sorted by matching event words. Confirm a route to fetch it.":"Include a RideWithGPS route URL.";
      for(const url of urls){
        const button=document.createElement("button");
        button.type="button";
        button.textContent="Confirm & load "+url;
        button.onclick=()=>loadRwgpsFromUrl(url);
        conf.append(button);
      }
      conf.hidden=!urls.length;
    };
  }
  if($("rwgpsDownloadCsv"))$("rwgpsDownloadCsv").onclick=()=>{
    if(!lastRouteResult){$("rwgpsStatus").textContent="Match a route first before downloading CSV.";return;}
    const csv=formatTargetCsv(lastRouteName,lastRouteResult);
    const slug=String(lastRouteName||"route").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"route";
    const link=document.createElement("a");
    link.download=slug+"-targets.csv";
    link.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    $("rwgpsStatus").textContent="Downloaded "+lastRouteResult.matches.length+" target(s) as "+link.download+".";
  };
})();

(()=>{
  if(!$("tpImportPanel"))return;
  let pendingWeight=null,pendingKjKm=null;
  const st=$("tpImportStatus");
  if($("tpMetricsFile"))$("tpMetricsFile").onchange=async e=>{
    const f=e.target.files?.[0];if(!f)return;
    try{
      const res=parseMetricsCsv(await f.text());
      pendingWeight=res.median90dKg;
      $("tpApplyWeight").hidden=false;
      st.textContent=`metrics.csv: ${res.count} weigh-ins (${res.dateRange[0]} to ${res.dateRange[1]}) · latest ${res.latestKg} kg · 90d median ${res.median90dKg} kg (n=${res.count90d}).`;
    }catch(err){st.textContent=err.message;$("tpApplyWeight").hidden=true;pendingWeight=null;}
    finally{e.target.value="";}
  };
  if($("tpWorkoutsFile"))$("tpWorkoutsFile").onchange=async e=>{
    const f=e.target.files?.[0];if(!f)return;
    try{
      const res=parseWorkoutsCsv(await f.text());
      pendingKjKm=Math.round(res.medianKjPerKm);
      if(pendingKjKm<1||pendingKjKm>80)throw Error("Check workout energy units. Expected 1–80 kJ/km.");
      $("tpApplyKjKm").hidden=false;
      st.textContent=`workouts.csv: ${res.count} outdoor rides >=5 km (${res.dateRange[0]} to ${res.dateRange[1]}) · mean ${res.meanKjPerKm} / median ${res.medianKjPerKm} kJ/km.`;
    }catch(err){st.textContent=err.message;$("tpApplyKjKm").hidden=true;pendingKjKm=null;}
    finally{e.target.value="";}
  };
  if($("tpApplyWeight"))$("tpApplyWeight").onclick=()=>{
    if(pendingWeight==null)return;
    p.mass=pendingWeight;persist();
    st.textContent=`Applied rider mass ${pendingWeight} kg (saved locally).`;
    $("tpApplyWeight").hidden=true;
  };
  if($("tpApplyKjKm"))$("tpApplyKjKm").onclick=()=>{
    if(pendingKjKm==null)return;
    saveRoutePrefs({...readRoutePrefs(),kjPerKm:pendingKjKm});
    p.durability={...(p.durability||defaultDurabilityProfile),kjPerKm:pendingKjKm};
    if($("rwgpsKjPerKm"))$("rwgpsKjPerKm").value=String(pendingKjKm);
    persist();
    st.textContent=`Applied ${pendingKjKm} kJ/km default (saved locally).`;
    $("tpApplyKjKm").hidden=true;
  };
  if($("tpResetDefaults"))$("tpResetDefaults").onclick=()=>{
    p.mass=starterRider().mass;
    p.durability={...defaultDurabilityProfile};
    saveRoutePrefs({...readRoutePrefs(),kjPerKm:defaultDurabilityProfile.kjPerKm});
    if($("rwgpsKjPerKm"))$("rwgpsKjPerKm").value=String(defaultDurabilityProfile.kjPerKm);
    persist();
    st.textContent=`Reset mass to ${p.mass} kg and kJ/km to ${defaultDurabilityProfile.kjPerKm}.`;
  };
})();
