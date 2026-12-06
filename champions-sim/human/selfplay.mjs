/*
 * Self-play improvement loop for the battle AI (expert iteration, AlphaZero-style at small scale):
 *   1. the hybrid bot (search + policy net) plays itself on real Reg M-D meta teams;
 *   2. every move decision the SEARCH made (better than the raw net) becomes a training example;
 *   3. the net is retrained on replays + self-play examples (train-policy.mjs);
 *   4. the new net must BEAT the current one (both sides searching, sides swapped) to replace it.
 *
 *   node champions-sim/human/selfplay.mjs <replayDir> [iterations=1] [games=40] [gatePairs=30]
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { newBattle, policyChoice, pending, submit, pack } = require('../search/sync-battle.js');
const { searchTurn } = require('../search/search.js');
const { PolicyNet, viewFromBattle } = require('./policy-net.js');
const { META } = await import('../meta-teams.mjs');

const [replayDir, itArg = '1', gamesArg = '40', gateArg = '30'] = process.argv.slice(2);
if (!replayDir) { console.error('usage: selfplay.mjs <replayDir> [iterations] [games] [gatePairs]'); process.exit(2); }
const NET = path.join(__dirname, 'policy-net.json'); const SP = path.join(__dirname, 'selfplay.jsonl');
const SEARCH = { k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3 };
const names = Object.keys(META);
const loadNet = f => PolicyNet.fromJSON(JSON.parse(fs.readFileSync(f, 'utf8')));

function decide(b, side, net, rec) {
	const req = side.activeRequest;
	const perish = side.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
	if (req.active && !req.forceSwitch && !req.teamPreview && !perish) {
		try {
			const r = searchTurn(b, side.id, Object.assign({ net }, SEARCH));
			if (r && r.best && r.best.choice) {
				if (rec) r.best.choice.split(',').forEach((part, i) => {
					const m = part.trim().match(/^move (\d+)/); if (!m || !req.active[i] || !side.active[i]) return;
					const options = req.active[i].moves.filter(x => !x.disabled).map(x => x.move);
					const chosen = options.indexOf(req.active[i].moves[+m[1] - 1].move);
					if (options.length >= 2 && chosen >= 0) rec.push({ view: viewFromBattle(b, side, i), options, chosen });
				});
				return r.best.choice;
			}
		} catch (e) {}
	}
	return policyChoice(b, side.id);
}
function game(tA, tB, netA, netB, aIsP1, seed, rec) {
	const b = newBattle(aIsP1 ? tA : tB, aIsP1 ? tB : tA, seed); let guard = 0;
	while (!b.ended && guard++ < 400) {
		const p = pending(b); if (!p.length) break;
		const picks = p.map(s => { const isA = (s.id === 'p1') === aIsP1; return [s.id, decide(b, s, isA ? netA : netB, rec)]; });
		for (const [id, c] of picks) submit(b, id, c);
	}
	return b.ended ? ((b.winner === b.sides[aIsP1 ? 0 : 1].name) ? 1 : 0) : 0.5;
}

for (let it = 1; it <= +itArg; it++) {
	const cur = loadNet(NET); const rec = []; const t0 = Date.now();
	for (let g = 0; g < +gamesArg; g++) {
		const a = pack(META[names[Math.floor(Math.random() * names.length)]]), b = pack(META[names[Math.floor(Math.random() * names.length)]]);
		game(a, b, cur, cur, true, [it * 1000 + g, 11, 13, 17], rec);
	}
	// self-play examples count 3x (they are the search's improved decisions)
	fs.appendFileSync(SP, rec.flatMap(r => [r, r, r]).map(r => JSON.stringify(r)).join('\n') + '\n');
	console.log(`iteration ${it}: ${+gamesArg} self-play games -> ${rec.length} search decisions (${Math.round((Date.now() - t0) / 1000)}s)`);
	const cand = path.join(__dirname, 'policy-net.candidate.json');
	execFileSync('node', [path.join(__dirname, 'train-policy.mjs'), replayDir, cand, '3', SP], { stdio: 'inherit' });
	const nxt = loadNet(cand); let w = 0, n = 0;
	for (let i = 0; i < +gateArg; i++) {
		const tA = pack(META[names[(i * 7) % names.length]]), tB = pack(META[names[(i * 7 + 3) % names.length]]);
		for (const aIsP1 of [true, false]) { w += game(tA, tB, nxt, cur, aIsP1, [i + 1, 7, 13, 29], null); n++; }
	}
	const rate = w / n;
	if (rate > 0.52) { fs.copyFileSync(cand, NET); console.log(`gate: new net beats current ${(100 * rate).toFixed(1)}% -> ACCEPTED`); }
	else console.log(`gate: new net ${(100 * rate).toFixed(1)}% vs current -> kept the current net`);
	fs.unlinkSync(cand);
}
