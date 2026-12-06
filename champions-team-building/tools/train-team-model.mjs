#!/usr/bin/env node
/* Team model: learns from REAL Limitless tournament teams and their records which Pokémon, Megas and
 * pairs win, and writes app/team-model.js for the teambuilder (predicted win rate + teammate suggestions).
 *
 * Model: logistic regression on team features — one weight per species, per Mega (species @ stone) and per
 * species PAIR seen on >= MIN_PAIR teams — fit to every game a team played (each win = 1, each loss = 0),
 * with L2 regularisation so rare Pokémon stay near the field average. Held-out events report log-loss
 * vs predicting the field average, so you can see whether it learned anything real.
 *
 * Usage: node train-team-model.mjs <standings-cache-dir> [out=app/team-model.js]
 */
import fs from "node:fs";
import path from "node:path";

const APP = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "app");
const [DIR, OUTARG] = process.argv.slice(2);
if (!DIR) { console.error("usage: train-team-model.mjs <standings-cache-dir> [out]"); process.exit(2); }
const OUT = OUTARG || path.join(APP, "team-model.js");
const MIN_PAIR = +(process.env.MIN_PAIR || 15), EPOCHS = +(process.env.EPOCHS || 8), LR = 0.05, L2 = +(process.env.L2 || 0.2);

const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const w0 = {}; new Function("window", fs.readFileSync(path.join(APP, "dex-data.js"), "utf8"))(w0);
const BY = {}; for (const d of w0.DEX) BY[norm(d.name)] = d.name;
const ALIAS = { basculegion: "Basculegion-Male", basculegionf: "Basculegion-Female", meowstic: "Meowstic-Male", meowsticf: "Meowstic-Female", floetteeternal: "Floette" };
const dexName = (id, name) => { const k = norm(id); if (BY[k]) return BY[k]; if (ALIAS[k]) return ALIAS[k];
	const parts = String(id || "").split("-"); while (parts.length > 1) { parts.pop(); const h = BY[norm(parts.join(""))]; if (h) return h; } return BY[norm(name)] || null; };
const isStone = it => /ite([ -][XYZ])?$/.test(String(it || "").trim()) && !/eviolite/i.test(it);

// teams: { feats: [..], w, l, event }
const teams = []; const files = fs.readdirSync(DIR).filter(f => f.endsWith(".json"));
for (const f of files) {
	let s; try { s = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { continue; }
	if (!Array.isArray(s)) continue;
	for (const p of s) {
		const dl = p.decklist || []; if (dl.length < 4) continue;
		const r = p.record || {}; const w = r.wins || 0, l = r.losses || 0; if (w + l === 0) continue;
		const sp = [...new Set(dl.map(m => dexName(m.id, m.name)).filter(Boolean))];
		const megas = dl.filter(m => isStone(m.item)).map(m => "M:" + dexName(m.id, m.name));
		teams.push({ sp, megas, w, l, event: f });
	}
}
const pairCount = {};
for (const t of teams) for (let i = 0; i < t.sp.length; i++) for (let j = i + 1; j < t.sp.length; j++) { const k = [t.sp[i], t.sp[j]].sort().join("|"); pairCount[k] = (pairCount[k] || 0) + 1; }
const featsOf = (sp, megas) => { const f = sp.map(x => "S:" + x).concat(megas);
	for (let i = 0; i < sp.length; i++) for (let j = i + 1; j < sp.length; j++) { const k = [sp[i], sp[j]].sort().join("|"); if ((pairCount[k] || 0) >= MIN_PAIR) f.push("P:" + k); } return f; };
for (const t of teams) t.feats = featsOf(t.sp, t.megas);

const events = [...new Set(teams.map(t => t.event))].sort();
const testEv = new Set(events.filter((_, i) => i % 6 === 0));
const train = teams.filter(t => !testEv.has(t.event)), test = teams.filter(t => testEv.has(t.event));
const W = {}; let bias = 0;
const sig = z => 1 / (1 + Math.exp(-z));
const score = f => f.reduce((a, k) => a + (W[k] || 0), bias);
const totW = train.reduce((a, t) => a + t.w, 0), totG = train.reduce((a, t) => a + t.w + t.l, 0); bias = Math.log(totW / (totG - totW));
for (let ep = 0; ep < EPOCHS; ep++) {
	for (let i = train.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [train[i], train[j]] = [train[j], train[i]]; }
	for (const t of train) {
		const p = sig(score(t.feats)); const g = (t.w + t.l) * p - t.w;   // gradient of the binomial log-likelihood
		const step = LR / (1 + ep * 0.1) / Math.max(1, (t.w + t.l) / 4);
		for (const k of t.feats) W[k] = (W[k] || 0) - step * (g + L2 * (W[k] || 0) * 10);
	}
}
const ll = (set, pred) => { let s = 0, n = 0; for (const t of set) { const p = Math.min(0.99, Math.max(0.01, pred(t))); s -= t.w * Math.log(p) + t.l * Math.log(1 - p); n += t.w + t.l; } return s / n; };
const fieldP = totW / totG;
const llModel = ll(test, t => sig(score(t.feats))), llBase = ll(test, () => fieldP);
console.log(`${files.length} events, ${teams.length} teams (${train.length} train / ${test.length} held-out in ${testEv.size} events)`);
console.log(`held-out log-loss: model ${llModel.toFixed(4)} vs field average ${llBase.toFixed(4)} (${llModel < llBase ? "model better" : "no better than average"})`);

const round = o => Object.fromEntries(Object.entries(o).filter(([, v]) => Math.abs(v) > 0.005).map(([k, v]) => [k, +v.toFixed(4)]));
const spTeams = {}; for (const t of teams) for (const s of t.sp) spTeams[s] = (spTeams[s] || 0) + 1;
const model = { bias: +bias.toFixed(4), w: round(W), teams: spTeams,
	meta: { events: files.length, teams: teams.length, heldOutLogLoss: +llModel.toFixed(4), baselineLogLoss: +llBase.toFixed(4), minPair: MIN_PAIR, builtAt: new Date().toISOString().slice(0, 10) } };
fs.writeFileSync(OUT, `// Team model trained on Limitless tournament teams + records (tools/train-team-model.mjs).\n// Logistic regression: bias + species + Mega + pair weights -> P(win a game). See meta for held-out quality.\nwindow.TEAM_MODEL = ${JSON.stringify(model)};\n`);
const top = Object.entries(W).filter(([k]) => k.startsWith("P:")).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k.slice(2)} ${v.toFixed(2)}`);
console.log("strongest pairs:", top.join(" | "));
console.log(`wrote ${OUT}`);
