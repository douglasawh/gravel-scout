"use strict";
if(typeof module!=="undefined") var {relativeDrag,effortWind}=require("./wind");
if(typeof module!=="undefined") var {checkedTrace}=require("./geo");

// Keep the original grid for backups without explicit seconds.
const durations = [1,5,15,30,60,180,300,600,1200,3600,7200,14400,21600];
function starterRider(){
  return {
    mass:83.915, // 185 lb, without an assumed allowance for kit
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
const pairDefaults={approach:0,crossover:200,early:40,late:60,minMinutes:60};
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

function estimate(s, profile, group, wind=null, record=s.kom) {
  const base = {...s,...offset(s.lat,s.lon,profile.origin),reserve:null};
  if (!s.kom || s.surface==="Unknown") return base;
  const t = s.kom-1, available = capacity(t,profile.watts,profile.seconds);
  if (!available) return {...base,outsideCurve:true};
  const bike = profile.bikes[profile.active], speed = s.km*1000/t;
  const rolling = s.surface==="Road" ? (bike.roadCrr??0.005) : bike.crr;
  const ground = (profile.mass+bike.kg)*9.81*(rolling+s.grade/100);
  const airflow=wind?.series?effortWind(s,speed,wind.series):relativeDrag(s,speed,wind);
  if(!airflow) return {...base,missingBearing:true};
  const air = 0.5*1.225*bike.cda*airflow.pressure;
  const power = draft => Math.max(0,(ground+air*(1-draft/100))*speed/0.97);
  const pair=profile.pair||pairDefaults;
  const plan=record>=pair.minMinutes*60?pullPlan(s.km,pair):null;
  const solo=power(0), sheltered=power(profile.draft);
  // Average the two nonnegative demands separately, including on descents.
  const assisted=plan?solo+(sheltered-solo)*(1-plan.lead/100):null;
  const source=powerSource(t,profile);
  const required = group ? assisted : solo;
  return {...base,head:airflow.head,solo,assisted,available,speed,plan,source,cda:bike.cda,bikeKg:bike.kg,
    reserve:required>0 ? 100*(1-required/available) : null};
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
function targetView(s,category){
  return category==="QOM"
    ? {...s,kom:s.qom??null,komSource:s.qomSource,checked:s.qomChecked}
    : {...s};
}

function validate(s) {
  const range = (v,l,h)=>Number.isFinite(v)&&v>=l&&v<=h;
  if (!s || typeof s.name!=="string" || !s.name.trim() || s.name.length>180 ||
      !range(s.km,0.001,1000) || !range(s.lat,-90,90) || !range(s.lon,-180,180) ||
      !range(s.grade,-40,40) || !["Gravel","Road","Unknown"].includes(s.surface) ||
      !(s.kom===null || (Number.isInteger(s.kom)&&range(s.kom,2,86400))) ||
      (s.qom!=null && !(Number.isInteger(s.qom)&&range(s.qom,2,86400))) ||
      (s.id!=null && !/^[1-9]\d{0,15}$/.test(String(s.id)))) {
    throw Error("Check segment fields, coordinates and record seconds.");
  }
  const {name,km,lat,lon,grade,surface,kom,id}=s;
  const result={name,km,lat,lon,grade,surface,kom,id:id?String(id):null};
  for(const key of ["pr","athletes"]){
    if(Number.isSafeInteger(s[key])&&s[key]>0) result[key]=s[key];
  }
  if(["Priority","Held","Skip"].includes(s.status))result.status=s.status;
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
if (typeof module!=="undefined") module.exports={targetView,mergeSegment,starterRider,capacity,offset,estimate,validate,defaults,durations,pullPlan,pairDefaults,powerSource,cpPower,frcEstimate};
