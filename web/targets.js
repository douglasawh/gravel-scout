"use strict";
function parseTime(text){
  const value=text.trim();
  if(!value)return null;
  if(!/^\d{1,5}(?::[0-5]\d){0,2}$/.test(value))
    throw Error("Use whole seconds, m:ss or h:mm:ss.");
  const seconds=value.split(":").reduce((t,n)=>60*t+Number(n),0);
  if(seconds<2||seconds>86400)throw Error("Times must be between 2 seconds and 24 hours.");
  return seconds;
}
function parseId(text){
  const value=text.trim();
  if(!value)return null;
  const id=value.match(/^(?:https:\/\/(?:www\.)?strava\.com\/segments\/)?([1-9]\d{0,19})\/?(?:[?#].*)?$/);
  if(!id)throw Error("Enter a numeric Strava segment ID or a segment URL.");
  return id[1];
}
function filterRows(rows,options){
  const query=options.query.trim().toLowerCase();
  const excludeTerms=parseExcludeTerms(options.exclude);
  const maxAthletes=Number.isFinite(options.maxAthletes)&&options.maxAthletes>=0?options.maxAthletes:null;
  const maxTravel=Number.isFinite(options.maxTravelMinutes)&&options.maxTravelMinutes>=0?options.maxTravelMinutes:null;
  const filtered=rows.filter(s=>{
    if(query&&![s.name,s.id,s.notes].some(v=>v&&String(v).toLowerCase().includes(query)))return false;
    if(excludeTerms.length&&isExcludedSegment(s,excludeTerms))return false;
    if(maxAthletes!=null&&s.athletes!=null&&s.athletes>maxAthletes)return false;
    if(options.rehearsal&&(s.km<20||s.km>45))return false;
    if(Number.isFinite(options.maxTravel)&&options.maxTravel>=0&&(!s.travel||s.travel.minutes>options.maxTravel))return false;
    if(maxTravel!=null&&s.approach?.travelMinutes!=null&&s.approach.travelMinutes>maxTravel)return false;
    if(options.status==="Active"&&["Held","Skip"].includes(s.status))return false;
    if(!["All","Active"].includes(options.status)&&options.status!==(s.status||"Scouting"))return false;
    if(options.requirement==="Possible record")return !!s.record;
    if(options.requirement==="Unranked")return s.reserve==null;
    if(options.requirement==="Solo viable")return s.solo>0&&s.solo<=s.available;
    if(options.requirement==="Needs group")return s.assisted>0&&s.assisted<=s.available&&s.solo>s.available;
    if(options.requirement==="In range")return s.reserve!=null&&s.reserve>=0;
    return true;
  });
  const criterion={
    "Reserve":s=>s.reserve==null?Infinity:-s.reserve,
    "Fastest approach":s=>s.approach?.travelMinutes??Infinity,
    "Nearest":s=>s.dist,
    "Travel time":s=>s.travel?.minutes??Infinity,
    "Closest to drive":s=>s.gap??s.dist,
    "Least riders":s=>s.athletes??Infinity,
    "Closest PR":s=>s.pr&&s.kom?Math.abs(s.pr-s.kom)/s.kom:Infinity,
    "Shortest":s=>s.km,
    "Longest":s=>-s.km
  }[options.sort];
  if(criterion)filtered.sort((a,b)=>criterion(a)-criterion(b));
  return filtered;
}
if(typeof module!=="undefined")module.exports={parseTime,parseId,filterRows};

// Never turn an unknown field size into a low-competition exception.
function terrainTag(s,limit=1,riders=25){
  const hilly=Math.abs(s.grade)>limit || s.gain>s.km*limit*10 || s.ramp>3;
  if(!hilly)return s.gain==null?"Average grade only":"Within terrain limits";
  return s.athletes>0&&s.athletes<=riders?"Small field":"Outside limits";
}
function segmentIds(text){
  const ids=new Set();
  for(const m of text.matchAll(/(?:https?:\/\/(?:www\.)?strava\.com)?\/segments\/([1-9]\d{0,19})(?!\d)/gi))ids.add(m[1]);
  for(const line of text.split(/\r?\n/))if(/^[1-9]\d{0,19}$/.test(line.trim()))ids.add(line.trim());
  return [...ids];
}
function parseExcludeTerms(text){
  if(typeof text!=="string"||!text.trim())return [];
  return [...new Set(text.split(/[,\n]+/).map(t=>t.trim().toLowerCase().replace(/\s+/g," ")).filter(Boolean))];
}
function isExcludedSegment(s,terms){
  if(!terms.length)return false;
  const hay=[s.name,s.notes].filter(Boolean).join(" ").toLowerCase().replace(/\s+/g," ");
  return terms.some(term=>hay.includes(term));
}
if(typeof module!=="undefined")Object.assign(module.exports,{terrainTag,segmentIds,parseExcludeTerms,isExcludedSegment});
