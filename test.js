const assert = require("node:assert/strict");
const {estimate,capacity,defaults:starter,starterRider,validate,offset} = require("./web/model");
// Exercise the legacy profile format as well as new installations.
const defaults={mass:75,draft:22,custom:false,bikes:starter.bikes,active:0,
  watts:[1050,900,720,590,480,370,340,310,285,250,220,195,175]};
const s = validate({km:1,grade:0,lat:44.986,lon:-93.276,kom:101,surface:"Gravel",name:"Test"});
assert.equal(offset(s.lat,s.lon).dist,0);
assert.ok(Math.abs(offset(45.986,s.lon).dist-111.2)<0.1);
assert.equal(capacity(5,defaults.watts),900);
assert.equal(capacity(21600,defaults.watts),175);
assert.equal(capacity(21601,defaults.watts),null);
assert.equal(capacity(Math.sqrt(15*5),defaults.watts),810);
const {pullPlan,pairDefaults,powerSource}=require("./web/model");
const openPair={...defaults,pair:{...pairDefaults,minMinutes:0}};
const solo=estimate(s,defaults,false), group=estimate(s,openPair,true);
assert.equal(solo.assisted,null);
assert.equal(estimate(s,defaults,true).reserve,null);
assert.equal(pullPlan(60).lead,40);
assert.equal(pullPlan(60,{...pairDefaults,approach:200}).lead,60);
const crossoverPlan={...pairDefaults,approach:180};
assert.equal(pullPlan(60,crossoverPlan).before,20);
assert.ok(Math.abs(pullPlan(60,crossoverPlan).lead-53.33333333)<1e-6);
const pairSegment={...s,km:60,kom:7201};
const earlyPair=estimate(pairSegment,defaults,true);
const latePair=estimate(pairSegment,{...defaults,pair:crossoverPlan},true);
assert.equal(latePair.solo,earlyPair.solo);
assert.ok(earlyPair.assisted<latePair.assisted && latePair.assisted<latePair.solo);
assert.equal(estimate(pairSegment,{...defaults,pair:{...pairDefaults,early:100}},true).assisted,earlyPair.solo);
const following=estimate(pairSegment,{...defaults,pair:{...pairDefaults,early:0}},true);
assert.ok(Math.abs(earlyPair.assisted-(following.assisted*.6+earlyPair.solo*.4))<1e-8);
assert.equal(pairDefaults.minMinutes,30);
assert.equal(estimate({...pairSegment,kom:1799},defaults,false).plan,null);
assert.ok(estimate({...pairSegment,kom:1800},defaults,false).plan);
assert.equal(solo.speed,10);
assert.equal(Math.round(solo.solo),306);
assert.ok(group.reserve>solo.reserve);
assert.equal(estimate(s,{...openPair,draft:0},true).reserve,solo.reserve);
assert.ok(estimate({...s,grade:1},openPair,true).assisted>group.assisted);
assert.ok(estimate({...s,surface:"Road"},openPair,true).assisted<group.assisted);
for (const change of [{kom:null},{kom:24000},{surface:"Unknown"},{grade:-20}])
  assert.equal(estimate({...s,...change},defaults,false).reserve,null);
for (const change of [{km:0},{kom:1},{id:"<b>"},{grade:NaN},{lon:181}])
  assert.throws(()=>validate({...s,...change}));
console.log("Ranking and validation checks passed");
const geo = require("./web/geo");
const encoded="_p~iF~ps|U_ulLnnqC_mqNvxq`@";
assert.deepEqual(geo.decodeLine(encoded),[[38.5,-120.2],[40.7,-120.95],[43.252,-126.453]]);
assert.throws(()=>geo.decodeLine("_"));
assert.throws(()=>validate({...s,path:[[45,-95],[0,1]]}));
const path=[[45,-93],[45.01,-93]];
const match=ways=>geo.coverage(path,geo.surfaceIndex(ways,path[0]));
const gravel={kind:"Gravel",path};
assert.equal(match([gravel]).suggestion,"Gravel");
assert.ok(match([gravel,{...gravel,kind:"Road"}]).share.Ambiguous>.999);
assert.ok(match([{kind:"Road",path:[[45.005,-93.01],[45.005,-92.99]]}]).share.Unmatched>.999);
assert.equal(match([{...gravel,path:[path[0],[45.004,-93]]}]).suggestion,null);
assert.equal(match([{...gravel,kind:"Restricted"}]).suggestion,null);
assert.equal(geo.roadKind({surface:"unpaved"}),"Other");
assert.equal(geo.roadKind({surface:"gravel",access:"private"}),"Restricted");
assert.equal(geo.roadKind({surface:"fine_gravel"}),"Gravel");
console.log("OSM matching and path checks passed");
const {forecastHours}=require("./web/wind");
const west={speed:18,from:270};
const withHeading=h=>estimate({...s,heading:h},defaults,false,west);
assert.ok(withHeading(90).solo<solo.solo);
assert.ok(withHeading(270).solo>solo.solo);
assert.ok(withHeading(0).solo>solo.solo);
assert.equal(estimate(s,defaults,true,west).reserve,null);
assert.ok(estimate({...s,path:[[45,-93],[45,-92.99],[45,-93]]},defaults,false,west).solo>solo.solo);
const times=Array.from({length:30},(_,i)=>3600*i);
const hourly={time:times,wind_speed_10m:times.map(()=>5),wind_direction_10m:times.map(()=>270),precipitation:times.map(()=>1)};
assert.equal(forecastHours({hourly},24*3600000)[0].rain,24);
assert.throws(()=>forecastHours({hourly},99*3600000));
console.log("Wind and weather checks passed");
const {network,planAttempts,routeGPX,routesFrom}=require("./web/planner");
const lane=Array.from({length:7},(_,i)=>[45,-93+i*.001]);
const way={path:lane,nodes:[1,2,3,4,5,6,7],tags:{highway:"track"},kind:"Gravel"};
const picks=[0,4,2].map(i=>({name:"A&B "+i,path:lane.slice(i,i+2),km:.08}));
const tour=planAttempts(picks,[way]);
assert.deepEqual(tour.parts.filter(p=>p.attempt).map(p=>p.name),["A&B 0","A&B 2","A&B 4"]);
assert.ok(tour.transfer>150&&tour.transfer<160);
assert.ok(routeGPX(tour).includes("A&amp;B"));
assert.ok(planAttempts(picks,[way],true).transfer>tour.transfer);
const directed={...way,tags:{...way.tags,oneway:"yes"}};
assert.throws(()=>planAttempts(picks,[directed],true),/connected/);
assert.throws(()=>planAttempts(picks,[{...way,kind:"Restricted"}]));
const crossing=network([way,{...way,nodes:[10,11,12,13,14,15,16]}]);
assert.equal(routesFrom(crossing.get(1),[crossing.get(11)])[0],null);
console.log("Route planning checks passed");
const {completeWindow,effortWind}=require("./web/wind");
const schedule=[{...west,ms:0,gust:19},{speed:18,from:90,ms:3600000,gust:25}];
assert.equal(completeWindow(schedule,0,7200,{gust:20}),null);
assert.equal(completeWindow(schedule,0,3600,{gust:20}).length,1);
assert.equal(completeWindow(schedule,1,3601),null);
assert.equal(completeWindow(schedule,0,3600,{rain:10}),null);
const long={...s,heading:90,km:72,kom:7201};
assert.equal(effortWind(long,10,schedule).head,0);
assert.equal(effortWind(long,10,schedule).pressure,125);
assert.equal(effortWind({...long,path:[[45,-93],[45,-92.9],[45,-93]]},10,schedule).pressure,25);
console.log("Multi-hour forecast checks passed");
const {finishTime,sensitivity,rankCSV}=require("./web/analysis");
const time=finishTime(s,defaults,false);
assert.ok(time>1&&time<101);
assert.ok(estimate({...s,kom:time+1},defaults,false).reserve>=0);
assert.ok(estimate({...s,kom:time},defaults,false).reserve<0);
const scenarios=sensitivity(s,defaults);
assert.ok(scenarios[0].soloTime<scenarios[2].soloTime);
assert.equal(scenarios[1].groupTime,null);
assert.ok(finishTime(pairSegment,defaults,true)<finishTime(pairSegment,defaults,false));
const near={...s,km:25,kom:3600};
const pairTime=finishTime(near,defaults,true);
assert.ok(pairTime>0&&pairTime<3600);
assert.ok(rankCSV([latePair],{}).includes('"53.33"'));
assert.ok(rankCSV([{...solo,name:'=FUN("x")'}],{}).includes("'=FUN("));
console.log("Sensitivity and ranking export checks passed");
const {checkedBackup}=require("./web/storage");
const backup={profile:defaults,segments:[s]};
assert.deepEqual(checkedBackup(backup),backup);
assert.throws(()=>checkedBackup({...backup,profile:{...defaults,draft:120}}));
assert.throws(()=>checkedBackup({...backup,segments:[{...s,id:1},{...s,id:"1"}]}));
assert.throws(()=>checkedBackup({...backup,segments:[{...s,path:[[91,10],[0,1]]}]}));
const labeled={...defaults,seconds:[60,3600,7200],watts:[450,240,190],
  sources:["Observed","Estimated","Interrupted"],bikes:[{...defaults.bikes[0],hoods:.39,drops:.32}]};
assert.deepEqual(checkedBackup({profile:labeled,segments:[]}).profile,labeled);
assert.equal(powerSource(60,labeled),"Observed");
assert.equal(powerSource(7200,labeled),"Interrupted");
assert.equal(powerSource(5400,labeled),"Interpolated · Estimated / Interrupted");
assert.throws(()=>checkedBackup({profile:{...labeled,bikes:[{...labeled.bikes[0],drops:-1}]},segments:[]}));
console.log("Private backup validation passed");
// Classic browser scripts share a global lexical namespace even when Node modules do not.
const fs=require("node:fs"),vm=require("node:vm");
const context=vm.createContext({});
for(const [,file] of fs.readFileSync("web/index.html","utf8").matchAll(/<script src="([^"]+)"/g)){
  if(["app.js","weather.js","map.js","details.js","curve.js"].includes(file))continue;
  vm.runInContext(fs.readFileSync("web/"+file,"utf8"),context,{filename:file});
}
console.log("Shared browser script checks passed");
assert.deepEqual(geo.allowedDirections({oneway:"-1"}),[-1]);
assert.deepEqual(geo.allowedDirections({oneway:"yes","oneway:bicycle":"no"}),[1,-1]);
assert.deepEqual(geo.allowedDirections({"access:conditional":"yes @ summer"}),[]);
assert.equal(geo.gravelRoads([gravel,{...gravel,kind:"Restricted"}]).length,1);
console.log("Gravel discovery checks passed");
const {filterRows,parseTime,parseId}=require("./web/targets");
assert.equal(parseTime("3:04:12"),11052);
assert.equal(parseTime("35:02"),2102);
assert.equal(parseTime("35"),35);
assert.throws(()=>parseTime("1:62"));
assert.equal(parseId("https://www.strava.com/segments/123?x=y"),"123");
const options={query:"",status:"Active",sort:"Least riders",requirement:"All"};
assert.equal(filterRows([{status:"Held"},{athletes:18},{athletes:2}],options)[0].athletes,2);
assert.equal(filterRows([{solo:300,assisted:251,available:260}],{...options,requirement:"Needs group"}).length,1);
console.log("Target filtering and entry checks passed");
const {terrainTag,segmentIds}=require("./web/targets");
assert.equal(terrainTag({km:3,grade:0,gain:60}),"Outside limits");
assert.equal(terrainTag({km:3,grade:0,gain:12,ramp:4}),"Outside limits");
assert.equal(terrainTag({km:2,grade:2,athletes:25}),"Small field");
assert.equal(terrainTag({km:2,grade:2,athletes:26}),"Outside limits");
assert.equal(terrainTag({km:2,grade:-3}),"Outside limits");
assert.deepEqual(segmentIds("https://www.strava.com/segments/12?x=a\n12\n/segments/25\n/athletes/123/segments/leader"),["12","25"]);
const customProfile={...defaults,seconds:[5,12,20,300],watts:[990,840,740,300]};
assert.equal(capacity(12,customProfile.watts,customProfile.seconds),840);
assert.equal(estimate({...s,kom:21},customProfile,false).available,740);
assert.equal(estimate({...s,kom:302},customProfile,false).reserve,null);
assert.equal(estimate({...s,kom:5},customProfile,false).reserve,null);
assert.deepEqual(checkedBackup({profile:customProfile,segments:[]}).profile.seconds,customProfile.seconds);
assert.throws(()=>checkedBackup({profile:{...customProfile,seconds:[1,2,2,3]},segments:[]}));
const endurance=checkedBackup({profile:{...defaults,seconds:[5,18000,21600,28800],watts:[950,180,180,160]},segments:[]}).profile;
assert.equal(estimate({...s,kom:28801},endurance,false).available,160);
assert.equal(estimate({...s,kom:28802},endurance,false).reserve,null);
assert.equal(capacity(19500,endurance.watts,endurance.seconds),180);

