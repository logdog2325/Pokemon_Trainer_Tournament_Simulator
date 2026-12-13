/*
 * One-turn simultaneous-move search (the "lines" engine).
 * ---------------------------------------------------------------------------
 * The same idea the top Reg M-C bots use at play time (mikumiku37, Wolfe_Alt6767):
 *   1. list each side's most plausible joint actions for this turn
 *      (GameplanBot's move scores pick the candidates),
 *   2. for every (our action, their action) pair, copy the battle, force both
 *      choices, and play the copy out with GameplanBot on both sides —
 *      several times with different RNG seeds (rolls, crits, accuracy, speed ties),
 *   3. fill a payoff table of win chances and solve it as a simultaneous game
 *      (regret matching), giving a mixed strategy for both players.
 *
 * Our evaluator is the heuristic bot, not a trained network, so treat the numbers
 * as "how often this line wins against a sensible opponent", not perfect play.
 *
 *   const { searchTurn } = require('./search');
 *   const r = searchTurn(battle, 'p1', { k: 6, samples: 8, horizon: 6 });
 *   r.best, r.table, r.ourStrategy, r.theirStrategy, r.value
 */
const { policyChoice, rollout, clone, PRNG } = require('./sync-battle');
const { GameplanBot } = require('../gameplan-bot.js');

const dummyStream = { write() {}, [Symbol.asyncIterator]() { return { next: () => new Promise(() => {}) }; } };
const RNET = { p1: { useNet: true }, p2: { useNet: true } };
const PROTECTS = new Set(['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark']);

// ---------------------------------------------------------------- candidates
// Per active Pokemon: every legal move (and target), scored by GameplanBot; keep the best few.
function monOptions(battle, sideId, idx, perMon, withSwitch = true) {
	const side = battle.sides.find(s => s.id === sideId);
	const req = side.activeRequest;
	const active = req.active[idx];
	const pm = req.side.pokemon[idx];
	if (!active || pm.condition.endsWith(' fnt') || pm.commanding) return [{ choice: 'pass', label: 'pass', score: 0 }];
	const bot = new GameplanBot(dummyStream, { side: sideId });
	bot._bs = { battle };
	const foes = bot.foeActive();
	const ally = side.active[idx ^ 1];
	const me = side.active[idx];
	const opts = [];
	active.moves.forEach((mv, j) => {
		if (mv.disabled) return;
		const slot = j + 1;
		const m = battle.dex.moves.get(mv.move);
		const s = bot.scoreOption(idx, active, { slot, move: mv.move, target: mv.target }, foes, ally, battle.turn, {});
		// a move aimed at my OWN partner on purpose (Beat Up into Justified): offer that line too
		if (s.ally && s.suffix) opts.push({ choice: `move ${slot}${s.suffix}`, label: `${m.name} → own ${ally.species.name} (boost)`, score: s.score, protect: false, move: m.name });
		if (bot.needsTarget(mv.target)) {
			// one option per foe target, so the search can find "double into X" lines
			for (const f of foes) {
				const t = bot.foeSide.active.indexOf(f) + 1;
				const dmg = bot.estPct(me, m.id, f);
				const hpPct = 100 * f.hp / f.maxhp;
				const score = m.category === 'Status' ? s.score : dmg + (dmg >= hpPct ? 60 : 0);
				opts.push({ choice: `move ${slot} ${t}`, label: `${m.name} → ${f.species.name}`, score, protect: false, move: m.name, target: t });
			}
		} else {
			let suffix = '';
			if (mv.target === 'adjacentAlly') suffix = ` -${(idx ^ 1) + 1}`;
			else if (mv.target === 'adjacentAllyOrSelf') suffix = (ally && !ally.fainted) ? ` -${(idx ^ 1) + 1}` : ` -${idx + 1}`;
			opts.push({ choice: `move ${slot}${suffix}`, label: m.name, score: s.score, protect: PROTECTS.has(m.id), move: m.name });
		}
	});
	opts.sort((a, b) => b.score - a.score);
	const keep = opts.slice(0, perMon);
	const prot = opts.find(o => o.protect);
	if (prot && !keep.includes(prot)) keep.push(prot);       // Protect is always a real option in doubles
	// one switch option (best bench mon) — strong players switch ~9% of actions; never searched before
	if (withSwitch && !active.trapped && !active.maybeTrapped) {
		const j = bot.pickSwitch(req, []);
		if (j) keep.push({ choice: `switch ${j}`, label: `switch → ${req.side.pokemon[j - 1].details.split(',')[0]}`, score: -5, protect: false, isSwitch: true, slot: idx });
	}
	return keep.length ? keep : [{ choice: 'default', label: 'default', score: 0 }];
}

