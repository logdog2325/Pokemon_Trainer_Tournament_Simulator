/*
 * Train the policy network (policy-net.js) on rated Showdown replays.
 * ---------------------------------------------------------------------------
 * Replays each game log turn by turn, rebuilding the board every player saw (who is on the field, HP,
 * weather/terrain, Trick Room, Tailwind, last move, Mega used), and labels each decision with the move
 * the player actually clicked. A Pokémon's options are the moves it revealed in that game.
 * Holds out 10% of replays to report top-1 accuracy vs the counting baseline (most-clicked move).
 * Optional self-play data (selfplay JSONL of {view, options, chosen}) is mixed in.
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

const [dir, outArg, epochsArg = '4', selfplay] = process.argv.slice(2);
if (!dir) { console.error('usage: train-policy.mjs <replayDir> [out] [epochs] [selfplay.jsonl]'); process.exit(2); }
const OUT = outArg || path.join(__dirname, 'policy-net.json');
const base = det => det.split(',')[0].replace(/-Mega(-[XYZ])?$/, '').trim();

function parse(log) {
	const lines = log.split('\n'); const slot = {}, hp = {}, last = {}, revealed = {}, mega = { p1: false, p2: false };
	let turn = 0, weather = '', terrain = '', tr = false; const tw = { p1: false, p2: false };
	const decisions = []; let snap = null; const done = new Set();
	const key = s => s.slice(0, 3);              // p1a
	const side = s => s.slice(0, 2);
	const view = (k) => {
		const sd = side(k), other = sd === 'p1' ? 'p2' : 'p1', ally = sd + (k[2] === 'a' ? 'b' : 'a');
		return { species: slot[k], ally: slot[ally] || '', foes: [slot[other + 'a'] || '', slot[other + 'b'] || ''], hp: hp[k] ?? 100,
			foeHp: [hp[other + 'a'] ?? 100, hp[other + 'b'] ?? 100], turn, tr, twMine: tw[sd], twFoe: tw[other], weather, terrain,
			lastMove: last[k] || '', megaUsed: mega[sd] };
	};
	for (const l of lines) {
		const p = l.split('|'); const t = p[1];
		if (t === 'turn') { turn = +p[2]; snap = {}; for (const k of Object.keys(slot)) snap[k] = view(k); done.clear(); }
		else if (t === 'switch' || t === 'drag' || t === 'replace') { const k = key(p[2]); slot[k] = base(p[3]); hp[k] = parseInt(p[4]) || 0; last[k] = ''; }
		else if (t === '-damage' || t === '-heal' || t === '-sethp') { const k = key(p[2]); const v = parseInt(p[3]); if (!isNaN(v)) hp[k] = /fnt/.test(p[3]) ? 0 : v; }
		else if (t === 'faint') hp[key(p[2])] = 0;
		else if (t === '-weather') weather = p[2] === 'none' ? '' : p[2];
		else if (t === '-fieldstart') { if (/Trick Room/.test(p[2])) tr = true; else if (/Terrain/.test(p[2])) terrain = p[2].replace('move: ', ''); }
		else if (t === '-fieldend') { if (/Trick Room/.test(p[2])) tr = false; else if (/Terrain/.test(p[2])) terrain = ''; }
		else if (t === '-sidestart' && /Tailwind/.test(p[3] || '')) tw[p[2].slice(0, 2)] = true;
		else if (t === '-sideend' && /Tailwind/.test(p[3] || '')) tw[p[2].slice(0, 2)] = false;
		else if (t === '-mega') mega[side(p[2])] = true;
		else if (t === 'move') {
			const k = key(p[2]); const mv = p[3]; const called = l.includes('[from]');
			if (!called) { const sp = side(k) + '|' + slot[k]; (revealed[sp] = revealed[sp] || new Set()).add(mv); }
			if (!called && snap && snap[k] && !done.has(k) && turn > 0) { decisions.push({ k, view: snap[k], move: mv }); done.add(k); }
			if (!called) last[k] = mv;
		}
	}
	return decisions.map(d => { const opts = [...(revealed[side(d.k) + '|' + d.view.species] || [])]; return { view: d.view, options: opts, chosen: opts.indexOf(d.move) }; })
		.filter(d => d.options.length >= 2 && d.chosen >= 0);
}

const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
const data = files.map(f => { try { return parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).log || ''); } catch (e) { return []; } });
const test = data.filter((_, i) => i % 10 === 0).flat(), train = data.filter((_, i) => i % 10 !== 0).flat();
if (selfplay && fs.existsSync(selfplay)) for (const l of fs.readFileSync(selfplay, 'utf8').split('\n')) if (l.trim()) train.push(JSON.parse(l));
console.log(`${files.length} replays -> ${train.length} training decisions, ${test.length} held-out`);

// counting baseline: most-clicked option for the species
const cnt = {}; for (const d of train) { const s = d.view.species; const m = d.options[d.chosen]; cnt[s] = cnt[s] || {}; cnt[s][m] = (cnt[s][m] || 0) + 1; }
const baseAcc = test.filter(d => { const c = cnt[d.view.species] || {}; let b = 0; d.options.forEach((o, i) => { if ((c[o] || 0) > (c[d.options[b]] || 0)) b = i; }); return b === d.chosen; }).length / (test.length || 1);

const net = new PolicyNet();
const acc = () => test.filter(d => { const p = net.probs(d.view, d.options); return p.indexOf(Math.max(...p)) === d.chosen; }).length / (test.length || 1);
for (let ep = 0; ep < +epochsArg; ep++) {
	for (let i = train.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [train[i], train[j]] = [train[j], train[i]]; }
	let loss = 0; const lr = 0.05 / (1 + ep);
	for (const d of train) loss += net.train(d.view, d.options, d.chosen, lr);
	console.log(`epoch ${ep + 1}: train loss ${(loss / train.length).toFixed(3)}  held-out top-1 ${(100 * acc()).toFixed(1)}%  (counting baseline ${(100 * baseAcc).toFixed(1)}%)`);
}
net.meta = { replays: files.length, decisions: train.length, heldOutTop1: +(100 * acc()).toFixed(1), baselineTop1: +(100 * baseAcc).toFixed(1), builtAt: new Date().toISOString().slice(0, 10) };
fs.writeFileSync(OUT, JSON.stringify(net.toJSON()));
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