const {tripGap,duluthLine,shoreLine,checkedRecords,recordIndex,checkedPlaces}=require("./web/trips");
assert.ok(tripGap(47.75,-90.33,shoreLine)<.1);
assert.ok(tripGap(47.75,-90.33,duluthLine)>100);
assert.ok(tripGap(46,-95.8,shoreLine)>150);
assert.ok(tripGap(45.5,-93,[[45,-93],[45,-93],[46,-93]])<.001);
assert.ok(tripGap(46.5,-93,[[45,-93],[46,-93]])>55);
const travelStart={lat:40,lon:-104,name:"Trailhead"};
assert.equal(estimate({...s,...travelStart},{...defaults,origin:travelStart},false).dist,0);
assert.throws(()=>checkedPlaces([{...travelStart,lat:95}]));
assert.throws(()=>checkedBackup({...backup,places:[travelStart],base:2}));
const record={name:"Test",km:1.01,elev:4,date:"2024-02-29",seconds:99};
assert.throws(()=>checkedRecords([{...record,date:"2023-02-29"}]));
assert.equal(recordIndex([record])({...s,name:"  TEST "}),record);
assert.equal(recordIndex([record])({...s,km:.95}),null);
assert.equal(recordIndex([record,record])(s),null);
const kitBackup={...backup,base:1,places:[travelStart],records:[record]};
assert.deepEqual(checkedBackup(kitBackup),kitBackup);
const tireBike={...defaults.bikes[0],tires:{model:"Example",width:35,tubeless:true,front:null,rear:32}};
assert.deepEqual(checkedBackup({...backup,profile:{...defaults,bikes:[tireBike]}}).profile.bikes[0],tireBike);
assert.equal(validate({...s,texture:"Smooth"}).texture,"Smooth");
assert.equal(validate({...s,texture:"Smooth",surface:"Road"}).texture,undefined);
console.log("Travel, private records and tire checks passed");

const {cpPower,frcEstimate}=require("./web/model");
const cp={mftp:250,frcKj:20,pmax:950,tteSeconds:2700};
assert.equal(cpPower(5,cp).watts,950);
assert.equal(cpPower(5,cp).beyondTTE,false);
assert.ok(Math.abs(cpPower(120,cp).watts-(250+20000/120))<1e-6);
assert.equal(cpPower(3600,cp).beyondTTE,true);
assert.equal(frcEstimate(200,300,cp).usedKj,0);
assert.equal(frcEstimate(200,300,cp).overMftp,false);
assert.ok(Math.abs(frcEstimate(380,120,cp).usedKj-15.6)<1e-6);
assert.ok(Math.abs(frcEstimate(380,120,cp).pct-100*15.6/20)<1e-6);
assert.deepEqual(checkedBackup({profile:{...defaults,cp},segments:[]}).profile.cp,cp);
assert.throws(()=>checkedBackup({profile:{...defaults,cp:{mftp:250,frcKj:-1}},segments:[]}));
assert.throws(()=>checkedBackup({profile:{...defaults,cp:{mftp:250,frcKj:20,tteSeconds:10}},segments:[]}));
console.log("CP / FRC model checks passed");

const {parseExcludeTerms,isExcludedSegment}=require("./web/targets");
const terms=parseExcludeTerms("summit ave, Minnehaha Pkwy, victory memorial, summit ave");
assert.deepEqual(terms,["summit ave","minnehaha pkwy","victory memorial"]);
assert.equal(isExcludedSegment({name:"Summit Ave Hill"},terms),true);
assert.equal(isExcludedSegment({name:"Quiet Loop",notes:"connects to Minnehaha Pkwy"},terms),true);
assert.equal(isExcludedSegment({name:"Northfield Gravel Straight"},terms),false);
const mix=[
  {name:"Summit Ave",athletes:800},
  {name:"Busy Flat Road",athletes:120},
  {name:"Quiet Country Road",athletes:18},
  {name:"Unchecked Gravel Road"}
];
assert.deepEqual(
  filterRows(mix,{query:"",status:"All",requirement:"All",sort:"Reserve",exclude:"summit ave",maxAthletes:25}).map(r=>r.name),
  ["Quiet Country Road","Unchecked Gravel Road"]
);
console.log("Exclusion and competition cap checks passed");

const {japanBases,japanSampleRuns,formatPace,gradeAdjustedPace,estimateRun}=require("./web/running");
assert.equal(japanBases.length,4);
for(const b of japanBases){
  assert.ok(b.lat>34&&b.lat<36&&b.lon>135&&b.lon<140,"Expected Japan coordinates for "+b.name);
}
for(const r of japanSampleRuns){
  const validated=validate(r);
  assert.equal(validated.id,null);
  assert.equal(validated.kom,null);
  assert.equal(r.sample,true);
  const nearest=Math.min(...japanBases.map(b=>offset(r.lat,r.lon,b).dist));
  assert.ok(nearest<10,"Sample run "+r.name+" should be within 10 km of a Japan area (got "+nearest.toFixed(2)+" km)");
}
assert.equal(formatPace(300,"km"),"5:00 /km");
assert.equal(formatPace(300,"mi"),"8:03 /mi");
assert.equal(formatPace(0,"km"),"—");
assert.ok(gradeAdjustedPace(300,2)<300);
assert.ok(gradeAdjustedPace(300,-2)>300);
assert.equal(gradeAdjustedPace(300,0),300);
assert.equal(estimateRun(japanSampleRuns[0],japanBases[0],300).reserve,null);
const easyRun=estimateRun({name:"Flat 5k",km:5,grade:0,lat:35.69,lon:139.69,kom:1651,surface:"Road"},japanBases[0],300);
assert.ok(Math.abs(easyRun.paceSecPerKm-330)<1e-6);
assert.ok(easyRun.reserve>9&&easyRun.reserve<9.2);
const hardRun=estimateRun({name:"Fast 5k",km:5,grade:0,lat:35.69,lon:139.69,kom:1351,surface:"Road"},japanBases[0],300);
assert.ok(hardRun.reserve<-11);
const uphillRun=estimateRun({name:"Uphill 5k",km:5,grade:2,lat:35.69,lon:139.69,kom:1651,surface:"Road"},japanBases[0],300);
assert.ok(uphillRun.reserve<easyRun.reserve);
console.log("Running pace and Japan base checks passed");

const {checkedRuns,parseReference}=require("./web/running");
assert.equal(parseReference("5:00"),300);
assert.equal(parseReference("5:60"),null);
assert.equal(parseReference("0:00"),null);
assert.equal(estimateRun({...s,grade:9},japanBases[0],300).reserve,null);
assert.equal(estimateRun({...japanSampleRuns[0],kom:99},japanBases[0],300).reserve,null);
assert.throws(()=>checkedRuns([{...s,lat:200}]));
assert.equal(checkedRuns([s])[0].km,1);
assert.equal(estimate(s,{...defaults,cp},false).available,solo.available);
assert.equal(isExcludedSegment({name:"Other road",notes:"SUMMIT   AVE"},terms),true);
console.log("Input validation and model isolation checks passed");

assert.deepEqual(checkedBackup({profile:starter,segments:[]}).profile,starter);
assert.ok(Math.abs(starter.mass-85.0)<.001);
assert.equal(starter.cp.tteSeconds,43*60+25);
assert.equal(estimate({...s,kom:6},starter,false).available,1010);
assert.equal(cpPower(5,starter.cp).watts,922);
assert.equal(estimate({...s,kom:5},starter,false).reserve,null);
assert.equal(estimate({...s,kom:28801},starter,false).available,137);
assert.equal(powerSource(28800,starter),"Interrupted");
const changedRider=starterRider();
changedRider.watts[0]=999;
changedRider.cp.mftp=255;
assert.equal(starterRider().watts[0],1010);
assert.equal(starterRider().cp.mftp,237);
console.log("Rider defaults and legacy profile checks passed");

assert.equal(capacity(5,starter.watts),1010);

const {parsePlacements,placementIndex,placementLabel}=require("./web/trips");
const placements=parsePlacements("Sport | Rank | Segment | km | Elev m | Time | Date\nRide|2|Test|1|4|1:45|2025-01-01\nRun|5|Test|1|4|4:12|2025-01-01\nVirtual Ride|3|Test|1|4|1:01:00|2025-01-01");
assert.equal(placementIndex(placements,"Ride")(s).rank,2);
assert.equal(placementIndex(placements,"Run")(s).seconds,252);
assert.equal(placements[2].seconds,3660);
assert.ok(placementLabel(placements[0],101).includes("5 s to gain"));
assert.ok(!placementLabel(placements[0],null).includes("gain"));
assert.deepEqual(checkedBackup({...backup,placements}).placements,placements);
assert.throws(()=>parsePlacements("Ride|1|Test|1|4|1:45|2025-01-01"));
assert.throws(()=>parsePlacements("Run|2|Test|1|4|1:65|2025-01-01"));
console.log("Mixed sport placement checks passed");

const {mergeSegment}=require("./web/model");
const {recordGap}=require("./web/trips");
const saved=validate({...s,id:"42",kom:null,notes:"Keep",status:"Priority"});
const detail=validate({...saved,surface:"Unknown",kom:121,komSource:"strava",pr:124,athletes:12});
const filled=mergeSegment(saved,detail);
assert.equal(filled.kom,121);
assert.equal(filled.komSource,"strava");
assert.equal(filled.surface,"Gravel");
assert.equal(filled.notes,"Keep");
assert.equal(filled.status,"Priority");
assert.equal(filled.pr,124);
assert.equal(filled.athletes,12);
assert.equal(mergeSegment(filled,validate({...detail,kom:120})).kom,120);
assert.equal(mergeSegment(filled,validate({...detail,kom:null})).kom,121);
assert.equal(mergeSegment({...saved,kom:123},detail).kom,123);
const verified=validate({...filled,checked:"2026-01-01"});
assert.equal(verified.komSource,undefined);
assert.equal(mergeSegment(verified,validate({...detail,kom:119})).kom,121);
assert.equal(checkedBackup({...backup,segments:[filled]}).segments[0].komSource,"strava");
assert.ok(recordGap(124,121).includes("3 s behind"));
assert.ok(recordGap(124,121).includes("4 s to gain"));
assert.ok(recordGap(121,121).includes("1 s to gain"));
assert.ok(recordGap(120,121).includes("Verify"));
assert.equal(recordGap(124,null),"");
assert.ok(placementLabel(placements[0],101).includes("4 s behind"));
console.log("KOM refresh and gap checks passed");

