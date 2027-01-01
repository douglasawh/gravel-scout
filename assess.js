"use strict";
// Optional single-user server. Configuration and secrets stay outside web/.
const {validate,instructions}=require("./web/assessment");
const http=require("node:http"),fs=require("node:fs"),path=require("node:path");

function settings(env){
  const base=env.SCOUT_LLM_BASE_URL?.trim(),model=env.SCOUT_LLM_MODEL?.trim();
  if(!base||!model)throw Error("Set SCOUT_LLM_BASE_URL and SCOUT_LLM_MODEL.");
  const url=new URL(base.replace(/\/+$/,"")+"/chat/completions");
  const local=["localhost","127.0.0.1","[::1]"].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||!(url.protocol==="https:"||local&&url.protocol==="http:"))
    throw Error("Use HTTPS or loopback HTTP without credentials, query or fragment.");
  return {url,model,key:env.SCOUT_LLM_API_KEY};
}

function demoFacts(input){
  const facts=validate(input);
  if(facts.demo!==true)throw Error("Model commentary requires a fictional demo");
  return facts;
}

async function assess(config,input,send=fetch){
  const facts=demoFacts(input);
  const headers={"Content-Type":"application/json"};
  if(config.key)headers.Authorization="Bearer "+config.key;
  const response=await send(config.url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(60000),
    headers,body:JSON.stringify({model:config.model,messages:[
      {role:"system",content:instructions},{role:"user",content:JSON.stringify(facts)}]})});
  if(!response.ok)throw Error("Model request failed");
  const result=(await response.json()).choices?.[0]?.message?.content;
  if(typeof result!=="string"||!result.trim())throw Error("Empty response");
  return result.slice(0,5000);
}

function createServer(config,send){
  const types=new Map(Object.entries({".html":"text/html",".css":"text/css",".js":"text/javascript",
    ".svg":"image/svg+xml",".png":"image/png",".ico":"image/x-icon"}));
  let busy=false;
  const server=http.createServer(async(req,res)=>{
    const host=req.headers.host,route=req.url.split("?")[0],port=server.address().port;
    function reply(status,body,type="application/json"){
      res.writeHead(status,{"Content-Type":type,"Cache-Control":"no-store","X-Frame-Options":"DENY",
        "X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"});
      res.end(type==="application/json"?JSON.stringify(body):body);
    }
    if(!["localhost:"+port,"127.0.0.1:"+port].includes(host))return reply(403,{});
    if(req.method==="GET"){
      if(route==="/api/assessment")return reply(200,{provider:config.url.origin,model:config.model});
      const file=route==="/"?"index.html":route.slice(1),type=types.get(path.extname(file));
      if(!type||!/^\/[A-Za-z0-9_.-]*$/.test(route))return reply(404,{});
      return fs.readFile(path.join(__dirname,"web",file),(err,raw)=>err?reply(404,{}):reply(200,raw,type));
    }
    if(req.method!=="POST"||route!=="/api/assessment"||req.headers.origin!=="http://"+host||
       req.headers["content-type"]!=="application/json"||req.headers["x-scout"]!=="1")return reply(403,{});
    if(req.headers["x-scout-target"]!==encodeURIComponent(config.url.origin+" "+config.model))return reply(409,{});
    if(busy)return reply(429,{});
    busy=true;
    try{
      let raw="";
      req.setEncoding("utf8");
      for await(const part of req){raw+=part;if(raw.length>4096)return reply(413,{});}
      let input;
      try{input=demoFacts(JSON.parse(raw));}catch{return reply(400,{});}
      reply(200,{text:await assess(config,input,send)});
    }catch{reply(502,{});}finally{busy=false;}
  });
  return server;
}
if(require.main===module){
  const port=Number(process.env.PORT||8080);
  createServer(settings(process.env)).listen(port,"127.0.0.1",()=>{
    console.log("Gravel Scout at http://localhost:"+port);
  });
}
module.exports={settings,assess,createServer};
