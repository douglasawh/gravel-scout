"use strict";
(()=>{
  const panel=$("analysis");
  let version=0,controller;
  function cancel(){
    version++;controller?.abort();$("aiSend").disabled=true;
  }
  panel.addEventListener("close",cancel);
  function prepare(s){
    cancel();
    const id=version,box=$("aiPanel"),button=$("aiSend"),reply=$("aiReply");
    reply.textContent="";
    const info={path:s.path};
    document.dispatchEvent(new CustomEvent("assessmentMap",{detail:info}));
    const facts=scoutFit.summarize(s,{
      goal:$("fitGoal").value,effort:$("fitEffort").value,
      preference:$("fitTerrain").value,position:$("position").value,
      demo:isDemo(),wind:!!selectedWind
    },info.summary);
    const local=scoutFit.explain(facts);
    $("fitRecord").textContent=local.record;
    $("fitTraining").textContent=local.training;
    $("aiPreview").textContent=scoutFit.instructions+"\n\n"+JSON.stringify(facts,null,2);
    for(const key of ["fitGoal","fitEffort","fitTerrain"])$(key).onchange=()=>prepare(s);
    async function connect(){
      if(!box.open||version!==id)return;
      const status=$("aiProvider");
      status.textContent="Checking local server…";
      try{
        if(location.protocol!=="http:"||!["localhost","127.0.0.1"].includes(location.hostname))throw Error();
        const res=await fetch("/api/assessment",{cache:"no-store",redirect:"error"});
        if(!res.ok)throw Error();
        const {provider,model}=await res.json();
        if(id!==version)return;
        if(!provider||!model)throw Error();
        status.textContent=provider+" · "+model;
        button.disabled=false;
        button.onclick=async()=>{
          if(id!==version||button.disabled||!box.open)return;
          controller=new AbortController();
          button.disabled=true;reply.textContent="Assessing…";
          try{
            const response=await fetch("/api/assessment",{method:"POST",signal:controller.signal,redirect:"error",
              headers:{"Content-Type":"application/json","X-Scout":"1","X-Scout-Target":encodeURIComponent(provider+" "+model)},
              body:JSON.stringify(facts)});
            if(!response.ok)throw Error();
            const result=await response.json();
            if(id===version)reply.textContent=result.text;
          }catch{
            if(id===version)reply.textContent="Assessment unavailable. Check the model server and settings, then retry.";
          }finally{if(id===version)button.disabled=false;}
        };
      }catch{
        if(id===version)status.textContent="Start node assess.js with the model settings in README.md to enable this option.";
      }
    }
    box.ontoggle=()=>{if(box.open)connect();};
    if(box.open)connect();
  }
  $("closeAnalysis").onclick=()=>panel.close();
  $("rankRows").addEventListener("click",e=>{
    if(e.target.dataset.analyze==null)return;
    const s=visible.find(row=>row.i===+e.target.dataset.analyze);
    if(!s||s.reserve==null)return;
    $("analysisTitle").textContent=s.name;
    const solo=s.solo<=s.available,group=s.assisted!=null&&s.assisted<=s.available;
    const message=solo?"Within modeled solo power":group?"Pair could close the gap":s.plan?"Above modeled pair power":"Above modeled solo power";
    $("analysisLead").textContent=message+" · "+clock(s.kom-1)+" target · "+watts(s.available)+" available · "+s.source;
    const current=activeProfile(), bike=current.bikes[p.active], delta=+$("weightRange").value;
    const range=[Math.max(1,bike.kg-delta),Math.min(100,bike.kg+delta)];
    const demands=range.map(kg=>watts(estimate(s,{...current,active:0,bikes:[{...bike,kg}]},false,selectedWind).solo));
    const split=s.plan?
      "You lead "+s.plan.lead.toFixed(1)+"%, partner leads "+(100-s.plan.lead).toFixed(1)+
      "%. Early / late distance "+s.plan.before.toFixed(1)+" / "+(s.km-s.plan.before).toFixed(1)+
      " km. Partner capacity unverified. ":"Below pair minimum. ";
    $("planInfo").textContent=split+$("position").value+" · CdA "+s.cda+" m². Solo at "+
      range.join(" / ")+" kg bike + cargo: "+demands.join(" / ")+".";
    if(s.source.includes("Interrupted"))$("planInfo").textContent+=" Interrupted effort in curve. Recovery breaks may affect this estimate.";
    if(current.cp){
      const targetW=$("mode").value==="Group"&&s.assisted!=null?s.assisted:s.solo;
      const model=cpPower(s.kom-1,current.cp);
      const burn=frcEstimate(targetW,s.kom-1,current.cp);
      if(model&&burn){
        $("planInfo").textContent+=" Threshold estimate "+watts(model.watts)+(model.beyondTTE?" (beyond TTE)":"")+
          " · Steady work above mFTP vs FRC "+burn.usedKj.toFixed(1)+" / "+current.cp.frcKj.toFixed(1)+" kJ ("+Math.round(burn.pct)+"%)."+($("mode").value==="Group"?" Average demand can mask harder pulls.":"");
      }
    }
    const improvement=s.pr?Math.max(0,s.pr-s.kom+1):null;
    $("analysisPR").textContent=improvement==null?"No personal effort required.":improvement+" seconds to gain from your PR.";
    if(s.checked)$("analysisPR").textContent+=" Record checked "+s.checked+".";
    if(s.notes)$("analysisPR").textContent+=" "+s.notes;
    if(s.local){
      const limit=capacity(s.local.seconds,activeProfile().watts,p.seconds);
      const power=s.local.watts!=null?" at "+watts(s.local.watts):"";
      const used=limit&&s.local.watts!=null?" ("+Math.round(100*s.local.watts/limit)+"% of curve at that duration)":"";
      $("analysisPR").textContent+=" Fastest estimated local match: "+clock(s.local.seconds)+power+used+". Check GPS alignment.";
    }
    $("analysisRows").replaceChildren();
    for(const r of sensitivity(s,activeProfile(),selectedWind)){
      const row=document.createElement("tr");
      const label=r.scale===1?"Baseline":r.scale<1?"Firmer":"Looser";
      for(const text of [label,r.crr.toFixed(5),watts(r.solo),clock(r.soloTime),watts(r.group),clock(r.groupTime)]){
        const cell=document.createElement("td");cell.textContent=text;row.append(cell);
      }
      $("analysisRows").append(row);
    }
    $("uncertainty").textContent=(s.kom<60?"Short sprint: entry speed and acceleration can dominate. ":"")+
      (s.grade<0?"Downhill: braking and turns are not modeled. ":"")+
      (s.kom>3600?"Long effort: allow for fatigue, fueling and wind changes. ":"")+
      (p.custom?"Check any remaining example watts.":"Example power curve in use.");
    $("fitEffort").selectedIndex=0;
    $("aiPanel").open=false;
    prepare(s);
    panel.showModal();
  });
  $("csv").onclick=()=>{
    const csv=rankCSV(visible,{recordType:data.recordType,collection:isDemo()?"Fictional demo":"My segments",bike:p.bikes[p.active].name,
      start:originPlace().name,attempt:$("mode").value,draft:p.draft,position:$("position").value,minMinutes:+$("minMinutes").value,crr:activeProfile().bikes[p.active].crr,roadCrr:p.bikes[p.active].roadCrr,percent:+$("readiness").value,wind:$("windBadge").textContent.slice(2)});
    const link=document.createElement("a");
    link.download=isDemo()?"fictional-ranking.csv":"gravel-ranking.csv";
    link.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
})();