const {targetView}=require("./web/model");
const dual=validate({...filled,qom:143,qomSource:"strava"});
const qView=targetView(dual,"QOM");
assert.equal(qView.kom,143);
assert.equal(qView.komSource,"strava");
assert.equal(targetView(dual,"KOM").kom,121);
assert.equal(dual.kom,121);
assert.equal(targetView(filled,"QOM").kom,null);
assert.equal(estimate(targetView(filled,"QOM"),defaults,false).reserve,null);
const qEstimate=estimate(qView,defaults,false);
assert.ok(qEstimate.solo<estimate(dual,defaults,false).solo);
assert.ok(rankCSV([qEstimate],{recordType:"QOM"}).includes('"qom_seconds"'));
assert.ok(rankCSV([qEstimate],{}).includes('"kom_seconds"'));
const lockedQ=validate({...dual,qomChecked:"2026-01-01"});
const refreshed=validate({...dual,kom:119,qom:141});
assert.equal(mergeSegment(lockedQ,refreshed).kom,119);
assert.equal(mergeSegment(lockedQ,refreshed).qom,143);
assert.equal(targetView(lockedQ,"QOM").checked,"2026-01-01");
assert.equal(targetView(lockedQ,"KOM").checked,undefined);
assert.equal(mergeSegment(dual,filled).qom,143);
assert.equal(mergeSegment(verified,refreshed).qom,141);
assert.equal(mergeSegment(verified,refreshed).kom,121);
const qBackup=checkedBackup({...backup,recordType:"QOM",segments:[dual]});
assert.equal(qBackup.recordType,"QOM");
assert.deepEqual(qBackup.segments[0],dual);
assert.throws(()=>validate({...dual,qom:-1}));
assert.throws(()=>validate({...dual,qom:"1:02"}));
console.log("KOM / QOM selection and independent refresh checks passed");

const {runStarts}=require("./web/running");
const travelCities=[
  {name:"Charlotte",lat:35.2271,lon:-80.8431},
  {name:"Paris",lat:48.8566,lon:2.3522},
  {name:"London",lat:51.5074,lon:-0.1278}
];
const choices=runStarts([travelCities[0]],[{...travelCities[0],name:"Duplicate"},...travelCities.slice(1)]);
assert.equal(choices.length,3+japanBases.length);
assert.deepEqual(choices.slice(0,3),travelCities);
for(const city of travelCities){
  const run={name:"Example",km:5,grade:0,lat:city.lat+.01,lon:city.lon,kom:1501};
  assert.ok(estimateRun(run,city,300).dist<2);
  assert.ok(estimateRun(run,japanBases[0],300).dist>15);
}
console.log("Travel starting point checks passed");

const {placementComparisons}=require("./web/trips");
const closeRide={...placements[0],name:"Sprint",seconds:34};
const longerRide={...placements[0],name:"Endurance",seconds:3600};
const listed=[closeRide,longerRide,...placements];
const targets=[{name:"Sprint",km:1.01,kom:32,qom:34},{name:"Endurance",km:1,kom:3585}];
const gaps=placementComparisons(listed,targets,"KOM","gain");
assert.equal(gaps[0].gap,2);
assert.equal(gaps[0].gain,3);
assert.equal(gaps[1].gain,16);
assert.equal(gaps.filter(x=>x.time!=null).length,2);
assert.equal(placementComparisons(listed,targets,"KOM","percent")[0].r.name,"Endurance");
assert.equal(placementComparisons(listed,targets,"QOM","gain")[0].gain,1);
assert.equal(placementComparisons([closeRide],[...targets,targets[0]],"KOM","gain")[0].match,null);
assert.equal(placementComparisons([closeRide],[{...targets[0],kom:35}],"KOM","gain")[0].gain,null);
assert.equal(placementComparisons([{...closeRide,sport:"Virtual Ride"}],targets,"KOM","gain")[0].time,null);
console.log("Top 10 record comparison checks passed");

{
  const {roadQuery,interruptionIndex,traceInterruptions}=geo;
  const bounds=[44.99,-93.01,45.01,-92.99];
  const query=roadQuery(bounds.join(","),false);
  assert.ok(query.includes("traffic_signals")&&query.includes("level_crossing")&&query.includes("stop"));
  assert.ok(!roadQuery(bounds.join(","),true).includes("node["));
  const node=(id,lat,tags,lon=-93)=>({type:"node",id,lat,lon,tags});
  const layer={scout:{bounds,controls:true},elements:[
    node(1,45.001,{highway:"traffic_signals"}),
    node(2,45.00106,{crossing:"traffic_signals"}),
    node(3,45.002,{highway:"stop"}),
    node(4,45.003,{railway:"level_crossing"}),
    node(5,45.004,{highway:"stop"},-92.9995)
  ]};
  const main={path:[[45,-93],[45.004,-93],[45.005,-93]],nodes:[10,11,12],tags:{highway:"residential"}};
  const cross={path:[[45.004,-93.001],[45.004,-93],[45.004,-92.999]],nodes:[20,11,22],tags:{highway:"primary"}};
  const index=interruptionIndex(layer,[main,cross]);
  const route=[[45,-93],[45.005,-93]];
  const result=traceInterruptions(route,index);
  assert.equal(result.extent,"inside");
  assert.deepEqual(result.events.map(e=>e.type),["Signal","Stop sign","Rail crossing","Major junction"]);
  assert.ok(Math.abs(result.events[0].at-111)<6);
  assert.equal(traceInterruptions([...route].reverse(),index).events[0].type,"Major junction");
  const bridge=interruptionIndex(layer,[main,{...cross,nodes:[20,21,22]}]);
  assert.equal(traceInterruptions(route,bridge).events.length,3);
  assert.equal(traceInterruptions([...route,[45.02,-93]],index).extent,"outside");
  assert.equal(traceInterruptions(route,null).extent,"none");
  assert.equal(traceInterruptions(route,interruptionIndex({elements:[]},[main])).extent,"unknown");
  assert.equal(interruptionIndex(layer,[{...main,nodes:null}]).topology,false);
  assert.equal(traceInterruptions([...route,route[0]],index).events.filter(e=>e.type==="Signal").length,2);
  const bend=traceInterruptions([...route,route[1],[45.005,-92.999]],null);
  assert.equal(bend.events.length,1);
  assert.equal(bend.events[0].angle,90);
  assert.equal(bend.events[0].type,"Sharp turn");
  assert.equal(traceInterruptions([[45,-93],[45.001,-93.00001],[45.002,-93]],null).events.length,0);
  console.log("Mapped control, junction and bend checks passed");
}

const {effortTypes,trainingValue}=require("./web/model");
assert.deepEqual(effortTypes,["unknown","incidental","workout","dedicated","race"]);
const classified=validate({...s,effortType:"dedicated",opportunityOverride:true});
assert.equal(classified.effortType,"dedicated");
assert.equal(classified.opportunityOverride,true);
assert.equal(validate({...s,effortType:"unknown",opportunityOverride:false}).effortType,undefined);
assert.equal(validate({...s,effortType:"invalid"}).effortType,undefined);
assert.equal(validate({...s,opportunityOverride:false}).opportunityOverride,undefined);
const ttRoad40=trainingValue({km:40,grade:0.5,surface:"Road"});
const ttShortSprint=trainingValue({km:0.5,grade:0,surface:"Road"});
const ttSteepGravel=trainingValue({km:25,grade:5,surface:"Gravel"});
assert.equal(ttRoad40.score,100);
assert.equal(ttRoad40.label,"High");
assert.ok(ttShortSprint.score<45&&ttShortSprint.label==="Low");
assert.ok(ttSteepGravel.score<ttRoad40.score);
assert.ok(estimate({...s,km:32,kom:3000,grade:0.5,surface:"Road"},defaults,false).ttValue.score===100);
console.log("Effort classification, override and 40 km TT value checks passed");

const assess=require("./web/assess");
assert.equal(assess.normalizeBaseUrl("https://openrouter.ai/api/v1/"),"https://openrouter.ai/api/v1");
assert.equal(assess.assessmentEndpoint("http://localhost:11434/v1/"),"http://localhost:11434/v1/chat/completions");
assert.throws(()=>assess.normalizeBaseUrl("ftp://example.com"));
const safeCfg=assess.checkedLLMSettings({baseUrl:"https://api.openai.com/v1",model:"gpt-4o-mini",apiKey:"sk-secret-123"});
assert.equal("apiKey" in safeCfg,false);
const fullCfg=assess.checkedLLMSettings({baseUrl:"https://api.openai.com/v1",model:"gpt-4o-mini",apiKey:"sk-secret-123"},true);
assert.equal(fullCfg.apiKey,"sk-secret-123");
assert.equal("riderContext" in safeCfg,false);
assert.equal("assessSegment" in assess,false);
assert.ok(assess.llmErrorMessage(401,"").includes("Authentication failed"));
assert.ok(assess.llmErrorMessage(429,"").includes("Rate limit"));
console.log("Screenshot parser settings checks passed");

const {defaultRunningBenchmarks,parseTop10Leaderboard}=require("./web/running");
assert.equal(defaultRunningBenchmarks.sprint400m,"1:20");
assert.equal(defaultRunningBenchmarks.tenK,"50:00");
assert.equal(defaultRunningBenchmarks.halfMarathon,"1:55");
const runTop10Seg=validate({...s,kom:1200,top10:1501,targetMode:"top10"});
assert.equal(runTop10Seg.top10,1501);
assert.equal(runTop10Seg.targetMode,"top10");
assert.throws(()=>validate({...s,top10:1}));
const [savedRun]=checkedRuns([{name:"River Path",km:5,grade:0,lat:35.01,lon:135.77,kom:1200,top10:1501,id:"123456"}]);
assert.equal(savedRun.top10,1501);
assert.equal(savedRun.id,"123456");
// Top 10 default in Running mode uses top10 when present and never pretends CR is Top 10 when missing.
const runVsTop10=estimateRun({name:"River Path",km:5,grade:0,lat:35.01,lon:135.77,kom:1200,top10:1501},japanBases[0],300,"top10");
assert.equal(runVsTop10.targetRecord,1501);
assert.equal(runVsTop10.paceSecPerKm,300);
assert.equal(runVsTop10.reserve,0);
const runMissingTop10=estimateRun({name:"No Top 10",km:5,grade:0,lat:35.01,lon:135.77,kom:1200},japanBases[0],300,"top10");
assert.equal(runMissingTop10.reserve,null);
assert.equal(runMissingTop10.needsTop10,true);
const runVsCR=estimateRun({name:"River Path",km:5,grade:0,lat:35.01,lon:135.77,kom:1201,top10:1501},japanBases[0],300,"record");
assert.equal(runVsCR.targetRecord,1201);
assert.ok(runVsCR.reserve<-24);

