#!/usr/bin/env node
/* Build the app's usage sets (app/usage-data.js) from REAL tournament teams — Limitless only.
 *
 * Reads app/results-data.js (written by refresh-limitless.mjs from completed Limitless tournaments)
 * and writes window.USAGE_SETS in the shape the app expects:
 *   { "<DexName>": { moves, movePct, items, abilities, natures, spreads, teammates, wr, src, rank } }
 * Limitless team lists have no stat-point spreads, so `spreads` is empty and the app falls back to
 * its own recommended spread. `rank` is by number of tournament teams (1 = most used).
 *
 * Usage: node usage-from-limitless.mjs [results-data.js] [out usage-data.js]
 */
import fs from "node:fs";
import path from "node:path";

const APP = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "app");
const IN = process.argv[2] || path.join(APP, "results-data.js");
const OUT = process.argv[3] || path.join(APP, "usage-data.js");
const MIN_TEAMS = 3;          // ignore one-off appearances

const w = {}; new Function("window", fs.readFileSync(IN, "utf8"))(w);
const R = w.RESULTS;
if (!R || !R.mons || !R.meta) { console.error("no RESULTS in " + IN); process.exit(1); }
const names = Object.entries(R.mons).filter(([, m]) => m.teams >= MIN_TEAMS).sort((a, b) => b[1].teams - a[1].teams);
if (names.length < 40) { console.error(`ABORT: only ${names.length} species with >= ${MIN_TEAMS} teams`); process.exit(1); }

const out = {};
names.forEach(([name, m], i) => {
  const opt = arr => (arr || []).map(x => x[0]).filter(Boolean);
  out[name] = {
    moves: opt(m.moves).slice(0, 4),
    movePct: Object.fromEntries((m.moves || []).map(x => [x[0], x[1]])),
    items: opt(m.items).slice(0, 3),
    abilities: opt(m.abilities).slice(0, 2),
    natures: opt(m.natures).slice(0, 3),
    spreads: [],
    teammates: opt(m.mates).slice(0, 6),
    wr: m.adjWr != null ? m.adjWr : m.wr,
    teams: m.teams,
    src: "limitless",
    rank: i + 1,
  };
});
const header = `// Tournament usage sets — Pokemon Champions Reg ${R.meta.format} (VGC doubles), from Limitless ONLY.\n`
  + `// Built ${R.meta.generated} from ${R.meta.events} completed tournaments / ${R.meta.teams} teams (results-data.js).\n`
  + `// Per-mon: rank (1 = most teams), shrunk win rate, top moves/items/abilities/natures + teammates. No spreads\n`
  + `// (Limitless doesn't publish them) — the app recommends its own.\n`;
fs.writeFileSync(OUT, header + "window.USAGE_SETS = " + JSON.stringify(out) + ";\n");
console.log(`wrote ${OUT} — ${names.length} species from ${R.meta.teams} Limitless teams`);
