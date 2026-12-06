/*
 * Policy network: P(a player clicks move M | board), trained on rated Showdown replays.
 * ---------------------------------------------------------------------------
 * Input: hashed features of (board view, candidate move) — e.g. "Heatran|Heat Wave", "Heat Wave|foe Rillaboom",
 * "Heat Wave|sun", "Protect|protected last turn", "turn1|Fake Out". Each feature indexes a learned embedding;
 * the bag of embeddings goes through a ReLU hidden layer to one score; a softmax over the Pokémon's options
 * gives click probabilities. Small (hash 2^16 x 16) and dependency-free, so it trains in Node and runs in the app.
 *
 * view = { species, ally, foes: [sp, sp], hp (0-100), foeHp: [..], turn, tr, twMine, twFoe, weather, terrain,
 *          lastMove, megaUsed, foeLast: [m, m], allyHp, allyLast, left: [mine, theirs] }
 * Context features give the WHY, not just the what: is this mon threatened (foes with a super-effective STAB on
 * it), how many foes outspeed it right now (Tailwind / Trick Room aware), is this move super-effective /
 * resisted / immune on each foe, did that foe just Protect, partner HP and last move, Pokémon left per side —
 * and their combinations (e.g. Protect when low + threatened + outsped).
 */
const DIM = 16, HASH = 1 << 16;

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % HASH; }
const bucketHp = h => h > 75 ? 'hi' : h > 40 ? 'mid' : 'lo';
const bucketTurn = t => t <= 1 ? 't1' : t <= 3 ? 't23' : 't4+';
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ---- context: WHY a move is right here (threat, speed, effectiveness), from dex data -------------------
let _dex = null;
const dexOf = () => _dex || (_dex = require('../../pokemon-showdown/dist/sim').Dex.mod('championsregmd'));
const _sp = {}; const spOf = n => _sp[n] || (_sp[n] = dexOf().species.get(n));
// does `att` have a super-effective STAB vs `def`? (the classic "I'm threatened" read)
function seStab(att, def) {
	const A = spOf(att), D = spOf(def); if (!A.exists || !D.exists) return false;
	return A.types.some(t => dexOf().getImmunity(t, D.types) && dexOf().getEffectiveness(t, D.types) > 0);
}
function effBucket(move, foe) {
	const M = dexOf().moves.get(move), F = spOf(foe); if (!M.exists || !F.exists || !M.basePower) return 'na';
	if (!dexOf().getImmunity(M.type, F.types)) return 'immune';
	const e = dexOf().getEffectiveness(M.type, F.types); return e > 0 ? 'se' : e < 0 ? 'res' : 'neu';
}
// how many foes act before me this turn (base Speed, Tailwind doubles, Trick Room flips)
function fasterFoes(v) {
	const me = spOf(v.species); if (!me.exists) return 'u';
	const mine = me.baseStats.spe * (v.twMine ? 2 : 1);
	return String((v.foes || []).filter(f => { if (!f) return false; const F = spOf(f); if (!F.exists) return false;
		const theirs = F.baseStats.spe * (v.twFoe ? 2 : 1); return v.tr ? theirs < mine : theirs > mine; }).length);
}
function context(v) {
	const foes = (v.foes || []).filter(Boolean);
	const thr = foes.filter(f => seStab(f, v.species)).length;             // foes with a super-effective STAB on me
	return { thr: String(thr), spd: fasterFoes(v), hp: bucketHp(v.hp) };
}

