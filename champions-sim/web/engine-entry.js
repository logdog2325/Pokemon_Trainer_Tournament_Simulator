/*
 * Browser engine entry — bundled by build.mjs into the app's engine.web.js.
 * Runs the REAL Champions Reg M-C engine (+ GameplanBot) entirely client-side:
 * matchup matrix, exhaustive bring/lead/Mega optimizer, and live human-vs-AI
 * battles. Exposes globalThis.ChampSim; the Web Worker (app/sim/worker.js) drives it.
 */
const { BattleStream, getPlayerStreams, Teams, Dex } = require('../../pokemon-showdown/dist/sim');
const { TeamValidator } = require('../../pokemon-showdown/dist/sim/team-validator');
const { GameplanBot } = require('../gameplan-bot.js');
const { MY_TEAM, META } = require('../teams.mjs');
const { autospread } = require('../autospread.mjs');
const { matchupReport } = require('../search/report-core.js');
const { searchTurn } = require('../search/search.js');
const HUMAN_PRIOR = require('../human/move-prior.json');   // what ladder players click (build-prior.mjs)
const { PolicyNet } = require('../human/policy-net.js');
const POLICY_NET = PolicyNet.fromJSON(require('../human/policy-net.json'));   // trained on Showdown replays (+ self-play)
// the Arena AI plays a HUMAN (you): model you with the context net — best at predicting real players
// (67.7% vs 63.3% top-1 on 1500+ players), even though it doesn't help in bot-vs-bot games
const HUMAN_NET = PolicyNet.fromJSON(require('../human/policy-net-human.json'));
const evo = require('../evolve/evolve-core.js');
const FORMAT = 'gen9championsvgc2026regmd';
const cdex = Dex.mod('championsregmd');
const validator = new TeamValidator(FORMAT);

// Showdown sometimes exports the Mega forme as the species (e.g. "Gardevoir-Mega @ Gardevoirite"
// with Ability: Pixilate). In Champions you bring the BASE mon holding the stone and it Mega-Evolves
// in battle, so rewrite any Mega-forme species back to its base + a legal base ability.
function demega(paste){
  return String(paste||'').trim().split(/\n\s*\n/).map(block=>{
    const lines=block.split('\n'); if(!lines[0]) return block;
    const at=lines[0].indexOf(' @ ');
    const name=(at>=0?lines[0].slice(0,at):lines[0]).trim();
    const sp=cdex.species.get(name);
    if(sp.exists && sp.forme && /^Mega/i.test(sp.forme) && sp.baseSpecies){
      lines[0]=sp.baseSpecies+(at>=0?lines[0].slice(at):'');
      const baseAbil=Object.values(cdex.species.get(sp.baseSpecies).abilities||{})[0]||'';
      let had=false;
      for(let i=0;i<lines.length;i++) if(/^\s*Ability:/i.test(lines[i])){ lines[i]='Ability: '+baseAbil; had=true; }
      if(!had) lines.splice(1,0,'Ability: '+baseAbil);
    }
    return lines.join('\n');
  }).join('\n\n');
}
function normalizePaste(p){ return demega(p).replace(/^[ \t]*Stat Points:[ \t]*none[ \t]*$/gim,'').replace(/^[ \t]*Stat Points:/gim,'EVs:'); }
function pack(paste){ return Teams.pack(Teams.import(autospread(normalizePaste(paste)))); }

// validate a pasted team the same way the matrix builds it (autospread fills point spreads first)
function validate(paste){
  let team; try{ team = Teams.import(autospread(normalizePaste(paste))); }
  catch(e){ return { count:0, errors:['Could not read the paste: '+e.message] }; }
  const count = team ? team.length : 0;
  if(!count) return { count:0, errors:['No Pokémon recognized — check the species names / format.'] };
  const errors = validator.validateTeam(team) || [];
  return { count, errors };
}

