"use strict";
(()=>{
  function plot(){
    const current=activeProfile();
    const times=current.seconds||durations;
    const band=current.watts;
    const bike=current.bikes[current.active];
    const source=p.sources||times.map(() =>p.custom?"Unverified":"Example");
    const known=source.filter(s=>s==="Imported").length;
    const demoCount=source.filter(s=>s==="Estimated"||s==="Interrupted"||s==="Example"||s==="Unverified").length;
    $("curveBadge").textContent="· "+$("gravelFactor").selectedOptions[0].text+" · "+$("readiness").value+"% power";
    $("curveInfo").textContent="Gravel Crr "+bike.crr.toFixed(5)+" · "+known+" imported, "+demoCount+" estimated, interrupted, example or unverified values. Edit rider settings to change the base curve.";
    const points=visible.filter(s=>s.reserve!=null);
    const required=s=>$("mode").value==="Group"?s.assisted:s.solo;
    const max=100*Math.ceil(Math.max(band[0],...points.map(s=>Math.min(required(s),band[0]*1.4)))/100);
    const x=t=>55+720*Math.log(t)/Math.log(28800),y=w=>215-192*Math.min(w,max)/max;
    const svg=$("curvePlot");
    svg.replaceChildren();
    function tag(name,attrs,text){
      const el=document.createElementNS("http://www.w3.org/2000/svg",name);
      for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
      if(text!=null)el.textContent=text;
      svg.append(el);return el;
    }
    for(let i=0;i<=4;i++){
      const level=max*i/4;
      tag("line",{x1:55,x2:775,y1:y(level),y2:y(level),stroke:"#d9e3de"});
      tag("text",{x:48,y:y(level)+4,"text-anchor":"end"},level+" W");
    }
    for(const [t,label] of [[1,"1s"],[5,"5s"],[30,"30s"],[120,"2m"],[600,"10m"],[3600,"1h"],[28800,"8h"]]){
      tag("text",{x:x(t),y:239,"text-anchor":"middle"},label);
    }
    const coords=times.map((t,i)=>x(t)+","+y(band[i])).join(" ");
    tag("polygon",{points:x(times[0])+",215 "+coords+" "+x(times.at(-1))+",215",fill:"#ddf0d9",opacity:".65"});
    tag("polyline",{points:coords,fill:"none",stroke:"#164f3d","stroke-width":3});
    times.forEach((t,i)=>tag("circle",{cx:x(t),cy:y(band[i]),r:4,fill:"white",stroke:"#164f3d","stroke-width":2}));
    for(const s of points){
      const w=required(s);
      const dot=tag("circle",{cx:x(s.kom-1),cy:y(w),r:6,fill:s.reserve>=0?"#168059":"#b34419",stroke:"white","stroke-width":1.5});
      const title=document.createElementNS(svg.namespaceURI,"title");
      title.textContent=s.name+" · "+watts(w)+(w>max?" (above chart maximum)":"");
      dot.append(title);
    }
    $("curveInputs").replaceChildren();
    times.forEach((t,i)=>{
      const cell=document.createElement("div");
      const unknown=["Example","Unverified","Estimated","Interrupted"].includes(source[i]);
      if(unknown)cell.className="unverified";
      cell.textContent=(t<60?t+"s":clock(t))+" · "+watts(band[i])+" · "+source[i];
      $("curveInputs").append(cell);
    });
  }
  $("gravelFactor").onchange=draw;
  $("readiness").onchange=()=>{
    if(!$("readiness").checkValidity()||!$("readiness").value)$("readiness").value=100;
    draw();
  };
  $("resetScenario").onclick=()=>{
    $("gravelFactor").selectedIndex=0;$("readiness").value=100;draw();
  };
  document.addEventListener("shortlist",plot);plot();
})();
