/*
 * Turn a coach-team.mjs run into the app's Coach report (champions-team-building/app/coach/<id>.json) and register it
 * in coach/index.json. Replays recorded by record-games.mjs (arena/replays/<id>.json) are linked per matchup.
 *
 *   node champions-sim/evolve/coach-report.mjs <paste.txt> <coach.json> <opponents.json> <id> "<title>" [replays.json]
 */
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const core = require('./evolve-core.js');
const APP = path.join(__dirname, '..', '..', 'champions-team-building', 'app');

const [pastePath, coachPath, oppPath, id, title, replayPath] = process.argv.slice(2);
if (!id) { console.error('usage: coach-report.mjs <paste> <coach.json> <opponents.json> <id> "<title>" [replays.json]'); process.exit(2); }
const paste = fs.readFileSync(pastePath, 'utf8'); const team = core.fromPaste(paste); const names = team.map(m => m.species);
const coach = JSON.parse(fs.readFileSync(coachPath, 'utf8'));
const opps = Object.fromEntries(JSON.parse(fs.readFileSync(oppPath, 'utf8')).map(o => [o.name, o]));
const replays = replayPath && fs.existsSync(replayPath) ? JSON.parse(fs.readFileSync(replayPath, 'utf8')).games : [];

const wr = gs => gs.length ? gs.reduce((a, g) => a + g.won, 0) / gs.length : null;
const pct = x => x == null ? null : Math.round(100 * x);
const planObj = o => ({ code: o, lead: [names[o[0] - 1], names[o[1] - 1]], back: [names[o[2] - 1], names[o[3] - 1]] });
const tally = (arr, fn) => { const o = {}; for (const x of arr) for (const k of [].concat(fn(x) || [])) o[k] = (o[k] || 0) + 1; return Object.entries(o).sort((a, b) => b[1] - a[1]); };
const KEY = ['Coaching', 'Dragon Dance', 'Trick Room', 'Tailwind', 'Follow Me', 'Quick Guard', 'Calm Mind', 'Heal Pulse', 'Roost', 'Flip Turn'];

// how a plan wins: Mega, turn-1 plays, key moves, length — from its winning games (vs its losing games)
function howItWins(games) {
	const wins = games.filter(g => g.won === 1 && g.me), losses = games.filter(g => g.won === 0 && g.me);
	const keyRate = set => Object.fromEntries(KEY.map(k => [k, set.length ? set.filter(g => Object.keys(g.me.moves).some(m => m.endsWith(': ' + k))).length / set.length : 0]));
	const kw = keyRate(wins), kl = keyRate(losses);
	return {
		wins: wins.length, losses: losses.length,
		mega: tally(wins, g => g.me.megas.length ? g.me.megas.map(m => `${m} (turn ${g.me.megaTurn})`) : 'no Mega').slice(0, 3).map(([k, n]) => ({ what: k, n })),
		turn1: tally(wins, g => g.me.t1.length ? g.me.t1.slice().sort().join(' + ') : null).slice(0, 3).map(([k, n]) => ({ what: k, n })),
		keyMoves: KEY.filter(k => kw[k] > 0).map(k => ({ move: k, inWins: pct(kw[k]), inLosses: losses.length ? pct(kl[k]) : null })).sort((a, b) => b.inWins - a.inWins).slice(0, 5),
		oppLeads: tally(games.filter(g => g.opp), g => g.opp.leads.slice().sort().join(' + ')).slice(0, 2).map(([k, n]) => ({ what: k, n })),
		avgTurnsWin: wins.length ? +(wins.reduce((a, g) => a + g.turns, 0) / wins.length).toFixed(1) : null,
	};
}

const matchups = coach.opponents.map(name => {
	const o = opps[name] || {}; const nat = (coach.natural.find(n => n.opp === name) || { games: [] }).games;
	const plans = coach.confirm.filter(c => c.opp === name).map(c => ({ ...planObj(c.plan), wr: pct(wr(c.games)), n: c.games.length, finalist: !!c.finalist, how: howItWins(c.games) }))
		.sort((a, b) => (b.finalist - a.finalist) || b.wr - a.wr);
	const screenTop = coach.screen.filter(s => s.opp === name).sort((a, b) => b.wr - a.wr).slice(0, 3).map(s => ({ ...planObj(s.plan), wr: pct(s.wr) }));
	return {
		opp: name, w: o.w || 0, from: o.from || '', mons: o.paste ? core.fromPaste(o.paste).map(m => m.species) : [],
		natural: pct(wr(nat)), naturalHow: howItWins(nat), plans, screenTop,
		replays: replays.map((g, i) => ({ i, g })).filter(x => x.g.opp === name).map(x => ({ index: x.i, won: x.g.won, turns: x.g.turns })),
	};
});
const W = matchups.reduce((a, m) => a + m.w, 0) || 1;
const best = m => (m.plans[0] && m.plans[0].wr != null) ? m.plans[0].wr : m.natural;
const overall = { withBestPlans: Math.round(matchups.reduce((a, m) => a + m.w * (best(m) || 0), 0) / W), natural: Math.round(matchups.reduce((a, m) => a + m.w * (m.natural || 0), 0) / W) };
// the lead to default to when unsure: best field-weighted fast-bot screen result across all archetypes
const byPlan = {}; for (const s of coach.screen) { const m = matchups.find(x => x.opp === s.opp); if (!m) continue; (byPlan[s.plan] = byPlan[s.plan] || [0, 0]); byPlan[s.plan][0] += m.w * s.wr; byPlan[s.plan][1] += m.w; }
const defaults = Object.entries(byPlan).map(([p, [a, b]]) => ({ ...planObj(p), wr: Math.round(100 * a / b) })).sort((a, b) => b.wr - a.wr).slice(0, 3);

const report = {
	id, title, team: names, paste, built: new Date().toISOString().slice(0, 10), replays: replays.length ? `replays/${id}.json` : null,
	method: 'Smart bot on both sides: move search guided by a policy net trained on human Showdown replays (fine-tuned on recent Reg M-D games, weighted toward 1500+ players). '
		+ 'Opponents are real recent top-8 teams, weighted by how often their archetype makes top cut, and they open the way human players of those teams did in replays (a different lead each game). '
		+ 'All 90 of your lead/back plans were screened with the fast bot; ~12 per matchup (screen leaders, the best field-wide plans and the bot\'s own pick) got 4 smart-bot games, and the best 3 got 12 more.',
	overall, defaults, matchups: matchups.sort((a, b) => b.w - a.w),
};
fs.mkdirSync(path.join(APP, 'coach'), { recursive: true });
fs.writeFileSync(path.join(APP, 'coach', `${id}.json`), JSON.stringify(report));
const idxPath = path.join(APP, 'coach', 'index.json');
const idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : [];
const entry = { id, title, team: names, built: report.built, overall: overall.withBestPlans };
const at = idx.findIndex(x => x.id === id); if (at >= 0) idx[at] = entry; else idx.push(entry);
fs.writeFileSync(idxPath, JSON.stringify(idx, null, 1));
console.log(`wrote coach/${id}.json — ${matchups.length} matchups, ${overall.withBestPlans}% weighted with the best plans (bot's own plans ${overall.natural}%)`);
