const assert = require("node:assert/strict");
const {estimate,capacity,defaults,validate,offset} = require("./web/model");
const s = validate({km:1,grade:0,lat:44.986,lon:-93.276,kom:101,surface:"Gravel",name:"Test"});
assert.equal(offset(s.lat,s.lon).dist,0);
assert.ok(Math.abs(offset(45.986,s.lon).dist-111.2)<0.1);
assert.equal(capacity(5,defaults.watts),900);
assert.equal(capacity(21600,defaults.watts),175);
assert.equal(capacity(21601,defaults.watts),null);
assert.equal(capacity(Math.sqrt(15*5),defaults.watts),810);
const solo=estimate(s,defaults,false), group=estimate(s,defaults,true);
assert.equal(solo.speed,10);
assert.equal(Math.round(solo.solo),306);
assert.ok(group.reserve>solo.reserve);
assert.equal(estimate(s,{...defaults,draft:0},true).reserve,solo.reserve);
assert.ok(estimate({...s,grade:1},defaults,true).assisted>group.assisted);
assert.ok(estimate({...s,surface:"Road"},defaults,true).assisted<group.assisted);
for (const change of [{kom:null},{kom:24000},{surface:"Unknown"},{grade:-20}])
  assert.equal(estimate({...s,...change},defaults,false).reserve,null);
for (const change of [{km:0},{kom:1},{id:"<b>"},{grade:NaN},{lon:181}])
  assert.throws(()=>validate({...s,...change}));
console.log("Ranking and validation checks passed");
