"use strict";
// Regional planning lines only. For finer filtering load the actual drive as GPX.
const duluthLine=[[44.986,-93.276],[45.08,-93.18],[45.25,-93.05],[45.39,-92.99],
  [45.73,-92.99],[45.83,-92.99],[46.01,-92.95],[46.46,-92.75],[46.67,-92.47],[46.73,-92.22],[46.786,-92.1]];
const shoreLine=duluthLine.concat([[46.84,-92.02],[46.89,-91.82],[47.02,-91.67],[47.14,-91.47],
  [47.29,-91.27],[47.47,-91.12],[47.58,-90.83],[47.66,-90.61],[47.75,-90.33],[47.81,-90.05],[47.97,-89.69],[48,-89.58]]);

function tripGap(lat,lon,path){
  // Project onto finite line segments in local kilometers.
  const scale=111.195*Math.cos(lat*Math.PI/180);
  let closest=Infinity,x=(path[0][1]-lon)*scale,y=(path[0][0]-lat)*111.195;
  for(let i=1;i<path.length;i++){
    const u=(path[i][1]-lon)*scale,v=(path[i][0]-lat)*111.195;
    const dx=u-x,dy=v-y;
    const t=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
    closest=Math.min(closest,(x+t*dx)**2+(y+t*dy)**2);
    x=u;y=v;
  }
  return Math.sqrt(closest);
}
function checkedRecords(rows){
  if(!Array.isArray(rows)||rows.length>5000)throw Error("Check record list.");
  return rows.map(r=>{
    if(!r||typeof r.name!=="string"||!r.name.trim()||r.name.length>180||
      !Number.isFinite(r.km)||r.km<=0||r.km>1500||!Number.isInteger(r.seconds)||r.seconds<1||r.seconds>604800||
      !Number.isFinite(r.elev)||r.elev<0||r.elev>50000||typeof r.date!=="string"||
      !/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!Number.isFinite(Date.parse(r.date))||
      new Date(r.date).toISOString().slice(0,10)!==r.date)throw Error("Invalid record entry.");
    const {name,km,seconds,elev,date}=r;
    return {name,km,seconds,elev,date};
  });
}
function recordIndex(rows){
  const index=new Map();
  const key=name=>name.trim().toLowerCase().replace(/\s+/g," ");
  for(const r of rows){
    const k=key(r.name);
    if(!index.has(k))index.set(k,[]);
    index.get(k).push(r);
  }
  return s=>{
    const hits=index.get(key(s.name))?.filter(r=>Math.abs(r.km-s.km)<=.010001);
    return hits?.length===1?hits[0]:null;
  };
}
if(typeof module!=="undefined")module.exports={tripGap,duluthLine,shoreLine,checkedRecords,recordIndex};

const northLoop={name:"North Loop",lat:44.986,lon:-93.276};
function checkedPlaces(places){
  if(!Array.isArray(places)||places.length>100)throw Error("Use up to 100 saved starts.");
  return places.map(place=>{
    if(!place||typeof place.name!=="string"||!place.name.trim()||place.name.length>120||
       !Number.isFinite(place.lat)||Math.abs(place.lat)>85||!Number.isFinite(place.lon)||Math.abs(place.lon)>180)
      throw Error("Check the location name, latitude and longitude.");
    return {name:place.name.trim(),lat:place.lat,lon:place.lon};
  });
}
if(typeof module!=="undefined")Object.assign(module.exports,{northLoop,checkedPlaces});
