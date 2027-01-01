"use strict";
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

function estimateRun(s,origin,refSecPerKm=300){
  const base={...s,...offset(s.lat,s.lon,origin),reserve:null,solo:null,assisted:null,available:null,speed:null};
  if(!s.kom||s.kom<2||Math.abs(s.grade)>8||s.sample)return base;
  const targetSeconds=s.kom-1;
  const paceSecPerKm=targetSeconds/s.km;
  const gapPaceSecPerKm=gradeAdjustedPace(paceSecPerKm,s.grade);
  const speed=s.km*1000/targetSeconds;
  const reserve=(Number.isFinite(refSecPerKm)&&refSecPerKm>0&&gapPaceSecPerKm>0)
    ?100*(1-refSecPerKm/gapPaceSecPerKm):null;
  return {...base,speed,paceSecPerKm,gapPaceSecPerKm,refSecPerKm,reserve};
}

if(typeof module!=="undefined")module.exports={japanBases,japanSampleRuns,formatPace,gradeAdjustedPace,estimateRun};

function parseReference(value){
  if(!/^\d{1,2}:[0-5]\d$/.test(value.trim()))return null;
  const [m,s]=value.trim().split(":").map(Number);
  return m*60+s||null;
}
function checkedRuns(rows){
  if(!Array.isArray(rows)||rows.length>5000)throw Error("Invalid running list.");
  return rows.map(({name,km,lat,lon,grade,kom,terrain})=>{
    if(terrain!=null&&!["Unknown","Road","Trail"].includes(terrain))throw Error("Invalid running terrain.");
    const check=typeof module!=="undefined"?require("./model").validate:validate;
    check({name,km,lat,lon,grade,kom,surface:"Unknown"});
    return {name,km,lat,lon,grade,kom,...(terrain?{terrain}:{})};
  });
}
if(typeof module!=="undefined")Object.assign(module.exports,{parseReference,checkedRuns});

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
  return rows.map((s,i)=>estimateRun({...s,i},origin,s.terrain==="Trail"&&trailPace?trailPace:pace))
    .filter(s=>s.dist<=radius&&(terrain==="All"||(s.terrain||"Unknown")===terrain))
    .filter(s=>!Number.isFinite(maxTravel)||maxTravel<0||(s.travel&&s.travel.minutes<=maxTravel))
    .sort((a,b)=>(sort==="Travel time"?(a.travel?.minutes??Infinity)-(b.travel?.minutes??Infinity):0)||
      (b.reserve??-Infinity)-(a.reserve??-Infinity)||a.dist-b.dist);
}
if(typeof module!=="undefined")module.exports.runShortlist=runShortlist;
