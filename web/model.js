"use strict";
if(typeof module!=="undefined") var {relativeDrag,effortWind}=require("./wind");
if(typeof module!=="undefined") var {checkedTrace}=require("./geo");

// Keep the original grid for backups without explicit seconds.
const durations = [1,5,15,30,60,180,300,600,1200,3600,7200,14400,21600];
function starterRider(){
  return {
    mass:85.0, // 187.4 lb (90-day median from 2026 weigh-ins), without an assumed allowance for kit
    cp:{mftp:237,frcKj:19.9,pmax:922,tteSeconds:2605},
    custom:true,curveName:"2026 · reported peaks",
    seconds:[5,30,60,120,300,600,1200,3600,5400,7200,10800,14400,18000,21600,28800],
    watts:[1010,696,524,382,309,283,273,233,220,213,205,187,156,156,137],
    sources:[...Array(14).fill("Observed"),"Interrupted"]
  };
}
const defaults = {
  ...starterRider(), draft:22,
  bikes:[{name:"Otso Warakin Ti",kg:11,cda:0.36,crr:0.009}], active:0
};

// Two-argument callers may supply either the starter or the legacy grid.
const defaultDurations=durations;
function capacity(t, watts, durations = watts.length===defaults.seconds.length?defaults.seconds:defaultDurations) {
  if(t<durations[0])return null;
  const i = durations.findIndex(d=>d>=t);
  if (i<0 || t<1) return null;
  if (!i) return watts[0];
  const f = Math.log(t/durations[i-1])/Math.log(durations[i]/durations[i-1]);
  return watts[i-1]*(1-f)+watts[i]*f;
}

// Local east/north offsets in km for a north-up plot centered on the selected start.
function offset(lat, lon, origin={lat:44.986,lon:-93.276}) {
  const rad = Math.PI/180, a = origin.lat*rad, b = lat*rad, dl = (lon-origin.lon)*rad;
  const y = Math.sin(dl)*Math.cos(b);
  const x = Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(dl);
  const bearing = Math.atan2(y,x);
  const dist = 6371*Math.atan2(Math.hypot(x,y),Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(dl));
  return {dist,east:dist*Math.sin(bearing),north:dist*Math.cos(bearing)};
}

// Constant speed makes distance share equal time share. No partner curve is inferred.
const pairDefaults={approach:0,crossover:200,early:40,late:60,minMinutes:30};
function pullPlan(km,settings=pairDefaults){
  const {approach,crossover,early,late}=settings;
  const before=Math.max(0,Math.min(km,crossover-approach));
  const lead=(early*before+late*(km-before))/km;
  return {before,lead,approach,crossover,early,late};
}

function powerSource(t,profile){
  const times=profile.seconds||durations;
  const i=times.findIndex(x=>x>=t);
  const label=j=>profile.sources?.[j]||(profile.custom?"Unverified":"Example");
  if(i<0||t<times[0])return "Outside curve";
  if(times[i]===t)return label(i);
  return "Interpolated · "+[...new Set([label(i-1),label(i)])].join(" / ");
}

// Empirical 3-season (2024–2026, n=467 rides, 21 >= 2,000 kJ) retention multipliers.
const defaultDurabilityProfile={
  kjPerKm:23,
  shortMaxSec:120,
  buckets:[
    {maxKj:500,short:1.0,sustained:1.0},
    {maxKj:1000,short:0.91,sustained:0.96},
    {maxKj:2000,short:0.92,sustained:0.93},
    {maxKj:Infinity,short:0.78,sustained:0.80}
  ]
};

function durabilityFactor(durationSec,priorKj=0,profile=defaultDurabilityProfile){
  if(!Number.isFinite(priorKj)||priorKj<=0)return 1.0;
  const prof=profile&&Array.isArray(profile.buckets)&&profile.buckets.length?profile:defaultDurabilityProfile;
  const shortMax=Number.isFinite(prof.shortMaxSec)?prof.shortMaxSec:120;
  const isShort=Number.isFinite(durationSec)&&durationSec<=shortMax;
  const bucket=prof.buckets.find(b=>priorKj<b.maxKj)||prof.buckets[prof.buckets.length-1];
  const raw=isShort?bucket.short:bucket.sustained;
  if(!Number.isFinite(raw))return 1.0;
  return Math.max(0.4,Math.min(1.0,raw));
}

