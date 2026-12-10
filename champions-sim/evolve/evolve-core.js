/*
 * Team evolution (genetic algorithm), after Wisp Coach's "137 million games" method:
 *   take real tournament teams, copy one, change ONE small thing — a move, an item, a nature, a spread,
 *   or a whole Pokémon — using only pieces that already exist in real tournament teams (nothing invented),
 *   test the copy against the current meta, and keep it only if it wins more than half its games.
 *   The meta then adapts (the population is the meta) and the next round begins.
 * Shared by the Node runner (evolve.mjs) and the in-app engine (no Node-only APIs here).
 *
 * piece database: RESULTS (app/results-data.js shape) — per species: moves / items / abilities / natures with usage %.
 */
const { Teams, Dex } = require('../../pokemon-showdown/dist/sim');
const { TeamValidator } = require('../../pokemon-showdown/dist/sim/team-validator');
const { newBattle, policyChoice, pending, submit } = require('../search/sync-battle.js');

const FORMAT = 'gen9championsvgc2026regmd';
const dex = Dex.mod('championsregmd');
const validator = new TeamValidator(FORMAT);
const SP_FIX = { 'Basculegion-Male': 'Basculegion', 'Basculegion-Female': 'Basculegion-F', 'Floette': 'Floette-Eternal', 'Meowstic-Male': 'Meowstic', 'Meowstic-Female': 'Meowstic-F' };
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const NAT = { Adamant: ['atk', 'spa'], Jolly: ['spe', 'spa'], Modest: ['spa', 'atk'], Timid: ['spe', 'atk'], Brave: ['atk', 'spe'], Quiet: ['spa', 'spe'],
	Impish: ['def', 'spa'], Bold: ['def', 'atk'], Careful: ['spd', 'spa'], Calm: ['spd', 'atk'], Relaxed: ['def', 'spe'], Sassy: ['spd', 'spe'] };

// ---- piece database from real tournament usage --------------------------------------------------
function buildDB(RESULTS, minTeams = 8) {
	const db = { species: {}, list: [] };
	for (const [name, m] of Object.entries(RESULTS.mons || {})) {
		if (m.teams < minTeams) continue;
		const species = SP_FIX[name] || name; if (!dex.species.get(species).exists) continue;
		const pick = arr => (arr || []).filter(x => x[0] && x[1] >= 2).map(x => ({ v: x[0], w: x[1] }));
		db.species[species] = { teams: m.teams, moves: pick(m.moves), items: pick(m.items), abilities: pick(m.abilities), natures: pick(m.natures) };
		db.list.push(species);
	}
	return db;
}
// a real tournament set for a species: its most common item/ability/nature and top-4 moves
function standardSet(db, species, rng) {
	const d = db.species[species]; if (!d) return null;
	const wpick = (arr, r) => { if (!arr.length) return null; const t = arr.reduce((a, x) => a + x.w, 0); let u = r() * t; for (const x of arr) { u -= x.w; if (u <= 0) return x.v; } return arr[0].v; };
	const moves = d.moves.slice(0, 4).map(x => x.v);
	const nature = (d.natures[0] || { v: 'Hardy' }).v;
	return { species, item: rng ? wpick(d.items, rng) : (d.items[0] || {}).v || '', ability: (d.abilities[0] || {}).v || '', nature, moves, evs: spreadFor(nature, moves, 0) };
}