const SPRITEMAP = (()=>{ const map={}; const add=n=>{const s=cdex.species.get(n);if(s.exists)map[s.name]=s.spriteid;};
  for(const paste of [MY_TEAM, ...Object.values(META)]) for(const block of paste.trim().split(/\n\s*\n/)){
    const head=block.trim().split('\n')[0]; const nm=head.split(' @ ')[0].trim(), item=(head.split(' @ ')[1]||'').trim();
    add(nm); const it=cdex.items.get(item); const mega=it.megaStone||it.forcedForme; if(mega)add(mega);
    if(/ite/i.test(item)) add(nm+(/y$/i.test(item)?'-Mega-Y':/x$/i.test(item)?'-Mega-X':'-Mega'));
  } return map; })();

// One matrix game: YOUR bring-4 is fixed (bringOnly) but the bot picks its own leads/Mega
// for those four; the OPPONENT varies its bring. Resolves { winner, order, mega } — the
// bot's actual chosen lead order (4-digit slot string) and the mon it actually Mega-Evolved,
// so the row shows the real line it played (not a guess).
function runBring(myPacked, foePacked, bring){
  return new Promise(res=>{
    const bs=new BattleStream(); const s=getPlayerStreams(bs);
    const meBot=new GameplanBot(s.p1,{battle:bs,side:'p1',config:{bringOnly:bring}});
    const orig=meBot.chooseTeamPreview.bind(meBot);
    let order=null, mega=null, done=false;
    meBot.chooseTeamPreview=(t)=>{ const r=orig(t); order=r.replace(/^team\s*/,''); return r; };
    meBot.start();
    new GameplanBot(s.p2,{battle:bs,side:'p2',vary:true}).start();
    (async()=>{for await(const c of s.omniscient){
      if(mega===null){ const mm=c.match(/\|-mega\|p1[ab]: ([^|]+)\|/); if(mm) mega=mm[1].trim(); }
      const w=c.match(/\|win\|([^\n]*)/),t=/\|tie\b/.test(c);
      if(!done&&(w||t)){done=true;res({winner:w?(w[1].trim()==='A'?'me':'foe'):'tie',order,mega});}
    }})();
    s.omniscient.write('>start '+JSON.stringify({formatid:FORMAT})+'\n>player p1 '+JSON.stringify({name:'A',team:myPacked})+'\n>player p2 '+JSON.stringify({name:'B',team:foePacked}));
  });
}
// "Run matchups": for each opponent, find your BEST bring-4 and report that line's win rate
// (not the auto-pilot's one fixed bring). Screens every bring, then refines the top few — so
// each row shows the strongest line and the number it produces, before you ever hit Optimize.
async function matrix(paste, N, onProgress, oppNames){
  const my=pack(paste); const rows=[];
  const names=(oppNames&&oppNames.length)?oppNames.filter(n=>META[n]):Object.keys(META);
  const slots=slotMeta(paste); const byName=Object.fromEntries(slots.map(s=>[s.slot,s.species]));
  const brings=combos4(slots).map(b=>b.map(s=>s.slot));   // every legal pick-4 (15 for a 6-mon team)
  const G=Math.max(2,Math.min(8,N||3));                   // screen games/bring; refine adds 3×
  const perOpp=brings.length*G + Math.min(3,brings.length)*(3*G);
  const total=names.length*perOpp; let played=0;
  const tally=(c,r)=>{ if(r.winner!=='tie'){c.g++; if(r.winner==='me')c.w++;} if(!c.order)c.order=r.order; if(r.mega){c.megas[r.mega]=(c.megas[r.mega]||0)+1;} played++; };
  for(const name of names){
    const foe=pack(META[name]);
    const cand=brings.map(bring=>({bring,w:0,g:0,order:null,megas:{}}));
    // screen every bring
    for(const c of cand){ for(let i=0;i<G;i++){ tally(c, await runBring(my,foe,c.bring)); } onProgress&&onProgress(played,total,name); }
    cand.sort((a,b)=>(b.w/(b.g||1))-(a.w/(a.g||1)));
    // refine the top few with more games for a tighter, less lucky estimate
    const top=cand.slice(0,3);
    for(const c of top){ for(let i=0;i<3*G;i++){ tally(c, await runBring(my,foe,c.bring)); } onProgress&&onProgress(played,total,name); }
    top.sort((a,b)=>(b.w/(b.g||1))-(a.w/(a.g||1)));
    const best=top[0]; const ord=best.order||best.bring.join('');
    const mega=Object.keys(best.megas).sort((a,b)=>best.megas[b]-best.megas[a])[0]||null;   // the mon it usually Megas
    rows.push({ name, wr:Math.round(100*best.w/(best.g||1)), games:best.g,
      leads:[byName[ord[0]],byName[ord[1]]], back:[byName[ord[2]],byName[ord[3]]], mega });
  }
  rows.sort((a,b)=>a.wr-b.wr); return rows;
}

