/*
 * Real ladder teams from public Showdown replays. Champions replays end with |showteam| — both players'
 * full sheets (species, item, ability, 4 moves, nature; no spreads) — when the game shows them. For the rest,
 * the team is REBUILT: all 6 species from team preview, plus every move, item, ability and Mega revealed in
 * the game; only unrevealed slots are filled from usage (full ladder sheets first, then Limitless sets).
 * This builds the opponent FIELD for
 * the closed-team-sheet ladder GA mode: identical teams are merged, each with how often it was seen,
 * its players' average rating, and its win rate. Teams are grouped into archetypes by Mega holder(s).
 *   node champions-sim/human/teams-from-replays.mjs <replayDir...> [--out champions-sim/human/ladder-teams.json]
 */
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { Teams, Dex } = require('../../pokemon-showdown/dist/sim');
const { TeamValidator } = require('../../pokemon-showdown/dist/sim/team-validator');
const dex = Dex.mod('championsregmd');
const args = process.argv.slice(2); const oi = args.indexOf('--out');
const OUT = oi >= 0 ? args.splice(oi, 2)[1] : path.join(path.dirname(new URL(import.meta.url).pathname), 'ladder-teams.json');
const validator = new TeamValidator('gen9championsvgc2026regmd');
const teams = new Map(); let replays = 0, sheets = 0, bad = 0; const pending = [];
for (const dir of args) for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
	let d; try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
	replays++;
	const fmt = /bo3/.test(f) ? 'bo3' : 'bo1';
	const names = {}, rating = {}; let winner = null; const shown = {};
	const prev = { p1: [], p2: [] }; const rev = { p1: {}, p2: {} };     // revealed info per species
	const R = (side, sp) => rev[side][sp] || (rev[side][sp] = { moves: new Set(), item: null, ability: null });
	const nick = { p1: {}, p2: {} };                                     // "p1a: Name" -> species
	const spOf = (who) => { const side = who.slice(0, 2); return nick[side][who.slice(5).trim()] || who.slice(5).trim(); };
	for (const line of (d.log || '').split('\n')) {
		const p = line.split('|');
		if (p[1] === 'player' && p[3]) { names[p[2]] = p[3]; if (+p[5]) rating[p[2]] = +p[5]; }
		else if (p[1] === 'win') winner = p[2] === names.p1 ? 'p1' : p[2] === names.p2 ? 'p2' : null;
		else if (p[1] === 'showteam') shown[p[2]] = line.slice(('|showteam|' + p[2] + '|').length);
		else if (p[1] === 'poke') prev[p[2]].push(dex.species.get(p[3].split(',')[0]).name);
		else if (p[1] === 'switch' || p[1] === 'drag') { const side = p[2].slice(0, 2); const sp = dex.species.get(p[3].split(',')[0]); nick[side][p[2].slice(5).trim()] = (sp.baseSpecies && /Mega/.test(sp.forme || '') ? sp.baseSpecies : sp.name); }
		else if (p[1] === 'move' && !line.includes('[from]')) { const side = p[2].slice(0, 2); R(side, spOf(p[2])).moves.add(dex.moves.get(p[3]).name); }
		else if (p[1] === '-mega') { const side = p[2].slice(0, 2); R(side, spOf(p[2])).item = p[4]; }
		else if (p[1] === '-item' || p[1] === '-enditem') { const side = p[2].slice(0, 2); if (!/\[from\] (move|ability)/.test(line) || p[1] === '-enditem') R(side, spOf(p[2])).item = R(side, spOf(p[2])).item || p[3]; }
		else if (p[1] === '-ability') { const side = p[2].slice(0, 2); R(side, spOf(p[2])).ability = p[3]; }
		const fi = line.match(/\[from\] item: ([^|]+)\|?(?:\[of\] (p[12][ab]): )?/); if (fi && p[2] && /^p[12][ab]:/.test(p[2]) && !/\[of\]/.test(line)) { const side = p[2].slice(0, 2); R(side, spOf(p[2])).item = R(side, spOf(p[2])).item || fi[1]; }
		const fa = line.match(/\[from\] ability: ([^|]+)\|\[of\] (p[12][ab]): ([^|]+)/); if (fa) { const side = fa[2].slice(0, 2); R(side, spOf(fa[2] + ': ' + fa[3])).ability = fa[1]; }
	}
	for (const side of ['p1', 'p2']) if (!shown[side] && prev[side].length >= 4) {
		pending.push({ side, fmt, rating: rating[side], won: winner ? winner === side : null, species: prev[side], rev: rev[side] });
	}
	for (const side of ['p1', 'p2']) {
		if (!shown[side]) continue;
		let sets; try { sets = Teams.unpack(shown[side]); } catch (e) { bad++; continue; }
		if (!sets || sets.length < 4) { bad++; continue; }
		sheets++;
		for (const s of sets) { s.level = 50; s.evs = s.evs || {}; }
		// identity: species + item + ability + moves (order-free)
		const key = sets.map(s => [s.species, s.item, s.ability, [...s.moves].sort().join('/')].join('|')).sort().join('#');
		const t = teams.get(key) || { sets, n: 0, wins: 0, games: 0, ratingSum: 0, rated: 0, formats: {}, complete: true };
		t.n++; t.formats[fmt] = (t.formats[fmt] || 0) + 1;
		if (winner) { t.games++; if (winner === side) t.wins++; }
		if (rating[side]) { t.ratingSum += rating[side]; t.rated++; }
		teams.set(key, t);
	}
}
// ---- rebuild teams from revealed info: fill unrevealed slots from usage (full sheets first, then Limitless)
const usage = {};    // species -> { moves:{}, items:{}, abilities:{}, natures:{} }
const U = sp => usage[sp] || (usage[sp] = { moves: {}, items: {}, abilities: {}, natures: {} });
const bump = (o, k, w = 1) => { if (k) o[k] = (o[k] || 0) + w; };
for (const t of teams.values()) for (const s of t.sets) { const u = U(s.species); s.moves.forEach(m => bump(u.moves, m, 3)); bump(u.items, s.item, 3); bump(u.abilities, s.ability, 3); bump(u.natures, s.nature, 3); }
try { const w = {}; new Function('window', fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'champions-team-building', 'app', 'results-data.js'), 'utf8'))(w);
	const fix = { 'Basculegion-Male': 'Basculegion', 'Basculegion-Female': 'Basculegion-F', 'Floette': 'Floette-Eternal' };
	for (const [nm, m] of Object.entries(w.RESULTS.mons || {})) { const u = U(fix[nm] || nm); for (const [k, c] of m.moves || []) bump(u.moves, k, c); for (const [k, c] of m.items || []) bump(u.items, k, c); for (const [k, c] of m.abilities || []) bump(u.abilities, k, c); for (const [k, c] of m.natures || []) bump(u.natures, k, c); }
} catch (e) { console.error('no Limitless usage:', e.message); }
const top = (o, skip = []) => Object.entries(o).filter(([k]) => !skip.includes(k)).sort((a, b) => b[1] - a[1]).map(x => x[0]);
let rebuilt = 0, dropped = 0;
for (const pd of pending) {
	const usedItems = new Set(Object.values(pd.rev).map(r => r.item).filter(Boolean));
	const sets = pd.species.map(sp => {
		const r = pd.rev[sp] || { moves: new Set(), item: null, ability: null }; const u = U(sp);
		const moves = [...r.moves].slice(0, 4); for (const m of top(u.moves, moves)) { if (moves.length >= 4) break; moves.push(m); }
		let item = r.item; if (!item) { item = top(u.items).find(i => !usedItems.has(i)) || ''; if (item) usedItems.add(item); }
		const ability = r.ability || top(u.abilities)[0] || Object.values(dex.species.get(sp).abilities)[0];
		return { name: '', species: sp, item, ability, nature: top(u.natures)[0] || 'Hardy', moves, evs: {}, level: 50, gender: '' };
	});
	if (sets.some(s => s.moves.length < 1)) { dropped++; continue; }
	const key = 'R:' + sets.map(s => [s.species, s.item, s.ability, [...s.moves].sort().join('/')].join('|')).sort().join('#');
	const t = teams.get(key) || { sets, n: 0, wins: 0, games: 0, ratingSum: 0, rated: 0, formats: {}, complete: false };
	t.n++; t.formats[pd.fmt] = (t.formats[pd.fmt] || 0) + 1; if (pd.won != null) { t.games++; if (pd.won) t.wins++; }
	if (pd.rating) { t.ratingSum += pd.rating; t.rated++; } teams.set(key, t); rebuilt++;
}

