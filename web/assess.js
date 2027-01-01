"use strict";
const defaultLLMSettings={
  baseUrl:"https://api.openai.com/v1",
  model:"gpt-4o-mini",
  apiKey:""
};

function normalizeBaseUrl(raw){
  const value=String(raw??"").trim().replace(/\/+$/,"");
  if(!value)return defaultLLMSettings.baseUrl;
  let parsed;
  try{ parsed=new URL(value); }
  catch{ throw Error("Enter a valid http:// or https:// LLM base URL."); }
  if(!["http:","https:"].includes(parsed.protocol))
    throw Error("LLM base URL must use http:// or https://.");
  if(parsed.username||parsed.password||parsed.search||parsed.hash)throw Error("Use a base URL without credentials, queries or fragments.");
  return value;
}

// Excludes apiKey by default so exported or shared backups never leak credentials.
function checkedLLMSettings(input,includeKey=false){
  const src=input&&typeof input==="object"?input:{};
  const out={
    baseUrl:normalizeBaseUrl(src.baseUrl),
    model:String(src.model??defaultLLMSettings.model).trim().slice(0,120)||defaultLLMSettings.model
  };
  if(includeKey)out.apiKey=String(src.apiKey??"").trim().slice(0,500);
  return out;
}

function assessmentEndpoint(baseUrl){
  return normalizeBaseUrl(baseUrl)+"/chat/completions";
}

function llmErrorMessage(status,detail){
  if(status===401||status===403)return "Authentication failed ("+status+"). Check your server credentials and endpoint permissions.";
  if(status===429)return "Rate limit exceeded (429). Wait a moment before scanning again.";
  if(status>=400)return "LLM request failed ("+status+")"+(detail?": "+detail.slice(0,180):".");
  return detail||"LLM request failed.";
}

const MAX_LEADERBOARD_IMAGE_BYTES=10*1024*1024;

function readStoredLLMSettings(){
  try{
    const saved=JSON.parse(localStorage.getItem("gravel-llm-settings-v1")||"{}");
    return {...defaultLLMSettings,...checkedLLMSettings(saved)};
  }catch{ return {...defaultLLMSettings}; }
}

function readImageFileAsDataUrl(file,maxBytes=MAX_LEADERBOARD_IMAGE_BYTES){
  return new Promise((resolve,reject)=>{
    if(!file)return reject(Error("Choose a leaderboard screenshot image."));
    if(!file.type||!file.type.startsWith("image/"))
      return reject(Error("Choose an image file (PNG, JPEG, WebP, etc.)."));
    if(file.size>maxBytes)
      return reject(Error("Image exceeds "+Math.round(maxBytes/(1024*1024))+" MB limit. Choose a smaller screenshot."));
    if(typeof FileReader==="undefined")
      return reject(Error("FileReader is unavailable in this environment."));
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result||""));
    reader.onerror=()=>reject(Error("Could not read the selected image file."));
    reader.readAsDataURL(file);
  });
}

function buildLeaderboardVisionPayload({imageDataUrl,model,sport="Cycling"}){
  if(typeof imageDataUrl!=="string"||!/^data:image\/[a-z0-9.+-]+;base64,/i.test(imageDataUrl))
    throw Error("Image must be a base64-encoded data:image/* URL.");
  const resolvedModel=String(model||defaultLLMSettings.model).trim().slice(0,120)||defaultLLMSettings.model;
  return {
    model:resolvedModel,
    temperature:0,
    messages:[
      {
        role:"system",
        content:'You extract Strava segment leaderboard times from screenshots. Return STRICT JSON only (no prose, no markdown): {"rank1": <integer seconds or null>, "top10": <integer seconds or null>, "count": <integer visible rows>, "confidence": "high"|"medium"|"low", "notes": <short string>}. Convert displayed times (s, m:ss, h:mm:ss) to integer seconds. Never guess, interpolate, or invent #10 if fewer than 10 ranks are visible; set top10 to null and count to the actual number of visible ranks.'
      },
      {
        role:"user",
        content:[
          {type:"text",text:`Extract the #1 and #10 times in integer seconds from this ${sport} Strava segment leaderboard screenshot. Return only strict JSON.`},
          {type:"image_url",image_url:{url:imageDataUrl}}
        ]
      }
    ]
  };
}

