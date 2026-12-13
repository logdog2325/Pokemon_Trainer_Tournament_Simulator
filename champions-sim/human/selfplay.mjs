/*
 * Self-play reinforcement loop for the battle AI (expert iteration — the AlphaZero recipe at small scale):
 *   1. the hybrid bot (search + policy net) plays itself on real Reg M-D meta teams (all CPU cores);
 *   2. every move the SEARCH picked (stronger than the raw net) becomes a training target, weighted up
 *      when that side went on to WIN the game and down when it lost (outcome-weighted);
 *   3. every turn's position + the search's own evaluation + the final result is logged for the value model
 *      (selfplay-value.jsonl; train on a mix of root value and outcome, as PokaiTrainer does);
 *   - exploration: self-play games sample the search's mixed strategy (temperature) so games don't repeat;
 *   - league: ~30% of games are vs earlier ACCEPTED nets (human/league/) so it doesn't forget how to beat
 *     older styles or cycle rock-paper-scissors (mikumiku37's league);
 *   4. the net is retrained on rated replays (rating + impact weighted) + all self-play so far;
 *   5. GATE vs ANCHORS: the new net must beat the current champion, the ORIGINAL pre-self-play net
 *      (anchor-original.json) and the plain search bot (no net) — mean >= threshold and >= 48% vs each — or it
 *      is thrown away. (A gate vs the predecessor alone over-rewards "learned to predict that one bot": the
 *      first two champions won 72-73% vs their predecessors but only 52% vs the original.) Repeat.
 *
 *   node champions-sim/human/selfplay.mjs <replayDir> [iterations=1] [games=120] [gatePairs=100] [threshold=0.53]
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { newBattle, policyChoice, pending, submit, pack } = require('../search/sync-battle.js');
const { searchTurn } = require('../search/search.js');
const { PolicyNet, viewFromBattle } = require('./policy-net.js');
const { positionOf } = require('./value-model.js');
const { META } = await import('../meta-teams.mjs');

const NET = path.join(__dirname, 'policy-net.json'); const SP = path.join(__dirname, 'selfplay.jsonl');
const SPV = path.join(__dirname, 'selfplay-value.jsonl');
const SEARCH = { k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3 };
const EXPLORE = 0.04;                                   // self-play temperature (gate games play the argmax)
const LEAGUE = path.join(__dirname, 'league');
const names = Object.keys(META);
const loadNet = f => PolicyNet.fromJSON(JSON.parse(fs.readFileSync(f, 'utf8')));
const PRIOR = JSON.parse(fs.readFileSync(path.join(__dirname, 'move-prior.json'), 'utf8'));
const ANCHOR = path.join(__dirname, 'anchor-original.json');

function decide(b, side, net, rec, temperature = 0, roots = null) {
	const req = side.activeRequest;
	const perish = side.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
	if (req.active && !req.forceSwitch && !req.teamPreview && !perish) {
		try {
			const r = searchTurn(b, side.id, Object.assign(net === 'prior' ? { prior: PRIOR, temperature } : { net, temperature }, SEARCH));
			if (roots && r && typeof r.value === 'number') roots[b.turn] = side.id === 'p1' ? r.value : 1 - r.value;   // p1 view
			if (r && r.best && r.best.choice) {
				if (rec) r.best.choice.split(',').forEach((part, i) => {
					const m = part.trim().match(/^move (\d+)/); if (!m || !req.active[i] || !side.active[i]) return;
					const options = req.active[i].moves.filter(x => !x.disabled).map(x => x.move);
					const chosen = options.indexOf(req.active[i].moves[+m[1] - 1].move);
					if (options.length >= 2 && chosen >= 0) rec.push({ side: side.id, view: viewFromBattle(b, side, i), options, chosen });
				});
				return r.best.choice;
			}
		} catch (e) {}
	}
	return policyChoice(b, side.id);
}
// returns 1/0/0.5 for side A; fills rec (decisions) and pos (positions) when given
function game(tA, tB, netA, netB, aIsP1, seed, rec, pos, temperature = 0) {
	const b = newBattle(aIsP1 ? tA : tB, aIsP1 ? tB : tA, seed); let guard = 0; let lastTurn = -1;
	const myRec = rec ? [] : null, myPos = pos ? [] : null; const roots = pos ? {} : null;
	while (!b.ended && guard++ < 400) {
		const p = pending(b); if (!p.length) break;
		if (myPos && b.turn !== lastTurn && b.turn > 0) { myPos.push({ turn: b.turn, s: positionOf(b) }); lastTurn = b.turn; }
		// only side A's decisions are training targets when B is a league opponent (A = current net)
		const picks = p.map(s => { const isA = (s.id === 'p1') === aIsP1; return [s.id, decide(b, s, isA ? netA : netB, isA || netA === netB ? myRec : null, temperature, roots)]; });
		for (const [id, c] of picks) submit(b, id, c);
	}
	const p1won = b.ended ? (b.winner === b.sides[0].name ? 1 : b.winner === b.sides[1].name ? 0 : 0.5) : 0.5;
	// outcome weighting: the search's picks by the side that went on to win count more
	if (myRec) for (const r of myRec) { const won = (r.side === 'p1') === (p1won === 1); r.w = p1won === 0.5 ? 2 : won ? 3 : 1.5; delete r.side; rec.push(r); }
	if (myPos && p1won !== 0.5) for (const q of myPos) pos.push({ s: q.s, y: p1won, root: roots[q.turn] });
	return b.ended ? ((b.winner === b.sides[aIsP1 ? 0 : 1].name) ? 1 : 0) : 0.5;
}

if (!isMainThread) {
	// worker: play a batch of self-play games or gate games
	const { kind, jobs, netFile, candFile } = workerData;
	const cur = loadNet(netFile), cand = candFile ? loadNet(candFile) : null;
	const leagueNets = {}; const leagueNet = f => leagueNets[f] || (leagueNets[f] = loadNet(f));
	const rec = [], pos = []; let w = 0, n = 0;
	for (const j of jobs) {
		const tA = pack(META[j.a]), tB = pack(META[j.b]);
		if (kind === 'self') game(tA, tB, cur, j.league ? leagueNet(j.league) : cur, true, j.seed, rec, pos, EXPLORE);
		else { const opp = j.opp === 'cur' ? cur : j.opp === 'prior' ? 'prior' : leagueNet(j.opp); w += game(tA, tB, cand, opp, j.aIsP1, j.seed, null, null); n++; }
	}
	parentPort.postMessage({ rec, pos, w, n });
} else {
	const [replayDir, itArg = '1', gamesArg = '120', gateArg = '100', thrArg = '0.53'] = process.argv.slice(2);
	if (!replayDir) { console.error('usage: selfplay.mjs <replayDir> [iterations] [games] [gatePairs] [threshold]'); process.exit(2); }
	const N = Math.max(1, os.cpus().length);
	const run = (kind, jobs, candFile) => Promise.all(Array.from({ length: N }, (_, k) => new Promise((res, rej) => {
		const mine = jobs.filter((_, i) => i % N === k); if (!mine.length) return res({ rec: [], pos: [], w: 0, n: 0 });
		const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { kind, jobs: mine, netFile: NET, candFile } });
		wk.on('message', res); wk.on('error', rej);
	})));
	for (let it = 1; it <= +itArg; it++) {
		const t0 = Date.now(); const seedBase = Date.now() % 100000;
		const league = fs.existsSync(LEAGUE) ? fs.readdirSync(LEAGUE).filter(f => f.endsWith('.json')).map(f => path.join(LEAGUE, f)) : [];
		const jobs = Array.from({ length: +gamesArg }, (_, g) => ({ a: names[Math.floor(Math.random() * names.length)], b: names[Math.floor(Math.random() * names.length)], seed: [seedBase + g, 11, 13, 17],
			league: league.length && Math.random() < 0.3 ? league[Math.floor(Math.random() * league.length)] : null }));
		const out = await run('self', jobs);
		const rec = out.flatMap(o => o.rec), pos = out.flatMap(o => o.pos);
		fs.appendFileSync(SP, rec.map(r => JSON.stringify(r)).join('\n') + '\n');
		fs.appendFileSync(SPV, pos.map(r => JSON.stringify(r)).join('\n') + '\n');
		console.log(`iteration ${it}: ${+gamesArg} self-play games (${jobs.filter(j => j.league).length} vs league) -> ${rec.length} search decisions, ${pos.length} positions (${Math.round((Date.now() - t0) / 1000)}s)`);
		const cand = path.join(__dirname, 'policy-net.candidate.json');
		execFileSync('node', [path.join(__dirname, 'train-policy.mjs'), replayDir, cand, '3', SP], { stdio: 'inherit' });
		// gate vs three anchors, a third of the pairs each
		const anchors = [{ label: 'current champion', opp: 'cur' }, { label: 'original net', opp: fs.existsSync(ANCHOR) ? ANCHOR : 'cur' }, { label: 'plain search', opp: 'prior' }];
		const per = Math.max(10, Math.round(+gateArg / anchors.length)); const res = [];
		for (const [ai, an] of anchors.entries()) {
			const gjobs = []; for (let i = 0; i < per; i++) for (const aIsP1 of [true, false]) gjobs.push({ a: names[(i * 13 + ai * 31) % names.length], b: names[(i * 29 + 7 + ai * 31) % names.length], aIsP1, seed: [i + 1 + ai * 1000, 7, 13, 29], opp: an.opp });
			const g = await run('gate', gjobs, cand);
			const w = g.reduce((a, o) => a + o.w, 0), n = g.reduce((a, o) => a + o.n, 0); res.push({ label: an.label, rate: w / n, n });
		}
		const n = res.reduce((a, r) => a + r.n, 0), rate = res.reduce((a, r) => a + r.rate * r.n, 0) / n;
		const ci = 1.96 * Math.sqrt(0.25 / n);
		console.log(`gate vs anchors: ${res.map(r => `${r.label} ${(100 * r.rate).toFixed(1)}%`).join(' · ')}`);
		if (rate >= +thrArg && res.every(r => r.rate >= 0.48)) {
			fs.mkdirSync(LEAGUE, { recursive: true }); fs.copyFileSync(NET, path.join(LEAGUE, `net-${new Date().toISOString().slice(0, 10)}-${Date.now() % 100000}.json`));   // retired champion joins the league
			fs.copyFileSync(cand, NET); console.log(`gate: new net ${(100 * rate).toFixed(1)}% ± ${(100 * ci).toFixed(1)} over ${n} games vs the anchors -> ACCEPTED`); }
		else console.log(`gate: new net ${(100 * rate).toFixed(1)}% ± ${(100 * ci).toFixed(1)} over ${n} games vs the anchors -> kept the current net`);
		fs.unlinkSync(cand);
	}
}
