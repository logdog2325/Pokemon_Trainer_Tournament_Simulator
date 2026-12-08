/*
 * Evolve teams against the real Reg M-D tournament meta (see evolve-core.js for the method).
 *
 *   node champions-sim/evolve/evolve.mjs team <paste.txt> [rounds=12] [children=24] [opponents=all] [games=4] [--format bo3|ladder] [--lock "Heatran:move:Flash Cannon"]...
 *       improve ONE team (yours) against the top real teams; a change is kept only if it beats its parent's
 *       win rate by >= 2 points AND holds up on a re-test with twice the games (noise guard). Your stat
 *       spreads are kept (they're calculated benchmarks) unless you pass --spreads. The finalist is re-played
 *       vs the start with the search pilot on both sides (--no-confirm skips it). The fast rules bot only
 *       SHORTLISTS: every kept change must also not lose with the search bot piloting both sides (paired games vs
 *       the 24 most-faced archetypes) — the smart bot decides. Paired seeds, crossover of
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
	parentPort.on('message', ({ id, packed, opponents, games, seed, search, raw }) => parentPort.postMessage({ id, wr: raw ? core.winRateGames(packed, opponents, games, seed, search) : core.winRateVec(packed, opponents, games, seed, search) }));
} else {
	const args = process.argv.slice(2);
	const locks = []; const outIdx = args.indexOf('--out'); const OUT = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
	for (let i = args.indexOf('--lock'); i >= 0; i = args.indexOf('--lock')) { const [species, slot, value] = args.splice(i, 2)[1].split(':'); locks.push({ species, slot, value }); }
	const spreadsIdx = args.indexOf('--spreads'); const keepSpreads = spreadsIdx < 0; if (spreadsIdx >= 0) args.splice(spreadsIdx, 1);
	const confIdx = args.indexOf('--no-confirm'); const confirm = confIdx < 0; if (confIdx >= 0) args.splice(confIdx, 1);
	// --format bo3 (DEFAULT: tournament play — open team sheets, best-of-3 series, Limitless field) | ladder
	// (Showdown ladder — closed sheets, Bo1, field = real ladder teams from replays, bots only know revealed
	// moves). 'ots' (open sheets Bo1) isn't a real format; it stays only as a fast internal approximation.
	const fi = args.indexOf('--format'); const FORMAT_MODE = fi >= 0 ? args.splice(fi, 2)[1] : 'bo3';
	process.env.EVO_MODE = FORMAT_MODE;          // workers inherit it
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
	const evalTeam = (packed, opponents, games, seed, search, raw) => new Promise(res => { const id = nextId++; pend.set(id, res); queue.push({ id, packed, opponents, games, seed, search, raw }); pump(); });
	// split a big evaluation across workers: chunk the opponent list
	// per-opponent win rates; the seed for opponent k is fixed by (seed, k), so two teams evaluated with the
	// same seed face identical dice -> paired comparisons
	async function wrVec(packed, opponents, games, seed, search = false) {
		const chunks = []; const k = Math.ceil(opponents.length / N);
		for (let i = 0; i < opponents.length; i += k) chunks.push({ ops: opponents.slice(i, i + k), off: i });
		const rs = await Promise.all(chunks.map(c => evalTeam(packed, c.ops, Array.isArray(games) ? games.slice(c.off, c.off + c.ops.length) : games, seed + c.off * 97, search)));
		return rs.flat();
	}
	// per-game results, for significance tests on paired differences
	async function wrGames(packed, opponents, games, seed) {
		const chunks = []; const k = Math.ceil(opponents.length / N);
		for (let i = 0; i < opponents.length; i += k) chunks.push({ ops: opponents.slice(i, i + k), off: i });
		const rs = await Promise.all(chunks.map(c => evalTeam(packed, c.ops, Array.isArray(games) ? games.slice(c.off, c.off + c.ops.length) : games, seed + c.off * 97, false, true)));
		return rs.flat();
	}
	// weighted mean paired difference (kid - parent) and its standard error. Auto-loss penalty: Swiss runs end
	// on auto-losses, so a change that drags common matchups further below 30% pays half of that extra loss
	const AUTOLOSS = process.argv.includes('--no-autoloss') ? 0 : 0.5;
	const lossTerm = (vs, w) => { let a = 0, t = 0; vs.forEach((g, i) => { if (!g.length) return; const m = g.reduce((x, y) => x + y, 0) / g.length; a += w[i] * Math.max(0, 0.3 - m); t += w[i]; }); return t ? a / t : 0; };
	function pairedDiff(kid, par, w) {
		const pen = AUTOLOSS * (lossTerm(kid, w) - lossTerm(par, w));
		const r = pairedDiffRaw(kid, par, w); return { d: r.d - pen, se: r.se, raw: r.d };
	}
	function pairedDiffRaw(kid, par, w) {
		let D = 0, V = 0, T = 0; const all = [];
		kid.forEach((ks, i) => ks.forEach((x, g) => all.push(x - par[i][g])));
		const pooled = all.length > 1 ? all.reduce((a, x) => a + x * x, 0) / all.length - (all.reduce((a, x) => a + x, 0) / all.length) ** 2 : 0.25;
		kid.forEach((ks, i) => { const n = ks.length; if (!n) return; const d = ks.map((x, g) => x - par[i][g]); const m = d.reduce((a, x) => a + x, 0) / n;
			const v = n > 1 ? d.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1) : pooled; D += w[i] * m; V += w[i] * w[i] * Math.max(v, pooled * 0.25) / n; T += w[i]; });
		return { d: D / T, se: Math.sqrt(V) / T };
	}
	const wavg = (vec, w) => { let a = 0, t = 0; vec.forEach((v, i) => { a += v * (w ? w[i] : 1); t += w ? w[i] : 1; }); return t ? a / t : 0.5; };
	async function wr(packed, opponents, games, seed, search = false, w = null) { return wavg(await wrVec(packed, opponents, games, seed, search), w); }
	const metaTeams = (FORMAT_MODE === 'ladder' ? core.ladderField().map(x => ({ name: x.name, p: x.paste, w: x.w })) : Object.entries(META).map(([name, p]) => ({ name, p })))
		.map(x => { try { return { name: x.name, w: x.w, team: core.fromPaste(autospread(x.p)) }; } catch (e) { return null; } }).filter(x => x && core.valid(x.team));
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
		// each opponent = 3 plausible spreads (auto-filled / bulky / speed-creep), cycled game by game
		const opponents = field.map(x => args.includes('--one-spread') ? core.pack(x.team) : core.spreadVariants(x.team));
		const W = field.map(x => x.w != null ? x.w : core.archetypeWeight(x.name, w.RESULTS));   // ladder: times seen
		const tier = W.map(x => oppA !== 'all' ? +gamesA : Math.max(2, Math.round((x >= 50 ? 6 : x >= 12 ? 4 : 2) * +gamesA / 4)));
		const G = tier, G2 = tier.map(g => g * 2);
		const DETAIL = (OUT || file.replace(/\.txt$/, '') + '-evolved.md').replace(/\.md$/, '') + '-detail.log';
		// CHECKPOINT / RESUME: state saved after every round (and migration), so a machine restart costs at most one
		// round: --resume picks up from <out>-ckpt.json (logs are appended, not overwritten)
		const CKPT = DETAIL.replace(/-detail\.log$/, '-ckpt.json');
		const RESUME = args.includes('--resume') && fs.existsSync(CKPT) ? JSON.parse(fs.readFileSync(CKPT, 'utf8')) : null;
		if (!RESUME) try { fs.writeFileSync(DETAIL, ''); } catch (e) {}
		const top16 = W.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, 24).map(x => x[1]);   // the 24 most-faced archetypes (smart-bot check)
		// benchmark threats = every Pokémon in the field, weighted by how often its team shows up
		const threats = args.includes('--no-bench') ? null : field.flatMap((x, i) => x.team.map(mon => ({ mon, w: W[i] })));
		let best = { team: core.fromPaste(fs.readFileSync(file, 'utf8')), changes: [] };
		if (!core.valid(best.team)) { console.error('your team does not validate'); process.exit(1); }
		const start = best.team;
		best.wr = await wr(core.pack(best.team), opponents, G2, 1, false, W);
		say(`# Evolving ${path.basename(file)} [${FORMAT_MODE === 'ladder' ? 'LADDER: closed team sheets, best of 1 — field from Showdown replays' : FORMAT_MODE === 'bo3' ? 'TOURNAMENT: open team sheets, best of 3 — Limitless field' : 'open sheets Bo1 (fast approximation) — Limitless field'}] vs ${oppA === 'all' ? 'all' : 'the top'} ${opponents.length} real Reg M-D archetypes (weighted by how often they show up; ${G.reduce((a, b) => a + b, 0)} games per candidate)\nstart: ${(100 * best.wr).toFixed(1)}%  (locks: ${locks.map(l => `${l.species} ${l.slot} ${l.value || ''}`).join(', ') || 'none'}; spreads ${args.includes('--strict-spreads') ? (threats ? 'change only to calculated benchmarks' : 'kept') : 'free (team-aware calculated benchmarks + point shifts)'}; ${smart ? 'search-pilot check each round' : 'rules bot only'})`);
		// GA v3: significance-based acceptance, near-miss memory, and bigger jumps when stuck
		const patchOf = (kid, parent) => kid.team.map((m, i) => JSON.stringify(m) !== JSON.stringify(parent[i]) ? { i, base: JSON.stringify(parent[i]), mon: m } : null).filter(Boolean);
		const applyPatch = (team, patch) => { if (!patch.every(p => JSON.stringify(team[p.i]) === p.base)) return null; const t = team.slice(); for (const p of patch) t[p.i] = p.mon; return t; };
		// POPULATION (--pop K, default 1): K versions of the team evolve side by side with their own random changes
		// and near-miss memories; every 3 rounds the weakest is replaced by a cross of the two best (or a copy of
		// the best), so good discoveries spread and the run can't lock onto one path.
		// EXPLORE (--explore N): before the GA, build N different shells around the locked Pokémon — every Mega real
		// teams use gets at least one shell, partners drawn from real teams (proven partners of the locked Pokémon
		// weighted up) with varied real sets and calculated spreads — screen them with the fast bot, re-test the best
		// on fresh dice, let the SMART bot rank the finalists, and start the GA from the best few (one per member).
		const ei = args.indexOf('--explore'); const EXPLORE = ei >= 0 ? +args[ei + 1] : 0;
		// STRUCTURE: whole-Pokémon swaps and Mega moves twice as likely (on with --explore or --structure)
		const STRUCT = EXPLORE > 0 || args.includes('--structure');
		// TUNE-THEN-COMPARE: a swapped-in Pokémon / new Mega is tried in 3 real sets first (fresh dice), and only
		// its best set is compared with the current team (--no-tune turns it off)
		const TUNE = !args.includes('--no-tune');
		// smart-bot games per archetype (x24 archetypes) for every smart decision; the smart bot is now deterministic for a
		// given position, so paired comparisons are much tighter than before — and 6 per archetype (144 games) instead of 4
		const sgi = args.indexOf('--smart-games'); const SG = sgi >= 0 ? +args[sgi + 1] : 6;
		// spreads are free in the GA (default): team-aware calculated benchmarks AND plain point shifts / nature
		// re-fits are all tried, and the games decide; --strict-spreads = only calculated benchmarks (the old rule)
		const FREE = !args.includes('--strict-spreads');
		const mopts = tw => ({ keepSpreads: FREE ? false : keepSpreads, freeSpreads: FREE, threats: tw, megaMoves: true, structure: STRUCT });
		const pi = args.indexOf('--pop'); const POP = pi >= 0 ? Math.max(1, +args[pi + 1]) : EXPLORE ? 3 : 1;
		const baseOf = sp => core.dexSpecies(sp).baseSpecies;
		// combo partners that are rare in tournaments (e.g. Rotom-Heat: 5 teams, Discharge next to Mega Sceptile) still
		// join the piece database when a locked Pokémon has the matching ability (Lightning Rod / Justified ...)
		{
			const lockedAb = new Set(best.team.filter(m => locks.some(l => l.species === m.species.replace(/-.*$/, '') && (l.slot === 'species' || l.slot === 'mon'))).flatMap(core.abilitiesOf));
			const combo = [];
			if (['justified', 'stamina', 'rattled'].some(a => lockedAb.has(a))) combo.push('Beat Up');
			if (lockedAb.has('lightningrod')) combo.push('Discharge');
			if (combo.length) { const dbAll = core.buildDB(w.RESULTS, 2); for (const sp of dbAll.list) if (!db.species[sp] && combo.some(mv => core.canLearn(sp, mv))) { db.species[sp] = dbAll.species[sp]; db.list.push(sp); } }
			// a locked Pokémon that's rare in tournaments (Mega Feraligatr: 2 teams) still gets its real moves / items / natures
			{ const dbAll = core.buildDB(w.RESULTS, 1); for (const m of best.team) if (!db.species[m.species] && dbAll.species[m.species]) db.species[m.species] = dbAll.species[m.species]; }
		}
		const dupItem = t => t.some((m, a) => t.some((o, b) => b !== a && o.item === m.item));
		let seedsFromExplore = null;
		if (EXPLORE && !RESUME) seedsFromExplore = await explore(EXPLORE);
		async function explore(NS) {
			const isLocked = m => locks.some(l => l.species === m.species.replace(/-.*$/, '') && (l.slot === 'species' || l.slot === 'mon'));
			const open = start.map((_, i) => i).filter(i => !isLocked(start[i]));
			const keepBase = new Set(start.filter(isLocked).map(m => baseOf(m.species)));
			// proven partners: how often a species shares a real team (Limitless + ladder) with a locked Pokémon
			const real = metaTeams.map(x => x.team).concat(FORMAT_MODE === 'ladder' ? [] : core.ladderField().map(x => { try { return core.fromPaste(x.paste); } catch (e) { return null; } }).filter(Boolean));
			const cooc = {}; let mx = 1;
			for (const tm of real) if (tm.some(m => keepBase.has(baseOf(m.species)))) for (const m of tm) { const b = baseOf(m.species); if (keepBase.has(b)) continue; cooc[b] = (cooc[b] || 0) + 1; mx = Math.max(mx, cooc[b]); }
			// combo partners weighted up: Beat Up users 3x next to Justified / Stamina / Rattled (the Swords' engine),
			// Discharge users 4x next to Lightning Rod (Mega Sceptile)
			const lockedAb = new Set(start.filter(isLocked).flatMap(core.abilitiesOf));
			const boostBU = ['justified', 'stamina', 'rattled'].some(a => lockedAb.has(a)), boostDC = lockedAb.has('lightningrod');
			const pw = sp => Math.sqrt(db.species[sp].teams) * (1 + 3 * (cooc[baseOf(sp)] || 0) / mx)
				* (boostBU && core.canLearn(sp, 'Beat Up') ? 3 : 1) * (boostDC && core.canLearn(sp, 'Discharge') ? 4 : 1);
			const pickW = arr => { const t2 = arr.reduce((a, x) => a + x.w, 0); let u = rng() * t2; for (const x of arr) { u -= x.w; if (u <= 0) return x.v; } return arr[0] && arr[0].v; };
			const fixed = start.find(m => isLocked(m) && core.isStone(m.item) && locks.some(l => l.species === m.species.replace(/-.*$/, '') && l.slot === 'item'));
			const megas = fixed ? [{ species: fixed.species, stone: fixed.item, w: 1 }] : core.megaList(db);
			const copy = t => t.map(m => Object.assign({}, m, { moves: m.moves.slice(), evs: Object.assign({}, m.evs) }));
			const shells = [{ team: start, label: 'your team as is', mega: (start.find(m => core.isStone(m.item)) || {}).species || 'none' }];
			for (let n = 1, guard = 0; shells.length < NS && guard < NS * 20; guard++) {
				const mega = fixed ? megas[0] : (n % 12 === 0) ? null : (n - 1 < megas.length ? megas[n - 1] : pickW(megas.map(x => ({ v: x, w: Math.sqrt(x.w) }))));
				const t = copy(start); const free = open.slice(); let ok = true; const parts = [];
				if (mega) {
					const j = t.findIndex(m => baseOf(m.species) === baseOf(mega.species));
					if (j >= 0 && !free.includes(j)) {               // a locked Pokémon is this Mega: it takes the stone
						if (t[j].species !== mega.species || (t[j].item !== mega.stone && locks.some(l => l.species === t[j].species.replace(/-.*$/, '') && l.slot === 'item'))) { n++; continue; }
						t[j].item = mega.stone; if (!core.repair(t[j], db)) { n++; continue; }
					} else {
						const j2 = j >= 0 ? j : free[Math.floor(rng() * free.length)]; free.splice(free.indexOf(j2), 1);
						const r = core.newSet(db, mega.species, rng, t, j2, { stone: mega.stone, threats }); if (!r) { n++; continue; }
						t[j2] = r.set; parts.push(core.setLabel(r.set));
					}
				}
				// the other open slots: keep your Pokémon half the time (if it isn't a stone holder), else a new partner
				for (const i of free) {
					if (rng() < 0.5) continue;   // keep your Pokémon (a second stone holder keeps its place with a normal item, below)
					const have = new Set(t.map(m => baseOf(m.species)));
					const cand = db.list.filter(sp => !have.has(baseOf(sp)) && !megas.some(x => x.species === sp && db.species[sp].items.every(it => core.isStone(it.v)))).map(sp => ({ v: sp, w: pw(sp) }));
					const sp = pickW(cand); const r = core.newSet(db, sp, rng, t, i, { threats }); if (!r) { ok = false; break; }
					t[i] = r.set; parts.push(core.setLabel(r.set));
				}
				// no stray second stone: anyone else holding one gets a normal item
				for (let i = 0; i < 6 && ok; i++) if (core.isStone(t[i].item) && (!mega || t[i].item !== mega.stone)) {
					const d = db.species[t[i].species]; const it = (d ? d.items.map(x => x.v) : []).filter(v => !core.isStone(v)).concat(core.GENERIC).find(v => !t.some(o => o.item === v));
					if (!it) ok = false; else { t[i].item = it; ok = core.repair(t[i], db); }
				}
				n++;
				if (!ok || dupItem(t) || !core.valid(t) || !core.coherent(t)) continue;
				const key = t.map(m => m.species + m.item).sort().join('|'); if (shells.some(x => x.key === key)) continue;
				shells.push({ team: t, key, mega: mega ? mega.species : 'none', label: `Mega ${mega ? mega.species : 'none'} · ${t.filter((m, i) => open.includes(i)).map(m => `${m.species} @ ${m.item}`).join(', ')}` });
			}
			say(`\n## Exploration: ${shells.length} shells around ${[...keepBase].join(' / ') || 'nothing locked'} (${new Set(shells.map(x => x.mega)).size} different Megas)`);
			for (let q = 0; q < shells.length; q++) { shells[q].s1 = await wr(core.pack(shells[q].team), opponents, G, 4242, false, W);
				try { fs.appendFileSync(DETAIL, `shell ${q}: ${(100 * shells[q].s1).toFixed(1)}%  ${shells[q].label}\n`); } catch (e) {}
				if ((q + 1) % 10 === 0) say(`  screened ${q + 1}/${shells.length} (best so far ${(100 * Math.max(...shells.slice(0, q + 1).map(x => x.s1))).toFixed(1)}%: ${shells.slice(0, q + 1).sort((a, b) => b.s1 - a.s1)[0].label})`); }
			shells.sort((a, b) => b.s1 - a.s1);
			say(`fast-bot screen, top 12 (same dice):\n${shells.slice(0, 12).map((x, q) => `  ${q + 1}. ${(100 * x.s1).toFixed(1)}%  ${x.label}`).join('\n')}`);
			const orig = shells.find(x => x.team === start);
			const fin = shells.slice(0, 10); if (!fin.includes(orig)) fin.push(orig);
			for (const x of fin) { x.s2 = await wr(core.pack(x.team), opponents, G2, 4343, false, W); x.sc = (x.s1 + 2 * x.s2) / 3; }
			fin.sort((a, b) => b.sc - a.sc);
			say(`re-test on fresh dice (double games):\n${fin.map((x, q) => `  ${q + 1}. ${(100 * x.sc).toFixed(1)}%  ${x.label}`).join('\n')}`);
			const ops = top16.map(i => [].concat(opponents[i])[0]), ws = top16.map(i => W[i]);
			const sm = fin.slice(0, 5); if (!sm.includes(orig)) sm.push(orig);
			if (!smart) { say(`→ the GA starts from the top ${POP} (fast bot): ${fin.slice(0, POP).map(x => x.label).join(' | ')}\n`); return fin.slice(0, POP); }
			for (const x of sm) { x.smart = await wr(core.pack(x.team), ops, SG, 4444, true, ws); say(`  smart bot: ${(100 * x.smart).toFixed(1)}%  ${x.label}`); }
			sm.sort((a, b) => b.smart - a.smart);
			say(`→ the GA starts from the top ${POP} by the smart bot: ${sm.slice(0, POP).map(x => `${x.label} (${(100 * x.smart).toFixed(1)}%)`).join(' | ')}\n`);
			return sm.slice(0, POP);
		}
		const kidsPer = Math.max(6, Math.round(+childA / POP));
		const pop = RESUME ? RESUME.pop.map(m => Object.assign(m, { vetoed: new Set(m.vetoed || []), nearMiss: m.nearMiss || [] })) : Array.from({ length: POP }, (_, k) => {
			const sh = seedsFromExplore && seedsFromExplore[k % seedsFromExplore.length];
			return { id: String.fromCharCode(65 + k), start: sh ? sh.team : start, best: { team: sh ? sh.team : best.team, wr: sh ? sh.sc || sh.s1 : best.wr, changes: sh && sh.team !== start ? [`exploration: ${sh.label}`] : [] }, stale: 0, nearMiss: [] };
		});
		if (RESUME) { log.unshift(...(RESUME.log || [])); say(`  (resumed after round ${RESUME.r}${RESUME.migrated ? '' : ', before its migration'})`); }
		const saveCkpt = (r, migrated) => { try { fs.writeFileSync(CKPT, JSON.stringify({ r, migrated, log, pop: pop.map(m => ({ id: m.id, start: m.start, best: m.best, stale: m.stale, lastKept: m.lastKept, nearMiss: m.nearMiss, vetoed: [...(m.vetoed || [])] })) })); } catch (e) {} };
		// veto keys ignore the '(pooled over N rounds)' / '(near-miss ...)' notes, so a vetoed change is never re-proposed
		const vkey = c => String(c).replace(/ \((near-miss[^)]*|pooled over \d+ rounds)\)/g, '').trim();
		async function step(mem, r) {
			const tag = POP > 1 ? `[${mem.id}] ` : '';
			const seedR = 100 + r * 10;
			const nKids = Math.round(kidsPer * (mem.stale >= 4 ? 1.5 : 1));
			// the current team's results vs every archetype (also the paired baseline below)
			const pg = await wrGames(core.pack(mem.best.team), opponents, G, seedR);
			// team-aware benchmarks: attackers / KO targets from archetypes you LOSE to count up to 3x more
			const tw = threats ? field.flatMap((x, i) => { const g = pg[i]; const m = g.length ? g.reduce((a, b) => a + b, 0) / g.length : 0.5; return x.team.map(mon => ({ mon, w: W[i] * (1 + 2 * (1 - m)) })); }) : null;
			const kids = [];
			for (let c = 0; c < nKids; c++) {
				let m = core.mutate(mem.best.team, db, rng, locks, mopts(tw));
				// stuck: half the children make TWO changes at once (a bigger jump out of the local optimum)
				if (m && mem.stale >= 2 && c % 2 === 1) { const m2 = core.mutate(m.team, db, rng, locks, mopts(tw)); if (m2) m = { team: m2.team, change: `${m.change} + ${m2.change}` }; }
				if (m && core.valid(m.team) && core.coherent(m.team) && !dupItem(m.team)) kids.push(m);
			}
			// tune-then-compare: a new Pokémon / new Mega is tried in 3 real sets (fresh dice) and only the best goes on
			if (TUNE) for (const k of kids) if (k.swap && k.swap.length) {
				const vars = [{ team: k.team, hows: null }];
				for (let v = 0; v < 2; v++) { const t = k.team.slice(), hows = []; let ok = true;
					for (const s2 of k.swap) { const cur = t[s2.i]; const r = core.newSet(db, cur.species, rng, t, s2.i, { stone: core.isStone(cur.item) ? cur.item : null, threats: tw }); if (!r) { ok = false; break; } t[s2.i] = r.set; hows.push(r.how); }
					if (ok && !dupItem(t) && core.valid(t) && core.coherent(t)) vars.push({ team: t, hows }); }
				if (vars.length < 2) continue;
				let bi = 0, bv = -1; for (let q = 0; q < vars.length; q++) { const v = await wr(core.pack(vars[q].team), opponents, G, seedR + 7, false, W); if (v > bv) { bv = v; bi = q; } }
				if (bi > 0) { const tail = (k.change.match(/; [^;]+$/) || [''])[0];
					k.team = vars[bi].team; k.change = (k.mega ? `Mega → ${k.team[k.swap[0].i].species}: ` : '') + k.swap.map((s2, q) => `${s2.from} → ${core.setLabel(k.team[s2.i])}${vars[bi].hows[q] ? ` (${vars[bi].hows[q]})` : ''}`).join(' + ') + tail; }
				k.change += ` [best of ${vars.length} sets]`;
			}
			// near-miss memory: earlier promising changes re-tested on today's team, singly and in pairs
			if (mem.vetoed) { mem.nearMiss = mem.nearMiss.filter(n => !mem.vetoed.has(vkey(n.change))); for (let q = kids.length - 1; q >= 0; q--) if (mem.vetoed.has(vkey(kids[q].change))) kids.splice(q, 1); }
			const live = mem.nearMiss.map(n => ({ n, t: applyPatch(mem.best.team, n.patch) })).filter(x => x.t && core.valid(x.t) && core.coherent(x.t) && !dupItem(x.t));   // re-applied near-misses are re-checked (Item Clause!)
			for (const x of live) kids.push({ team: x.t, change: `${x.n.change} (near-miss, retried)`, prior: x.n.ev, basechange: x.n.change });
			for (let a2 = 0; a2 < live.length; a2++) for (let b2 = a2 + 1; b2 < live.length && kids.length < nKids + 10; b2++) {
				const t = applyPatch(live[a2].t, live[b2].n.patch); if (t && core.valid(t) && core.coherent(t)) kids.push({ team: t, change: `${live[a2].n.change} + ${live[b2].n.change} (near-miss combo)` });
			}
			for (let q = kids.length - 1; q >= 0; q--) if (!core.valid(kids[q].team) || dupItem(kids[q].team)) kids.splice(q, 1);   // never play an illegal team
			for (const k of kids) Object.assign(k, pairedDiff(await wrGames(core.pack(k.team), opponents, G, seedR), pg, W));
			// evidence pooling: a near-miss retried in a later round adds its new paired result to the earlier ones
			// (inverse-variance), so a change that's consistently +4 eventually becomes significant
			for (const k of kids) { const w1 = 1 / Math.max(k.se, 1e-3) ** 2;
				if (k.prior) { k.ev = { w: k.prior.w + w1, wd: k.prior.wd + w1 * k.d, n: (k.prior.n || 1) + 1 }; k.d = k.ev.wd / k.ev.w; k.se = Math.sqrt(1 / k.ev.w); if (k.ev.n > 1) k.change = `${k.basechange} (pooled over ${k.ev.n} rounds)`; }
				else k.ev = { w: w1, wd: w1 * k.d, n: 1 }; }
			kids.sort((a, b) => b.d / (b.se || 1) - a.d / (a.se || 1));
			const x = kids.length >= 2 && kids[0].d > 0 && kids[1].d > 0 ? core.crossover(mem.best.team, kids[0], kids[1]) : null;
			if (x && core.valid(x.team) && core.coherent(x.team)) { Object.assign(x, pairedDiff(await wrGames(core.pack(x.team), opponents, G, seedR), pg, W)); kids.push(x); kids.sort((a, b) => b.d / (b.se || 1) - a.d / (a.se || 1)); }
			// detail log: EVERY mutant tested this round (paired gain ± error vs the current team)
			const detail = (line) => { try { fs.appendFileSync(DETAIL, line + '\n'); } catch (e) {} };
			detail(`${tag}round ${r} — ${kids.length} candidates tested (paired, same dice as the current team):`);
			for (const k of kids) detail(`   ${k.d >= 0 ? '+' : ''}${(100 * k.d).toFixed(1)} ± ${(100 * k.se).toFixed(1)}  ${k.change}`);
			let took = null, note = '';
			const pre = await wrGames(core.pack(mem.best.team), opponents, G2, 5000 + r);
			for (const k of kids.slice(0, 4)) {
				if (k.d <= 0) break;
				// re-test on fresh dice; keep if the COMBINED paired gain is significant (one-sided 95%) and >= 0.5 pt
				const re = pairedDiff(await wrGames(core.pack(k.team), opponents, G2, 5000 + r), pre, W);
				const dc = (k.d + 2 * re.d) / 3, sec = Math.sqrt(k.se ** 2 + 4 * re.se ** 2) / 3;
				if (re.d <= 0 || dc < 0.005 || dc / sec < 1.64) { note = ` (${k.change}: ${(100 * dc).toFixed(1)} ± ${(100 * sec).toFixed(1)} pts, not significant)`; detail(`   → re-test: ${k.change}: ${(100 * dc).toFixed(1)} ± ${(100 * sec).toFixed(1)} — not significant`); continue; }
				if (smart) {
					// THE SMART BOT DECIDES: the fast rules bot only shortlists. A change is kept only if it ALSO wins
					// at least as much with the search bot piloting both sides — paired games (same dice, sides swapped)
					// vs the 24 most-faced archetypes.
					const ops = top16.map(i => [].concat(opponents[i])[0]), ws = top16.map(i => W[i]);
					// the current team's smart-bot games are the same for every candidate this round: play them once
					// 4 paired games per archetype (96 total) and a real gain required (>= +1 pt): with 48 games and a
					// ">= 0" bar, a neutral change (smart +0.2) slipped through and the final smart check came out worse
					if (mem.smartR !== r) { mem.smartR = r; mem.smartBase = await wr(core.pack(mem.best.team), ops, SG, 9000 + r, true, ws); }
					const sd = await wr(core.pack(k.team), ops, SG, 9000 + r, true, ws) - mem.smartBase;
					if (sd < 0.01) { note = ` (${k.change}: fast bot +${(100 * dc).toFixed(1)} but smart bot ${(100 * sd).toFixed(1)} pts — not kept)`; detail(`   → smart bot: ${k.change}: ${(100 * sd).toFixed(1)} pts — rejected`);
						// smart-bot veto: never re-propose this change (it would waste the next round's smart-bot time)
						(mem.vetoed = mem.vetoed || new Set()).add(vkey(k.basechange || k.change)); continue; }
					detail(`   → smart bot: ${k.change}: +${(100 * sd).toFixed(1)} pts — confirmed`);
					k.sd = sd;
				}
				took = Object.assign(k, { dc, sec }); break;
			}
			// remember the best positive non-accepted changes as patches against the parent they came from
			const fresh = kids.filter(k => k !== took && k.d > 0 && !/combo/.test(k.change)).slice(0, 6).map(k => ({ patch: patchOf(k, mem.best.team), change: k.basechange || k.change, d: k.d, ev: k.ev }))
				.filter((n, i, arr) => arr.findIndex(o => o.change === n.change) === i);
			mem.nearMiss = mem.nearMiss.filter(n => !fresh.some(f => f.change === n.change));   // replace with the pooled version
			if (took) {
				const parent = mem.best.team;
				mem.best = { team: took.team, wr: mem.best.wr + took.dc, changes: mem.best.changes.concat([`round ${r}: ${took.change}`]) };
				say(`${tag}round ${r}: ✅ ${took.change}  → ${(100 * mem.best.wr).toFixed(1)}%  (+${(100 * took.dc).toFixed(1)} ± ${(100 * took.sec).toFixed(1)} pts${took.sd != null ? `, search pilot ${took.sd >= 0 ? '+' : ''}${(100 * took.sd).toFixed(1)}` : ''})`);
				mem.stale = 0; mem.lastKept = r; mem.nearMiss = mem.nearMiss.concat(fresh).filter(n => applyPatch(mem.best.team, n.patch)).sort((a, b) => b.d - a.d).slice(0, 6);
				void parent;
			} else {
				mem.stale++;
				mem.nearMiss = mem.nearMiss.concat(fresh).sort((a, b) => b.d - a.d).filter((n, i, arr) => arr.findIndex(o => o.change === n.change) === i).slice(0, 6);
				say(`${tag}round ${r}: no change beat ${(100 * mem.best.wr).toFixed(1)}% (best try: ${kids[0] ? kids[0].change + ' ' + (kids[0].d >= 0 ? '+' : '') + (100 * kids[0].d).toFixed(1) + ' ± ' + (100 * kids[0].se).toFixed(1) + ' pts' : '-'})${note}${mem.stale >= 2 ? ` · stuck ${mem.stale} rounds → ${mem.stale >= 4 ? 'more children + ' : ''}double mutations` : ''}`);
			}
				}
		// rounds: the requested number (8 = a regional's Swiss), extended up to +4 while the team is still improving
		// (a change kept in one of the last 2 rounds); stops once 2 rounds pass with nothing kept
		const MAXR = args.includes('--no-extend') ? +roundsA : +roundsA + 4;
		async function migrate(r) {
				// migration: measure every member on the same dice, replace the weakest
				// the SMART bot decides who is replaced (the fast bot once replaced the smart bot's favourite)
				if (smart) { const ops = top16.map(i => [].concat(opponents[i])[0]), ws = top16.map(i => W[i]); for (const m of pop) m.mwr = await wr(core.pack(m.best.team), ops, SG, 6000 + r, true, ws); }
				else for (const m of pop) m.mwr = await wr(core.pack(m.best.team), opponents, G, 6000 + r, false, W);
				pop.sort((a, b) => b.mwr - a.mwr);
				const [p1, p2] = pop, worst = pop[pop.length - 1];
				const x = JSON.stringify(p1.start) === JSON.stringify(p2.start) ? core.crossover(p1.start, { team: p1.best.team, change: p1.id }, { team: p2.best.team, change: p2.id }) : null;
				const child = x && core.valid(x.team) && core.coherent(x.team) ? x.team : p1.best.team;
				try { fs.appendFileSync(DETAIL, `replaced at migration after round ${r}: ${worst.id}\n${core.toPaste(worst.best.team)}\n`); } catch (e) {}
				worst.best = { team: child, wr: p1.best.wr, changes: (x ? p1.best.changes.concat(p2.best.changes) : p1.best.changes).slice() };
				worst.stale = 0; worst.nearMiss = []; worst.start = p1.start; worst.smartR = null; worst.vetoed = new Set(p1.vetoed || []);
				say(`  migration after round ${r}${smart ? ' (smart bot)' : ''}: ${pop.map(m => `${m.id} ${(100 * m.mwr).toFixed(1)}%`).join(' · ')} → ${worst.id} becomes ${x ? `a cross of ${p1.id} + ${p2.id}` : `a copy of ${p1.id}`}`);
				pop.sort((a, b) => a.id < b.id ? -1 : 1);
		}
		const needMig = r => POP > 1 && r % 3 === 0 && r < +roundsA;
		let r0 = 1;
		if (RESUME) { r0 = RESUME.r + 1; if (!RESUME.migrated && needMig(RESUME.r)) { await migrate(RESUME.r); saveCkpt(RESUME.r, true); } }
		for (let r = r0; r <= MAXR; r++) {
			if (r > +roundsA) { const last = Math.max(...pop.map(m => m.lastKept || 0)); if (r - last > 2) break; say(`  (still improving — extra round ${r})`); }
			for (const mem of pop) await step(mem, r);
			saveCkpt(r, false);
			if (needMig(r)) { await migrate(r); saveCkpt(r, true); }
		}
		// CLEAN-UP (smart bot): every Pokémon slot that differs from the start team is reverted one at a time; if the
		// team does at least +1 pt better WITHOUT that change (96 paired smart games), the change is dropped. Repeat
		// until nothing improves. (Lesson from the Latios run: changes judged one by one can combine badly.)
		if (smart && !args.includes('--no-cleanup')) {
			for (const mem of pop) {
				const ops = top16.map(i => [].concat(opponents[i])[0]), ws = top16.map(i => W[i]);
				let improved = true, pass = 0;
				while (improved && pass++ < 4) {
					improved = false;
					const cur = await wr(core.pack(mem.best.team), ops, SG, 8800 + pass, true, ws);
					const st = mem.start || start;
					const slots = mem.best.team.map((m, i) => JSON.stringify(m) !== JSON.stringify(st[i]) ? i : -1).filter(i => i >= 0);
					let bestRev = null;
					for (const i of slots) {
						const t = mem.best.team.slice(); t[i] = st[i];
						if (!core.valid(t) || !core.coherent(t) || t.some((m, j) => j !== i && m.item === t[i].item) || t.filter(m => core.isStone(m.item)).length > 1) continue;
						const v = await wr(core.pack(t), ops, SG, 8800 + pass, true, ws);
						say(`  ${POP > 1 ? `[${mem.id}] ` : ''}clean-up: without the change to ${st[i].species} → ${(100 * v).toFixed(1)}% vs ${(100 * cur).toFixed(1)}% with it`);
						if (v >= cur + 0.01 && (!bestRev || v > bestRev.v)) bestRev = { i, t, v };
					}
					if (bestRev) { say(`  ${POP > 1 ? `[${mem.id}] ` : ''}clean-up: ✂ dropped the change to ${st[bestRev.i].species} (smart bot ${(100 * cur).toFixed(1)}% → ${(100 * bestRev.v).toFixed(1)}%)`); mem.best.team = bestRev.t; mem.best.changes.push(`clean-up: reverted ${st[bestRev.i].species}`); improved = true; }
				}
			}
		}
		// final: the best member, measured on the same dice
		if (POP > 1) {
			for (const m of pop) m.mwr = await wr(core.pack(m.best.team), opponents, G2, 6500, false, W);
			// the smart bot picks the winner among the members (the fast bot only reports)
			if (smart) { const ops = top16.map(i => [].concat(opponents[i])[0]), ws = top16.map(i => W[i]); for (const m of pop) m.swr = await wr(core.pack(m.best.team), ops, SG, 6600, true, ws); pop.sort((a, b) => b.swr - a.swr); }
			else pop.sort((a, b) => b.mwr - a.mwr);
			say(`\nfinal population: ${pop.map(m => `${m.id} fast ${(100 * m.mwr).toFixed(1)}%${m.swr != null ? ` / smart ${(100 * m.swr).toFixed(1)}%` : ''}`).join(' · ')} → keeping ${pop[0].id}`);
			for (const m of pop.slice(1)) say(`\nrunner-up ${m.id}:\n\`\`\`\n${core.toPaste(m.best.team)}\`\`\``);
		}
		best = pop[0].best; if (POP > 1) best.wr = pop[0].mwr;
		say(`\nfinal: ${(100 * best.wr).toFixed(1)}%  (${Math.round((Date.now() - t0) / 1000)}s)`);
		// tournaments are lost to auto-losses: list the worst matchups of the final team
		const fv = await wrVec(core.pack(best.team), opponents, G2, 7777);
		const worst = field.map((x, i) => ({ name: x.name, wr: fv[i], w: W[i] })).sort((a, b) => a.wr - b.wr).slice(0, 6);
		say(`worst matchups: ${worst.map(m => `${m.name} ${(100 * m.wr).toFixed(0)}% (seen on ${m.w} teams)`).join(' · ')}`);
		if (confirm && best.changes.length) {
			// re-play start vs final with the SEARCH pilot on both sides (weighs Protect / reads) on the top 20
			const ops = top16.map(i => [].concat(opponents[i])[0]), ws = top16.map(i => W[i]);
			const [ws0, wf] = [await wr(core.pack(start), ops, SG, 777, true, ws), await wr(core.pack(best.team), ops, SG, 777, true, ws)];
			say(`SMART-BOT RESULT (search pilot both sides, ${ops.length} most-faced archetypes × 4 games): start ${(100 * ws0).toFixed(1)}% → final ${(100 * wf).toFixed(1)}%  ${wf > ws0 + 0.02 ? '✅ holds up' : wf >= ws0 - 0.02 ? '≈ no clear gain with a smarter pilot' : '⚠ worse with a smarter pilot — rules-bot artifact'}`);
		}
		say(`\n\`\`\`\n${core.toPaste(best.team)}\`\`\``);
		fs.writeFileSync(OUT || file.replace(/\.txt$/, '') + '-evolved.md', log.join('\n') + '\n');
	} else {
		const [, roundsA = '15', childA = '24', popA = '40', gamesA = '4'] = args;
		let pop = metaTeams.slice(0, +popA).map(x => ({ name: x.name, team: x.team, origin: x.name, changes: [] }));
		// spread changes are calculated benchmarks vs the field (Limitless shows no spreads, so these start auto-filled)
		const mthreats = args.includes('--no-bench') ? null : metaTeams.slice(0, +popA).flatMap(x => x.team.map(mon => ({ mon, w: 1 })));
		const fitAll = async (sample) => { const ops = sample.map(x => core.pack(x.team)); for (const x of pop) x.fit = await wr(core.pack(x.team), ops, +gamesA, 7); };
		await fitAll(pop.slice(0, 16));
		say(`# Open evolution of the Reg M-D tournament meta [${FORMAT_MODE === 'bo3' ? 'best-of-3 series' : FORMAT_MODE}]\npopulation ${pop.length} real teams; ${childA} mutants per round; join at >= 52% vs the meta`);
		for (let r = 1; r <= +roundsA; r++) {
			const sample = pop.slice().sort(() => rng() - 0.5).slice(0, 16); const ops = sample.map(x => core.pack(x.team));
			const parents = pop.slice().sort((a, b) => b.fit - a.fit).slice(0, Math.max(4, Math.floor(pop.length / 2)));
			const kids = [];
			for (let c = 0; c < +childA; c++) { const p = parents[Math.floor(rng() * parents.length)]; const m = core.mutate(p.team, db, rng, [], { threats: mthreats, megaMoves: true }); if (m && core.valid(m.team) && core.coherent(m.team)) kids.push({ name: p.origin + ' *', team: m.team, origin: p.origin, changes: p.changes.concat([`r${r}: ${m.change}`]) }); }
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
