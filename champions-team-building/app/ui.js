/* Champions Team Builder — UI */
'use strict';
const E = window.ENGINE;
const TCOL={Normal:"#9aa0aa",Fire:"#ff7043",Water:"#4d8cf5",Electric:"#f7c948",Grass:"#5cc46b",Ice:"#76d0d6",Fighting:"#e0533b",Poison:"#b061d6",Ground:"#dcae54",Flying:"#8fa9 f5".replace(" ",""),Psychic:"#ff6ea9",Bug:"#9bbb3a",Rock:"#caa552",Ghost:"#7d6bd1",Dragon:"#6a5cf0",Dark:"#6b6f86",Steel:"#7f9aae",Fairy:"#ff9ad1"};
const $=s=>document.querySelector(s), app=$("#app"), titleEl=$("#title"), backBtn=$("#back"), teambar=$("#teambar"), exportBtn=$("#exportBtn");
let STATE={screen:"start",lead:null,role:null,team:[],q:"",slotRole:null};
const BULK=e=>e.baseStats.hp+e.baseStats.def+e.baseStats.spd;

/* ---------------- PERSISTENCE (localStorage) ---------------- */
const LS={
  get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v);}catch(e){return d;}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
};
const SAVED_KEY="ctb_saved_v1", BOX_KEY="ctb_box_v1", STAR_KEY="ctb_star_v1";
function savedTeams(){return LS.get(SAVED_KEY,[]);}
function saveTeamAs(name,team){
  const list=savedTeams(), code=E.encodeTeam(team);
  const rec={name,code,n:team.length,ts:Date.now()};
  const i=list.findIndex(t=>t.name.toLowerCase()===name.toLowerCase());
  if(i>=0)list[i]=rec; else list.unshift(rec);
  LS.set(SAVED_KEY,list.slice(0,50)); return rec;
}
function deleteSaved(name){LS.set(SAVED_KEY,savedTeams().filter(t=>t.name!==name));}
function ownedBox(){return LS.get(BOX_KEY,[]).map(n=>E.byName[n]).filter(Boolean);}
function starredBox(){const box=new Set(LS.get(BOX_KEY,[]));return LS.get(STAR_KEY,[]).filter(n=>box.has(n)).map(n=>E.byName[n]).filter(Boolean);}
const SLOT_ROLES=[
 {key:"speed",label:"Speed control",need:"speed",fill:e=>e.moves.includes("Tailwind")||e.moves.includes("Trick Room")},
 {key:"trsetter",label:"Trick Room setter",fill:e=>e.moves.includes("Trick Room")},
 {key:"redir",label:"Redirection",need:"redir",fill:e=>e.moves.some(m=>E.REDIR.includes(m))},
 {key:"fakeout",label:"Fake Out",need:"fakeout",fill:e=>e.moves.includes("Fake Out")},
 {key:"intimidate",label:"Intimidate",need:"intimidate",fill:e=>(e.abilities||[]).includes("Intimidate")},
 {key:"antiintim",label:"Anti-Intimidate (Defiant/Competitive)",fill:e=>(e.abilities||[]).some(a=>E.ANTI_INTIM.includes(a))},
 {key:"physical",label:"Physical attacker",need:"physical",fill:e=>E.isPhysical(e)&&E.offense(e)>=100},
 {key:"special",label:"Special attacker",need:"special",fill:e=>!E.isPhysical(e)&&E.offense(e)>=100},
 {key:"priority",label:"Priority",need:"priority",fill:e=>e.moves.some(m=>E.PRIORITY.includes(m))},
 {key:"pivot",label:"Pivot",need:"pivot",fill:e=>e.moves.some(m=>E.PIVOT.includes(m))},
 {key:"support",label:"Team support (Coaching/Dragon Cheer/etc.)",fill:e=>e.moves.some(m=>["Coaching","Decorate","Helping Hand","Dragon Cheer","Aromatic Mist","Fake Tears","Screech","Psych Up","Howl"].includes(m))},
 {key:"lrfeeder",label:"Discharge partner (feeds Lightning Rod)",fill:e=>e.moves.some(m=>["Discharge","Electroweb","Parabolic Charge"].includes(m))},
 {key:"lrabsorber",label:"Lightning Rod absorber",fill:e=>((e.abilities||[]).includes("Lightning Rod")||(e.mega||[]).some(m=>m.ability==="Lightning Rod"))},
 {key:"safedischarge",label:"Safe Discharge backup (Electric-immune)",fill:e=>E.electricImmune(e)},
 {key:"weather",label:"Weather setter",fill:e=>(e.abilities||[]).some(a=>E.WEATHER_ABIL[a])},
 {key:"wall",label:"Bulky wall",fill:e=>BULK(e)>=290},
 {key:"any",label:"Best overall",fill:e=>true},
];

function img(e){return `<img loading="lazy" src="${e.spritePrimary||e.spriteFallback}" onerror="this.onerror=null;this.src='${e.spriteFallback}'" alt="${e.name}">`;}
// form-aware sprite: Mega art when a Mega form is selected, falling back to the base sprite
function megaSpriteOf(e,fi){return (fi>=0&&e.mega&&e.mega[fi]&&e.mega[fi].sprite)||e.spritePrimary||e.spriteFallback;}
function imgF(e,fi){return `<img loading="lazy" src="${megaSpriteOf(e,fi)}" onerror="this.onerror=null;this.src='${e.spriteFallback}'" alt="${e.name}">`;}
function tbadges(types){return `<div class="types">${types.map(t=>`<span class="tt" style="background:${TCOL[t]||'#888'}">${t}</span>`).join("")}</div>`;}
const POWDER=["Rage Powder","Spore","Sleep Powder","Stun Spore","Poison Powder","Cotton Spore","Powder","Magic Powder"];
function caveats(e){
  const out=[];
  if((e.abilities||[]).includes("Prankster") && e.moves.some(m=>E.DISRUPT.includes(m)&&m!=="Fake Out"))
    out.push("Prankster status moves don't affect Dark-types");
  if(e.moves.some(m=>POWDER.includes(m)))
    out.push("Powder moves (e.g. Rage Powder) don't affect Grass-types, Overcoat or Safety Goggles");
  return out;
}
function pranksterCaveat(e){const c=caveats(e);return c.length?c.join(" · "):null;}

function go(screen){STATE.screen=screen;render();window.scrollTo(0,0);}
backBtn.onclick=()=>{ if(STATE.screen==="builder")go("role"); else if(STATE.screen==="role")go("start"); };
exportBtn.onclick=()=>showExport();

