/*
 * Evolve teams against the real Reg M-D tournament meta (see evolve-core.js for the method).
 *
 *   node champions-sim/evolve/evolve.mjs team <paste.txt> [rounds=12] [children=24] [opponents=40] [games=4] [--lock "Heatran:move:Flash Cannon"]...
 *       improve ONE team (yours) against the top real teams; a change is kept only if it beats its parent's
 *       win rate by >= 2 points AND holds up on a re-test with twice the games (noise guard). Your stat
 *       spreads are kept (they're calculated benchmarks) unless you pass --spreads. The finalist is re-played
 *       vs the start with the search pilot on both sides (--no-confirm skips it).
 *   node champions-sim/evolve/evolve.mjs meta [rounds=15] [children=24] [pop=40] [games=4]
 *       the Wisp-style open evolution: the population IS the meta; a mutant joins if it beats the
 *       current meta >= 52%, the weakest team leaves, and the meta re-ranks every round.
 * Runs games on all CPU cores (worker threads). Writes a markdown report next to the paste / in --out.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const core = require('./evolve-core.js');

if (!isMainThread) {
	parentPort.on('message', ({ id, packed, opponents, games, seed, search }) => parentPort.postMessage({ id, wr: search ? core.winRateSearch(packed, opponents, games, seed) : core.winRate(packed, opponents, games, seed) }));
} else {
	const args = process.argv.slice(2);
	const locks = []; const outIdx = args.indexOf('--out'); const OUT = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
	for (let i = args.indexOf('--lock'); i >= 0; i = args.indexOf('--lock')) { const [species, slot, value] = args.splice(i, 2)[1].split(':'); locks.push({ species, slot, value }); }
	const spreadsIdx = args.indexOf('--spreads'); const keepSpreads = spreadsIdx < 0; if (spreadsIdx >= 0) args.splice(spreadsIdx, 1);
	const confIdx = args.indexOf('--no-confirm'); const confirm = confIdx < 0; if (confIdx >= 0) args.splice(confIdx, 1);
	const mode = args[0];
	const { META } = await import('../meta-teams.mjs');
	const { autospread } = await import('../autospread.mjs');
	const w = {}; new Function('window', fs.readFileSync(path.join(__dirname, '..', '..', 'champions-team-building', 'app', 'results-data.js'), 'utf8'))(w);
	const db = core.buildDB(w.RESULTS);
	const rng = core.mulberry(+(process.env.SEED || 12345));

	// worker pool
	const N = Math.max(1, os.cpus().length); const workers = []; const pend = new Map(); let nextId = 0; const queue = [];
	for (let i = 0; i < N; i++) { const wk = new Worker(fileURLToPath(import.meta.url)); wk.busy = false; wk.on('message', m => { wk.busy = false; pend.get(m.id)(m.wr); pend.delete(m.id); pump(); }); workers.push(wk); }
	function pump() { for (const wk of workers) { if (wk.busy || !queue.length) continue; const job = queue.shift(); wk.busy = true; wk.postMessage(job); } }
	const evalTeam = (packed, opponents, games, seed, search) => new Promise(res => { const id = nextId++; pend.set(id, res); queue.push({ id, packed, opponents, games, seed, search }); pump(); });
	// split a big evaluation across workers: chunk the opponent list
	async function wr(packed, opponents, games, seed, search = false) {
		const chunks = []; const k = Math.ceil(opponents.length / N);
		for (let i = 0; i < opponents.length; i += k) chunks.push(opponents.slice(i, i + k));
		const rs = await Promise.all(chunks.map((c, j) => evalTeam(packed, c, games, seed + j * 1000, search)));
		return rs.reduce((a, r, j) => a + r * chunks[j].length, 0) / opponents.length;
	}
	const metaTeams = Object.entries(META).map(([name, p]) => ({ name, team: core.fromPaste(autospread(p)) })).filter(x => core.valid(x.team));
	const log = []; const say = s => { console.log(s); log.push(s); };
	const t0 = Date.now();

	if (mode === 'team') {
		const [, file, roundsA = '12', childA = '24', oppA = '40', gamesA = '4'] = args;
		const opponents = metaTeams.slice(0, +oppA).map(x => core.pack(x.team));
		let best = { team: core.fromPaste(fs.readFileSync(file, 'utf8')), changes: [] };
		if (!core.valid(best.team)) { console.error('your team does not validate'); process.exit(1); }
		best.wr = await wr(core.pack(best.team), opponents, +gamesA * 2, 1);
		const start = best.team;
		say(`# Evolving ${path.basename(file)} vs the top ${opponents.length} real Reg M-D teams\nstart: ${(100 * best.wr).toFixed(1)}%  (locks: ${locks.map(l => `${l.species} ${l.slot} ${l.value || ''}`).join(', ') || 'none'}; spreads ${keepSpreads ? 'kept as calculated' : 'mutable'})`);
		for (let r = 1; r <= +roundsA; r++) {
			const kids = [];
			for (let c = 0; c < +childA; c++) { const m = core.mutate(best.team, db, rng, locks, { keepSpreads }); if (m && core.valid(m.team) && core.coherent(m.team)) kids.push(m); }
			const scored = await Promise.all(kids.map(async k => Object.assign(k, { wr: await wr(core.pack(k.team), opponents, +gamesA, 100 + r * 10) })));
			scored.sort((a, b) => b.wr - a.wr);
			let took = null;
			for (const k of scored.slice(0, 3)) {               // re-test the top 3 with more games; keep the first that holds up
				if (k.wr < best.wr + 0.02) break;
				const re = await wr(core.pack(k.team), opponents, +gamesA * 2, 5000 + r);
				if (re >= best.wr + 0.01) { took = Object.assign(k, { wr: (k.wr + 2 * re) / 3 }); break; }
			}
			if (took) { best = { team: took.team, wr: took.wr, changes: best.changes.concat([`round ${r}: ${took.change}`]) }; say(`round ${r}: ✅ ${took.change}  → ${(100 * best.wr).toFixed(1)}%`); }
			else say(`round ${r}: no change beat ${(100 * best.wr).toFixed(1)}% (best try: ${scored[0] ? scored[0].change + ' ' + (100 * scored[0].wr).toFixed(1) + '%' : '-'})`);
		}
		say(`\nfinal: ${(100 * best.wr).toFixed(1)}%  (${Math.round((Date.now() - t0) / 1000)}s)`);
		if (confirm && best.changes.length) {
			// re-play start vs final with the SEARCH pilot on both sides (weighs Protect / reads) on the top 20
			const ops = opponents.slice(0, 20);
			const [ws, wf] = [await wr(core.pack(start), ops, 4, 777, true), await wr(core.pack(best.team), ops, 4, 777, true)];
			say(`confirm (search pilot both sides, top ${ops.length} × 4 games): start ${(100 * ws).toFixed(1)}% → final ${(100 * wf).toFixed(1)}%  ${wf > ws + 0.02 ? '✅ holds up' : wf >= ws - 0.02 ? '≈ no clear gain with a smarter pilot' : '⚠ worse with a smarter pilot — rules-bot artifact'}`);
		}
		say(`\n\`\`\`\n${core.toPaste(best.team)}\`\`\``);
		fs.writeFileSync(OUT || file.replace(/\.txt$/, '') + '-evolved.md', log.join('\n') + '\n');
	} else {
		const [, roundsA = '15', childA = '24', popA = '40', gamesA = '4'] = args;
		let pop = metaTeams.slice(0, +popA).map(x => ({ name: x.name, team: x.team, origin: x.name, changes: [] }));
		const fitAll = async (sample) => { const ops = sample.map(x => core.pack(x.team)); for (const x of pop) x.fit = await wr(core.pack(x.team), ops, +gamesA, 7); };
		await fitAll(pop.slice(0, 16));
		say(`# Open evolution of the Reg M-D tournament meta\npopulation ${pop.length} real teams; ${childA} mutants per round; join at >= 52% vs the meta`);
		for (let r = 1; r <= +roundsA; r++) {
			const sample = pop.slice().sort(() => rng() - 0.5).slice(0, 16); const ops = sample.map(x => core.pack(x.team));
			const parents = pop.slice().sort((a, b) => b.fit - a.fit).slice(0, Math.max(4, Math.floor(pop.length / 2)));
			const kids = [];
			for (let c = 0; c < +childA; c++) { const p = parents[Math.floor(rng() * parents.length)]; const m = core.mutate(p.team, db, rng); if (m && core.valid(m.team) && core.coherent(m.team)) kids.push({ name: p.origin + ' *', team: m.team, origin: p.origin, changes: p.changes.concat([`r${r}: ${m.change}`]) }); }
			for (const k of kids) k.fit = await wr(core.pack(k.team), ops, +gamesA, 300 + r);
			const joined = kids.filter(k => k.fit >= 0.52).sort((a, b) => b.fit - a.fit).slice(0, 6);
			pop = pop.concat(joined); await fitAll(sample);
			pop.sort((a, b) => b.fit - a.fit); pop = pop.slice(0, +popA);
			say(`round ${r}: ${joined.length} joined (${joined.map(j => j.changes[j.changes.length - 1].replace(/^r\d+: /, '') + ' ' + (100 * j.fit).toFixed(0) + '%').join('; ') || '—'})`);
		}
		const untouched = pop.filter(x => !x.changes.length).length;
		say(`\n${untouched}/${pop.length} teams are still exactly as a human brought them. Top 8 of the evolved meta:`);
		for (const x of pop.slice(0, 8)) say(`\n## ${(100 * x.fit).toFixed(0)}% — from ${x.origin}${x.changes.length ? ' (' + x.changes.join(', ') + ')' : ' (unchanged)'}\n\`\`\`\n${core.toPaste(x.team)}\`\`\``);
		fs.writeFileSync(OUT || path.join(__dirname, 'evolved-meta.md'), log.join('\n') + '\n');
		say(`(${Math.round((Date.now() - t0) / 1000)}s)`);
	}
	for (const wk of workers) wk.terminate();
}
