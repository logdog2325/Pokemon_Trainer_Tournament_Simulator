/*
 * Coach a team against the meta: the replay-trained smart bot pilots BOTH sides, and every decision is logged, so
 * we can see how the team should be played into each common archetype.
 *
 *   node champions-sim/evolve/coach-team.mjs <paste.txt> <out.json> [--top 24] [--natural 8] [--screen 12]
 *        [--confirm 8] [--keep 3] [--phases natural,screen,confirm]
 *
 * Phases
 *   natural  smart bot (search + human-replay policy net, Mega search on) picks its own bring-4 / leads.
 *   screen   every game plan (15 lead pairs x 6 back pairs = 90) vs every archetype with the FAST bot (net blend),
 *            to prune to the --keep best plans per archetype.
 *   confirm  those plans (+ the plan the smart bot chose most in 'natural') replayed with the SMART bot on the
 *            same dice, so plan differences are not luck.
 * Every game records: brought, leads, Mega used + turn, the partner next to the Mega, turn-1 moves, all moves, result.
 */
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url'; import { createRequire } from 'module';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url); const __dirname = path.dirname(__filename);
const core = require('./evolve-core.js');

// ---------------------------------------------------------------- game + log parsing (worker side)
function parseLog(lines, sideId) {
	const me = { leads: [], brought: new Set(), megas: [], megaTurn: null, partnerAtMega: null, t1: [], moves: {} };
	const opp = { leads: [], brought: new Set(), megas: [], t1: [] };
	const active = {}; let turn = 0;
	const base = s => s.split(',')[0].trim().replace(/-Mega(-[XYZ])?$/, '');
	for (const l of lines) {
		const f = l.split('|'); if (f.length < 3) continue;
		const who = f[2] ? f[2].slice(0, 2) : ''; const S = who === sideId ? me : (who === 'p1' || who === 'p2') ? opp : null;
		if ((f[1] === 'switch' || f[1] === 'drag') && S) {
			const sp = base(f[3]); active[f[2].slice(0, 3)] = sp; S.brought.add(sp);
			if (turn === 0 && !S.leads.includes(sp)) S.leads.push(sp);
		} else if (f[1] === 'turn') turn = +f[2];
		else if (f[1] === '-mega' && S) {
			S.megas.push(base(f[3]) + (/ [XYZ]$/.test(f[4] || '') ? '-' + f[4].slice(-1) : ''));
			if (S === me && me.megaTurn == null) {
				me.megaTurn = turn;
				const slot = f[2].slice(0, 3); const other = Object.entries(active).find(([k]) => k.startsWith(sideId) && k !== slot);
				me.partnerAtMega = other ? other[1] : null;
			}
		} else if (f[1] === 'move' && S) {
			const key = (active[f[2].slice(0, 3)] || '?') + ': ' + f[3];
			if (S === me) me.moves[key] = (me.moves[key] || 0) + 1;
			if (turn === 1 && !S.t1.includes(key)) S.t1.push(key);
		}
	}
	return { me: { ...me, brought: [...me.brought] }, opp: { ...opp, brought: [...opp.brought] }, turns: turn };
}

function playOne(packedA, packedB, aIsP1, seed, opts) {
	const { newBattle, policyChoice, pending } = require('../search/sync-battle.js');
	const A = aIsP1 ? 'p1' : 'p2';
	// like sync-battle's submit, but it keeps the protocol lines (sync-battle clears the log after every choice)
	const kept = [];
	const submit = (battle, sideId, choice) => {
		if (!battle.choose(sideId, choice)) { battle.sides.find(s => s.id === sideId).clearChoice(); battle.choose(sideId, 'default'); }
		kept.push(...battle.log); battle.log.length = 0; battle.sentLogPos = 0;
	};
	const b = newBattle(aIsP1 ? packedA : packedB, aIsP1 ? packedB : packedA, seed); let guard = 0;
	let search = null, net = null;
	if (opts.smart) {
		search = require('../search/search.js').searchTurn;
		try { const { PolicyNet } = require('../human/policy-net.js'); net = PolicyNet.fromJSON(require('../human/policy-net.json')); } catch (e) {}
	}
	const cfgS = Object.assign({ k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3, halving: true, megaSearch: true }, net ? { net } : { prior: require('../human/move-prior.json') });
	while (!b.ended && guard++ < 400) {
		const p = pending(b); if (!p.length) break;
		const picks = p.map(s => {
			const req = s.activeRequest;
			if (req.teamPreview) {
				if (s.id === A && opts.order) return [s.id, `team ${opts.order}`];
				return [s.id, policyChoice(b, s.id, opts.smart ? { previewSearch: 2 } : undefined)];
			}
			let ch = null;
			const perish = s.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
			if (opts.smart && req.active && !req.forceSwitch && !perish) { try { const r = search(b, s.id, cfgS); ch = r && r.best && r.best.choice; } catch (e) {} }
			return [s.id, ch || policyChoice(b, s.id)];
		});
		for (const [id, ch] of picks) submit(b, id, ch);
	}
	const won = b.ended ? (b.winner === b.sides[aIsP1 ? 0 : 1].name ? 1 : 0) : 0.5;
	kept.push(...b.log);
	const lines = kept.filter(l => !l.startsWith('|split|'));
	return { won, ...parseLog(lines, A) };
}

