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
assert.equal(estimate({...pairSegment,kom:3599},defaults,false).plan,null);
assert.ok(estimate({...pairSegment,kom:3600},defaults,false).plan);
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
assert.ok(Math.abs(starter.mass/0.45359237-185)<.001);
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