// ctx: the net was trained WITH context features (meta.ctx). Older nets get the old feature set, so their
// learned embeddings aren't diluted by features they never saw.
function features(v, move, ctx = true) {
	const m = norm(move), sp = norm(v.species);
	const noCtx = !ctx;
	const c = noCtx ? null : context(v);
	const f = [`m:${m}`, `s:${sp}|m:${m}`, `t:${bucketTurn(v.turn)}|m:${m}`, `hp:${bucketHp(v.hp)}|m:${m}`,
		`tr:${v.tr ? 1 : 0}|m:${m}`, `tw:${v.twMine ? 1 : 0}${v.twFoe ? 1 : 0}|m:${m}`, `w:${norm(v.weather)}|m:${m}`,
		`ter:${norm(v.terrain)}|m:${m}`, `last:${norm(v.lastMove) === m ? 'same' : norm(v.lastMove) ? 'diff' : 'none'}|m:${m}`,
		`lastp:${/protect|detect|shield|bunker/.test(norm(v.lastMove)) ? 1 : 0}|m:${m}`, `a:${norm(v.ally)}|m:${m}`,
		`s:${sp}|t:${bucketTurn(v.turn)}|m:${m}`, `mega:${v.megaUsed ? 1 : 0}|s:${sp}|m:${m}`];
	(v.foes || []).forEach((fo, i) => {
		if (!fo) return; const fn = norm(fo);
		f.push(`f:${fn}|m:${m}`, `s:${sp}|f:${fn}|m:${m}`, `fhp:${bucketHp((v.foeHp || [])[i] ?? 100)}|m:${m}`);
		if (noCtx) return;
		// this move vs this foe: super-effective / resisted / immune, and whether that foe just Protected
		const eb = effBucket(move, fo); const fl = (v.foeLast || [])[i] || '';
		const fprot = /protect|detect|shield|bunker|silktrap/.test(norm(fl)) ? 1 : 0;
		f.push(`eff:${eb}|m:${m}`, `eff:${eb}|fhp:${bucketHp((v.foeHp || [])[i] ?? 100)}|m:${m}`, `fprot:${fprot}|m:${m}`, `fprot:${fprot}|eff:${eb}|m:${m}`);
	});
	if (noCtx) return f.map(hash);
	// the "why": threatened? outsped? low? — and their combinations (Protect when low + threatened + slower, etc.)
	f.push(`thr:${c.thr}|m:${m}`, `spd:${c.spd}|m:${m}`, `thr:${c.thr}|spd:${c.spd}|m:${m}`, `thr:${c.thr}|hp:${c.hp}|m:${m}`,
		`thr:${c.thr}|spd:${c.spd}|hp:${c.hp}|m:${m}`, `s:${sp}|thr:${c.thr}|m:${m}`, `s:${sp}|spd:${c.spd}|m:${m}`,
		`thr:${c.thr}|lastp:${/protect|detect|shield|bunker/.test(norm(v.lastMove)) ? 1 : 0}|m:${m}`);
	if (v.allyHp != null) f.push(`ahp:${v.ally ? bucketHp(v.allyHp) : 'none'}|m:${m}`);
	if (v.allyLast != null) { const al = norm(v.allyLast); f.push(`alast:${/fakeout/.test(al) ? 'fo' : /followme|ragepowder/.test(al) ? 'redir' : /protect|detect/.test(al) ? 'prot' : al ? 'x' : 'none'}|m:${m}`); }
	if (v.left) f.push(`left:${v.left[0]}v${v.left[1]}|m:${m}`, `left:${v.left[0]}v${v.left[1]}|thr:${c.thr}|m:${m}`);
	return f.map(hash);
}