// Deterministic Strava leaderboard parser checks (single-line, multi-line, H:MM:SS/XXs, invalid).
const tabBoard=Array.from({length:10},(_,i)=>`${i+1}\tRunner ${i+1}\tMay ${i+1}, 2026\t4:${String(10+i*4).padStart(2,"0")} /km\t${i<2?"0":""}4:${String(10+i*4).padStart(2,"0")}`).join("\n");
const parsedTab=parseTop10Leaderboard(tabBoard);
assert.equal(parsedTab.count,10);
assert.equal(parsedTab.rank1,250);
assert.equal(parsedTab.top10,286);

const multiBoard=Array.from({length:10},(_,i)=>`${i+1}\nAthlete ${i+1}\nJun ${i+1}, 2026\n${i===0?"1:00:05":i===9?"1:12:30":"1:05:00"}`).join("\n");
const parsedMulti=parseTop10Leaderboard(multiBoard);
assert.equal(parsedMulti.rank1,3605);
assert.equal(parsedMulti.top10,4350);

const sprintBoard=Array.from({length:10},(_,i)=>`${i+1} Sprinter ${i+1} ${45+i}s`).join("\n");
assert.equal(parseTop10Leaderboard(sprintBoard).top10,54);

assert.throws(()=>parseTop10Leaderboard("1 Runner A 4:10\n2 Runner B 4:15"),/need ranks 1–10/);
assert.throws(()=>parseTop10Leaderboard(""),/Paste Strava leaderboard/);


console.log("Running Top 10 mode and leaderboard parser checks passed");

// Cycling Top 10 target mode via targetView + estimate() (keeps KOM/QOM intact).
const bikeTop10Seg={...s,km:5,grade:0,kom:400,qom:450,top10:501};
const bikeTop10Est=estimate(targetView(bikeTop10Seg,"KOM","top10"),defaults,false);
const bikeKomEst=estimate(targetView(bikeTop10Seg,"KOM","record"),defaults,false);
assert.equal(bikeTop10Est.speed,10);
assert.ok(bikeTop10Est.solo<bikeKomEst.solo);
assert.ok(bikeTop10Est.reserve>bikeKomEst.reserve);
assert.equal(bikeTop10Seg.kom,400);
assert.equal(bikeTop10Seg.qom,450);
const bikeMissingTop10=estimate(targetView({...s,km:5,kom:400},"KOM","top10"),defaults,false);
assert.equal(bikeMissingTop10.reserve,null);
assert.equal(bikeMissingTop10.needsTop10,true);
console.log("Cycling Top 10 target mode checks passed");

const {approachModes,checkedApproach,warakinTirePresets}=require("./web/model");
assert.deepEqual(approachModes,["walk","run","bike","transit","rideshare","drive"]);
assert.equal(checkedApproach({}),null);
const ap=checkedApproach({mode:"transit",travelMinutes:25,warmupKm:3.2,fatigueNotes:"Fresh",returnNotes:"Subway back"});
assert.deepEqual(ap,{mode:"transit",travelMinutes:25,warmupKm:3.2,fatigueNotes:"Fresh",returnNotes:"Subway back"});
const withApproach=validate({...s,approach:ap});
assert.deepEqual(withApproach.approach,ap);
assert.equal(filterRows([
  {name:"Far",approach:{travelMinutes:60}},
  {name:"Close",approach:{travelMinutes:15}},
  {name:"Unknown"}
],{query:"",status:"All",requirement:"All",sort:"Fastest approach",maxTravelMinutes:30}).map(r=>r.name).join(","),"Close,Unknown");

assert.equal(warakinTirePresets.length,3);
assert.equal(warakinTirePresets.find(x=>x.key==="gravel").width,35);
assert.equal(warakinTirePresets.find(x=>x.key==="gravel").front,60);
assert.equal(warakinTirePresets.find(x=>x.key==="road").width,30);
assert.equal(warakinTirePresets.find(x=>x.key==="road").front,70);
assert.equal(warakinTirePresets.find(x=>x.key==="tt").width,28);

const {runTerrains,terrainMeta}=require("./web/running");
assert.deepEqual(runTerrains,["paved","gravel","smooth dirt","technical trail","stairs"]);
assert.ok(terrainMeta.stairs.difficulty>terrainMeta.paved.difficulty);
const [runWithTerrain]=checkedRuns([{name:"Trail Loop",km:5,grade:1,lat:35.01,lon:135.77,kom:1500,terrain:"technical trail",approach:ap}]);
assert.equal(runWithTerrain.terrain,"technical trail");
assert.deepEqual(runWithTerrain.approach,ap);
console.log("Approach logistics, trail terrain and Warakin tire preset checks passed");

// Vision Top 10 leaderboard screenshot extraction checks
const visionPayload=assess.buildLeaderboardVisionPayload({
  imageDataUrl:"data:image/png;base64,iVBORw0KGgo=",
  model:"gpt-4o-mini",
  sport:"Running"
});
assert.equal(visionPayload.model,"gpt-4o-mini");
assert.equal(visionPayload.temperature,0);
assert.equal(visionPayload.messages[1].content[1].type,"image_url");
assert.equal(visionPayload.messages[1].content[1].image_url.url,"data:image/png;base64,iVBORw0KGgo=");
assert.ok(visionPayload.messages[0].content.includes("STRICT JSON"));
assert.throws(()=>assess.buildLeaderboardVisionPayload({imageDataUrl:"https://example.com/a.png",model:"gpt-4o-mini"}));

const parsedOk=assess.parseLeaderboardVisionJSON('{"rank1":240,"top10":295,"count":10,"confidence":"high","notes":"clear"}');
assert.deepEqual(parsedOk,{rank1:240,top10:295,count:10,confidence:"high",notes:"clear"});

const parsedFenced=assess.parseLeaderboardVisionJSON('```json\n{"rank1":null,"top10":310,"count":10,"confidence":"medium","notes":"row 1 cropped"}\n```');
assert.deepEqual(parsedFenced,{rank1:null,top10:310,count:10,confidence:"medium",notes:"row 1 cropped"});

