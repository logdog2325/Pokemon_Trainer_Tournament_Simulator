/*
 * Distillation: teach the FAST rules bot (the GA's screening pilot, and the bot that plays the imagined turns
 * inside the search) to choose like the SLOW search does.
 *
 *   node champions-sim/distill.mjs gen  <out.jsonl> [games=160]   record positions + the search's choice there
 *   node champions-sim/distill.mjs tune <data.jsonl> [out=champions-sim/human/bot-weights.json]
 *
 * gen: rules-bot games on real meta teams (all CPU cores); at ~1/3 of move decisions the search (with the
 *   current policy net) is asked what it would play. Positions are stored compactly as (teams, seed, the
 *   choice history) and rebuilt by replaying — the engine is deterministic for a seed.
 * tune: coordinate search over GameplanBot's scoring weights (DEFAULT_W) to maximise per-Pokémon agreement
 *   with the search, on 80% of positions; agreement on the held-out 20% is reported. Gate the result with
 *   bot-ab.mjs before trusting it.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { newBattle, policyChoice, pending, submit, pack, Battle } = require('./search/sync-battle.js');
const { META } = await import('./meta-teams.mjs');
const names = Object.keys(META);

const slotKey = s => s.trim().replace(/\s+mega$/, '');
const slots = c => (c || '').split(',').map(slotKey);

function genGames(jobs) {
	const { searchTurn } = require('./search/search.js');
	const { PolicyNet } = require('./human/policy-net.js');
	let net = null; try { net = PolicyNet.fromJSON(require('./human/policy-net.json')); } catch (e) {}
	const out = [];
	for (const j of jobs) {
		const b = newBattle(pack(META[j.a]), pack(META[j.b]), j.seed); const hist = []; let guard = 0; let r = j.seed[0] * 9301 % 233280;
		const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
		while (!b.ended && guard++ < 300) {
			const p = pending(b); if (!p.length) break;
			for (const s of p) {
				const req = s.activeRequest;
				if (req.active && !req.forceSwitch && !req.teamPreview && rnd() < 0.35) {
					try {
						const sr = searchTurn(b, s.id, Object.assign(net ? { net } : {}, { k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3 }));
						if (sr && sr.best && sr.best.choice) out.push({ a: j.a, b: j.b, seed: j.seed, hist: hist.slice(), side: s.id, search: sr.best.choice });
					} catch (e) {}
				}
			}
			const picks = p.map(s => [s.id, policyChoice(b, s.id)]);
			hist.push(picks);
			for (const [id, c] of picks) submit(b, id, c);
		}
	}
	return out;
}
// rebuild the battle at a recorded decision point
function rebuild(rec) {
	const b = newBattle(pack(META[rec.a]), pack(META[rec.b]), rec.seed);
	for (const picks of rec.hist) for (const [id, c] of picks) submit(b, id, c);
	return b;
}

if (!isMainThread) {
	parentPort.postMessage(genGames(workerData.jobs));
} else {
	const [cmd, file, arg] = process.argv.slice(2);
	if (cmd === 'gen') {
		const games = +(arg || 160); const N = Math.max(1, os.cpus().length); const t0 = Date.now();
		const jobs = Array.from({ length: games }, (_, g) => ({ a: names[(g * 13) % names.length], b: names[(g * 29 + 7) % names.length], seed: [g + 101, 3, 5, 7] }));
		const outs = await Promise.all(Array.from({ length: N }, (_, k) => new Promise((res, rej) => {
			const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: jobs.filter((_, i) => i % N === k) }, argv: ['worker'] });
			w.on('message', res); w.on('error', rej);
		})));
		const recs = outs.flat();
		fs.writeFileSync(file, recs.map(r => JSON.stringify(r)).join('\n') + '\n');
		console.log(`${games} games -> ${recs.length} positions with the search's choice (${Math.round((Date.now() - t0) / 1000)}s) -> ${file}`);
	} else if (cmd === 'tune') {
		const { DEFAULT_W } = require('./gameplan-bot.js');
		const recs = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
		// rebuild every position once, keep it serialized; each evaluation deserializes a fresh copy
		const pos = recs.map(r => { try { const b = rebuild(r); return { json: b.toJSON(), side: r.side, target: slots(r.search) }; } catch (e) { return null; } }).filter(Boolean);
		const train = pos.filter((_, i) => i % 5 !== 0), test = pos.filter((_, i) => i % 5 === 0);
		let evalN = 0;
		const agree = (W, set) => {
			evalN++; let hit = 0, tot = 0; const cfg = { weights: W, untuned: true, _n: evalN };
			for (const p of set) {
				let b; try { b = Battle.fromJSON(p.json); } catch (e) { continue; }
				const mine = slots(policyChoice(b, p.side, cfg));
				p.target.forEach((t, i) => { if (t === 'pass') return; tot++; if (mine[i] === t) hit++; });
			}
			return tot ? hit / tot : 0;
		};
		let W = Object.assign({}, DEFAULT_W);
		let best = agree(W, train);
		console.log(`${pos.length} positions (${train.length} train / ${test.length} held out). Default weights agree with the search on ${(100 * best).toFixed(1)}% (held-out ${(100 * agree(W, test)).toFixed(1)}%)`);
		for (let sweep = 1; sweep <= 2; sweep++) {
			for (const k of Object.keys(DEFAULT_W)) {
				for (const m of [0.5, 0.75, 1.25, 1.5, 2]) {
					const T = Object.assign({}, W, { [k]: W[k] ? +(W[k] * m).toFixed(3) : +(0.5 * m).toFixed(3) });   // weights at 0 (off) try 0.25..1
					const a = agree(T, train);
					if (a > best + 0.002) { best = a; W = T; console.log(`  sweep ${sweep}: ${k} -> ${W[k]}  agreement ${(100 * a).toFixed(1)}%`); }
				}
			}
		}
		const held = agree(W, test);
		const out = arg || path.join(__dirname, 'human', 'bot-weights.candidate.json');
		fs.writeFileSync(out, JSON.stringify(W, null, 1));
		console.log(`tuned: train ${(100 * best).toFixed(1)}%, held-out ${(100 * held).toFixed(1)}% agreement with the search -> ${out}`);
	} else console.error('usage: distill.mjs gen <out.jsonl> [games] | tune <data.jsonl> [out]');
}