const surfaceCrrPresets=[
  {key:"default",label:"Default",crr:null},
  {key:"smooth_tarmac",label:"Smooth tarmac (0.004)",crr:0.004},
  {key:"hardpack_gravel",label:"Hardpack gravel (0.0055)",crr:0.0055},
  {key:"loose_gravel",label:"Loose gravel (0.008)",crr:0.008},
  {key:"rough_mud",label:"Rough / mud (0.011)",crr:0.011}
];

function resolveSurfaceCrr(key,fallback){
  const found=surfaceCrrPresets.find(x=>x.key===key);
  return found&&found.crr!=null?found.crr:fallback;
}

const COMPASS_DEG={N:0,NE:45,E:90,SE:135,S:180,SW:225,W:270,NW:315};
function compassToDegrees(dir){
  if(dir==null||dir==="")return null;
  if(typeof dir==="number"&&Number.isFinite(dir))return ((dir%360)+360)%360;
  const k=String(dir).trim().toUpperCase();
  if(k in COMPASS_DEG)return COMPASS_DEG[k];
  const n=Number(k);
  return Number.isFinite(n)?((n%360)+360)%360:null;
}

function segmentBearingDeg(a,b){
  if(!a||!b||!Number.isFinite(a.lat)||!Number.isFinite(a.lon)||!Number.isFinite(b.lat)||!Number.isFinite(b.lon))return null;
  const rad=Math.PI/180;
  const dLon=(b.lon-a.lon)*rad;
  const la1=a.lat*rad,la2=b.lat*rad;
  const y=Math.sin(dLon)*Math.cos(la2);
  const x=Math.cos(la1)*Math.sin(la2)-Math.sin(la1)*Math.cos(la2)*Math.cos(dLon);
  return ((Math.atan2(y,x)/rad)+360)%360;
}

function headwindComponentMph(windSpeedMph,windFromDeg,bearingDeg){
  if(!Number.isFinite(windSpeedMph)||windSpeedMph===0)return 0;
  const from=compassToDegrees(windFromDeg);
  if(from==null||!Number.isFinite(bearingDeg))return null;
  return windSpeedMph*Math.cos((from-bearingDeg)*Math.PI/180);
}

function airDensityKgM3(tempC){
  if(!Number.isFinite(tempC))return 1.225;
  const clamped=Math.max(-30,Math.min(50,tempC));
  return 101325/(287.058*(clamped+273.15));
}

function estimate(s, profile, group, wind=null, record=s.kom, priorKj=0) {
  const base = {...s,...offset(s.lat,s.lon,profile.origin),reserve:null};
  if (!s.kom || s.surface==="Unknown") return base;
  const t = s.kom-1, available = capacity(t,profile.watts,profile.seconds);
  if (!available) return {...base,outsideCurve:true};
  const bike = profile.bikes[profile.active], speed = s.km*1000/t;
  const rolling = s.surface==="Road" ? (bike.roadCrr??0.005) : bike.crr;
  const ground = (profile.mass+bike.kg)*9.81*(rolling+s.grade/100);
  const airflow=wind?.series?effortWind(s,speed,wind.series):relativeDrag(s,speed,wind);
  if(!airflow) return {...base,missingBearing:true};
  const tempC=Number.isFinite(wind?.tempC)?wind.tempC:(Number.isFinite(wind?.temp)?wind.temp:null);
  const rho=airDensityKgM3(tempC);
  const air = 0.5*rho*bike.cda*airflow.pressure;
  const power = draft => Math.max(0,(ground+air*(1-draft/100))*speed/0.97);
  const pair=profile.pair||pairDefaults;
  const plan=record>=pair.minMinutes*60?pullPlan(s.km,pair):null;
  const solo=power(0), sheltered=power(profile.draft);
  // Average the two nonnegative demands separately, including on descents.
  const assisted=plan?solo+(sheltered-solo)*(1-plan.lead/100):null;
  const source=powerSource(t,profile);
  const required = group ? assisted : solo;
  const usedPriorKj=Number.isFinite(priorKj)&&priorKj>0?priorKj:(Number.isFinite(s.priorKj)&&s.priorKj>0?s.priorKj:0);
  const dFactor=durabilityFactor(t,usedPriorKj,profile.durability||defaultDurabilityProfile);
  const fatiguedAvailable=available*dFactor;
  const reserve=required>0 ? 100*(1-required/available) : null;
  const fatiguedReserve=required>0 ? 100*(1-required/fatiguedAvailable) : null;
  return {...base,head:airflow.head,rho,solo,assisted,available,speed,plan,source,cda:bike.cda,bikeKg:bike.kg,ttValue:trainingValue(s),
    priorKj:usedPriorKj,durabilityFactor:dFactor,fatiguedAvailable,fatiguedReserve,reserve};
}