// ---- Megas and varied sets (partner / Mega exploration) ------------------------------------------------
const isStone = it => !!(it && dex.items.get(it).megaStone);
const baseOf = sp => dex.species.get(sp).baseSpecies;
// every (species, stone) pair real teams use, weighted by how many teams ran that stone
function megaList(db) {
	const out = [];
	for (const sp of db.list) for (const it of db.species[sp].items) if (isStone(it.v)) out.push({ species: sp, stone: it.v, w: Math.max(1, db.species[sp].teams * it.w / 100) });
	return out.sort((a, b) => b.w - a.w);
}
// team synergy: moves real teams rarely run in general but that THIS team's partners make strong get their
// usage weight multiplied (Beat Up into Justified / Stamina / Rattled partners: Swords of Justice + Whimsicott)
const tid = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// a Pokémon's abilities as it will play: its own, plus its Mega's if it holds its stone (Sceptile -> Lightning Rod)
function abilitiesOf(m) {
	const out = [tid(m.ability)]; const it = m.item && dex.items.get(m.item);
	if (it && it.megaStone) { const ms = dex.species.get(it.megaStone[m.species] || Object.values(it.megaStone)[0]); if (ms.exists) out.push(tid(ms.abilities['0'])); }
	return out;
}
function synergy(team, slot, move) {
	if (!team) return 1;
	const allyAb = new Set(team.filter((m, k) => k !== slot).flatMap(abilitiesOf));
	if (tid(move) === 'beatup' && (allyAb.has('justified') || allyAb.has('stamina') || allyAb.has('rattled'))) return 8;
	// Discharge next to Lightning Rod (Mega Sceptile): the partner is immune and gains +1 Sp. Atk each time
	if (tid(move) === 'discharge' && allyAb.has('lightningrod')) return 8;
	return 1;
}
// synergy moves a species can LEARN even if real teams don't run them on it yet (e.g. Beat Up on Farigiraf /
// Kangaskhan / Maushold / Charizard next to the Swords): offered at a high weight so several Beat Up users get tried
const SYNERGY_MOVES = ['Beat Up', 'Discharge'];
const _learn = {};
function canLearn(species, move) {
	const k = species + '|' + move; if (k in _learn) return _learn[k];
	try { return (_learn[k] = !validator.checkCanLearn(dex.moves.get(move), dex.species.get(species))); } catch (e) { return (_learn[k] = false); }
}
function withSynergy(d, species, team, slot) {
	const moves = d.moves.map(x => ({ v: x.v, w: Math.min(100, x.w * synergy(team, slot, x.v)) }));
	for (const mv of SYNERGY_MOVES) if (!moves.some(x => x.v === mv) && synergy(team, slot, mv) > 1 && canLearn(species, mv)) moves.push({ v: mv, w: 40 });
	return moves.sort((a, b) => b.w - a.w);
}
// a real but VARIED set: the species' core moves (run by >= 50% of its teams) plus usage-weighted fill-ins,
// a usage-weighted item and nature — so a newcomer can be tried in more than its single most common build
function sampleSet(db, species, rng, stone = null, team = null, slot = -1) {
	const d0 = db.species[species]; if (!d0) return null;
	const d = Object.assign({}, d0, { moves: withSynergy(d0, species, team, slot) });
	const wpick = arr => { if (!arr.length) return null; const t = arr.reduce((a, x) => a + x.w, 0); let u = rng() * t; for (const x of arr) { u -= x.w; if (u <= 0) return x.v; } return arr[0].v; };
	const moves = d.moves.filter(x => x.w >= 50).slice(0, 4).map(x => x.v);
	// a synergy move (Beat Up next to Justified) goes in 60% of the time even when four core moves fill the set:
	// it replaces the least-used core move, so several Beat Up users really get tried
	for (const mv of SYNERGY_MOVES) if (team && !moves.includes(mv) && synergy(team, slot, mv) > 1 && d.moves.some(x => x.v === mv) && rng() < 0.6) {
		if (moves.length >= 4) moves.pop(); moves.push(mv);
	}
	const rest = d.moves.filter(x => !moves.includes(x.v) && x.w >= 5);      // fill-ins: moves at least 5% of its teams run
	while (moves.length < 4 && rest.length) { const v = wpick(rest); moves.push(v); rest.splice(rest.findIndex(x => x.v === v), 1); }
	if (moves.length < 4) return null;
	let item = stone || wpick(d.items.filter(x => !isStone(x.v))) || '';
	// a Discharge user next to Lightning Rod wants to move FIRST (Choice Scarf), so the boost lands before its partner attacks
	if (!stone && moves.includes('Discharge') && synergy(team, slot, 'Discharge') > 1 && rng() < 0.5) item = 'Choice Scarf';
	// the nature must fit the sampled moves: never cut the only attacking stat the set uses (no Jolly special Lucario)
	const cats = moves.map(mv => { const m = dex.moves.get(mv); return m.overrideOffensiveStat === 'def' ? 'Physical' : m.category; });
	const uses = { atk: cats.includes('Physical'), spa: cats.includes('Special') };
	const fits = d.natures.filter(x => { const down = (NAT[x.v] || [])[1]; return !(down && uses[down]); });
	const nature = wpick(fits.length ? fits : d.natures) || 'Hardy';
	return { species, item, ability: (d.abilities[0] || {}).v || '', nature, moves, evs: spreadFor(nature, moves, 0) };
}
// a new Pokémon for slot `slot` of `team`: varied real set, Item Clause respected, Choice/AV repaired,
// calculated spread when threats are given. Returns { set, how } or null.
function newSet(db, species, rng, team, slot, opts = {}) {
	for (let tries = 0; tries < 8; tries++) {
		const set = sampleSet(db, species, rng, opts.stone, team, slot); if (!set) return null;
		if (!opts.stone && (!set.item || team.some((o, k) => k !== slot && o.item === set.item))) {
			// its own real items first; a Pokémon only ever seen as a Mega gets a common general-purpose item
			const free = v => !team.some((o, k) => k !== slot && o.item === v);
			const alt = db.species[species].items.map(x => x.v).filter(v => !isStone(v)).concat(GENERIC).find(free); if (!alt) continue; set.item = alt;
		}
		if (!repair(set, db)) continue;
		let how = '';
		if (opts.threats) { const r = bench().benchmarkSpread(set, opts.threats, rng); if (r) { set.evs = r.evs; how = r.label; } }
		return { set, how };
	}
	return null;
}
// fallback items must be legal in Champions (Covert Cloak / Safety Goggles / Clear Amulet / Booster Energy are not):
// every candidate is checked against the format's validator once
const GENERIC = ['Sitrus Berry', 'Focus Sash', 'Life Orb', 'Leftovers', 'Lum Berry', 'Mental Herb', 'Rocky Helmet'].filter(it => {
	try { return !validator.validateSet({ species: 'Pikachu', item: it, ability: 'Static', moves: ['Thunderbolt'], nature: 'Timid', evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }, level: 50 }, {}); } catch (e) { return false; }
});
// a non-stone item for a Pokémon losing its Mega stone (its most used one nobody else holds)
function plainItem(db, mon, team, slot) {
	const d = db.species[mon.species]; if (!d) return null;
	return d.items.map(x => x.v).filter(v => !isStone(v)).concat(GENERIC).find(v => !team.some((o, k) => k !== slot && o.item === v)) || null;
}
const setLabel = m => `${m.species} @ ${m.item} (${m.moves.join(' / ')}, ${m.nature})`;

