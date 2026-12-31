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

// Only the map viewport is sent to Overpass. Match the private trace locally.
function roadQuery(bounds,only){
  const box="("+bounds+");";
  const road='way["highway"]';
  const body=only?road+'["surface"~"^(gravel|fine_gravel|compacted|pebblestone)$"]'+box:
    "("+road+box+'node["highway"~"^(traffic_signals|stop)$"]'+box+
    'node["crossing"="traffic_signals"]'+box+'node["railway"~"^(crossing|level_crossing)$"]'+box+");";
  return "[out:json][timeout:20];"+body+"out body geom;";
}

function interruptionIndex(payload,ways){
  const cells=new Map(),junctions=new Map();
  const origin=ways[0].path[0],scale=111195*Math.cos(origin[0]*DEG);
  const grid=p=>[Math.floor((p[1]-origin[1])*scale/60),Math.floor((p[0]-origin[0])*111195/60)];
  function add(id,point,type){
    const k=grid(point).join(",");
    if(!cells.has(k))cells.set(k,[]);
    cells.get(k).push({id,point,type});
  }
  let topology=true;
  for(const n of payload.elements){
    if(n.type!=="node"||!Number.isSafeInteger(n.id)||!validPoint([n.lat,n.lon]))continue;
    const t=n.tags||{},put=type=>add(n.id,[n.lat,n.lon],type);
    if(t.highway==="traffic_signals"||t.crossing==="traffic_signals")put("Signal");
    if(t.highway==="stop")put("Stop sign");
    if(["crossing","level_crossing"].includes(t.railway))put("Rail crossing");
  }
  // Three distinct arms avoid counting mere way splits or grade-separated crossings.
  function linked(w){
    return Array.isArray(w.nodes)&&w.nodes.length===w.path.length&&w.nodes.every(Number.isSafeInteger);
  }
  for(const w of ways){
    if(!linked(w)){topology=false;continue;}
    if(!/^(trunk|primary|secondary|tertiary)(_link)?$/.test(w.tags.highway))continue;
    w.nodes.forEach((id,i)=>junctions.set(id,{point:w.path[i],arms:new Set()}));
  }
  for(const w of ways){
    if(!linked(w)||/^(footway|steps|pedestrian|construction|proposed|platform|corridor)$/.test(w.tags.highway))continue;
    w.nodes.forEach((id,i)=>{
      const j=junctions.get(id);
      if(!j)return;
      for(const neighbor of [w.nodes[i-1],w.nodes[i+1]])
        if(neighbor!=null&&neighbor!==id)j.arms.add(neighbor);
    });
  }
  for(const [id,j] of junctions)if(j.arms.size>=3)add(id,j.point,"Major junction");
  const box=payload.scout?.bounds;
  const bounded=Array.isArray(box)&&box.length===4&&box.every(Number.isFinite);
  function nearby(point){
    const [x,y]=grid(point),hits=[];
    for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
      const bucket=cells.get(i+","+j);
      if(bucket)for(const hit of bucket)hits.push(hit);
    }
    return hits;
  }
  return {nearby,topology,controls:payload.scout?.controls===true,
    contains:p=>bounded?p[0]>=box[0]&&p[0]<=box[2]&&p[1]>=box[1]&&p[1]<=box[3]:null};
}

function traceInterruptions(path,index){
  const events=[],dist=[0],points=[path[0]];
  let length=0;
  for(const b of path.slice(1)){
    const a=points.at(-1),d=leg(a,b);
    if(!d.m)continue;
    if(length+d.m>1500000)throw Error("Trace too long.");
    // Sample even long straight edges, including traces with very few vertices.
    const count=Math.ceil(d.m/10);
    for(let j=1;j<=count;j++){
      const t=j/count;
      points.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
      dist.push(length+t*d.m);
    }
    length+=d.m;
  }
  const recent=new Map();
  function note(event,quality){
    const last=recent.get(event.type);
    if(last && event.at-last.at<=25 && leg(event.point,last.point).m<=25){
      if(quality>last.quality+1e-6)Object.assign(last,event,{quality});
      return;
    }
    event.quality=quality;events.push(event);recent.set(event.type,event);
  }
  let before=0,after=0;
  for(let i=0;i<points.length;i++){
    const point=points[i],at=dist[i];
    if(index)for(const hit of index.nearby(point)){
      if(!i)continue;
      const a=points[i-1],d=leg(a,point),v=leg(a,hit.point);
      const t=Math.max(0,Math.min(1,(d.east*v.east+d.north*v.north)/(d.m*d.m)));
      const distance=Math.hypot(v.east-t*d.east,v.north-t*d.north);
      if(distance<=15)note({...hit,at:dist[i-1]+t*d.m},-distance);
    }
    while(before<i&&dist[before+1]<=at-20)before++;
    while(after<points.length-1&&dist[after]<at+20)after++;
    if(at-dist[before]<15||dist[after]-at<15)continue;
    const incoming=leg(points[before],point),outgoing=leg(point,points[after]);
    if(Math.min(incoming.m,outgoing.m)<10)continue;
    const angle=Math.abs((outgoing.bearing-incoming.bearing+540)%360-180);
    if(angle>=60)note({type:"Sharp turn",angle:Math.round(angle),point,at},angle);
  }
  const extent=!index?"none":index.contains(path[0])===null?"unknown":
    path.every(index.contains)?"inside":"outside";
  return {events:events.sort((a,b)=>a.at-b.at),extent,length};
}
if(typeof module!=="undefined")Object.assign(module.exports,{roadQuery,interruptionIndex,traceInterruptions});