// which active slot (if any) the bot would Mega Evolve this turn — keep that decision fixed
function megaSlot(battle, sideId) {
	const c = policyChoice(battle, sideId) || '';
	const parts = c.split(',').map(s => s.trim());
	return parts.findIndex(p => / mega$/.test(p));
}

// joint actions for a side: cartesian product of per-mon options, best K by summed score,
// always including the plain GameplanBot choice so the search can only improve on it
// Reserved slots (lesson from PokaiTrainer: a shortlist ranked by attack scores dropped Protect on ~half the
// turns it was legal; fixing that was worth +16 points): the best joint line with each mon Protecting and
// the best with a switch always make the cut. With `rank` (the policy net), candidates are ordered by how
// likely a strong player is to pick them instead of by the rules bot's scores.
function jointActions(battle, sideId, k, perMon, rank = null, useReserve = true) {
	const side = battle.sides.find(s => s.id === sideId);
	const n = side.activeRequest.active.length;
	const per = Array.from({ length: n }, (_, i) => monOptions(battle, sideId, i, perMon, useReserve));
	const mega = megaSlot(battle, sideId);
	let combos = [[]];
	for (const opts of per) combos = combos.flatMap(c => opts.map(o => c.concat([o])));
	// both mons can't switch to the same bench slot
	combos = combos.filter(c => { const sw = c.filter(o => o.isSwitch).map(o => o.choice); return new Set(sw).size === sw.length; });
	let joint = combos.map(c => ({
		parts: c,
		choice: c.map((o, i) => o.choice + (i === mega && o.choice.startsWith('move') ? ' mega' : '')).join(', '),
		label: c.map((o, i) => o.label + (i === mega && o.choice.startsWith('move') ? ' (Mega)' : '')).join(' + '),
		score: c.reduce((a, o) => a + o.score, 0),
	})).sort((a, b) => b.score - a.score);
	if (rank) { const w = rank(joint); joint.forEach((j, i) => { j.p = w[i]; }); joint.sort((a, b) => b.p - a.p); }
	const base = policyChoice(battle, sideId);
	const out = [];
	const baseHit = joint.find(j => j.choice === base);
	if (baseHit) out.push(Object.assign({ bot: true }, baseHit));
	const reserve = [];
	if (useReserve) for (let i = 0; i < n; i++) { const pj = joint.find(j => j.parts[i] && j.parts[i].protect); if (pj) reserve.push(pj); }
	const sj = useReserve && joint.find(j => j.parts.some(o => o.isSwitch)); if (sj) reserve.push(sj);
	for (const j of reserve) if (!out.includes(j) && j.choice !== base) out.push(j);
	for (const j of joint) { if (out.length >= k + reserve.length) break; if (!out.includes(j) && j.choice !== base) out.push(j); }
	if (!baseHit && base) out.unshift({ choice: base, label: base, score: 0, bot: true, parts: [] });
	return out.slice(0, Math.max(k + reserve.length + 1, 1));
}

// Mega search: the Mega decision used to be fixed to the rules bot's pick (scored only by its Mega's best hit,
// so e.g. Lightning Rod or Speed in sand never counted). With opts.megaSearch, our top lines are also offered
// with the Mega on each other eligible active mon and with the Mega held, and the rollouts decide.
function megaVariants(battle, sideId, lines) {
	const side = battle.sides.find(s => s.id === sideId);
	const act = (side.activeRequest && side.activeRequest.active) || [];
	const can = act.map(a => !!(a && a.canMegaEvo));
	if (!can.some(Boolean)) return [];
	const extra = [], seen = new Set(lines.map(l => l.choice));
	for (const L of lines) {
		if (!L.choice || L.choice === 'default') continue;
		const parts = L.choice.split(',').map(x => x.trim().replace(/ mega$/, ''));
		const slots = [-1].concat(can.map((c, i) => (c && parts[i] && parts[i].startsWith('move') ? i : null)).filter(x => x !== null));
		for (const m of slots) {
			const ch = parts.map((p, i) => (i === m ? p + ' mega' : p)).join(', ');
			if (seen.has(ch)) continue; seen.add(ch);
			extra.push(Object.assign({}, L, { choice: ch, bot: false, megaAlt: true,
				label: (L.label || '').replace(/ \(Mega\)/g, '') + (m < 0 ? ' [hold Mega]' : ` [Mega ${side.active[m].species.name}]`) }));
		}
	}
	return extra;
}

