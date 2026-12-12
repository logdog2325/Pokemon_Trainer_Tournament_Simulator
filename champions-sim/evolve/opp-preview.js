/*
 * Human-like opponent team preview for coaching runs.
 *   buildOrders(team, replaySides, rates) -> [{ o: '3512', w }]   leads (first two) + back pair, as 1-based slots
 *   pickOrder(orders, seed0)             -> order string, deterministic per game seed (so a recorded game replays)
 * Orders come from real replays of that team (players with >= 5 of its 6 species, else >= 4), weighted by how
 * often humans chose them; teams with too few replays fall back to species-level lead/bring rates.
 */
'use strict';
function mulberry(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// replaySides: [{ team: [species x6], leads: [a, b], brought: [...] }]; rates: { lead: {sp: r}, bring: {sp: r} }
function buildOrders(team, replaySides, rates, max = 12) {
	const idx = s => team.indexOf(s) + 1;
	const overlap = s => team.filter(x => s.team.includes(x)).length;
	let pool = replaySides.filter(s => overlap(s) >= 5); if (pool.length < 20) pool = replaySides.filter(s => overlap(s) >= 4);
	const bringScore = s => (rates.bring[s] || 0.01);
	const cnt = {};
	for (const s of pool) {
		const leads = s.leads.filter(x => team.includes(x)); if (leads.length < 2) continue;
		let back = s.brought.filter(x => team.includes(x) && !leads.includes(x));
		if (back.length < 2) {   // a back Pokémon that never switched in: fill with the team's most-brought remaining
			const rest = team.filter(x => !leads.includes(x) && !back.includes(x)).sort((a, b) => bringScore(b) - bringScore(a));
			back = back.concat(rest).slice(0, 2);
		}
		const o = [...leads.slice(0, 2).map(idx).sort(), ...back.slice(0, 2).map(idx).sort()].join('');
		cnt[o] = (cnt[o] || 0) + 1;
	}
	let orders = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, max).map(([o, w]) => ({ o, w }));
	const n = orders.reduce((a, x) => a + x.w, 0);
	if (n < 8) {   // fallback: species-level rates from every replay
		const all = [];
		for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
			const rest = [0, 1, 2, 3, 4, 5].filter(x => x !== i && x !== j);
			for (let k = 0; k < 4; k++) for (let l = k + 1; l < 4; l++) {
				const w = (rates.lead[team[i]] || 0.01) * (rates.lead[team[j]] || 0.01) * bringScore(team[rest[k]]) * bringScore(team[rest[l]]);
				all.push({ o: `${i + 1}${j + 1}${rest[k] + 1}${rest[l] + 1}`, w });
			}
		}
		orders = all.sort((a, b) => b.w - a.w).slice(0, max);
		const t = orders.reduce((a, x) => a + x.w, 0); orders = orders.map(x => ({ o: x.o, w: +(100 * x.w / t).toFixed(2) }));
		orders.fallback = true;
	}
	return orders;
}
function pickOrder(orders, seed0) {
	if (!orders || !orders.length) return null;
	const r = mulberry((seed0 * 2654435761 + 977) >>> 0)(); const t = orders.reduce((a, x) => a + x.w, 0);
	let u = r * t; for (const x of orders) { u -= x.w; if (u <= 0) return x.o; } return orders[0].o;
}
module.exports = { buildOrders, pickOrder };
