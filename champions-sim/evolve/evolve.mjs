/*
 * Evolve teams against the real Reg M-D tournament meta (see evolve-core.js for the method).
 *
 *   node champions-sim/evolve/evolve.mjs team <paste.txt> [rounds=12] [children=24] [opponents=40] [games=4] [--lock "Heatran:move:Flash Cannon"]...
 *       improve ONE team (yours) against the top real teams; a change is kept only if it beats its parent's
 *       win rate by >= 2 points AND holds up on a re-test with twice the games (noise guard). Your stat
 *       spreads are kept (they're calculated benchmarks) unless you pass --spreads. The finalist is re-played
 *       vs the start with the search pilot on both sides (--no-confirm skips it). Paired seeds, crossover of
 *       the two best children, a search-pilot check on each kept change (--no-smart skips it), opponents
 *       weighted by real event frequency, worst matchups listed. Locks: Species:mon (frozen),
 *       Species:species (keep the Pokémon, evolve its set), Species:move:Name, Species:item / nature / spread.
 *       Spread changes are CALCULATED (benchmark.js): survive a real field threat 16/16 with the fewest points,
 *       rest to offense / Speed; new Pokémon get a calculated spread too (--no-bench turns this off).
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
	parentPort.on('message', ({ id, packed, opponents, games, seed, search }) => parentPort.postMessage({ id, wr: core.winRateVec(packed, opponents, games, seed, search) }));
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
	// per-opponent win rates; the seed for opponent k is fixed by (seed, k), so two teams evaluated with the
	// same seed face identical dice -> paired comparisons
	async function wrVec(packed, opponents, games, seed, search = false) {
		const chunks = []; const k = Math.ceil(opponents.length / N);
		for (let i = 0; i < opponents.length; i += k) chunks.push({ ops: opponents.slice(i, i + k), off: i });
		const rs = await Promise.all(chunks.map(c => evalTeam(packed, c.ops, Array.isArray(games) ? games.slice(c.off, c.off + c.ops.length) : games, seed + c.off * 97, search)));
		return rs.flat();
	}
	const wavg = (vec, w) => { let a = 0, t = 0; vec.forEach((v, i) => { a += v * (w ? w[i] : 1); t += w ? w[i] : 1; }); return t ? a / t : 0.5; };
	async function wr(packed, opponents, games, seed, search = false, w = null) { return wavg(await wrVec(packed, opponents, games, seed, search), w); }
	const metaTeams = Object.entries(META).map(([name, p]) => ({ name, team: core.fromPaste(autospread(p)) })).filter(x => core.valid(x.team));
	const log = []; const say = s => { console.log(s); log.push(s); };
	const t0 = Date.now();

	if (mode === 'team') {
		// Improvements over plain hill-climbing (see STATUS.md, step 6):
		//  - PAIRED: parent and every child play the same opponents with the same dice each round
		//  - CROSSOVER: the two best children that changed different Pokémon are merged and tested too
		//  - TWO-STAGE: rules-bot screen for everything, then the finalist must not lose ground with the
		//    SEARCH pilot (which values Protect / switching / reads) before it is kept
		//  - FIELD-WEIGHTED: each archetype counts by how often it shows up at real events
		// opponents: 'all' (default) = every real archetype, games per archetype scaled to how often it shows
		// up (6 common / 4 mid / 2 rare at games=4); a number = the top N with a flat games count
		const [, file, roundsA = '12', childA = '24', oppA = 'all', gamesA = '4'] = args;
		const smart = !args.includes('--no-smart');
		const field = oppA === 'all' ? metaTeams : metaTeams.slice(0, +oppA);
		const opponents = field.map(x => core.pack(x.team));
		const W = field.map(x => core.archetypeWeight(x.name, w.RESULTS));
		const tier = W.map(x => oppA !== 'all' ? +gamesA : Math.max(2, Math.round((x >= 50 ? 6 : x >= 12 ? 4 : 2) * +gamesA / 4)));
		const G = tier, G2 = tier.map(g => g * 2);
		const top16 = W.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, 16).map(x => x[1]);   // most-faced archetypes
		// benchmark threats = every Pokémon in the field, weighted by how often its team shows up
		const threats = args.includes('--no-bench') ? null : field.flatMap((x, i) => x.team.map(mon => ({ mon, w: W[i] })));
		let best = { team: core.fromPaste(fs.readFileSync(file, 'utf8')), changes: [] };
		if (!core.valid(best.team)) { console.error('your team does not validate'); process.exit(1); }
		const start = best.team;
		best.wr = await wr(core.pack(best.team), opponents, G2, 1, false, W);
		say(`# Evolving ${path.basename(file)} vs ${oppA === 'all' ? 'all' : 'the top'} ${opponents.length} real Reg M-D archetypes (weighted by how often they show up; ${G.reduce((a, b) => a + b, 0)} games per candidate)\nstart: ${(100 * best.wr).toFixed(1)}%  (locks: ${locks.map(l => `${l.species} ${l.slot} ${l.value || ''}`).join(', ') || 'none'}; spreads ${threats ? 'change only to calculated benchmarks' : keepSpreads ? 'kept as calculated' : 'mutable'}; ${smart ? 'search-pilot check each round' : 'rules bot only'})`);
		for (let r = 1; r <= +roundsA; r++) {
			const seedR = 100 + r * 10;
			const kids = [];
			for (let c = 0; c < +childA; c++) { const m = core.mutate(best.team, db, rng, locks, { keepSpreads, threats }); if (m && core.valid(m.team) && core.coherent(m.team)) kids.push(m); }
			const pv = await wrVec(core.pack(best.team), opponents, G, seedR);
			const pw = wavg(pv, W);
			for (const k of kids) k.d = wavg(await wrVec(core.pack(k.team), opponents, G, seedR), W) - pw;     // paired difference
			kids.sort((a, b) => b.d - a.d);
			const x = kids.length >= 2 && kids[0].d > 0 && kids[1].d > 0 ? core.crossover(best.team, kids[0], kids[1]) : null;
			if (x && core.valid(x.team) && core.coherent(x.team)) { x.d = wavg(await wrVec(core.pack(x.team), opponents, G, seedR), W) - pw; kids.push(x); kids.sort((a, b) => b.d - a.d); }
			let took = null, note = '';
			for (const k of kids.slice(0, 3)) {
				if (k.d < 0.02) break;
				// re-test, still paired, on fresh dice with twice the games
				const re = await wr(core.pack(k.team), opponents, G2, 5000 + r, false, W) - await wr(core.pack(best.team), opponents, G2, 5000 + r, false, W);
				if (re < 0.01) { note = ` (${k.change} faded on re-test)`; continue; }
				if (smart) {
					// stage 2: the smarter pilot on the 16 most common archetypes — reject rules-bot artifacts
					const ops = top16.map(i => opponents[i]), ws = top16.map(i => W[i]);
					const sd = await wr(core.pack(k.team), ops, 2, 9000 + r, true, ws) - await wr(core.pack(best.team), ops, 2, 9000 + r, true, ws);
					if (sd < -0.05) { note = ` (${k.change} rejected: ${(100 * sd).toFixed(0)} pts with the search pilot)`; continue; }
					k.sd = sd;
				}
				took = Object.assign(k, { re }); break;
			}
			if (took) {
				best = { team: took.team, wr: best.wr + (took.d + 2 * took.re) / 3, changes: best.changes.concat([`round ${r}: ${took.change}`]) };
				say(`round ${r}: ✅ ${took.change}  → ${(100 * best.wr).toFixed(1)}%  (paired +${(100 * took.d).toFixed(1)}, re-test +${(100 * took.re).toFixed(1)}${took.sd != null ? `, search pilot ${took.sd >= 0 ? '+' : ''}${(100 * took.sd).toFixed(1)}` : ''})`);
			} else say(`round ${r}: no change beat ${(100 * best.wr).toFixed(1)}% (best try: ${kids[0] ? kids[0].change + ' ' + (kids[0].d >= 0 ? '+' : '') + (100 * kids[0].d).toFixed(1) + ' pts' : '-'})${note}`);
		}
		say(`\nfinal: ${(100 * best.wr).toFixed(1)}%  (${Math.round((Date.now() - t0) / 1000)}s)`);
		// tournaments are lost to auto-losses: list the worst matchups of the final team
		const fv = await wrVec(core.pack(best.team), opponents, G2, 7777);
		const worst = field.map((x, i) => ({ name: x.name, wr: fv[i], w: W[i] })).sort((a, b) => a.wr - b.wr).slice(0, 6);
		say(`worst matchups: ${worst.map(m => `${m.name} ${(100 * m.wr).toFixed(0)}% (seen on ${m.w} teams)`).join(' · ')}`);
		if (confirm && best.changes.length) {
			// re-play start vs final with the SEARCH pilot on both sides (weighs Protect / reads) on the top 20
			const ops = opponents.slice(0, 20), ws = W.slice(0, 20);
			const [ws0, wf] = [await wr(core.pack(start), ops, 4, 777, true, ws), await wr(core.pack(best.team), ops, 4, 777, true, ws)];
			say(`confirm (search pilot both sides, top ${ops.length} × 4 games): start ${(100 * ws0).toFixed(1)}% → final ${(100 * wf).toFixed(1)}%  ${wf > ws0 + 0.02 ? '✅ holds up' : wf >= ws0 - 0.02 ? '≈ no clear gain with a smarter pilot' : '⚠ worse with a smarter pilot — rules-bot artifact'}`);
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