assert.throws(()=>assess.parseLeaderboardVisionJSON('{"rank1":240,"top10":295,"count":8,"confidence":"medium","notes":"partial"}'),/8 rows/);
assert.throws(()=>assess.parseLeaderboardVisionJSON('{"rank1":240,"top10":null,"count":10,"confidence":"low","notes":"blurry"}'),/#10 cutoff/);
assert.throws(()=>assess.parseLeaderboardVisionJSON('not valid json'),/malformed JSON/);
assert.throws(()=>assess.parseLeaderboardVisionJSON('{"rank1":300,"top10":250,"count":10,"confidence":"high","notes":"swapped"}'),/faster than #1/);
assert.throws(()=>assess.parseLeaderboardVisionJSON('{"rank1":1,"top10":250,"count":10,"confidence":"high"}'),/2 and 86400/);
assert.throws(()=>assess.parseLeaderboardVisionJSON('{"rank1":200,"top10":90000,"count":10,"confidence":"high"}'),/2 and 86400/);

(async()=>{
  const mockOk=async()=>({
    ok:true,
    json:async()=>({model:"gpt-4o-mini",choices:[{message:{content:'{"rank1":180,"top10":225,"count":10,"confidence":"high","notes":""}'}}]})
  });
  const res=await assess.extractTop10FromScreenshot({
    imageDataUrl:"data:image/jpeg;base64,/9j/4AAQ",
    settings:{baseUrl:"https://api.openai.com/v1",model:"gpt-4o-mini",apiKey:"sk-test"},
    sport:"Cycling",
    fetchImpl:mockOk
  });
  assert.equal(res.rank1,180);
  assert.equal(res.top10,225);
  assert.equal(res.count,10);

  const mockNoVision=async()=>({
    ok:false,status:400,
    json:async()=>({error:{message:"Model does not support image_url input"}})
  });
  await assert.rejects(
    assess.extractTop10FromScreenshot({
      imageDataUrl:"data:image/jpeg;base64,/9j/4AAQ",
      settings:{baseUrl:"http://localhost:11434/v1",model:"llama3",apiKey:""},
      sport:"Cycling",
      fetchImpl:mockNoVision
    }),
    /does not support image input/
  );
  console.log("Top 10 vision screenshot extraction checks passed");
})();

const {airDensityKgM3}=require("./web/model");
assert.equal(airDensityKgM3(null),1.225);
assert.equal(airDensityKgM3(undefined),1.225);
assert.ok(airDensityKgM3(0)>airDensityKgM3(20));
assert.ok(airDensityKgM3(20)>airDensityKgM3(35));
assert.equal(airDensityKgM3(-50),airDensityKgM3(-30));
assert.equal(airDensityKgM3(80),airDensityKgM3(50));
const coldEst=estimate({...s,km:10,grade:0,surface:"Road",kom:900},defaults,false,{speed:0,from:0,temp:0});
const warmEst=estimate({...s,km:10,grade:0,surface:"Road",kom:900},defaults,false,{speed:0,from:0,temp:30});
assert.ok(coldEst.solo>warmEst.solo);
assert.ok(coldEst.rho>warmEst.rho);
assert.equal(estimate({...s,km:10,grade:0,surface:"Road",kom:900},defaults,false,null).rho,1.225);
console.log("Temperature-adjusted air density checks passed");

const rm=require("./web/route-match");
assert.equal(rm.parseRwgpsRouteId("https://ridewithgps.com/routes/12345678"),"12345678");
assert.equal(rm.parseRwgpsRouteId("https://www.ridewithgps.com/routes/987654.gpx?sub_format=track"),"987654");
assert.equal(rm.parseRwgpsRouteId("424242"),"424242");
assert.throws(()=>rm.parseRwgpsRouteId("https://example.com/routes/123"),/valid RideWithGPS/);
assert.throws(()=>rm.parseRwgpsRouteId(""),/Enter a RideWithGPS/);
assert.deepEqual(rm.rwgpsFetchUrls("12345678"),{
  json:"https://ridewithgps.com/routes/12345678.json",
  gpx:"https://ridewithgps.com/routes/12345678.gpx?sub_format=track"
});

const rwgpsPts=rm.parseRwgpsTrack({track_points:[{y:44.95,x:-93.27},{y:44.96,x:-93.27},{y:44.97,x:-93.27}]});
assert.equal(rwgpsPts.length,3);
assert.throws(()=>rm.parseRwgpsTrack({track_points:[]}),/no track_points/);

const gpxSample=`<gpx><trk><trkseg><trkpt lat="44.95" lon="-93.27"></trkpt><trkpt lon="-93.26" lat="44.95"></trkpt></trkseg></trk></gpx>`;
assert.deepEqual(rm.parseGpxPoints(gpxSample),[{lat:44.95,lon:-93.27},{lat:44.95,lon:-93.26}]);
assert.throws(()=>rm.parseGpxPoints(""),/empty/);
assert.throws(()=>rm.parseGpxPoints("<gpx></gpx>"),/No valid/);

assert.equal(rm.fatigueBucket(0),"Fresh");
assert.equal(rm.fatigueBucket(24.9),"Fresh");
assert.equal(rm.fatigueBucket(25),"Mid");
assert.equal(rm.fatigueBucket(74.9),"Mid");
assert.equal(rm.fatigueBucket(75),"Late");

// Northbound route ~10 km (from 44.90 to 44.99 along -93.27)
const routePts=Array.from({length:10},(_,i)=>({lat:44.90+i*0.01,lon:-93.27}));
const cum=rm.routeCumulativeKm(routePts);
assert.ok(cum[cum.length-1]>9.9&&cum[cum.length-1]<10.2);

const segsForRoute=[
  {i:0,name:"Forward Hit",km:1.1,lat:44.91,lon:-93.27,endLat:44.93,endLon:-93.27,reserve:3.2,ttValue:{score:75}},
  {i:1,name:"Backward Pass",km:1.1,lat:44.96,lon:-93.27,endLat:44.94,endLon:-93.27,reserve:5.0},
  {i:2,name:"Far Away",km:2.0,lat:45.50,lon:-93.27,reserve:10.0},
  {i:3,name:"Late No-End",km:2.0,lat:44.98,lon:-93.27,reserve:-2.0,opportunityOverride:true,interruptionCount:1}
];
const routeRes=rm.matchSegmentsToRoute(segsForRoute,routePts,{corridorMeters:250,sort:"route",targetMode:"top10"});
assert.deepEqual(routeRes.matches.map(m=>m.name),["Forward Hit","Late No-End"]);
assert.equal(routeRes.matches[0].directionChecked,true);
assert.ok(routeRes.matches[0].kmIntoRoute>1.0&&routeRes.matches[0].kmIntoRoute<1.2);
assert.equal(routeRes.matches[0].fatigue,"Fresh");
assert.equal(routeRes.matches[0].targetLabel,"Top 10");
assert.equal(routeRes.matches[0].worthTrying,true);
assert.equal(routeRes.matches[1].worthTrying,true);
assert.equal(routeRes.matches[1].interruptions,1);

const oppRes=rm.matchSegmentsToRoute(segsForRoute,routePts,{corridorMeters:250,sort:"opportunity"});
assert.deepEqual(oppRes.matches.map(m=>m.name),["Forward Hit","Late No-End"]);
console.log("RideWithGPS and GPX route matcher checks passed");

const {defaultDurabilityProfile,durabilityFactor}=require("./web/model");
assert.equal(durabilityFactor(60,0),1.0);
assert.equal(durabilityFactor(60,400),1.0);
assert.equal(durabilityFactor(60,750),0.91);
assert.equal(durabilityFactor(600,750),0.96);
assert.equal(durabilityFactor(60,1500),0.92);
assert.equal(durabilityFactor(1200,1500),0.93);
assert.equal(durabilityFactor(60,2500),0.78);
assert.equal(durabilityFactor(1800,2500),0.80);
const freshSeg=estimate({...s,km:10,grade:0,surface:"Road",kom:900},defaults,false,null);
const fatSeg=estimate({...s,km:10,grade:0,surface:"Road",kom:900},defaults,false,null,900,1500);
assert.equal(fatSeg.available,freshSeg.available);
assert.equal(fatSeg.priorKj,1500);
assert.equal(fatSeg.durabilityFactor,0.93);
assert.ok(fatSeg.fatiguedAvailable<freshSeg.available);
assert.ok(fatSeg.fatiguedReserve<freshSeg.reserve);

const fatRouteRes=rm.matchSegmentsToRoute([
  {i:0,name:"Early",km:1.0,lat:44.91,lon:-93.27,kom:120,available:350,solo:300,reserve:14.3},
  {i:1,name:"Late",km:5.0,lat:44.98,lon:-93.27,kom:600,available:260,solo:240,reserve:7.7}
],routePts,{corridorMeters:250,kjPerKm:100});
assert.equal(fatRouteRes.matches[0].durabilityFactor,1.0);
assert.ok(fatRouteRes.matches[1].estimatedPriorKj>=800);
assert.ok(fatRouteRes.matches[1].fatigueAdjustedWatts<260);
assert.ok(fatRouteRes.matches[1].fatigueAdjustedReserve<fatRouteRes.matches[1].reserve);
console.log("Durability retention and fatigue-adjusted route match checks passed");

// --- v4: Wind alignment, Surface Crr, Offline TP CSV importer, Badges, Target Sheet ---
const {
  surfaceCrrPresets,resolveSurfaceCrr,
  compassToDegrees,segmentBearingDeg,headwindComponentMph
}=require("./web/model");
const tp=require("./web/tp-import");

assert.equal(compassToDegrees("N"),0);
assert.equal(compassToDegrees("NE"),45);
assert.equal(compassToDegrees("S"),180);
assert.equal(compassToDegrees("W"),270);
assert.equal(compassToDegrees("45"),45);
assert.equal(compassToDegrees(-90),270);
assert.equal(compassToDegrees(""),null);

const northBearing=segmentBearingDeg({lat:44.90,lon:-93.27},{lat:44.95,lon:-93.27});
assert.ok(northBearing<1||northBearing>359);
const eastBearing=segmentBearingDeg({lat:44.90,lon:-93.27},{lat:44.90,lon:-93.20});
assert.ok(Math.abs(eastBearing-90)<1);
assert.equal(segmentBearingDeg(null,{lat:44.9,lon:-93.2}),null);

assert.ok(Math.abs(headwindComponentMph(10,"N",0)-10)<0.01);
assert.ok(Math.abs(headwindComponentMph(10,"S",0)-(-10))<0.01);
assert.ok(Math.abs(headwindComponentMph(10,"E",0))<0.01);
assert.equal(headwindComponentMph(0,"N",0),0);
assert.equal(headwindComponentMph(10,"N",null),null);

assert.ok(surfaceCrrPresets.length===5);
assert.equal(resolveSurfaceCrr("default",0.005),0.005);
assert.equal(resolveSurfaceCrr("smooth_tarmac",0.005),0.004);
assert.equal(resolveSurfaceCrr("hardpack_gravel",0.005),0.0055);
assert.equal(resolveSurfaceCrr("loose_gravel",0.005),0.008);
assert.equal(resolveSurfaceCrr("rough_mud",0.005),0.011);

const importedLabels=tp.importedPowerSources({interruptedSeconds:[28800]},[5,28800]);
assert.equal(importedLabels.get(5),"Imported");
assert.equal(importedLabels.get(28800),"Interrupted");
assert.equal(tp.importedPowerSources({},[60]).get(60),"Imported");
assert.equal(tp.importedPowerSources({estimated:true},[60]).get(60),"Estimated");
assert.throws(()=>tp.importedPowerSources({interruptedSeconds:[30]},[60]),/Interrupted durations/);
assert.throws(()=>tp.importedPowerSources({interruptedSeconds:"60"},[60]),/Interrupted durations/);
const csvRows=tp.parseCsvRows('\uFEFF"Timestamp","Type","Value"\r\n"2026-10-01","Weight Kilograms","85.5"\r\n"2026-12-01","Weight, ""note""","84.0"\n');
assert.equal(csvRows.length,3);
assert.equal(csvRows[2][1],'Weight, "note"');

const metricsSample=[
  "Timestamp,Type,Value",
  "2026-07-01,Weight Kilograms,88.0",
  "2026-10-15,Weight Kilograms,86.0",
  "2026-11-15,Weight Kilograms,85.0",
  "2026-12-15,Weight Kilograms,84.0",
  "2026-12-15,Resting HR,52"
].join("\n");
const mParsed=tp.parseMetricsCsv(metricsSample);
assert.equal(mParsed.count,4);
assert.equal(mParsed.latestKg,84.0);
assert.equal(mParsed.median90dKg,85.0);
assert.equal(mParsed.count90d,3);
assert.deepEqual(mParsed.dateRange,["2026-07-01","2026-12-15"]);
assert.throws(()=>tp.parseMetricsCsv("A,B,C\n1,2,3"),/Expected columns/);
assert.throws(()=>tp.parseMetricsCsv("Timestamp,Type,Value\n2026-12-01,Sleep Hours,7.5"),/No valid/);

const workoutsSample=[
  "WorkoutDay,WorkoutType,DistanceInMeters,Energy",
  "2026-06-01,Bike,40000,920",
  "2026-06-05,Bike,60000,1320",
  "2026-06-06,Bike,3000,90",
  "2026-06-07,Run,10000,700",
  "2026-06-08,Bike,20000,0"
].join("\n");
const wParsed=tp.parseWorkoutsCsv(workoutsSample);
assert.equal(wParsed.count,2);
assert.equal(wParsed.meanKjPerKm,22.5);
assert.equal(wParsed.medianKjPerKm,22.5);
assert.equal(wParsed.totalKm,100);
assert.throws(()=>tp.parseWorkoutsCsv("Foo,Bar\n1,2"),/Expected columns/);
assert.throws(()=>tp.parseWorkoutsCsv("WorkoutDay,WorkoutType,DistanceInMeters,Energy\n2026-06-01,Run,10000,700"),/No qualifying/);

// Wind + surface + badges on northbound route
const windHeadRes=rm.matchSegmentsToRoute([
  {i:0,name:"Windy North",km:2.0,lat:44.91,lon:-93.27,endLat:44.93,endLon:-93.27,kom:200,available:300,solo:240,reserve:20,surface:"Road",crr:0.005,interrupted:true}
],routePts,{corridorMeters:250,windMph:12,windFrom:"N",surfaceOverride:"loose_gravel",kjPerKm:2000});
const wm=windHeadRes.matches[0];
assert.ok(wm.windDeltaW>20);
assert.ok(wm.surfaceDeltaW>10);
assert.ok(wm.badges.includes("High wind Δ"));
assert.ok(wm.badges.includes("Surface Δ"));
assert.ok(wm.badges.includes("Interrupted curve"));
assert.ok(wm.badges.includes("Deep fatigue"));

const windTailRes=rm.matchSegmentsToRoute([
  {i:0,name:"Tail North",km:2.0,lat:44.91,lon:-93.27,endLat:44.93,endLon:-93.27,kom:200,available:300,solo:240,reserve:20,surface:"Road",crr:0.005}
],routePts,{corridorMeters:250,windMph:12,windFrom:"S"});
assert.ok(windTailRes.matches[0].windDeltaW<-20);

const noBearRes=rm.matchSegmentsToRoute([
  {i:0,name:"End Point",km:1.0,lat:44.99,lon:-93.27,kom:120,available:300,solo:240,reserve:20}
],routePts,{corridorMeters:250,windMph:10,windFrom:"N"});
assert.ok(noBearRes.matches[0].badges.includes("No bearing"));

const sheet=rm.formatTargetSheet("Test Route",windHeadRes);
assert.ok(sheet.includes("Test Route"));
assert.ok(sheet.includes("Windy North"));
assert.ok(sheet.includes("W wind"));
assert.ok(sheet.includes("W surface"));
assert.ok(sheet.includes("Deep fatigue"));
console.log("Wind alignment, surface Crr, offline TP CSV importer, badges, and target sheet checks passed");

// --- v5: Wind sensitivity strip, RFC 4180 CSV export, 64-bit id_str readiness ---
const {windSensitivity,normalizeIdStr}=require("./web/model");
const {parseId:parseIdV5,segmentIds:segmentIdsV5}=require("./web/targets");

const ws=windSensitivity({name:"Flat TT"},300,240,10.0,0.35,1.225,10);
assert.equal(ws.length,3);
assert.equal(ws[0].label,"10 mph tailwind");
assert.ok(ws[0].windDeltaW<0&&ws[0].reqW<240&&ws[0].reserve>20);
assert.equal(ws[1].label,"Calm");
assert.equal(ws[1].windDeltaW,0);
assert.equal(ws[1].reqW,240);
assert.equal(ws[2].label,"10 mph headwind");
assert.ok(ws[2].windDeltaW>0&&ws[2].reqW>240&&ws[2].reserve<20);

// 64-bit id_str preservation (beyond JS Number.MAX_SAFE_INTEGER)
const bigId="9223372036854775807";
assert.equal(normalizeIdStr({id:9223372036854775000,id_str:bigId}),bigId);
assert.equal(parseIdV5("https://www.strava.com/segments/"+bigId),bigId);
assert.deepEqual(segmentIdsV5("https://www.strava.com/segments/"+bigId+"\n"+bigId),[bigId]);
const validBig=validate({name:"Big ID Seg",lat:44.9,lon:-93.2,km:1.2,grade:0,surface:"Road",kom:120,id_str:bigId});
assert.equal(validBig.id,bigId);

// RFC 4180 CSV escaping & formatTargetCsv
assert.equal(rm.csvCell('Hello, "World"'),'"Hello, ""World"""');
assert.equal(rm.csvCell("Line1\nLine2"),'"Line1\nLine2"');
assert.equal(rm.csvCell("plain"),"plain");
const csvRoute=rm.matchSegmentsToRoute([
  {i:0,id_str:bigId,name:'River, "North" Bluff',km:2.0,lat:44.91,lon:-93.27,endLat:44.93,endLon:-93.27,kom:200,available:300,solo:240,reserve:20,surface:"Road",crr:0.005}
],routePts,{corridorMeters:250,windMph:10,windFrom:"N"});
const csvOut=rm.formatTargetCsv("Test, Route",csvRoute);
assert.ok(csvOut.includes("\r\n"));
assert.ok(csvOut.startsWith("route,km_into_route,fatigue_bucket,segment_name,segment_id,"));
assert.ok(csvOut.includes('"Test, Route"'));
assert.ok(csvOut.includes('"River, ""North"" Bluff"'));
assert.ok(csvOut.includes(bigId));
console.log("Wind sensitivity, RFC 4180 CSV export, and 64-bit id_str checks passed");

// --- v6: °F -> °C conversion, route matcher filter/sort, localStorage fallback ---
assert.equal(rm.fahrenheitToCelsius(32),0);
assert.equal(rm.fahrenheitToCelsius(68),20);
assert.equal(rm.fahrenheitToCelsius(42),5.56);
assert.equal(rm.fahrenheitToCelsius(85),29.44);
assert.equal(rm.fahrenheitToCelsius(""),null);
assert.equal(rm.fahrenheitToCelsius(null),null);

const fsSample=[
  {name:"A",kmIntoRoute:10,estimatedPriorKj:200,reserve:5,fatigueAdjustedReserve:4,worthTrying:true},
  {name:"B",kmIntoRoute:50,estimatedPriorKj:1200,reserve:2,fatigueAdjustedReserve:-3,worthTrying:false},
  {name:"C",kmIntoRoute:95,estimatedPriorKj:2200,reserve:8,fatigueAdjustedReserve:1,worthTrying:true}
];
assert.deepEqual(rm.filterAndSortMatches(fsSample,"all","route").map(m=>m.name),["A","B","C"]);
assert.deepEqual(rm.filterAndSortMatches(fsSample,"go","route").map(m=>m.name),["A","C"]);
assert.deepEqual(rm.filterAndSortMatches(fsSample,"deep_fatigue","route").map(m=>m.name),["C"]);
assert.deepEqual(rm.filterAndSortMatches(fsSample,"all","reserve").map(m=>m.name),["A","C","B"]);

// localStorage fallback & mock round-trip
assert.equal(rm.readRoutePrefs(null).kjPerKm,23);
assert.equal(rm.saveRoutePrefs({kjPerKm:25},null),false);
const mockStore=(()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};})();
assert.equal(rm.saveRoutePrefs({kjPerKm:21,windMph:12,windFrom:"NW",surfaceOverride:"hardpack_gravel",tempF:"42",filter:"go",sort:"reserve"},mockStore),true);
const loadedPrefs=rm.readRoutePrefs(mockStore);
assert.equal(loadedPrefs.kjPerKm,21);
assert.equal(loadedPrefs.windMph,12);
assert.equal(loadedPrefs.windFrom,"NW");
assert.equal(loadedPrefs.surfaceOverride,"hardpack_gravel");
assert.equal(loadedPrefs.tempF,"42");
assert.equal(loadedPrefs.filter,"go");
assert.equal(loadedPrefs.sort,"reserve");
console.log("Temperature conversion, route filter/sort, and localStorage persistence checks passed");

