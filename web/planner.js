"use strict";
if(typeof module!=="undefined") var {leg,surfaceIndex,coverage}=require("./geo");

// Use only shared OSM node IDs for connections. Crossing lines and bridges are not junctions.
function network(ways){
  const nodes=new Map();
  for(const w of ways){
    const t=w.tags;
    if(!Array.isArray(w.nodes)||w.nodes.length!==w.path.length||!w.nodes.every(Number.isSafeInteger))continue;
    if(w.kind==="Restricted"||!["track","cycleway","residential","living_street","unclassified","tertiary","service","path"].includes(t.highway))continue;
    if(t.highway==="path"&&!["yes","designated","permissive"].includes(t.bicycle)) continue;
    if(t.service==="driveway"||t.service==="parking_aisle"||t.ford||t.area==="yes"||
      Object.keys(t).some(k=>k.includes("conditional")||k.startsWith("bicycle:")))continue;
    const direction=t["oneway:bicycle"]??t.oneway??(t.junction==="roundabout"?"yes":"no");
    if(!["yes","1","true","-1","no","0","false"].includes(direction))continue;
    for(let i=0;i<w.nodes.length;i++){
      const id=w.nodes[i],point=w.path[i];
      if(!nodes.has(id))nodes.set(id,{id,point,edges:[]});
      if(i===0)continue;
      const a=nodes.get(w.nodes[i-1]),b=nodes.get(id);
      const m=leg(a.point,b.point).m;
      if(direction!=="-1")a.edges.push({node:b,m});
      if(!["yes","true","1"].includes(direction))b.edges.push({node:a,m});
    }
  }
  return nodes;
}
function nearestNode(graph,point){
  let best=30,node=null;
  for(const n of graph.values()){
    const d=leg(n.point,point).m;
    if(d<best){best=d;node=n;}
  }
  return node;
}

// Dijkstra with a binary min-heap. Store one tree per segment finish.
function routesFrom(start,targets){
  const distance=new Map([[start,0]]),previous=new Map(),queue=[[0,start]],pending=new Set(targets);
  function push(entry){
    let i=queue.length;
    while(i>0){
      const parent=(i-1)>>1;
      if(queue[parent][0]<=entry[0])break;
      queue[i]=queue[parent];i=parent;
    }
    queue[i]=entry;
  }
  function pop(){
    const first=queue[0],last=queue.pop();
    if(queue.length){
      let i=0;
      while(2*i+1<queue.length){
        let j=2*i+1;
        if(j+1<queue.length && queue[j+1][0]<queue[j][0])j++;
        if(queue[j][0]>=last[0])break;
        queue[i]=queue[j];i=j;
      }
      queue[i]=last;
    }
    return first;
  }
  while(queue.length&&pending.size){
    const [cost,u]=pop();
    if(cost!==distance.get(u))continue;
    pending.delete(u);
    for(const {node,m} of u.edges){
      if(cost+m>=(distance.get(node)??Infinity))continue;
      distance.set(node,cost+m);previous.set(node,u);push([cost+m,node]);
    }
  }
  return targets.map(target=>{
    if(!distance.has(target))return null;
    const path=[];
    for(let u=target;u;u=previous.get(u))path.push(u.point);
    return {path:path.reverse(),m:distance.get(target)};
  });
}

// Exact open tour over chosen attempts. Never reverse an attempt to shorten a transfer.
function planAttempts(segments,ways,loop=false){
  if(!segments.length||segments.length>8)throw Error("Choose one to eight traced segments.");
  const graph=network(ways);
  if(!graph.size)throw Error("Load roads with node IDs and geometry (out body geom).");
  const starts=[],ends=[];
  const matcher=surfaceIndex(ways,ways[0].path[0]);
  for(const s of segments){
    if(!s.path)throw Error("A trace is required for "+s.name);
    if(coverage(s.path,matcher).share.Restricted)throw Error("Possible restricted access on "+s.name);
    const a=nearestNode(graph,s.path[0]),b=nearestNode(graph,s.path.at(-1));
    if(!a||!b)throw Error("No eligible road node within 30 m of both endpoints for "+s.name+". Check map coverage.");
    starts.push(a);ends.push(b);
  }
  const matrix=ends.map(end=>routesFrom(end,starts));
  let shortest=Infinity,order=null;
  function visit(indices,cost){
    if(cost>=shortest)return;
    const last=indices.at(-1);
    if(indices.length===segments.length){
      const total=cost+(loop?(matrix[last][0]?.m??Infinity):0);
      if(total<shortest){shortest=total;order=indices;}
      return;
    }
    for(let i=1;i<segments.length;i++){
      const next=matrix[last][i];
      if(next&&!indices.includes(i))visit([...indices,i],cost+next.m);
    }
  }
  visit([0],0);
  if(!order)throw Error("No connected itinerary. Load a wider road network or change the selection.");
  const parts=[];
  order.forEach((n,i)=>{
    const s=segments[n];
    parts.push({name:s.name,attempt:true,path:s.path,m:1000*s.km});
    const next=order[i+1]??(loop?0:null);
    if(next!=null)parts.push({name:"Transfer",...matrix[n][next]});
  });
  return {parts,transfer:shortest,total:parts.reduce((n,p)=>n+p.m,0)};
}

function routeGPX(plan){
  const xml=s=>s.replace(/[\u0000-\u001f]/g," ").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  const fields=p=>'lat="'+p[0]+'" lon="'+p[1]+'"';
  const pins=plan.parts.filter(p=>p.attempt).map((p,i)=>'<wpt '+fields(p.path[0])+'><name>'+(i+1)+'. '+xml(p.name)+'</name></wpt>');
  const tracks=plan.parts.filter(p=>p.path.length>1).map(p=>'<trkseg>'+p.path.map(q=>'<trkpt '+fields(q)+'/>').join("")+'</trkseg>');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Gravel Scout" xmlns="http://www.topografix.com/GPX/1/1">'+
    '<metadata><desc>Planning draft. Map data © OpenStreetMap contributors, ODbL. Verify access and connections.</desc><link href="https://www.openstreetmap.org/copyright"/></metadata>'+
    pins.join("")+'<trk><name>Gravel Scout draft</name>'+tracks.join("")+'</trk></gpx>';
}
if(typeof module!=="undefined")module.exports={network,nearestNode,routesFrom,planAttempts,routeGPX};