function parseLeaderboardVisionJSON(rawText){
  if(typeof rawText!=="string"||!rawText.trim())
    throw Error("Vision model returned empty content.");
  let cleaned=rawText.trim();
  const fenced=cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if(fenced)cleaned=fenced[1].trim();
  let parsed;
  try{ parsed=JSON.parse(cleaned); }
  catch{ throw Error("Vision model returned malformed JSON. Try again or paste the leaderboard text."); }
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))
    throw Error("Vision model JSON must be an object.");
  const count=parsed.count;
  if(!Number.isInteger(count)||count<0)
    throw Error("Vision model JSON is missing a valid visible row count.");
  if(count<10)
    throw Error(`Only ${count} row${count===1?"":"s"} visible in screenshot — all 10 ranks are required to extract Top 10.`);
  const validSec=v=>Number.isInteger(v)&&v>=2&&v<=86400;
  if(parsed.top10==null)
    throw Error("Screenshot did not yield a #10 cutoff time.");
  if(!validSec(parsed.top10))
    throw Error("Extracted Top 10 time must be an integer between 2 and 86400 seconds.");
  let rank1=parsed.rank1??null;
  if(rank1!=null){
    if(!validSec(rank1))
      throw Error("Extracted #1 time must be an integer between 2 and 86400 seconds.");
    if(parsed.top10<rank1)
      throw Error("Extracted Top 10 time cannot be faster than #1.");
  }
  const conf=["high","medium","low"].includes(parsed.confidence)?parsed.confidence:"low";
  const notes=typeof parsed.notes==="string"?parsed.notes.trim().slice(0,300):"";
  return {rank1,top10:parsed.top10,count,confidence:conf,notes};
}

async function extractTop10FromScreenshot({imageDataUrl,settings,sport="Cycling",fetchImpl=typeof fetch==="function"?fetch:null}){
  if(!fetchImpl)throw Error("Fetch API is unavailable in this environment.");
  const full=checkedLLMSettings(settings,true);
  const endpoint=assessmentEndpoint(full.baseUrl);
  if(!full.apiKey&&/^https:\/\/api\.openai\.com\b/i.test(full.baseUrl))
    throw Error("Set a keyless endpoint or server-side proxy under Screenshot Top 10 parser on the cycling page.");
  const payload=buildLeaderboardVisionPayload({imageDataUrl,model:full.model,sport});
  const headers={"Content-Type":"application/json"};
  if(full.apiKey)headers.Authorization="Bearer "+full.apiKey;
  let response;
  try{
    response=await fetchImpl(endpoint,{
      method:"POST",redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",
      headers,
      body:JSON.stringify(payload)
    });
  }catch(err){
    throw Error("Network or CORS error calling "+endpoint+". For local models (Ollama/LM Studio), confirm CORS is enabled. ("+(err?.message||"fetch failed")+")");
  }
  if(!response.ok){
    let detail="";
    try{
      const body=await response.json();
      detail=body?.error?.message||body?.message||"";
    }catch{}
    if(/image_url|vision|multimodal|image input|does not support image/i.test(detail))
      throw Error("Selected model ("+full.model+") does not support image input. Switch to a vision-capable model in Screenshot Top 10 parser.");
    throw Error(llmErrorMessage(response.status,detail));
  }
  const data=await response.json();
  const text=data?.choices?.[0]?.message?.content;
  const extracted=parseLeaderboardVisionJSON(text);
  return {...extracted,model:data?.model||full.model,endpoint};
}

if(typeof module!=="undefined")module.exports={
  defaultLLMSettings,normalizeBaseUrl,checkedLLMSettings,assessmentEndpoint,
  llmErrorMessage,MAX_LEADERBOARD_IMAGE_BYTES,readStoredLLMSettings,
  readImageFileAsDataUrl,buildLeaderboardVisionPayload,parseLeaderboardVisionJSON,
  extractTop10FromScreenshot
};
