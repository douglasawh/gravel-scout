"use strict";
// Browser and optional model server share an explicit, closed set of fields.
const scoutFit=(()=>{
  const instructions=[
    "Explain this cycling assessment in under 150 words of plain text. Use only the supplied facts.",
    "Address solo record feasibility first and training value separately. Give one practical next check.",
    "Reserve is percent of modeled available power left, not a probability. Negative means a deficit.",
    "Qualify estimated, interrupted and interpolated evidence. A previous effort does not establish unused power.",
    "Only discuss a pair if pair reserve is supplied. Pulls are assumptions, not measured partner capacity.",
    "Flags can overlap, and missing map data never indicates a clear course. Respect access and traffic controls.",
    "Never suggest timing lights or treating transport distance as exercise."
  ].join(" ");
  const schema={
    goal:["Record attempt","40 km TT preparation","Steady training"],
    effort:["Unknown","Never attempted","Incidental","During workout","Dedicated attempt","Race"],
    preference:["Prefer flat","Any terrain"],
    terrain:["Average grade only","Within terrain limits","Small field","Outside limits","Unknown"],
    surface:["Road","Gravel"],position:["Bike baseline","Hoods","Drops"],
    distance:["Under 5 km","5 to under 20 km","20 to 45 km","Over 45 km"],
    duration:["Under 1 min","1 to 5 min","5 to 20 min","20 to 60 min","Over 1 h"],
    power:["Interrupted","Estimated","Example or unverified","Observed","Imported","Manual"],
    interpolated:[true,false],demo:[true,false],
    soloReservePct:"number",pairReservePct:"optional",riderPullPct:"optional",
    wind:["None modeled","Head component","Tail component","Cross or mixed"],
    map:["No trace","Turns only","Partial or unverified","Within layer bounds"],
    signals:"optional",stops:"optional",railCrossings:"optional",majorJunctions:"optional",sharpTurns:"optional"
  };
  function validate(x){
    if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).length!==Object.keys(schema).length)
      throw Error("Invalid assessment");
    for(const [key,rule] of Object.entries(schema)){
      const v=x[key];
      if(!Object.hasOwn(x,key)||!(Array.isArray(rule)?rule.includes(v):
        Number.isFinite(v)||(v===null&&rule==="optional")))throw Error("Invalid field "+key);
    }
    return x;
  }
  function summarize(s,options,review){
    const {goal,effort,preference,position,demo}=options;
    const t=s.kom-1,source=s.source||"";
    const reserve=w=>Math.round(1000*(1-w/s.available))/10;
    const count=type=>!review||(!review.mapped&&type!=="Sharp turn")?null:
      review.events.filter(e=>e.type===type).length;
    return validate({
      goal,effort,preference,position,demo,
      terrain:schema.terrain.includes(s.terrain)?s.terrain:"Unknown",surface:s.surface,
      distance:schema.distance[s.km<5?0:s.km<20?1:s.km<=45?2:3],
      duration:schema.duration[t<60?0:t<300?1:t<1200?2:t<=3600?3:4],
      power:/Interrupted/.test(source)?"Interrupted":/Estimated/.test(source)?"Estimated":
        /Example|Unverified/.test(source)?"Example or unverified":/Manual/.test(source)?"Manual":
        /Imported/.test(source)?"Imported":/Observed/.test(source)?"Observed":"Example or unverified",
      interpolated:source.includes("Interpolated"),
      soloReservePct:reserve(s.solo),pairReservePct:s.assisted==null?null:reserve(s.assisted),
      riderPullPct:s.plan?Math.round(s.plan.lead):null,
      wind:!options.wind?"None modeled":s.head<-.5?"Tail component":s.head>.5?"Head component":"Cross or mixed",
      map:!review?"No trace":!review.mapped?"Turns only":review.complete?"Within layer bounds":"Partial or unverified",
      signals:count("Signal"),stops:count("Stop sign"),railCrossings:count("Rail crossing"),
      majorJunctions:count("Major junction"),sharpTurns:count("Sharp turn")
    });
  }
  function explain(f){
    const r=f.soloReservePct;
    const record=[r<0?"Solo demand exceeds modeled capacity by "+(-r)+"%.":
      r===0?"At the modeled solo limit.":"Modeled solo reserve is "+r+"%."];
    if(r<0&&f.pairReservePct!==null&&f.pairReservePct>=0)
      record.push("The modeled pair could close the gap. Partner capacity is unverified.");
    if(f.power==="Interrupted")record.push("Recovery breaks make continuous capacity uncertain.");
    else if(f.power!=="Observed"&&f.power!=="Imported")record.push("Verify the power inputs.");
    if(f.interpolated)record.push("Capacity is interpolated between durations.");
    if(f.effort==="During workout")record.push("Prior workout fatigue is unknown.");
    if(f.effort==="Incidental")record.push("Check the prior effort's power before assuming room to improve.");
    if(f.effort==="Dedicated attempt"||f.effort==="Race")record.push("Look for a specific change before expecting a faster time.");
    const train=[];
    if(f.goal==="40 km TT preparation")train.push(f.distance==="20 to 45 km"?
      "Distance fits a sustained TT rehearsal.":"Outside the 20–45 km rehearsal range.");
    if(f.preference==="Prefer flat"&&["Small field","Outside limits"].includes(f.terrain))
      train.push("Outside your flat terrain limits.");
    if(f.terrain==="Average grade only")train.push("Average grade can hide short climbs.");
    if(f.signals||f.stops||f.railCrossings||f.majorJunctions||f.sharpTurns)
      train.push("Possible interruptions could break a steady effort. Review the map.");
    else if(f.map==="Within layer bounds")train.push("No mapped interruptions detected. Verify locally.");
    if(f.map!=="Within layer bounds")train.push("Incomplete map evidence. Check continuity before planning a steady effort.");
    return {record:record.join(" "),training:train.join(" ")};
  }
  return {validate,summarize,explain,instructions};
})();
if(typeof module!=="undefined")module.exports=scoutFit;
