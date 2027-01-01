"use strict";

function formatRunsCsv(rows,targetMode="top10",unit="km"){
  const cell=v=>{const s=v==null?"":String(v);return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
  const lines=["name,distance_km,grade_pct,terrain,mode,target_sec,pace,gap_pace,reserve_pct,id_str"];
  for(const s of (Array.isArray(rows)?rows:[])){
    const paceStr=s.paceSecPerKm!=null?formatPace(s.paceSecPerKm,unit):"";
    const gapStr=s.gapPaceSecPerKm!=null?formatPace(s.gapPaceSecPerKm,unit):"";
    const idStr=(s.id_str??s.id??null)!=null?String(s.id_str??s.id):"";
    lines.push([
      s.name||"",
      s.km!=null?s.km:"",
      s.grade!=null?s.grade:"",
      s.terrain||"paved",
      targetMode,
      s.targetRecord??"",
      paceStr,
      gapStr,
      s.reserve!=null?s.reserve.toFixed(1):"",
      idStr
    ].map(cell).join(","));
  }
  return lines.join("\r\n");
}

if(typeof module!=="undefined") var {offset}=require("./model");

// Approximate public areas. No lodging, bookings or personal dates.
const japanBases=[
  {name:"Tokyo · Shinjuku",lat:35.69,lon:139.69},
  {name:"Tokyo · Shibuya",lat:35.66,lon:139.70},
  {name:"Osaka · Namba",lat:34.67,lon:135.50},
  {name:"Kyoto · Sanjo",lat:35.01,lon:135.77}
];

// Illustrative starts only. Distances and grades are unverified.
const japanSampleRuns=[
  {
    name:"Shinjuku Central Park Perimeter (Sample)",
    km:0.9,grade:0.3,lat:35.69007,lon:139.68947,surface:"Road",kom:null,id:null,sample:true
  },
  {
    name:"Yoyogi Park / Meiji Jingu Outer Loop (Sample)",
    km:2.0,grade:0.4,lat:35.67198,lon:139.69769,surface:"Road",kom:null,id:null,sample:true
  },
  {
    name:"Imperial Palace Loop — Sakurada Gate (Sample)",
    km:5.0,grade:0.5,lat:35.6785,lon:139.7539,surface:"Road",kom:null,id:null,sample:true
  },
  {
    name:"Dotonbori Canal Path (Sample)",
    km:2.5,grade:0.1,lat:34.66861,lon:135.50139,surface:"Road",kom:null,id:null,sample:true
  },
  {
    name:"Osaka Castle Park Outer Loop (Sample)",
    km:3.6,grade:0.4,lat:34.68738,lon:135.52584,surface:"Road",kom:null,id:null,sample:true
  },
  {
    name:"Kamogawa River Path — Sanjo North (Sample)",
    km:4.0,grade:0.3,lat:35.00907,lon:135.77174,surface:"Gravel",kom:null,id:null,sample:true
  },
  {
    name:"Kamogawa River Path — Sanjo South (Sample)",
    km:3.2,grade:0.2,lat:35.00907,lon:135.77174,surface:"Gravel",kom:null,id:null,sample:true
  }
];

function formatPace(secPerKm,unit="km"){
  if(!Number.isFinite(secPerKm)||secPerKm<=0)return "—";
  const scaled=unit==="mi"?secPerKm*1.609344:secPerKm;
  const rounded=Math.round(scaled);
  const m=Math.floor(rounded/60),s=rounded%60;
  return m+":"+String(s).padStart(2,"0")+" /"+unit;
}

// Lightweight linear grade-adjusted pace factor for flat-to-moderate efforts.
// Positive grade slows equivalent flat pace; gentle descents speed it slightly (clamped >= 0.8).
function gradeAdjustedPace(secPerKm,gradePct=0){
  if(!Number.isFinite(secPerKm)||secPerKm<=0)return null;
  const g=Number.isFinite(gradePct)?gradePct:0;
  const factor=Math.max(0.8,g>=0?1+0.033*g:1+0.015*g);
  return secPerKm/factor;
}

const runTerrains=["paved","gravel","smooth dirt","technical trail","stairs"];
const terrainMeta={
  "paved":{difficulty:1,factor:1.0,note:"Flat road/paved path."},
  "gravel":{difficulty:2,factor:1.02,note:"Compacted or loose gravel; slight footing allowance."},
  "smooth dirt":{difficulty:2,factor:1.03,note:"Smooth dirt trail; moderate footing allowance."},
  "technical trail":{difficulty:4,factor:1.12,note:"Roots/rocks/turns; verify footing and climb profile."},
  "stairs":{difficulty:5,factor:1.25,note:"Stair segments; high technicality and pacing variance."}
};
const defaultRunningBenchmarks={
  sprint400m:"1:20",
  tenK:"50:00",
  halfMarathon:"1:55",
  refPace:"5:00 /km",
  notes:"Strong short-duration speed vs. longer-duration endurance."
};

function estimateRun(s,origin,refSecPerKm=300,targetMode="record"){
  const mode=targetMode==="top10"?"top10":"record";
  const targetRecord=mode==="top10"?s.top10:s.kom;
  const base={...s,...offset(s.lat,s.lon,origin),targetMode:mode,targetRecord:targetRecord??null,needsTop10:mode==="top10"&&!s.top10&&!s.sample,reserve:null,solo:null,assisted:null,available:null,speed:null};
  if(!targetRecord||targetRecord<2||Math.abs(s.grade)>8||s.sample)return base;
  const targetSeconds=targetRecord-1;
  const paceSecPerKm=targetSeconds/s.km;
  const gapPaceSecPerKm=gradeAdjustedPace(paceSecPerKm,s.grade);
  const speed=s.km*1000/targetSeconds;
  const reserve=(Number.isFinite(refSecPerKm)&&refSecPerKm>0&&gapPaceSecPerKm>0)
    ?100*(1-refSecPerKm/gapPaceSecPerKm):null;
  return {...base,speed,paceSecPerKm,gapPaceSecPerKm,refSecPerKm,reserve};
}

if(typeof module!=="undefined")module.exports={formatRunsCsv,japanBases,japanSampleRuns,formatPace,gradeAdjustedPace,estimateRun};

function parseReference(value){
  if(!/^\d{1,2}:[0-5]\d$/.test(value.trim()))return null;
  const [m,s]=value.trim().split(":").map(Number);
  return m*60+s||null;
}
function checkedRuns(rows){
  if(!Array.isArray(rows)||rows.length>5000)throw Error("Invalid running list.");
  return rows.map(({name,km,lat,lon,grade,kom,top10,id,targetMode,terrain,approach})=>{
    const check=typeof module!=="undefined"?require("./model").validate:validate;
    const cleaned=check({name,km,lat,lon,grade,kom:kom??null,top10:top10??null,id:id??null,targetMode,approach,surface:"Unknown"});
    const out={name:cleaned.name,km:cleaned.km,lat:cleaned.lat,lon:cleaned.lon,grade:cleaned.grade,kom:cleaned.kom};
    if(cleaned.top10!=null)out.top10=cleaned.top10;
    if(cleaned.id!=null)out.id=cleaned.id;
    if(cleaned.targetMode!=null)out.targetMode=cleaned.targetMode;
    if(terrain&&!runTerrains.includes(terrain)&&!["Unknown","Road","Trail"].includes(terrain))throw Error("Invalid terrain.");
    if(terrain)out.terrain=terrain;
    if(cleaned.approach)out.approach=cleaned.approach;
    return out;
  });
}
function parseDurationToken(token){
  if(/^\d+s$/i.test(token)){
    const sec=Number(token.slice(0,-1));
    return sec>=2&&sec<=86400?sec:null;
  }
  if(/^\d{1,2}:[0-5]\d:[0-5]\d$/.test(token)){
    const [h,m,s]=token.split(":").map(Number);
    const sec=h*3600+m*60+s;
    return sec>=2&&sec<=86400?sec:null;
  }
  if(/^\d{1,3}:[0-5]\d$/.test(token)){
    const [m,s]=token.split(":").map(Number);
    const sec=m*60+s;
    return sec>=2&&sec<=86400?sec:null;
  }
  return null;
}
function extractLineTime(line){
  // Strip paces/speeds (e.g. "5:00 /km", "4:12/mi", "18.5 km/h") and dates before extracting elapsed effort time.
  const scrubbed=line
    .replace(/\b\d{1,2}:[0-5]\d\s*\/\s*(?:km|mi)\b/gi," ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:km\/h|mi\/h|mph|kph|watts?|w)\b/gi," ")
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b/gi," ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g," ");
  const matches=scrubbed.match(/\b(?:\d{1,2}:[0-5]\d:[0-5]\d|\d{1,3}:[0-5]\d|\d{1,4}s)\b/gi)||[];
  for(let i=matches.length-1;i>=0;i--){
    const sec=parseDurationToken(matches[i]);
    if(sec!=null)return sec;
  }
  return null;
}
// Pure deterministic Strava leaderboard parser (offline, zero scraping).
// Handles tab/space single-line rows and multi-line pasted blocks for ranks 1–10.
function parseTop10Leaderboard(text){
  if(typeof text!=="string"||!text.trim())throw Error("Paste Strava leaderboard rows for ranks 1–10 first.");
  const lines=text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const byRank=new Map();
  let pendingRank=null;
  for(const line of lines){
    const soloRank=line.match(/^#?([1-9]|10)\.?$/);
    if(soloRank){ pendingRank=Number(soloRank[1]); continue; }
    const rowMatch=line.match(/^#?([1-9]|10)(?:\.|\t|\s+)\s*(.+)$/);
    if(rowMatch){
      const rank=Number(rowMatch[1]);
      const t=extractLineTime(rowMatch[2]);
      if(t!=null){ byRank.set(rank,t); pendingRank=null; }
      else { pendingRank=rank; }
      continue;
    }
    if(pendingRank!=null){
      const t=extractLineTime(line);
      if(t!=null){ byRank.set(pendingRank,t); pendingRank=null; }
    }
  }
  const ordered=[...byRank.entries()].sort((a,b)=>a[0]-b[0]);
  if(ordered.length<10||!byRank.has(10)){
    throw Error("Found "+ordered.length+" ranked row"+(ordered.length===1?"":"s")+" with valid times (need ranks 1–10 including #10).");
  }
  return {
    top10:byRank.get(10),
    rank1:byRank.get(1)??null,
    count:ordered.length,
    times:Object.fromEntries(ordered)
  };
}
if(typeof module!=="undefined")Object.assign(module.exports,{runTerrains,terrainMeta,defaultRunningBenchmarks,parseReference,checkedRuns,parseTop10Leaderboard});

// Cycling owns its own starts. Keep those first when coordinates coincide.
function runStarts(cycling,personal){
  const seen=new Set();
  return [...cycling,...personal,...japanBases].filter(b=>{
    const key=JSON.stringify([b.lat,b.lon]);
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  });
}
if(typeof module!=="undefined")module.exports.runStarts=runStarts;

function runShortlist(rows,origin,options){
  const {pace,trailPace,radius,terrain,maxTravel,sort}=options;
  return rows.map((s,i)=>estimateRun({...s,i},origin,["Trail","smooth dirt","technical trail"].includes(s.terrain)&&trailPace?trailPace:pace,options.targetMode))
    .filter(s=>s.dist<=radius&&(terrain==="All"||terrain==="all"||(s.terrain||"Unknown")===terrain))
    .filter(s=>!Number.isFinite(maxTravel)||maxTravel<0||(s.travel&&s.travel.minutes<=maxTravel))
    .sort((a,b)=>(sort==="Travel time"?(a.travel?.minutes??Infinity)-(b.travel?.minutes??Infinity):0)||
      (b.reserve??-Infinity)-(a.reserve??-Infinity)||a.dist-b.dist);
}
if(typeof module!=="undefined")module.exports.runShortlist=runShortlist;