// Both rows have already passed validation and matched by segment ID.
function mergeSegment(prior,incoming){
  const result={...prior};
  if(!prior.path && incoming.path) result.path=incoming.path;
  for(const key of ["pr","athletes","gain"]){
    if(incoming[key]!=null) result[key]=incoming[key];
  }
  for(const [key,date] of [["kom","checked"],["qom","qomChecked"]]){
    const source=key+"Source";
    if(incoming[key] && incoming[source]==="strava" && (!prior[key] || prior[source]==="strava")){
      result[key]=incoming[key];
      result[source]="strava";
      delete result[date];
    }
  }
  return validate(result);
}

// Only project the active record onto the legacy calculation fields in a view copy.
function targetView(s,category,targetMode="record"){
  if(targetMode==="top10"){
    return {...s,targetMode:"top10",refRecord:(category==="QOM"?s.qom:s.kom)??null,kom:s.top10??null,needsTop10:s.top10==null};
  }
  return category==="QOM"
    ? {...s,kom:s.qom??null,komSource:s.qomSource,checked:s.qomChecked}
    : {...s};
}

function validate(s) {
  if(s&&s.id_str!=null&&/^[1-9]\d{0,19}$/.test(String(s.id_str)))s={...s,id:String(s.id_str)};
  const range = (v,l,h)=>Number.isFinite(v)&&v>=l&&v<=h;
  if (!s || typeof s.name!=="string" || !s.name.trim() || s.name.length>180 ||
      !range(s.km,0.001,1000) || !range(s.lat,-90,90) || !range(s.lon,-180,180) ||
      !range(s.grade,-40,40) || !["Gravel","Road","Unknown"].includes(s.surface) ||
      !(s.kom===null || (Number.isInteger(s.kom)&&range(s.kom,2,86400))) ||
      (s.qom!=null && !(Number.isInteger(s.qom)&&range(s.qom,2,86400))) ||
      (s.top10!=null && !(Number.isInteger(s.top10)&&range(s.top10,2,86400))) ||
      (s.id!=null && !/^[1-9]\d{0,19}$/.test(String(s.id)))) {
    throw Error("Check segment fields, coordinates and record seconds.");
  }
  const {name,km,lat,lon,grade,surface,kom,id}=s;
  const result={name,km,lat,lon,grade,surface,kom,id:id?String(id):null};
  for(const key of ["pr","athletes"]){
    if(Number.isSafeInteger(s[key])&&s[key]>0) result[key]=s[key];
  }
  if(["Priority","Held","Skip"].includes(s.status))result.status=s.status;
  if(["incidental","workout","dedicated","race"].includes(s.effortType))result.effortType=s.effortType;
  if(s.opportunityOverride===true)result.opportunityOverride=true;
  if(s.top10!=null)result.top10=s.top10;
  if(["record","top10"].includes(s.targetMode))result.targetMode=s.targetMode;
  const ap=checkedApproach(s.approach);
  if(ap)result.approach=ap;
  if(typeof s.notes==="string"&&s.notes.trim())result.notes=s.notes.slice(0,500);
  if(typeof s.checked==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s.checked))result.checked=s.checked;
  if(s.qom!=null)result.qom=s.qom;
  if(typeof s.qomChecked==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s.qomChecked))result.qomChecked=s.qomChecked;
  if(s.qom && !result.qomChecked && s.qomSource==="strava")result.qomSource="strava";
  if(kom && !result.checked && s.komSource==="strava")result.komSource="strava";
  if(range(s.gain,0,100000))result.gain=s.gain;
  if(range(s.ramp,0,1000))result.ramp=s.ramp;
  if(s.surface==="Gravel"&&["Smooth","Mixed","Rough"].includes(s.texture))result.texture=s.texture;
  if(s.local){
    const {seconds,count,watts}=s.local;
    if(!Number.isSafeInteger(seconds)||seconds<5||!Number.isSafeInteger(count)||count<1||
       (watts!=null&&!range(watts,0,3500)))throw Error("Invalid local effort.");
    result.local={seconds,count,watts};
  }
  if(s.heading!=null){
    if(!range(s.heading,0,360)) throw Error("Check heading in degrees.");
    result.heading=s.heading;
  }
  if(s.path!=null || s.points) result.path=checkedTrace(s);
  return result;
}
// Illustrative threshold model: P(t) = min(Pmax, mFTP + FRC/t).
// When t > TTE, reports beyondTTE so UI can flag fatigue beyond steady-state duration.
function cpPower(t,cp){
  if(!cp||!Number.isFinite(t)||t<1||!Number.isFinite(cp.mftp)||!Number.isFinite(cp.frcKj))return null;
  const raw=cp.mftp+(cp.frcKj*1000)/t;
  const watts=Number.isFinite(cp.pmax)?Math.min(cp.pmax,raw):raw;
  return {watts,beyondTTE:Number.isFinite(cp.tteSeconds)&&cp.tteSeconds>0&&t>cp.tteSeconds};
}
function frcEstimate(requiredW,t,cp){
  if(!cp||!Number.isFinite(requiredW)||!Number.isFinite(t)||t<1||!Number.isFinite(cp.mftp)||!Number.isFinite(cp.frcKj)||cp.frcKj<=0)return null;
  const usedKj=Math.max(0,(requiredW-cp.mftp)*t/1000);
  return {usedKj,pct:100*usedKj/cp.frcKj,overMftp:requiredW>cp.mftp};
}
const effortTypes=["unknown","incidental","workout","dedicated","race"];
// Independent 40 km State TT training value score (0–100), peaking at 20–45 km regardless of KOM/QOM attainability.
function trainingValue(s){
  const km=Number(s?.km)||0;
  let distPts=0;
  if(km>=20&&km<=45)distPts=65;
  else if(km>=5&&km<20)distPts=12+53*(km-5)/15;
  else if(km>45&&km<=90)distPts=65-35*(km-45)/45;
  else if(km>90)distPts=Math.max(12,30-18*Math.min(1,(km-90)/90));
  else if(km>0)distPts=12*(km/5);
  const g=Math.abs(Number(s?.grade)||0);
  const flatPts=g<=1?20:g<=2?14:g<=3?8:0;
  const surfPts=s?.surface==="Road"?15:s?.surface==="Gravel"?(s.texture==="Smooth"?12:8):4;
  const score=Math.round(Math.min(100,distPts+flatPts+surfPts));
  const label=score>=75?"High":score>=45?"Moderate":"Low";
  return {score,label};
}
const approachModes=["walk","run","bike","transit","rideshare","drive"];
function checkedApproach(input){
  if(!input||typeof input!=="object")return null;
  const out={};
  if(approachModes.includes(input.mode))out.mode=input.mode;
  if(Number.isFinite(input.travelMinutes)&&input.travelMinutes>=0&&input.travelMinutes<=1440)out.travelMinutes=input.travelMinutes;
  if(Number.isFinite(input.warmupKm)&&input.warmupKm>=0&&input.warmupKm<=200)out.warmupKm=input.warmupKm;
  if(typeof input.fatigueNotes==="string"&&input.fatigueNotes.trim())out.fatigueNotes=input.fatigueNotes.trim().slice(0,240);
  if(typeof input.returnNotes==="string"&&input.returnNotes.trim())out.returnNotes=input.returnNotes.trim().slice(0,240);
  return Object.keys(out).length?out:null;
}
// Configurable Otso Warakin tire setup presets (approximate user defaults).
const warakinTirePresets=[
  {key:"gravel",label:"Gravel · Schwalbe 35 mm (~60 psi)",model:"Schwalbe Gravel",width:35,tubeless:true,front:60,rear:60,crr:0.009},
  {key:"road",label:"Road · GP5000 30 mm (~70 psi)",model:"Continental GP5000",width:30,tubeless:true,front:70,rear:70,crr:0.005},
  {key:"tt",label:"State TT · 28F/30R (tentative)",model:"State TT placeholder (28F/30R)",width:28,tubeless:true,front:null,rear:null,crr:0.004}
];
// Configurable equipment presets (bike + aero + rolling resistance only; keeps rider mass 85.0 kg & durability curve intact).
const equipmentPresets=[
  {key:"gravel",label:"Gravel preset (10.5 kg · CdA 0.36 · Crr 0.009)",kg:10.5,cda:0.36,hoods:0.39,drops:0.35,crr:0.009,roadCrr:0.0055,tireKey:"gravel"},
  {key:"road",label:"Road preset (8.5 kg · CdA 0.32 · Crr 0.005)",kg:8.5,cda:0.32,hoods:0.35,drops:0.31,crr:0.0055,roadCrr:0.005,tireKey:"road"},
  {key:"tt",label:"TT / Aero preset (9.0 kg · CdA 0.25 · Crr 0.004)",kg:9.0,cda:0.25,hoods:0.29,drops:0.25,crr:0.0045,roadCrr:0.004,tireKey:"tt"}
];
function applyEquipmentPreset(bike,key){
  const preset=equipmentPresets.find(x=>x.key===key);
  if(!preset)return bike;
  const tire=warakinTirePresets.find(x=>x.key===preset.tireKey);
  const next={...(bike||{}),kg:preset.kg,cda:preset.cda,hoods:preset.hoods,drops:preset.drops,crr:preset.crr,roadCrr:preset.roadCrr};
  if(tire)next.tires={model:tire.model,width:tire.width,tubeless:tire.tubeless,front:tire.front,rear:tire.rear};
  return next;
}
if (typeof module!=="undefined") module.exports={targetView,mergeSegment,starterRider,capacity,offset,estimate,validate,defaults,durations,pullPlan,pairDefaults,powerSource,cpPower,frcEstimate,effortTypes,trainingValue,approachModes,checkedApproach,warakinTirePresets,equipmentPresets,applyEquipmentPreset};