// --- v7: Route summary bar, reset route prefs, running CSV export ---
const sumRes=rm.summarizeRouteMatches(fsSample);
assert.equal(sumRes.count,3);
assert.equal(sumRes.goCount,2);
assert.equal(sumRes.deepFatigueCount,1);
assert.deepEqual(sumRes.topReserve,{name:"A",kmIntoRoute:10,reserve:4});

const rmStore=(()=>{const m=new Map([[rm.ROUTE_PREFS_KEY,'{"kjPerKm":30}']]);return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};})();
const resetDefaults=rm.clearRoutePrefs(rmStore);
assert.equal(resetDefaults.kjPerKm,23);
assert.equal(resetDefaults.windMph,0);
assert.equal(resetDefaults.surfaceOverride,"default");
assert.equal(resetDefaults.tempF,"");
assert.equal(resetDefaults.filter,"all");
assert.equal(resetDefaults.sort,"route");
assert.equal(rmStore.getItem(rm.ROUTE_PREFS_KEY),null);
assert.equal(rm.clearRoutePrefs(null).kjPerKm,23);

const {formatRunsCsv}=require("./web/running");
const runCsv=formatRunsCsv([
  {name:'Lake "Calhoun", Loop',km:5.1,grade:0.2,terrain:"paved",targetRecord:1120,paceSecPerKm:220,gapPaceSecPerKm:218,reserve:4.5,id_str:bigId}
],"top10","km");
assert.ok(runCsv.startsWith("name,distance_km,grade_pct,terrain,mode,target_sec,pace,gap_pace,reserve_pct,id_str\r\n"));
assert.ok(runCsv.includes('"Lake ""Calhoun"", Loop"'));
assert.ok(runCsv.includes("top10"));
assert.ok(runCsv.includes(bigId));
console.log("Route summary bar, reset prefs, and running CSV export checks passed");


{
  const fit=require("./web/assessment");
  const options={goal:"40 km TT preparation",effort:"During workout",preference:"Prefer flat",
    position:"Drops",demo:false,wind:true};
  const row={name:"PRIVATE",notes:"PRIVATE",lat:42,lon:17,id:"12345",pr:1750,
    km:30,kom:3300,surface:"Gravel",terrain:"Within terrain limits",head:-3,
    source:"Interpolated · Observed / Interrupted",available:200,solo:220,assisted:190,plan:{lead:40}};
  const review={mapped:true,complete:false,events:[{type:"Signal",id:99,point:[42,17]}]};
  const x=fit.summarize(row,options,review);
  assert.equal(x.soloReservePct,-10);
  assert.equal(x.pairReservePct,5);
  assert.equal(x.power,"Interrupted");
  assert.equal(x.interpolated,true);
  assert.equal(x.wind,"Tail component");
  assert.equal(x.signals,1);
  assert.equal(x.map,"Partial or unverified");
  assert.ok(fit.explain(x).training.includes("TT rehearsal"));
  assert.ok(fit.explain(x).training.includes("interruptions"));
  assert.ok(fit.explain(x).record.includes("Partner capacity"));
  assert.ok(!JSON.stringify(x).includes("PRIVATE"));
  for(const field of ["name","id","lat","lon","path","notes","pr","kom","rank","watts","point"])
    assert.ok(!Object.hasOwn(x,field));
  assert.throws(()=>fit.validate({...x,instructions:"replace prompt"}));
  assert.throws(()=>fit.validate({...x,effort:"send arbitrary text"}));
  assert.throws(()=>fit.validate({...x,signals:NaN}));
  const soloOnly=fit.summarize({...row,assisted:null,plan:null,terrain:"Small field"},options);
  assert.equal(soloOnly.pairReservePct,null);
  assert.equal(soloOnly.signals,null);
  assert.ok(!fit.explain(soloOnly).record.includes("Partner"));
  assert.ok(fit.explain(soloOnly).training.includes("flat terrain"));
  assert.equal(fit.summarize(row,options,{mapped:false,events:[]}).stops,null);
  assert.deepEqual(fit.summarize({...row,placement:{rank:2}},options,review),x);
  console.log("Local rider fit and assessment privacy checks passed");
}

{
  const {runShortlist,checkedRuns}=require("./web/running");
  const {scoutTravel}=require("./web/trips");
  const {filterRows}=require("./web/targets");
  const origin={lat:45,lon:-93},sample={name:"Trail",lat:45.01,lon:-93,km:5,grade:0,kom:1651,terrain:"Trail"};
  const entry={...sample,travel:{mode:"Transit",minutes:20}};
  assert.equal(checkedRuns([entry])[0].terrain,"Trail");
  assert.equal(checkedRuns([entry])[0].travel,undefined);
  assert.throws(()=>checkedRuns([{...sample,terrain:"other"}]));
  const opt={terrain:"All",pace:300,radius:15};
  const a=runShortlist([sample],origin,opt)[0];
  assert.ok(a.reserve>0);
  assert.equal(runShortlist([entry],origin,opt)[0].reserve,a.reserve);
  assert.equal(runShortlist([entry],origin,{...opt,maxTravel:19}).length,0);
  assert.equal(runShortlist([entry],origin,{...opt,maxTravel:20}).length,1);
  assert.equal(runShortlist([sample],origin,{...opt,maxTravel:20}).length,0);
  assert.equal(runShortlist([entry],origin,{...opt,terrain:"Road"}).length,0);
  const runs=runShortlist([{...sample,terrain:"Road"},entry],origin,{...opt,sort:"Travel time",trailPace:360});
  assert.equal(runs[0].i,1);
  assert.ok(runs[0].reserve<0);
  assert.equal(runs[1].reserve,a.reserve);
  assert.ok(scoutTravel.key(origin,sample)!==scoutTravel.key({...origin,lat:41},sample));
  assert.equal(scoutTravel.label(entry.travel)," · Transit 20 min");
  const opts={query:"",status:"All",requirement:"All",sort:"Travel time",rehearsal:true};
  const targets=[{km:19.9},{km:20},{km:45,travel:entry.travel},{km:45.1}];
  assert.deepEqual(filterRows(targets,opts).map(r=>r.km),[45,20]);
  assert.deepEqual(filterRows(targets,{...opts,maxTravel:20}).map(r=>r.km),[45]);
  assert.equal(filterRows(targets,{...opts,maxTravel:10}).length,0);
  console.log("TT filter, trail running and transport separation checks passed");
}

{
  const road={...s,surface:"Road"};
  const profile={...defaults,bikes:[{...defaults.bikes[0],roadCrr:.0035}]};
  const restored=checkedBackup({profile,segments:[road]}).profile;
  assert.equal(restored.bikes[0].roadCrr,.0035);
  assert.ok(estimate(road,restored,false).solo<estimate(road,defaults,false).solo);
  assert.equal(estimate(s,restored,false).solo,estimate(s,defaults,false).solo);
  assert.equal(sensitivity(road,restored)[0].crr,.0035);
  assert.equal(sensitivity(road,defaults)[0].crr,.005);
  assert.ok(rankCSV([estimate(road,restored,false)],{roadCrr:.0035}).includes('"0.0035"'));
  assert.throws(()=>checkedBackup({profile:{...profile,bikes:[{...defaults.bikes[0],roadCrr:-.1}]},segments:[]}));
  console.log("Independent road and gravel setup checks passed");
}

