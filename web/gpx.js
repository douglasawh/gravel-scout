"use strict";
// Import one continuous effort. Never infer a direct link between separate tracks.
function gpxCandidate(xml,fileName){
  if(/<!DOCTYPE/i.test(xml))throw Error("GPX with a document type is unsupported.");
  const doc=new DOMParser().parseFromString(xml,"application/xml");
  if(doc.documentElement.localName!=="gpx" || doc.querySelector("parsererror"))throw Error("Invalid GPX file.");
  const runs=[...doc.getElementsByTagNameNS("*","trkseg"),...doc.getElementsByTagNameNS("*","rte")];
  if(runs.length!==1)throw Error("Select one continuous GPX track segment or route.");
  const run=runs[0],track=run.localName==="trkseg";
  const points=[...run.getElementsByTagNameNS("*",track?"trkpt":"rtept")];
  if(points.length<2||points.length>20000)throw Error("Choose a segment with 2–20,000 points.");
  function number(text){return text?.trim()?Number(text):NaN;}
  const path=points.map(p=>[number(p.getAttribute("lat")),number(p.getAttribute("lon"))]);
  if(!path.every(validPoint))throw Error("Invalid coordinates in GPX.");
  const elevation=p=>number(p.getElementsByTagNameNS("*","ele")[0]?.textContent);
  const gain=elevation(points.at(-1))-elevation(points[0]);
  let meters=0;
  for(let i=1;i<path.length;i++) meters+=leg(path[i-1],path[i]).m;
  if(meters<1||meters>1e6)throw Error("Check GPX length.");
  const elevations=points.map(elevation);
  const profile={};
  if(elevations.every(Number.isFinite)){
    let ascent=0,ramp=0,j=0;
    const dist=[0];
    for(let i=1;i<path.length;i++){
      dist.push(dist[i-1]+leg(path[i-1],path[i]).m);
      ascent+=Math.max(0,elevations[i]-elevations[i-1]);
      const start=dist[i]-250;
      if(start<0)continue;
      while(j+1<i&&dist[j+1]<=start)j++;
      const fraction=(start-dist[j])/(dist[j+1]-dist[j]);
      const baseline=elevations[j]+fraction*(elevations[j+1]-elevations[j]);
      ramp=Math.max(ramp,(elevations[i]-baseline)/2.5);
    }
    profile.gain=+ascent.toFixed(1);
    profile.ramp=+ramp.toFixed(2);
  }
  const name=(track?run.parentNode:run).getElementsByTagNameNS("*","name")[0]?.textContent?.trim();
  return {...profile,name:(name||fileName.replace(/\.gpx$/i,"")).slice(0,180),path,
    lat:path[0][0],lon:path[0][1],km:+(meters/1000).toFixed(3),surface:"Unknown",
    grade:Number.isFinite(gain)?+(100*gain/meters).toFixed(2):null};
}
