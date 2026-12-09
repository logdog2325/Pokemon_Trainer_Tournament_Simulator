/*
 * Calculated spreads for the genetic algorithm — every bulk point must buy a guaranteed survival.
 * ---------------------------------------------------------------------------------------------
 * A "benchmark" = a real attacker from the Reg M-D field (its tournament set, Mega-Evolved if it holds the
 * stone, Charizard-Y in sun, Rillaboom's Grass moves in Grassy Terrain, spread moves at 0.75x) using one of
 * its attacks on our Pokémon. The solver finds the FEWEST HP + Def/SpD points so the highest of the 16 damage
 * rolls (no crit) is still below our HP — survive 16/16. Spare points go to the attacking stat, then Speed
 * (never Speed on a -Spe / Trick Room nature); anything left stays unassigned. Damage is the real engine's.
 */
'use strict';
const { Teams, Dex } = require('../../pokemon-showdown/dist/sim');
const { newBattle, advanceToDecision } = require('../search/sync-battle.js');
const dex = Dex.mod('championsregmd');
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const FILLER = { species: 'Pikachu', item: 'Light Ball', ability: 'Static', nature: 'Hardy', moves: ['Protect'], evs: { hp: 2 } };
const toSet = m => ({ name: '', species: m.species, item: m.item, ability: m.ability, nature: m.nature, moves: m.moves, evs: Object.assign({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, m.evs), ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }, level: 50, gender: m.gender || '' });
const packOne = m => Teams.pack([m, FILLER, FILLER, FILLER].map(toSet));
const hpOf = (B, p) => Math.trunc((2 * B + 31 + Math.max(2 * p - 1, 0)) * 50 / 100) + 60;
const stOf = (B, p, n) => Math.trunc((Math.trunc((2 * B + 31 + Math.max(2 * p - 1, 0)) * 50 / 100) + 5) * n);
const natMult = (nature, stat) => { const n = dex.natures.get(nature); return n.plus === stat ? 1.1 : n.minus === stat ? 0.9 : 1; };
const megaOf = m => { const it = dex.items.get(m.item || ''); if (!it.megaStone) return null; const f = typeof it.megaStone === 'string' ? it.megaStone : (it.megaStone[m.species] || Object.values(it.megaStone)[0]); return dex.species.get(f).exists ? f : null; };