// exhaustive optimizer: every bring-4 × every lead pairing × every Mega choice
function slotMeta(paste){return normalizePaste(paste).trim().split(/\n\s*\n/).map((block,i)=>{
  const lines=block.trim().split('\n'); let head=lines[0],item=''; const at=head.lastIndexOf(' @ ');
  if(at>=0){item=head.slice(at+3).trim();head=head.slice(0,at).trim();}
  const species=head.replace(/-Mega.*$/,'').trim(); const megaCapable=!!cdex.items.get(item).megaStone;
  return {slot:i+1,species,megaCapable};});}
function combos4(a){const o=[];for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++)for(let k=j+1;k<a.length;k++)for(let l=k+1;l<a.length;l++)o.push([a[i],a[j],a[k],a[l]]);return o;}
function leadOrderings(b){const o=[];for(let x=0;x<b.length;x++)for(let y=x+1;y<b.length;y++){const back=b.filter((_,z)=>z!==x&&z!==y);o.push([b[x],b[y],...back].map(s=>s.slot).join(''));}return o;}
// One optimizer game. YOUR line is fixed (config); the OPPONENT varies its bring
// (vary:true) so we measure your line against the opponent's realistic RANGE of
// brings, not one fixed lineup it happens to pick every game.
function runCfg(myPacked, foePacked, config){
  return new Promise(res=>{
    const bs=new BattleStream(); const s=getPlayerStreams(bs);
    new GameplanBot(s.p1,{battle:bs,side:'p1',config}).start();
    new GameplanBot(s.p2,{battle:bs,side:'p2',vary:true}).start();
    let done=false;
    (async()=>{for await(const c of s.omniscient){const w=c.match(/\|win\|([^\n]*)/),t=/\|tie\b/.test(c);if(!done&&(w||t)){done=true;res(w?(w[1].trim()==='A'?'me':'foe'):'tie');}}})();
    s.omniscient.write('>start '+JSON.stringify({formatid:FORMAT})+'\n>player p1 '+JSON.stringify({name:'A',team:myPacked})+'\n>player p2 '+JSON.stringify({name:'B',team:foePacked}));
  });
}
async function optimize(paste, oppName, N, onProgress){
  const myPacked=pack(paste); const foePacked=pack(META[oppName]||Object.values(META)[0]);
  const slots=slotMeta(paste); const byName=Object.fromEntries(slots.map(s=>[s.slot,s.species]));
  const configs=[]; for(const bring of combos4(slots)){const megaOpts=[...bring.filter(s=>s.megaCapable).map(s=>s.species),null];for(const ord of leadOrderings(bring))for(const m of megaOpts)configs.push({order:ord,megaSpecies:m,w:0,g:0});}

  // --- Successive-halving evaluation ---
  // A win rate from n games has a std error of ~sqrt(p(1-p)/n): at n=12 that's ±14%,
  // and taking the MAX over ~200 such noisy configs inflates the top number (the
  // "winner's curse"). Instead we screen every config cheaply, then spend more and
  // more games only on the survivors — so the reported winner is measured over ~70
  // games (±6%) AND has beaten the field three times, which removes the luck bias.
  const S = Math.max(1, Math.min(3, (N||12)/12));   // optional intensity scaler (N=12 → 1×, up to 3×)
  const C = configs.length;
  const rounds = [
    { keep: C,                              add: Math.round(6*S)  },  // screen all
    { keep: Math.max(30, Math.round(C*0.2)), add: Math.round(10*S) },
    { keep: 12,                             add: Math.round(16*S) },
    { keep: 4,                              add: Math.round(40*S) },  // heavy final measurement
  ];
  const totalGames = rounds.reduce((sum,r)=>sum + Math.min(r.keep,C)*r.add, 0);
  let played=0;
  let field = configs;
  for(const r of rounds){
    field = field.slice(0, Math.min(r.keep, field.length));
    for(const cfg of field){
      for(let i=0;i<r.add;i++){ const res=await runCfg(myPacked,foePacked,cfg); if(res!=='tie'){cfg.g++; if(res==='me')cfg.w++;} played++; }
      onProgress&&onProgress(played,totalGames);
    }
    field.sort((a,b)=> (b.w/(b.g||1)) - (a.w/(a.g||1)));
  }

  const pretty=r=>({wr:Math.round(100*r.w/(r.g||1)),games:r.g,leads:r.order.slice(0,2).split('').map(d=>byName[d]),back:r.order.slice(2,4).split('').map(d=>byName[d]),mega:r.megaSpecies||null});
  return {best:pretty(field[0]),runnersUp:field.slice(1,4).map(pretty),configs:C};
}

