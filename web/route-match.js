"use strict";

function parseRwgpsRouteId(input){
  const value=String(input??"").trim();
  if(!value)throw Error("Enter a RideWithGPS route URL or numeric route ID.");
  const m=value.match(/^(?:https?:\/\/(?:www\.)?ridewithgps\.com\/routes\/)?([1-9]\d{0,12})(?:\.(?:json|gpx))?\/?(?:[?#].*)?$/i);
  if(!m)throw Error("Enter a valid RideWithGPS route URL (e.g. https://ridewithgps.com/routes/12345678) or route ID.");
  return m[1];
}

function rwgpsFetchUrls(routeId){
  const id=parseRwgpsRouteId(routeId);
  return {
    json:`https://ridewithgps.com/routes/${id}.json`,
    gpx:`https://ridewithgps.com/routes/${id}.gpx?sub_format=track`
  };
}

function parseRwgpsTrack(data){
  const raw=Array.isArray(data?.track_points)?data.track_points
    :(Array.isArray(data?.route?.track_points)?data.route.track_points:null);
  if(!raw||!raw.length)throw Error("RideWithGPS JSON contains no track_points.");
  const points=[];
  for(const pt of raw){
    const lat=Number(pt?.y??pt?.lat);
    const lon=Number(pt?.x??pt?.lng??pt?.lon);
    if(Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=-90&&lat<=90&&lon>=-180&&lon<=180){
      points.push({lat,lon});
    }
  }
  if(!points.length)throw Error("RideWithGPS track_points had no valid coordinates.");
  return points;
}

function parseGpxPoints(xml){
  const text=String(xml??"");
  if(!text.trim())throw Error("GPX file is empty.");
  const extract=tag=>{
    const pts=[];
    const re=new RegExp(`<${tag}\\b([^>]*)>`,"gi");
    let m;
    while((m=re.exec(text))!==null){
      const attrs=m[1];
      const latM=attrs.match(/\blat\s*=\s*["']([^"']+)["']/i);
      const lonM=attrs.match(/\blon\s*=\s*["']([^"']+)["']/i);
      if(!latM||!lonM)continue;
      const lat=Number(latM[1]),lon=Number(lonM[1]);
      if(Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=-90&&lat<=90&&lon>=-180&&lon<=180){
        pts.push({lat,lon});
      }
    }
    return pts;
  };
  let points=extract("trkpt");
  if(!points.length)points=extract("rtept");
  if(!points.length)throw Error("No valid <trkpt> or <rtept> coordinates found in GPX.");
  return points;
}

function routeHaversineMeters(a,b){
  const R=6371000,rad=Math.PI/180;
  const dLat=(b.lat-a.lat)*rad,dLon=(b.lon-a.lon)*rad;
  const s=Math.sin(dLat/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLon/2)**2;
  return 2*R*Math.asin(Math.min(1,Math.sqrt(s)));
}

function routeCumulativeKm(points){
  const cum=new Array(points.length).fill(0);
  for(let i=1;i<points.length;i++){
    cum[i]=cum[i-1]+routeHaversineMeters(points[i-1],points[i])/1000;
  }
  return cum;
}

function fatigueBucket(kmIntoRoute){
  if(!Number.isFinite(kmIntoRoute)||kmIntoRoute<25)return "Fresh";
  if(kmIntoRoute<75)return "Mid";
  return "Late";
}

function segmentEndPoint(s){
  if(Number.isFinite(s?.endLat)&&Number.isFinite(s?.endLon))return {lat:s.endLat,lon:s.endLon};
  if(Array.isArray(s?.path)&&s.path.length>=2){
    const last=s.path[s.path.length-1];
    if(Array.isArray(last)&&Number.isFinite(last[0])&&Number.isFinite(last[1]))
      return {lat:last[0],lon:last[1]};
  }
  return null;
}

function matchSegmentsToRoute(segments,points,options={}){
  if(!Array.isArray(points)||points.length<2)throw Error("Route needs at least 2 valid trackpoints.");
  const corridor=Number.isFinite(options.corridorMeters)?Math.max(10,Math.min(5000,options.corridorMeters)):250;
  const sort=options.sort==="opportunity"?"opportunity":"route";
  const targetMode=options.targetMode||"record";
  const recordType=options.recordType||"KOM";
  const kjPerKm=Number.isFinite(options.kjPerKm)&&options.kjPerKm>=0?options.kjPerKm:23;
  const windMph=Number.isFinite(options.windMph)&&options.windMph>0?options.windMph:0;
  const windFromDeg=options.windFrom!=null?(typeof compassToDegrees==="function"?compassToDegrees(options.windFrom):({N:0,NE:45,E:90,SE:135,S:180,SW:225,W:270,NW:315}[String(options.windFrom).toUpperCase()]??Number(options.windFrom))):null;
  const surfaceKey=options.surfaceOverride||"default";
  const surfaceCrrMap={smooth_tarmac:0.004,hardpack_gravel:0.0055,loose_gravel:0.008,rough_mud:0.011};
  const overrideCrr=surfaceCrrMap[surfaceKey]??null;
  const totalMassKg=Number.isFinite(options.totalMassKg)?options.totalMassKg:95;
  const cda=Number.isFinite(options.cda)?options.cda:0.35;
  const rho=Number.isFinite(options.rho)?options.rho:1.225;
  const penalty=[0,0.5,1].includes(options.penalty)?options.penalty:1;
  const swing=Number.isFinite(options.swing)?Math.min(100,Math.max(0,options.swing)):20;
  const durFn=typeof options.durabilityFn==="function"?options.durabilityFn
    :(typeof durabilityFactor==="function"?durabilityFactor
    :((dur,pkj)=>{
      if(!pkj||pkj<=0)return 1.0;
      const isShort=dur<=120;
      if(pkj<500)return 1.0;
      if(pkj<1000)return isShort?0.91:0.96;
      if(pkj<2000)return isShort?0.92:0.93;
      return isShort?0.78:0.80;
    }));
  const cumKm=routeCumulativeKm(points);
  const totalKm=cumKm[cumKm.length-1];
  const matches=[];

  for(let idx=0;idx<(segments||[]).length;idx++){
    const s=segments[idx];
    if(!s||!Number.isFinite(s.lat)||!Number.isFinite(s.lon))continue;
    let bestStartIdx=-1,bestStartDist=Infinity;
    for(let j=0;j<points.length;j++){
      const d=routeHaversineMeters({lat:s.lat,lon:s.lon},points[j]);
      if(d<bestStartDist){bestStartDist=d;bestStartIdx=j;}
    }
    if(bestStartDist>corridor)continue;

    const endPt=segmentEndPoint(s);
    let endDistM=null,directionChecked=false;
    if(endPt){
      directionChecked=true;
      let bestEndDist=Infinity;
      for(let j=bestStartIdx;j<points.length;j++){
        const d=routeHaversineMeters(endPt,points[j]);
        if(d<bestEndDist)bestEndDist=d;
      }
      if(bestEndDist>corridor)continue;
      endDistM=Math.round(bestEndDist);
    }

    const kmIntoRoute=Math.round(cumKm[bestStartIdx]*100)/100;
    const fatigue=fatigueBucket(kmIntoRoute);
    const ttScore=s.ttValue?.score??null;
    const targetLabel=targetMode==="top10"?"Top 10":(s.targetMode==="top10"?"Top 10":recordType);
    const interruptions=Number.isFinite(s.interruptionCount)?s.interruptionCount
      :(Number.isFinite(s.controls?.total)?s.controls.total:null);

    const estimatedPriorKj=Math.round(kmIntoRoute*kjPerKm);
    const durSec=Number.isFinite(s.durationSec)?s.durationSec:(Number.isFinite(s.kom)&&s.kom>1?s.kom-1:300);
    const modeled=durFn(durSec,estimatedPriorKj,options.durability);
    const dFactor=penalty===1?modeled:1-penalty*(1-modeled);
    const fatigueAdjustedWatts=s.available!=null?Math.round(s.available*dFactor):null;

    // Bearing from route track (start -> end or next point), or segment heading override
    const nextPt=points[Math.min(points.length-1,bestStartIdx+1)];
    const refEnd=endPt||(nextPt!==points[bestStartIdx]?nextPt:null);
    const calcBearing=(a,b)=>{
      if(!a||!b||!Number.isFinite(a.lat)||!Number.isFinite(a.lon)||!Number.isFinite(b.lat)||!Number.isFinite(b.lon))return null;
      const rad=Math.PI/180,dLon=(b.lon-a.lon)*rad,la1=a.lat*rad,la2=b.lat*rad;
      return ((Math.atan2(Math.sin(dLon)*Math.cos(la2),Math.cos(la1)*Math.sin(la2)-Math.sin(la1)*Math.cos(la2)*Math.cos(dLon))/rad)+360)%360;
    };
    const routeBearing=refEnd
      ?((typeof segmentBearingDeg==="function"?segmentBearingDeg:calcBearing)(points[bestStartIdx],refEnd))
      :(Number.isFinite(s.heading)?s.heading:null);
    const speedMs=Number.isFinite(s.speed)&&s.speed>0?s.speed:(Number.isFinite(s.km)&&durSec>0?(s.km*1000)/durSec:null);
    let windDeltaW=0,headwindMph=null,bearingMissingForWind=false;
    if(windMph>0&&speedMs!=null){
      if(routeBearing==null||!Number.isFinite(windFromDeg)){
        bearingMissingForWind=true;
      }else{
        headwindMph=windMph*Math.cos((windFromDeg-routeBearing)*Math.PI/180);
        const hwMs=headwindMph*0.44704;
        const stillAero=0.5*rho*cda*speedMs*speedMs;
        const windAero=0.5*rho*cda*Math.pow(speedMs+hwMs,2)*Math.sign(speedMs+hwMs);
        windDeltaW=Math.round(((windAero-stillAero)*speedMs)/0.97);
      }
    }
    const baseCrr=s.crr??(s.surface==="Road"?(options.roadCrr??0.005):(options.crr??0.0055));
    const surfaceDeltaW=(overrideCrr!=null&&speedMs!=null)?Math.round((totalMassKg*9.81*(overrideCrr-baseCrr)*speedMs)/0.97):0;

    const baseReqW=options.group&&s.assisted!=null?s.assisted:(s.solo??s.assisted??null);
    const reqW=baseReqW!=null?Math.max(0,baseReqW+windDeltaW+surfaceDeltaW):null;
    const capacityW=s.available>0?s.available*dFactor:null;
    const marginW=capacityW!=null&&reqW!=null?capacityW-reqW:null;
    const fatigueAdjustedReserve=marginW!=null?100*marginW/capacityW
      :(s.reserve!=null?100*(1-(1-s.reserve/100)/dFactor):null);
    const closeCall=marginW!=null&&Math.abs(marginW)<=swing;
    const worthTrying=Boolean(s.opportunityOverride||(fatigueAdjustedReserve!=null&&fatigueAdjustedReserve>=0)||ttScore>=70);
    const badges=[];
    if(closeCall)badges.push("Close call");
    if(estimatedPriorKj>=2000)badges.push("Deep fatigue");
    if((typeof s.source==="string"&&s.source.includes("Interrupted"))||s.interrupted===true)badges.push("Interrupted curve");
    if(bearingMissingForWind)badges.push("No bearing");
    if(Math.abs(windDeltaW)>=20)badges.push("High wind Δ");
    if(overrideCrr!=null&&Math.abs(surfaceDeltaW)>=10)badges.push("Surface Δ");

    const segId=(s.id_str??s.id??null)!=null?String(s.id_str??s.id):null;
    matches.push({
      index:s.i??idx,
      id:segId,
      name:s.name,
      km:s.km,
      kmIntoRoute,
      startDistM:Math.round(bestStartDist),
      endDistM,
      directionChecked,
      fatigue,
      estimatedPriorKj,
      durabilityFactor:dFactor,penalty,swing,marginW,closeCall,
      fatigueAdjustedWatts,
      fatigueAdjustedReserve,
      bearingDeg:routeBearing!=null?Math.round(routeBearing):null,
      headwindMph:headwindMph!=null?Math.round(headwindMph*10)/10:null,
      windDeltaW,
      surfaceOverride:overrideCrr!=null?surfaceKey:"default",
      surfaceDeltaW,
      badges,
      targetLabel,
      reserve:s.reserve??null,
      ttScore,
      interruptions,
      worthTrying,
      segment:s
    });
  }

  if(sort==="opportunity"){
    matches.sort((a,b)=>(Number(b.worthTrying)-Number(a.worthTrying))
      ||((b.reserve??-Infinity)-(a.reserve??-Infinity))
      ||((b.ttScore??-1)-(a.ttScore??-1))
      ||(a.kmIntoRoute-b.kmIntoRoute));
  }else{
    matches.sort((a,b)=>a.kmIntoRoute-b.kmIntoRoute||a.startDistM-b.startDistM);
  }
  return {totalKm:Math.round(totalKm*100)/100,corridorMeters:corridor,matches};
}

async function fetchRwgpsRoutePoints(input,fetchImpl=typeof fetch==="function"?fetch:null){
  const routeId=parseRwgpsRouteId(input);
  if(!fetchImpl)throw Error("Fetch API is unavailable. Download the GPX file from RideWithGPS and upload it below.");
  const urls=rwgpsFetchUrls(routeId);
  try{
    const res=await fetchImpl(urls.json);
    if(res.ok){
      const data=await res.json();
      return {routeId,source:"json",points:parseRwgpsTrack(data),name:data?.name||data?.route?.name||`RWGPS #${routeId}`};
    }
    if(res.status===401||res.status===403)
      throw Error(`Route #${routeId} is private or requires login (${res.status}). Download its GPX from RideWithGPS and upload it below.`);
    if(res.status===404)
      throw Error(`Route #${routeId} was not found (404). Check the URL or upload a GPX file.`);
  }catch(err){
    if(/private|not found/i.test(err?.message||""))throw err;
  }
  try{
    const res=await fetchImpl(urls.gpx);
    if(res.ok){
      const xml=await res.text();
      return {routeId,source:"gpx",points:parseGpxPoints(xml),name:`RWGPS #${routeId}`};
    }
    throw Error(`Could not fetch route #${routeId} (HTTP ${res.status}). Download its GPX file from RideWithGPS and upload it below.`);
  }catch(err){
    if(/Download its GPX/i.test(err?.message||""))throw err;
    throw Error(`Network or CORS blocked fetching RideWithGPS route #${routeId}. Download the GPX file from RideWithGPS and upload it offline below.`);
  }
}

function formatTargetSheet(routeName,result){
  const sum=summarizeRouteMatches(result.matches);
  const lines=[`${routeName||"Route"} · ${result.totalKm.toFixed(1)} km · ${result.matches.length} matched · ${sum.goCount} Go (≥0%) · ${sum.deepFatigueCount} Deep fatigue (corridor ${result.corridorMeters} m)`];
  for(const m of result.matches){
    const resStr=m.reserve==null?"—":`${m.reserve>=0?"+":""}${m.reserve.toFixed(1)}% -> ${m.fatigueAdjustedReserve>=0?"+":""}${m.fatigueAdjustedReserve.toFixed(1)}% (~${m.estimatedPriorKj} kJ)`;
    const deltas=[];
    if(m.marginW!=null)deltas.push(`${m.marginW.toFixed(1)} W margin (±${m.swing} W, ${100*m.penalty}% penalty applied)`);
    if(m.windDeltaW)deltas.push(`${m.windDeltaW>0?"+":""}${m.windDeltaW} W wind`);
    if(m.surfaceDeltaW)deltas.push(`${m.surfaceDeltaW>0?"+":""}${m.surfaceDeltaW} W surface`);
    const tagStr=m.badges?.length?` [${m.badges.join(", ")}]`:"";
    lines.push(`- ${m.kmIntoRoute.toFixed(1)} km (${m.fatigue}): ${m.name} (${(m.km??0).toFixed(2)} km, ${m.targetLabel}) | avail ${m.fatigueAdjustedWatts??"—"} W | ${resStr}${deltas.length?" | "+deltas.join(", "):""}${tagStr}`);
  }
  return lines.join("\n");
}


function csvCell(v){
  const s=v==null?"":String(v);
  return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
}

function formatTargetCsv(routeName,result){
  const header=[
    "route","km_into_route","fatigue_bucket","segment_name","segment_id",
    "distance_km","duration_sec","target","bearing_deg","surface",
    "wind_delta_w","surface_delta_w","fresh_reserve_pct","fatigued_reserve_pct",
    "estimated_prior_kj","fatigue_adjusted_w","go_gte_0","badges","margin_w","sensitivity_w","fatigue_penalty_pct","close_call"
  ];
  const lines=[header.join(",")];
  for(const m of (result&&Array.isArray(result.matches)?result.matches:[])){
    const seg=m.segment||{};
    const durSec=Number.isFinite(seg.durationSec)?seg.durationSec:(Number.isFinite(seg.kom)&&seg.kom>1?seg.kom-1:"");
    const row=[
      routeName||"Route",
      m.kmIntoRoute!=null?m.kmIntoRoute.toFixed(2):"",
      m.fatigue||"",
      m.name||"",
      m.id!=null?String(m.id):(seg.id_str??seg.id??""),
      m.km!=null?m.km.toFixed(2):"",
      durSec,
      m.targetLabel||"",
      m.bearingDeg!=null?m.bearingDeg:"",
      m.surfaceOverride&&m.surfaceOverride!=="default"?m.surfaceOverride:(seg.surface||""),
      m.windDeltaW??0,
      m.surfaceDeltaW??0,
      m.reserve!=null?m.reserve.toFixed(1):"",
      m.fatigueAdjustedReserve!=null?m.fatigueAdjustedReserve.toFixed(1):"",
      m.estimatedPriorKj??"",
      m.fatigueAdjustedWatts??"",
      (m.fatigueAdjustedReserve??m.reserve??null)!=null?(m.fatigueAdjustedReserve??m.reserve)>=0?"Go (≥0%)":"No":"",
      Array.isArray(m.badges)?m.badges.join("; "):"",
      m.marginW?.toFixed(2)??"",m.swing??"",m.penalty!=null?100*m.penalty:"",
      m.marginW!=null?(m.closeCall?"Yes":"No"):""
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\r\n");
}


const ROUTE_PREFS_KEY="gravel-route-prefs-v1";

function fahrenheitToCelsius(tempF){
  if(tempF==null||tempF==="")return null;
  const f=Number(tempF);
  if(!Number.isFinite(f))return null;
  return Math.round(((f-32)*5/9)*100)/100;
}

function filterAndSortMatches(matches,filter="all",sort="route"){
  const list=Array.isArray(matches)?matches.slice():[];
  const effReserve=m=>m?.fatigueAdjustedReserve??m?.reserve??null;
  let filtered=list;
  if(filter==="go"){
    filtered=list.filter(m=>{const r=effReserve(m);return r!=null&&r>=0;});
  }else if(filter==="close"){
    filtered=list.filter(m=>m.closeCall);
  }else if(filter==="clear"){
    filtered=list.filter(m=>m.marginW!=null&&m.marginW>m.swing);
  }else if(filter==="deep_fatigue"){
    filtered=list.filter(m=>(m?.estimatedPriorKj??0)>=2000);
  }
  if(sort==="reserve"){
    filtered.sort((a,b)=>{
      const ra=effReserve(a)??-Infinity,rb=effReserve(b)??-Infinity;
      return rb!==ra?rb-ra:(a.kmIntoRoute??0)-(b.kmIntoRoute??0);
    });
  }else if(sort==="opportunity"){
    filtered.sort((a,b)=>{
      const wa=a.worthTrying?1:0,wb=b.worthTrying?1:0;
      if(wb!==wa)return wb-wa;
      const ra=effReserve(a)??-Infinity,rb=effReserve(b)??-Infinity;
      return rb!==ra?rb-ra:(a.kmIntoRoute??0)-(b.kmIntoRoute??0);
    });
  }else{
    filtered.sort((a,b)=>(a.kmIntoRoute??0)-(b.kmIntoRoute??0));
  }
  return filtered;
}

function readRoutePrefs(storage=typeof localStorage!=="undefined"?localStorage:null){
  const defaults={kjPerKm:23,penalty:1,swing:20,windMph:0,windFrom:"N",surfaceOverride:"default",tempF:"",filter:"all",sort:"route"};
  if(!storage||typeof storage.getItem!=="function")return defaults;
  try{
    const raw=storage.getItem(ROUTE_PREFS_KEY);
    if(!raw)return defaults;
    const obj=JSON.parse(raw);
    if(!obj||typeof obj!=="object")return defaults;
    return {
      kjPerKm:Number.isFinite(Number(obj.kjPerKm))?Math.max(0,Math.min(80,Number(obj.kjPerKm))):defaults.kjPerKm,
      windMph:Number.isFinite(Number(obj.windMph))?Math.max(0,Math.min(60,Number(obj.windMph))):defaults.windMph,
      windFrom:["N","NE","E","SE","S","SW","W","NW"].includes(obj.windFrom)?obj.windFrom:defaults.windFrom,
      surfaceOverride:["default","smooth_tarmac","hardpack_gravel","loose_gravel","rough_mud"].includes(obj.surfaceOverride)?obj.surfaceOverride:defaults.surfaceOverride,
      tempF:(obj.tempF!==""&&obj.tempF!=null&&Number.isFinite(Number(obj.tempF)))?String(Number(obj.tempF)):"",
      penalty:[0,0.5,1].includes(obj.penalty)?obj.penalty:1,
      swing:Number.isFinite(obj.swing)?Math.min(100,Math.max(0,obj.swing)):20,
      filter:["all","go","close","clear","deep_fatigue"].includes(obj.filter)?obj.filter:defaults.filter,
      sort:["route","reserve","opportunity"].includes(obj.sort)?obj.sort:defaults.sort
    };
  }catch{
    return defaults;
  }
}

function saveRoutePrefs(prefs,storage=typeof localStorage!=="undefined"?localStorage:null){
  if(!storage||typeof storage.setItem!=="function")return false;
  try{
    storage.setItem(ROUTE_PREFS_KEY,JSON.stringify({
      kjPerKm:prefs.kjPerKm,penalty:prefs.penalty,swing:prefs.swing,
      windMph:prefs.windMph,
      windFrom:prefs.windFrom,
      surfaceOverride:prefs.surfaceOverride,
      tempF:prefs.tempF,
      filter:prefs.filter,
      sort:prefs.sort
    }));
    return true;
  }catch{
    return false;
  }
}


function summarizeRouteMatches(matches){
  const list=Array.isArray(matches)?matches:[];
  const effReserve=m=>m?.fatigueAdjustedReserve??m?.reserve??null;
  let goCount=0,deepFatigueCount=0,topReserve=null;
  for(const m of list){
    const r=effReserve(m);
    if(r!=null&&r>=0)goCount++;
    if((m?.estimatedPriorKj??0)>=2000)deepFatigueCount++;
    if(r!=null&&(!topReserve||r>topReserve.reserve)){
      topReserve={name:m.name,kmIntoRoute:m.kmIntoRoute??0,reserve:r};
    }
  }
  return {count:list.length,goCount,deepFatigueCount,topReserve};
}

function clearRoutePrefs(storage=typeof localStorage!=="undefined"?localStorage:null){
  if(storage&&typeof storage.removeItem==="function"){
    try{storage.removeItem(ROUTE_PREFS_KEY);}catch{}
  }
  return {kjPerKm:23,penalty:1,swing:20,windMph:0,windFrom:"N",surfaceOverride:"default",tempF:"",filter:"all",sort:"route"};
}

if(typeof module!=="undefined")module.exports={
  parseRwgpsRouteId,rwgpsFetchUrls,parseRwgpsTrack,parseGpxPoints,
  routeCumulativeKm,fatigueBucket,matchSegmentsToRoute,fetchRwgpsRoutePoints,formatTargetSheet,csvCell,formatTargetCsv,fahrenheitToCelsius,filterAndSortMatches,readRoutePrefs,saveRoutePrefs,clearRoutePrefs,summarizeRouteMatches,ROUTE_PREFS_KEY
};