if (!isMainThread) {
	const { jobs } = workerData; const out = [];
	for (const j of jobs) {
		const games = [];
		for (let g = 0; g < j.games; g++) { try { games.push(playOne(j.packed, j.opp, g % 2 === 0, [j.seed + g, 3, 5, 7], j.opts)); } catch (e) { games.push({ won: 0.5, err: String(e).slice(0, 120) }); } }
		out.push({ key: j.key, opp: j.oppName, plan: j.opts.order || 'natural', games });
		parentPort.postMessage({ progress: 1 });
	}
	parentPort.postMessage({ done: out });
} else {
	const args = process.argv.slice(2);
	const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
	const TOP = +opt('--top', 24), NAT = +opt('--natural', 8), SCREEN = +opt('--screen', 12), CONF = +opt('--confirm', 8), KEEP = +opt('--keep', 3);
	const PHASES = opt('--phases', 'natural,screen,confirm').split(',');
	const [pastePath, outPath] = args; if (!pastePath || !outPath) { console.error('usage: coach-team.mjs <paste> <out.json>'); process.exit(2); }
	process.env.EVO_MODE = 'bo3';
	const { META } = await import('../meta-teams.mjs'); const { autospread } = await import('../autospread.mjs');
	const w = {}; new Function('window', fs.readFileSync(path.join(__dirname, '..', '..', 'champions-team-building', 'app', 'results-data.js'), 'utf8'))(w);
	// --opponents <json>: [{ name, w, paste }] (e.g. real recent top-cut teams); default: the META gauntlet by archetype weight
	const OPP = opt('--opponents', null);
	const src = OPP ? JSON.parse(fs.readFileSync(OPP, 'utf8')).map(o => [o.name, o.paste, o.w]) : Object.entries(META).map(([name, p]) => [name, p, null]);
	const field = src.map(([name, p, wt]) => { try { const t = core.fromPaste(autospread(p)); return core.valid(t) ? { name, team: t, w: wt != null ? wt : core.archetypeWeight(name, w.RESULTS) } : (console.log(`  (skipping ${name}: does not validate)`), null); } catch (e) { return null; } }).filter(Boolean)
		.sort((a, b) => b.w - a.w).slice(0, TOP);
	const team = core.fromPaste(fs.readFileSync(pastePath, 'utf8')); if (!core.valid(team)) { console.error('team does not validate'); process.exit(1); }
	const packed = core.pack(team); const names = team.map(m => m.species);
	const ops = field.map(f => ({ name: f.name, w: f.w, packed: [].concat(core.spreadVariants(f.team))[0] }));
	console.log(`team: ${names.join(', ')}\nopponents (${ops.length}): ${ops.map(o => o.name).join(' | ')}`);
	// all 90 plans: lead pair (i<j) + back pair (k<l) from the other four; order string uses 1-based team slots
	const plans = []; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) { const rest = [0, 1, 2, 3, 4, 5].filter(x => x !== i && x !== j);
		for (let k = 0; k < 4; k++) for (let l = k + 1; l < 4; l++) plans.push(`${i + 1}${j + 1}${rest[k] + 1}${rest[l] + 1}`); }
	const planName = o => `${names[o[0] - 1]} + ${names[o[1] - 1]} lead, ${names[o[2] - 1]} + ${names[o[3] - 1]} back`;
	const N = os.cpus().length;
	const runJobs = (jobs, label) => new Promise((res, rej) => {
		const chunks = Array.from({ length: N }, () => []); jobs.forEach((j, i) => chunks[i % N].push(j));
		let left = chunks.filter(c => c.length).length, done = 0; const out = []; const t0 = Date.now();
		for (const c of chunks.filter(c => c.length)) {
			const wk = new Worker(__filename, { workerData: { jobs: c } });
			wk.on('message', m => { if (m.progress) { done++; if (done % Math.max(1, Math.round(jobs.length / 10)) === 0) console.log(`  ${label}: ${done}/${jobs.length} (${((Date.now() - t0) / 60000).toFixed(1)} min)`); } if (m.done) { out.push(...m.done); if (!--left) res(out); } });
			wk.on('error', rej);
		}
	});
	const results = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : { team: names, opponents: ops.map(o => o.name), natural: [], screen: [], confirm: [] };
	const save = () => fs.writeFileSync(outPath, JSON.stringify(results));
	const wr = gs => gs.reduce((a, g) => a + g.won, 0) / Math.max(1, gs.length);

	if (PHASES.includes('natural') && !results.natural.length) {
		console.log(`\n# natural: smart bot picks its own plan, ${NAT} games x ${ops.length} archetypes`);
		results.natural = await runJobs(ops.map((o, i) => ({ key: o.name, oppName: o.name, packed, opp: o.packed, games: NAT, seed: 50000 + i * 101, opts: { smart: true } })), 'natural');
		save();
		for (const r of results.natural) console.log(`  ${(100 * wr(r.games)).toFixed(0).padStart(3)}%  vs ${r.opp}`);
	}
	if (PHASES.includes('screen') && !results.screen.length) {
		console.log(`\n# screen: ${plans.length} plans x ${ops.length} archetypes x ${SCREEN} fast-bot games`);
		const jobs = []; ops.forEach((o, i) => plans.forEach(p => jobs.push({ key: o.name + '|' + p, oppName: o.name, packed, opp: o.packed, games: SCREEN, seed: 70000 + i * 997, opts: { order: p } })));
		results.screen = (await runJobs(jobs, 'screen')).map(r => ({ opp: r.opp, plan: r.plan, wr: wr(r.games) }));
		save();
	}
	if (PHASES.includes('confirm') && !results.confirm.length) {
		const jobs = [];
		ops.forEach((o, i) => {
			const cand = results.screen.filter(s => s.opp === o.name).sort((a, b) => b.wr - a.wr).slice(0, KEEP).map(s => s.plan);
			const nat = (results.natural.find(n => n.opp === o.name) || { games: [] }).games;
			const natOrders = {}; for (const g of nat) if (g.me && g.me.leads.length === 2 && g.me.brought.length === 4) {
				const idx = s => names.indexOf(s) + 1; const back = g.me.brought.filter(s => !g.me.leads.includes(s)).map(idx).sort();
				const o2 = [...g.me.leads.map(idx).sort(), ...back].join(''); natOrders[o2] = (natOrders[o2] || 0) + 1; }
			const natTop = Object.entries(natOrders).sort((a, b) => b[1] - a[1])[0]; if (natTop && !cand.includes(natTop[0])) cand.push(natTop[0]);
			for (const p of cand) jobs.push({ key: o.name + '|' + p, oppName: o.name, packed, opp: o.packed, games: CONF, seed: 90000 + i * 101, opts: { smart: true, order: p } });
		});
		console.log(`\n# confirm: ${jobs.length} plan x archetype pairs x ${CONF} smart-bot games (same dice per archetype)`);
		results.confirm = await runJobs(jobs, 'confirm');
		save();
	}
	// ---------------------------------------------------------------- report
	console.log('\n# REPORT');
	for (const o of ops) {
		const nat = (results.natural.find(n => n.opp === o.name) || { games: [] }).games;
		const conf = results.confirm.filter(c => c.opp === o.name).map(c => ({ plan: c.plan, wr: wr(c.games), games: c.games })).sort((a, b) => b.wr - a.wr);
		console.log(`\n## vs ${o.name}  (field weight ${o.w.toFixed(2)})  natural ${(100 * wr(nat)).toFixed(0)}%`);
		for (const c of conf) {
			const megas = {}; for (const g of c.games.filter(g => g.won === 1)) for (const m of (g.me && g.me.megas) || []) megas[m] = (megas[m] || 0) + 1;
			console.log(`   ${(100 * c.wr).toFixed(0).padStart(3)}%  ${planName(c.plan)}  | Megas in wins: ${Object.entries(megas).map(([k, v]) => k + ' ' + v).join(', ') || '-'}`);
		}
	}
}