// ---- spreads (Limitless has none): a few role templates in the 66-point system -------------------
function spreadFor(nature, moves, variant) {
	const [up, down] = NAT[nature] || ['spe', 'atk'];
	const phys = moves.some(m => dex.moves.get(m).category === 'Physical') && !moves.some(m => dex.moves.get(m).category === 'Special' && dex.moves.get(m).basePower);
	// Body Press hits off Defense: on a Body Press set the "offense" stat is Defense
	const press = moves.some(m => dex.moves.get(m).id === 'bodypress');
	const off = press ? 'def' : up === 'atk' || up === 'spa' ? up : (down === 'atk' ? 'spa' : down === 'spa' ? 'atk' : (phys ? 'atk' : 'spa'));
	const T = [
		{ [off]: 32, spe: 32, hp: 2 },            // fast offense
		{ hp: 32, [off]: 32, spd: 2 },            // bulky offense / Trick Room
		{ hp: 32, def: 32, spd: 2 },              // physical wall
		{ hp: 32, spd: 32, def: 2 },              // special wall
		{ hp: 20, [off]: 32, spe: 14 },           // speed-creep
	];
	if (variant == null) variant = up === 'spe' ? 0 : down === 'spe' ? 1 : ['def', 'spd'].includes(up) ? (up === 'def' ? 2 : 3) : 0;
	// sanity: a -Spe (Trick Room) nature never gets Speed points; a +Spe nature always keeps its Speed
	let allowed = [0, 1, 2, 3, 4];
	if (down === 'spe') allowed = [1, 2, 3];
	else if (up === 'spe') allowed = [0, 4];
	const t = T[allowed.includes(variant % T.length) ? variant % T.length : allowed[variant % allowed.length]]; const evs = {}; for (const s of STATS) evs[s] = t[s] || 0; return evs;
}

// ---- team <-> paste ----------------------------------------------------------------------------------
function fromPaste(paste) {
	return Teams.import(paste).map(s => ({ species: s.species, item: s.item, ability: s.ability, nature: s.nature || 'Hardy',
		moves: s.moves.slice(), evs: Object.assign({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, s.evs || {}), gender: s.gender }));
}
function toSets(team) { return team.map(m => ({ name: '', species: m.species, item: m.item, ability: m.ability, nature: m.nature, moves: m.moves, evs: m.evs, ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }, level: 50, gender: m.gender || '' })); }
const toPaste = team => Teams.export(toSets(team));
const pack = team => Teams.pack(toSets(team));
function valid(team) { try { return !validator.validateTeam(toSets(team)); } catch (e) { return false; } }

// calculated spreads (benchmark.js) — loaded lazily
let _bench = null; const bench = () => _bench || (_bench = require('./benchmark.js'));

