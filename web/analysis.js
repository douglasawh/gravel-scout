"use strict";
if(typeof module!=="undefined") var {estimate}=require("./model");

// Find the quickest whole second supported by this model, within measured durations.
// Test every duration boundary before binary search so a steep curve cannot hide a bracket.
function finishTime(s,profile,group,wind){
  if(!s.kom||s.surface==="Unknown"||(group&&estimate(s,profile,false,wind).assisted==null))return null;
  const passes=t=>{
    const row=estimate({...s,kom:t+1},profile,group,wind,s.kom);
    return row.reserve!=null && row.reserve>=0;
  };
  let lower=0;
  for(const upper of profile.seconds||[1,5,15,30,60,180,300,600,1200,3600,7200,14400,21600]){
    if(!passes(upper)){lower=upper;continue;}
    let hi=upper;
    while(hi-lower>1){
      const mid=Math.floor((hi+lower)/2);
      if(passes(mid))hi=mid;else lower=mid;
    }
    return hi;
  }
  return null;
}

function sensitivity(s,profile,wind){
  const bike=profile.bikes[profile.active];
  const scales=s.surface==="Gravel"?[.75,1,1.5]:[1];
  return scales.map(scale=>{
    const crr=s.surface==="Gravel"?bike.crr*scale:(bike.roadCrr??.005);
    const changed={...profile,active:0,bikes:[{...bike,crr}]};
    const row=estimate(s,changed,false,wind);
    return {scale,crr,solo:row.solo,group:row.assisted,
      soloTime:finishTime(s,changed,false,wind),groupTime:finishTime(s,changed,true,wind)};
  });
}

function rankCSV(rows,scenario){
  const category=scenario.recordType==="QOM"?"qom":"kom";
  const headings=["collection","bike","attempt","wind","gravel_crr","power_percent","name","strava_id","status",category+"_checked","km","grade_percent","surface",category+"_seconds",
    "pr_seconds","athletes","km_from_start","target_kmh","solo_w","group_w","available_w","reserve_percent",
    "curve_source","effective_cda","bike_kg","approach_km","crossover_km","early_pull_pct","late_pull_pct","your_pull_pct","follower_drag_pct","position","pair_min_minutes","condition","km_from_drive","possible_record","effort_type","opportunity_override","tt_training_value","start_name","road_crr"];
  const quote=value=>{
    let v=String(value??"");
    if(typeof value==="string"&&/^[\s\x00-\x1f]*[=+@\-]/.test(v))v="'"+v;
    return '"'+v.replaceAll('"','""')+'"';
  };
  return [headings,...rows.map(s=>[scenario.collection,scenario.bike,scenario.attempt,scenario.wind,scenario.crr,scenario.percent,s.name,s.id,s.status||"Scouting",s.checked,
    s.km,s.grade,s.surface,s.kom,s.pr,s.athletes,+s.dist.toFixed(2),s.speed?+(s.speed*3.6).toFixed(2):null,
    ...[s.solo,s.assisted,s.available,s.reserve].map(v=>v==null?null:+v.toFixed(2)),
    s.source,s.cda,s.bikeKg,s.plan?.approach,s.plan?.crossover,s.plan?.early,s.plan?.late,
    s.plan?+s.plan.lead.toFixed(2):null,scenario.draft,scenario.position,scenario.minMinutes,s.texture,s.gap==null?null:+s.gap.toFixed(2),s.record?"Review":"",s.effortType||"unknown",s.opportunityOverride?"Yes":"",s.ttValue?.score??null,scenario.start,scenario.roadCrr??.005])]
    .map(line=>line.map(quote).join(",")).join("\r\n")+"\r\n";
}
if(typeof module!=="undefined")module.exports={finishTime,sensitivity,rankCSV};
