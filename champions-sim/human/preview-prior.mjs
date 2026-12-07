/*
 * Team preview learned from replays: what real players BRING and LEAD, per species and per opposing species.
 *
 *   node champions-sim/human/preview-prior.mjs <replayDir> [out=champions-sim/human/preview-prior.json]
 *
 * From each replay: both sides' six (|poke| lines), every species that actually switched in (brought), and
 * the two that started on the field (leads). Counts are rating-weighted (a 1600 player's bring counts ~3x a
 * 1200 player's) and kept per species (overall) and per (species, opposing species) pair, so the bot can ask
 * "how often do strong players bring Sceptile into a team with Raichu?". Base species only (Megas folded in).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const [dir, outArg] = process.argv.slice(2);
if (!dir) { console.error('usage: preview-prior.mjs <replayDir> [out]'); process.exit(2); }
const OUT = outArg || path.join(__dirname, 'preview-prior.json');
const base = s => s.split(',')[0].replace(/-Mega(-[XYZ])?$/, '').replace(/-\*$/, '').trim();

const sp = {};            // species -> { six, bring, lead }
const vs = {};            // "S|F" -> { six, bring, lead }
const add = (o, k, f, w) => { const e = o[k] || (o[k] = { six: 0, bring: 0, lead: 0 }); e[f] += w; };
let games = 0;
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
	let rep; try { rep = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
	const six = { p1: [], p2: [] }, brought = { p1: new Set(), p2: new Set() }, lead = { p1: new Set(), p2: new Set() }, rating = { p1: 1300, p2: 1300 };
	let started = false;
	for (const l of (rep.log || '').split('\n')) {
		const p = l.split('|'); const t = p[1];
		if (t === 'player' && +p[5]) rating[p[2]] = +p[5];
		else if (t === 'poke') six[p[2]].push(base(p[3]));
		else if (t === 'turn') started = true;
		else if (t === 'switch' || t === 'drag') {
			const s = p[2].slice(0, 2), name = base(p[3]);
			// match the switched-in forme back to the preview entry (e.g. Urshifu-* / Tatsugiri-* in preview)
			const hit = six[s].find(x => x === name || name.startsWith(x + '-') || x.startsWith(name)) || name;
			brought[s].add(hit); if (!started) lead[s].add(hit);
		}
	}
	if (six.p1.length < 6 || six.p2.length < 6 || brought.p1.size < 3 || brought.p2.size < 3) continue;
	games++;
	for (const s of ['p1', 'p2']) {
		const o = s === 'p1' ? 'p2' : 'p1'; const w = Math.max(0.3, Math.min(3, (rating[s] - 1000) / 200));
		for (const m of six[s]) {
			add(sp, m, 'six', w); if (brought[s].has(m)) add(sp, m, 'bring', w); if (lead[s].has(m)) add(sp, m, 'lead', w);
			for (const fo of new Set(six[o])) { const k = m + '|' + fo; add(vs, k, 'six', w); if (brought[s].has(m)) add(vs, k, 'bring', w); if (lead[s].has(m)) add(vs, k, 'lead', w); }
		}
	}
}
const r3 = x => Math.round(x * 1000) / 1000;
const pack = o => Object.fromEntries(Object.entries(o).filter(([, e]) => e.six >= 2).map(([k, e]) => [k, [r3(e.six), r3(e.bring), r3(e.lead)]]));
fs.writeFileSync(OUT, JSON.stringify({ games, builtAt: new Date().toISOString().slice(0, 10), species: pack(sp), vs: pack(vs) }));
console.log(`preview prior: ${games} games, ${Object.keys(sp).length} species, ${Object.keys(vs).length} pairs -> ${OUT}`);