// ---- set coherence: Choice items can't use Protect/status sensibly; Assault Vest can't use status at all --
const PROTECTS = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct']);
const isChoice = item => /^Choice /.test(item || '');
function badMoves(mon) {
	if (!isChoice(mon.item) && mon.item !== 'Assault Vest') return [];
	return mon.moves.filter(m => { const d = dex.moves.get(m); return d.category === 'Status' && !(d.id === 'trick' && isChoice(mon.item)); });
}
// swap Protect/status moves on a Choice / Assault Vest set for the species' most-used real attacks
function repair(mon, db) {
	const bad = badMoves(mon); if (!bad.length) return true;
	const d = db.species[mon.species]; if (!d) return false;
	const attacks = d.moves.map(x => x.v).filter(v => !mon.moves.includes(v) && dex.moves.get(v).category !== 'Status');
	for (const b of bad) { const a = attacks.shift(); if (!a) return false; mon.moves[mon.moves.indexOf(b)] = a; }
	return true;
}
// two self-Protect moves (Protect + Detect, Spiky Shield…) share one consecutive-use counter: the second is a dead slot
const SELF_PROTECT = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct']);
const twoProtects = m => m.moves.filter(x => SELF_PROTECT.has(dex.moves.get(x).id)).length > 1;
const coherent = team => team.every(m => !badMoves(m).length && !twoProtects(m));