// ---------------------------------------------------------------- human prior
// How likely a human is to click each candidate joint action, from ladder replays
// (champions-sim/human/move-prior.json). Unknown species fall back to uniform.
function humanWeights(battle, sideId, joints, prior, net) {
	if (net) return netWeights(battle, sideId, joints, net);
	const side = battle.sides.find(s => s.id === sideId);
	const bucket = battle.turn <= 1 ? 't1' : 'later';
	const w = joints.map(j => {
		if (!j.parts || !j.parts.length) return 1;
		let p = 1;
		j.parts.forEach((o, i) => {
			if (!o.move) return;
			const mon = side.active[i];
			const sp = mon ? mon.baseSpecies.name : '';
			const rec = prior.species[sp] || prior.species[sp.replace(/-.*$/, '')];
			const legal = (side.activeRequest.active[i] || { moves: [] }).moves.filter(m => !m.disabled).map(m => m.move);
			let pm = 1 / Math.max(1, legal.length);
			if (rec) {
				const counts = Object.assign({}, rec.later, bucket === 't1' ? rec.t1 : {});
				const tot = legal.reduce((a, m) => a + (counts[m] || 0) + 1, 0);
				pm = ((counts[o.move] || 0) + 1) / tot;
			}
			if (o.protect && mon && mon.volatiles && mon.volatiles.stall) pm *= prior.protectRepeatRate / 0.3;
			p *= pm;
		});
		const tg = j.parts.filter(o => o.target).map(o => o.target);
		if (tg.length === 2) p *= tg[0] === tg[1] ? 2 * prior.doubleTargetRate : 2 * (1 - prior.doubleTargetRate);
		return p;
	});
	const t = w.reduce((a, b) => a + b, 0) || 1;
	return w.map(x => x / t);
}

// Opponent model from the policy network (trained on rated replays): P(joint) = product of each
// Pokémon's predicted click probability; non-move parts (switch/pass) get a flat share.
function netWeights(battle, sideId, joints, net) {
	const { viewFromBattle } = require('../human/policy-net.js');
	const side = battle.sides.find(s => s.id === sideId);
	const cache = {};
	const probsFor = i => {
		if (cache[i]) return cache[i];
		const legal = (side.activeRequest.active[i] || { moves: [] }).moves.filter(m => !m.disabled).map(m => m.move);
		let p = legal.map(() => 1 / Math.max(1, legal.length));
		try { if (side.active[i]) p = net.probs(viewFromBattle(battle, side, i), legal); } catch (e) {}
		return (cache[i] = { legal, p });
	};
	const w = joints.map(j => {
		if (!j.parts || !j.parts.length) return 1;
		let p = 1;
		j.parts.forEach((o, i) => { if (!o.move) return; const r = probsFor(i); const k = r.legal.indexOf(o.move); p *= k >= 0 ? Math.max(r.p[k], 0.02) : 0.05; });
		return p;
	});
	const t = w.reduce((a, b) => a + b, 0) || 1;
	return w.map(x => x / t);
}

