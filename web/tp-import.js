"use strict";

function parseCsvRows(text){
  const input=String(text??"").replace(/^\uFEFF/,"");
  if(!input.trim())return [];
  const rows=[];
  let row=[],field="",inQuotes=false;
  for(let i=0;i<input.length;i++){
    const ch=input[i];
    if(inQuotes){
      if(ch==='"'&&input[i+1]==='"'){field+='"';i++;}
      else if(ch==='"')inQuotes=false;
      else field+=ch;
    }else if(ch==='"'){
      inQuotes=true;
    }else if(ch===","){
      row.push(field);field="";
    }else if(ch==="\n"||ch==="\r"){
      if(ch==="\r"&&input[i+1]==="\n")i++;
      row.push(field);field="";
      if(row.some(c=>c.length>0))rows.push(row);
      row=[];
    }else{
      field+=ch;
    }
  }
  row.push(field);
  if(row.some(c=>c.length>0))rows.push(row);
  return rows;
}

function median(values){
  if(!values.length)return null;
  const s=[...values].sort((a,b)=>a-b);
  const mid=Math.floor(s.length/2);
  return s.length%2?s[mid]:(s[mid-1]+s[mid])/2;
}

function parseMetricsCsv(text){
  const rows=parseCsvRows(text);
  if(rows.length<2)throw Error("metrics.csv has no data rows.");
  const hdr=rows[0].map(h=>h.trim().toLowerCase());
  const ti=hdr.indexOf("timestamp"),ty=hdr.indexOf("type"),vi=hdr.indexOf("value");
  if(ti<0||ty<0||vi<0)throw Error("Expected columns: Timestamp, Type, Value.");
  const weights=[];
  for(let i=1;i<rows.length;i++){
    const r=rows[i];
    if((r[ty]||"").trim().toLowerCase()!=="weight kilograms")continue;
    const rawTs=(r[ti]||"").trim().slice(0,10);
    const kg=Number((r[vi]||"").trim());
    const ms=Date.parse(rawTs+"T00:00:00Z");
    if(!Number.isFinite(ms)||!Number.isFinite(kg)||kg<30||kg>250)continue;
    weights.push({date:rawTs,ms,kg});
  }
  if(!weights.length)throw Error("No valid 'Weight Kilograms' rows found in metrics.csv.");
  weights.sort((a,b)=>a.ms-b.ms);
  const latest=weights[weights.length-1];
  const cutoff90=latest.ms-90*86400000;
  const last90=weights.filter(w=>w.ms>=cutoff90).map(w=>w.kg);
  const all=weights.map(w=>w.kg);
  const round2=v=>Math.round(v*100)/100;
  return {
    count:weights.length,
    dateRange:[weights[0].date,latest.date],
    latestKg:round2(latest.kg),
    median90dKg:round2(median(last90)),
    mean90dKg:round2(last90.reduce((a,b)=>a+b,0)/last90.length),
    count90d:last90.length,
    minKg:round2(Math.min(...all)),
    maxKg:round2(Math.max(...all))
  };
}

function parseWorkoutsCsv(text){
  const rows=parseCsvRows(text);
  if(rows.length<2)throw Error("workouts.csv has no data rows.");
  const hdr=rows[0].map(h=>h.trim().toLowerCase());
  const typeIdx=hdr.indexOf("workouttype");
  const distIdx=hdr.indexOf("distanceinmeters");
  const enIdx=hdr.indexOf("energy");
  const dayIdx=hdr.indexOf("workoutday");
  if(typeIdx<0||distIdx<0||enIdx<0)throw Error("Expected columns: WorkoutType, DistanceInMeters, Energy.");
  const ratios=[],dates=[];
  let totalKm=0;
  for(let i=1;i<rows.length;i++){
    const r=rows[i];
    if((r[typeIdx]||"").trim().toLowerCase()!=="bike")continue;
    const dm=Number((r[distIdx]||"").trim());
    const kj=Number((r[enIdx]||"").trim());
    if(!Number.isFinite(dm)||!Number.isFinite(kj)||dm<5000||kj<100)continue;
    const km=dm/1000;
    const ratio=kj/km;
    if(ratio<5||ratio>60)continue;
    ratios.push(ratio);
    totalKm+=km;
    const d=(dayIdx>=0?(r[dayIdx]||"").trim().slice(0,10):"");
    if(d)dates.push(d);
  }
  if(!ratios.length)throw Error("No qualifying outdoor Bike rows (>=5 km with Energy) found in workouts.csv.");
  dates.sort();
  const round1=v=>Math.round(v*10)/10;
  return {
    count:ratios.length,
    dateRange:dates.length?[dates[0],dates[dates.length-1]]:[null,null],
    meanKjPerKm:round1(ratios.reduce((a,b)=>a+b,0)/ratios.length),
    medianKjPerKm:round1(median(ratios)),
    totalKm:round1(totalKm)
  };
}

function importedPowerSources(items, durations){
  const flags=items.interruptedSeconds===undefined?[]:items.interruptedSeconds;
  if(!Array.isArray(flags)||flags.some(t=>!durations.includes(t)))
    throw Error("Interrupted durations must match incoming power values.");
  const paused=new Set(flags);
  if(items.missingBySecond!==undefined){
    const gaps=items.missingBySecond;
    if(!gaps||typeof gaps!=="object"||Array.isArray(gaps)||
       Object.keys(gaps).length!==paused.size||
       flags.some(t=>!Number.isInteger(gaps[t])||gaps[t]<1||gaps[t]>=t))
      throw Error("Missing seconds must match the interrupted durations.");
  }
  return new Map(durations.map(t=>[t,paused.has(t)?"Interrupted":items.estimated===true?"Estimated":"Imported"]));
}

if(typeof module!=="undefined")module.exports={importedPowerSources,parseCsvRows,parseMetricsCsv,parseWorkoutsCsv};
