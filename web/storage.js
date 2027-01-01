"use strict";
const backupModel = typeof module!=="undefined" ? require("./model") : {validate,durations};

const validateRecords=typeof module!=="undefined"?require("./trips").checkedRecords:checkedRecords;
function checkedTires(t){
  if(!t||typeof t.model!=="string"||t.model.length>180||typeof t.tubeless!=="boolean"||
    !Number.isFinite(t.width)||t.width<15||t.width>150||
    [t.front,t.rear].some(x=>x!==null&&(!Number.isFinite(x)||x<=0||x>250)))throw Error("Invalid tire settings.");
  return {model:t.model,width:t.width,tubeless:t.tubeless,front:t.front,rear:t.rear};
}
function checkedBackup(input){
  const p=input?.profile;
  const valid=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
  const times=p?.seconds??backupModel.durations;
  if(!Array.isArray(times)||times.length<2||times.length>100||
    times.some((t,i)=>!Number.isInteger(t)||t<1||t>28800||(i&&t<=times[i-1])))throw Error("Invalid power durations.");
  if(!p||!Array.isArray(input.segments)||!valid(p.mass,20,300)||!valid(p.draft,0,60)
    ||!Array.isArray(p.bikes)||!p.bikes.length||!Number.isInteger(p.active)||p.active<0||p.active>=p.bikes.length
    ||!Array.isArray(p.watts)||p.watts.length!==times.length
    ||p.watts.some((w,i)=>!valid(w,1,3500)||(i>0&&w>p.watts[i-1])))throw Error("Invalid backup profile.");
  const bikes=p.bikes.map(b=>{
    if(!b||typeof b.name!=="string"||!b.name.trim()||b.name.length>180||
       !valid(b.kg,1,100)||!valid(b.cda,.1,1.5)||!valid(b.crr,.001,.1))throw Error("Invalid bike profile.");
    const bike={name:b.name,kg:b.kg,cda:b.cda,crr:b.crr};
    for(const key of ["hoods","drops"]){
      if(b[key]===undefined)continue;
      if(!valid(b[key],.1,1.5))throw Error("Invalid position CdA.");
      bike[key]=b[key];
    }
    if(b.roadCrr!==undefined){
      if(!valid(b.roadCrr,.001,.1))throw Error("Invalid road rolling coefficient.");
      bike.roadCrr=b.roadCrr;
    }
    if(b.tires!=null)bike.tires=checkedTires(b.tires);
    return bike;
  });
  const segments=input.segments.map(backupModel.validate);
  const ids=segments.filter(s=>s.id).map(s=>s.id);
  if(new Set(ids).size!==ids.length) throw Error("Duplicate segment IDs in backup.");
  const profile={bikes,active:p.active,mass:p.mass,draft:p.draft,custom:p.custom===true,watts:p.watts.slice()};
  if(p.seconds)profile.seconds=times.slice();
  if(typeof p.curveName==="string")profile.curveName=p.curveName.slice(0,80);
  if(p.sources!=null){
    if(!Array.isArray(p.sources)||p.sources.length!==p.watts.length||
       !p.sources.every(v=>["Imported","Estimated","Manual","Example","Unverified","Observed","Interrupted"].includes(v)))throw Error("Invalid curve labels.");
    profile.sources=p.sources.slice();
  }
  if(p.height!=null){
    if(!valid(p.height,80,250))throw Error("Invalid height.");
    profile.height=p.height;
  }
  if(p.cp!=null){
    const c=p.cp;
    if(!c||!valid(c.mftp,50,1000)||!valid(c.frcKj,1,100)||
       (c.pmax!=null&&!valid(c.pmax,100,3500))||
       (c.tteSeconds!=null&&(!Number.isInteger(c.tteSeconds)||!valid(c.tteSeconds,60,14400))))
      throw Error("Invalid mFTP / FRC model settings.");
    profile.cp={mftp:c.mftp,frcKj:c.frcKj};
    if(c.pmax!=null)profile.cp.pmax=c.pmax;
    if(c.tteSeconds!=null)profile.cp.tteSeconds=c.tteSeconds;
  }
  const result={profile,segments};
  if(input.recordType==="QOM")result.recordType="QOM";
  if(input.placements!=null){
    const check=typeof module!=="undefined"?require("./trips").checkedPlacements:checkedPlacements;
    result.placements=check(input.placements);
  }
  if(input.records!=null)result.records=validateRecords(input.records);
  if(input.places!=null){
    const check=typeof module!=="undefined"?require("./trips").checkedPlaces:checkedPlaces;
    result.places=check(input.places);
    if(!Number.isInteger(input.base)||input.base<0||input.base>result.places.length)throw Error("Invalid starting point.");
    result.base=input.base;
  }
  return result;
}
function readData(){
  try{
    const saved=localStorage.getItem("gravel-v1");
    if(saved)return checkedBackup(JSON.parse(saved));
  }catch{
    $("storageStatus").textContent="Saved data unavailable. Changes will stay in memory. Save a backup before leaving.";
    $("storageStatus").hidden=false;
  }
  return {profile:structuredClone(defaults),segments:[]};
}
function downloadJSON(value,name){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:"application/json"}));
  a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
if(typeof module!=="undefined")module.exports={checkedBackup};