// live battle: you = p1 (driven from the UI), AI = p2.
// Bot levels: 'rules'  = GameplanBot (hand-written game plan: modes, Trick Room/Tailwind, Mega choice)
//             'search' = GameplanBot + one-turn search each move turn, opponent modelled by what ladder humans click
//             'hybrid' = GameplanBot + search, opponent modelled by the replay-trained policy network (strongest)
// Team preview, forced switches and Perish turns always use the game plan.
// temperature: a small mixed strategy (top bots sample instead of always clicking the argmax) so you can't
// read the AI's patterns; lines within ~2% win chance of the best get real weight
const BOT_CFG = { k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3, temperature: 0.02 };
class SearchingBot extends GameplanBot {
  constructor(stream, opts, level) { super(stream, opts); this.level = level; }
  receiveRequest(request) {
    const b = this.battleStream && this.battleStream.battle;
    if (b && !request.wait && !request.forceSwitch && !request.teamPreview && request.active) {
      const side = b.sides[1];
      const perish = side.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
      if (!perish) {
        try {
          const cfg = Object.assign(this.level === 'hybrid' ? { net: HUMAN_NET } : { prior: HUMAN_PRIOR }, BOT_CFG);
          const r = searchTurn(b, 'p2', cfg);
          if (r && r.best && r.best.choice) return this.choose(r.best.choice);
        } catch (e) { /* fall back to the game plan */ }
      }
    }
    return super.receiveRequest(request);
  }
}
const battles={}; let bid=1;
function startBattle(oppName, myPaste, onLine, level){
  const id=String(bid++); const bs=new BattleStream(); const streams=getPlayerStreams(bs);
  // Arena opponent: vary a strong bring each game so you get fresh practice reps.
  // rules level: a varied strong bring each game (practice reps); search / hybrid: preview SEARCH picks the
  // four and leads by simulating the options vs your six (won its gate 62% ± 9.8)
  const smart=(level==='search'||level==='hybrid');
  const opts=smart?{battle:bs,side:'p2',config:{previewSearch:2}}:{battle:bs,side:'p2',vary:true};
  const bot=smart?new SearchingBot(streams.p2,opts,level):new GameplanBot(streams.p2,opts);
  bot.battleStream=bs; bot.start();
  battles[id]={streams,bs,done:false};
  (async()=>{for await(const chunk of streams.p1){for(const line of chunk.split('\n')){if(!line)continue;onLine(line);if(line.startsWith('|win|')||/^\|tie\b/.test(line))battles[id].done=true;}}})();
  streams.omniscient.write('>start '+JSON.stringify({formatid:FORMAT})+'\n>player p1 '+JSON.stringify({name:'You',team:pack(myPaste&&myPaste.trim()?myPaste:MY_TEAM)})+'\n>player p2 '+JSON.stringify({name:'AI · '+oppName,team:pack(META[oppName]||Object.values(META)[0])}));
  return id;
}
// Arena "Analyze this turn": one-turn search from the live position (your side = p1).
// Returns your candidate lines with win chances vs best play and vs human tendencies.
function analyze(id){
  const rec=battles[id]; const b=rec&&rec.bs&&rec.bs.battle;
  if(!b||b.ended) return { error:'No live battle.' };
  const req=b.sides[0].activeRequest;
  if(!req||req.wait||!req.active||req.forceSwitch) return { error:'Analysis works on a normal move turn (not team preview or a forced switch).' };
  const r=searchTurn(b,'p1',{k:6,samples:6,horizon:6,prior:HUMAN_PRIOR});
  return {
    turn:b.turn,
    lines:r.ours.map((o,i)=>({ line:o.label, choice:o.choice, vsBestPlay:r.table[i].reduce((s,v,j)=>s+v*r.theirStrategy[j],0),
      vsHumans:r.humanStrategy?r.table[i].reduce((s,v,j)=>s+v*r.humanStrategy[j],0):null, worst:r.worst[i], recommended:o===r.best }))
      .sort((a,b)=>((b.vsHumans??b.vsBestPlay)-(a.vsHumans??a.vsBestPlay))),
    theirLikely:r.theirs.map((o,j)=>({ line:o.label, weight:r.theirStrategy[j], human:r.humanStrategy?r.humanStrategy[j]:null })).sort((a,b)=>b.weight-a.weight).slice(0,3),
  };
}
function choose(id, choice){const rec=battles[id];if(rec&&!rec.done&&typeof choice==='string')rec.streams.p1.write(choice);}

