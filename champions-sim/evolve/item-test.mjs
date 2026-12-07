/*
 * Head-to-head item test: the same team with ONE Pokémon's item swapped through a list, everything else
 * identical. Choice items / Assault Vest repair the set (Protect / status -> the species' most-used real
 * attacks). Scored by the fast bot vs every archetype (paired dice, usage-weighted) and by the smart (search)
 * bot vs the 24 most-faced archetypes, in the chosen format.
 *   node champions-sim/evolve/item-test.mjs <paste.txt> <Species> "Item A" "Item B=Move1/Move2/Move3/Move4" ... [--format bo3|ladder]
 *   "Item=moves" sets that exact moveset (no auto-repair); a plain item keeps the current moves (repaired for
 *   Choice / Assault Vest).
 */
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url'; import { createRequire } from 'module';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const core = require('./evolve-core.js');
if (!isMainThread) {
	const { packed, opponents, games, seed, search } = workerData;
	parentPort.postMessage(search ? core.winRateSearch(packed, opponents, games, seed) : core.winRateVec(packed, opponents, games, seed));
} else {
	const args = process.argv.slice(2); const fi = args.indexOf('--format'); const FMT = fi >= 0 ? args.splice(fi, 2)[1] : 'bo3';
	const gi = args.indexOf('--smart-games'); const SG = gi >= 0 ? +args.splice(gi, 2)[1] : 2;
	const so = args.indexOf('--smart-only'); const SMART_ONLY = so >= 0; if (so >= 0) args.splice(so, 1);
	process.env.EVO_MODE = FMT;
	const [file, species, ...items] = args;
	const { META } = await import('../meta-teams.mjs'); const { autospread } = await import('../autospread.mjs');
	const w = {}; new Function('window', fs.readFileSync(path.join(__dirname, '..', '..', 'champions-team-building', 'app', 'results-data.js'), 'utf8'))(w);
	const db = core.buildDB(w.RESULTS);
	const field = (FMT === 'ladder' ? core.ladderField().map(x => ({ name: x.name, p: x.paste, w: x.w })) : Object.entries(META).map(([name, p]) => ({ name, p })))
		.map(x => { try { const t = core.fromPaste(autospread(x.p)); return core.valid(t) ? { name: x.name, team: t, w: x.w != null ? x.w : core.archetypeWeight(x.name, w.RESULTS) } : null; } catch (e) { return null; } }).filter(Boolean);
	const W = field.map(x => x.w), ops = field.map(x => core.spreadVariants(x.team));
	const G = W.map(x => x >= 50 ? 6 : x >= 12 ? 4 : 2);
	const top = W.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, 24).map(x => x[1]);
	const N = os.cpus().length;
	const par = (packed, list, games, seed, search) => {
		const k = Math.ceil(list.length / N); const chunks = []; for (let i = 0; i < list.length; i += k) chunks.push({ o: list.slice(i, i + k), off: i });
		return Promise.all(chunks.map(c => new Promise((res, rej) => { const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { packed, opponents: c.o, games: Array.isArray(games) ? games.slice(c.off, c.off + c.o.length) : games, seed: seed + c.off * 97, search } }); wk.on('message', res); wk.on('error', rej); })))
			.then(rs => search ? rs.reduce((a, r, j) => a + r * chunks[j].o.length, 0) / list.length : rs.flat());
	};
	const base = core.fromPaste(fs.readFileSync(file, 'utf8'));
	const i = base.findIndex(m => m.species.replace(/-.*$/, '') === species); if (i < 0) { console.error('species not on team'); process.exit(1); }
	console.log(`# ${species} item test (${FMT === 'bo3' ? 'tournament best of 3' : FMT}) — everything else identical`);
	for (const spec of items) {
		const [item, mv] = spec.split('=');
		const t = base.map(m => Object.assign({}, m, { moves: m.moves.slice() }));
		t[i].item = item; if (mv) t[i].moves = mv.split('/').map(x => x.trim()); else core.repair(t[i], db);
		if (t.some((m, j) => j !== i && m.item === item)) { console.log(`${item}: skipped (Item Clause — a teammate holds it)`); continue; }
		if (!core.valid(t)) { console.log(`${item}: not legal on this team`); continue; }
		let fastTxt = '';
		if (!SMART_ONLY) { const v = await par(core.pack(t), ops, G, 4242, false); let a = 0, tt = 0; v.forEach((x, k) => { a += x * W[k]; tt += W[k]; }); fastTxt = `fast bot ${(100 * a / tt).toFixed(1)}%   `; }
		const sm = await par(core.pack(t), top.map(k => [].concat(ops[k])[0]), SG, 9100, true);
		console.log(`${spec.split('=')[0].padEnd(14)} ${fastTxt}smart bot ${(100 * sm).toFixed(1)}% (${top.length * SG} games)   moves: ${t[i].moves.join(' / ')}`);
	}
}