// one battle with attacker vs our mon on the field (cached per pair); returns { b, a, d }
const cache = new Map();
function pair(att, def) {
	const key = JSON.stringify([att.species, att.item, att.ability, att.nature, att.evs, def.species, def.item, def.ability, def.nature]);
	if (cache.has(key)) return cache.get(key);
	const b = newBattle(packOne(att), packOne(def), [1, 2, 3, 4]);
	advanceToDecision(b, { p1: { order: '1234' }, p2: { order: '1234' } });
	const a = b.sides[0].active[0], d = b.sides[1].active[0];
	for (const [p, m] of [[a, att], [d, def]]) { const f = megaOf(m); if (f) p.formeChange(f, null, true); p.clearBoosts(); }
	const r = { b, a, d }; if (cache.size > 400) cache.clear(); cache.set(key, r); return r;
}
// highest of the 16 rolls (no crit) of `moveId` with our mon at (hp points, def-stat points)
function maxRoll(P, moveId, defStat, hpP, defP, def) {
	const { b, a, d } = P;
	const base = d.species.baseStats;
	d.maxhp = hpOf(base.hp, hpP); d.hp = d.maxhp;
	d.storedStats[defStat] = stOf(base[defStat], defP, natMult(def.nature, defStat));
	b.field.clearWeather(); b.field.clearTerrain();
	if (/Charizard-Mega-Y/.test(a.species.name)) b.field.setWeather('sunnyday', a);
	const mv0 = dex.moves.get(moveId);
	if (a.species.baseSpecies === 'Rillaboom' && mv0.type === 'Grass') b.field.setTerrain('grassyterrain', a);
	const orig = b.randomizer; b.randomizer = base2 => Math.trunc(base2);    // highest roll (100%)
	const move = b.dex.getActiveMove(moveId); move.willCrit = false;
	if (['allAdjacentFoes', 'allAdjacent'].includes(move.target)) move.spreadHit = true;
	b.activePokemon = a; b.activeTarget = d; b.activeMove = move;
	b.singleEvent('ModifyType', move, null, a, d, move, move); b.singleEvent('ModifyMove', move, null, a, d, move, move);
	b.runEvent('ModifyType', a, d, move, move); b.runEvent('ModifyMove', a, d, move);
	// ability immunities (Flash Fire, Levitate, Water Absorb, Lightning Rod...) live in TryHit / immunity
	// checks that getDamage skips — a blocked hit needs no bulk at all
	if (!d.runImmunity(move, false) || b.singleEvent('TryHit', d.getAbility(), d.abilityState, d, a, move) === null) { b.randomizer = orig; return { dmg: 0, hp: d.maxhp }; }
	const dm = b.actions.getDamage(a, d, move, true);
	b.randomizer = orig;
	return { dmg: typeof dm === 'number' ? dm : 0, hp: d.maxhp };
}
// KO benchmark: fewest attacking points so our move OHKOs `target` on EVERY roll (the lowest roll, 85%, still
// KOs). Our mon is the attacker here. Returns { pts, stat } or null (impossible at 32 / already KOs at 0).
function koPoints(mon, moveId, target) {
	const mv = dex.moves.get(moveId); if (mv.category === 'Status') return null;
	const stat = mv.overrideOffensiveStat || (mv.category === 'Physical' ? 'atk' : 'spa');
	if (mv.overrideOffensivePokemon === 'target') return null;
	const P = pair(mon, target); const { b, a, d } = P;
	const at = pts => {
		a.storedStats[stat] = stOf(a.species.baseStats[stat], pts, natMult(mon.nature, stat)); d.hp = d.maxhp;
		b.field.clearWeather(); b.field.clearTerrain();
		if (/Charizard-Mega-Y/.test(a.species.name)) b.field.setWeather('sunnyday', a);
		if (a.species.baseSpecies === 'Rillaboom' && mv.type === 'Grass') b.field.setTerrain('grassyterrain', a);
		const orig = b.randomizer; b.randomizer = base2 => Math.trunc(Math.trunc(base2 * 85) / 100);    // LOWEST roll
		const move = b.dex.getActiveMove(moveId); move.willCrit = false;
		if (['allAdjacentFoes', 'allAdjacent'].includes(move.target)) move.spreadHit = true;
		b.activePokemon = a; b.activeTarget = d; b.activeMove = move;
		b.singleEvent('ModifyType', move, null, a, d, move, move); b.singleEvent('ModifyMove', move, null, a, d, move, move);
		b.runEvent('ModifyType', a, d, move, move); b.runEvent('ModifyMove', a, d, move);
		let dmg = 0;
		if (d.runImmunity(move, false) && b.singleEvent('TryHit', d.getAbility(), d.abilityState, d, a, move) !== null) { const r = b.actions.getDamage(a, d, move, true); dmg = typeof r === 'number' ? r : 0; }
		b.randomizer = orig; return dmg >= d.maxhp;
	};
	if (at(0)) return null;          // already a guaranteed OHKO with no investment
	for (let p = 1; p <= 32; p++) if (at(p)) return { pts: p, stat };
	return null;
}
// fewest HP + Def/SpD points that survive the max roll; null if impossible (or not needed: { total: 0 })
function solve(att, moveId, def) {
	const mv = dex.moves.get(moveId); if (mv.category === 'Status') return null;   // incl. variable-power moves (Heavy Slam, Low Kick)
	const defStat = mv.category === 'Physical' && !mv.overrideDefensiveStat ? 'def' : (mv.overrideDefensiveStat || 'spd');
	const P = pair(att, def);
	const at = (h, x) => { const r = maxRoll(P, moveId, defStat, h, x, def); return r.dmg < r.hp; };
	if (at(0, 0)) return { hp: 0, [defStat]: 0, total: 0, defStat };
	if (!at(32, 32)) return null;
	for (let t = 1; t <= 64; t++) for (let h = Math.min(32, t); h >= Math.max(0, t - 32); h--) if (at(h, t - h)) return { hp: h, [defStat]: t - h, total: t, defStat };
	return null;
}
// the attacker's STRONGEST hit on our Pokémon (no investment), as a benchmark candidate:
// { mv, defStat, frac (max roll / HP at 0 points) } or null
function bestAttack(att, def) {
	let best = null;
	for (const m of att.moves) {
		const d = dex.moves.get(m); if (d.category === 'Status' || SKIP.includes(d.id)) continue;
		const defStat = d.category === 'Physical' && !d.overrideDefensiveStat ? 'def' : (d.overrideDefensiveStat || 'spd');
		let r; try { r = maxRoll(pair(att, def), m, defStat, 0, 0, def); } catch (e) { continue; }
		const frac = r.dmg / r.hp; if (!best || frac > best.frac) best = { mv: m, defStat, frac };
	}
	return best;
}
// two benchmarks at once (one physical, one special): HP is shared, so search HP and take the fewest
// Def + SpD that survive each — fewest total points overall
function solve2(attP, mvP, attS, mvS, def) {
	const PP = pair(attP, def), PS = pair(attS, def);
	const ok = (P, mv, st, h, x) => { const r = maxRoll(P, mv, st, h, x, def); return r.dmg < r.hp; };
	let best = null;
	for (let h = 0; h <= 32; h++) {
		let d = 0; while (d <= 32 && !ok(PP, mvP, 'def', h, d)) d++;
		let sp = 0; while (sp <= 32 && !ok(PS, mvS, 'spd', h, sp)) sp++;
		if (d > 32 || sp > 32) continue;
		const total = h + d + sp; if (total > 66) continue;
		if (!best || total < best.total) best = { hp: h, def: d, spd: sp, total };
	}
	return best;
}
// Speed benchmark: fewest Speed points to outspeed `target` (its real Speed incl. Mega base); null if impossible
function speedPoints(mon, target) {
	const me = dex.species.get(megaOf(mon) || mon.species), them = dex.species.get(megaOf(target) || target.species);
	const theirs = stOf(them.baseStats.spe, (target.evs && target.evs.spe) || 0, natMult(target.nature, 'spe'));
	for (let p = 0; p <= 32; p++) if (stOf(me.baseStats.spe, p, natMult(mon.nature, 'spe')) > theirs) return { pts: p, theirs };
	return null;
}
// build the full spread around a solved benchmark: bulk exactly as solved, then offense, then Speed
function spreadAround(mon, bulk, speedFirst = 0) {
	const evs = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
	evs.hp = bulk.hp; if (bulk.defStat) evs[bulk.defStat] = bulk[bulk.defStat]; else { evs.def = bulk.def || 0; evs.spd = bulk.spd || 0; }
	let left = 66 - bulk.total;
	if (speedFirst) { const add = Math.min(speedFirst, left, 32); evs.spe += add; left -= add; }
	const cats = mon.moves.map(m => dex.moves.get(m)).filter(m => m.category !== 'Status');
	const phys = cats.filter(m => m.category === 'Physical' && m.id !== 'bodypress').length, spec = cats.filter(m => m.category === 'Special').length;
	const press = mon.moves.some(m => dex.moves.get(m).id === 'bodypress');
	// Body Press hits off Defense: Defense comes before any Attack
	if (press) { const add = Math.min(32 - evs.def, left); evs.def += add; left -= add; }
	const off = press && !phys && !spec ? null : (phys > spec ? 'atk' : spec ? 'spa' : null);
	if (off) { const add = Math.min(32 - evs[off], left); evs[off] += add; left -= add; }
	const nat = dex.natures.get(mon.nature);
	if (nat.minus !== 'spe' && left > 0) { const add = Math.min(32 - evs.spe, left); evs.spe += add; left -= add; }
	fillBulk(evs, left);
	return evs;
}
// never waste points: whatever offense/Speed can't take goes into HP, then the defenses
function fillBulk(evs, left) {
	for (const k of ['hp', 'def', 'spd']) { if (left <= 0) break; const add = Math.min(32 - evs[k], left); evs[k] += add; left -= add; }
	return left;
}
// GA operator: pick real threat(s) this mon can be made to survive, solve, optionally add a Speed benchmark,
// rebuild the spread. threats = [{ mon (set), w (how often its team shows up) }]
const SKIP = ['bodypress', 'foulplay', 'counter', 'mirrorcoat', 'metalburst', 'superfang', 'ruination', 'endeavor'];
// draw a MEANINGFUL threat: a field attacker (weighted by how often you face it AND how badly that archetype beats
// you) using its strongest hit on this Pokémon — only if that hit KOs with no bulk but is survivable with bulk
function drawAttack(pool, tot, rng, cat, def) {
	for (let k = 0; k < 10; k++) {
		let u = rng() * tot, th = pool[0]; for (const t of pool) { u -= t.w; if (u <= 0) { th = t; break; } }
		const ba = def ? bestAttack(th.mon, def) : null;
		if (!ba || ba.frac < 1) continue;                                         // doesn't KO anyway: nothing to buy
		const d = dex.moves.get(ba.mv); if (cat && d.category !== cat) continue;
		return { th, mv: ba.mv };
	}
	return null;
}
const nm = th => megaOf(th.mon) || th.mon.species;
function benchmarkSpread(mon, threats, rng, tries = 14) {
	const pool = threats.filter(t => t.mon.species !== mon.species);
	const tot = pool.reduce((a, t) => a + t.w, 0); if (!tot) return null;
	const nat = dex.natures.get(mon.nature);
	for (let i = 0; i < tries; i++) {
		let bulk, label, ko = null;
		// KO line first (35%): the fewest Atk/SpA points that OHKO a real field Pokémon 16/16 with one of our attacks
		if (rng() < 0.35) {
			const attacks = mon.moves.filter(m => dex.moves.get(m).category !== 'Status');
			// target: weighted like threats (common + archetypes you lose to); move: whichever OHKOs with the fewest points
			for (let k = 0; k < 6 && !ko && attacks.length; k++) {
				let u = rng() * tot, t = pool[0]; for (const x of pool) { u -= x.w; if (u <= 0) { t = x; break; } }
				let best = null;
				for (const mv of attacks) { try { const r = koPoints(mon, mv, t.mon); if (r && r.pts <= 32 && (!best || r.pts < best.pts)) best = Object.assign(r, { move: dex.moves.get(mv).name }); } catch (e) {} }
				if (best) ko = Object.assign(best, { target: nm(t) });
			}
		}
		try {
			if (rng() < 0.4) {                                           // two benchmarks: one physical + one special
				const a = drawAttack(pool, tot, rng, 'Physical', mon), b = drawAttack(pool, tot, rng, 'Special', mon); if (!a || !b) continue;
				const s2 = solve2(a.th.mon, a.mv, b.th.mon, b.mv, mon); if (!s2 || s2.total === 0) continue;
				bulk = s2; label = `survive ${nm(a.th)}'s ${dex.moves.get(a.mv).name} + ${nm(b.th)}'s ${dex.moves.get(b.mv).name} 16/16 → ${s2.hp} HP / ${s2.def} Def / ${s2.spd} SpD`;
			} else {
				const a = drawAttack(pool, tot, rng, null, mon); if (!a) continue;
				const s1 = solve(a.th.mon, a.mv, mon); if (!s1 || s1.total === 0) continue;
				bulk = s1; label = `survive ${nm(a.th)}'s ${dex.moves.get(a.mv).name} 16/16 → ${s1.hp} HP / ${s1[s1.defStat]} ${s1.defStat === 'def' ? 'Def' : 'SpD'}`;
			}
		} catch (e) { continue; }
		// with a KO line, bulk must fit next to it (66 points total)
		if (ko && bulk.total + ko.pts > 66) continue;
		// Speed benchmark (not on -Spe natures): outspeed a real field Pokémon with the points left
		let sp = 0;
		if (nat.minus !== 'spe' && rng() < 0.5) {
			const left = 66 - bulk.total - (ko ? ko.pts : 0);
			for (let k = 0; k < 6; k++) {
				const t = pool[Math.floor(rng() * pool.length)]; const r = speedPoints(mon, t.mon);
				if (r && r.pts > 0 && r.pts <= Math.min(32, left)) { sp = r.pts; label += `; outspeed ${nm(t)} (${r.theirs}) with ${r.pts} Spe`; break; }
			}
		}
		let evs;
		if (ko) {
			// KO-benchmarked offense: exactly the KO points, bulk as solved, Speed line, leftovers -> Speed (or unassigned)
			evs = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
			evs.hp = bulk.hp; if (bulk.defStat) evs[bulk.defStat] = bulk[bulk.defStat]; else { evs.def = bulk.def || 0; evs.spd = bulk.spd || 0; }
			evs[ko.stat] = ko.pts; let left = 66 - bulk.total - ko.pts;
			if (sp) { evs.spe += Math.min(sp, left); left -= Math.min(sp, left); }
			const sp0 = evs.spe;
			if (nat.minus !== 'spe' && left > 0) { const add = Math.min(32 - evs.spe, left); evs.spe += add; left -= add; }
			// anything still left: more offense on top of the KO line (never into unbenchmarked bulk)
			if (left > 0) { const add = Math.min(32 - evs[ko.stat], left); evs[ko.stat] += add; left -= add; }
			const bulk0 = evs.hp + evs.def + evs.spd; left = fillBulk(evs, left);
			if (evs.hp + evs.def + evs.spd > bulk0) label += `, ${evs.hp + evs.def + evs.spd - bulk0} spare → bulk`;
			label = `OHKO ${ko.target} with ${ko.move} → ${ko.pts} ${ko.stat === 'atk' ? 'Atk' : 'SpA'}; ${label}`;
			const extra = [evs.spe > sp0 ? `${evs.spe - sp0} more spe` : '', evs[ko.stat] > ko.pts ? `${evs[ko.stat] - ko.pts} more ${ko.stat}` : ''].filter(Boolean);
			return { evs, label: label + (extra.length ? ', rest: ' + extra.join(' / ') : '') };
		}
		evs = spreadAround(mon, bulk, sp);
		const rest = STATS.filter(k => !['hp', 'def', 'spd'].includes(k) && evs[k] && !(k === 'spe' && sp && evs.spe === sp)).map(k => evs[k] + ' ' + k);
		return { evs, label: `${label}${rest.length ? ', rest ' + rest.join(' / ') : ''}` };
	}
	return null;
}
module.exports = { koPoints, solve, solve2, speedPoints, benchmarkSpread, spreadAround, hpOf, stOf };
