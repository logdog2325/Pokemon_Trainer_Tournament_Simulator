/*
 * Value model from public Showdown replays: "who wins from this position?" — used by the search to score
 * positions where a look-ahead is cut off (instead of plain HP share). Logistic regression on a few
 * position features that BOTH a replay log and a live battle expose:
 *   alive (of 4 brought), HP sum, Trick Room turns × who it favours (base Speed), Tailwind turns per side,
 *   Mega used, + their products with turn number. Written p1-perspective, mirrored for symmetry.
 *   node champions-sim/human/train-value.mjs <replayDir> [out=champions-sim/human/value-model.json] [selfplay-value.jsonl]
 * Self-play positions (selfplay.mjs logs every turn + the result) are added to the training set when given.
 */
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { valueFeatures } = require('./value-model.js');
const { Dex } = require('../../pokemon-showdown/dist/sim');
const dex = Dex.mod('championsregmd');
const [dir, out = path.join(path.dirname(new URL(import.meta.url).pathname), 'value-model.json'), spv] = process.argv.slice(2);

// replay log -> per-turn snapshots { sides:[{alive, hp, megaUsed, tw, spe}], tr, trFor, turn } + winner
function parse(log) {
	const L = log.split('\n'); let p1 = '', p2 = '', winner = null;
	const mons = { p1: {}, p2: {} }; const megaUsed = { p1: 0, p2: 0 }; const tw = { p1: 0, p2: 0 }; let tr = 0; const snaps = [];
	const sideOf = s => s.slice(0, 2);
	for (const line of L) {
		const p = line.split('|');
		if (p[1] === 'player' && p[3]) { if (p[2] === 'p1') p1 = p[3]; else p2 = p[3]; }
		else if (p[1] === 'win') winner = p[2] === p1 ? 'p1' : p[2] === p2 ? 'p2' : null;
		else if (p[1] === 'switch' || p[1] === 'drag') {
			const s = sideOf(p[2]); const nm = p[2].slice(5).trim(); const hp = p[4] || '100/100';
			const sp = dex.species.get(p[3].split(',')[0]);
			if (!mons[s][nm]) mons[s][nm] = { hp: 1, spe: sp.exists ? sp.baseStats.spe : 80 };
			const [a, b] = hp.split(' ')[0].split('/').map(Number); if (b) mons[s][nm].hp = a / b;
		} else if (p[1] === '-damage' || p[1] === '-heal' || p[1] === '-sethp') {
			const s = sideOf(p[2]); const nm = p[2].slice(5).trim(); const m = mons[s] && mons[s][nm];
			if (m) { if (/fnt/.test(p[3])) m.hp = 0; else { const [a, b] = p[3].split(' ')[0].split('/').map(Number); if (b) m.hp = a / b; } }
		} else if (p[1] === 'faint') { const s = sideOf(p[2]); const m = mons[s][p[2].slice(5).trim()]; if (m) m.hp = 0; }
		else if (p[1] === '-mega') megaUsed[sideOf(p[2])] = 1;
		else if (p[1] === '-fieldstart' && /Trick Room/.test(p[2])) tr = 5;
		else if (p[1] === '-fieldend' && /Trick Room/.test(p[2])) tr = 0;
		else if (p[1] === '-sidestart' && /Tailwind/.test(p[3])) tw[p[2].slice(0, 2)] = 4;
		else if (p[1] === '-sideend' && /Tailwind/.test(p[3])) tw[p[2].slice(0, 2)] = 0;
		else if (p[1] === 'turn') {
			const turn = +p[2]; if (turn > 1) { tr = Math.max(0, tr - 1); tw.p1 = Math.max(0, tw.p1 - 1); tw.p2 = Math.max(0, tw.p2 - 1); }
			const side = s => {
				const seen = Object.values(mons[s]); const unseen = Math.max(0, 4 - seen.length);
				const alive = seen.filter(m => m.hp > 0).length + unseen;
				const hp = seen.reduce((a, m) => a + m.hp, 0) + unseen;
				const live = seen.filter(m => m.hp > 0); const spe = live.length ? live.reduce((a, m) => a + m.spe, 0) / live.length : 80;
				return { alive, hp, megaUsed: megaUsed[s], tw: tw[s], spe };
			};
			snaps.push({ sides: [side('p1'), side('p2')], tr, turn });
		}
	}
	// blended label (EliteFurretAI): early positions lean on a position heuristic (HP share, Pokémon left),
	// late ones on the actual result — outcome weight clip((i/(n-1))^2, 0.05, 0.95). Pure win/loss labels on
	// turn-1 positions from ~1.4k games are mostly noise. BLEND=0 = old pure-outcome labels.
	if (!winner) return [];
	const out = winner === 'p1' ? 1 : 0, n = snaps.length;
	return snaps.map((s, i) => {
		if (process.env.BLEND === '0') return { s, y: out };
		const [a, b] = s.sides; const h = a.hp + b.hp ? 0.5 * a.hp / (a.hp + b.hp) + 0.5 * (a.alive + b.alive ? a.alive / (a.alive + b.alive) : 0.5) : 0.5;
		const wo = Math.min(0.95, Math.max(0.05, n > 1 ? (i / (n - 1)) ** 2 : 1));
		return { s, y: wo * out + (1 - wo) * h, out };
	});
}
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
let data = [];
for (const f of files) { try { data = data.concat(parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).log || '').map(d => Object.assign(d, { f }))); } catch (e) {} }
// split by replay so a game's turns never sit on both sides
const test = data.filter(d => (parseInt(d.f.replace(/\D/g, '').slice(-3)) % 10) === 0), train = data.filter(d => !test.includes(d));
// self-play positions: target = 0.5 x the search's own root value + 0.5 x the final result (PokaiTrainer's
// lambda-mix — outcome labels alone are too noisy for early-game positions)
if (spv && fs.existsSync(spv)) { const extra = fs.readFileSync(spv, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).map(d => typeof d.root === 'number' ? Object.assign(d, { y: 0.5 * d.root + 0.5 * d.y }) : d); train.push(...extra); console.log(`+ ${extra.length} self-play positions`); }
const X = d => valueFeatures(d.s);
// mirror each example (swap sides, flip label) so the model is side-symmetric
const mirror = d => ({ s: { sides: [d.s.sides[1], d.s.sides[0]], tr: d.s.tr, turn: d.s.turn }, y: 1 - d.y, out: d.out != null ? 1 - d.out : undefined });
const T = train.concat(train.map(mirror));
const D = X(T[0]).length; const w = new Array(D).fill(0); let lr = 0.05;
const sig = z => 1 / (1 + Math.exp(-z));
for (let ep = 0; ep < 40; ep++) {
	for (let i = T.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [T[i], T[j]] = [T[j], T[i]]; }
	for (const d of T) { const x = X(d); const g = sig(x.reduce((a, v, k) => a + v * w[k], 0)) - d.y; for (let k = 0; k < D; k++) w[k] -= lr * (g * x[k] + 1e-4 * w[k]); }
	lr *= 0.92;
}
// held-out metrics always against the REAL result
const yo = d => d.out != null ? d.out : d.y;
const ll = (pred) => -test.reduce((a, d) => { const p = Math.min(0.999, Math.max(0.001, pred(d))); return a + (yo(d) ? Math.log(p) : Math.log(1 - p)); }, 0) / test.length;
const acc = (pred) => test.filter(d => (pred(d) > 0.5) === (yo(d) === 1)).length / test.length;
const model = d => sig(X(d).reduce((a, v, k) => a + v * w[k], 0));
const hpShare = d => { const a = d.s.sides[0].hp, b = d.s.sides[1].hp; return a + b ? a / (a + b) : 0.5; };
console.log(`${files.length} replays -> ${train.length} train / ${test.length} held-out positions`);
console.log(`held-out: value model log-loss ${ll(model).toFixed(4)} acc ${(100 * acc(model)).toFixed(1)}%   |   HP-share log-loss ${ll(hpShare).toFixed(4)} acc ${(100 * acc(hpShare)).toFixed(1)}%`);
fs.writeFileSync(out, JSON.stringify({ w: w.map(v => +v.toFixed(5)), meta: { replays: files.length, positions: train.length, builtAt: new Date().toISOString().slice(0, 10), heldOutLogLoss: +ll(model).toFixed(4), hpShareLogLoss: +ll(hpShare).toFixed(4) } }));
console.log('wrote', out);
