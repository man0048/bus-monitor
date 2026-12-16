"use strict";
const ROUTE_ORDER = ["6","8","36A","36B","42M","203E","211","W2","214","270A","278X"];
const KMB = "https://data.etabus.gov.hk/v1/transport/kmb";
const CTB = "https://rt.data.gov.hk/v2/transport/citybus";
let CFG = null, RECORDS = {snapshots: []};
const state = {route: "214", mode: "day", date: todayStr()};

function todayStr(){ const d=new Date(); if(d.getHours()<4)d.setDate(d.getDate()-1); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
function pad(n){ return String(n).padStart(2,"0"); }
function hm(date){ return pad(date.getHours())+":"+pad(date.getMinutes()); }
function minutesOfDay(s){ const [h,m]=s.split(":").map(Number); return h*60+m; }
function dayType(date){ const d=date.getDay(); return d===0?"sunday":d===6?"saturday":"weekday"; }
function esc(s){ return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }

/* ---------- 時間表時段 ---------- */
function bandAt(point, date){
  // 凌晨班次用前一日服務日嘅時段（時段 end 可寫 24:30、25:10）
  let mins = date.getHours()*60+date.getMinutes();
  let svc = new Date(date);
  if (mins < 240){ mins += 1440; svc.setDate(svc.getDate()-1); }
  const bands = point.bands[dayType(svc)] || [];
  return bands.find(b => mins >= minutesOfDay(b.start) && mins < minutesOfDay(b.end)) || null;
}
function bandsOverlapping(point, from, to){
  const out=[]; const step=5*60000;
  for(let t=from.getTime(); t<=to.getTime(); t+=step){
    const b=bandAt(point,new Date(t));
    if(b && !out.includes(b)) out.push(b);
  }
  const b=bandAt(point,to); if(b && !out.includes(b)) out.push(b);
  return out;
}
function bandLabel(lo,hi){ return lo===hi?String(lo):lo+"-"+hi; }

/* ---------- 紀錄推導 + 判定（顏色唔儲存，每次重算） ---------- */
function departuresFor(point, dateStr){
  const seen = new Map(); // depMinuteISO -> {time, seenAt:[snapshotDate], laterShown:bool}
  const downstream = [];
  for(const snap of RECORDS.snapshots){
    const rec = snap.points && snap.points[point.id];
    if(!rec) continue;
    const snapDate = new Date(snap.ts);
    const deps = (rec.deps||[]).map(s=>new Date(s));
    for(const dep of deps){
      if(serviceDateStr(dep)!==dateStr) continue;
      const key = dep.getTime();
      if(!seen.has(key)) seen.set(key,{time:dep,seenAt:[],laterShownCount:0});
      seen.get(key).seenAt.push(snapDate);
    }
    // 邊啲已記錄班次喺呢個快照消失、但有更後班次顯示
    for(const item of seen.values()){
      if(item.time<=snapDate) continue;
      const present = deps.some(d=>Math.abs(d-item.time)<=60000);
      const later = deps.some(d=>d>item.time);
      if(!present && later && snapDate<item.time) item.laterShownCount++;
    }
    for(const s of rec.downstream||[]) downstream.push({time:new Date(s),seenAt:snapDate});
  }
  const items=[...seen.values()].sort((a,b)=>a.time-b.time);
  // 黃框消失：最後見到距離開出至少 8 分鐘、之後至少兩次記錄顯示更後班次但冇佢、下游冇出現
  for(const item of items){
    const lastSeen=item.seenAt[item.seenAt.length-1];
    const vanished = lastSeen && (item.time-lastSeen)>=8*60000 && item.laterShownCount>=2;
    const downstreamSeen = downstream.some(d=>d.time>=item.time && d.time<=new Date(item.time.getTime()+12*60000) && (d.time-d.seenAt)<=12*60000);
    item.kind = (vanished && !downstreamSeen) ? "vanished" : null;
  }
  // 紅／綠：間隔跳過黃色班次計
  let prev=null;
  for(const item of items){
    if(item.kind==="vanished"){ item.label="消失"; continue; }
    if(prev){
      const gap=Math.round((item.time-prev.time)/60000);
      const bands=bandsOverlapping(point,prev.time,item.time);
      if(bands.length){
        const lo=Math.min(...bands.map(b=>b.min)), hi=Math.max(...bands.map(b=>b.max));
        item.gap=gap; item.lo=lo; item.hi=hi;
        if(gap<=lo-2){ item.kind="extra"; }
        else if(gap>hi+2){
          // 下游證據：間隔中間有車開過而總站漏錄，唔當收車
          const missed=downstream.some(d=>{const p=d.time; return (p-d.seenAt)<=12*60000 && p>=new Date(prev.time.getTime()+4*60000)&&p<=new Date(item.time.getTime()-4*60000)
            && (p-prev.time)/60000<=hi+2 && (item.time-p)/60000<=hi+2;});
          item.kind = missed?null:"withdrawn";
        }
        if(item.kind) item.label=gap+"("+bandLabel(lo,hi)+")";
      }
    }
    prev=item;
  }
  return items;
}
function serviceDateStr(date){
  const d=new Date(date);
  if(d.getHours()<4) d.setDate(d.getDate()-1);
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
}
function routePoints(route){ return CFG.points.filter(p=>p.route===route); }
function statsFor(route, dateStrs){
  let deps=0,extra=0,withdrawn=0,vanished=0,maxGap=0,days=0;
  for(const ds of dateStrs){
    let dayDeps=0;
    for(const point of routePoints(route)){
      for(const item of departuresFor(point,ds)){
        if(item.kind==="vanished"){vanished++;continue;}
        deps++;dayDeps++;
        if(item.kind==="extra")extra++;
        if(item.kind==="withdrawn")withdrawn++;
        if(item.gap)maxGap=Math.max(maxGap,item.gap);
      }
    }
    if(dayDeps)days++;
  }
  const expected=deps+withdrawn;
  return {deps,extra,withdrawn,vanished,maxGap,days,rate:expected?withdrawn/expected*100:0,expected};
}
function datesInMonth(y,m){ const out=[]; const n=new Date(y,m,0).getDate(); for(let d=1;d<=n;d++)out.push(y+"-"+pad(m)+"-"+pad(d)); return out; }

/* ---------- 即時班次 ---------- */
async function fetchJson(url){ const r=await fetch(url+(url.includes('?')?'&':'?')+'v='+Date.now(),{cache:'no-store'}); if(!r.ok)throw new Error(r.status); return r.json(); }
async function liveDeps(point){
  let stopId;
  if(point.operator==="ctb"){
    const rs=await fetchJson(`${CTB}/route-stop/CTB/${point.route}/${point.bound}`);
    stopId=(rs.data||[]).find(d=>+d.seq===1).stop;
    const eta=await fetchJson(`${CTB}/eta/CTB/${stopId}/${point.route}`);
    return (eta.data||[]).filter(d=>d.dir===(point.bound==="outbound"?"O":"I")&&+d.seq===1&&d.eta).map(d=>new Date(d.eta)).sort((a,b)=>a-b);
  }
  const rs=await fetchJson(`${KMB}/route-stop/${point.route}/${point.bound}/${point.serviceType||1}`);
  stopId=(rs.data||[]).find(d=>+d.seq===1).stop;
  const eta=await fetchJson(`${KMB}/eta/${stopId}/${point.route}/${point.serviceType||1}`);
  return (eta.data||[]).filter(d=>d.dir===(point.bound==="outbound"?"O":"I")&&+d.seq===1&&d.eta).map(d=>new Date(d.eta)).sort((a,b)=>a-b);
}
async function renderLive(){
  const board=document.getElementById("live-board"), status=document.getElementById("live-status");
  status.textContent="更新中…";
  const results=await Promise.all(CFG.points.map(async p=>{
    try{ return {point:p,deps:await liveDeps(p)}; }catch(e){ return {point:p,deps:[],error:true}; }
  }));
  const byRoute={};
  for(const r of results)(byRoute[r.point.route]=byRoute[r.point.route]||[]).push(r);
  const order=[...ROUTE_ORDER,...Object.keys(byRoute).filter(r=>!ROUTE_ORDER.includes(r))];
  board.innerHTML=order.filter(r=>byRoute[r]).map(route=>{
    const rows=byRoute[route].map(({point,deps,error},i)=>{
      const band=bandAt(point,new Date());
      const times=deps.slice(0,3).map((d,j)=>{
        const gap=j?Math.round((d-deps[j-1])/60000):null;
        const over=band&&gap!==null&&gap>band.max+2;
        return `<span class="${over?"over":""}">${hm(d)}${gap!==null?" ("+gap+")":""}</span>`;
      }).join("");
      const badge=i===0?`<span class="route-badge">${esc(route)}</span>`:`<span class="route-badge" style="visibility:hidden">${esc(route)}</span>`;
      return `<div class="dir">${badge}${esc(point.direction)}</div>
        <div class="meta">${band?esc(band.start)+"-"+esc(band.end)+" · "+bandLabel(band.min,band.max)+" 分鐘一班":"非服務時間／冇時段"}</div>
        <div class="deps">${error?"攞唔到數據":times||"暫無班次"}</div>`;
    }).join("");
    return `<div class="card">${rows}</div>`;
  }).join("");
  board.innerHTML+=await customCardsHtml();
  document.querySelectorAll(".remove-custom").forEach(b=>b.onclick=()=>removeCustom(b.dataset.route,b.dataset.bound));
  status.textContent="更新於 "+hm(new Date());
}

/* ---------- 查看紀錄 ---------- */
function renderChips(){
  const routes=[...ROUTE_ORDER,...[...new Set(CFG.points.map(p=>p.route))].filter(r=>!ROUTE_ORDER.includes(r))];
  document.getElementById("route-chips").innerHTML=routes.map(r=>
    `<button type="button" data-route="${r}" class="${r===state.route?"active":""}">${r}</button>`).join("");
  document.querySelectorAll("#route-chips button").forEach(b=>b.onclick=()=>{state.route=b.dataset.route;renderRecords();});
}
function summaryCards(s){
  const cards=[["記錄日數",s.days+" 日",""],["最疏間隔",(s.maxGap||0)+" 分鐘",""],["超標記錄",s.withdrawn+" 次",""],["疑似加班",s.extra,"green"],
    ["開車時間記錄",s.deps,""],["脫班率（收車後 "+s.withdrawn+"/"+s.expected+"）",s.rate.toFixed(1)+"%",""]];
  document.getElementById("summary-cards").innerHTML=cards.map(([l,v,c])=>
    `<div class="summary"><div class="label">${l}</div><div class="value ${c}">${v}</div></div>`).join("");
}
function renderDay(){
  const ds=state.date, d=new Date(ds+"T12:00:00");
  summaryCards(statsFor(state.route,[ds]));
  const weekday=["星期日","星期一","星期二","星期三","星期四","星期五","星期六"][d.getDay()];
  let html=`<h2>${ds} ${weekday}</h2>`;
  for(const point of routePoints(state.route)){
    const items=departuresFor(point,ds);
    const extra=items.filter(i=>i.kind==="extra").length;
    const withdrawn=items.filter(i=>i.kind==="withdrawn").length;
    const vanished=items.filter(i=>i.kind==="vanished").length;
    const maxGap=Math.max(0,...items.map(i=>i.gap||0));
    const count=items.filter(i=>i.kind!=="vanished").length;
    html+=`<div class="dir"><span class="route-badge">${esc(point.route)}</span>${esc(point.direction)} <span class="meta">${count}　最疏${maxGap}・加班${extra}・超標${withdrawn}${vanished?"・消失"+vanished:""}</span></div>`;
    if(!items.length){ html+=`<p class="meta">呢日冇記錄（記錄由部署後開始）。</p>`; continue; }
    let currentPeriod=null, group=[];
    const flush=()=>{
      if(!group.length)return;
      const b=currentPeriod;
      html+=`<div class="period"><span>${b?esc(b.start)+"-"+esc(b.end)+" · "+bandLabel(b.min,b.max)+" 分鐘一班":"其他時段"}</span><hr><span class="count">${group.length}</span></div><div class="grid">`;
      for(const item of group){
        html+=`<div class="chip-wrap"><div class="chip-label ${item.kind||""}">${item.label?esc(item.label):""}</div><div class="chip ${item.kind||""}">${hm(item.time)}</div></div>`;
      }
      html+="</div>"; group=[];
    };
    for(const item of items){
      const b=bandAt(point,item.time);
      const key=b?b.start+"-"+b.end:"none";
      if(currentPeriod===null||key!==(currentPeriod?currentPeriod.start+"-"+currentPeriod.end:"none")){ flush(); currentPeriod=b; }
      group.push(item);
    }
    flush();
  }
  document.getElementById("records-body").innerHTML=html;
}
function renderMonth(){
  const [y,m]=state.date.split("-").map(Number);
  const dates=datesInMonth(y,m);
  summaryCards(statsFor(state.route,dates));
  let html=`<h2>${y} 年 ${m} 月</h2><table><tr><th>日期</th><th>開車</th><th>加班</th><th>超標</th><th>消失</th><th>最疏</th></tr>`;
  for(const ds of dates){
    const s=statsFor(state.route,[ds]);
    if(!s.deps&&!s.vanished)continue;
    html+=`<tr data-date="${ds}" style="cursor:pointer"><td>${ds}</td><td>${s.deps}</td><td>${s.extra}</td><td>${s.withdrawn}</td><td>${s.vanished}</td><td>${s.maxGap}</td></tr>`;
  }
  html+="</table>";
  document.getElementById("records-body").innerHTML=html;
  document.querySelectorAll("#records-body tr[data-date]").forEach(tr=>tr.onclick=()=>{state.date=tr.dataset.date;state.mode="day";syncControls();renderRecords();});
}
function renderYear(){
  const y=+state.date.split("-")[0];
  const all=[]; for(let m=1;m<=12;m++)all.push(...datesInMonth(y,m));
  summaryCards(statsFor(state.route,all));
  let html=`<h2>${y} 年</h2><table><tr><th>月份</th><th>記錄日數</th><th>開車</th><th>加班</th><th>超標</th><th>消失</th><th>脫班率</th></tr>`;
  for(let m=1;m<=12;m++){
    const s=statsFor(state.route,datesInMonth(y,m));
    html+=`<tr data-month="${m}" style="cursor:pointer"><td>${m} 月</td><td>${s.days}</td><td>${s.deps}</td><td>${s.extra}</td><td>${s.withdrawn}</td><td>${s.vanished}</td><td>${s.rate.toFixed(1)}%</td></tr>`;
  }
  html+="</table>";
  document.getElementById("records-body").innerHTML=html;
  document.querySelectorAll("#records-body tr[data-month]").forEach(tr=>tr.onclick=()=>{
    state.date=y+"-"+pad(+tr.dataset.month)+"-01";state.mode="month";syncControls();renderRecords();});
}
function renderRecords(){
  renderChips();
  if(state.mode==="day")renderDay(); else if(state.mode==="month")renderMonth(); else renderYear();
}
function syncControls(){
  document.getElementById("record-date").value=state.date;
  document.querySelectorAll("#mode-switch button").forEach(b=>b.classList.toggle("active",b.dataset.mode===state.mode));
}

/* ---------- 時間表核對 ---------- */
function renderTimetable(){
  const names={weekday:"星期一至五",saturday:"星期六",sunday:"星期日及公眾假期"};
  document.getElementById("timetable-body").innerHTML=
    `<p class="meta">以下係 config.json 而家用緊嘅時間表時段（exact，唔合併）。上載後請對照九巴網站核實，改時段只需改 config.json。</p>`+
    CFG.points.map(p=>`<div class="card"><div class="dir"><span class="route-badge">${esc(p.route)}</span>${esc(p.direction)}</div>`+
      Object.keys(names).map(k=>`<p class="meta">${names[k]}：${(p.bands[k]||[]).map(b=>esc(b.start)+"-"+esc(b.end)+" "+bandLabel(b.min,b.max)).join("；")}</p>`).join("")+
      `</div>`).join("");
}


/* ---------- 訪客自訂路線（只存自己瀏覽器 localStorage，唔影響公開版本） ---------- */
const CUSTOM_KEY="busMonitorCustomRoutes";
function loadCustom(){ try{ const v=JSON.parse(localStorage.getItem(CUSTOM_KEY)||"[]"); return Array.isArray(v)?v:[]; }catch(e){ return []; } }
function saveCustom(list){ try{ localStorage.setItem(CUSTOM_KEY,JSON.stringify(list)); }catch(e){} }
let customPending=null; // {route, dirs:[{bound,origin,destination}]}
async function lookupCustom(){
  const status=document.getElementById("custom-status"), box=document.getElementById("custom-directions");
  const route=document.getElementById("custom-route").value.trim().toUpperCase();
  box.innerHTML=""; customPending=null;
  if(!/^[A-Z0-9]{1,5}$/.test(route)){ status.textContent="請入正確路線號碼（例如 40X、B10）。"; return; }
  status.textContent="查緊 "+route+"…";
  const dirs=[];
  for(const bound of ["outbound","inbound"]){
    try{
      const r=await fetchJson(`${KMB}/route/${route}/${bound}/1`);
      if(r.data&&r.data.orig_tc&&r.data.dest_tc)
        dirs.push({bound,origin:r.data.orig_tc,destination:r.data.dest_tc});
    }catch(e){}
  }
  if(!dirs.length){ status.textContent="搵唔到九巴 "+route+"，請核對號碼（自訂只支援九巴路線）。"; return; }
  customPending={route,dirs};
  status.textContent=dirs.length===1?"呢條係循環線／單方向，揀好方向再加入。":"揀要加入嘅方向（可揀兩個）：";
  box.innerHTML=dirs.map((d,i)=>`<label><input type="checkbox" class="custom-dir" value="${i}" checked> ${esc(route)} ${esc(d.origin)}➡️${esc(d.destination)}</label>`).join("")
    +`<div class="toolbar"><button id="custom-add" type="button">加入自訂路線</button></div>`;
  document.getElementById("custom-add").onclick=addCustom;
}
function addCustom(){
  const status=document.getElementById("custom-status");
  if(!customPending)return;
  const minV=document.getElementById("custom-min").value, maxV=document.getElementById("custom-max").value;
  let min=minV?parseInt(minV,10):null, max=maxV?parseInt(maxV,10):null;
  if((min!==null&&(!(min>=1&&min<=180)))||(max!==null&&(!(max>=1&&max<=180)))){ status.textContent="班次分鐘要喺 1–180 之間，或者留空。"; return; }
  if(min!==null&&max===null)max=min;
  if(max!==null&&min===null)min=max;
  if(min!==null&&max<min){ const t=min;min=max;max=t; }
  const picked=[...document.querySelectorAll(".custom-dir:checked")].map(c=>customPending.dirs[+c.value]);
  if(!picked.length){ status.textContent="請至少揀一個方向。"; return; }
  const list=loadCustom(); let added=0;
  for(const d of picked){
    if(list.some(x=>x.route===customPending.route&&x.bound===d.bound))continue;
    list.push({route:customPending.route,bound:d.bound,origin:d.origin,destination:d.destination,min,max});
    added++;
  }
  saveCustom(list);
  status.textContent=added?("已加入 "+customPending.route+"，只儲喺你自己部機；自訂路線只顯示即時班次，冇背景紀錄。"):"呢個方向已經加咗。";
  document.getElementById("custom-directions").innerHTML=""; customPending=null;
  renderLive();
}
function removeCustom(route,bound){
  saveCustom(loadCustom().filter(x=>!(x.route===route&&x.bound===bound)));
  renderLive();
}
async function customCardsHtml(){
  const list=loadCustom();
  if(!list.length)return "";
  const results=await Promise.all(list.map(async c=>{
    const point={operator:"kmb",route:c.route,bound:c.bound,serviceType:"1"};
    try{ return {c,deps:await liveDeps(point)}; }catch(e){ return {c,deps:[],error:true}; }
  }));
  return results.map(({c,deps,error})=>{
    const times=deps.slice(0,3).map((d,j)=>{
      const gap=j?Math.round((d-deps[j-1])/60000):null;
      const over=c.max&&gap!==null&&gap>c.max+2;
      return `<span class="${over?"over":""}">${hm(d)}${gap!==null?" ("+gap+")":""}</span>`;
    }).join("");
    const meta=c.max?("自訂班次 "+bandLabel(c.min,c.max)+" 分鐘一班 · 只即時，冇背景紀錄")
                     :"未入班次，唔作超標判斷 · 只即時，冇背景紀錄";
    return `<div class="card"><div class="dir"><span class="route-badge">${esc(c.route)}</span>${esc(c.origin)}➡️${esc(c.destination)}<span class="custom-tag">自訂</span><button type="button" class="remove-custom" data-route="${esc(c.route)}" data-bound="${esc(c.bound)}">移除</button></div>
      <div class="meta">${meta}</div>
      <div class="deps">${error?"攞唔到數據":times||"暫無班次"}</div></div>`;
  }).join("");
}

/* ---------- 初始化 ---------- */
async function loadData(){
  CFG=await fetchJson("config.json");
  try{ RECORDS=await fetchJson("data/records.json?t="+Date.now()); }catch(e){ RECORDS={snapshots:[]}; }
}
document.querySelectorAll("#tabbar button").forEach(b=>b.onclick=()=>{
  document.querySelectorAll("#tabbar button").forEach(x=>x.classList.toggle("active",x===b));
  for(const t of ["live","records","timetable"])
    document.getElementById("tab-"+t).hidden = t!==b.dataset.tab;
});
document.querySelectorAll("#mode-switch button").forEach(b=>b.onclick=()=>{state.mode=b.dataset.mode;syncControls();renderRecords();});
document.getElementById("record-date").onchange=e=>{state.date=e.target.value||todayStr();renderRecords();};
document.getElementById("refresh-live").onclick=renderLive;
document.getElementById("custom-lookup").onclick=lookupCustom;
document.getElementById("custom-route").addEventListener("keydown",e=>{if(e.key==="Enter")lookupCustom();});
document.getElementById("reload-records").onclick=async()=>{await loadData();renderRecords();};
(async()=>{
  await loadData();
  syncControls(); renderRecords(); renderTimetable(); renderLive();
})();
