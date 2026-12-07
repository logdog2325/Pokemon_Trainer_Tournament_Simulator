/*
 * Head-to-head of whole teams with the SMART bot (deterministic search pilot on both sides): every team plays the
 * same 24 most-faced archetypes with the same dice, so the gaps come from the teams, not luck or search noise.
 *   node champions-sim/evolve/team-compare.mjs <teams.md|paste.txt>... [--games 8] [--format bo3|ladder]
 * A .md file contributes every ```-fenced paste in it (labelled by the line before the fence).
 */
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url'; import { createRequire } from 'module';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const core = require('./evolve-core.js');
if (!isMainThread) {
	const { packed, opponents, games, seed } = workerData;
	parentPort.postMessage(core.winRateSearch(packed, opponents, games, seed));
} else {
	const args = process.argv.slice(2);
	const gi = args.indexOf('--games'); const SG = gi >= 0 ? +args.splice(gi, 2)[1] : 8;
	const fi = args.indexOf('--format'); const FMT = fi >= 0 ? args.splice(fi, 2)[1] : 'bo3';
	process.env.EVO_MODE = FMT;
	const { META } = await import('../meta-teams.mjs'); const { autospread } = await import('../autospread.mjs');
	const w = {}; new Function('window', fs.readFileSync(path.join(__dirname, '..', '..', 'champions-team-building', 'app', 'results-data.js'), 'utf8'))(w);
	const field = (FMT === 'ladder' ? core.ladderField().map(x => ({ name: x.name, p: x.paste, w: x.w })) : Object.entries(META).map(([name, p]) => ({ name, p })))
		.map(x => { try { const t = core.fromPaste(autospread(x.p)); return core.valid(t) ? { name: x.name, team: t, w: x.w != null ? x.w : core.archetypeWeight(x.name, w.RESULTS) } : null; } catch (e) { return null; } }).filter(Boolean);
	const top = field.map((x, i) => [x.w, i]).sort((a, b) => b[0] - a[0]).slice(0, 24).map(x => x[1]);
	const ops = top.map(i => [].concat(core.spreadVariants(field[i].team))[0]);
	const N = os.cpus().length;
	const run = packed => { const k = Math.ceil(ops.length / N); const chunks = []; for (let i = 0; i < ops.length; i += k) chunks.push({ o: ops.slice(i, i + k), off: i });
		return Promise.all(chunks.map(c => new Promise((res, rej) => { const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { packed, opponents: c.o, games: SG, seed: 31000 + c.off * 97 } }); wk.on('message', res); wk.on('error', rej); })))
			.then(rs => rs.reduce((a, r, j) => a + r * chunks[j].o.length, 0) / ops.length); };
	const teams = [];
	for (const f of args) {
		const txt = fs.readFileSync(f, 'utf8');
		if (/```/.test(txt)) { const re = /([^\n]*)\n```\n([\s\S]*?)```/g; let m; while ((m = re.exec(txt))) teams.push({ label: (m[1] || path.basename(f)).replace(/^#+\s*/, '').trim() || path.basename(f), paste: m[2] }); }
		else teams.push({ label: path.basename(f), paste: txt });
	}
	console.log(`# smart-bot comparison: ${teams.length} teams x ${ops.length} archetypes x ${SG} games (same dice for every team)`);
	for (const t of teams) {
		const team = core.fromPaste(t.paste); if (!core.valid(team)) { console.log(`${t.label}: does not validate — skipped`); continue; }
		const v = await run(core.pack(team)); t.v = v;
		console.log(`${(100 * v).toFixed(1)}%  ${t.label}`);
	}
}
