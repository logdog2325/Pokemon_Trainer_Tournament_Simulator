/*
 * Does the policy network make GameplanBot stronger? Same real Reg M-D meta teams on both sides, swapped,
 * one side with the net blended in and one on rules only. 50% = no difference.
 *   node champions-sim/net-ladder.mjs [pairs=60]
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { newBattle, policyChoice, pending, submit } = require('./search/sync-battle.js');
import { META } from './meta-teams.mjs';
import { autospread } from './autospread.mjs';
const { Teams } = require(path.join(__dirname, '..', 'pokemon-showdown', 'dist', 'sim'));
const pack = p => Teams.pack(Teams.import(autospread(p)));
const N = +(process.argv[2] || 60); const names = Object.keys(META);
let w = 0, g = 0;
for (let i = 0; i < N; i++) {
	const tA = pack(META[names[(i * 5) % names.length]]), tB = pack(META[names[(i * 5 + 2) % names.length]]);
	for (const netOnA of [true, false]) {
		const b = newBattle(tA, tB, [i + 1, 2, 3, 4]);
		const cfg = { p1: { useNet: netOnA }, p2: { useNet: !netOnA } };
		let guard = 0;
		while (!b.ended && guard++ < 400) { const p = pending(b); if (!p.length) break; const picks = p.map(s => [s.id, policyChoice(b, s.id, cfg[s.id])]); for (const [id, c] of picks) submit(b, id, c); }
		if (!b.ended) continue; g++; if ((b.winner === b.sides[0].name) === netOnA) w++;
	}
}
console.log(`GameplanBot + policy net vs rules-only: ${w}/${g} = ${(100 * w / g).toFixed(1)}%`);
