/*
 * Policy network: P(a player clicks move M | board), trained on rated Showdown replays.
 * ---------------------------------------------------------------------------
 * Input: hashed features of (board view, candidate move) — e.g. "Heatran|Heat Wave", "Heat Wave|foe Rillaboom",
 * "Heat Wave|sun", "Protect|protected last turn", "turn1|Fake Out". Each feature indexes a learned embedding;
 * the bag of embeddings goes through a ReLU hidden layer to one score; a softmax over the Pokémon's options
 * gives click probabilities. Small (hash 2^16 x 16) and dependency-free, so it trains in Node and runs in the app.
 *
 * view = { species, ally, foes: [sp, sp], hp (0-100), foeHp: [..], turn, tr, twMine, twFoe, weather, terrain,
 *          lastMove, megaUsed }
 */
const DIM = 16, HASH = 1 << 16;

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % HASH; }
const bucketHp = h => h > 75 ? 'hi' : h > 40 ? 'mid' : 'lo';
const bucketTurn = t => t <= 1 ? 't1' : t <= 3 ? 't23' : 't4+';
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function features(v, move) {
	const m = norm(move), sp = norm(v.species);
	const f = [`m:${m}`, `s:${sp}|m:${m}`, `t:${bucketTurn(v.turn)}|m:${m}`, `hp:${bucketHp(v.hp)}|m:${m}`,
		`tr:${v.tr ? 1 : 0}|m:${m}`, `tw:${v.twMine ? 1 : 0}${v.twFoe ? 1 : 0}|m:${m}`, `w:${norm(v.weather)}|m:${m}`,
		`ter:${norm(v.terrain)}|m:${m}`, `last:${norm(v.lastMove) === m ? 'same' : norm(v.lastMove) ? 'diff' : 'none'}|m:${m}`,
		`lastp:${/protect|detect|shield|bunker/.test(norm(v.lastMove)) ? 1 : 0}|m:${m}`, `a:${norm(v.ally)}|m:${m}`,
		`s:${sp}|t:${bucketTurn(v.turn)}|m:${m}`, `mega:${v.megaUsed ? 1 : 0}|s:${sp}|m:${m}`];
	(v.foes || []).forEach((fo, i) => {
		if (!fo) return; const fn = norm(fo);
		f.push(`f:${fn}|m:${m}`, `s:${sp}|f:${fn}|m:${m}`, `fhp:${bucketHp((v.foeHp || [])[i] ?? 100)}|m:${m}`);
	});
	return f.map(hash);
}

class PolicyNet {
	constructor(w) {
		if (w) { this.E = Float32Array.from(w.E); this.W = Float32Array.from(w.W); this.b = Float32Array.from(w.b); this.v = Float32Array.from(w.v); this.meta = w.meta || {}; return; }
		const r = () => (Math.random() - 0.5) * 0.1;
		this.E = new Float32Array(HASH * DIM).map(r); this.W = new Float32Array(DIM * DIM).map(r);
		this.b = new Float32Array(DIM); this.v = new Float32Array(DIM).map(r); this.meta = {};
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
		const ys = options.map(o => this._forward(features(view, o)).y);
		const mx = Math.max(...ys); const e = ys.map(y => Math.exp(y - mx)); const t = e.reduce((a, b) => a + b, 0);
		return e.map(x => x / t);
	}
	// one softmax-cross-entropy SGD step on a decision (options, index of the chosen one)
	train(view, options, chosen, lr = 0.05, l2 = 1e-5) {
		const fs = options.map(o => features(view, o)); const fw = fs.map(f => this._forward(f));
		const mx = Math.max(...fw.map(r => r.y)); const e = fw.map(r => Math.exp(r.y - mx)); const t = e.reduce((a, b) => a + b, 0);
		const p = e.map(x => x / t); const loss = -Math.log(Math.max(p[chosen], 1e-9));
		fw.forEach((r, k) => {
			const g = p[k] - (k === chosen ? 1 : 0); if (Math.abs(g) < 1e-4) return;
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
	};
}

module.exports = { PolicyNet, features, viewFromBattle, DIM, HASH };
