/*
 * Re-play chosen coaching games with the smart bot and save their full protocol logs for the Arena's Watch mode.
 * Games are deterministic (battle seed + deterministic search), so the same seed/plan replays the same game.
 *
 *   node champions-sim/evolve/record-games.mjs <paste.txt> <coach.json> <opponents.json> <out.json> [--per 2] [--label "Team"]
 *
 * For every opponent: the best confirmed plan from coach.json, game indices chosen to show one win and one loss
 * when both exist. Output (arena/replays/*.json): { title, team, games: [{ opp, plan, won, turns, log: [...] }] }.
 * Our team is always written as p1 (bottom of the field) and the |win| line names the teams.
 */
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url'; import { createRequire } from 'module';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const core = require('./evolve-core.js');

// swap p1 <-> p2 in protocol side refs ("p1a:", "|p2|", "[of] p1b")
const swapSides = l => l.replace(/\bp([12])([ab]?)(?=[:|\]\s,]|$)/g, (m, d, s) => 'p' + (d === '1' ? '2' : '1') + s);
function publicLines(raw) {           // |split|<side> is followed by a secret line then the public line: keep the public one
	const out = []; for (let i = 0; i < raw.length; i++) { if (raw[i].startsWith('|split|')) { out.push(raw[i + 2]); i += 2; } else out.push(raw[i]); }
	return out.filter(l => l != null && !l.startsWith('|request|') && !l.startsWith('|t:|') && !l.startsWith('|gametype') && l !== '|');
}
function playLogged(packedA, packedB, aIsP1, seed, order, names, oppOrder) {
	const { newBattle, policyChoice, pending } = require('../search/sync-battle.js');
	const search = require('../search/search.js').searchTurn;
	let net = null; try { const { PolicyNet } = require('../human/policy-net.js'); net = PolicyNet.fromJSON(require('../human/policy-net.json')); } catch (e) {}
	const cfgS = Object.assign({ k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3, halving: true, megaSearch: true }, net ? { net } : { prior: require('../human/move-prior.json') });
	const A = aIsP1 ? 'p1' : 'p2'; const kept = [];
	const b = newBattle(aIsP1 ? packedA : packedB, aIsP1 ? packedB : packedA, seed); let guard = 0;
	const submit = (sideId, choice) => { if (!b.choose(sideId, choice)) { b.sides.find(s => s.id === sideId).clearChoice(); b.choose(sideId, 'default'); } kept.push(...b.log); b.log.length = 0; b.sentLogPos = 0; };
	while (!b.ended && guard++ < 400) {
		const p = pending(b); if (!p.length) break;
		const picks = p.map(s => {
			const req = s.activeRequest;
			if (req.teamPreview) {
				if (s.id === A && order) return [s.id, `team ${order}`];
				if (s.id !== A && oppOrder) return [s.id, `team ${oppOrder}`];
				return [s.id, policyChoice(b, s.id, { previewSearch: 2 })];
			}
			let ch = null;
			const perish = s.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
			if (req.active && !req.forceSwitch && !perish) { try { const r = search(b, s.id, cfgS); ch = r && r.best && r.best.choice; } catch (e) {} }
			return [s.id, ch || policyChoice(b, s.id)];
		});
		for (const [id, ch] of picks) submit(id, ch);
	}
	kept.push(...b.log);
	const won = b.ended ? (b.winner === b.sides[aIsP1 ? 0 : 1].name ? 1 : 0) : 0.5;
	let lines = publicLines(kept);
	if (!aIsP1) lines = lines.map(swapSides);
	// name the players / the winner by team instead of the engine's "A"/"B"
	const winName = won === 1 ? names.me : names.opp; const nameOf = { A: aIsP1 ? names.me : names.opp, B: aIsP1 ? names.opp : names.me };
	lines = lines.map(l => l.startsWith('|win|') ? `|win|${winName}` : l.replace(/^\|player\|(p[12])\|([AB])\|/, (m, s, n) => `|player|${s}|${nameOf[n]}|`));
	return { won, turns: Math.max(0, ...lines.filter(l => l.startsWith('|turn|')).map(l => +l.split('|')[2])), log: lines };
}

