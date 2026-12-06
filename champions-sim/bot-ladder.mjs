/*
 * Bot ladder: does SearchBot beat GameplanBot? Plays real Reg M-D meta teams against each other,
 * once with SearchBot on team A and once with it on team B, so team strength cancels out and only
 * the piloting differs. Prints SearchBot's win rate (50% = no better than the heuristic).
 *
 *   node champions-sim/bot-ladder.mjs [pairs=20] [k=4] [samples=2] [horizon=3]
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { newBattle, policyChoice, pending, submit } = require('./search/sync-battle.js');
const { searchTurn } = require('./search/search.js');
const { loadPrior } = require('./search-bot.js');
import { META } from './meta-teams.mjs';
import { autospread } from './autospread.mjs';
const { Teams } = require(path.join(__dirname, '..', 'pokemon-showdown', 'dist', 'sim'));

const [pairsArg = '20', kArg = '4', sArg = '2', hArg = '3'] = process.argv.slice(2);
const prior = loadPrior();
const search = { k: +kArg, kFoe: +kArg, perMon: 2, samples: +sArg, horizon: +hArg, prior };
const pack = p => Teams.pack(Teams.import(autospread(p)));
const stats = { ok: 0, fail: 0, err: '' };

// one game on the synchronous driver: the search side runs searchTurn at every move decision,
// everything else (team preview, forced switches, its own Perish Song escape) uses GameplanBot
function game(tA, tB, searchOnA, seed) {
	const b = newBattle(tA, tB, seed);
	let guard = 0;
	while (!b.ended && guard++ < 400) {
		const p = pending(b); if (!p.length) break;
		const picks = p.map(side => {
			const req = side.activeRequest; let choice = null;
			const isSearch = (side.id === 'p1') === searchOnA;
			const perish = side.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
			if (isSearch && req.active && !req.forceSwitch && !req.teamPreview && !perish) {
				try { const r = searchTurn(b, side.id, search); if (r && r.best) { choice = r.best.choice; stats.ok++; } } catch (e) { stats.fail++; stats.err = e.message; choice = null; }
			}
			return [side.id, choice || policyChoice(b, side.id)];
		});
		for (const [id, c] of picks) submit(b, id, c);
	}
	return b.ended ? (b.winner === b.sides[0].name ? 'A' : b.winner === b.sides[1].name ? 'B' : 'tie') : 'tie';
}

const names = Object.keys(META);
let sw = 0, sg = 0; const t0 = Date.now();
for (let i = 0; i < +pairsArg; i++) {
	const a = names[(i * 7) % names.length], b = names[(i * 7 + 3) % names.length];
	const tA = pack(META[a]), tB = pack(META[b]);
	const seed = [i + 1, 7, 13, 29];
	for (const searchOnA of [true, false]) {
		const w = game(tA, tB, searchOnA, seed);
		if (w === 'tie') continue;
		sg++; if ((w === 'A') === searchOnA) sw++;
	}
	process.stdout.write(`\r${i + 1}/${pairsArg} pairs  SearchBot ${sw}/${sg} = ${(100 * sw / sg).toFixed(0)}%  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
console.log(`\nsearch decisions: ${stats.ok} ok, ${stats.fail} failed${stats.err ? ' (' + stats.err + ')' : ''}`);
console.log(`SearchBot vs GameplanBot: ${sw}/${sg} = ${(100 * sw / sg).toFixed(1)}%  [k=${search.k} samples=${search.samples} horizon=${search.horizon}]`);
