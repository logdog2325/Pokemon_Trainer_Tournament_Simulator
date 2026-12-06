/*
 * What do top ladder players do differently? Per-action rates for 1500+ players vs everyone under 1350,
 * and for game WINNERS vs LOSERS, from public Showdown replays.
 *   node champions-sim/human/profile-players.mjs <replayDir> [--md out.md]
 */
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { Dex } = require('../../pokemon-showdown/dist/sim');
const dex = Dex.mod('championsregmd');
const args = process.argv.slice(2); const dir = args[0]; const mdIdx = args.indexOf('--md'); const MD = mdIdx >= 0 ? args[mdIdx + 1] : null;
const PROT = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct']);
const SPEED = new Set(['trickroom', 'tailwind', 'icywind', 'electroweb']);
const groups = {}; const g = k => (groups[k] = groups[k] || { games: 0, actions: 0, turns: 0, c: {} });
const add = (G, k, n = 1) => { G.c[k] = (G.c[k] || 0) + n; };
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
	let log; try { log = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).log; } catch (e) { continue; }
	const names = {}, rating = {}; let winner = null, turn = 0, afterFaint = false; const lastProt = {};
	const per = { p1: { a: 0, turns: 0, c: {} }, p2: { a: 0, turns: 0, c: {} } };
	let targets = { p1: [], p2: [] };
	const bump = (s, k) => { per[s].c[k] = (per[s].c[k] || 0) + 1; };
	for (const line of log.split('\n')) {
		const p = line.split('|');
		if (p[1] === 'player' && p[3]) { names[p[2]] = p[3]; if (+p[5]) rating[p[2]] = +p[5]; }
		else if (p[1] === 'win') winner = p[2] === names.p1 ? 'p1' : p[2] === names.p2 ? 'p2' : null;
		else if (p[1] === 'turn') {
			for (const s of ['p1', 'p2']) { if (targets[s].length === 2 && targets[s][0] && targets[s][0] === targets[s][1]) bump(s, 'double-target'); if (targets[s].length === 2) bump(s, '_targetTurns'); }
			targets = { p1: [], p2: [] }; turn = +p[2]; afterFaint = false; per.p1.turns++; per.p2.turns++;
		}
		else if (p[1] === 'faint') afterFaint = true;
		else if (p[1] === 'move' && !line.includes('[from]') && turn > 0) {
			const s = p[2].slice(0, 2); const m = dex.moves.get(p[3]); per[s].a++;
			if (PROT.has(m.id)) { bump(s, lastProt[p[2].slice(0, 3)] ? 'Protect twice in a row' : 'Protect'); }
			lastProt[p[2].slice(0, 3)] = PROT.has(m.id);
			if (m.id === 'fakeout') bump(s, 'Fake Out');
			if (SPEED.has(m.id)) bump(s, 'speed control');
			if (m.target === 'allAdjacentFoes' || m.target === 'allAdjacent') bump(s, 'spread attack');
			if (m.category === 'Status' && !PROT.has(m.id) && !SPEED.has(m.id)) bump(s, 'other status');
			if (m.basePower && ['normal', 'any', 'adjacentFoe'].includes(m.target) && p[4] && p[4].slice(0, 2) !== s) targets[s].push(p[4].slice(0, 3)); else targets[s].push(null);
		} else if (p[1] === 'switch' && turn > 0 && !afterFaint) { const s = p[2].slice(0, 2); per[s].a++; bump(s, 'voluntary switch'); }
		else if (p[1] === '-mega' && turn > 0) bump(p[2].slice(0, 2), turn === 1 ? 'Mega on turn 1' : 'Mega later');
	}
	if (!winner) continue;
	for (const s of ['p1', 'p2']) {
		const keys = [s === winner ? 'winners' : 'losers'];
		const r = rating[s] || 0; if (r >= 1500) keys.push('1500+'); else if (r && r < 1350) keys.push('<1350');
		for (const k of keys) { const G = g(k); G.games++; G.actions += per[s].a; G.turns += per[s].turns; for (const [c, n] of Object.entries(per[s].c)) add(G, c, n); }
	}
}
const cats = ['Protect', 'Protect twice in a row', 'voluntary switch', 'spread attack', 'double-target', 'Fake Out', 'speed control', 'other status', 'Mega on turn 1', 'Mega later'];
const rate = (G, c) => c === 'double-target' ? (G.c[c] || 0) / (G.c._targetTurns || 1) : /^Mega/.test(c) ? (G.c[c] || 0) / G.games : (G.c[c] || 0) / (G.actions || 1);
const fmt = x => (100 * x).toFixed(1) + '%';
const cols = ['1500+', '<1350', 'winners', 'losers'];
const out = [`| per action (Mega: per game; double-target: turns both actives attack one foe) | ${cols.map(c => `${c} (${(groups[c] || {}).games || 0})`).join(' | ')} |`, `|---|${cols.map(() => '---').join('|')}|`];
for (const c of cats) out.push(`| ${c} | ${cols.map(k => groups[k] ? fmt(rate(groups[k], c)) : '-').join(' | ')} |`);
out.push(`| turns per game | ${cols.map(k => groups[k] ? (groups[k].turns / groups[k].games).toFixed(1) : '-').join(' | ')} |`);
console.log(out.join('\n'));
if (MD) fs.writeFileSync(MD, `# What top Reg M-D ladder players do differently\n\nFrom public Showdown replays in ${dir.split('/').pop()}. Columns: players rated 1500+, players under 1350, game winners, game losers.\n\n${out.join('\n')}\n`);
