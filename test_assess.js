"use strict";
// Offline loopback integration. No provider, credentials or real segment data required.
const assert=require("node:assert/strict");
const {settings,createServer,assess}=require("./assess");
const fit=require("./web/assessment");
async function run(){
  const env={SCOUT_LLM_MODEL:"mock",SCOUT_LLM_BASE_URL:"http://127.0.0.1:11434/v1/",SCOUT_LLM_API_KEY:"dummy"};
  assert.throws(()=>settings({...env,SCOUT_LLM_BASE_URL:"http://example.org"}));
  assert.throws(()=>settings({...env,SCOUT_LLM_BASE_URL:"https://user:pass@example.org"}));
  assert.throws(()=>settings({...env,SCOUT_LLM_BASE_URL:"https://example.org?key=oops"}));
  const config=settings(env);
  const facts=fit.summarize({km:1,kom:91,surface:"Road",solo:250,available:300,source:"Observed"},
    {goal:"Record attempt",effort:"Unknown",preference:"Prefer flat",position:"Drops",demo:true});
  const calls=[];
  const server=createServer(config,async(url,opts)=>{
    calls.push({url,opts});
    if(calls.length>1)throw Error("private provider failure");
    return {ok:true,json:async()=>({choices:[{message:{content:"Example reply"}}]})};
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const origin="http://127.0.0.1:"+server.address().port,endpoint=origin+"/api/assessment";
    const info=await (await fetch(endpoint)).json();
    assert.deepEqual(info,{model:"mock",provider:"http://127.0.0.1:11434"});
    assert.equal((await fetch(origin+"/")).status,200);
    // The browser helper shares its basename with the private Node server.
    const helper=await fetch(origin+"/assess.js");
    assert.equal(helper.status,200);
    assert.equal(await helper.text(),require("node:fs").readFileSync(require.resolve("./web/assess"),"utf8"));
    assert.equal((await fetch(origin+"/test_assess.js")).status,404);
    assert.equal((await fetch(origin+"/assessment.js")).status,200);
    const post=(input,headers={})=>fetch(endpoint,{method:"POST",body:JSON.stringify(input),
      headers:{"Content-Type":"application/json","X-Scout":"1",Origin:origin,
        "X-Scout-Target":encodeURIComponent(info.provider+" "+info.model),...headers}});
    assert.equal((await post(facts,{Origin:"https://example.org"})).status,403);
    assert.equal((await post(facts,{"X-Scout-Target":"changed"})).status,409);
    assert.equal((await post({...facts,notes:"private"})).status,400);
    const saved={...facts,demo:false};
    assert.equal((await post(saved)).status,400);
    await assert.rejects(assess(config,saved,async()=>{calls.push("unexpected");}),/fictional demo/);
    assert.equal(calls.length,0);
    assert.deepEqual(await (await post(facts)).json(),{text:"Example reply"});
    const {url,opts}=calls[0];
    assert.equal(url.href,"http://127.0.0.1:11434/v1/chat/completions");
    assert.equal(opts.redirect,"error");
    assert.equal(opts.headers.Authorization,"Bearer dummy");
    assert.deepEqual(JSON.parse(opts.body),{model:"mock",messages:[
      {role:"system",content:fit.instructions},{role:"user",content:JSON.stringify(facts)}]});
    const fail=await post(facts);
    assert.equal(fail.status,502);
    assert.deepEqual(await fail.json(),{});
    console.log("Assessment loopback checks passed");
  }finally{server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