// ---------------------------------------------------------------- matrix game
// Regret matching for a zero-sum matrix game; M[i][j] = row player's payoff in [0,1].
function solve(M, iters = 3000) {
	const R = M.length, C = M[0].length;
	const rr = new Array(R).fill(0), rc = new Array(C).fill(0);
	const sr = new Array(R).fill(0), sc = new Array(C).fill(0);
	const strat = (reg) => { const pos = reg.map(r => Math.max(r, 0)); const t = pos.reduce((a, b) => a + b, 0); return t > 0 ? pos.map(p => p / t) : reg.map(() => 1 / reg.length); };
	for (let it = 0; it < iters; it++) {
		const x = strat(rr), y = strat(rc);
		const rowVal = M.map(row => row.reduce((a, v, j) => a + v * y[j], 0));
		const colVal = M[0].map((_, j) => M.reduce((a, row, i) => a + row[j] * x[i], 0));
		const v = rowVal.reduce((a, rv, i) => a + rv * x[i], 0);
		rowVal.forEach((rv, i) => { rr[i] += rv - v; sr[i] += x[i]; });
		colVal.forEach((cv, j) => { rc[j] += v - cv; sc[j] += y[j]; });   // column player minimizes
	}
	const norm = a => { const t = a.reduce((p, q) => p + q, 0); return a.map(q => q / t); };
	const x = norm(sr), y = norm(sc);
	const value = M.reduce((a, row, i) => a + x[i] * row.reduce((b, v, j) => b + v * y[j], 0), 0);
	return { x, y, value };
}

