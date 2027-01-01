"use strict";
(()=>{
  const get=id=>document.getElementById(id), form=get("runForm"), key="gravel-runs-v1";
  const time=t=>t?[Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(n=>String(n).padStart(2,"0")).join(":").replace(/^00:/,""):"—";
  let findRun=()=>null;
  const travelKey="gravel-run-starts-v1";
  let cyclingStarts=[northLoop],cyclingOrigin=northLoop,personal=[],selected,bases;
  try{
    const travel=JSON.parse(localStorage.getItem(travelKey)||"{}");
    personal=checkedPlaces(travel.places||[]);
    selected=travel.selected;
  }catch{ /* Ignore an invalid preference without affecting runs. */ }
  let saved=[],editing=null;
  try{
    const cycling=JSON.parse(localStorage.getItem("gravel-v1")||"{}");
    cyclingStarts.push(...checkedPlaces(cycling.places||[]));
    cyclingOrigin=cyclingStarts[cycling.base]||northLoop;
    findRun=placementIndex(checkedPlacements(cycling.placements||[]),"Run");
  }catch{ /* Cycling storage is optional and read-only here. */ }
  try{
    saved=checkedRuns(JSON.parse(localStorage.getItem(key)||"[]"));
  }catch{
    get("editor").hidden=true;
    get("runTitle").textContent="Running data unavailable";
    get("runSummary").textContent="Check browser storage. No saved runs were changed.";
    return;
  }
  const picker=get("runBase"),origin=()=>bases[+picker.value];
  const identity=b=>JSON.stringify([b.lat,b.lon]);
  function refreshStarts(id){
    bases=runStarts(cyclingStarts,personal);
    picker.replaceChildren(...bases.map((b,i)=>new Option(b.name,i)));
    picker.value=String(bases.findIndex(b=>identity(b)===id));
    if(picker.selectedIndex<0)picker.value=String(bases.findIndex(b=>identity(b)===identity(cyclingOrigin)));
    get("runForget").disabled=!personal.includes(origin());
  }
  function changeStart(id){
    refreshStarts(id);
    get("runResults").replaceChildren();
    try{
      localStorage.setItem(travelKey,JSON.stringify({places:personal,selected:identity(origin())}));
    }catch{get("runResults").textContent="Could not save starting points. Selection applies to this page only.";}
    drawRuns();
  }
  function addStart(raw){
    try{
      const [place]=checkedPlaces([raw]),id=identity(place);
      if(!bases.some(b=>identity(b)===id))personal=checkedPlaces([...personal,place]);
      changeStart(id);
    }catch(err){get("runResults").textContent=err.message;}
  }
  refreshStarts(selected);
  picker.onchange=()=>changeStart(identity(origin()));
  bindPlaceSearch(get("runCity"),get("runSearch"),get("runResults"),addStart);
  get("runAddBase").onclick=()=>addStart({name:get("runPlace").value,
    lat:get("runLat").valueAsNumber,lon:get("runLon").valueAsNumber});
  get("runForget").onclick=()=>{
    const current=origin();
    if(!personal.includes(current)||!confirm("Forget this starting point? Saved runs will stay."))return;
    personal=personal.filter(b=>b!==current);
    changeStart(identity(cyclingOrigin));
  };
  function closeEditor(){
    editing=null;form.reset();get("editor").open=false;
  }
  function save(rows){
    const checked=checkedRuns(rows);
    localStorage.setItem(key,JSON.stringify(checked));
    saved=checked;closeEditor();drawRuns();
  }
  function openEditor(s){
    editing=s.sample?null:s.i;
    for(const [k,v] of Object.entries({title:s.name.replace(/ \(Sample\)$/,""),terrain:s.terrain||"Unknown",km:s.km,lat:s.lat,lon:s.lon,grade:s.grade,record:s.kom?time(s.kom):""}))
      form.elements.namedItem(k).value=v;
    get("editor").open=true;form.elements.namedItem("title").focus();
  }
  function button(cell,label,action){
    const btn=document.createElement("button");btn.textContent=label;btn.onclick=action;cell.append(btn);
  }
  function drawRuns(){
    const table=get("runs"),unit=get("unit").value;
    table.replaceChildren();get("runCount").textContent="";
    const pace=parseReference(get("reference").value);
    get("runLabel").textContent=origin().name+" · "+saved.length+" saved";
    const trailText=get("trailReference").value.trim(),trailPace=parseReference(trailText);
    if(!pace||(trailText&&!trailPace)||!get("runRadius").checkValidity()||!get("runTravelLimit").checkValidity()){
      get("runTitle").textContent="Check pace and radius";
      get("runSummary").textContent="Check both pace fields, radius and travel minutes.";return;
    }
    const rows=runShortlist(saved.map(s=>({...s,travel:scoutTravel.read(origin(),s)}))
      .concat(get("samples").checked?japanSampleRuns:[]),origin(),{
        pace,trailPace,radius:get("runRadius").valueAsNumber,terrain:get("runTerrain").value,
        maxTravel:get("runTravelLimit").valueAsNumber,sort:get("runSort").value
      });
    const top=rows.find(s=>s.reserve!=null);
    const fmt=v=>formatPace(v,unit);
    get("runTitle").textContent=top?.name||(rows.length?"Add a course record":"No starts in range");
    get("runSummary").textContent=(top?"Beat "+time(top.kom)+" at "+fmt(top.paceSecPerKm)+" · ":"")+"Reference "+fmt(top?.refSecPerKm??pace);
    get("runCount").textContent=rows.length+" starts in range · "+(saved.length-rows.filter(s=>!s.sample).length)+" saved outside filters";
    for(const s of rows){
      const row=table.insertRow(),link=document.createElement("a");
      link.href="https://www.openstreetmap.org/?mlat="+s.lat+"&mlon="+s.lon+"#map=16/"+s.lat+"/"+s.lon;
      link.target="_blank";link.rel="noreferrer";link.textContent=s.name+" · "+s.dist.toFixed(1)+" km away · "+(s.terrain||"Unknown")+scoutTravel.label(s.travel);
      const start=row.insertCell();start.append(link);
      if(!s.sample)start.append(placementLabel(findRun(s),s.kom));
      for(const v of [s.km+" km",s.grade+"%",time(s.kom),fmt(s.paceSecPerKm),fmt(s.gapPaceSecPerKm),
         s.reserve==null?"—":s.reserve.toFixed(1)+"%"])row.insertCell().textContent=v;
      const actions=row.insertCell();
      button(actions,s.sample?"Use example":"Edit",()=>openEditor(s));
      if(!s.sample)button(actions,"Travel",()=>scoutTravel.edit(origin(),s,drawRuns));
      if(!s.sample)button(actions,"Remove",()=>{
        if(confirm("Remove this run?"))try{save(saved.filter((_,i)=>i!==s.i));}catch(e){alert(e.message);}
      });
    }
  }
  form.onsubmit=e=>{
    e.preventDefault();
    try{
      const f=Object.fromEntries(new FormData(form)), next=saved.slice();
      next[editing??next.length]={name:f.title.trim(),terrain:f.terrain,km:+f.km,grade:+f.grade,lat:+f.lat,lon:+f.lon,kom:parseTime(f.record)};
      save(next);
    }catch(err){alert(err.message);}
  };
  get("cancelRun").onclick=closeEditor;
  get("saveRuns").onclick=()=>downloadJSON({format:"scout-runs-1",runs:saved},"private-runs.json");
  get("loadRuns").onclick=()=>get("runFile").click();
  get("runFile").onchange=async e=>{
    try{
      const file=e.target.files[0];if(!file)return;
      if(file.size>5000000)throw Error("Choose a smaller backup.");
      const data=JSON.parse(await file.text());
      if(data.format!=="scout-runs-1")throw Error("Choose a running backup.");
      const rows=checkedRuns(data.runs);
      if(confirm("Replace saved runs with "+rows.length+" runs?"))save(rows);
    }catch(err){alert(err.message);}
    finally{e.target.value="";}
  };
  for(const id of ["unit","samples","runRadius","reference","trailReference","runTerrain","runTravelLimit","runSort"])get(id).oninput=drawRuns;
  drawRuns();
})();
