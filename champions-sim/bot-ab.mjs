/*
 * A/B gate for GameplanBot rule changes: config A vs config B on real Reg M-D meta teams, same teams and
 * seeds, sides swapped, so only the piloting differs. A change ships only if it wins clearly (>52%).
 *   node champions-sim/bot-ab.mjs '{"humanize":true}' '{"humanize":false}' [pairs=60]
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { newBattle, policyChoice, pending, submit } = require('./search/sync-battle.js');
const { Teams } = require('../pokemon-showdown/dist/sim');
import { META } from './meta-teams.mjs';
import { autospread } from './autospread.mjs';
const [A = '{}', B = '{"humanize":false}', pairsArg = '60'] = process.argv.slice(2);
const cA = JSON.parse(A), cB = JSON.parse(B);
const pack = p => Teams.pack(Teams.import(autospread(p)));
const names = Object.keys(META); let aw = 0, g = 0, ties = 0;
const OFF = +(process.env.ARENA_OFFSET || 0);   // parallel copies play different matchups
for (let i = OFF; i < OFF + +pairsArg; i++) {
	const tA = pack(META[names[(i * 13) % names.length]]), tB = pack(META[names[(i * 29 + 7) % names.length]]);   // coprime strides: every team
	for (const aIsP1 of [true, false]) {
		// the SAME team pair is played with config A on side 1, then config A on side 2
		const b = newBattle(tA, tB, [i + 1, 9, 17, 33]); let guard = 0;
		while (!b.ended && guard++ < 400) {
			const p = pending(b); if (!p.length) break;
			const picks = p.map(s => [s.id, policyChoice(b, s.id, (s.id === 'p1') === aIsP1 ? cA : cB)]);
			for (const [id, c] of picks) submit(b, id, c);
		}
		if (!b.ended || !b.winner || !b.winner.length) { ties++; continue; }
		g++; if ((b.winner === b.sides[0].name) === aIsP1) aw++;
	}
}
const pct = 100 * aw / g, se = 100 * Math.sqrt(0.25 / g);
console.log(`A ${A} vs B ${B}: ${aw}/${g} = ${pct.toFixed(1)}% ± ${(1.96 * se).toFixed(1)} (95%), ${ties} ties/unfinished`);
