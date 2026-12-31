"use strict";
// Geometry is always [latitude, longitude], including imported Strava traces.
const DEG = Math.PI/180;
function leg(a,b) {
  const east = (b[1]-a[1])*111195*Math.cos((a[0]+b[0])*DEG/2);
  const north = (b[0]-a[0])*111195;
  return {east,north,m:Math.hypot(east,north),bearing:(Math.atan2(east,north)/DEG+360)%360};
}

function decodeLine(encoded) {
  if(typeof encoded!=="string" || encoded.length>150000) throw Error("Invalid encoded path.");
  const path=[];
  let pos=0,lat=0,lon=0;
  function delta(){
    let n=0,shift=0,b;
    do {
      if(pos>=encoded.length || shift>25) throw Error("Truncated or invalid encoded path.");
      b=encoded.charCodeAt(pos++)-63;
      if(b<0 || b>63) throw Error("Invalid path character.");
      n+=(b&31)*2**shift;
      shift+=5;
    } while(b>=32);
    return n%2 ? -(n+1)/2 : n/2;
  }
  while(pos<encoded.length){
    lat+=delta();lon+=delta();
    path.push([lat/1e5,lon/1e5]);
  }
  return path;
}

function validPoint(a){
  return Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)&&Math.abs(a[0])<=90&&Math.abs(a[1])<=180;
}
function traceOf(s){
  if(s.path!=null) return s.path;
  if(s.points) return decodeLine(s.points);
  return [[s.lat,s.lon]];
}
function checkedTrace(s){
  const path=traceOf(s);
  if(!Array.isArray(path)||path.length<2||path.length>20000||!path.every(validPoint)||
     leg([s.lat,s.lon],path[0]).m>250) throw Error("Check the path and its start coordinates.");
  return path;
}
function roadKind(tags){
  const access=tags.bicycle || tags.vehicle || tags.access;
  if(["no","private","customers","permit","use_sidepath","dismount","destination"].includes(access)
     || ["motorway","motorway_link","construction","proposed","steps"].includes(tags.highway)
     || tags.motorroad==="yes") return "Restricted";
  if(["gravel","fine_gravel","pebblestone","compacted"].includes(tags.surface)) return "Gravel";
  if(["asphalt","concrete","paved","concrete:plates","paving_stones"].includes(tags.surface)) return "Road";
  if(["unpaved","dirt","earth","sand","grass","ground","mud","rock"].includes(tags.surface)) return "Other";
  return "Unknown";
}

function readWays(payload){
  if(payload?.remark || !Array.isArray(payload?.elements)) throw Error("Incomplete Overpass data. Try a smaller area.");
  return payload.elements.filter(w=>w.type==="way" && w.tags?.highway && Array.isArray(w.geometry))
    .map(w=>({id:w.id,nodes:w.nodes,tags:w.tags,kind:roadKind(w.tags),name:w.tags.name||w.tags.highway,
      surface:w.tags.surface||"unspecified",path:w.geometry.map(p=>[p?.lat,p?.lon])}))
    .filter(w=>Number.isSafeInteger(w.id)&&w.path.length>1&&w.path.every(validPoint));
}

// Index nearby line pieces in a local metric grid. Never infer a whole route from a start pin.
function surfaceIndex(ways,origin){
  const xy=p=>{const a=leg(origin,p);return [a.east,a.north];};
  const cells=new Map(), cell=x=>Math.floor(x/60);
  let entries=0;
  for(const way of ways){
    let [x,y]=xy(way.path[0]);
    for(const point of way.path.slice(1)){
      const [u,v]=xy(point),dx=u-x,dy=v-y,len=Math.hypot(dx,dy);
      if(len>0 && len<20000){
        const edge={x,y,dx,dy,len,kind:way.kind};
        for(let i=cell(Math.min(x,u)-18);i<=cell(Math.max(x,u)+18);i++)
          for(let j=cell(Math.min(y,v)-18);j<=cell(Math.max(y,v)+18);j++){
            if(++entries>750000) throw Error("Road dataset too large. Select a smaller area.");
            const key=i+","+j;
            if(!cells.has(key)) cells.set(key,[]);
            cells.get(key).push(edge);
          }
      }
      x=u;y=v;
    }
  }
  return (point,direction)=>{
    const [x,y]=xy(point);
    const distance=new Map();
    for(const e of cells.get(cell(x)+","+cell(y))||[]){
      // Reject crossing roads whose orientation differs by more than 35 degrees.
      if(Math.abs(e.dx*direction.east+e.dy*direction.north)<0.819*e.len*direction.m) continue;
      const t=Math.min(1,Math.max(0,((x-e.x)*e.dx+(y-e.y)*e.dy)/(e.len*e.len)));
      const d=Math.hypot(x-e.x-e.dx*t,y-e.y-e.dy*t);
      if(d<=18) distance.set(e.kind,Math.min(d,distance.get(e.kind)??Infinity));
    }
    const nearest=[...distance].sort((a,b)=>a[1]-b[1]);
    if(!nearest.length) return "Unmatched";
    if(nearest[1] && nearest[1][1]-nearest[0][1]<4)
      return nearest.some(([k])=>k==="Restricted")?"Restricted":"Ambiguous";
    return nearest[0][0];
  };
}
function coverage(path,match){
  const totals={};
  let length=0;
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],d=leg(a,b);
    if(!d.m) continue;
    length+=d.m;
    if(length>1500000) throw Error("Trace too long.");
    const count=Math.ceil(d.m/25);
    for(let j=0;j<count;j++){
      const f=(j+.5)/count;
      const kind=match([a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f],d);
      totals[kind]=(totals[kind]||0)+d.m/count;
    }
  }
  const share=Object.fromEntries(Object.entries(totals).map(([k,m])=>[k,m/length]));
  const suggestion=share.Restricted ? null : ["Road","Gravel"].find(k=>share[k]>=0.85)||null;
  return {share,suggestion,length};
}

if(typeof module!=="undefined") module.exports={leg,traceOf,decodeLine,validPoint,checkedTrace,roadKind,readWays,surfaceIndex,coverage};

function gravelRoads(ways){
  return ways.filter(w=>w.kind==="Gravel"&&w.path.length<=20000).map(w=>{
    let meters=0;
    for(let i=1;i<w.path.length;i++)meters+=leg(w.path[i-1],w.path[i]).m;
    const direct=leg(w.path[0],w.path.at(-1));
    return {way:w,km:meters/1000,bearing:direct.bearing,straightness:meters?direct.m/meters:0};
  }).filter(entry=>entry.km>=.001);
}
function allowedDirections(tags){
  const rule=tags["oneway:bicycle"]??tags.oneway??(tags.junction==="roundabout"?"yes":"no");
  if(Object.keys(tags).some(k=>k.includes("conditional")||k.startsWith("bicycle:")))return [];
  if(rule==="-1")return [-1];
  if(["1","yes","true"].includes(rule))return [1];
  return ["0","no","false"].includes(rule)?[1,-1]:[];
}
if(typeof module!=="undefined")Object.assign(module.exports,{gravelRoads,allowedDirections});
