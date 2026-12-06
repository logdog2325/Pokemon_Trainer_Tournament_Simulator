/*
 * Bot vs bot on real Reg M-D meta teams, sides swapped each pair so only the piloting differs.
 *   node champions-sim/bot-arena.mjs <botA> <botB> [pairs=20] [k=4] [samples=2] [horizon=3]
 * bots:  rules  = GameplanBot (hand-written game plan)
 *        search = rules + one-turn search, opponent modelled by the counting prior (move-prior.json)
 *        hybrid = rules + search, opponent modelled by the policy network (policy-net.json)
 *        hybrid@net.json = hybrid with another policy net (compare two nets)
 *        add "+v" (e.g. hybrid+v) to score cut-off look-aheads with the replay-trained value model
 */
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { newBattle, policyChoice, pending, submit } = require('./search/sync-battle.js');
const { searchTurn } = require('./search/search.js');
const { loadPrior } = require('./search-bot.js');
const { PolicyNet } = require('./human/policy-net.js');
import { META } from './meta-teams.mjs';
import { autospread } from './autospread.mjs';
const { Teams } = require(path.join(__dirname, '..', 'pokemon-showdown', 'dist', 'sim'));

const [A = 'hybrid', B = 'rules', pairsArg = '20', kArg = '4', sArg = '2', hArg = '3'] = process.argv.slice(2);
const base = { k: +kArg, kFoe: +kArg, perMon: 2, samples: +sArg, horizon: +hArg };
const prior = loadPrior();
let net = null; try { net = PolicyNet.fromJSON(require('./human/policy-net.json')); } catch (e) {}
let value = null; try { value = require('./human/value-model.json'); } catch (e) {}
// "+v" suffix (search+v, hybrid+v): score cut-off look-aheads with the replay-trained value model
// "hybrid@file.json": hybrid with a different policy net (A/B two nets)
const nets = {}; const netAt = f => nets[f] || (nets[f] = PolicyNet.fromJSON(JSON.parse(fs.readFileSync(f, 'utf8'))));
const cfgOf = bot => { const v = /\+v$/.test(bot) ? { value } : {}; const [b0, file] = bot.replace(/\+v$/, '').split('@');
	return b0 === 'search' ? Object.assign({ prior }, base, v) : b0 === 'hybrid' ? Object.assign({ net: file ? netAt(file) : net }, base, v) : null; };
const pack = p => Teams.pack(Teams.import(autospread(p)));

function choose(b, side, bot) {
	const req = side.activeRequest; const cfg = cfgOf(bot);
	const perish = side.active.some(m => m && m.volatiles && m.volatiles.perishsong && m.volatiles.perishsong.duration <= 1);
	if (cfg && req.active && !req.forceSwitch && !req.teamPreview && !perish) {
		try { const r = searchTurn(b, side.id, cfg); if (r && r.best && r.best.choice) return r.best.choice; } catch (e) {}
	}
	return policyChoice(b, side.id);
}
function game(tA, tB, aIsP1, seed) {
	const b = newBattle(tA, tB, seed); let guard = 0;
	while (!b.ended && guard++ < 400) {
		const p = pending(b); if (!p.length) break;
		const picks = p.map(s => [s.id, choose(b, s, (s.id === 'p1') === aIsP1 ? A : B)]);
		for (const [id, c] of picks) submit(b, id, c);
	}
	return b.ended ? b.winner === b.sides[0].name ? 'p1' : b.winner === b.sides[1].name ? 'p2' : 'tie' : 'tie';
}
const names = Object.keys(META); let aw = 0, g = 0; const t0 = Date.now();
for (let i = 0; i < +pairsArg; i++) {
	const tA = pack(META[names[(i * 7) % names.length]]), tB = pack(META[names[(i * 7 + 3) % names.length]]);
	for (const aIsP1 of [true, false]) {
		const w = game(tA, tB, aIsP1, [i + 1, 7, 13, 29]); if (w === 'tie') continue;
		g++; if ((w === 'p1') === aIsP1) aw++;
	}
}
console.log(`${A} vs ${B}: ${aw}/${g} = ${(100 * aw / g).toFixed(1)}%  (${Math.round((Date.now() - t0) / 1000)}s, k=${base.k} samples=${base.samples} horizon=${base.horizon})`);