if(typeof module!=="undefined")module.exports.airDensityKgM3=airDensityKgM3;

if(typeof module!=="undefined")Object.assign(module.exports,{defaultDurabilityProfile,durabilityFactor});

if(typeof module!=="undefined")Object.assign(module.exports,{surfaceCrrPresets,resolveSurfaceCrr,compassToDegrees,segmentBearingDeg,headwindComponentMph});

function normalizeIdStr(input){
  if(input==null)return null;
  const raw=typeof input==="object"?(input.id_str??input.id):input;
  if(raw==null)return null;
  const s=String(raw).trim();
  return /^[1-9]\d{0,19}$/.test(s)?s:null;
}

function windSensitivity(seg,availW,baseReqW,speedMs,cda,rho,windMph=10){
  const spd=Number.isFinite(speedMs)&&speedMs>0?speedMs:0;
  const c=Number.isFinite(cda)&&cda>0?cda:0.35;
  const r=Number.isFinite(rho)&&rho>0?rho:1.225;
  const w=Number.isFinite(windMph)&&windMph>0?windMph:10;
  const cases=[
    {label:`${w} mph tailwind`,headwindMph:-w},
    {label:"Calm",headwindMph:0},
    {label:`${w} mph headwind`,headwindMph:w}
  ];
  return cases.map(item=>{
    const hwMs=item.headwindMph*0.44704;
    const stillAero=0.5*r*c*spd*spd;
    const windAero=0.5*r*c*Math.pow(spd+hwMs,2)*Math.sign(spd+hwMs);
    const windDeltaW=spd>0?(Math.round(((windAero-stillAero)*spd)/0.97)||0):0;
    const reqW=baseReqW!=null?Math.max(0,Math.round(baseReqW+windDeltaW)):null;
    const reserve=(availW!=null&&reqW!=null&&reqW>0)?Math.round(1000*(1-reqW/availW))/10:null;
    return {label:item.label,headwindMph:item.headwindMph,windDeltaW,reqW,reserve};
  });
}

if(typeof module!=="undefined")Object.assign(module.exports,{normalizeIdStr,windSensitivity});
