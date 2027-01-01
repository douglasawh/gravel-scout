"use strict";

const RWGPS_URL_RE=/https?:\/\/(?:www\.)?ridewithgps\.com\/routes\/(\d+)/gi;

function validEventDate(value){
  const d=new Date(value+"T00:00:00Z");
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;
}

function unfoldIcsLines(text){
  const raw=String(text??"").replace(/^\uFEFF/,"");
  return raw.replace(/\r\n[ \t]/g,"").replace(/\n[ \t]/g,"").replace(/\r[ \t]/g,"");
}

function unescapeIcsValue(value){
  return String(value??"")
    .replace(/\\n/gi,"\n")
    .replace(/\\,/g,",")
    .replace(/\\;/g,";")
    .replace(/\\\\/g,"\\");
}

function extractRwgpsUrls(...texts){
  const seen=new Set();
  const urls=[];
  for(const text of texts){
    if(!text)continue;
    RWGPS_URL_RE.lastIndex=0;
    let m;
    while((m=RWGPS_URL_RE.exec(String(text)))!==null){
      const canonical=`https://ridewithgps.com/routes/${m[1]}`;
      if(!seen.has(canonical)){
        seen.add(canonical);
        urls.push(canonical);
      }
    }
  }
  return urls;
}

function icsDateToIso(rawValue){
  const val=String(rawValue??"").trim();
  const m=val.match(/^(\d{4})(\d{2})(\d{2})/);
  if(!m)return "";
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function parseTpIcsEvents(icsText){
  const unfolded=unfoldIcsLines(icsText);
  const lines=unfolded.split(/\r\n|\n|\r/);
  const events=[];
  let cur=null;

  for(const line of lines){
    const upper=line.toUpperCase();
    if(upper==="BEGIN:VEVENT"){cur={};continue;}
    if(upper==="END:VEVENT"){
      if(cur&&validEventDate(cur.date)&&cur.status!=="CANCELLED"){
        const title=(cur.summary||"Untitled Event").trim();
        const location=(cur.location||"").trim();
        const description=(cur.description||"").trim();
        const rwgpsUrls=extractRwgpsUrls(description,cur.url||"",location);
        events.push({
          title,
          date:cur.date,
          allDay:Boolean(cur.allDay),
          location,
          description,
          rwgpsUrls
        });
      }
      cur=null;
      continue;
    }
    if(!cur)continue;
    const colon=line.indexOf(":");
    if(colon<0)continue;
    const keyPart=line.slice(0,colon);
    const valRaw=line.slice(colon+1);
    const [propName,...params]=keyPart.split(";");
    const name=propName.toUpperCase();
    const isDateOnly=params.some(p=>/^VALUE=DATE$/i.test(p.trim()));

    if(name==="SUMMARY")cur.summary=unescapeIcsValue(valRaw);
    else if(name==="LOCATION")cur.location=unescapeIcsValue(valRaw);
    else if(name==="DESCRIPTION")cur.description=unescapeIcsValue(valRaw);
    else if(name==="URL")cur.url=unescapeIcsValue(valRaw);
    else if(name==="STATUS")cur.status=valRaw.trim().toUpperCase();
    else if(name==="DTSTART"){
      cur.date=icsDateToIso(valRaw);
      cur.allDay=isDateOnly||/^\d{8}$/.test(valRaw.trim());
    }
  }

  events.sort((a,b)=>a.date.localeCompare(b.date)||a.title.localeCompare(b.title));
  return events;
}

function normalizeTpEvent(raw){
  if(!raw||typeof raw!=="object"||String(raw.status).toUpperCase()==="CANCELLED")return null;
  const date=String(raw.date??"").trim().slice(0,10);
  if(!validEventDate(date))return null;
  const title=String(raw.title??"Untitled Event").trim()||"Untitled Event";
  const location=String(raw.location??"").trim();
  const description=String(raw.description??"").trim();
  const suppliedUrls=Array.isArray(raw.rwgps_urls)?raw.rwgps_urls
    :(Array.isArray(raw.rwgpsUrls)?raw.rwgpsUrls:[]);
  const rwgpsUrls=extractRwgpsUrls(...suppliedUrls,description,location);
  const allDay=Boolean(raw.all_day??raw.allDay??false);
  return {title,date,allDay,location,description,rwgpsUrls};
}

function parseTpEventsJson(jsonText){
  const data=typeof jsonText==="string"?JSON.parse(jsonText):jsonText;
  const list=Array.isArray(data)?data:(Array.isArray(data?.events)?data.events:null);
  if(!list)throw Error("Expected tp-events.json array or object with an 'events' array.");
  const events=[];
  for(const item of list){
    const ev=normalizeTpEvent(item);
    if(ev)events.push(ev);
  }
  events.sort((a,b)=>a.date.localeCompare(b.date)||a.title.localeCompare(b.title));
  return events;
}

function parseTpEventsFile(text,filename=""){
  const trimmed=String(text??"").replace(/^\uFEFF/,"").trim();
  if(!trimmed)throw Error("Uploaded event file is empty.");
  const lowerName=String(filename||"").toLowerCase();
  if(lowerName.endsWith(".json")||trimmed.startsWith("{")||trimmed.startsWith("[")){
    return parseTpEventsJson(trimmed);
  }
  if(lowerName.endsWith(".ics")||/BEGIN:VCALENDAR/i.test(trimmed)){
    return parseTpIcsEvents(trimmed);
  }
  throw Error("Unsupported event file. Upload a TrainingPeaks .ics or tp-events.json file.");
}

function buildEventSearchQuery(event){
  const title=String(event?.title??"").replace(/["\r\n]+/g," ").trim();
  if(!title)throw Error("Event title is required to build a search query.");
  const yearMatch=String(event?.date??"").match(/^(\d{4})-/);
  const year=yearMatch?` ${yearMatch[1]}`:"";
  return `"${title}"${year} ridewithgps OR gpx`;
}

// No network or provider access. Only offer links actually supplied by the rider.
function rankRouteCandidates(event,lines){
  const tokens=text=>new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]);
  const terms=tokens([event.title,event.location,event.date.slice(0,4)].join(" "));
  const scores=new Map();
  for(const line of lines){
    const words=tokens(line.replace(RWGPS_URL_RE,""));
    const score=[...terms].filter(term=>words.has(term)).length;
    for(const url of extractRwgpsUrls(line))scores.set(url,Math.max(scores.get(url)||0,score));
  }
  return [...scores].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([url])=>url);
}

if(typeof module!=="undefined")module.exports={
  unfoldIcsLines,unescapeIcsValue,extractRwgpsUrls,parseTpIcsEvents,
  parseTpEventsJson,parseTpEventsFile,buildEventSearchQuery,rankRouteCandidates
};