// ---- mutation: change ONE piece, using only pieces seen in real teams --------------------------------
// opts.keepSpreads: never use template spreads (yours are calculated benchmarks); a nature change is then only
// allowed if the stat it lowers has no points in it. opts.threats ([{mon, w}] from the real field): spread
// changes become calculated benchmarks — survive one real attack 16/16 with the fewest points, rest to
// offense/Speed — and Pokémon swapped in get a calculated spread instead of a template.
function mutate(team, db, rng, locks = [], opts = {}) {
	const t = team.map(m => Object.assign({}, m, { moves: m.moves.slice(), evs: Object.assign({}, m.evs) }));
	// lock slots: 'mon' freezes the whole set; 'species' keeps the Pokémon but lets its set evolve; else one piece
	const locked = (i, what, val) => locks.some(l => l.species === t[i].species.replace(/-.*$/, '') &&
		(l.slot === 'mon' || (l.slot === 'species' && what === 'mon') || (l.slot === what && (!l.value || l.value === val))));
	const pickW = arr => { const t2 = arr.reduce((a, x) => a + x.w, 0); let u = rng() * t2; for (const x of arr) { u -= x.w; if (u <= 0) return x.v; } return arr[0] && arr[0].v; };
	for (let tries = 0; tries < 30; tries++) {
		const i = Math.floor(rng() * t.length); const d = db.species[t[i].species];
		// opts.megaMoves adds "move the Mega" (one step: stone off one Pokémon, onto another / a new Mega Pokémon);
		// opts.structure doubles the odds of whole-Pokémon swaps and Mega moves (partner / Mega exploration)
		let kind = Math.floor(rng() * (opts.megaMoves ? (opts.structure ? 9 : 7) : 6)); if (kind === 7) kind = 5; if (kind === 8) kind = 6;
		if (kind <= 1 && d) {                                             // move (twice as likely: most real changes are moves)
			const j = Math.floor(rng() * 4); const old = t[i].moves[j]; if (locked(i, 'move', old)) continue;
			const cand = withSynergy(d, t[i].species, t, i).filter(x => !t[i].moves.includes(x.v)); if (!cand.length) continue;
			t[i].moves[j] = pickW(cand); if (badMoves(t[i]).length) { t[i].moves[j] = old; continue; }
			return { team: t, change: `${t[i].species}: ${old} → ${t[i].moves[j]}` };
		}
		if (kind === 2 && d) {                                            // item (Item Clause: not held by a teammate)
			if (locked(i, 'item', t[i].item)) continue;
			// with Mega moves on, a plain item change never adds a second Mega stone (stones move via the Mega move)
			const cand = d.items.filter(x => x.v !== t[i].item && !t.some(o => o.item === x.v) && !(opts.megaMoves && isStone(x.v))); if (!cand.length) continue;
			const old = t[i].item, oldMoves = t[i].moves.slice(); t[i].item = pickW(cand);
			if (!repair(t[i], db)) { t[i].item = old; t[i].moves = oldMoves; continue; }
			const swapped = t[i].moves.filter(m => !oldMoves.includes(m));
			return { team: t, change: `${t[i].species}: ${old} → ${t[i].item}${swapped.length ? ` (+ ${swapped.join(', ')} over ${oldMoves.filter(m => !t[i].moves.includes(m)).join(', ')})` : ''}` };
		}
		if (kind === 3 && d) {                                            // nature (spread re-fitted to the role)
			if (locked(i, 'nature', t[i].nature)) continue;
			const cand = d.natures.filter(x => x.v !== t[i].nature); if (!cand.length) continue;
			const old = t[i].nature; t[i].nature = pickW(cand);
			const down = (NAT[t[i].nature] || [])[1];
			if (opts.freeSpreads && down && t[i].evs[down] > 2) {
				// free spreads (GA): the nature may cut a stat that has points — re-fit with a team-aware calculated
				// benchmark (template only if no benchmark fits)
				const r = opts.threats ? bench().benchmarkSpread(t[i], opts.threats, rng) : null;
				t[i].evs = r ? r.evs : spreadFor(t[i].nature, t[i].moves);
				return { team: t, change: `${t[i].species}: ${old} → ${t[i].nature} nature (spread → ${r ? r.label : STATS.filter(s => t[i].evs[s]).map(s => t[i].evs[s] + ' ' + s).join('/')})` };
			}
			if (opts.keepSpreads) { if (down && t[i].evs[down] > 2) { t[i].nature = old; continue; } }
			else t[i].evs = spreadFor(t[i].nature, t[i].moves);
			return { team: t, change: `${t[i].species}: ${old} → ${t[i].nature} nature` };
		}
		if (kind === 4 && opts.freeSpreads && rng() < 0.4) {               // free spread tweak: move points between stats
			if (locked(i, 'spread')) continue;
			// never shift points into an attacking stat the set doesn't use (Sp. Atk on an all-physical Terrakion, Attack
			// on a special attacker; Body Press / Foul Play don't use Attack): every point has to do something
			const mv = t[i].moves.map(m => dex.moves.get(m));
			const usesAtk = mv.some(m => m.category === 'Physical' && !m.overrideOffensiveStat && !m.overrideOffensivePokemon), usesSpa = mv.some(m => m.category === 'Special');
			const from = STATS.filter(s => t[i].evs[s] >= 4), to = STATS.filter(s => t[i].evs[s] <= 28 && !(s === 'atk' && !usesAtk) && !(s === 'spa' && !usesSpa));
			if (!from.length || !to.length) continue;
			const a = from[Math.floor(rng() * from.length)], b = to.filter(s => s !== a)[Math.floor(rng() * Math.max(1, to.filter(s => s !== a).length))]; if (!b) continue;
			const n = Math.min([4, 8, 12, 16][Math.floor(rng() * 4)], t[i].evs[a], 32 - t[i].evs[b]); if (n <= 0) continue;
			t[i].evs[a] -= n; t[i].evs[b] += n;
			const nm = s => ({ hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' })[s];
			return { team: t, change: `${t[i].species}: spread −${n} ${nm(a)} → +${n} ${nm(b)}` };
		}
		if (kind === 4 && opts.threats) {                                 // calculated spread: survive a real threat 16/16
			if (locked(i, 'spread')) continue;
			const r = bench().benchmarkSpread(t[i], opts.threats, rng); if (!r) continue;
			if (JSON.stringify(r.evs) === JSON.stringify(t[i].evs)) continue;
			t[i].evs = r.evs; return { team: t, change: `${t[i].species}: spread → ${r.label}` };
		}
		if (kind === 4) {                                                 // spread template
			if (opts.keepSpreads || locked(i, 'spread')) continue;
			const v = Math.floor(rng() * 5); t[i].evs = spreadFor(t[i].nature, t[i].moves, v);
			return { team: t, change: `${t[i].species}: spread → ${STATS.filter(s => t[i].evs[s]).map(s => t[i].evs[s] + ' ' + s).join('/')}` };
		}
		if (kind === 5) {                                                 // swap in a whole Pokémon (a real tournament set)
			if (locked(i, 'mon')) continue;
			const have = new Set(t.map(m => baseOf(m.species)));
			const cand = db.list.filter(s => !have.has(baseOf(s))).map(s => ({ v: s, w: opts.structure ? Math.sqrt(db.species[s].teams) : db.species[s].teams }));
			const sp = pickW(cand); const old = t[i].species;
			if (opts.megaMoves) {
				// varied set; no second Mega stone (Mega changes go through the Mega move below)
				const r = newSet(db, sp, rng, t, i, { threats: opts.threats }); if (!r) continue;
				t[i] = r.set; return { team: t, change: `${old} → ${setLabel(r.set)}${r.how ? ` (${r.how})` : ''}`, swap: [{ i, from: old }] };
			}
			const set = standardSet(db, sp, rng); if (!set) continue;
			if (t.some((o, k) => k !== i && o.item === set.item)) { const alt = db.species[sp].items.find(x => !t.some((o, k) => k !== i && o.item === x.v)); if (!alt) continue; set.item = alt.v; }
			if (!repair(set, db)) continue;
			let how = '';
			if (opts.threats) { const r = bench().benchmarkSpread(set, opts.threats, rng); if (r) { set.evs = r.evs; how = ` (${r.label})`; } }
			t[i] = set; return { team: t, change: `${old} → ${sp}${how}`, swap: [{ i, from: old }] };
		}
		if (kind === 6 && opts.megaMoves) {                               // move the Mega (one step)
			const tt = t.map(m => Object.assign({}, m, { moves: m.moves.slice(), evs: Object.assign({}, m.evs) }));
			const h = tt.findIndex(m => isStone(m.item)); const cur = h >= 0 ? tt[h].item : null;
			if (h >= 0 && locked(h, 'item', tt[h].item)) continue;
			const cand = megaList(db).filter(x => x.stone !== cur).map(x => ({ v: x, w: opts.structure ? Math.sqrt(x.w) : x.w }));
			const pk = pickW(cand); if (!pk) continue;
			let j = tt.findIndex(m => baseOf(m.species) === baseOf(pk.species)), what;
			const swap = [];
			if (j >= 0) {                                                   // already on the team: it takes the stone
				if (locked(j, 'item', tt[j].item)) continue;
				if (tt[j].species !== pk.species) continue;                    // a different forme can't hold this stone
				tt[j].item = pk.stone; if (!repair(tt[j], db)) continue; what = `${tt[j].species} takes ${pk.stone}`;
			} else {                                                        // a new Mega Pokémon joins
				const free = tt.map((_, k) => k).filter(k => !locked(k, 'mon'));
				if (!free.length) continue;
				j = h >= 0 && free.includes(h) && rng() < 0.5 ? h : free[Math.floor(rng() * free.length)];
				const r = newSet(db, pk.species, rng, tt, j, { stone: pk.stone, threats: opts.threats }); if (!r) continue;
				const old = tt[j].species; tt[j] = r.set; swap.push({ i: j, from: old });
				what = `${old} → ${setLabel(r.set)}${r.how ? ` (${r.how})` : ''}`;
			}
			if (h >= 0 && h !== j && isStone(tt[h].item)) {                  // the old Mega holder gets a normal item
				const it = plainItem(db, tt[h], tt, h); if (!it) continue;
				tt[h].item = it; if (!repair(tt[h], db)) continue; what += `; ${tt[h].species} @ ${it}`;
			}
			if (tt.some((m, a) => tt.some((o, b) => b !== a && o.item === m.item))) continue;
			return { team: tt, change: `Mega → ${pk.species}: ${what}`, swap, mega: true };
		}
	}
	return null;
}

// ---- fitness: real Champions games, GameplanBot on both sides, sides swapped ---------------------
// Modes (EVO_MODE, set before workers start):
//   'ots'    open team sheets, best of 1 (default, the original behaviour)
//   'bo3'    open team sheets, BEST OF 3: a "game" is a whole series; the loser of each game re-picks its bring
//   'ladder' closed team sheets, best of 1: both bots only know the moves a foe has REVEALED (rest guessed
//            from ladder usage), and bring/leads are picked without seeing the opponent's sets
let _modeOverride = null; function setMode(m) { _modeOverride = m || null; }     // the app sets it directly
const MODE = () => _modeOverride || (typeof process !== 'undefined' && process.env && process.env.EVO_MODE) || 'ots';
let _hidden = false;
function ensureHiddenPrior() {
	if (_hidden) return; _hidden = true;
	let lt = null; try { lt = require('../human/ladder-teams.json'); } catch (e) { return; }
	const cnt = {};
	for (const t of lt.teams) for (const set of Teams.import(t.paste) || []) {
		const sp = dex.species.get(set.species); const k = sp.baseSpecies || sp.name; const c = cnt[k] || (cnt[k] = {});
		for (const m of set.moves) { const id = dex.moves.get(m).id; c[id] = (c[id] || 0) + t.seen; }
	}
	const table = {}; for (const [k, c] of Object.entries(cnt)) table[k] = Object.entries(c).sort((a, b) => b[1] - a[1]).map(x => x[0]);
	require('../gameplan-bot.js').setHiddenPrior(table);
}
function play1(packedA, packedB, aIsP1, seed, cfgA, cfgB) {
	const b = newBattle(aIsP1 ? packedA : packedB, aIsP1 ? packedB : packedA, seed);
	let guard = 0;
	while (!b.ended && guard++ < 400) { const p = pending(b); if (!p.length) break; const picks = p.map(s => [s.id, policyChoice(b, s.id, (s.id === 'p1') === aIsP1 ? cfgA : cfgB)]); for (const [id, c] of picks) submit(b, id, c); }
	if (!b.ended) return 0.5;
	return (b.winner === b.sides[aIsP1 ? 0 : 1].name) ? 1 : 0;
}
function play(packedA, packedB, aIsP1, seed) {
	const mode = MODE();
	if (mode === 'ladder') { ensureHiddenPrior(); return play1(packedA, packedB, aIsP1, seed, { hidden: true }, { hidden: true }); }
	if (mode === 'bo3') {
		let wa = 0, wb = 0, lost = null;
		for (let g = 0; g < 3 && wa < 2 && wb < 2; g++) {
			const r = play1(packedA, packedB, g % 2 === 0 ? aIsP1 : !aIsP1, [seed[0] + 7919 * g, seed[1], seed[2], seed[3]], lost === 'A' ? { vary: true } : null, lost === 'B' ? { vary: true } : null);
			if (r === 1) { wa++; lost = 'B'; } else if (r === 0) { wb++; lost = 'A'; } else lost = null;
		}
		return wa > wb ? 1 : wb > wa ? 0 : 0.5;
	}
	return play1(packedA, packedB, aIsP1, seed, null, null);
}
// the ladder field from replays (human/ladder-teams.json): one representative team per archetype
// (most seen, complete sheets first), weighted by how often that archetype was seen on ladder
function ladderField(minSeen = 3) {
	const lt = require('../human/ladder-teams.json'); const by = {};
	for (const t of lt.teams) { const a = by[t.archetype] || (by[t.archetype] = { name: t.archetype, seen: 0, best: null }); a.seen += t.seen;
		if (!a.best || (t.complete && !a.best.complete) || (t.complete === a.best.complete && t.seen > a.best.seen)) a.best = t; }
	return Object.values(by).filter(a => a.seen >= minSeen).sort((a, b) => b.seen - a.seen).map(a => ({ name: a.name, paste: a.best.paste, w: a.seen }));
}
// per-opponent, per-game results (1 / 0.5 / 0); same seeds for every team at the same seedBase -> paired
function winRateGames(packed, opponents, games, seedBase = 1, search = false) {
	return opponents.map((op, k) => { const gk = Array.isArray(games) ? games[k] : games; const out = [];
		for (let g = 0; g < gk; g++) out.push((search ? playSearch : play)(packed, pickVariant(op, g), g % 2 === 0, [seedBase + k * 97 + g, 3, 5, 7])); return out; });
}
// an opponent may be a list of spread variants (Limitless/replays show no spreads): game g uses variant
// floor(g/2) mod n, so both sides of a pairing see the same spread and every team faces the same schedule
const pickVariant = (op, g) => Array.isArray(op) ? op[Math.floor(g / 2) % op.length] : op;
// spread variants of one opponent team: as auto-filled, bulky offense (32 HP / 32 attack), speed-creep
function spreadVariants(team) {
	const out = [pack(team)];
	for (const v of [1, 4]) {
		const t = team.map(m => { const evs = spreadFor(m.nature, m.moves, v); return Object.assign({}, m, { evs }); });
		if (valid(t)) out.push(pack(t));
	}
	return out;
}
// per-opponent win rates (same seeds for every team evaluated with the same seedBase -> paired comparisons)
function winRateVec(packed, opponents, games, seedBase = 1, search = false) {
	// games: a number, or one count per opponent (common archetypes get more games)
	return opponents.map((op, k) => { let s = 0; const games_k = Array.isArray(games) ? games[k] : games; if (!games_k) return 0.5; for (let g = 0; g < games_k; g++) s += (search ? playSearch : play)(packed, pickVariant(op, g), g % 2 === 0, [seedBase + k * 97 + g, 3, 5, 7]); return s / games_k; });
}
// crossover: a child that takes each changed Pokémon from either of two children of the same parent
// (only when they changed different slots), so two half-good ideas can combine into one change
function crossover(parent, a, b) {
	const ch = kid => kid.team.map((m, i) => JSON.stringify(m) !== JSON.stringify(parent[i]) ? i : -1).filter(i => i >= 0);
	const ia = ch(a), ib = ch(b); if (!ia.length || !ib.length || ia.some(i => ib.includes(i))) return null;
	const t = parent.map((m, i) => ia.includes(i) ? a.team[i] : ib.includes(i) ? b.team[i] : m);
	if (t.some((m, i) => t.some((o, j) => j !== i && o.item === m.item))) return null;     // Item Clause
	return { team: t, change: `${a.change} + ${b.change}` };
}
// real tournament frequency of a meta archetype (named by its Mega holders): pairing count for 2+ Megas,
// else the Mega's team count — so fitness = expected win rate in the actual field, not a flat average
function archetypeWeight(name, RESULTS) {
	const megas = name.split(' / ').map(x => x.trim());
	if (megas.length >= 2) {
		const ws = []; for (let i = 0; i < megas.length; i++) for (let j = i + 1; j < megas.length; j++) { const pr = RESULTS.pairs[[megas[i], megas[j]].sort().join(' + ')]; if (pr) ws.push(pr.teams); }
		if (ws.length) return Math.max(3, Math.min(...ws));
		// an untracked pairing is rare: a fifth of the less-used Mega (same rule gen-meta ranks by)
		const t = megas.map(x => (RESULTS.megas[x] || { teams: 0 }).teams);
		return Math.max(3, Math.round(Math.min(...t) / 5));
	}
	const m = RESULTS.megas[megas[0]]; return Math.max(3, m ? m.teams : 3);
}
// win rate of `packed` vs a list of opponent packed teams, `games` per opponent (even = both sides)
function winRate(packed, opponents, games, seedBase = 1) {
	let s = 0, n = 0;
	opponents.forEach((op, k) => { for (let g = 0; g < games; g++) { s += play(packed, op, g % 2 === 0, [seedBase + k * 97 + g, 3, 5, 7]); n++; } });
	return n ? s / n : 0.5;
}

// confirmation with a smarter pilot: one-turn search (opponent modelled by what ladder humans click) on
// BOTH sides. It always weighs Protect as a simultaneous-move option, so sets that only win because the
// rules bot under-uses Protect get exposed here. Slow (~1 s/turn) — for the finalist only.
// The pilot is the HYBRID bot (search + the current policy-net.json), so every network the self-play gate
// accepts automatically sharpens this check; falls back to the ladder-click prior if no net is available.
let _search = null, _prior = null, _net = null;
// extra search options that won their gates (set by the caller, e.g. { halving: true })
let SMART_OPTS = {}; function setSmartOpts(o) { SMART_OPTS = o || {}; }
try { if (typeof process !== 'undefined' && process.env && process.env.GA_SMART_OPTS) SMART_OPTS = JSON.parse(process.env.GA_SMART_OPTS); } catch (e) {}   // workers inherit env
function playSearch(packedA, packedB, aIsP1, seed, cfg) {
	if (!_search) {
		_search = require('../search/search.js').searchTurn; _prior = require('../human/move-prior.json');
		try { const { PolicyNet } = require('../human/policy-net.js'); _net = PolicyNet.fromJSON(require('../human/policy-net.json')); } catch (e) { _net = null; }
	}
	// full strength by default (the same settings the bot gates use); GA_SEARCH=fast for the old cheap pilot
	const fast = typeof process !== 'undefined' && process.env && process.env.GA_SEARCH === 'fast';
	const base = fast ? { k: 3, kFoe: 3, perMon: 2, samples: 1, horizon: 2 } : { k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3 };
	const c = Object.assign(base, _net ? { net: _net } : { prior: _prior }, SMART_OPTS, cfg || {});
	const b = newBattle(aIsP1 ? packedA : packedB, aIsP1 ? packedB : packedA, seed); let guard = 0;
	while (!b.ended && guard++ < 400) {
		const p = pending(b); if (!p.length) break;
		const picks = p.map(s => {
			const req = s.activeRequest; let ch = null;
			const perish = s.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
			if (req.active && !req.forceSwitch && !req.teamPreview && !perish) { try { const r = _search(b, s.id, c); ch = r && r.best && r.best.choice; } catch (e) {} }
			// team preview: simulate a few bring/lead options (preview search won its gate 62% ± 9.8)
			return [s.id, ch || policyChoice(b, s.id, req.teamPreview && MODE() !== 'ladder' ? { previewSearch: 2 } : undefined)];
		});
		for (const [id, ch] of picks) submit(b, id, ch);
	}
	if (!b.ended) return 0.5;
	return (b.winner === b.sides[aIsP1 ? 0 : 1].name) ? 1 : 0;
}
function winRateSearch(packed, opponents, games, seedBase = 1, cfg) {
	let s = 0, n = 0;
	opponents.forEach((op, k) => { for (let g = 0; g < games; g++) { s += playSearch(packed, op, g % 2 === 0, [seedBase + k * 97 + g, 3, 5, 7], cfg); n++; } });
	return n ? s / n : 0.5;
}
function mulberry(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

module.exports = { playSearch, abilitiesOf, canLearn, GENERIC, dexSpecies: sp => dex.species.get(sp), isStone, megaList, sampleSet, newSet, setLabel, setSmartOpts, ladderField, MODE, setMode, spreadVariants, buildDB, standardSet, spreadFor, fromPaste, toPaste, pack, valid, coherent, repair, mutate, crossover, archetypeWeight, play, winRate, winRateVec, winRateGames, winRateSearch, mulberry, FORMAT };