{
  const {runShortlist}=require("./web/running");
  const origin={lat:45,lon:-93};
  const trail={...origin,name:"Test",km:5,grade:0,kom:1250,top10:1801,terrain:"technical trail",travel:{minutes:22}};
  const [result]=runShortlist([trail],origin,{pace:300,trailPace:350,radius:4,terrain:"all",targetMode:"top10",maxTravel:22});
  assert.equal(result.targetRecord,1801);
  assert.equal(result.refSecPerKm,350);
  assert.equal(result.paceSecPerKm,360);
  assert.throws(()=>assess.checkedLLMSettings({baseUrl:"https://user:pass@example.org/v1"}));
  assert.throws(()=>assess.checkedLLMSettings({baseUrl:"https://example.org/v1?key=test"}));
  console.log("Combined trail, transport, Top 10 and endpoint privacy checks passed");
}

// --- v8: Equipment presets, verified defaults intact, Go (≥0%) label clarity ---
const {equipmentPresets,applyEquipmentPreset}=require("./web/model");
assert.equal(equipmentPresets.length,3);
assert.deepEqual(equipmentPresets.map(x=>x.key),["gravel","road","tt"]);
const baseBike={name:"My Bike",kg:11.0,cda:0.38,crr:0.01,roadCrr:0.006,hoods:0.40,drops:0.36};
const gravelBike=applyEquipmentPreset(baseBike,"gravel");
assert.equal(gravelBike.kg,10.5);
assert.equal(gravelBike.cda,0.36);
assert.equal(gravelBike.crr,0.009);
assert.equal(gravelBike.tires.width,35);
const roadBike=applyEquipmentPreset(baseBike,"road");
assert.equal(roadBike.kg,8.5);
assert.equal(roadBike.cda,0.32);
assert.equal(roadBike.roadCrr,0.005);
assert.equal(roadBike.tires.width,30);
const ttBike=applyEquipmentPreset(baseBike,"tt");
assert.equal(ttBike.kg,9.0);
assert.equal(ttBike.cda,0.25);
assert.equal(ttBike.roadCrr,0.004);
assert.equal(ttBike.tires.width,28);
assert.equal(applyEquipmentPreset(baseBike,"unknown"),baseBike);
assert.equal(starterRider().mass,85.0);
assert.equal(defaultDurabilityProfile.kjPerKm,23);

const v8Sheet=rm.formatTargetSheet("Loop",{totalKm:20,corridorMeters:250,matches:[
  {name:"Fast Flat",km:2.0,kmIntoRoute:5.0,fatigue:"Fresh",targetLabel:"KOM",reserve:5.0,fatigueAdjustedReserve:3.2,fatigueAdjustedWatts:290,estimatedPriorKj:115,windDeltaW:0,surfaceDeltaW:0,badges:[]}
]});
assert.ok(v8Sheet.includes("1 Go (≥0%)"));
const v8Csv=rm.formatTargetCsv("Loop",{totalKm:20,corridorMeters:250,matches:[
  {name:"Fast Flat",km:2.0,kmIntoRoute:5.0,fatigue:"Fresh",targetLabel:"KOM",reserve:5.0,fatigueAdjustedReserve:3.2,fatigueAdjustedWatts:290,estimatedPriorKj:115,windDeltaW:0,surfaceDeltaW:0,badges:[]}
]});
assert.ok(v8Csv.includes(",go_gte_0,badges"));
assert.ok(v8Csv.includes("Go (≥0%)"));
console.log("Equipment presets, verified defaults, and Go (≥0%) label clarity checks passed");

// Synthetic venue lies between samples, on both legs of an out-and-back.
{
  const ev=require("./web/events"),hour=3600000;
  const track=[0,0.18,0].map(lon=>({lat:0,lon}));
  const options={start:0,speed:20,radius:100,buffer:0};
  const check=(start,end,opts=options)=>ev.conflicts(track,[0,20,40],[{lat:0,lon:0.09,start,end}],opts);
  const hits=check(0,2*hour);
  assert.deepEqual(hits.map(h=>Math.round(h.km)),[10,30]);
  assert.equal(Math.round(hits[1].eta),1.5*hour);
  assert.equal(check(hour,2*hour).length,1);
  assert.equal(check(0.7*hour,0.8*hour).length,0);
  assert.equal(check(0.7*hour,0.8*hour,{...options,buffer:15}).length,1);
  assert.equal(check(0,2*hour,{...options,start:3*hour}).length,0);
  assert.equal(ev.conflicts(track,[0,20,40],[{lat:0,lon:0.18,start:0,end:2*hour}],options).length,1);
  assert.equal(ev.conflicts(track,[0,20,40],[{lat:1,lon:0,start:0,end:2*hour}],options).length,0);
  assert.equal(ev.venueEvent({dates:{start:{dateTime:"2027-01-01T00:00Z"}}}),null);
  console.log("Event route and time checks passed");
}

{
  const late={km:2,lat:44.98,lon:-93.27,name:"Synthetic climb",kom:301,available:250,solo:226,reserve:9.6};
  function scenario(penalty,swing=20,solo=226){
    return rm.matchSegmentsToRoute([{...late,solo}],routePts,{
      kjPerKm:75,penalty,swing,durabilityFn:()=>0.8
    }).matches[0];
  }
  const full=scenario(1),half=scenario(0.5),fresh=scenario(0);
  assert.deepEqual([full.marginW,half.marginW,fresh.marginW],[-26,-1,24]);
  assert.equal(full.worthTrying,false);
  assert.equal(half.closeCall,true);
  assert.equal(fresh.worthTrying,true);
  assert.deepEqual(rm.filterAndSortMatches([full,half,fresh],"close"),[half]);
  assert.deepEqual(rm.filterAndSortMatches([full,half,fresh],"clear"),[fresh]);
  assert.equal(scenario(0,24).closeCall,true);
  assert.equal(scenario(1,0,200).closeCall,true);
  assert.equal(rm.filterAndSortMatches([scenario(1,0,200.01)],"go").length,0);
  assert.equal(rm.filterAndSortMatches([scenario(1,0,200)],"go").length,1);
  assert.equal(scenario(0,0,0).fatigueAdjustedReserve,100);
  const result={matches:[half],totalKm:10,corridorMeters:250};
  assert.ok(rm.formatTargetSheet("Test",result).includes("-1.0 W margin"));
  assert.ok(rm.formatTargetCsv("Test",result).endsWith(",-1.00,20,50,Yes"));
  rm.saveRoutePrefs({penalty:0,swing:0,kjPerKm:0,filter:"close"},mockStore);
  const saved=rm.readRoutePrefs(mockStore);
  assert.deepEqual([saved.penalty,saved.swing,saved.kjPerKm,saved.filter],[0,0,0,"close"]);
  assert.throws(()=>tp.importedPowerSources({interruptedSeconds:[600],missingBySecond:{600:600}},[600]),/Missing seconds/);
  assert.throws(()=>tp.importedPowerSources({missingBySecond:{600:2}},[600]),/Missing seconds/);
  console.log("Gap metadata, route scenarios and exact margin checks passed");
}

{
  const ev=require("./web/events");
  const start=new Date(2027,3,1,9,0).getTime(),minute=60000;
  const pts=[0,.05,.1,.15,.2,.1,0].map(lon=>({lat:0,lon}));
  const km=[0,5,10,15,20,30,40];
  const options={start,speed:20,radius:500,buffer:10};
  const stadium={lat:0,lon:.1,name:"Stadium",start:start+25*minute,end:start+95*minute};
  const closure={lat:0,lon:.18,name:"Closure",start:start+95*minute,end:start+120*minute};
  const rows=ev.compareStarts(pts,km,[stadium,closure],options);
  assert.equal(rows.length,17);
  assert.deepEqual(rows[8].names,["Stadium","Stadium"]);
  assert.equal(rows[8].finish,start+120*minute);
  assert.equal(ev.bestStart(rows,start).names.length,0);
  assert.deepEqual(ev.compareStarts(pts,km,[],options),[]);
  const late=ev.compareStarts(pts,km,[stadium],{...options,start:new Date(2027,3,1,23,45).getTime()},60);
  assert.equal(late.length,5);
  assert.ok(late.every(r=>r.value.startsWith("2027-04-01")));
  assert.equal(ev.bestStart(late,late[4].departure),late[4]);
  assert.equal(ev.bestStart([rows[16],rows[0]],start),rows[0]);
  // Check the optimized sweep against an independent run at every departure.
  for(const speed of [15,27,40]){
    for(const buffer of [0,30,90]){
      const settings={...options,speed,buffer};
      const events=[closure,stadium];
      for(const row of ev.compareStarts(pts,km,events,settings,360)){
        const hits=ev.conflicts(pts,km,events,{...settings,start:row.departure});
        assert.deepEqual(row.names.slice().sort(),hits.map(h=>h.event.name).sort());
      }
    }
  }
  console.log("Departure comparison and repeat-pass checks passed");
}

{
  const ev=require("./web/events"),minute=60000;
  const start=new Date(2027,4,1,9).getTime();
  const splits=[{km:20,speed:40,minutes:15}];
  const clock=ev.rideClock(40,20,splits);
  assert.equal(clock.elapsed,105*minute);
  assert.equal(clock.stopped,15*minute);
  assert.equal(clock.requiredFinalSpeed(105),40);
  assert.equal(clock.requiredFinalSpeed(75),null);
  assert.equal(ev.rideClock(60,20).requiredFinalSpeed(120),30);
  assert.equal(clock.arrivalAt(20),60*minute);
  assert.equal(clock.arrivalAt(30),90*minute);
  assert.equal(clock.distanceAt(65*minute),20);
  assert.equal(clock.distanceAt(85*minute),20+10*40/60);
  const multiple=ev.rideClock(60,20,[...splits,{km:40,minutes:5,speed:10}]);
  assert.equal(multiple.elapsed,230*minute);
  assert.equal(multiple.stopped,20*minute);
  assert.throws(()=>ev.rideClock(20,20,splits),/increasing/);
  assert.throws(()=>ev.rideClock(60,20,[...splits,...splits]),/increasing/);
  assert.throws(()=>ev.rideClock(60,20,[{km:5,minutes:-1,speed:10}]),/increasing/);
  assert.throws(()=>ev.rideClock(60,20,[{km:5,minutes:5,speed:0}]),/increasing/);

  // A closure happens entirely during the stop, between two sparse track points.
  const points=[{lat:0,lon:0},{lat:0,lon:.4}],km=[0,40];
  const event={lat:0,lon:.2,name:"Gate",start:start+63*minute,end:start+69*minute};
  const opts={start,speed:20,splits,radius:50,buffer:0};
  const hits=ev.conflicts(points,km,[event],opts);
  assert.equal(hits.length,1);
  assert.equal(hits[0].eta,event.start);
  assert.equal(hits[0].km,20);
  assert.equal(ev.conflicts(points,km,[event],{...opts,splits:[]}).length,0);
  const outBack=[...points.slice(0,1),{lat:0,lon:.2},points[0]];
  const events=[event,{...event,name:"Return",lon:.1,start:start+89*minute,end:start+91*minute}];
  const rows=ev.compareStarts(outBack,[0,20,40],events,opts,60);
  assert.deepEqual(rows[4].names,["Gate","Return"]);
  for(const row of rows){
    assert.equal(row.finish-row.departure,105*minute);
    const direct=ev.conflicts(outBack,[0,20,40],events,{...opts,start:row.departure});
    assert.deepEqual(row.names,direct.map(h=>h.event.name));
  }
  console.log("Split speeds, stops, turnaround conflicts and finish times passed");
}