// ---------------------------------------------------------------- search
// DETERMINISTIC rollout seeds: derived from the live battle's own RNG state (+ side + a salt), not fresh random
// seeds. The same position always gets the same look-ahead, so two teams compared on the same dice differ only
// by the team: the same team on the same dice used to score up to ~20 points apart over 96 games.
function detSeeds(battle, sideId, n, salt) {
	let st = 0;
	const base = String(battle.prng && battle.prng.getSeed ? battle.prng.getSeed() : '') + '|' + battle.turn + '|' + sideId + '|' + salt;
	for (let i = 0; i < base.length; i++) st = (Math.imul(st, 31) + base.charCodeAt(i)) | 0;
	const r = () => { st = st + 0x6D2B79F5 | 0; let t = Math.imul(st ^ st >>> 15, 1 | st); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return (t ^ t >>> 14) >>> 0; };
	return Array.from({ length: n }, () => [r() & 0xffff, r() & 0xffff, r() & 0xffff, r() & 0xffff]);
}
function searchTurn(battle, sideId, opts = {}) {
	const { k = 6, kFoe = k, perMon = 3, samples = 8, horizon = 8, prior = null, humanBlend = 0.5, net = null, value = null,
		temperature = 0, reserve = true } = opts;
	const foeId = sideId === 'p1' ? 'p2' : 'p1';
	// opponent shortlist ranked by the policy net (what strong players actually pick), ours by the rules
	// The net only WEIGHTS the opponent's options; the shortlist is built the plain way (rules scores + reserved
	// Protect/switch), so a mispredicted real threat is never trimmed away. Letting the net rank/trim the shortlist
	// (opts.rankFoe === true) cost ~6 points: champion net 48% -> 54% vs the plain search once it stopped trimming.
	const rankFoe = net && opts.rankFoe === true ? (js => netWeights(battle, foeId, js, net)) : null;
	const ours = jointActions(battle, sideId, k, perMon, null, reserve);
	if (opts.megaSearch) ours.push(...megaVariants(battle, sideId, ours.slice(0, 2)));
	const theirs = jointActions(battle, foeId, kFoe, perMon, reserve ? rankFoe : null, reserve);
	const seeds = opts.randomSeeds ? Array.from({ length: samples }, () => PRNG.generateSeed()) : detSeeds(battle, sideId, samples, 'a');
	const M = ours.map(() => theirs.map(() => 0));
	const N = ours.map(() => theirs.map(() => 0));
	// halving (Foul Play / Mew's Truck: spend the budget on promising lines): one seed for every pair first,
	// then the rest of the seeds only on our better half of lines — same total rollouts, more where it matters
	const play = (i, j, seedList) => { const a = ours[i], b = theirs[j]; let tot = M[i][j] * N[i][j];
		for (const seed of seedList) {
			const c = clone(battle, seed);
			// a live battle may already hold one side's submitted choice (e.g. the Arena bot) — replace it
			for (const sd of c.sides) sd.clearChoice();
			const okA = c.choose(sideId, a.choice); if (!okA) { c.sides.find(s => s.id === sideId).clearChoice(); c.choose(sideId, 'default'); }
			const okB = c.choose(foeId, b.choice); if (!okB) { c.sides.find(s => s.id === foeId).clearChoice(); c.choose(foeId, 'default'); }
			c.log.length = 0; c.sentLogPos = 0;
			// rolloutNet: the imagined turns are played by the rules bot BLENDED with the policy net (what strong
			// players / the search would click) instead of the plain rules
			const r = rollout(c, { maxTurns: horizon, value, configs: opts.rolloutNet ? RNET : {} });  // p1 perspective
			tot += sideId === 'p1' ? r : 1 - r;
		}
		N[i][j] += seedList.length; M[i][j] = tot / N[i][j]; };
	if (opts.halving && samples >= 2 && ours.length >= 4) {
		ours.forEach((_, i) => theirs.forEach((_, j) => play(i, j, seeds.slice(0, 1))));
		const rowVal = M.map(row => row.reduce((a, v) => a + v, 0) / row.length);
		const keep = rowVal.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(ours.length / 2)).map(x => x[1]);
		const extra = Math.floor((samples - 1) * ours.length / keep.length);      // re-spend the dropped half's budget
		const more = opts.randomSeeds ? Array.from({ length: extra }, () => PRNG.generateSeed()) : detSeeds(battle, sideId, extra, 'b');
		for (const i of keep) theirs.forEach((_, j) => play(i, j, more));
	} else ours.forEach((_, i) => theirs.forEach((_, j) => play(i, j, seeds)));
	const sol = solve(M);
	const worst = M.map(row => Math.min(...row));
	let bi = 0, human = null, vsHuman = null;
	if (prior || net) {
		// best response to a blend of "perfect opponent" (equilibrium) and "what humans click"
		human = humanWeights(battle, foeId, theirs, prior, net);
		// opts.soft: blend the net 50/50 with the ladder counting table — less confidently wrong
		if (net && prior && opts.soft) { const h2 = humanWeights(battle, foeId, theirs, prior, null); human = human.map((v, j) => 0.5 * v + 0.5 * h2[j]); }
		const y = sol.y.map((q, j) => (1 - humanBlend) * q + humanBlend * human[j]);
		vsHuman = M.map(row => row.reduce((a, v, j) => a + v * y[j], 0));
		// options from the Reg M-D bot by Nolelle: robust = weight each line's worst case, priorBonus =
		// c * ln(p) of OUR line under the policy net, so the net breaks near-ties without overriding search
		const score = vsHuman.slice();
		if (opts.robust) score.forEach((v, i) => { score[i] = (1 - opts.robust) * v + opts.robust * worst[i]; });
		if (opts.priorBonus && net) { const pw = netWeights(battle, sideId, ours, net); score.forEach((v, i) => { score[i] = v + opts.priorBonus * Math.log(Math.max(pw[i], 1e-4)); }); }
		score.forEach((v, i) => { if (v > score[bi] + 1e-9) bi = i; });
	} else {
		// highest equilibrium weight; ties -> better worst case
		sol.x.forEach((p, i) => { if (p > sol.x[bi] + 1e-9 || (Math.abs(p - sol.x[bi]) < 1e-9 && worst[i] > worst[bi])) bi = i; });
	}
	// mixed strategy (top bots sample instead of always clicking the argmax, so they can't be read):
	// quantal response over each line's expected value, sharpness 1/temperature
	if (temperature > 0) {
		const val = vsHuman || M.map(row => row.reduce((a, v, j) => a + v * sol.y[j], 0));
		const mx = Math.max(...val); const ws = val.map(v => Math.exp((v - mx) / temperature)); const tot = ws.reduce((a, b) => a + b, 0);
		let u = Math.random() * tot; for (let i = 0; i < ws.length; i++) { u -= ws[i]; if (u <= 0) { bi = i; break; } }
	}
	return {
		best: ours[bi], ours, theirs, table: M, ourStrategy: sol.x, theirStrategy: sol.y, value: sol.value,
		botLineValue: M[ours.findIndex(o => o.bot)] ? M[ours.findIndex(o => o.bot)].reduce((a, v, j) => a + v * sol.y[j], 0) : null,
		worst, humanStrategy: human, vsHuman,
	};
}

module.exports = { searchTurn, jointActions, solve };
