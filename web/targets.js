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
  const id=value.match(/^(?:https:\/\/(?:www\.)?strava\.com\/segments\/)?([1-9]\d{0,15})\/?(?:[?#].*)?$/);
  if(!id)throw Error("Enter a numeric Strava segment ID or a segment URL.");
  return id[1];
}
function filterRows(rows,options){
  const query=options.query.trim().toLowerCase();
  const filtered=rows.filter(s=>{
    if(query&&![s.name,s.id,s.notes].some(v=>v&&String(v).toLowerCase().includes(query)))return false;
    if(options.status==="Active"&&["Held","Skip"].includes(s.status))return false;
    if(!["All","Active"].includes(options.status)&&options.status!==(s.status||"Scouting"))return false;
    if(options.requirement==="Unranked")return s.reserve==null;
    if(options.requirement==="Solo viable")return s.solo>0&&s.solo<=s.available;
    if(options.requirement==="Needs group")return s.assisted>0&&s.assisted<=s.available&&s.solo>s.available;
    if(options.requirement==="In range")return s.reserve!=null&&s.reserve>=0;
    return true;
  });
  const criterion={
    "Reserve":s=>s.reserve==null?Infinity:-s.reserve,
    "Nearest":s=>s.dist,
    "Least riders":s=>s.athletes??Infinity,
    "Closest PR":s=>s.pr&&s.kom?Math.abs(s.pr-s.kom)/s.kom:Infinity,
    "Shortest":s=>s.km,
    "Longest":s=>-s.km
  }[options.sort];
  if(criterion)filtered.sort((a,b)=>criterion(a)-criterion(b));
  return filtered;
}
if(typeof module!=="undefined")module.exports={parseTime,parseId,filterRows};