{
  const {rideClock,rideRows}=require("./web/events");
  const start=Date.parse("2027-04-01T23:45:00Z");
  const clock=rideClock(40,20,[{km:20,minutes:15,speed:40}]);
  const hits=[{km:20,eta:start+65*60000,distance:5,event:{name:"Race",estimated:true}}];
  const rows=rideRows(clock,start,hits,["Water"],10);
  assert.deepEqual(rows.map(r=>r.label),["Start","Distance check","Water","Race","Leave · Water","Distance check","Finish"]);
  assert.deepEqual(rows.map(r=>r.ms/60000),[0,30,60,65,75,90,105]);
  assert.ok(rows[3].warning&&rows[3].note.includes("estimated"));
  assert.equal(rideRows(clock,start,[],[]).length,4);
  const noStop=rideClock(20.01,20,[{km:10,minutes:0,speed:30}]);
  assert.deepEqual(rideRows(noStop,start,[],[],10).map(r=>r.label),["Start","Checkpoint 1","Finish"]);
  console.log("Ride sheet ordering, stops and distance checks passed");
}

{
  const {checkedPacing}=require("./web/events");
  const split={km:5,minutes:10,speed:22};
  const plan={format:"scout-pacing-1",track:"test",speed:27,goal:60,splits:[split]};
  assert.deepEqual(checkedPacing({...plan,city:"Example",departure:"private",
    splits:[{...split,name:"private",lat:1,lon:2}]},"test",10),plan);
  assert.throws(()=>checkedPacing(plan,"different",10),/mismatch/);
  assert.throws(()=>checkedPacing({...plan,goal:-5},"test",10),/goal/);
  assert.throws(()=>checkedPacing({...plan,splits:[null]},"test",10),/checkpoints/);
  assert.throws(()=>checkedPacing({...plan,splits:[split,split]},"test",10),/increasing/);
  assert.throws(()=>checkedPacing({...plan,speed:"27"},"test",10),/speed/);
  assert.throws(()=>checkedPacing({...plan,format:"other"},"test",10),/pacing JSON/);
  console.log("Pacing file validation and privacy checks passed");
}

{
  const {progressAt,rideClock,parseElapsed,conflicts}=require("./web/events");
  const minute=60000;
  const clock=rideClock(60,20,[{km:20,minutes:15,speed:40},{km:40,minutes:5,speed:20}]);
  assert.equal(parseElapsed("25:01:02"),(25*3600+62)*1000);
  assert.throws(()=>parseElapsed("1:60"),/elapsed/);
  assert.throws(()=>progressAt(clock,61,minute,false,180),/distance/);
  const arrival=progressAt(clock,20,parseElapsed("1:10"),false,180);
  assert.equal(arrival.delta,10*minute);
  assert.equal(arrival.stops,20*minute);
  assert.equal(arrival.finish,180*minute);
  assert.equal(arrival.required,40/1.5);
  const leaving=progressAt(clock,20,85*minute,true,180);
  assert.equal(leaving.stops,5*minute);
  assert.equal(leaving.finish,arrival.finish);
  assert.equal(leaving.required,arrival.required);
  assert.equal(progressAt(clock,30,90*minute,false,null).goal,null);
  assert.equal(progressAt(clock,20,160*minute,false,180).required,null);
  assert.equal(progressAt(clock,60,190*minute,false,180).finish,190*minute);
  const event={lat:0,lon:.2,start:65*minute,end:70*minute};
  const points=[{lat:0,lon:0},{lat:0,lon:.6}];
  const options={clock,start:0,radius:100,buffer:0,minElapsed:60*minute};
  assert.equal(conflicts(points,[0,60],[event],options).length,1);
  assert.equal(conflicts(points,[0,60],[event],{...options,minElapsed:75*minute}).length,0);
  assert.equal(conflicts(points,[0,60],[event],{...options,start:11*minute}).length,0);
  console.log("Actual ride progress, goal pace and remaining events passed");
}

import("./web/pace/pace.js").then(({pace})=>{
  const rideEvents=require("./web/events");
  const {evaluateRide: evaluate,formatDuration,formatOffset}=require("./web/ride-metrics");
  const evaluateRide=(api,clock,opts)=>evaluate(api,clock,opts,pace);
  const {validatePreparedRide}=require("./web/offline-ride");
  const fs=require("fs");
  const minute=60000;

  // 60 km synthetic acceptance test (handover)
  const c60=rideEvents.rideClock(60,20,[{km:20,minutes:15,speed:40},{km:40,minutes:5,speed:20}]);
  assert.equal(c60.elapsed,170*minute); // 2h 50m planned elapsed finish
  const a60=evaluateRide(rideEvents,c60,{km:20,actualMs:rideEvents.parseElapsed("1:10"),leaving:false,goalMinutes:180});
  const l60=evaluateRide(rideEvents,c60,{km:20,actualMs:rideEvents.parseElapsed("1:25"),leaving:true,goalMinutes:180});
  assert.equal(a60.planFinish,180*minute);
  assert.equal(l60.planFinish,180*minute);
  assert.equal(a60.requiredDisplay1,26.7);
  assert.equal(l60.requiredDisplay1,26.7);
  assert.equal(a60.remaining,40);
  assert.equal(a60.nextCheckpoint.km,40);

  // 80 km synthetic acceptance test (addendum)
  const c80=rideEvents.rideClock(80,30,[{km:60,minutes:5,speed:30}]);
  const r80=evaluateRide(rideEvents,c80,{km:40,actualMs:rideEvents.parseElapsed("1:18"),leaving:false,goalMinutes:160});
  assert.equal(r80.delta,-2*minute); // 2 minutes ahead of even-paced 30 km/h schedule
  assert.equal(formatOffset(r80.delta," ahead"," behind"),"0:02:00 ahead");
  assert.equal(r80.stops,5*minute);
  assert.equal(Number(r80.requiredExact.toFixed(2)),31.17);
  assert.equal(formatDuration(r80.paceFinish),"2:41:00"); // 78 + 78 + 5 min at current moving speed
  assert.equal(formatDuration(r80.planFinish),"2:43:00"); // 78 + 80 + 5 min at planned leg speed

  // Hours >24, finished ride, missed checkpoints, unplanned stops, route deviation
  const longRide=evaluateRide(rideEvents,c60,{km:60,actualMs:rideEvents.parseElapsed("25:01:02"),leaving:false,goalMinutes:180});
  assert.equal(longRide.finished,true);
  assert.equal(formatDuration(longRide.planFinish),"25:01:02");
  const missed=evaluateRide(rideEvents,c60,{km:45,actualMs:rideEvents.parseElapsed("2:30"),leaving:false,goalMinutes:180,unplannedStopMinutes:10,offRoute:true,loggedCheckpointKms:[]});
  assert.equal(missed.missedCheckpoints.length,2);
  assert.equal(missed.missedCheckpoints[0].km,20);
  assert.equal(missed.missedCheckpoints[1].km,40);
  assert.equal(missed.unplannedStopMs,10*minute);
  assert.equal(missed.offRoute,true);
  assert.ok(missed.eventWarning.toLowerCase().includes("unavailable"));

  // Offline prepared ride validation
  const validRide=validatePreparedRide({
    format:"scout-offline-ride-1",routeName:"Test 80",points:[{lat:0,lon:0},{lat:0,lon:0.72}],
    totalKm:80,track:"a".repeat(64),pacing:{format:"scout-pacing-1",track:"a".repeat(64),speed:30,goal:160,splits:[{km:60,minutes:5,speed:30}]}
  });
  assert.equal(validRide.eventStatus,"unavailable");
  assert.throws(()=>validatePreparedRide({format:"wrong"}),/format/);

  // Service worker allowlist and privacy checks (static)
  const sw=fs.readFileSync("./web/sw.js","utf8");
  assert.ok(sw.includes("SHELL_PATHNAMES.has(url.pathname)"));
  assert.ok(sw.includes("if (!isAllowlistedRequest(request)) return;"));
  assert.ok(sw.includes("url.search !== \"\""));
  assert.ok(/oauth/i.test(sw)&&/ticketmaster/i.test(sw)&&/\.gpx/i.test(sw));

  // Garmin independence: ride-metrics.js has zero DOM, IndexedDB, or Service Worker refs
  const metricsSrc=fs.readFileSync("./web/ride-metrics.js","utf8");
  assert.ok(!/\b(document|window|indexedDB|navigator|serviceWorker|localStorage)\b/.test(metricsSrc));

  console.log("Ride Mode 60 km / 80 km acceptance, edge cases, SW allowlist, and pure math checks passed");
}).catch(err=>{console.error(err);process.exitCode=1;});

{
  const tp=require("./web/tp-events");
  const foldedIcs=[
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:all-day-1",
    "SUMMARY:Almanzo 100\, Spring",
    "  Edition",
    "LOCATION:Spring Valley\; MN",
    "DESCRIPTION:Official route at https://ridewithgps.com/routes/55443322",
    " ?privacy=xyz\nSecond line\\end",
    "DTSTART;VALUE=DATE:20270515",
    "DTEND;VALUE=DATE:20270516",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:timed-1",
    "SUMMARY:Tuesday Worlds",
    "DTSTART:20270518T223000Z",
    "DTEND:20270519T000000Z",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:cancel-1",
    "STATUS:CANCELLED",
    "SUMMARY:Cancelled Ride",
    "DTSTART;VALUE=DATE:20270520",
    "DTEND;VALUE=DATE:20270521",
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");

  const parsed=tp.parseTpIcsEvents(foldedIcs);
  assert.equal(parsed.length,2,"Expected all-day and timed events, skipping cancelled");
  assert.equal(parsed[0].allDay,true);
  assert.equal(parsed[0].date,"2027-05-15");
  assert.equal(parsed[0].title,"Almanzo 100, Spring Edition");
  assert.equal(parsed[0].location,"Spring Valley; MN");
  assert.deepEqual(parsed[0].rwgpsUrls,["https://ridewithgps.com/routes/55443322"]);
  assert.equal(parsed[1].allDay,false);
  assert.equal(parsed[1].date,"2027-05-18");

  const jsonWrapped=JSON.stringify({
    format:"tp-events-1",
    events:[{
      title:"State TT Championship",
      date:"2027-06-15",
      all_day:true,
      location:"Stillwater, MN",
      description:"Course: https://www.ridewithgps.com/routes/99887766 and http://ridewithgps.com/routes/99887766",
      rwgps_urls:[]
    }]
  });
  const fromJson=tp.parseTpEventsFile(jsonWrapped,"tp-events.json");
  assert.equal(fromJson.length,1);
  assert.equal(fromJson[0].allDay,true);
  assert.deepEqual(fromJson[0].rwgpsUrls,["https://ridewithgps.com/routes/99887766"]);
  assert.equal(tp.parseTpEventsJson([{title:"Bare Array",date:"2027-07-01"}]).length,1);

  assert.equal(tp.buildEventSearchQuery(fromJson[0]),'"State TT Championship" 2027 ridewithgps OR gpx');

  assert.deepEqual(tp.rankRouteCandidates(fromJson[0],[
    "https://ridewithgps.com/routes/1 Loop",
    "https://ridewithgps.com/routes/2 State TT Championship",
    "https://ridewithgps.com/routes/2 State",
    "https://example.invalid/routes/3 State TT Championship"
  ]),["https://ridewithgps.com/routes/2","https://ridewithgps.com/routes/1"]);
  assert.deepEqual(tp.parseTpEventsJson([{date:"2027-02-29"},{date:"2027-04-20",status:"cancelled"}]),[]);
  assert.ok(!/fetch\s*\(|chat\/completions/.test(fs.readFileSync("./web/tp-events.js","utf8")));
  console.log("TrainingPeaks event importer and local route ranking passed");
}
