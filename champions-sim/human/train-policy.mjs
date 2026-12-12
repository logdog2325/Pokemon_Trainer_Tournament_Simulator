/*
 * Train the policy network (policy-net.js) on rated Showdown replays.
 * ---------------------------------------------------------------------------
 * Replays each game log turn by turn, rebuilding the board every player saw (who is on the field, HP,
 * weather/terrain, Trick Room, Tailwind, last move, Mega used), and labels each decision with the move
 * the player actually clicked. A Pokémon's options are the moves it revealed in that game.
 * Holds out 10% of replays to report top-1 accuracy vs the counting baseline (most-clicked move).
 * Optional self-play data (selfplay JSONL of {view, options, chosen}) is mixed in.
 *
 * Learning from WINNING play (WEIGHT=0 turns it off): each decision is weighted by
 *   rating  — the player's ladder rating (a 1650 player's click counts ~4x a 1200 player's), and
 *   impact  — how much the player's win chance moved over the following turns (decaying credit, LAMBDA,
 *             default 0.75), per the replay-trained value model (value-model.json): a turn-1 play that sets up
 *             a turn-3 KO gets credit too, not only the click that lands it (advantage-weighted imitation).
 *
 * Env: INIT_NET=<net.json> fine-tune instead of training from scratch · LR (default 0.05) · UNRATED (rating assumed
 *   for unrated games, e.g. Bo3 tournament replays; default 1300).
 *
 *   node champions-sim/human/train-policy.mjs <replayDir> [out=champions-sim/human/policy-net.json] [epochs=4] [selfplay.jsonl]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { PolicyNet } = require('./policy-net.js');
const { valueOf } = require('./value-model.js');
const { Dex } = require('../../pokemon-showdown/dist/sim');
const sdex = Dex.mod('championsregmd');
const WEIGHT = process.env.WEIGHT !== '0';
let VM = null; try { VM = JSON.parse(fs.readFileSync(path.join(__dirname, 'value-model.json'), 'utf8')); } catch (e) {}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

const [dir, outArg, epochsArg = '4', selfplay] = process.argv.slice(2);
if (!dir) { console.error('usage: train-policy.mjs <replayDir> [out] [epochs] [selfplay.jsonl]'); process.exit(2); }
const OUT = outArg || path.join(__dirname, 'policy-net.json');
const base = det => det.split(',')[0].replace(/-Mega(-[XYZ])?$/, '').trim();

function parse(log) {
	const lines = log.split('\n'); const slot = {}, hp = {}, last = {}, revealed = {}, mega = { p1: false, p2: false };
	let turn = 0, weather = '', terrain = '', tr = false; const tw = { p1: false, p2: false };
	const decisions = []; let snap = null; const done = new Set();
	const rating = { p1: +(process.env.UNRATED || 1300), p2: +(process.env.UNRATED || 1300) }, names = {}; let winner = null; const V = [];   // V[turn] = p1 win chance at turn start
	const seen = { p1: {}, p2: {} }; let trTurns = 0; const twTurns = { p1: 0, p2: 0 };
	const pos = () => {
		const sd = s => { const ms = Object.values(seen[s]); const unseen = Math.max(0, 4 - ms.length); const live = ms.filter(m => m.hp > 0);
			return { alive: live.length + unseen, hp: ms.reduce((a, m) => a + m.hp / 100, 0) + unseen, megaUsed: mega[s] ? 1 : 0, tw: twTurns[s],
				spe: live.length ? live.reduce((a, m) => a + m.spe, 0) / live.length : 80 }; };
		return { sides: [sd('p1'), sd('p2')], tr: trTurns, turn };
	};
	const key = s => s.slice(0, 3);              // p1a
	const side = s => s.slice(0, 2);
	const view = (k) => {
		const sd = side(k), other = sd === 'p1' ? 'p2' : 'p1', ally = sd + (k[2] === 'a' ? 'b' : 'a');
		const left = s => { const ms = Object.values(seen[s]); return ms.filter(m => m.hp > 0).length + Math.max(0, 4 - ms.length); };
		return { species: slot[k], ally: slot[ally] || '', foes: [slot[other + 'a'] || '', slot[other + 'b'] || ''], hp: hp[k] ?? 100,
			foeHp: [hp[other + 'a'] ?? 100, hp[other + 'b'] ?? 100], turn, tr, twMine: tw[sd], twFoe: tw[other], weather, terrain,
			lastMove: last[k] || '', megaUsed: mega[sd],
			foeLast: [last[other + 'a'] || '', last[other + 'b'] || ''], allyHp: slot[ally] ? (hp[ally] ?? 100) : 0, allyLast: last[ally] || '',
			left: [left(sd), left(other)] };
	};
	for (const l of lines) {
		const p = l.split('|'); const t = p[1];
		if (t === 'player' && p[3]) { names[p[2]] = p[3]; if (+p[5]) rating[p[2]] = +p[5]; }
		else if (t === 'win') winner = p[2] === names.p1 ? 'p1' : p[2] === names.p2 ? 'p2' : null;
		else if (t === 'turn') {
			turn = +p[2]; if (turn > 1) { trTurns = Math.max(0, trTurns - 1); twTurns.p1 = Math.max(0, twTurns.p1 - 1); twTurns.p2 = Math.max(0, twTurns.p2 - 1); }
			if (VM) V[turn] = valueOf(VM, pos());
			snap = {}; for (const k of Object.keys(slot)) snap[k] = view(k); done.clear();
		}
		else if (t === 'switch' || t === 'drag' || t === 'replace') {
			const k = key(p[2]); slot[k] = base(p[3]); hp[k] = parseInt(p[4]) || 0; last[k] = '';
			const nm = p[2].slice(5).trim(); const sp = sdex.species.get(p[3].split(',')[0]);
			seen[side(k)][nm] = Object.assign(seen[side(k)][nm] || { spe: sp.exists ? sp.baseStats.spe : 80 }, { hp: hp[k], slotKey: k });
		}
		else if (t === '-damage' || t === '-heal' || t === '-sethp') { const k = key(p[2]); const v = parseInt(p[3]); if (!isNaN(v)) hp[k] = /fnt/.test(p[3]) ? 0 : v;
			const m = seen[side(k)][p[2].slice(5).trim()]; if (m) m.hp = hp[k]; }
		else if (t === 'faint') { hp[key(p[2])] = 0; const m = seen[side(key(p[2]))][p[2].slice(5).trim()]; if (m) m.hp = 0; }
		else if (t === '-weather') weather = p[2] === 'none' ? '' : p[2];
		else if (t === '-fieldstart') { if (/Trick Room/.test(p[2])) { tr = true; trTurns = 5; } else if (/Terrain/.test(p[2])) terrain = p[2].replace('move: ', ''); }
		else if (t === '-fieldend') { if (/Trick Room/.test(p[2])) { tr = false; trTurns = 0; } else if (/Terrain/.test(p[2])) terrain = ''; }
		else if (t === '-sidestart' && /Tailwind/.test(p[3] || '')) { tw[p[2].slice(0, 2)] = true; twTurns[p[2].slice(0, 2)] = 4; }
		else if (t === '-sideend' && /Tailwind/.test(p[3] || '')) { tw[p[2].slice(0, 2)] = false; twTurns[p[2].slice(0, 2)] = 0; }
		else if (t === '-mega') mega[side(p[2])] = true;
		else if (t === 'move') {
			const k = key(p[2]); const mv = p[3]; const called = l.includes('[from]');
			if (!called) { const sp = side(k) + '|' + slot[k]; (revealed[sp] = revealed[sp] || new Set()).add(mv); }
			if (!called && snap && snap[k] && !done.has(k) && turn > 0) { decisions.push({ k, view: snap[k], move: mv, turn }); done.add(k); }
			if (!called) last[k] = mv;
		}
	}
	// weight = rating x impact. Impact = how much the clicker's win chance moved over the turns AFTER the click,
	// not just the next one: a turn-1 Tailwind / Trick Room / Protect read often pays off two or three turns later,
	// so every later swing is credited back to earlier turns with a decaying share (lambda per turn, GAE-style):
	//   adv(t) = sum_k lambda^k * (V[t+k+1] - V[t+k])      (the game's final result closes the chain)
	// LAMBDA=0 is the old one-turn view; a lambda near 1 credits every click with the whole rest of the game.
	const lastV = winner ? (winner === 'p1' ? 1 : 0) : null;
	const LAMBDA = process.env.LAMBDA != null ? +process.env.LAMBDA : 0.75;
	const maxT = V.length - 1;
	const weightOf = d => {
		if (!WEIGHT) return 1;
		const sd = side(d.k); const r = clamp((rating[sd] - 1100) / 300, 0.3, 2);
		let imp = 1;
		if (VM && V[d.turn] != null) {
			let adv = 0, f = 1;
			for (let t = d.turn; t <= maxT && f > 0.01; t++) {
				const cur = V[t], nxt = t + 1 <= maxT ? V[t + 1] : lastV; if (cur == null || nxt == null) break;
				adv += f * (nxt - cur); f *= LAMBDA;
			}
			adv *= sd === 'p1' ? 1 : -1; imp = clamp(Math.exp(3 * adv), 0.4, 2.5);
		}
		return r * imp;
	};
	return decisions.map(d => { const opts = [...(revealed[side(d.k) + '|' + d.view.species] || [])]; return { view: d.view, options: opts, chosen: opts.indexOf(d.move), w: weightOf(d), rating: rating[side(d.k)] }; })
		.filter(d => d.options.length >= 2 && d.chosen >= 0);
}

const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
const data = files.map(f => { try { return parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).log || ''); } catch (e) { return []; } });
// SUBSET=0.25 trains on a fixed quarter of the training replays (same held-out set) — for learning curves
const FRAC = +(process.env.SUBSET || 1), keep = i => ((i * 2654435761) % 1000) / 1000 < FRAC;
const test = data.filter((_, i) => i % 10 === 0).flat(), train = data.filter((_, i) => i % 10 !== 0 && keep(i)).flat();
if (selfplay && fs.existsSync(selfplay)) for (const l of fs.readFileSync(selfplay, 'utf8').split('\n')) if (l.trim()) train.push(JSON.parse(l));
console.log(`${files.length} replays -> ${train.length} training decisions, ${test.length} held-out`);

// counting baseline: most-clicked option for the species
const cnt = {}; for (const d of train) { const s = d.view.species; const m = d.options[d.chosen]; cnt[s] = cnt[s] || {}; cnt[s][m] = (cnt[s][m] || 0) + 1; }
const baseAcc = test.filter(d => { const c = cnt[d.view.species] || {}; let b = 0; d.options.forEach((o, i) => { if ((c[o] || 0) > (c[d.options[b]] || 0)) b = i; }); return b === d.chosen; }).length / (test.length || 1);

// INIT_NET=<net.json> fine-tunes an existing net on these replays (keeps what it learned from earlier replay sets)
const net = process.env.EVAL_NET ? PolicyNet.fromJSON(JSON.parse(fs.readFileSync(process.env.EVAL_NET, 'utf8')))
	: process.env.INIT_NET ? PolicyNet.fromJSON(JSON.parse(fs.readFileSync(process.env.INIT_NET, 'utf8'))) : new PolicyNet();
const accOn = set => set.filter(d => { const p = net.probs(d.view, d.options); return p.indexOf(Math.max(...p)) === d.chosen; }).length / (set.length || 1);
const acc = () => accOn(test);
const topTest = test.filter(d => d.rating >= 1500);     // how well it predicts the STRONG players
if (process.env.EVAL_NET) { console.log(`${process.env.EVAL_NET}: held-out top-1 ${(100 * acc()).toFixed(1)}%  on 1500+ players ${(100 * accOn(topTest)).toFixed(1)}%`); process.exit(0); }
for (let ep = 0; ep < +epochsArg; ep++) {
	for (let i = train.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [train[i], train[j]] = [train[j], train[i]]; }
	let loss = 0; const lr = +(process.env.LR || 0.05) / (1 + ep);
	const wMean = train.reduce((a, d) => a + (d.w || 1), 0) / train.length;
	for (const d of train) loss += net.train(d.view, d.options, d.chosen, lr * (d.w || 1) / wMean);
	console.log(`epoch ${ep + 1}: train loss ${(loss / train.length).toFixed(3)}  held-out top-1 ${(100 * acc()).toFixed(1)}%  on 1500+ players ${(100 * accOn(topTest)).toFixed(1)}% (n=${topTest.length})  (counting baseline ${(100 * baseAcc).toFixed(1)}%)`);
}
net.meta = { ctx: net.ctx, replays: files.length, decisions: train.length, weighted: WEIGHT, heldOutTop1: +(100 * acc()).toFixed(1), heldOutTop1Rated1500: +(100 * accOn(topTest)).toFixed(1), baselineTop1: +(100 * baseAcc).toFixed(1), builtAt: new Date().toISOString().slice(0, 10) };
fs.writeFileSync(OUT, JSON.stringify(net.toJSON()));
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