if (!isMainThread) {
	const out = workerData.jobs.map(j => ({ ...j.meta, ...playLogged(j.packed, j.opp, j.aIsP1, j.seed, j.order, j.names, j.oppOrder) }));
	parentPort.postMessage(out);
} else {
	const args = process.argv.slice(2);
	const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
	const PER = +opt('--per', 2), LABEL = opt('--label', 'Your team');
	const [pastePath, coachPath, oppPath, outPath] = args;
	const { autospread } = await import('../autospread.mjs');
	const team = core.fromPaste(fs.readFileSync(pastePath, 'utf8')); const packed = core.pack(team); const names = team.map(m => m.species);
	const coach = JSON.parse(fs.readFileSync(coachPath, 'utf8'));
	const opps = JSON.parse(fs.readFileSync(oppPath, 'utf8')).filter(o => coach.opponents.includes(o.name));
	const planName = o => `${names[o[0] - 1]} + ${names[o[1] - 1]} lead, ${names[o[2] - 1]} + ${names[o[3] - 1]} back`;
	const jobs = [];
	coach.opponents.forEach((name, i) => {
		const o = opps.find(x => x.name === name); if (!o) return;
		const conf = coach.confirm.filter(c => c.opp === name).map(c => ({ plan: c.plan, fin: !!c.finalist, games: c.games, wr: c.games.reduce((a, g) => a + g.won, 0) / c.games.length })).sort((a, b) => (b.fin - a.fin) || b.wr - a.wr)[0];
		if (!conf) return;
		const wins = conf.games.map((g, k) => [g, k]).filter(([g]) => g.won === 1).map(x => x[1]), losses = conf.games.map((g, k) => [g, k]).filter(([g]) => g.won === 0).map(x => x[1]);
		const pick = []; if (wins.length) pick.push(wins[0]); if (losses.length) pick.push(losses[0]); for (let k = 0; pick.length < PER && k < conf.games.length; k++) if (!pick.includes(k)) pick.push(k);
		const oppPacked = [].concat(core.spreadVariants(core.fromPaste(autospread(o.paste))))[0];
		// each game stored its own seed / side / opponent opening, so it replays exactly
		for (const g of pick.slice(0, PER)) { const G = conf.games[g]; jobs.push({ packed, opp: oppPacked, aIsP1: G.aIsP1 != null ? G.aIsP1 : g % 2 === 0, seed: [G.seed != null ? G.seed : 90000 + i * 101 + g, 3, 5, 7], order: conf.plan, oppOrder: G.oppOrder || null,
			names: { me: LABEL, opp: name }, meta: { opp: name, oppFrom: o.from, plan: planName(conf.plan), planWr: Math.round(100 * conf.wr) } }); }
	});
	console.log(`recording ${jobs.length} games`);
	const N = os.cpus().length; const chunks = Array.from({ length: N }, () => []); jobs.forEach((j, k) => chunks[k % N].push(j));
	const res = (await Promise.all(chunks.filter(c => c.length).map(c => new Promise((ok, bad) => { const w = new Worker(__filename, { workerData: { jobs: c } }); w.on('message', ok); w.on('error', bad); })))).flat();
	const order = new Map(coach.opponents.map((n, k) => [n, k]));
	res.sort((a, b) => order.get(a.opp) - order.get(b.opp) || b.won - a.won);
	fs.mkdirSync(path.dirname(outPath), { recursive: true });
	fs.writeFileSync(outPath, JSON.stringify({ title: `${LABEL} vs the Reg M-D meta`, team: names, built: new Date().toISOString().slice(0, 10), games: res }));
	console.log(`wrote ${outPath}: ${res.length} games (${res.filter(r => r.won === 1).length} wins)`);
}