/* ---------------- START ---------------- */
function renderStart(){
  titleEl.textContent="Pick your core Pokémon";
  backBtn.classList.add("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const list=E.DEX.filter(e=>e.name.toLowerCase().includes(STATE.q.toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name));
  const nSaved=savedTeams().length, nBox=LS.get(BOX_KEY,[]).length;
  app.innerHTML=`<button class="btn" id="boxbtn" style="width:100%;margin-bottom:10px">📦 Box builder — best team from your Pokémon${nBox?` <span class="muted">(${nBox} in box)</span>`:""}</button>
    <button class="btn" id="savedbtn" style="width:100%;margin-bottom:10px">💾 Saved teams${nSaved?` <span class="muted">(${nSaved})</span>`:""}</button>
    <button class="btn" id="imp" style="width:100%;margin-bottom:10px">📋 Import / paste a team</button>
    <button class="btn" id="labbtn" style="width:100%;margin-bottom:10px">🧪 Battle Lab — simulate matchups vs the meta</button>
    <button class="btn" id="arenabtn" style="width:100%;margin-bottom:10px">⚔️ Champions Arena — play a battle vs the AI</button>
    <button class="btn" id="coachbtn" style="width:100%;margin-bottom:10px">🎓 Coach — game plans vs the meta (watch how they win)</button>
    <button class="btn" id="megabtn" style="width:100%;margin-bottom:10px">🏆 Mega tier list (Limitless Reg M-C)</button>
    <button class="btn" id="pairbtn" style="width:100%;margin-bottom:10px">🤝 Mega pairing tier list</button>
    <button class="btn" id="pfbtn" style="width:100%;margin-bottom:10px">🧩 Mega partner finder — who patches this Mega's holes</button>
    <input class="search" id="q" placeholder="Search ${E.DEX.length} Pokémon…" value="${STATE.q}">
    <div class="grid">${list.slice(0,400).map(e=>`<div class="mon" data-n="${e.name}">${img(e)}<div class="nm">${e.name}</div>${tbadges(e.types)}</div>`).join("")}</div>`;
  $("#boxbtn").onclick=()=>go("box");
  $("#savedbtn").onclick=()=>go("saved");
  $("#imp").onclick=()=>go("import");
  $("#labbtn").onclick=()=>go("lab");
  $("#arenabtn").onclick=()=>{ location.href="arena/arena.html"; };
  $("#coachbtn").onclick=()=>{ location.href="coach/coach.html"; };
  $("#megabtn").onclick=()=>go("megas");
  $("#pairbtn").onclick=()=>go("pairs");
  $("#pfbtn").onclick=()=>go("partners");
  const q=$("#q"); q.oninput=()=>{STATE.q=q.value;const g=app.querySelector(".grid");const l=E.DEX.filter(e=>e.name.toLowerCase().includes(STATE.q.toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name));g.innerHTML=l.slice(0,400).map(e=>`<div class="mon" data-n="${e.name}">${img(e)}<div class="nm">${e.name}</div>${tbadges(e.types)}</div>`).join("");bindMons();};
  bindMons();
}
function bindMons(){app.querySelectorAll(".mon").forEach(m=>m.onclick=()=>{STATE.lead=E.byName[m.dataset.n];STATE.role=null;STATE.team=[];STATE.q="";STATE.roleForm=null;go("role");});}

/* ---------------- ROLE ---------------- */
function statBars(s){const order=[["HP","hp"],["Atk","atk"],["Def","def"],["SpA","spa"],["SpD","spd"],["Spe","spe"]];return `<div class="statbars">${order.map(([l,k])=>`<div><span class="lab">${l}</span><span class="bar"><i style="width:${Math.min(100,s[k]/2)}%"></i></span><span style="width:30px;text-align:right">${s[k]}</span></div>`).join("")}</div>`;}
// view of a chosen form: types/stats/ability/weaknesses (base when fi<0, else Mega fi)
function formView(e,fi){
  if(fi>=0&&e.mega&&e.mega[fi]){const mg=e.mega[fi];const ability=mg.ability,types=mg.type||e.types;
    return {types,baseStats:mg.baseStats,ability,isMega:true,label:mg.label||"Mega",weak:E.weaknessesOf({types,abilities:[ability],baseStats:mg.baseStats},ability)};}
  return {types:e.types,baseStats:e.baseStats,ability:(e.abilities||[])[0],isMega:false,label:"Base",weak:E.weaknessesOf(e)};
}
// Limitless M-B tournament pedigree for the role screen: species win rate + top-cut, and Mega tier.
function pedigreeHTML(e,fi){
  const r=E.resultsFor(e); if(!r||(r.teams||0)<8) return "";
  const wc=r.adjWr>=52?"#5cc46b":r.adjWr<=46?"#ff7043":"var(--mut)";
  let mega=""; if(fi>=0&&e.mega){const mt=E.megaTierList().find(t=>t.base===e.name&&(!t.variant||(e.mega[fi].label||"").indexOf(t.variant)>=0))||E.megaTierList().find(t=>t.base===e.name);
    if(mt)mega=` · <b style="color:${({S:"#ff7043",A:"#f7c948",B:"#5cc46b",C:"#4d8cf5",D:"#9aa0c8",F:"#6b6f86"})[mt.tier]}">${mt.tier}-tier mega</b> (${mt.wr}%)`;}
  const topMoves=(r.moves||[]).slice(0,4).map(m=>m[0]).join(", ");
  return `<div class="muted" style="margin-top:6px;border-top:1px solid var(--card2);padding-top:6px">
    🏆 <b style="color:${wc}">${r.wr}% win rate</b> · ${r.teams} teams · ${r.cut} top-cut${r.best?` · best #${r.best}`:""}${mega}
    ${topMoves?`<div style="margin-top:2px">Most-run: ${topMoves}</div>`:""}</div>`;
}
function renderRole(){
  const e=STATE.lead; titleEl.textContent=e.name; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const roles=E.detectRoles(e); const cav=pranksterCaveat(e);
  const forms=[...new Set(roles.map(r=>r._form))];               // forms that actually have sets
  if(STATE.roleForm==null || !forms.includes(STATE.roleForm)) STATE.roleForm=roles[0]._form;  // default to the top role's form
  const fi=STATE.roleForm, fv=formView(e,fi);
  // Base / Mega / Mega X / Mega Y … toggle (only when this mon Mega-Evolves)
  let formBtns="";
  if(e.mega&&e.mega.length){
    const order=[-1].concat(e.mega.map((m,i)=>i)).filter(f=>forms.includes(f));
    formBtns=`<div class="formsel" style="margin-bottom:10px">`+order.map(f=>`<button class="btn ${f===fi?'active':''}" data-rf="${f}">${f<0?"Base":(e.mega[f].label||"Mega")}</button>`).join("")+`</div>`;
  }
  const shown=roles.map((r,i)=>({r,i})).filter(x=>x.r._form===fi);
  app.innerHTML=`${formBtns}
    <div class="card"><div class="row">${imgF(e,fi)}<div style="flex:1">${tbadges(fv.types)}
      <div class="muted" style="margin-top:4px">${fv.isMega?fv.label+' · '+fv.ability:(e.abilities||[]).join(", ")}</div></div></div>
      ${statBars(fv.baseStats)}
      ${e.transformedStats&&fi<0?`<div class="muted" style="margin-top:6px">⚡ Transforms: ${Object.values(e.transformedStats).join("/")} (${(e.tags||[]).join(", ")})</div>`:""}
      <div class="wk">${fv.weak.weak.map(([t,m])=>`<span class="${m>=4?'x4':'x2'}">${t} ×${m}</span>`).join("")}
        ${fv.weak.imm.map(t=>`<span style="background:#143a2c;color:#3ad29f">${t} immune</span>`).join("")}</div>
      ${cav?`<div class="muted" style="color:#ffd9a0">⚠ ${cav}</div>`:""}
      ${pedigreeHTML(e,fi)}</div>
    <h3 style="margin:6px 2px">${fv.isMega?fv.label+" sets":"Possible roles"} — pick one (you get a suggested set to tweak)</h3>
    ${shown.map(({r,i})=>{const set=E.recommendSet(e,r.key);return `<div class="card rolecard" data-i="${i}"><h3>${r.label}</h3><div class="muted">${r.note}</div>
      <div class="muted" style="margin-top:6px"><b>Item:</b> ${set.item} · <b>${set.nature}</b> · ${spreadStr(set.points)}</div>
      <div style="margin-top:4px">${set.moves.filter(Boolean).map(m=>moveChip(m)).join(" ")}</div></div>`;}).join("")}`;
  app.querySelectorAll("[data-rf]").forEach(b=>b.onclick=()=>{STATE.roleForm=+b.dataset.rf;renderRole();window.scrollTo(0,0);});
  app.querySelectorAll(".rolecard").forEach(c=>c.onclick=()=>{STATE.role=roles[+c.dataset.i];STATE.team=[mkMember(e,roles[+c.dataset.i].key)];STATE.q="";STATE.roleForm=null;go("builder");});
}

/* ---------------- BUILDER ---------------- */
function renderTeambar(){
  teambar.classList.remove("hidden"); teambar.innerHTML="";
  for(let i=0;i<6;i++){const m=STATE.team[i];const d=document.createElement("div");d.className="slot"+(m?"":" empty");d.dataset.i=i;
    if(m){d.innerHTML=imgF(m.entry,m.formIndex)+`<button class="x" data-i="${i}">×</button>`;}else d.textContent="+";
    teambar.appendChild(d);}
  teambar.querySelectorAll(".slot").forEach(s=>s.onclick=()=>{const i=+s.dataset.i;if(STATE.team[i])openEditor(STATE.team[i],i);});
  teambar.querySelectorAll(".x").forEach(b=>b.onclick=ev=>{ev.stopPropagation();STATE.team.splice(+b.dataset.i,1);renderBuilder();});
}
function needLabels(needs){const map={speed:"Speed control",redir:"Redirection",fakeout:"Fake Out",pivot:"Pivot",intimidate:"Intimidate",physical:"Physical attacker",special:"Special attacker",priority:"Priority"};return Object.entries(needs).filter(([k,v])=>v).map(([k])=>map[k]);}
// Tournament team model (tools/train-team-model.mjs): logistic regression learned from real Limitless
// teams + records. Predicts this team's per-game win rate vs the tournament field and which addition helps most.
function teamModelLine(team){
  const M=window.TEAM_MODEL; if(!M||!team||team.length<2) return "";
  const names=[...new Set(team.map(m=>m.name))];
  const feats=(sp,megas)=>{const f=sp.map(x=>"S:"+x).concat(megas.map(x=>"M:"+x));
    for(let i=0;i<sp.length;i++)for(let j=i+1;j<sp.length;j++)f.push("P:"+[sp[i],sp[j]].sort().join("|"));return f;};
  const megas=team.filter(m=>/ite( [XYZ])?$/.test(m.item||"")).map(m=>m.name);
  const pred=(sp,mg)=>1/(1+Math.exp(-(feats(sp,mg).reduce((a,k)=>a+(M.w[k]||0),M.bias))));
  const base=pred(names,megas);
  let tip="";
  if(names.length<6){
    const cands=Object.entries(M.teams).filter(([n,c])=>c>=15&&!names.includes(n)).map(([n])=>({n,d:pred(names.concat([n]),megas)-base})).sort((a,b)=>b.d-a.d).slice(0,3);
    if(cands.length) tip=` · best additions: ${cands.map(c=>`${c.n} (${c.d>=0?"+":""}${(100*c.d).toFixed(1)})`).join(", ")}`;
  }
  return `<div class="muted" style="margin-top:6px">🏆 <b>Tournament model</b>: ${(100*base).toFixed(1)}% predicted game win rate vs the field${tip}<span style="font-size:10px"> — learned from ${M.meta.teams} Limitless teams</span></div>`;
}
function healthCard(team){
  if(!team.length)return"";
  const h=E.teamHealth(team);
  const col=h.score>=82?'var(--good)':h.score>=52?'#ffd9a0':'var(--bad)';
  const flags=h.flags.slice(0,5).map(f=>`<span class="wk"><span class="${f.sev>=2?'x4':f.sev>=1?'x2':''}" style="${f.sev<1?'background:#3a2a14;color:#ffd9a0':''}">${f.msg}</span></span>`).join("");
  const ML={tailwind:"Tailwind",trickroom:"Trick Room",priority:"Priority offense",none:"⚠ no speed plan",open:""};
  const arche=team.length>=2&&ML[h.mode]?`<span class="tag good">${ML[h.mode]}</span>`:"";
  // meta-matchup block: Key / Top 20 / Top 50 toggle + expandable per-threat checked/uncovered list
  STATE.threatN=STATE.threatN||"key"; STATE.muMode=STATE.muMode||"none";
  const list=STATE.threatN==="key"?null:E.metaThreatList(STATE.threatN===50?50:20);
  const m=E.threatMatchups(team,list,{mode:STATE.muMode}), open=STATE.muOpen;
  const ntog=(v,l)=>`<button class="btn" style="padding:5px 9px;font-size:12px" data-tn="${v}">${STATE.threatN===v?'● ':''}${l}</button>`;
  const mtog=(v,l)=>`<button class="btn" style="padding:5px 9px;font-size:12px" data-mm="${v}">${STATE.muMode===v?'● ':''}${l}</button>`;
  const lab=STATE.threatN==="key"?"key threats":"top "+STATE.threatN+" used";
  const modeLab={none:"no speed control",tailwind:"Tailwind up",trickroom:"Trick Room up",both:"Tailwind or Trick Room"}[STATE.muMode];
  let muLine="";
  if(m.total){const ucol=m.uncovered?'var(--bad)':m.neutral?'#ffd9a0':'var(--good)';
    const rows=open?`<div class="muted" style="margin-top:6px;font-size:11px">Speed mode:</div><div class="seg" style="margin-top:3px;flex-wrap:wrap">${mtog("none","No speed ctrl")}${mtog("tailwind","Tailwind")}${mtog("trickroom","Trick Room")}${mtog("both","Both")}</div><div style="margin-top:6px">${m.rows.map(matchupRow).join("")}<div class="muted" style="font-size:10px;margin-top:4px">✅ check (walls+KOs / outspeeds+OHKOs) · 🟡 soft · ⚠️ uncovered. % = guaranteed (min-roll) damage. Speed checks evaluated with ${modeLab}.</div></div>`:"";
    muLine=`<div style="margin-top:8px">
      <div class="row" data-muopen="1" style="cursor:pointer"><div style="flex:1"><b>Meta matchups</b> <span class="muted">vs ${lab} · ${modeLab}</span></div><div class="muted">${open?'▾ hide':'▸ details'}</div></div>
      <div class="muted" style="margin-top:2px"><b style="color:var(--good)">${m.checked} checked</b> · <b style="color:#ffd9a0">${m.neutral} soft</b> · <b style="color:${ucol}">${m.uncovered} uncovered</b> of ${m.total}${m.uncovered?` — <span style="color:var(--bad)">${m.uncoveredNames.slice(0,3).join(", ")}${m.uncoveredNames.length>3?"…":""}</span>`:""}</div>
      <div class="seg" style="margin-top:6px;flex-wrap:wrap">${ntog("key","Key 13")}${ntog(20,"Top 20")}${ntog(50,"Top 50")}</div>
      ${rows}</div>`;}
  return `<div class="card"><div class="row"><div style="flex:1"><b>Team Health</b> ${arche}<div class="muted">Reg M-D synergy · live as you build</div></div>
    <div class="scorebadge"><b style="font-size:30px;color:${col}">${h.score}</b><small>${h.grade}</small></div></div>
    ${teamModelLine(team)}
    ${muLine}
    ${h.flags.length?`<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:4px">${flags}</div>`:`<div class="muted good" style="margin-top:4px">No red flags ✓</div>`}</div>`;
}
// one threat row with the move used + damage numbers (deals back X% / takes Y%)
const TIER_ICON={3:["✅","var(--good)"],2:["✅","var(--good)"],1:["🟡","#ffd9a0"],0:["⚠️","var(--bad)"]};
function matchupRow(r){
  const [ic,cl]=TIER_ICON[r.tier];
  let dmg;
  if(r.by){
    const range=(r.deal!=null&&r.dealMax!=null&&r.dealMax!==r.deal)?r.deal+"–"+r.dealMax+"%":(r.deal!=null?r.deal+"%":"");
    const back=r.byMove?`${r.byMove} ${range}`:range;
    dmg=`${r.note}${back?' · hits back '+back:''}${r.take!=null?' · takes '+r.take+'%'+(r.takeMove?' '+r.takeMove:''):''}`;
  } else {
    dmg=`no check — ${r.bestWall?r.bestWall+' tanks it best, still takes '+r.take+'%'+(r.takeMove?' '+r.takeMove:''):"OHKO'd by everything"}`;
  }
  return `<div style="margin:5px 0">
    <div class="row"><span style="width:22px">${ic}</span><div style="flex:1;font-size:13px">${r.name}</div><div style="font-size:11px;color:${cl}">${r.by||'—'}</div></div>
    <div class="muted" style="font-size:10px;margin-left:22px;color:${cl}">${dmg}</div></div>`;
}
// wire the meta-matchup toggle + expand control inside any screen that renders healthCard
function bindHealthCard(){
  app.querySelectorAll("[data-tn]").forEach(b=>b.onclick=ev=>{ev.stopPropagation();const v=b.dataset.tn;STATE.threatN=(v==="key"?"key":+v);renderBuilder();window.scrollTo(0,0);});
  app.querySelectorAll("[data-mm]").forEach(b=>b.onclick=ev=>{ev.stopPropagation();STATE.muMode=b.dataset.mm;renderBuilder();window.scrollTo(0,0);});
  const mo=app.querySelector("[data-muopen]");if(mo)mo.onclick=()=>{STATE.muOpen=!STATE.muOpen;renderBuilder();window.scrollTo(0,0);};
}
function weakCard(tally,needs){
  return `<div class="card"><b>Team weaknesses</b>
    <div class="wk">${Object.entries(tally).sort((a,b)=>b[1].count-a[1].count||b[1].max-a[1].max).map(([t,v])=>`<span class="${v.max>=4?'x4':'x2'} ${v.count>=2?'stk':''}">${t} ${v.count>1?'×'+v.count:''}${v.max>=4?' (4×)':''}</span>`).join("")||'<span class="muted">none yet</span>'}</div>
    ${needs?(()=>{const nl=needLabels(needs);return nl.length?`<div class="muted">Still missing:</div><div class="needs">${nl.map(n=>`<span class="need">${n}</span>`).join("")}</div>`:`<div class="muted good">All core needs covered ✓</div>`;})():""}</div>`;
}
function renderBuilder(){
  titleEl.textContent=`Team (${STATE.team.length}/6)`; backBtn.classList.remove("hidden");
  exportBtn.classList.toggle("hidden",STATE.team.length<2);
  renderTeambar();
  const tally=E.teamWeakTally(STATE.team);
  const danger=Object.entries(tally).filter(([t,v])=>v.count>=2||v.max>=4).map(([t])=>t);
  const needs=E.teamNeeds(STATE.team);
  if(STATE.team.length>=6){
    app.innerHTML=healthCard(STATE.team)+coverageViz(STATE.team)+weakCard(tally,needs)+`<div class="card"><b>Team complete.</b>
      <div class="seg" style="margin-top:10px;flex-wrap:wrap"><button class="btn primary" id="exp2">Export / Share</button><button class="btn" id="save6">💾 Save</button><button class="btn" id="lab6">🧪 Battle Lab</button><button class="btn" id="spd6">⚡ Speed</button><button class="btn" id="calc6">🧮 Calc</button><button class="btn" id="opt6">🎯 Optimize</button><button class="btn" id="stress6">Stress test</button></div></div>`;
    $("#exp2").onclick=showExport; $("#save6").onclick=()=>go("saved"); $("#lab6").onclick=()=>go("lab"); $("#spd6").onclick=()=>go("speed"); $("#calc6").onclick=()=>go("calc"); $("#opt6").onclick=()=>go("optimize"); $("#stress6").onclick=()=>go("stress"); bindHealthCard(); return;
  }
  // STEP 1: choose what this slot does — driven by the role's needs plan (Phase 3) + threat map (Phase 4)
  if(!STATE.slotRole){
    const threats=E.archetypeThreats(STATE.lead);
    const threatCard=`<div class="card"><b>${STATE.lead.name} — threat map (Phase 4)</b><div class="muted">Loses to: ${threats.join(" · ")||"nothing major"}</div></div>`;
    const plan=E.planForLead(STATE.lead,STATE.role?STATE.role.key:"breaker");
    const planned=new Set(plan.map(p=>p[0]));
    const filledBy=k=>{const rd=SLOT_ROLES.find(r=>r.key===k);if(!rd)return false;return STATE.team.some(m=>{const ef=E.effOf(m);return rd.fill({types:ef.types,baseStats:ef.baseStats,abilities:ef.abilities,moves:(m.set&&m.set.moves)?m.set.moves.filter(Boolean):ef.moves});});};
    const planBtns=plan.map(([k,lab])=>{const done=filledBy(k);return `<button class="btn rolepick ${done?'':'primary'}" data-r="${k}">${done?'✓ ':''}${lab}</button>`;}).join("");
    const others=SLOT_ROLES.filter(r=>!planned.has(r.key)).map(r=>`<button class="btn rolepick" data-r="${r.key}">${r.label}</button>`).join("");
    app.innerHTML=healthCard(STATE.team)+(STATE.team.length>=3?coverageViz(STATE.team):"")+threatCard+weakCard(tally,null)+
      `<div class="card"><b>Slot ${STATE.team.length+1} — the plan (Phase 3)</b>
        <div class="muted">Your ${STATE.role?STATE.role.label:'lead'} needs these. Pick one to fill (✓ = covered).</div>
        <div class="seg" style="flex-wrap:wrap;margin-top:10px">${planBtns}</div>
        <div class="muted" style="margin-top:10px">Other roles</div>
        <div class="seg" style="flex-wrap:wrap;margin-top:4px">${others}</div>
        ${STATE.team.length>=1?`<button class="btn" id="spd" style="width:100%;margin-top:8px">⚡ Speed tiers vs the meta</button>`:""}
        ${STATE.team.length>=1?`<button class="btn" id="calc" style="width:100%;margin-top:8px">🧮 Damage calc</button>`:""}
        ${STATE.team.length>=1?`<button class="btn" id="opt" style="width:100%;margin-top:8px">🎯 Point optimizer (outspeed / survive)</button>`:""}
        ${STATE.team.length>=3?`<button class="btn" id="stress" style="width:100%;margin-top:8px">Stress-test the team ▸ (Phase 6)</button>`:""}</div>`;
    app.querySelectorAll(".rolepick").forEach(b=>b.onclick=()=>{STATE.slotRole=b.dataset.r;STATE.q="";renderBuilder();window.scrollTo(0,0);});
    const st=$("#stress");if(st)st.onclick=()=>go("stress");
    const sp=$("#spd");if(sp)sp.onclick=()=>go("speed");
    const cl=$("#calc");if(cl)cl.onclick=()=>go("calc");
    const op=$("#opt");if(op)op.onclick=()=>go("optimize");
    bindHealthCard();
    return;
  }
  // STEP 2: candidates that fill the chosen role, scored vs the core
  const roleDef=SLOT_ROLES.find(r=>r.key===STATE.slotRole)||SLOT_ROLES[SLOT_ROLES.length-1];
  const teamNames=new Set(STATE.team.map(m=>m.entry.name));
  // speed-control slot: which setters appear depends on what the team has committed to
  let fillFn=roleDef.fill, fillLabel=roleDef.label;
  if(STATE.slotRole==="speed"){const pref=E.speedSetterPref(STATE.team);
    if(pref==="trickroom"){fillFn=e=>e.moves.includes("Trick Room");fillLabel="Speed control (Trick Room)";}
    else if(pref==="tailwind"){fillFn=e=>e.moves.includes("Tailwind");fillLabel="Speed control (Tailwind)";}
    else{fillFn=e=>e.moves.includes("Tailwind")||e.moves.includes("Trick Room");fillLabel="Speed control (Tailwind / Trick Room)";}}
  const score=()=>{const q=STATE.q.toLowerCase();return E.DEX.filter(e=>!teamNames.has(e.name)&&e.name.toLowerCase().includes(q)&&(q?true:fillFn(e)))
    .map(e=>({e,s:E.scoreForSlot(e,STATE.team,STATE.slotRole)})).sort((a,b)=>b.s.total-a.s.total);};
  const cands=score();
  app.innerHTML=weakCard(tally,null)+
    `<div class="card"><div class="row"><b style="flex:1">Filling: ${fillLabel} · ${cands.length} fit</b><button class="btn" id="chg">↺ Change</button></div></div>
     <input class="search" id="q" placeholder="Search ANY Pokémon to add it (ignores the role filter)…" value="${STATE.q}">
     <div id="cands">${cands.slice(0,50).map(c=>candRow(c,danger)).join("")||'<div class="card muted">No Pokémon fit this role.</div>'}</div>`;
  $("#chg").onclick=()=>{STATE.slotRole=null;STATE.q="";renderBuilder();window.scrollTo(0,0);};
  const q=$("#q"); q.oninput=()=>{STATE.q=q.value;$("#cands").innerHTML=score().slice(0,50).map(c=>candRow(c,danger)).join("");bindCands();};
  bindCands();
}
function candRow(c,danger){
  const e=c.e,s=c.s; const cav=pranksterCaveat(e);
  const tags=[];
  if(e.moves.some(m=>E.SPEEDCTRL.includes(m)))tags.push(["Speed ctrl","good"]);
  if(e.moves.some(m=>E.REDIR.includes(m)))tags.push(["Redirect","good"]);
  if(e.moves.includes("Fake Out"))tags.push(["Fake Out","good"]);
  if(e.moves.some(m=>E.PIVOT.includes(m)))tags.push(["Pivot","good"]);
  if(e.moves.some(m=>E.PRIORITY.includes(m)))tags.push(["Priority","good"]);
  if((e.abilities||[]).includes("Intimidate"))tags.push(["Intimidate","good"]);
  if(e.mega&&e.mega.length)tags.push(["Mega",""]);
  if(s.chk>0)tags.push(["checks a threat","good"]);
  const flexRole=E.flexSpeedRole(e,STATE.team); if(flexRole)tags.push([flexRole,"good"]);
  if(s.weather)tags.push(["+"+s.weatherType,"good"]);
  // tournament pedigree (Limitless M-B): win rate when the sample is meaningful, plus mega tier
  if(s.wr!=null&&s.resTeams>=25)tags.push([s.wr+"% WR",s.adjWr>=52?"good":s.adjWr<=46?"bad":""]);
  if(s.mate>0)tags.push(["proven core +"+s.mate,"good"]);
  if(e.mega&&e.mega.length){const mt=E.megaTierList().find(t=>t.base===e.name);if(mt)tags.push([mt.tier+"-tier mega",["S","A"].includes(mt.tier)?"good":["D","F"].includes(mt.tier)?"bad":""]);}
  s.covers.forEach(t=>tags.push(["covers "+t,"good"]));
  s.dangerStacks.forEach(t=>tags.push(["stacks "+t,"bad"]));
  return `<div class="candrow" data-n="${e.name}">${img(e)}
    <div class="meta"><div class="nm">${e.name} ${tbadges(e.types)}</div>
      <div class="tags">${tags.slice(0,6).map(([t,c])=>`<span class="tag ${c}">${t}</span>`).join("")}</div>
      <div class="brk">role-fit ${s.exe!=null?s.exe:'–'}/40 · typing ${s.typing}/25${s.synergy?' · synergy '+(s.synergy>0?'+':'')+s.synergy:''}${s.enab?' · core +'+s.enab:''}${s.chk?' · checks +'+s.chk:''}${s.proven?' · proven '+(s.proven>0?'+':'')+s.proven:''}${s.mate?' · core +'+s.mate:''}${s.field?' · field '+(s.field>0?'+':'')+s.field:''}${s.spd<0?' · ⚠ off-speed '+s.spd:''}${cav?' · ⚠ caveat':''}</div></div>
    <div class="scorebadge"><b style="color:${s.total>=70?'var(--good)':s.total>=55?'var(--txt)':'var(--mut)'}">${s.total}</b><small>fit</small></div></div>`;
}
function bindCands(){app.querySelectorAll(".candrow").forEach(r=>r.onclick=()=>{
  const e=E.byName[r.dataset.n];
  if(STATE.slotRole==="speed"){                       // a COMMITTED mode overrides the setter's move; else its own
    const pref=E.speedSetterPref(STATE.team);
    const lean=(pref==="trickroom"||pref==="tailwind")?pref:null;
    const set=E.recommendSet(e,"speed",lean); while(set.moves.length<4)set.moves.push("");
    openEditor({entry:e,formIndex:(set.formIndex!=null?set.formIndex:-1),roleKey:"speed",set},-1);
  } else openEditor(mkMember(e),-1);
});}

/* ---------------- EXPORT ---------------- */
function showExport(){
  const paste=E.exportPaste(STATE.team);
  titleEl.textContent="Export"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden");
  app.innerHTML=`<div class="card"><b>Team (${STATE.team.length})</b><div class="grid" style="margin-top:8px">${STATE.team.map(m=>`<div class="mon">${imgF(m.entry,m.formIndex)}<div class="nm">${m.entry.name}${m.formIndex>=0?' (Mega)':''}</div></div>`).join("")}</div></div>
    <div class="card"><b>Share</b> <button class="btn" id="share">🔗 Copy link</button> <button class="btn" id="imgbtn">🖼️ Team image</button><div class="muted" id="shareInfo" style="margin-top:6px">A link reopens this exact team. The image is a shareable team sheet.</div></div>
    <div class="card"><b>Set list</b> <button class="btn" id="cp">Copy</button><pre class="paste" id="pst">${paste.replace(/</g,"&lt;")}</pre></div>`;
  $("#cp").onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(paste);$("#cp").textContent="Copied ✓";};
  $("#share").onclick=()=>{const url=location.origin+location.pathname+"#t="+E.encodeTeam(STATE.team);navigator.clipboard&&navigator.clipboard.writeText(url);$("#share").textContent="Copied ✓";$("#shareInfo").textContent=url.length>90?url.slice(0,90)+"…":url;};
  $("#imgbtn").onclick=()=>teamImage();
  backBtn.onclick=()=>go("builder");
}
// render a clean, sprite-free (CORS-safe) team-sheet PNG and download it
function teamImage(){
  const W=720, rowH=92, H=70+STATE.team.length*rowH+20, c=document.createElement("canvas"); c.width=W; c.height=H;
  const x=c.getContext("2d");
  x.fillStyle="#15172e"; x.fillRect(0,0,W,H);
  x.fillStyle="#e9eaf6"; x.font="bold 24px system-ui,sans-serif"; x.fillText("Champions Team",20,40);
  const h=E.teamHealth(STATE.team); x.fillStyle="#9aa0c8"; x.font="14px system-ui,sans-serif";
  x.fillText((E.archetypeChecklist(STATE.team).arche)+"  ·  Health "+h.score+" "+h.grade,20,60);
  STATE.team.forEach((m,i)=>{
    const y=72+i*rowH, ef=E.effOf(m);
    x.fillStyle="#1a1c34"; x.fillRect(16,y,W-32,rowH-10);
    // type chips
    let tx=28; (ef.types||m.entry.types).forEach(t=>{const w=x.measureText(t).width+16;x.fillStyle=TCOL[t]||"#888";x.fillRect(tx,y+12,w,18);x.fillStyle="#0b0d1f";x.font="bold 11px system-ui";x.fillText(t.toUpperCase(),tx+8,y+25);tx+=w+6;});
    x.fillStyle="#e9eaf6"; x.font="bold 18px system-ui"; x.fillText(m.entry.name+(m.formIndex>=0?" ("+(m.entry.mega&&m.entry.mega[m.formIndex]&&m.entry.mega[m.formIndex].label||"Mega")+")":""),28,y+50);
    x.fillStyle="#9aa0c8"; x.font="13px system-ui"; x.fillText("@ "+(m.set.item||"—")+"  ·  "+m.set.nature,28,y+70);
    const mv=(m.set.moves||[]).filter(Boolean).join(" / "); x.font="13px system-ui"; x.fillStyle="#c7cbe8";
    x.fillText(mv.length>62?mv.slice(0,62)+"…":mv,360,y+50);
  });
  c.toBlob(b=>{const u=URL.createObjectURL(b),a=document.createElement("a");a.href=u;a.download="champions-team.png";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);$("#imgbtn").textContent="Saved ✓";});
}

/* ---------------- SET EDITOR ---------------- */
function spreadStr(p){const o=[["HP","hp"],["Atk","atk"],["Def","def"],["SpA","spa"],["SpD","spd"],["Spe","spe"]];const s=o.filter(([l,k])=>p[k]).map(([l,k])=>p[k]+" "+l).join(" / ");return s||"no investment";}
function moveChip(m){const i=E.moveInfo(m);const c=TCOL[i.t]||'#555';return `<span class="tag" style="background:${i.t?c+'33':'var(--card2)'};color:${i.t?'#fff':'var(--mut)'}">${m}</span>`;}
function mkMember(e,roleKey){roleKey=roleKey||((E.detectRoles(e)[0]||{key:"breaker"}).key);const set=E.recommendSet(e,roleKey);while(set.moves.length<4)set.moves.push("");return {entry:e,formIndex:(set.formIndex!=null?set.formIndex:-1),roleKey,set};}
function openEditor(member,slotIndex){const m={entry:member.entry,formIndex:(member.formIndex==null?-1:member.formIndex),roleKey:member.roleKey,set:JSON.parse(JSON.stringify(member.set))};while(m.set.moves.length<4)m.set.moves.push("");STATE.editing={member:m,slotIndex};go("editor");}
function effForm(M){const e=M.entry;if(M.formIndex>=0&&e.mega&&e.mega[M.formIndex]&&e.mega[M.formIndex].baseStats){const mg=e.mega[M.formIndex];return {types:mg.type||e.types,baseStats:mg.baseStats,ability:mg.ability,isMega:true,label:mg.label||"Mega"};}return {types:e.types,baseStats:e.baseStats,ability:M.set.ability,isMega:false,label:"Base"};}
function moveOpt(name,sel){const i=E.moveInfo(name);const tag=i.t?` (${i.t}·${i.c}${i.bp?'·'+i.bp:''})`:'';return `<option value="${name}" ${name===sel?'selected':''}>${name}${tag}</option>`;}
function renderEditor(){
  const M=STATE.editing.member,e=M.entry,ef=effForm(M);
  titleEl.textContent=e.name;backBtn.classList.remove("hidden");exportBtn.classList.add("hidden");teambar.classList.add("hidden");
  const total=Object.values(M.set.points).reduce((a,b)=>a+(+b||0),0);
  const megaBtns=e.mega&&e.mega.length?`<div class="formsel"><button class="btn ${!ef.isMega?'active':''}" data-f="-1">Base</button>${e.mega.map((mg,i)=>`<button class="btn ${M.formIndex===i?'active':''}" data-f="${i}">${mg.label||'Mega'}</button>`).join("")}</div>`:"";
  const ms=[...e.moves].sort();
  const itemOpts=E.ITEMS.concat(ef.isMega&&e.megaStones?e.megaStones:[]).filter((v,i,a)=>a.indexOf(v)===i);
  app.innerHTML=`
    <div class="card"><div class="row">${imgF(e,M.formIndex)}<div style="flex:1">${tbadges(ef.types)}
      <div class="muted" style="margin-top:4px">${ef.isMega?ef.label+' · Ability: '+ef.ability:''}</div></div></div>
      ${megaBtns}${statBars(ef.baseStats)}</div>
    <div class="card">
      ${ef.isMega?'':`<div class="field"><label>Ability</label><select id="ab">${(e.abilities||[]).map(a=>`<option ${a===M.set.ability?'selected':''}>${a}</option>`).join("")}</select></div>`}
      <div class="field"><label>Item${ef.isMega?' — Mega Stone needed to evolve':''}</label><select id="it"><option value="" ${!M.set.item?'selected':''}>— none —</option>${itemOpts.map(it=>`<option ${it===M.set.item?'selected':''}>${it}</option>`).join("")}</select></div>
      <div class="field"><label>Nature</label><select id="na">${E.NATURES.map(n=>`<option ${n===M.set.nature?'selected':''}>${n}</option>`).join("")}</select></div>
      <div class="field"><label>Moves</label>${[0,1,2,3].map(i=>`<select class="mv" data-i="${i}" style="margin-bottom:5px"><option value="">— empty —</option>${ms.map(m=>moveOpt(m,M.set.moves[i])).join("")}</select>`).join("")}</div>
      <div class="field"><label>Stat points — <span class="total" id="tot" style="color:${total>66?'var(--bad)':'var(--good)'}">${total}/66</span> · max 32 each</label>
        <div class="sp">${[["HP","hp"],["Atk","atk"],["Def","def"],["SpA","spa"],["SpD","spd"],["Spe","spe"]].map(([l,k])=>`<div class="field"><label>${l}</label><input type="number" class="pt" data-k="${k}" min="0" max="32" value="${M.set.points[k]||0}"></div>`).join("")}</div></div>
      <button class="btn primary" id="save" style="width:100%">${STATE.editing.slotIndex<0?'Add to team':'Save changes'}</button>
    </div>`;
  // tapping Base <-> Mega keeps your current moves / nature / points / ability (the movepool is the
  // same for both forms). Only the held item changes to keep the form legal: a Mega form needs its
  // stone, and switching back to Base drops the stone.
  app.querySelectorAll(".formsel button").forEach(b=>b.onclick=()=>{const f=+b.dataset.f;M.formIndex=f;
    const stones=e.megaStones||[];
    if(f>=0){const stone=stones[f]||stones[0]; if(stone&&M.set.item!==stone)M.set.item=stone;}
    else if(stones.includes(M.set.item))M.set.item="";
    renderEditor();});
  const ab=$("#ab");if(ab)ab.onchange=()=>M.set.ability=ab.value;
  $("#it").onchange=()=>M.set.item=$("#it").value;
  $("#na").onchange=()=>M.set.nature=$("#na").value;
  app.querySelectorAll(".mv").forEach(s=>s.onchange=()=>M.set.moves[+s.dataset.i]=s.value);
  app.querySelectorAll(".pt").forEach(inp=>inp.oninput=()=>{const v=Math.max(0,Math.min(32,+inp.value||0));M.set.points[inp.dataset.k]=v;const t=Object.values(M.set.points).reduce((a,b)=>a+(+b||0),0);const tt=$("#tot");tt.textContent=t+"/66";tt.style.color=t>66?'var(--bad)':'var(--good)';});
  $("#save").onclick=()=>{const si=STATE.editing.slotIndex;if(si<0){STATE.team.push(M);STATE.slotRole=null;}else STATE.team[si]=M;STATE.q="";go("builder");};
}
/* ---------------- STRESS TEST (Phase 6) + LEGALITY (Phase 7) ---------------- */
function renderStress(){
  titleEl.textContent="Stress test"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const res=E.stressTest(STATE.team); const dups=E.itemClause(STATE.team); const off=E.teamOffense(STATE.team);
  const speciesUnique=new Set(STATE.team.map(m=>m.entry.name)).size===STATE.team.length;
  const wc=E.winConRealism(STATE.team), ck=E.archetypeChecklist(STATE.team);
  STATE.threatN=STATE.threatN||"key"; STATE.muMode=STATE.muMode||"none";
  const list=STATE.threatN==="key"?null:E.metaThreatList(STATE.threatN===50?50:20);
  const mu=E.threatMatchups(STATE.team,list,{mode:STATE.muMode});
  const ntog=(v,l)=>`<button class="btn ${STATE.threatN===v?'primary':''}" data-tn="${v}">${l}</button>`;
  const mtog=(v,l)=>`<button class="btn ${STATE.muMode===v?'primary':''}" data-mm="${v}">${l}</button>`;
  const modeLab={none:"no speed control",tailwind:"Tailwind up",trickroom:"Trick Room up",both:"Tailwind or Trick Room"}[STATE.muMode];
  app.innerHTML=`
    <div class="card"><b>Archetype skeleton — ${ck.arche}</b> <span class="muted">(${ck.complete}/${ck.total})</span>
      ${ck.items.map(i=>`<div class="row" style="margin:4px 0"><span style="width:22px">${i.ok?'✅':'⬜'}</span><div class="${i.ok?'':'muted'}">${i.label}</div></div>`).join("")}</div>
    <div class="card"><b>Meta matchups — viability</b> <span class="muted">(a check survives its best hit & KOs back)</span>
      <div class="seg" style="margin-top:6px;flex-wrap:wrap">${ntog("key","Key threats")}${ntog(20,"Top 20 used")}${ntog(50,"Top 50 used")}</div>
      <div class="muted" style="margin-top:6px;font-size:11px">Speed mode (who outspeeds for offensive checks):</div>
      <div class="seg" style="margin-top:3px;flex-wrap:wrap">${mtog("none","No speed ctrl")}${mtog("tailwind","Tailwind")}${mtog("trickroom","Trick Room")}${mtog("both","Both")}</div>
      <div class="muted" style="margin-top:6px;font-size:11px">${STATE.threatN==="key"?"Curated offensive threat list":"Top "+STATE.threatN+" most-used in Champions Reg M-C (Pikalytics doubles)"} · speed checks with ${modeLab}.</div>
      <div class="muted" style="margin-top:4px"><b style="color:var(--good)">${mu.checked} checked</b> · <b style="color:#ffd9a0">${mu.neutral} soft/neutral</b> · <b style="color:${mu.uncovered?'var(--bad)':'var(--good)'}">${mu.uncovered} uncovered</b> of ${mu.total}.${mu.uncovered?' Fix the ⚠️ rows — they run through you.':' No threat runs through your team ✓'}</div>
      <div style="margin-top:6px">${mu.rows.map(matchupRow).join("")}</div>
      <div class="muted" style="margin-top:6px;font-size:11px">✅ real check (walls + KOs, or outspeeds + OHKOs) · 🟡 soft (survives or trades, no clean KO) · ⚠️ uncovered. % = guaranteed (min-roll) damage. Use 🎯 Optimize → Full spread to EV a check.</div></div>
    <div class="card"><b>Win-condition power</b> <span class="muted">(% of the meta it OHKO/2HKOs)</span>
      ${wc.wins.length?wc.wins.slice(0,4).map(w=>`<div class="row" style="margin:5px 0"><b style="width:46px;color:${w.frac>=70?'var(--good)':w.frac>=45?'#ffd9a0':'var(--bad)'}">${w.frac}%</b><div>${w.name}</div></div>`).join(""):`<div class="muted">Add an attacker.</div>`}
      <div class="muted" style="margin-top:4px">Computed in your team's state (weather applied). A real win-con clears ≥60% of the meta.</div></div>
    <div class="card"><b>Phase 6 — vs the meta archetypes</b>
      ${res.map(r=>`<div class="row" style="margin:7px 0"><span style="width:26px;font-size:18px">${r.ok?'✅':'⚠️'}</span><div><b>${r.a}</b><div class="muted">${r.ok?'Covered — '+r.why:'Risky — no '+r.why}</div></div></div>`).join("")}</div>
    <div class="card"><b>Offensive coverage</b>
      <div class="muted">Attacking types: ${off.atk.join(", ")||"none yet"}</div>
      <div class="muted" style="margin-top:4px">Hits super-effectively: <b style="color:${off.se.length>=12?'var(--good)':'var(--txt)'}">${off.se.length}/18</b> types</div>
      ${off.gaps.length?`<div class="wk" style="margin-top:6px">${off.gaps.map(t=>`<span class="x2">${t}</span>`).join("")}</div><div class="muted">↑ resisted by your whole team — coverage holes a wall of these types exploits.</div>`:`<div class="muted good" style="margin-top:4px">No type resists your entire team ✓</div>`}</div>
    <div class="card"><b>Phase 7 — legality</b>
      <div class="row" style="margin:7px 0"><span style="width:26px;font-size:18px">${dups.length?'⚠️':'✅'}</span><div>Item Clause${dups.length?': duplicate items — '+dups.join(", "):' — all items unique'}</div></div>
      <div class="row" style="margin:7px 0"><span style="width:26px;font-size:18px">${speciesUnique?'✅':'⚠️'}</span><div>Species Clause — ${speciesUnique?'all unique':'DUPLICATE species'}</div></div>
      <div class="muted">Megas: you may carry several stones but evolve only one per battle.</div></div>`;
  app.querySelectorAll("[data-tn]").forEach(b=>b.onclick=()=>{const v=b.dataset.tn;STATE.threatN=(v==="key"?"key":+v);renderStress();window.scrollTo(0,0);});
  app.querySelectorAll("[data-mm]").forEach(b=>b.onclick=()=>{STATE.muMode=b.dataset.mm;renderStress();window.scrollTo(0,0);});
  backBtn.onclick=()=>go("builder");
}
/* ---------------- SPEED TIERS ---------------- */
function speedRow(r){
  return `<div class="row" style="padding:5px 8px;border-radius:8px;margin:1px 0;${r.mine?'background:var(--card2);outline:1px solid var(--accent)':''}">
    <b style="width:40px;text-align:right;color:${r.mine?'var(--accent)':'var(--txt)'}">${r.spe}</b>
    <div style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${r.mine?'font-weight:700':''}">${r.name}</div>
    <div class="tags">${(r.tags||[]).map(t=>`<span class="tag">${t}</span>`).join("")}</div></div>`;
}
function renderSpeed(){
  titleEl.textContent="Speed tiers"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  STATE.spd=STATE.spd||{tailwind:false,trickRoom:false};
  const {rows,weather}=E.speedRows(STATE.team,{tailwind:STATE.spd.tailwind,trickRoom:STATE.spd.trickRoom});
  const chip=(on,lab,key)=>`<button class="btn ${on?'primary':''}" data-k="${key}">${lab}</button>`;
  app.innerHTML=`
    <div class="card"><div class="muted">Your team (highlighted) placed against the meta at its most-common spreads — Level 50${weather?', '+weather+' up':''}. Choice Scarf and weather-speed abilities are auto-applied.${STATE.spd.trickRoom?' <b>Trick Room:</b> top of the list moves FIRST.':''}</div>
      <div class="seg" style="margin-top:10px">${chip(STATE.spd.tailwind,'My Tailwind ×2',"tailwind")}${chip(STATE.spd.trickRoom,'Trick Room',"trickRoom")}</div></div>
    <div class="card" style="padding:6px">${rows.map(speedRow).join("")||'<div class="muted">Add a Pokémon first.</div>'}</div>`;
  app.querySelectorAll(".seg button").forEach(b=>b.onclick=()=>{STATE.spd[b.dataset.k]=!STATE.spd[b.dataset.k];renderSpeed();});
  backBtn.onclick=()=>go("builder");
}
/* ---------------- DAMAGE CALC ---------------- */
function calcDefenders(){
  const list=STATE.team.map((m,i)=>({key:"team:"+i,label:m.entry.name+(m.formIndex>=0?" (Mega)":"")+" — yours",member:m}));
  const seen=new Set(STATE.team.map(m=>m.entry.name));
  E.metaBenchmarks(30).forEach(b=>{if(seen.has(b.name))return;seen.add(b.name);const mem=E.benchMember(b.name);if(mem)list.push({key:"meta:"+b.name,label:b.name+(mem.formIndex>=0?" (Mega)":""),member:mem});});
  return list;
}
function renderCalc(){
  titleEl.textContent="Damage calc"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  if(!STATE.team.length){app.innerHTML=`<div class="card muted">Add a Pokémon first.</div>`;backBtn.onclick=()=>go("builder");return;}
  const C=STATE.calc=STATE.calc||{attIdx:0,move:null,defKey:null,weather:null,spread:false,intimidate:false,burn:false,atkStage:0};
  if(C.attIdx>=STATE.team.length)C.attIdx=0;
  const att=STATE.team[C.attIdx];
  const moves=(att.set.moves||[]).filter(m=>{const i=E.moveInfo(m);return m&&(i.c==="Phys"||i.c==="Spec")&&i.bp;});
  if(!moves.includes(C.move))C.move=moves[0]||null;
  const defs=calcDefenders();
  if(!defs.find(d=>d.key===C.defKey))C.defKey=defs.find(d=>!d.key.startsWith("team:"+C.attIdx))?.key||defs[0].key;
  if(C.weather===null)C.weather=E.teamWeather(STATE.team)||"";
  const def=defs.find(d=>d.key===C.defKey).member;
  const res=C.move?E.calcDamage(att,C.move,def,{weather:C.weather,spread:C.spread,intimidate:C.intimidate,burn:C.burn,atkStage:C.atkStage}):null;
  const opt=(v,sel,lab)=>`<option value="${v}" ${v===sel?'selected':''}>${lab||v}</option>`;
  const tog=(on,lab,key)=>`<button class="btn ${on?'primary':''}" data-tog="${key}">${lab}</button>`;
  let resHtml='<div class="muted">Pick a damaging move.</div>';
  if(res&&res.immune)resHtml=`<b style="color:var(--good)">Immune</b> — ${def.entry.name} takes 0 from ${C.move} (${res.type}).`;
  else if(res){const col=res.minPct>=100?'var(--good)':res.maxPct>=100?'#ffd9a0':res.minPct>=50?'#ffd9a0':'var(--bad)';
    resHtml=`<div style="font-size:26px;font-weight:800;color:${col}">${res.minPct}–${res.maxPct}%</div>
      <div style="font-weight:700;color:${col}">${res.ko}</div>
      <div class="muted" style="margin-top:4px">${res.min}–${res.max} dmg of ${res.hp} HP · ${C.move} ×${res.eff} effective</div>`;}
  app.innerHTML=`
    <div class="card"><div class="field"><label>Attacker (your team)</label><select id="att">${STATE.team.map((m,i)=>opt(i,C.attIdx,m.entry.name+(m.formIndex>=0?" (Mega)":""))).join("")}</select></div>
      <div class="field"><label>Move</label><select id="mv">${moves.length?moves.map(m=>{const mi=E.moveInfo(m);return opt(m,C.move,m+" ("+mi.t+"·"+mi.bp+")");}).join(""):'<option>— no damaging move —</option>'}</select></div></div>
    <div class="card"><div class="field"><label>Defender</label><select id="def">${defs.map(d=>opt(d.key,C.defKey,d.label)).join("")}</select></div></div>
    <div class="card"><label class="muted">Field</label>
      <div class="field"><label>Weather</label><select id="wx">${[["","none"],["sun","Sun"],["rain","Rain"],["sand","Sand"],["snow","Snow"]].map(([v,l])=>opt(v,C.weather,l)).join("")}</select></div>
      <div class="seg" style="margin-top:4px">${tog(C.spread,'Spread move',"spread")}${tog(C.intimidate,'Intimidate (−1)',"intimidate")}${tog(C.burn,'Burned',"burn")}</div>
      <div class="field" style="margin-top:8px"><label>Attacker boost: +${C.atkStage}</label><div class="seg">${[0,1,2,6].map(s=>`<button class="btn ${C.atkStage===s?'primary':''}" data-boost="${s}">+${s}</button>`).join("")}</div></div></div>
    <div class="card">${resHtml}</div>`;
  $("#att").onchange=()=>{C.attIdx=+$("#att").value;C.move=null;renderCalc();};
  $("#mv").onchange=()=>{C.move=$("#mv").value;renderCalc();};
  $("#def").onchange=()=>{C.defKey=$("#def").value;renderCalc();};
  $("#wx").onchange=()=>{C.weather=$("#wx").value;renderCalc();};
  app.querySelectorAll("[data-tog]").forEach(b=>b.onclick=()=>{C[b.dataset.tog]=!C[b.dataset.tog];renderCalc();});
  app.querySelectorAll("[data-boost]").forEach(b=>b.onclick=()=>{C.atkStage=+b.dataset.boost;renderCalc();});
  backBtn.onclick=()=>go("builder");
}

/* proven Reg M-B skeletons to start from (built from the real meta cores) */
const SAMPLE_TEAMS=[
  {name:"Tailwind Balance",note:"M-B's #1 core",mons:[["Garchomp",-1],["Charizard",1],["Kingambit",-1],["Basculegion-Male",-1],["Whimsicott",-1],["Floette",-1]]},
  {name:"Rain Offense",note:"Pelipper + Swampert",mons:[["Pelipper",-1],["Swampert",0],["Archaludon",-1],["Metagross",-1],["Sinistcha",-1],["Incineroar",-1]]},
  {name:"Trick Room",note:"Sinistcha setter",mons:[["Sinistcha",-1],["Mawile",0],["Sylveon",-1],["Gholdengo",-1],["Farigiraf",-1],["Incineroar",-1]]},
];
function loadSample(s){
  STATE.team=s.mons.map(([n,f])=>{const e=E.byName[n];if(!e)return null;const set=E.recommendSet(e,f>=0?"mega"+f:"meta");while(set.moves.length<4)set.moves.push("");return {entry:e,formIndex:(set.formIndex!=null?set.formIndex:f),roleKey:"meta",set};}).filter(Boolean);
  STATE.lead=STATE.team[0]&&STATE.team[0].entry; STATE.role=null; STATE.slotRole=null; STATE.q=""; go("builder");
}
/* ---------------- OPTIMIZER (outspeed / survive) ---------------- */
// the move a meta attacker hits `def` hardest with (for "check this threat" survival)
function worstIncoming(attName,def,weather){
  const att=E.benchMember(attName); if(!att)return null;
  let bm=null,bp=-1;
  for(const mv of (att.set.moves||[])){const i=E.moveInfo(mv);if(!mv||!(i.c==="Phys"||i.c==="Spec")||!i.bp)continue;
    const r=E.calcDamage(att,mv,def,{weather});if(r&&!r.immune&&r.maxPct>bp){bp=r.maxPct;bm=mv;}}
  return bm;
}
function renderOptimize(){
  titleEl.textContent="Point optimizer"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  if(!STATE.team.length){app.innerHTML=`<div class="card muted">Add a Pokémon first.</div>`;backBtn.onclick=()=>go("builder");return;}
  const O=STATE.opt=STATE.opt||{mode:"outspeed",mi:0,bench:null,move:null,tailwind:false,scarf:false,weather:""};
  if(O.mi>=STATE.team.length)O.mi=0;
  const me=STATE.team[O.mi];
  const benches=E.metaBenchmarks(40).map(b=>({label:b.name+" ("+b.spe+" Spe)",name:b.name,spe:b.spe})).filter(b=>E.byName[b.name]);
  if(!benches.find(b=>b.name===O.bench))O.bench=benches[0]&&benches[0].name;
  const opt=(v,sel,l)=>`<option value="${v}" ${v===sel?'selected':''}>${l||v}</option>`;
  const tog=(on,l,k)=>`<button class="btn ${on?'primary':''}" data-tog="${k}">${l}</button>`;
  const tgt=benches.find(b=>b.name===O.bench)||benches[0];
  let res="";
  if(O.mode==="spread"){ renderSpreadMode(O,me,benches,opt,tog); return; }
  if(O.mode==="outspeed"&&tgt){
    const r=E.optimizeOutspeed(me,tgt.spe,{tailwind:O.tailwind,scarf:O.scarf});
    res=r.possible
      ? `<div style="font-size:22px;font-weight:800;color:var(--good)">${r.points} Spe ${r.plusNature?'+ a +Spe nature':'(any nature)'}</div><div class="muted">reaches ${r.achieved} Spe — outspeeds ${tgt.name} (${tgt.spe})${O.tailwind?' under Tailwind':''}${O.scarf?' + Scarf':''}.</div>`
      : `<div style="font-size:18px;font-weight:700;color:var(--bad)">Can't outspeed ${tgt.name}</div><div class="muted">maxes at ${r.achieved} Spe vs their ${tgt.spe}. Use Tailwind, a Scarf, or priority.</div>`;
  } else if(O.mode==="survive"&&tgt){
    const att=E.benchMember(tgt.name);
    const moves=att?E.DEX&&(att.set.moves||[]).filter(m=>{const i=E.moveInfo(m);return m&&(i.c==="Phys"||i.c==="Spec")&&i.bp;}):[];
    if(!moves.includes(O.move))O.move=moves[0]||null;
    if(att&&O.move){
      const r=E.optimizeSurvive(me,att,O.move,{weather:O.weather});
      const SK={def:"Def",spd:"SpD"};
      res=(`<div class="field"><label>${tgt.name}'s move</label><select id="omv">${moves.map(m=>opt(m,O.move,m)).join("")}</select></div>`)+(
        r.immune?`<div style="color:var(--good);font-weight:700">Immune — takes 0.</div>`:
        r.possible?`<div style="font-size:22px;font-weight:800;color:var(--good)">${r.total===0?'0 investment':r.hp+' HP / '+r.def+' '+SK[r.defStat]}</div><div class="muted">survives ${tgt.name}'s ${O.move} (worst roll ${r.maxPct}% of HP)${O.weather?' in '+O.weather:''}.</div>`:
        `<div style="font-size:18px;font-weight:700;color:var(--bad)">Can't survive</div><div class="muted">${tgt.name}'s ${O.move} still does ${r.maxPct}% at max bulk. It's an OHKO.</div>`);
    }
  }
  app.innerHTML=`
    <div class="card"><div class="seg">${tog(O.mode==="outspeed",'Outspeed',"_outspeed")}${tog(O.mode==="survive",'Survive',"_survive")}${tog(O.mode==="spread",'Full spread',"_spread")}</div>
      <div class="field"><label>Your Pokémon</label><select id="ome">${STATE.team.map((m,i)=>opt(i,O.mi,m.entry.name+(m.formIndex>=0?" (Mega)":""))).join("")}</select></div>
      <div class="field"><label>${O.mode==="outspeed"?"Outspeed target":"Incoming attacker"}</label><select id="obench">${benches.map(b=>opt(b.name,O.bench,b.label)).join("")}</select></div>
      ${O.mode==="outspeed"?`<div class="seg">${tog(O.tailwind,'Tailwind',"tailwind")}${tog(O.scarf,'Choice Scarf',"scarf")}</div>`:
        `<div class="field"><label>Weather</label><select id="owx">${[["","none"],["sun","Sun"],["rain","Rain"],["sand","Sand"],["snow","Snow"]].map(([v,l])=>opt(v,O.weather,l)).join("")}</select></div>`}</div>
    <div class="card">${res||'<div class="muted">…</div>'}</div>`;
  $("#ome").onchange=()=>{O.mi=+$("#ome").value;O.move=null;renderOptimize();};
  $("#obench").onchange=()=>{O.bench=$("#obench").value;O.move=null;renderOptimize();};
  const wx=$("#owx");if(wx)wx.onchange=()=>{O.weather=wx.value;renderOptimize();};
  const omv=$("#omv");if(omv)omv.onchange=()=>{O.move=omv.value;renderOptimize();};
  app.querySelectorAll("[data-tog]").forEach(b=>b.onclick=()=>{const k=b.dataset.tog;if(k==="_outspeed")O.mode="outspeed";else if(k==="_survive")O.mode="survive";else if(k==="_spread")O.mode="spread";else O[k]=!O[k];renderOptimize();});
  backBtn.onclick=()=>go("builder");
}
// Full-spread mode: build a real competitive spread from goals.
// Headline flow = "check a threat": survive its best hit AND OHKO/2HKO it back — exactly EV'd to check it.
// Plus optional independent speed goal and a second survive target.
// the meta threat this mon is naturally best suited to check: lowest incoming hit it can still hit back
function naturalCheck(me,benches,weather){
  let best=null,bestScore=1e9;
  for(const b of benches){
    const inc=worstIncoming(b.name,me,weather); if(!inc)continue;
    const att=E.benchMember(b.name); const ir=E.calcDamage(att,inc,me,{weather});
    const incPct=ir&&!ir.immune?ir.maxPct:0;
    // how hard can we hit them back (best of our set)
    let outPct=0;for(const mv of (me.set.moves||[])){const r=E.calcDamage(me,mv,att,{weather,spread:false});if(r&&!r.immune&&r.minPct>outPct)outPct=r.minPct;}
    // prefer threats we survive AND can pressure: penalise being OHKO'd, reward our return damage
    const score=incPct-(outPct>=50?20:outPct>=100?40:0);
    if(incPct<100&&score<bestScore){bestScore=score;best=b.name;}
  }
  return best||(benches[0]&&benches[0].name);
}
function renderSpreadMode(O,me,benches,opt,tog){
  if(O._checkMi!==O.mi){O.check=naturalCheck(me,benches,O.weather);O._checkMi=O.mi;}   // role-aware default per mon
  if(O.check===undefined)O.check=naturalCheck(me,benches,O.weather);
  O.koMode=O.koMode||"2hko";
  if(O.sSpeed===undefined)O.sSpeed=false;
  O.sBench=O.sBench||(benches[0]&&benches[0].name);
  const goals={weather:O.weather};
  // check-threat: derive a survive (their worst hit) + a KO back, both on the same threat
  const survivals=[], kos=[];
  if(O.check){
    const inc=worstIncoming(O.check,me,O.weather);
    if(inc)survivals.push({benchName:O.check,move:inc,weather:O.weather});
    kos.push({benchName:O.check,ko:O.koMode,weather:O.weather});
  }
  // optional independent speed goal
  let speBench=null;
  if(O.sSpeed){speBench=benches.find(b=>b.name===O.sBench)||benches[0];}
  const r=E.optimizeSpread(me,{
    speed:O.sSpeed&&!!speBench, speedTargetSpe:speBench?speBench.spe:null, speedName:speBench?speBench.name:"",
    speedTW:O.tailwind, speedScarf:O.scarf,
    survivals, kos
  });
  const SK={hp:"HP",atk:"Atk",def:"Def",spa:"SpA",spd:"SpD",spe:"Spe"};
  const p=r.points, order=["hp","atk","def","spa","spd","spe"];
  const spreadStr=order.filter(k=>p[k]>0).map(k=>p[k]+" "+SK[k]).join(" / ")||"0 (all neutral)";
  const total=order.reduce((s,k)=>s+p[k],0);
  const line=(arr,cls,mark)=>arr.map(x=>`<div style="color:var(--${cls})">${mark} ${x}</div>`).join("");
  const inc=O.check?worstIncoming(O.check,me,O.weather):null;
  app.innerHTML=`
    <div class="card"><div class="seg">${tog(false,'Outspeed',"_outspeed")}${tog(false,'Survive',"_survive")}${tog(true,'Full spread',"_spread")}</div>
      <div class="field"><label>Your Pokémon</label><select id="ome">${STATE.team.map((m,i)=>opt(i,O.mi,m.entry.name+(m.formIndex>=0?" (Mega)":""))).join("")}</select></div>
      <div class="field"><label>Check this meta threat — survive its best hit & KO back</label><select id="ocheck">${[["","(none)"]].concat(benches.map(b=>[b.name,b.name])).map(([v,l])=>opt(v,O.check,l)).join("")}</select></div>
      <div class="seg">${tog(O.koMode==="ohko",'OHKO it',"_ohko")}${tog(O.koMode==="2hko",'2HKO it',"_2hko")}</div>
      <div class="field"><label>Weather</label><select id="owx">${[["","none"],["sun","Sun"],["rain","Rain"],["sand","Sand"],["snow","Snow"]].map(([v,l])=>opt(v,O.weather,l)).join("")}</select></div>
      <div class="seg">${tog(O.sSpeed,'+ Outspeed goal',"sSpeed")}</div>
      ${O.sSpeed?`<div class="field"><label>Outspeed target</label><select id="osb">${benches.map(b=>opt(b.name,O.sBench,b.label)).join("")}</select></div><div class="seg">${tog(O.tailwind,'Tailwind',"tailwind")}${tog(O.scarf,'Choice Scarf',"scarf")}</div>`:""}
    </div>
    <div class="card">
      ${inc?`<div class="muted" style="margin-bottom:6px">vs ${O.check}: its hardest hit on you is <b>${inc}</b>.</div>`:""}
      <div style="font-size:13px;color:var(--muted)">${me.entry.name}${me.formIndex>=0?" (Mega)":""} — ${r.nature}</div>
      <div style="font-size:20px;font-weight:800;color:${r.feasible?'var(--good)':'var(--bad)'}">${spreadStr}</div>
      <div class="muted" style="margin-bottom:8px">${total}/66 points used${r.feasible?'':' — over budget or a goal failed'}</div>
      ${line(r.achieves,"good","✓")}
      ${line(r.failures,"bad","✗")}
      <button class="btn primary" id="oapply" style="margin-top:10px;width:100%">Apply this spread to ${me.entry.name}</button>
    </div>`;
  $("#ome").onchange=()=>{O.mi=+$("#ome").value;renderOptimize();};
  $("#ocheck").onchange=()=>{O.check=$("#ocheck").value;renderOptimize();};
  const wx=$("#owx");if(wx)wx.onchange=()=>{O.weather=wx.value;renderOptimize();};
  const sb=$("#osb");if(sb)sb.onchange=()=>{O.sBench=sb.value;renderOptimize();};
  $("#oapply").onclick=()=>{
    me.set.points=Object.assign({},r.points); me.set.nature=r.nature;
    go("builder");
  };
  app.querySelectorAll("[data-tog]").forEach(b=>b.onclick=()=>{const k=b.dataset.tog;
    if(k==="_outspeed")O.mode="outspeed";else if(k==="_survive")O.mode="survive";else if(k==="_spread")O.mode="spread";
    else if(k==="_ohko")O.koMode="ohko";else if(k==="_2hko")O.koMode="2hko";else O[k]=!O[k];renderOptimize();});
  backBtn.onclick=()=>go("builder");
}
/* ---------------- IMPORT ---------------- */
function renderImport(){
  titleEl.textContent="Import team"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  app.innerHTML=`
    <div class="card"><b>Start from a proven skeleton <span class="muted" style="font-size:11px">(cores proven in Reg M-B)</span></b>
      <div style="margin-top:8px">${SAMPLE_TEAMS.map((s,i)=>`<button class="btn" data-sample="${i}" style="width:100%;margin-bottom:6px;text-align:left">▸ ${s.name} <span class="muted">— ${s.note}</span></button>`).join("")}</div></div>
    <div class="card"><div class="muted">…or paste a Showdown export / pokepaste text — or a pokepast.es link — to load and analyse any team. Showdown EVs are converted to Champions points.</div>
      <textarea id="pastein" style="width:100%;height:160px;margin-top:10px;background:var(--card2);color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:10px;font:12px/1.4 ui-monospace,monospace" placeholder="Tauros-Paldea-Aqua @ ...&#10;Ability: Intimidate&#10;- Close Combat&#10;...&#10;&#10;or  https://pokepast.es/abc123def456..."></textarea>
      <button class="btn primary" id="load" style="width:100%;margin-top:8px">Load team</button>
      <div class="muted" id="impmsg" style="margin-top:8px"></div></div>`;
  app.querySelectorAll("[data-sample]").forEach(b=>b.onclick=()=>loadSample(SAMPLE_TEAMS[+b.dataset.sample]));
  $("#load").onclick=async()=>{
    let text=$("#pastein").value.trim(); const msg=$("#impmsg");
    if(!text){msg.textContent="Paste a team first.";return;}
    const urlm=text.match(/https?:\/\/pokepast\.es\/[0-9a-f]+/i);
    if(urlm){msg.textContent="Fetching pokepaste…";try{const r=await fetch(urlm[0].replace(/\/raw$/,"")+"/raw");text=await r.text();}catch(e){msg.textContent="Couldn't fetch that link (network/CORS). Paste the text instead.";return;}}
    const team=E.parsePaste(text);
    if(!team.length){msg.textContent="No Pokémon recognised. Check the species names.";return;}
    STATE.team=team.slice(0,6); STATE.lead=team[0].entry; STATE.role=null; STATE.slotRole=null; STATE.q="";
    go("builder");
  };
  backBtn.onclick=()=>go("start");
}
/* ---------------- SAVED TEAMS (localStorage) ---------------- */
function renderSaved(){
  titleEl.textContent="Saved teams"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const list=savedTeams(), cur=STATE.team&&STATE.team.length;
  const esc=s=>String(s).replace(/"/g,"&quot;").replace(/</g,"&lt;");
  const flash=STATE.savedFlash; STATE.savedFlash=null;
  const saveCard=cur?`<div class="card"><b>Save this team (${STATE.team.length}/6)</b>
      <div class="muted" style="margin-top:2px">Stored on this device — pull it up and tweak any time. Saving the same name overwrites it.</div>
      <div class="row" style="margin-top:8px;gap:6px"><input class="search" id="svname" style="margin:0;flex:1" placeholder="Team name…" value="${esc(STATE.savedName||'')}">
      <button class="btn primary" id="svbtn" style="white-space:nowrap">Save</button></div>
      <div id="svmsg" style="margin-top:6px;color:${flash?'var(--good)':'var(--mut)'};font-size:13px">${flash?'✓ Saved “'+esc(flash)+'” — it’s in your list below.':''}</div></div>`:"";
  const rows=list.length?list.map(t=>{
    const team=E.decodeTeam(t.code)||[];
    const sprites=team.slice(0,6).map(m=>`<img loading="lazy" src="${megaSpriteOf(m.entry,m.formIndex)}" onerror="this.style.visibility='hidden'" style="width:36px;height:36px;object-fit:contain">`).join("");
    return `<div class="card"><div class="row"><b style="flex:1">${esc(t.name)}</b><span class="muted" style="font-size:11px">${t.n}/6 · ${new Date(t.ts).toLocaleDateString()}</span></div>
      <div class="row" style="margin-top:6px;flex-wrap:wrap;gap:2px">${sprites||'<span class="muted">empty</span>'}</div>
      <div class="seg" style="margin-top:8px"><button class="btn primary loadT" data-n="${esc(t.name)}">Load & tweak</button><button class="btn delT" data-n="${esc(t.name)}">Delete</button></div></div>`;
  }).join(""):`<div class="card muted">No saved teams yet. Build a team, then tap 💾 Save to keep it here between sessions.</div>`;
  app.innerHTML=saveCard+rows;
  if(cur){const nm=$("#svname");$("#svbtn").onclick=()=>{const name=(nm.value||"").trim();if(!name){$("#svmsg").textContent="Enter a name first.";return;}saveTeamAs(name,STATE.team);STATE.savedName=name;STATE.savedFlash=name;renderSaved();};}
  app.querySelectorAll(".loadT").forEach(b=>b.onclick=()=>{const rec=savedTeams().find(t=>t.name===b.dataset.n);if(!rec)return;const team=E.decodeTeam(rec.code);if(team&&team.length){STATE.team=team.slice(0,6);STATE.lead=team[0].entry;STATE.role=null;STATE.slotRole=null;STATE.q="";STATE.savedName=rec.name;go("builder");}});
  app.querySelectorAll(".delT").forEach(b=>b.onclick=()=>{if(confirm("Delete “"+b.dataset.n+"”?")){deleteSaved(b.dataset.n);renderSaved();}});
  backBtn.onclick=()=>go(cur?"builder":"start");
}

/* ---------------- BOX BUILDER (optimal team from owned Pokémon) ---------------- */
// pick the best member set for a box entry, reusing the builder's recommend logic
function boxMember(e){return mkMember(e);}
function teamDiff(a,b){const B=new Set(b.map(m=>m.entry.name));return a.filter(m=>!B.has(m.entry.name)).length;}
// beam search: from the owned pool (with starred mons forced on), assemble the highest-fit legal 6.
function buildBoxTeams(poolEntries,starredEntries){
  const target=Math.min(6,poolEntries.length);
  const starNames=new Set(starredEntries.map(e=>e.name));
  // prefilter for speed: keep every starred mon + the top ~40 by standalone fit
  const solo=poolEntries.map(e=>({e,s:E.scoreForSlot(e,[],"any").total})).sort((a,b)=>b.s-a.s);
  const pool=[]; const cap=Math.max(40,starredEntries.length);
  for(const {e} of solo) if(starNames.has(e.name)) pool.push(e);
  for(const {e} of solo) if(!starNames.has(e.name)&&pool.length<cap) pool.push(e);
  const seed=starredEntries.slice(0,6).map(boxMember);
  let beams=[{team:seed,used:new Set(seed.map(m=>m.entry.name)),score:0}];
  const BEAM=6,BRANCH=5;
  while(beams.some(b=>b.team.length<target)){
    const next=[];
    for(const beam of beams){
      if(beam.team.length>=target){next.push(beam);continue;}
      const cands=pool.filter(e=>!beam.used.has(e.name))
        .map(e=>({e,s:E.scoreForSlot(e,beam.team,"any").total})).sort((a,b)=>b.s-a.s).slice(0,BRANCH);
      if(!cands.length){next.push(beam);continue;}
      for(const c of cands) next.push({team:beam.team.concat([boxMember(c.e)]),used:new Set([...beam.used,c.e.name]),score:beam.score+c.s});
    }
    const seen=new Map();
    for(const b of next){const sig=b.team.map(m=>m.entry.name).sort().join("|");const p=seen.get(sig);if(!p||b.score>p.score)seen.set(sig,b);}
    beams=[...seen.values()].sort((a,b)=>b.score-a.score).slice(0,BEAM);
  }
  const complete=beams.filter(b=>b.team.length===target);
  complete.forEach(b=>{const h=E.teamHealth(b.team);b.health=h.score;b.grade=h.grade;b.flags=h.flags;b.rank=h.score*3+b.score/Math.max(1,b.team.length);});
  complete.sort((a,b)=>b.rank-a.rank);
  const out=[];
  for(const b of complete){if(out.every(o=>teamDiff(o.team,b.team)>=2)){out.push(b);if(out.length>=4)break;}}
  return out;
}
const GRADE_COL={A:"var(--good)",B:"var(--good)",C:"var(--txt)",D:"var(--bad)",F:"var(--bad)"};
function renderBox(){
  titleEl.textContent="Box builder"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const boxList=LS.get(BOX_KEY,[]), box=new Set(boxList), star=new Set(LS.get(STAR_KEY,[]));
  const q=(STATE.q||"").toLowerCase();
  const list=E.DEX.filter(e=>e.name.toLowerCase().includes(q)).sort((a,b)=>{
    const ao=box.has(a.name),bo=box.has(b.name); if(ao!==bo)return ao?-1:1; return a.name.localeCompare(b.name);});
  const tile=e=>{const owned=box.has(e.name),starred=star.has(e.name);
    return `<div class="mon boxmon${owned?' owned':''}" data-n="${e.name}">${img(e)}<div class="nm">${e.name}</div>
      ${owned?`<button class="starb${starred?' on':''}" data-star="${e.name}">${starred?'★':'☆'}</button>`:''}</div>`;};
  app.innerHTML=`<div class="card"><b>📦 Box builder</b>
      <div class="muted" style="margin-top:4px">Tap the Pokémon you own to add them to your box. Tap ★ on an owned mon to <b>force it onto the team</b>. Then build the best legal 6 the app can make from your box, with a few alternatives.</div>
      <div class="row" style="margin-top:10px;gap:6px;flex-wrap:wrap">
        <span class="muted" id="boxcount" style="flex:1">Box: <b>${box.size}</b> owned · <b>${star.size}</b> starred</span>
        <button class="btn primary" id="buildbtn"${box.size?'':' disabled'}>⚙️ Build best team</button>
        ${box.size?`<button class="btn" id="clearbox">Clear box</button>`:''}</div></div>
    <div id="boxout"></div>
    <input class="search" id="q" placeholder="Search ${E.DEX.length} Pokémon…" value="${STATE.q||''}">
    <div class="grid" id="boxgrid">${list.slice(0,400).map(tile).join("")}</div>`;
  const rebindGrid=()=>{
    app.querySelectorAll(".boxmon").forEach(t=>t.onclick=ev=>{
      if(ev.target.classList.contains("starb"))return;
      const n=t.dataset.n, b=new Set(LS.get(BOX_KEY,[]));
      if(b.has(n))b.delete(n); else b.add(n);
      LS.set(BOX_KEY,[...b]);
      if(!b.has(n)){const s=new Set(LS.get(STAR_KEY,[]));s.delete(n);LS.set(STAR_KEY,[...s]);}
      renderBox();window.scrollTo(0,window.scrollY);
    });
    app.querySelectorAll(".starb").forEach(sb=>sb.onclick=ev=>{
      ev.stopPropagation(); const n=sb.dataset.star, s=new Set(LS.get(STAR_KEY,[]));
      if(s.has(n))s.delete(n); else s.add(n);
      LS.set(STAR_KEY,[...s]); renderBox();window.scrollTo(0,window.scrollY);
    });
  };
  const qEl=$("#q"); qEl.oninput=()=>{STATE.q=qEl.value;const ql=qEl.value.toLowerCase();
    const l=E.DEX.filter(e=>e.name.toLowerCase().includes(ql)).sort((a,b)=>{const ao=box.has(a.name),bo=box.has(b.name);if(ao!==bo)return ao?-1:1;return a.name.localeCompare(b.name);});
    $("#boxgrid").innerHTML=l.slice(0,400).map(tile).join("");rebindGrid();};
  const cb=$("#clearbox"); if(cb)cb.onclick=()=>{if(confirm("Clear your whole box?")){LS.set(BOX_KEY,[]);LS.set(STAR_KEY,[]);renderBox();}};
  $("#buildbtn").onclick=()=>{
    const out=$("#boxout"); out.innerHTML=`<div class="card muted">⚙️ Building the best team from your ${box.size} Pokémon…</div>`;
    setTimeout(()=>{
      const teams=buildBoxTeams(ownedBox(),starredBox());
      if(!teams.length){out.innerHTML=`<div class="card muted">Couldn't build a team — add a few more Pokémon to your box.</div>`;return;}
      out.innerHTML=teams.map((t,i)=>boxResultCard(t,i)).join("");
      out.querySelectorAll(".loadbox").forEach(b=>b.onclick=()=>{const t=teams[+b.dataset.i];STATE.team=t.team.map(m=>({entry:m.entry,formIndex:m.formIndex,roleKey:m.roleKey,set:JSON.parse(JSON.stringify(m.set))}));STATE.lead=t.team[0].entry;STATE.role=null;STATE.slotRole=null;STATE.q="";go("builder");});
      out.scrollIntoView({behavior:"smooth",block:"start"});
    },30);
  };
  rebindGrid();
  backBtn.onclick=()=>go("start");
}
function boxResultCard(t,i){
  const star=new Set(LS.get(STAR_KEY,[]));
  const mons=t.team.map(m=>{const forced=star.has(m.entry.name);
    return `<div class="candrow" style="padding:6px">${imgF(m.entry,m.formIndex)}
      <div class="meta"><div class="nm" style="font-size:13px">${m.entry.name}${m.formIndex>=0?' <span class="mega" style="color:var(--accent)">(Mega)</span>':''}${forced?' <span class="tag good">★ forced</span>':''}</div>
        <div class="brk">${(m.set.moves||[]).filter(Boolean).join(" · ")||"—"}</div></div></div>`;}).join("");
  const flags=(t.flags||[]).filter(f=>f.sev>=1).slice(0,3).map(f=>`<div class="muted" style="font-size:12px">${f.sev>=2?'⚠':'•'} ${f.msg}</div>`).join("");
  return `<div class="card" style="border-color:${i===0?'var(--accent)':'var(--line)'}">
    <div class="row"><b style="flex:1">${i===0?'⭐ Best team':'Alternative '+i}</b>
      <span class="scorebadge"><b style="color:${GRADE_COL[t.grade]||'var(--txt)'};font-size:18px">${t.grade}</b><small>health ${t.health}</small></span></div>
    <div style="margin-top:8px">${mons}</div>
    ${flags?`<div style="margin-top:6px">${flags}</div>`:'<div class="muted" style="font-size:12px;margin-top:6px">✓ No major structural gaps.</div>'}
    <button class="btn primary loadbox" data-i="${i}" style="width:100%;margin-top:10px">Load & tweak this team</button></div>`;
}
/* ---------------- MEGA TIER LIST (Limitless results, current regulation) ---------------- */
// typing of the Mega form this row is about: Charizard Y is Fire/Flying, not Mega X's Fire/Dragon
function megaTypes(m){
  const megas=(m.entry&&m.entry.mega)||[]; if(!megas.length) return m.entry.types;
  const v=String(m.variant||'').trim().toUpperCase();
  const hit=v?megas.find(f=>String(f.label||'').toUpperCase().split(' ').pop()===v):null;
  return ((hit||megas[0]).type)||m.entry.types;
}
const TIER_COL={S:"#ff7043",A:"#f7c948",B:"#5cc46b",C:"#4d8cf5",D:"#9aa0c8",F:"#6b6f86"};
function renderMegas(){
  titleEl.textContent="Mega tier list"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const meta=(E.RESULTS&&E.RESULTS.meta)||{}, list=E.megaTierList();
  if(!list.length){app.innerHTML=`<div class="card muted">No tournament results loaded.</div>`;backBtn.onclick=()=>go("start");return;}
  const wrCol=w=>w>=52?"var(--good)":w<=46?"var(--bad)":"var(--txt)";
  const byTier={}; list.forEach(m=>(byTier[m.tier]=byTier[m.tier]||[]).push(m));
  const rowFor=m=>`<div class="candrow" data-n="${m.base}">${m.entry?imgF(m.entry,0):''}
    <div class="meta"><div class="nm">${m.entry?m.entry.label||m.base:m.base}${m.variant?' '+m.variant:''} ${m.entry?tbadges(megaTypes(m)):''}</div>
      <div class="brk">${m.teams} teams · ${m.top8} top-8 (${m.cutPct}%)${m.won?' · 🏆'+m.won+' won':''}</div></div>
    <div class="scorebadge"><b style="color:${wrCol(m.wr)}">${m.wr}%</b><small>win rate</small></div></div>`;
  app.innerHTML=`<div class="card"><b>Mega Evolutions by tournament results</b>
      <div class="muted" style="margin-top:4px">Champions Reg ${meta.format||'M-C'} · ${meta.events||'?'} Limitless tournaments · ${meta.teams||'?'} teams · updated ${meta.generated||'?'}.
      Tier = adoption + shrunk win rate. Win rate is the team's record while running that Mega.</div></div>
    ${["S","A","B","C","D","F"].filter(t=>byTier[t]).map(t=>`<div class="card">
      <b style="color:${TIER_COL[t]}">${t} tier</b> <span class="muted">(${byTier[t].length})</span>
      <div style="margin-top:6px">${byTier[t].map(rowFor).join("")}</div></div>`).join("")}`;
  app.querySelectorAll(".candrow").forEach(r=>r.onclick=()=>{const e=E.byName[r.dataset.n];if(e){STATE.lead=e;STATE.role=null;STATE.team=[];STATE.q="";STATE.roleForm=null;go("role");}});
  backBtn.onclick=()=>go("start");
}
/* ---------------- MEGA PAIRING TIER LIST ---------------- */
function renderPairs(){
  titleEl.textContent="Mega pairing tiers"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const meta=(E.RESULTS&&E.RESULTS.meta)||{}, list=E.megaPairList();
  if(!list.length){app.innerHTML=`<div class="card muted">No pairing data loaded.</div>`;backBtn.onclick=()=>go("start");return;}
  const wrCol=w=>w>=52?"var(--good)":w<=46?"var(--bad)":"var(--txt)";
  const byTier={}; list.forEach(m=>(byTier[m.tier]=byTier[m.tier]||[]).push(m));
  const sprite=p=>p.entry?`<img loading="lazy" src="${megaSpriteOf(p.entry,(p.entry.mega||[]).findIndex(mg=>!p.variant||(mg.label||"").indexOf(p.variant)>=0))}" onerror="this.onerror=null;this.src='${p.entry.spriteFallback}'" style="width:42px;height:42px;object-fit:contain">`:'';
  const rowFor=m=>`<div class="candrow"><div style="display:flex;align-items:center;gap:1px">${sprite(m.parts[0])}<span class="muted">+</span>${sprite(m.parts[1])}</div>
    <div class="meta"><div class="nm">${m.parts.map(p=>(p.entry?(p.entry.mega&&p.entry.mega[0]&&p.label):m.label)).length?m.parts.map(p=>p.label).join(" + "):m.label}</div>
      <div class="brk">${m.teams} teams · ${m.cutPct}% cut${m.won?' · 🏆'+m.won+' won':''}</div></div>
    <div class="scorebadge"><b style="color:${wrCol(m.wr)}">${m.wr}%</b><small>win rate</small></div></div>`;
  app.innerHTML=`<div class="card"><b>Mega pairings by tournament results</b>
      <div class="muted" style="margin-top:4px">~half of teams flex two Mega stones. This ranks how each duo performs together · ${meta.events||'?'} events · updated ${meta.generated||'?'}. Win rate of teams running both. Pairings on 5+ teams only (reliability floor).</div></div>
    ${["S","A","B","C","D","F"].filter(t=>byTier[t]).map(t=>`<div class="card">
      <b style="color:${TIER_COL[t]}">${t} tier</b> <span class="muted">(${byTier[t].length})</span>
      <div style="margin-top:6px">${byTier[t].map(rowFor).join("")}</div></div>`).join("")}`;
  backBtn.onclick=()=>go("start");
}

/* ---------------- COVERAGE + SPEED VISUALS ---------------- */
function coverageViz(team){
  if(!team||!team.length) return "";
  const rows=E.coverageProfile(team), sp=E.speedProfile(team);
  const offW=v=>v>=4?100:v>=2?72:v>=1?40:v>0?18:0;
  const offC=v=>v>=2?"var(--good)":v>=1?"var(--mut)":"var(--bad)";
  const defC=r=>r.imm?"var(--good)":r.weak>=3?"var(--bad)":r.weak===2?"#c8703f":r.res?"var(--good)":"var(--mut)";
  const defW=r=>{const n=team.length||1;return Math.round(Math.max(r.weak,r.res+r.imm)/n*100);};
  const gaps=rows.filter(r=>r.off<1).map(r=>r.type);
  const stacked=rows.filter(r=>r.weak>=3).map(r=>r.type);
  const bar=r=>`<div style="display:flex;align-items:center;gap:6px;font-size:11px;margin:2px 0">
      <span class="tt" style="background:${TCOL[r.type]||'#888'};min-width:52px;text-align:center">${r.type}</span>
      <span class="bar" style="flex:1;height:7px;background:var(--card2);border-radius:4px;overflow:hidden">
        <i style="display:block;height:100%;width:${offW(r.off)}%;background:${offC(r.off)}"></i></span>
      <span style="width:30px;text-align:right;color:${offC(r.off)}">${r.off===0?'0':'×'+r.off}</span>
      <span class="bar" style="flex:1;height:7px;background:var(--card2);border-radius:4px;overflow:hidden">
        <i style="display:block;height:100%;width:${defW(r)}%;background:${defC(r)}"></i></span>
      <span style="width:52px;text-align:right;color:${defC(r)}">${r.weak?r.weak+' weak':(r.imm?r.imm+' imm':(r.res?r.res+' res':'—'))}</span>
    </div>`;
  const maxSpe=Math.max(200,...sp.rows.map(r=>r.spe));
  const spRow=r=>`<div style="display:flex;align-items:center;gap:6px;font-size:11px;margin:2px 0">
      <span style="width:96px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${r.name}</span>
      <span class="bar" style="flex:1;height:7px;background:var(--card2);border-radius:4px;overflow:hidden">
        <i style="display:block;height:100%;width:${Math.round(r.spe/maxSpe*100)}%;background:${r.spe>=110?'var(--accent)':r.spe<=85?'#c8703f':'var(--mut)'}"></i></span>
      <b style="width:34px;text-align:right">${r.spe}</b>
      <span style="width:74px;text-align:right;color:var(--mut)">faster than ${r.pct}%</span>
    </div>`;
  return `<div class="card"><b>Coverage profile</b>
    <div class="muted" style="margin-top:2px">Left bar = your best offensive multiplier into that type. Right bar = how many of your ${team.length} are weak (red) or resist (green) it.</div>
    <div style="margin-top:8px">${rows.map(bar).join("")}</div>
    ${gaps.length?`<div class="muted" style="margin-top:8px;color:var(--bad)">No super-effective answer to: ${gaps.join(", ")}</div>`:`<div class="muted good" style="margin-top:8px">At least neutral coverage on every type.</div>`}
    ${stacked.length?`<div class="muted" style="color:var(--bad)">3+ members weak to: ${stacked.join(", ")}</div>`:""}
  </div>
  <div class="card"><b>Speed spread</b>
    <div class="muted" style="margin-top:2px">Against the top-50 meta at their common spreads. Median meta Speed is ${sp.benchMedian}.</div>
    <div style="margin-top:8px">${sp.rows.map(spRow).join("")}</div>
    <div class="muted" style="margin-top:6px">${sp.fast} fast (110+) · ${sp.mid} mid · ${sp.slow} slow (85−) — ${sp.twoMode?'<b class="good">two-mode: you can win under Tailwind OR Trick Room</b>':'single speed bracket: you need your own speed control to function'}</div>
  </div>`;
}

/* ---------------- MEGA PARTNER FINDER ---------------- */
function renderPartners(){
  titleEl.textContent="Mega partner finder"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const megas=E.DEX.filter(e=>e.mega&&e.mega.length).sort((a,b)=>a.name.localeCompare(b.name));
  if(!STATE.pf) STATE.pf={base:"Charizard",idx:1};
  const e=E.byName[STATE.pf.base]||megas[0];
  const forms=(e.mega||[]).map((mg,i)=>({i,label:mg.label||"Mega"}));
  const R=E.megaPartnerFinder(STATE.pf.base,STATE.pf.idx);
  const wrCol=w=>w>=52?"var(--good)":w<=46?"var(--bad)":"var(--txt)";
  const head=`<div class="card">
    <b>Pick a Mega — see who patches its holes</b>
    <div class="muted" style="margin-top:2px">Scores every other Mega on three things: does it resist what beats this one, does it KO what this one can't, and do the two cover different speed brackets.</div>
    <input class="search" id="pfq" placeholder="Search Megas…" value="${STATE.pfq||''}" style="margin-top:10px">
    <div class="grid" id="pfgrid">${megas.filter(m=>m.name.toLowerCase().includes((STATE.pfq||'').toLowerCase())).map(m=>
      `<div class="mon${m.name===STATE.pf.base?' owned':''}" data-n="${m.name}" style="${m.name===STATE.pf.base?'outline:2px solid var(--accent)':''}">${imgF(m,0)}<div class="nm">${m.name}</div></div>`).join("")}</div>
    ${forms.length>1?`<div class="formsel" style="margin-top:8px">${forms.map(f=>`<button class="btn ${f.i===STATE.pf.idx?'active':''}" data-f="${f.i}">${f.label}</button>`).join("")}</div>`:""}
  </div>`;
  if(!R){app.innerHTML=head+`<div class="card muted">No data for that Mega.</div>`;bindPF();backBtn.onclick=()=>go("start");return;}
  const A=R.anchor;
    const partnerRow=p=>{
    const ent=E.byName[p.base];
    return `<div class="candrow" data-n="${p.base}" data-i="${p.idx}">
      ${ent?imgF(ent,p.idx):''}
      <div class="meta"><div class="nm">${p.key} ${tbadges(p.types)}</div>
        <div class="brk">resists <b>${p.resists.length}/${R.weak.length}</b> of its weaknesses · solves <b>${p.solves.length}/${R.problems.length}</b> · survives ${p.survives}/${R.problems.length} · Spe ${p.spe}${p.twoMode?' · <b style="color:var(--accent)">two-mode</b>':''}</div>
        ${p.why&&p.why.length?`<div class="brk" style="color:var(--good)">${p.why.join(" · ")}</div>`:''}
        ${p.pair?`<div class="brk">played together on ${p.pair.teams} teams · ${p.pair.wr}% win rate</div>`:''}
      </div>
      <div class="scorebadge"><b style="color:${wrCol(p.rec?p.rec.wr:50)}">${p.score}</b><small>fit</small></div></div>`;
  };
  app.innerHTML=head+`
    <div class="card"><div class="row">${imgF(e,STATE.pf.idx)}<div style="flex:1">
        <b>${A.key}</b> ${tbadges(A.types)}
        <div class="muted">${A.ability} · Speed ${A.spe}${A.rec?` · ${A.rec.wr}% win rate over ${A.rec.teams} teams (${A.rec.tier} tier)`:''}</div></div></div>
      <div class="wk" style="margin-top:8px">${R.weak.length?R.weak.map(t=>`<span class="x2">${t}</span>`).join(""):'<span class="muted">no weaknesses</span>'}</div>
      <div class="muted"><b>${R.problems.length}</b> of the top 50 beat it in a straight exchange (★ = outspeeds it): ${R.problems.length?R.problems.map(p=>p.name+(p.outsped?'★':'')).join(", "):'nothing in the top 50'}</div>
      ${A.needs&&A.needs.list.length?`<div class="muted" style="margin-top:4px">Wants: ${A.needs.list.join(", ")}${A.needs.setup.length?` (setup: ${A.needs.setup.join(", ")})`:''}</div>`:''}</div>
    <div class="card"><b>Best partners</b> <span class="muted">(ranked by fit)</span>
      <div style="margin-top:6px">${R.partners.slice(0,12).map(partnerRow).join("")||'<div class="muted">No partners with enough tournament data.</div>'}</div></div>`;
  bindPF();
  app.querySelectorAll(".candrow").forEach(r=>r.onclick=()=>{STATE.pf={base:r.dataset.n,idx:+r.dataset.i};renderPartners();window.scrollTo(0,0);});
  backBtn.onclick=()=>go("start");
  function bindPF(){
    const q=$("#pfq"); if(q)q.oninput=()=>{STATE.pfq=q.value;renderPartners();};
    app.querySelectorAll("#pfgrid .mon").forEach(m=>m.onclick=()=>{STATE.pf={base:m.dataset.n,idx:0};renderPartners();window.scrollTo(0,0);});
    app.querySelectorAll(".formsel button").forEach(b=>b.onclick=()=>{STATE.pf.idx=+b.dataset.f;renderPartners();});
  }
}

/* ---------------- BATTLE LAB (in-browser offline simulation) ---------------- */
function b64paste(str){try{return btoa(unescape(encodeURIComponent(str))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}catch(e){return'';}}
let SIM=null;
function sim(){ if(!SIM) SIM=new SimClient('sim/worker.js'); return SIM; }
function runEvolve(){
  const escH=x=>String(x).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");
  const out=$("#evoout"), btn=$("#runevo"); const paste=$("#labpaste").value.trim();
  if(!paste){ out.innerHTML=`<div class="muted" style="margin-top:8px">Paste or build a team first.</div>`; return; }
  const locks=$("#evolocks").value.split("\n").map(l=>l.trim()).filter(Boolean).map(l=>{ const [species,slot,...v]=l.split(":"); return { species:(species||"").trim(), slot:(slot||"").trim().toLowerCase(), value:v.join(":").trim()||undefined }; }).filter(l=>l.species&&l.slot);
  const opts={ rounds:+$("#evorounds").value, opponents:+$("#evoopp").value, children:10, games:2, locks, spreads:$("#evospreads").checked, format:$("#evoformat").value, smart:$("#evosmart").checked };
  btn.disabled=true; const t0=Date.now();
  const pct=x=>x==null?"–":(100*x).toFixed(0)+"%";
  out.innerHTML=`<div class="muted" style="margin-top:8px">Starting… (runs on-device; Standard takes a few minutes)</div>`;
  sim().ready.then(()=>sim().evolve(paste,opts,(p)=>{
    const bar=Math.round(100*(p.done||0)/(p.total||1));
    out.innerHTML=`<div style="margin-top:8px"><div class="muted" style="font-size:12px">${escH(p.stage||"")}${p.best!=null?` · current best ${pct(p.best)}`:""}</div>
      <div style="height:6px;background:var(--card2);border-radius:4px;margin-top:6px"><div style="height:6px;width:${bar}%;background:var(--acc,#6cf);border-radius:4px"></div></div>
      ${(p.history||[]).map(h=>`<div style="font-size:12px;margin-top:4px">${h.kept?"✅":"·"} R${h.round}: ${h.kept?escH(h.change)+" → "+pct(h.wr):"no change held up"}</div>`).join("")}</div>`;
  })).then(r=>{
    btn.disabled=false;
    if(!r||r.error){ out.innerHTML=`<div style="color:var(--bad);margin-top:8px">${escH(r&&r.error||"failed")}</div>`; return; }
    const kept=r.history.filter(h=>h.kept);
    out.innerHTML=`<div style="margin-top:10px"><b>${pct(r.start)} → ${pct(r.final)}</b> <span class="muted" style="font-size:12px">vs top ${r.opponents} real teams · ${Math.round((Date.now()-t0)/1000)}s</span>
      ${r.smartStart!=null?`<div style="font-size:13px;margin-top:4px">Smart bot (search piloting both sides): <b>${pct(r.smartStart)} → ${pct(r.smartFinal)}</b></div>`:""}
      ${kept.length?kept.map(h=>`<div style="font-size:13px;margin-top:4px">✅ R${h.round}: ${escH(h.change)} → ${pct(h.wr)}</div>`).join(""):`<div class="muted" style="margin-top:4px">No single change beat your team by a reliable margin — it's already well-tuned against this meta.</div>`}
      ${(r.worst||[]).length?`<div class="muted" style="font-size:12px;margin-top:6px">Worst matchups: ${r.worst.map(w=>`${escH(w.name)} ${pct(w.wr)}`).join(" · ")}</div>`:""}
      <textarea readonly style="width:100%;height:150px;margin-top:8px;background:var(--card2);color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:10px;font:12px/1.4 ui-monospace,monospace">${escH(r.paste)}</textarea>
      <div class="seg" style="margin-top:6px"><button class="btn" id="evouse" style="flex:1">Use in Lab</button><button class="btn" id="evoplay" style="flex:1">Play it in the Arena ▶</button></div></div>`;
    $("#evouse").onclick=()=>{ $("#labpaste").value=r.paste; };
    $("#evoplay").onclick=()=>window.open(`arena/arena.html?team=${b64paste(r.paste)}`,"_blank");
  }).catch(e=>{ btn.disabled=false; out.innerHTML=`<div style="color:var(--bad);margin-top:8px">${escH(String(e.message||e))}</div>`; });
}
function renderLab(){
  titleEl.textContent="Battle Lab"; backBtn.classList.remove("hidden"); exportBtn.classList.add("hidden"); teambar.classList.add("hidden");
  const havePaste=STATE.team&&STATE.team.length>=1;
  const paste0=havePaste?E.exportPaste(STATE.team):"";
  app.innerHTML=`
    <div class="card"><b>Simulated matchups vs the meta</b>
      <div class="muted" style="margin-top:4px">Plays real offline AI-vs-AI Reg M-D doubles battles (both sides the game-plan bot) right here in your browser — no server — and reports your win rate vs each archetype, worst first. Then optimize your bring for a bad one, or play it out in the Arena.</div></div>
    <div class="card" id="labstatus"><span class="muted">Loading engine…</span></div>
    <div class="card"><label class="muted">Your team (pokepaste — from your build; edit freely)</label>
      <textarea id="labpaste" style="width:100%;height:150px;margin-top:8px;background:var(--card2);color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:10px;font:12px/1.4 ui-monospace,monospace" placeholder="paste a Showdown export / Champions team…">${paste0.replace(/</g,'&lt;')}</textarea>
      <div class="seg" style="margin-top:8px">
        <div class="field" style="flex:1;margin:0"><label>Opponents (by usage)</label>
          <select id="labcount"><option value="24">Top 24 archetypes (fast)</option><option value="60">Top 60</option><option value="188">All 188</option></select></div>
        <div class="field" style="flex:1;margin:0"><label>Search depth</label>
          <select id="labn"><option value="2">Quick</option><option value="3" selected>Standard</option><option value="5">Thorough</option></select></div>
      </div>
      <button class="btn primary" id="runmx" style="width:100%;margin-top:8px">▶ Run matchup matrix</button></div>
    <div class="card"><b>Head-to-head report</b> <span class="muted" style="font-size:12px">— like trickroom.dev: who's favoured, best 4 + leads for both sides, key Pokémon, turn-1 lines</span>
      <textarea id="h2hpaste" style="width:100%;height:110px;margin-top:8px;background:var(--card2);color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:10px;font:12px/1.4 ui-monospace,monospace" placeholder="paste the OPPONENT's team (open team sheet)…"></textarea>
      <div class="seg" style="margin-top:8px"><div class="field" style="flex:1;margin:0"><label>Depth</label>
        <select id="h2hlevel"><option value="quick">Quick (~1 min)</option><option value="standard">Standard (~3 min)</option></select></div></div>
      <button class="btn primary" id="runh2h" style="width:100%;margin-top:8px">⚔ Analyze this matchup</button>
      <div id="h2hout"></div></div>
    <div class="card"><b>🧬 Evolve this team</b> <span class="muted" style="font-size:12px">— genetic algorithm vs the real Reg M-D meta</span>
      <div class="muted" style="margin-top:4px;font-size:12px">Each round makes mutants that change ONE piece (a move, item, nature, spread, or a whole Pokémon) using only pieces real Limitless teams ran, plays them and your team on the same dice vs the top real tournament teams (weighted by how often each shows up), also tries combining the two best ideas, and keeps a change only if it wins ≥2 points more AND holds up on a re-test. Your stat spreads are kept unless you allow calculated spread changes (every bulk point buys a named survival), and Choice / Assault Vest sets never keep Protect.</div>
      <div class="seg" style="margin-top:8px">
        <div class="field" style="flex:1;margin:0"><label>Length</label>
          <select id="evorounds"><option value="3">Quick (3 rounds)</option><option value="6" selected>Standard (6 rounds)</option><option value="12">Long (12 rounds)</option></select></div>
        <div class="field" style="flex:1;margin:0"><label>Format</label>
          <select id="evoformat"><option value="bo3">Tournament · open sheets, best of 3 (Limitless teams)</option><option value="ladder">Ladder · closed sheets, best of 1 (Showdown ladder teams)</option></select></div>
        <div class="field" style="flex:1;margin:0"><label>Opponents</label>
          <select id="evoopp"><option value="12">Top 12 archetypes</option><option value="24" selected>Top 24</option><option value="40">Top 40</option></select></div>
      </div>
      <label class="muted" style="display:block;margin-top:8px;font-size:12px">Locks — one per line, <code>Species:move|item|nature|spread|mon:Value</code> (e.g. <code>Heatran:move:Flash Cannon</code>, <code>Latios:species</code> keeps Latios but lets its set change, <code>Latios:mon</code> freezes it completely)</label>
      <textarea id="evolocks" style="width:100%;height:54px;margin-top:4px;background:var(--card2);color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:8px;font:12px/1.4 ui-monospace,monospace" placeholder="Heatran:move:Flash Cannon"></textarea>
      <label class="muted" style="display:flex;gap:6px;align-items:center;margin-top:6px;font-size:12px"><input type="checkbox" id="evospreads"> Allow calculated spread changes — each one survives a named real threat 16/16 (off = keep yours)</label>
      <label class="muted" style="display:flex;gap:6px;align-items:center;margin-top:4px;font-size:12px"><input type="checkbox" id="evosmart" checked> Smart bot decides (the search bot must confirm every change — slower, recommended)</label>
      <button class="btn primary" id="runevo" style="width:100%;margin-top:8px">🧬 Evolve</button>
      <div id="evoout"></div></div>
    <div id="labout"></div>`;
  backBtn.onclick=()=>go(havePaste?"builder":"start");
  const status=$("#labstatus");
  sim().ready.then(()=>{ status.innerHTML=`<span style="color:var(--good)">● engine ready</span> <span class="muted">— runs 100% offline, on-device.</span>`; });
  $("#runmx").onclick=()=>runMatrix();
  $("#runevo").onclick=()=>runEvolve();
  $("#runh2h").onclick=()=>{ const opp=$("#h2hpaste").value.trim(); if(!opp){$("#h2hout").innerHTML=`<div class="muted" style="margin-top:8px">Paste the opponent's team first.</div>`;return;} runReport($("#labpaste").value.trim(), opp, $("#h2hlevel").value, $("#h2hout")); };
}
// head-to-head matchup report (search/report-core.js running in the sim worker)
async function runReport(paste, opponent, level, box){
  if(!paste){ box.innerHTML=`<div class="muted" style="margin-top:8px">Paste your team above first.</div>`; return; }
  box.innerHTML=`<div class="muted" id="h2hprog" style="margin-top:8px">Simulating… this plays a few thousand games on-device.</div>`;
  const stageName={screen:"Testing every bring + lead for both sides",grid:"Playing the best plans against each other",lines:"Searching turn-1 lines"};
  let r; try{ r=await sim().report(paste, opponent, level, (p)=>{const el=box.querySelector("#h2hprog"); if(el) el.textContent=`${stageName[p.stage]||p.stage}… ${p.total>1?Math.round(100*p.done/p.total)+'%':''}`;}); }
  catch(e){ box.innerHTML=`<div style="color:var(--bad);margin-top:8px">Report failed: ${e.message}</div>`; return; }
  box.innerHTML=reportHtml(r);
}
function reportHtml(r){
  const pc=v=>Math.round(100*v)+"%", col=v=>v>=0.6?"var(--good)":v<0.4?"var(--bad)":"var(--txt)";
  const plan=m=>`lead <b>${m.leads.join(" + ")}</b> · back ${m.back.join(" + ")}`;
  const plans=(arr,key)=>arr.filter(m=>m.weight>0.02).map(m=>`<div style="font-size:12px;margin-top:3px"><b>${pc(m.weight)}</b> — ${plan(m)} <span class="muted">(${pc(m[key])})</span></div>`).join("");
  const imp=arr=>arr.map(x=>`<div style="display:flex;gap:8px;font-size:12px;margin-top:2px"><span style="flex:1">${x.species}</span><b style="color:${col(x.broughtWinRate)}">${pc(x.broughtWinRate)}</b><span class="muted">${x.games}g</span></div>`).join("");
  let lines="";
  if(r.turn1){
    const t=r.turn1, hp=t.humanPrior;
    const rows=t.ourLines.slice().sort((a,b)=>((b.vsHumans??b.vsBestPlay)-(a.vsHumans??a.vsBestPlay)));
    lines=`<div style="margin-top:12px"><b>Turn 1:</b> ${t.leads[0].join(" + ")} vs ${t.leads[1].join(" + ")}
      <div class="muted" style="font-size:11px;margin-top:3px">their best moves: ${t.theirLines.filter(l=>l.weight>0.05).map(l=>`${l.line} (${pc(l.weight)})`).join(" · ")||"spread out"}</div>
      ${hp?`<div class="muted" style="font-size:11px;margin-top:2px">ladder players usually click (${hp.replays} replays, ${hp.minRating}+): ${t.theirLines.slice().sort((a,b)=>b.human-a.human).slice(0,3).map(l=>`${l.line} (${pc(l.human)})`).join(" · ")}</div>`:""}
      <table style="width:100%;font-size:12px;margin-top:6px;border-collapse:collapse"><tr class="muted" style="font-size:10px"><td>your line</td><td>vs best play</td><td>vs humans</td><td>worst</td></tr>
      ${rows.map(l=>`<tr style="border-top:1px solid var(--line)${l.recommended?';background:var(--card2)':''}"><td style="padding:4px 2px">${l.recommended?"★ ":""}${l.line}</td><td style="color:${col(l.vsBestPlay)}">${pc(l.vsBestPlay)}</td><td style="color:${col(l.vsHumans??0.5)}">${l.vsHumans==null?"–":pc(l.vsHumans)}</td><td class="muted">${pc(l.worst)}</td></tr>`).join("")}</table></div>`;
  }
  return `<div style="margin-top:10px;padding:11px 13px;background:var(--card2);border-radius:10px">
      <div style="display:flex;align-items:center;gap:14px"><div style="font-size:32px;font-weight:800;color:${col(r.winChance)}">${pc(r.winChance)}</div>
      <div><b>${r.verdict}</b><div class="muted" style="font-size:11px">95% range ${pc(r.range[0])}–${pc(r.range[1])} · ${r.games} games · ${Math.round(r.seconds)}s</div></div></div></div>
    <div style="margin-top:10px"><b>Your best plans</b> <span class="muted" style="font-size:11px">(how often to pick each · win% vs their mix)</span>${plans(r.ourPlans,"vsTheirMix")}</div>
    <div style="margin-top:8px"><b>Their best plans</b>${plans(r.theirPlans,"vsOurMix")}</div>
    <div style="display:flex;gap:14px;margin-top:10px"><div style="flex:1"><b style="font-size:12px">Your Pokémon</b> <span class="muted" style="font-size:10px">win% when brought</span>${imp(r.ourImportance)}</div>
      <div style="flex:1"><b style="font-size:12px">Their Pokémon</b>${imp(r.theirImportance)}</div></div>
    ${lines}
    <div class="muted" style="font-size:10px;margin-top:8px">Bot-vs-bot simulation — a directional read, not perfect play.</div>`;
}
function labProblem(v){
  return `<div class="card" style="border-color:var(--bad)"><b style="color:var(--bad)">⚠ Team problem — fix this or the win-rates are meaningless</b>
    <div class="muted" style="margin:6px 0">Parsed <b>${v.count}</b> Pokémon. Champions needs a legal <b>6-mon</b> team (real moves/abilities, one of each item, ≤32 points per stat, no Tera).</div>
    <ul style="margin:6px 0 0 18px">${(v.errors||[]).slice(0,8).map(e=>`<li class="muted" style="font-size:12px">${e.replace(/</g,"&lt;")}</li>`).join("")}</ul></div>`;
}
let LAST_MX = null;   // {avg, count} of the previous run, to show how a team tweak moved the average
async function runMatrix(){
  const paste=$("#labpaste").value.trim(), n=Math.max(2,Math.min(8,+$("#labn").value||3)), count=+$("#labcount").value||24, out=$("#labout");
  if(!paste){out.innerHTML=`<div class="card muted">Paste a team first.</div>`;return;}
  out.innerHTML=`<div class="card muted">Checking your team…</div>`;
  let v; try{ v=await sim().validate(paste); }catch(e){ v={count:0,errors:[e.message]}; }
  if(v.count===0 || (v.errors&&v.errors.length)){ out.innerHTML=labProblem(v); if(v.count<4) return; }   // hard-broken: don't bother simulating
  const banner = (v.errors&&v.errors.length) ? labProblem(v) : "";
  out.innerHTML=banner+`<div class="card"><div class="muted" id="mxprog">Searching your best line vs ${count} archetypes…</div><div class="bar" style="height:8px;background:var(--card2);border-radius:5px;overflow:hidden;margin-top:8px"><i id="mxbar" style="display:block;height:100%;width:0;background:var(--accent);transition:width .2s"></i></div></div>`;
  let rows; try{ rows=await sim().matrix(paste, n, count, (p)=>{const bar=$("#mxbar"),pr=$("#mxprog");if(bar)bar.style.width=(100*p.done/p.total)+'%';if(pr)pr.textContent=`Finding your best bring… ${Math.round(100*p.done/p.total)}% — ${p.name}`;}); }
  catch(e){ out.innerHTML=`<div class="card" style="color:var(--bad)">Sim failed: ${e.message}</div>`; return; }
  const wrCol=w=>w>=60?"var(--good)":w<40?"var(--bad)":"var(--txt)";
  // Overall team strength = mean of the per-matchup best-line win rates. Averaging over
  // ~24 matchups cancels the per-game noise, so this number is stable enough to track as
  // you make small team changes. Delta vs your last run (same opponent set) shows the effect.
  const avg = Math.round(rows.reduce((s,r)=>s+r.wr,0)/(rows.length||1));
  const prev = (LAST_MX && LAST_MX.count===count) ? LAST_MX.avg : null;
  LAST_MX = { avg, count };
  const delta = prev==null ? null : avg-prev;
  const deltaHtml = delta==null
    ? `<span class="muted" style="font-size:12px">baseline — tweak the team and re-run to see how this moves</span>`
    : `<span style="font-size:15px;font-weight:800;color:${delta>0?'var(--good)':delta<0?'var(--bad)':'var(--txt)'}">${delta>0?'▲ +'+delta:delta<0?'▼ '+delta:'— 0'} pts</span> <span class="muted" style="font-size:11px">vs last run (${prev}%)</span>`;
  const summary = `<div style="display:flex;align-items:center;gap:14px;margin:10px 0 4px;padding:11px 13px;background:var(--card2);border-radius:10px">
      <div style="text-align:center"><div style="font-size:32px;font-weight:800;line-height:1;color:${wrCol(avg)}">${avg}%</div><div class="muted" style="font-size:10px;margin-top:3px">avg vs ${rows.length}</div></div>
      <div style="flex:1">${deltaHtml}<div class="muted" style="font-size:11px;margin-top:4px">overall win rate playing your best bring into each archetype</div></div></div>`;
  out.innerHTML=banner+`<div class="card"><b>Best-line win rate vs the meta</b> <span class="muted">(worst first · your strongest bring per matchup · top ${count} by usage)</span>
    ${summary}
    <div style="margin-top:8px">${rows.map(r=>`
      <div class="candrow" style="cursor:default">
        <div class="meta"><div class="nm" style="font-size:13px">${r.name}</div>
          ${r.leads?`<div class="muted" style="font-size:11px;margin-top:2px">lead <b>${r.leads.join(" + ")}</b> · back ${r.back.join(" + ")}${r.mega?` · Mega <b>${r.mega}</b>`:""}</div>`:""}
          <div class="bar" style="height:9px;background:var(--card2);border-radius:5px;overflow:hidden;margin-top:5px"><i style="display:block;height:100%;width:${r.wr}%;background:${wrCol(r.wr)}"></i></div></div>
        <div class="scorebadge"><b style="color:${wrCol(r.wr)}">${r.wr}%</b><small>${r.games}g</small></div>
        <div style="display:flex;flex-direction:column;gap:4px">
          <button class="btn" data-opt="${encodeURIComponent(r.name)}" style="padding:6px 8px;font-size:11px">Optimize</button>
          <button class="btn" data-rep="${encodeURIComponent(r.name)}" style="padding:6px 8px;font-size:11px">Report</button>
          <button class="btn" data-play="${encodeURIComponent(r.name)}" style="padding:6px 8px;font-size:11px">Play ▶</button></div>
      </div><div class="optout" data-for="${encodeURIComponent(r.name)}"></div>`).join("")}</div></div>`;
  out.querySelectorAll("[data-play]").forEach(b=>b.onclick=()=>window.open(`arena/arena.html?opp=${b.dataset.play}&team=${b64paste(paste)}`,"_blank"));
  out.querySelectorAll("[data-opt]").forEach(b=>b.onclick=()=>optimizeVs(decodeURIComponent(b.dataset.opt),paste,b));
  out.querySelectorAll("[data-rep]").forEach(b=>b.onclick=()=>{ const nm=decodeURIComponent(b.dataset.rep); const box=[...document.querySelectorAll(".optout")].find(x=>decodeURIComponent(x.dataset.for)===nm); if(box) runReport(paste, nm, "quick", box); });
}
async function optimizeVs(opponent,paste,btn){
  const box=[...document.querySelectorAll(".optout")].find(x=>decodeURIComponent(x.dataset.for)===opponent);
  if(!box)return; box.innerHTML=`<div class="muted" id="optp" style="padding:6px 8px">Testing every bring / lead / Mega vs a varied opponent…</div>`; btn.disabled=true;
  let res; try{ res=await sim().optimize(paste, opponent, 12, (p)=>{const el=box.querySelector("#optp");if(el)el.textContent=`Testing lines… ${p.done}/${p.total} games`;}); }
  catch(e){ box.innerHTML=`<div style="color:var(--bad);padding:6px 8px">optimize failed: ${e.message}</div>`; btn.disabled=false; return; }
  btn.disabled=false;
  const best=res.best, runners=res.runnersUp||[];
  if(!best||!best.leads){ box.innerHTML=`<div style="color:var(--bad);padding:6px 8px">Couldn't optimize — is the team valid?</div>`; return; }
  const line=r=>`<b style="color:${r.wr>=60?'var(--good)':r.wr<40?'var(--bad)':'var(--txt)'}">${r.wr}%</b> — lead <b>${r.leads.join(" + ")}</b> · back ${r.back.join(" + ")} · Mega <b>${r.mega||"none"}</b>`;
  box.innerHTML=`<div class="card" style="margin-top:6px;background:var(--card2)"><b>Best game plan vs ${opponent}</b>
     <div class="muted" style="font-size:11px;margin:2px 0 6px">bring these 4, lead the first two, Mega as shown — from ${res.configs} tested configs</div>
     <div>${line(best)}</div>
     ${runners.length?`<div class="muted" style="margin-top:8px;font-size:11px">other strong lines</div>`+runners.map(r=>`<div class="muted" style="font-size:12px;margin-top:2px">${line(r)}</div>`).join(""):""}
     <button class="btn" id="playbest" style="margin-top:10px;padding:6px 10px;font-size:12px">Play this matchup ▶</button></div>`;
  const pb=box.querySelector("#playbest"); if(pb)pb.onclick=()=>window.open(`arena/arena.html?opp=${encodeURIComponent(opponent)}&team=${b64paste(paste)}`,"_blank");
}
function render(){
  backBtn.onclick=()=>{ if(STATE.screen==="builder")go("role"); else if(["role","import","megas","pairs","partners","lab","box","saved"].includes(STATE.screen))go("start"); else if(["editor","stress","speed","calc","optimize"].includes(STATE.screen))go("builder"); };
  if(STATE.screen==="lab")renderLab();
  else if(STATE.screen==="box")renderBox();
  else if(STATE.screen==="saved")renderSaved();
  else
  if(STATE.screen==="partners")renderPartners();
  else if(STATE.screen==="pairs")renderPairs();
  else if(STATE.screen==="megas")renderMegas();
  else if(STATE.screen==="import")renderImport();
  else if(STATE.screen==="optimize")renderOptimize();
  else if(STATE.screen==="calc")renderCalc();
  else if(STATE.screen==="start")renderStart();
  else if(STATE.screen==="role")renderRole();
  else if(STATE.screen==="builder")renderBuilder();
  else if(STATE.screen==="editor")renderEditor();
  else if(STATE.screen==="stress")renderStress();
  else if(STATE.screen==="speed")renderSpeed();
}
// open a shared team from the URL (#t=...), if present
(function bootFromHash(){
  const m=(location.hash||"").match(/[#&]t=([^&]+)/);
  if(m){const t=E.decodeTeam(decodeURIComponent(m[1]));if(t&&t.length){STATE.team=t.slice(0,6);STATE.lead=t[0].entry;STATE.screen="builder";}
    try{history.replaceState(null,"",location.pathname);}catch(e){}}
})();
render();