class PolicyNet {
	constructor(w) {
		if (w) { this.E = Float32Array.from(w.E); this.W = Float32Array.from(w.W); this.b = Float32Array.from(w.b); this.v = Float32Array.from(w.v); this.meta = w.meta || {}; this.ctx = this.meta.ctx === true; return; }
		const r = () => (Math.random() - 0.5) * 0.1;
		this.E = new Float32Array(HASH * DIM).map(r); this.W = new Float32Array(DIM * DIM).map(r);
		this.b = new Float32Array(DIM); this.v = new Float32Array(DIM).map(r);
		// new nets use the context features unless CTX=0 (A/B against the old feature set)
		this.ctx = !(typeof process !== 'undefined' && process.env && process.env.CTX === '0'); this.meta = { ctx: this.ctx };
	}
	_forward(idx) {
		const x = new Float32Array(DIM);
		for (const i of idx) for (let d = 0; d < DIM; d++) x[d] += this.E[i * DIM + d];
		const h = new Float32Array(DIM);
		for (let j = 0; j < DIM; j++) { let s = this.b[j]; for (let d = 0; d < DIM; d++) s += this.W[j * DIM + d] * x[d]; h[j] = s > 0 ? s : 0; }
		let y = 0; for (let j = 0; j < DIM; j++) y += this.v[j] * h[j];
		return { x, h, y };
	}
	// probabilities over a Pokémon's options (move names)
	probs(view, options) {
		const ys = options.map(o => this._forward(features(view, o, this.ctx)).y);
		const mx = Math.max(...ys); const e = ys.map(y => Math.exp(y - mx)); const t = e.reduce((a, b) => a + b, 0);
		return e.map(x => x / t);
	}
	// one softmax-cross-entropy SGD step on a decision (options, index of the chosen one)
	// smooth: "zero-avoiding" target (Jaxcalibur) — a little probability stays on every legal option so
	// self-play can't erase rare-but-right moves (Encore, Trick Room reversal, Perish Song)
	train(view, options, chosen, lr = 0.05, l2 = 1e-5, smooth = 0.03) {
		const fs = options.map(o => features(view, o, this.ctx)); const fw = fs.map(f => this._forward(f));
		const mx = Math.max(...fw.map(r => r.y)); const e = fw.map(r => Math.exp(r.y - mx)); const t = e.reduce((a, b) => a + b, 0);
		const p = e.map(x => x / t); const loss = -Math.log(Math.max(p[chosen], 1e-9));
		fw.forEach((r, k) => {
			const tgt = (k === chosen ? 1 - smooth : 0) + smooth / options.length;
			const g = p[k] - tgt; if (Math.abs(g) < 1e-4) return;
			const gh = new Float32Array(DIM);
			for (let j = 0; j < DIM; j++) { if (r.h[j] <= 0) continue; gh[j] = g * this.v[j]; this.v[j] -= lr * (g * r.h[j] + l2 * this.v[j]); }
			const gx = new Float32Array(DIM);
			for (let j = 0; j < DIM; j++) { if (!gh[j]) continue; this.b[j] -= lr * gh[j];
				for (let d = 0; d < DIM; d++) { gx[d] += gh[j] * this.W[j * DIM + d]; this.W[j * DIM + d] -= lr * (gh[j] * r.x[d] + l2 * this.W[j * DIM + d]); } }
			for (const i of fs[k]) for (let d = 0; d < DIM; d++) this.E[i * DIM + d] -= lr * gx[d];
		});
		return loss;
	}
	toJSON() {
		// store only the embedding rows that were ever touched (non-trivial), as a sparse map, to keep the file small
		const rows = {}; for (let i = 0; i < HASH; i++) { let n = 0; for (let d = 0; d < DIM; d++) n += Math.abs(this.E[i * DIM + d]); if (n > DIM * 0.03) rows[i] = Array.from(this.E.subarray(i * DIM, i * DIM + DIM), x => +x.toFixed(4)); }
		return { dim: DIM, hash: HASH, rows, W: Array.from(this.W, x => +x.toFixed(5)), b: Array.from(this.b, x => +x.toFixed(5)), v: Array.from(this.v, x => +x.toFixed(5)), meta: this.meta };
	}
	static fromJSON(j) {
		const E = new Float32Array(HASH * DIM); for (const [i, row] of Object.entries(j.rows)) E.set(row, +i * DIM);
		return new PolicyNet({ E, W: j.W, b: j.b, v: j.v, meta: j.meta });
	}
}

// board view for a live Showdown Battle object (sim side), for one active Pokémon
function viewFromBattle(battle, side, idx) {
	const me = side.active[idx], ally = side.active[idx ^ 1], foeSide = battle.sides.find(s => s !== side);
	const foes = foeSide.active.map(p => p && !p.fainted ? p : null);
	return {
		species: me.baseSpecies.baseSpecies || me.species.name, ally: ally && !ally.fainted ? (ally.baseSpecies.baseSpecies || ally.species.name) : '',
		foes: foes.map(f => f ? (f.baseSpecies.baseSpecies || f.species.name) : ''), hp: 100 * me.hp / me.maxhp,
		foeHp: foes.map(f => f ? 100 * f.hp / f.maxhp : 0), turn: battle.turn, tr: !!battle.field.getPseudoWeather('trickroom'),
		twMine: !!side.sideConditions.tailwind, twFoe: !!foeSide.sideConditions.tailwind, weather: battle.field.weather || '',
		terrain: battle.field.terrain || '', lastMove: me.lastMove ? me.lastMove.name : '', megaUsed: !!side.megaEvolved || false,
		foeLast: foes.map(f => f && f.lastMove ? f.lastMove.name : ''), allyHp: ally && !ally.fainted ? 100 * ally.hp / ally.maxhp : 0,
		allyLast: ally && !ally.fainted && ally.lastMove ? ally.lastMove.name : '',
		left: [side, foeSide].map(sd => sd.pokemon.slice(0, 4).filter(p => !p.fainted).length),
	};
}

module.exports = { PolicyNet, features, viewFromBattle, DIM, HASH };