// trickroom.dev-style head-to-head: favoured %, best four + leads for both sides, Pokemon
// importance, and turn-1 lines vs best play and vs what ladder humans click.
// `opponent` is an archetype name from META or a full paste.
function report(paste, opponent, level, onProgress){
  const theirs = META[opponent] || opponent;
  return matchupReport(normalizePaste(paste), normalizePaste(theirs), { level: level || 'quick', prior: HUMAN_PRIOR }, onProgress);
}
// Genetic algorithm (the "137 million games" method, scaled to a browser): mutate ONE piece of your team at a
// time using only pieces real Limitless teams used (a move, item, nature, spread template or a whole Pokemon's
// standard set), play every child vs the top real Reg M-D teams, keep a change only if it beats the parent by
// >= 2 points AND holds up on a re-test with twice the games. `RESULTS` = window.RESULTS (results-data.js).
// opts: { rounds=6, children=10, opponents=16, games=2, locks:[{species,slot:'move'|'item'|'nature'|'spread'|'mon'|'species',value}], spreads:false, seed }
// Paired seeds (parent and children face the same dice), crossover of the two best children, opponents weighted
// by real event frequency, and the final team's worst matchups.
// Stat spreads are kept as you calculated them unless opts.spreads; Choice / Assault Vest sets never keep Protect or status moves.
function evolve(paste, opts, RESULTS, onProgress){
  opts=opts||{}; const rounds=opts.rounds||6, nKids=opts.children||10, nOpp=opts.opponents||16, games=opts.games||2;
  const rng=evo.mulberry(opts.seed||((Date.now()%1e9)>>>0)); const db=evo.buildDB(RESULTS);
  // format: 'bo3' (tournament: open sheets, best-of-3 series, Limitless field — default) | 'ladder' (Showdown
  // ladder: closed sheets Bo1, field = real ladder teams from replays, bots only know revealed moves)
  const format=opts.format||'bo3'; evo.setMode(format);
  const src=format==='ladder'?evo.ladderField().map(x=>({name:x.name,p:x.paste,w:x.w})):Object.entries(META).map(([name,p])=>({name,p}));
  const field=src.map(x=>{ try{ const t=evo.fromPaste(autospread(normalizePaste(x.p))); return evo.valid(t)?{name:x.name,w:x.w,team:t,packed:evo.spreadVariants(t)}:null; }catch(e){ return null; } }).filter(Boolean).slice(0,nOpp);
  const opponents=field.map(x=>x.packed), W=field.map(x=>x.w!=null?x.w:evo.archetypeWeight(x.name,RESULTS));
  // same logic as the CLI GA v3: paired per-game results -> mean gain +- standard error; keep a change only if
  // screen + fresh-dice re-test is significant (one-sided 95%) and >= 0.5 pt; auto-loss penalty; near-miss
  // memory (earlier promising changes retried, also in pairs); bigger jumps (double mutations) when stuck
  const games1=W.map(x=>Math.max(1,Math.round((x>=50?3:x>=12?2:1)*games/2))), games2=games1.map(g=>g*2);
  const run=(team,g,seed)=>evo.winRateGames(evo.pack(team),opponents,g,seed);
  const lossT=vs=>{ let a=0,t=0; vs.forEach((g,i)=>{ if(!g.length) return; const m=g.reduce((x,y)=>x+y,0)/g.length; a+=W[i]*Math.max(0,0.3-m); t+=W[i]; }); return t?a/t:0; };
  const paired=(kid,par)=>{ let D=0,V=0,T=0; const all=[]; kid.forEach((ks,i)=>ks.forEach((x,g)=>all.push(x-par[i][g])));
    const n0=all.length, mu=n0?all.reduce((a,x)=>a+x,0)/n0:0, pooled=n0>1?all.reduce((a,x)=>a+(x-mu)**2,0)/(n0-1):0.25;
    kid.forEach((ks,i)=>{ const n=ks.length; if(!n) return; const d=ks.map((x,g)=>x-par[i][g]); const m=d.reduce((a,x)=>a+x,0)/n;
      const v=n>1?d.reduce((a,x)=>a+(x-m)**2,0)/(n-1):pooled; D+=W[i]*m; V+=W[i]*W[i]*Math.max(v,pooled*0.25)/n; T+=W[i]; });
    return { d:D/T-0.5*(lossT(kid)-lossT(par)), se:Math.sqrt(V)/T }; };
  const wmean=vs=>{ let a=0,t=0; vs.forEach((g,i)=>{ if(!g.length) return; a+=W[i]*g.reduce((x,y)=>x+y,0)/g.length; t+=W[i]; }); return t?a/t:0.5; };
  let team; try{ team=evo.fromPaste(autospread(normalizePaste(paste))); }catch(e){ evo.setMode(null); return { error:'Could not read that team.' }; }
  if(!evo.valid(team)){ evo.setMode(null); return { error:'Your team does not pass the Reg M-D validator — fix it first (Validate).' }; }
  const total=1+rounds; const say=(stage,done,extra)=>onProgress&&onProgress(Object.assign({stage,done,total},extra||{}));
  say('Scoring your team',0);
  const keep={keepSpreads:true, threats:opts.spreads===true?field.flatMap((x,i)=>x.team.map(mon=>({mon,w:W[i]}))):null};
  let best={ team, wr:wmean(run(team,games2,1)) }; const start=best.wr; const history=[];
  const patchOf=(kid,par)=>kid.map((m,i)=>JSON.stringify(m)!==JSON.stringify(par[i])?{i,base:JSON.stringify(par[i]),mon:m}:null).filter(Boolean);
  const applyP=(t,pt)=>{ if(!pt.every(p=>JSON.stringify(t[p.i])===p.base)) return null; const n=t.slice(); for(const p of pt) n[p.i]=p.mon; return n; };
  let stale=0, near=[];
  const smartIdx=W.map((x,i)=>[x,i]).sort((a,b)=>b[0]-a[0]).slice(0,opts.smartOpponents||8).map(x=>x[1]);
  const smartOps=smartIdx.map(i=>[].concat(opponents[i])[0]);
  for(let r=1;r<=rounds;r++){
    const seedR=100+r*10; const pg=run(best.team,games1,seedR);
    const kids=[]; for(let c=0;c<nKids;c++){ let m=evo.mutate(best.team,db,rng,opts.locks||[],keep);
      if(m&&stale>=2&&c%2===1){ const m2=evo.mutate(m.team,db,rng,opts.locks||[],keep); if(m2) m={team:m2.team,change:`${m.change} + ${m2.change}`}; }
      if(m&&evo.valid(m.team)&&evo.coherent(m.team)) kids.push(m); }
    const live=near.map(n=>({n,t:applyP(best.team,n.patch)})).filter(x=>x.t);
    for(const x of live) kids.push({team:x.t,change:`${x.n.change} (near-miss, retried)`});
    if(live.length>=2){ const t=applyP(live[0].t,live[1].n.patch); if(t&&evo.valid(t)&&evo.coherent(t)) kids.push({team:t,change:`${live[0].n.change} + ${live[1].n.change}`}); }
    kids.forEach((k,i)=>{ say(`Round ${r}: testing ${k.change}`, r-1+i/(kids.length+1), { best:best.wr, history }); Object.assign(k,paired(run(k.team,games1,seedR),pg)); });
    kids.sort((a,b)=>b.d/(b.se||1)-a.d/(a.se||1));
    const x=kids.length>=2&&kids[0].d>0&&kids[1].d>0?evo.crossover(best.team,kids[0],kids[1]):null;
    if(x&&evo.valid(x.team)&&evo.coherent(x.team)){ Object.assign(x,paired(run(x.team,games1,seedR),pg)); kids.push(x); kids.sort((a,b)=>b.d/(b.se||1)-a.d/(a.se||1)); }
    let took=null; const pre=run(best.team,games2,5000+r);
    for(const k of kids.slice(0,3)){ if(k.d<=0) break; const re=paired(run(k.team,games2,5000+r),pre);
      const dc=(k.d+2*re.d)/3, sec=Math.sqrt(k.se**2+4*re.se**2)/3; if(!(re.d>0&&dc>=0.005&&dc/sec>=1.64)) continue;
      // SMART BOT DECIDES (opt-out: opts.smart===false): the search bot pilots both sides, paired, on the most-faced
      // archetypes; the change is kept only if it doesn't lose there
      if(opts.smart!==false){ say(`Round ${r}: smart bot checking ${k.change}`, r-0.1, { best:best.wr, history });
        const sd=evo.winRateSearch(evo.pack(k.team),smartOps,2,9000+r)-evo.winRateSearch(evo.pack(best.team),smartOps,2,9000+r);
        if(sd<0) continue; k.sd=sd; }
      took=Object.assign(k,{dc,sec}); break; }
    const fresh=kids.filter(k=>k!==took&&k.d>0&&!/near-miss/.test(k.change)).slice(0,4).map(k=>({patch:patchOf(k.team,best.team),change:k.change,d:k.d}));
    if(took){ best={team:took.team,wr:best.wr+took.dc}; stale=0; history.push({round:r,kept:true,change:took.change,wr:best.wr,pm:took.sec,smart:took.sd});
      near=near.concat(fresh).filter(n=>applyP(best.team,n.patch)).sort((a,b)=>b.d-a.d).slice(0,5); }
    else { stale++; history.push({round:r,kept:false,change:kids[0]?kids[0].change:null,wr:null,best:best.wr});
      near=near.concat(fresh).sort((a,b)=>b.d-a.d).filter((n,i,arr)=>arr.findIndex(o=>o.change===n.change)===i).slice(0,5); }
    say(took?`Round ${r}: kept ${took.change}`:`Round ${r}: nothing significant${stale>=2?' — trying bigger jumps':''}`, r, { best:best.wr, history });
  }
  // the headline number from the SMART bot: start vs final with the search bot piloting both sides
  let smartStart=null, smartFinal=null;
  if(opts.smart!==false && history.some(h=>h.kept)){ say('Smart bot: final check (start vs evolved)', rounds, { best:best.wr, history });
    smartStart=evo.winRateSearch(evo.pack(team),smartOps,2,7000); smartFinal=evo.winRateSearch(evo.pack(best.team),smartOps,2,7000); }
  const fv=evo.winRateVec(evo.pack(best.team),opponents,games*2,7777);
  const worst=field.map((x,i)=>({name:x.name,wr:fv[i],seen:W[i]})).sort((a,b)=>a.wr-b.wr).slice(0,5);
  evo.setMode(null);
  return { start, final:best.wr, smartStart, smartFinal, history, worst, format, paste:evo.toPaste(best.team), opponents:opponents.length, games:games };
}
globalThis.ChampSim = { evolve, opponents:Object.keys(META), teams:META, sprites:SPRITEMAP, defaultTeam:MY_TEAM, validate, matrix, optimize, report, analyze, startBattle, choose };
globalThis.simReady = true;
