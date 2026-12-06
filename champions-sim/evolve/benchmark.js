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
// build the full spread around a solved benchmark: bulk exactly as solved, then offense, then Speed
function spreadAround(mon, bulk) {
	const evs = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
	evs.hp = bulk.hp; evs[bulk.defStat] = bulk[bulk.defStat];
	let left = 66 - bulk.total;
	const cats = mon.moves.map(m => dex.moves.get(m)).filter(m => m.category !== 'Status');
	const phys = cats.filter(m => m.category === 'Physical' && m.id !== 'bodypress').length, spec = cats.filter(m => m.category === 'Special').length;
	const press = mon.moves.some(m => dex.moves.get(m).id === 'bodypress');
	const off = press && !phys && !spec ? null : (phys > spec ? 'atk' : spec ? 'spa' : null);
	if (off) { const add = Math.min(32 - evs[off], left); evs[off] += add; left -= add; }
	const nat = dex.natures.get(mon.nature);
	if (nat.minus !== 'spe' && left > 0) { const add = Math.min(32, left); evs.spe += add; left -= add; }
	return evs;
}
// GA operator: pick a real threat this mon can be made to survive, solve it, rebuild the spread.
// threats = [{ mon (set), w (how often its team shows up) }]
function benchmarkSpread(mon, threats, rng, tries = 14) {
	const pool = threats.filter(t => t.mon.species !== mon.species);
	const tot = pool.reduce((a, t) => a + t.w, 0); if (!tot) return null;
	for (let i = 0; i < tries; i++) {
		let u = rng() * tot, th = pool[0]; for (const t of pool) { u -= t.w; if (u <= 0) { th = t; break; } }
		const attacks = th.mon.moves.filter(m => { const d = dex.moves.get(m); return d.category !== 'Status' && !['bodypress', 'foulplay', 'counter', 'mirrorcoat', 'metalburst', 'superfang', 'ruination', 'endeavor'].includes(d.id); });
		if (!attacks.length) continue;
		const mv = attacks[Math.floor(rng() * attacks.length)];
		let s; try { s = solve(th.mon, mv, mon); } catch (e) { continue; }
		if (!s || s.total === 0) continue;                                 // impossible, or already survives with no bulk
		const evs = spreadAround(mon, s);
		const atkName = (megaOf(th.mon) || th.mon.species);
		return { evs, label: `survive ${atkName}'s ${dex.moves.get(mv).name} 16/16 → ${s.hp} HP / ${s[s.defStat]} ${s.defStat === 'def' ? 'Def' : 'SpD'}, rest ${STATS.filter(k => !['hp', s.defStat].includes(k) && evs[k]).map(k => evs[k] + ' ' + k).join(' / ') || 'unassigned'}` };
	}
	return null;
}
module.exports = { solve, benchmarkSpread, spreadAround, hpOf, stOf };