const megasOf = sets => sets.filter(s => { const it = dex.items.get(s.item); return it.megaStone; })
	.map(s => { const it = dex.items.get(s.item); const f = typeof it.megaStone === 'string' ? it.megaStone : (it.megaStone[s.species] || Object.values(it.megaStone)[0]); return (f || s.species).replace(/-Mega$/, '').replace(/-Mega-/, '-'); });
const out = [];
for (const t of teams.values()) {
	let errs = null; try { errs = validator.validateTeam(t.sets.map(s => Object.assign({}, s, { evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 } }))); } catch (e) { errs = [String(e)]; }
	if (errs) { dropped++; continue; }
	const mg = megasOf(t.sets);
	out.push({ archetype: mg.length ? [...mg].sort().join(' / ') : t.sets.slice(0, 2).map(s => s.species).join(' + '), seen: t.n, games: t.games, wins: t.wins,
		rating: t.rated ? Math.round(t.ratingSum / t.rated) : null, formats: t.formats, complete: t.complete, paste: Teams.export(t.sets) });
}
// most-seen first; rating breaks ties (a team the strong players bring matters more)
out.sort((a, b) => b.seen - a.seen || (b.rating || 0) - (a.rating || 0));
const arch = {}; for (const t of out) { const a = arch[t.archetype] || (arch[t.archetype] = { teams: 0, seen: 0, wins: 0, games: 0 }); a.teams++; a.seen += t.seen; a.wins += t.wins; a.games += t.games; }
fs.writeFileSync(OUT, JSON.stringify({ meta: { replays, sheets, rebuilt, uniqueTeams: out.length, complete: out.filter(t => t.complete).length, builtAt: new Date().toISOString().slice(0, 10) }, archetypes: arch, teams: out }));
console.log(`${replays} replays -> ${sheets} full team sheets + ${rebuilt} rebuilt from revealed info -> ${out.length} unique valid teams (${out.filter(t => t.complete).length} complete; ${dropped} failed validation, ${bad} unreadable) -> ${OUT}`);
console.log('most-seen archetypes:', Object.entries(arch).sort((a, b) => b[1].seen - a[1].seen).slice(0, 15).map(([k, v]) => `${k} ${v.seen} (${v.games ? Math.round(100 * v.wins / v.games) : '-'}%)`).join(' · '));
