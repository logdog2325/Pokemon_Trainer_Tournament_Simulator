/*
 * GameplanBot — a heuristic DOUBLES bot for Champions (Reg M-D).
 * ---------------------------------------------------------------------------
 * Informed by the research (Foul Play, poke-env, reuniclusVGC, the documented
 * Gen-4 in-game AI): search/RL is overkill for the doubles action space and for
 * a beginner-to-intermediate bar, so this is a hand-crafted move scorer with
 * explicit game-plan rules for speed control (Trick Room / Tailwind), Fake Out,
 * Protect and redirection — exactly the "follow a plan" behaviour we want.
 *
 * It extends the sim's RandomPlayerAI and overrides receiveRequest. For foe
 * info (targeting / KO checks) it peeks at the live Battle object — fair here
 * because both sides use the same bot in AI-vs-AI matchup analysis.
 *
 * Usage: new GameplanBot(playerStream, { battle: battleStreamRef, side: 'p1' })
 */
const path = require('path');
const DIST = path.join(__dirname, '..', 'pokemon-showdown', 'dist');
const { RandomPlayerAI } = require(path.join(DIST, 'sim', 'tools', 'random-player-ai'));

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// Policy network trained on rated Showdown replays (human/train-policy.mjs): what strong players click.
// Static require paths so the web bundle can include it. Missing file -> the bot runs on rules alone.
const { PolicyNet, viewFromBattle } = require('./human/policy-net.js');
let DEFAULT_NET = null;
try { DEFAULT_NET = PolicyNet.fromJSON(require('./human/policy-net.json')); } catch (e) { DEFAULT_NET = null; }
// Team preview learned from replays (human/preview-prior.mjs): how often real players bring / lead each species,
// overall and against each opposing species. Weight via config.previewPrior (0 = off; PREVIEW_W after its gate).
let PREVIEW_PRIOR = null;
try { PREVIEW_PRIOR = require('./human/preview-prior.json'); } catch (e) { PREVIEW_PRIOR = null; }
const PREVIEW_W = 0;
// smoothed log-odds that a strong player brings (f=1) / leads (f=2) species `me` into the opposing six
function previewLogit(me, foes, f) {
	if (!PREVIEW_PRIOR) return 0;
	const look = names => { for (const n of names) if (PREVIEW_PRIOR.species[n]) return n; return null; };
	const k = look(me); if (!k) return 0;
	const e = PREVIEW_PRIOR.species[k]; const p0 = (e[f] + 1) / (e[0] + 2);
	let acc = 0, n = 0;
	for (const fo of foes) { const v = PREVIEW_PRIOR.vs[k + '|' + fo]; const p = v ? (v[f] + 5 * p0) / (v[0] + 5) : p0; acc += Math.log(p / (1 - p)); n++; }
	return n ? acc / n : Math.log(p0 / (1 - p0));
}
const NET_WEIGHT = +((typeof process !== "undefined" && process.env && process.env.NET_WEIGHT) || 60);   // a move the net is sure a strong player clicks gains up to +60 (a KO is worth ~+60)

const PROTECT_IDS = ['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark'];
// closed team sheets: the bot may only know a foe's REVEALED moves; the rest are guessed from usage
// (species -> most common move ids), like a human reading a ladder opponent. Set via setHiddenPrior().
let HIDDEN_PRIOR = {};
// Tunable scoring weights (config.weights overrides; distill-tune.mjs fits them to the SEARCH's choices so the
// fast bot plays more like the slow one). Defaults = the hand-set values.
const DEFAULT_W = { protectThreat: 44, protectTW: 30, protectFakeOut: 30, protectDouble: 26, protectIdle: 8,
	spreadKO: 50, spreadBoth: 10, koSolo: 60, koCombined: 45, dangerMult: 0.35, tailwindT1: 90, fakeOutT1: 55,
	switchBelow: 30, trBase: 110, recoilPen: 0, itemTerrain: 1 };
let TUNED_W = {};
try { TUNED_W = require('./human/bot-weights.json'); } catch (e) { TUNED_W = {}; }
function setHiddenPrior(table) { HIDDEN_PRIOR = table || {}; }
class GameplanBot extends RandomPlayerAI {
	constructor(playerStream, opts = {}) {
		super(playerStream, opts);
		this._bs = opts.battle || null;      // BattleStream ref, has .battle after start
		this._sideId = opts.side || 'p1';
		// optional forced config for the optimizer:
		//   { order: '1 2 3 4' team-preview order (first 4 brought, first 2 lead),
		//     megaSpecies: 'Sceptile' (only this mon may Mega) | null (never Mega) | undefined (bot decides) }
		this._cfg = opts.config || null;
		// Arena practice mode: pick a strong-but-varied bring each game so you get
		// fresh reps instead of the same four every time. Never set for the matrix/
		// optimizer (they need the deterministic heuristic for stable win rates).
		this._vary = !!opts.vary || !!(this._cfg && this._cfg.vary);   // Bo3: the loser re-picks its bring
		this._hidden = !!(this._cfg && this._cfg.hidden);              // closed team sheets (ladder)
		this._W = Object.assign({}, DEFAULT_W, (this._cfg && this._cfg.untuned) ? {} : TUNED_W, (this._cfg && this._cfg.weights) || {});
		// "humanize": behaviours measured from 24k real Showdown decisions (human-vs-bot-gaps.md) — Protect when
		// double-targeted / facing Fake Out / to stall their Tailwind, voluntary switches out of a lost slot, and
		// more spread moves. config.humanize === false restores the old rules (for A/B tests).
		const hz = this._cfg && this._cfg.humanize;
		this._h = hz !== false;                                    // humanized Protect
		this._hSw = hz !== false && !(hz && hz.switch === false); // voluntary switches
		this._hSp = hz !== false && !(hz && hz.spread === false); // spread preference
		if (hz && hz.protect === false) this._h = false;
		// neural move prior (the replay-trained net blended into the bot's OWN move scores, so it plays more like a
		// strong human): ON by default since the 3,007-replay net (user's call: human-like play over arena win rate);
		// { net: null } or config.useNet === false turns it off. The search also uses the net as its opponent model.
		this._net = opts.net !== undefined ? opts.net : (this._cfg && this._cfg.useNet === false ? null : DEFAULT_NET);
	}

	get battle() { return this._bs && this._bs.battle; }
	// deterministic "random" choices (practice-mode bring / lead variety): seeded from the battle's RNG state, so the
	// same game on the same dice is played identically (paired comparisons measure the team, not coin flips)
	_rand() {
		const b = this.battle; let st = this._rs;
		if (st == null) { const base = String(b && b.prng && b.prng.getSeed ? b.prng.getSeed() : '') + '|' + this._sideId + '|' + (b ? b.turn : 0); st = 0; for (let i = 0; i < base.length; i++) st = (Math.imul(st, 31) + base.charCodeAt(i)) | 0; }
		st = st + 0x6D2B79F5 | 0; this._rs = st; let t = Math.imul(st ^ st >>> 15, 1 | st); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296;
	}
	// a foe's move slots as THIS bot may know them: everything (open team sheets / omniscient), or with
	// config.hidden only moves it has used, topped up with the species' most common moves
	foeSlots(f) {
		if (!f) return [];
		const all = f.moveSlots || [];
		if (!this._hidden || (this.mySide && f.side === this.mySide)) return all;
		const used = all.filter(ms => ms.used);
		const sp = (f.baseSpecies && f.baseSpecies.baseSpecies) || f.species.name;
		const guess = (HIDDEN_PRIOR[sp] || HIDDEN_PRIOR[f.species.name] || []).filter(id => !used.some(ms => ms.id === id)).slice(0, 4 - used.length).map(id => ({ id, move: id, used: false, guessed: true }));
		return used.concat(guess);
	}
	get mySide() { return this.battle && this.battle.sides.find(s => s.id === this._sideId); }
	get foeSide() { return this.battle && this.battle.sides.find(s => s.id !== this._sideId); }
	// targetable foes: a commanding Tatsugiri (inside Dondozo) can't be hit, so it never counts
	foeActive() { return (this.foeSide ? this.foeSide.active : []).filter(p => p && !p.fainted && !(p.volatiles && p.volatiles.commanding)); }

	trActive() { return !!(this.battle && this.battle.field.getPseudoWeather('trickroom')); }
	twActive() { const s = this.mySide; return !!(s && s.sideConditions['tailwind']); }

	// inspect the foes' known moves (fair in symmetric AI-vs-AI) for guard/status logic
	foeMoves() {
		const b = this.battle; if (!b) return [];
		return this.foeActive().flatMap(f => this.foeSlots(f).map(ms => b.dex.moves.get(ms.id)));
	}
	foeHasSpread() { return this.foeMoves().some(m => ['allAdjacentFoes', 'allAdjacent'].includes(m.target) && m.basePower); }
	foeHasPriority() { return this.foeMoves().some(m => (m.priority || 0) > 0 && m.category !== 'Status'); }
	foePhysical() { return this.foeMoves().some(m => m.category === 'Physical' && m.basePower >= 55); }
	// foe's kit contains a setup / speed-control move (something to disrupt with Taunt)
	foeHasSetup() {
		const S = ['nastyplot', 'swordsdance', 'calmmind', 'bulkup', 'dragondance', 'shellsmash', 'trickroom', 'tailwind', 'victorydance', 'tidyup'];
		return this.foeMoves().some(m => S.includes(m.id));
	}
	// does MY team run Trick Room? (then TR being up is favorable to me — don't stall it)
	myHasTR() {
		const s = this.mySide; if (!s) return false;
		return s.pokemon.some(p => (p.baseMoveSlots || p.moveSlots || []).some(m => this.battle.toID(m.id || m.move) === 'trickroom'));
	}
	// foe mons that carry Trick Room and are on the field — anti-TR: KO/Taunt/Encore before it goes up
	foeTRSetters() {
		if (this.trActive()) return [];                        // TR already up — too late to prevent
		const b = this.battle; if (!b) return [];
		return this.foeActive().filter(f => this.foeSlots(f).some(ms => b.toID(ms.id) === 'trickroom'));
	}
	// is Trick Room hurting ME right now? (enemy TR up AND I'm faster -> I move last). My own TR is fine.
	trHurtsMe(me) {
		if (!this.trActive() || !me || this.myHasTR()) return false;
		const foes = this.foeActive(); if (!foes.length) return false;
		return me.getStat('spe', false, true) > Math.max(...foes.map(f => f.getStat('spe', false, true)));
	}

	// ---- turn order / dynamic speed --------------------------------------------------------------
	// Real in-battle Speed: boosts, Choice Scarf, Tailwind, paralysis, Unburden, weather abilities.
	effSpe(p) {
		if (!p) return 0;
		// the modified Speed runs the engine's event system (Tailwind, paralysis, Scarf, abilities) — memoized
		// per decision like estPct, since speedEdge compares every pair of Pokémon several times
		if (!this._speMemo) this._speMemo = new Map();
		let v = this._speMemo.get(p);
		if (v === undefined) { try { v = p.getStat('spe', false, false); } catch (e) { v = p.getStat('spe', false, true); } this._speMemo.set(p, v); }
		return v;
	}
	// effective priority of a move for this user (Grassy Glide in terrain, Prankster, Gale Wings, Triage)
	movePriority(p, moveId) {
		const b = this.battle; if (!b || !moveId) return 0;
		const m = b.dex.moves.get(moveId); let pr = m.priority || 0;
		const ab = b.toID(p.ability);
		if (m.id === 'grassyglide' && b.field.isTerrain('grassyterrain') && (!p.isGrounded || p.isGrounded())) pr += 1;
		if (ab === 'prankster' && m.category === 'Status') pr += 1;
		if (ab === 'galewings' && m.type === 'Flying' && p.hp === p.maxhp) pr += 1;
		if (ab === 'triage' && m.flags && m.flags.heal) pr += 3;
		return pr;
	}
	// a priority move is BLOCKED (does nothing) into a grounded target under Psychic Terrain, or when the target or
	// its partner has Armor Tail / Queenly Majesty / Dazzling. The fast bot used to click Fake Out into Psychic
	// Terrain (e.g. Sneasler next to its own Indeedee).
	priorityBlocked(attacker, moveId, target) {
		const b = this.battle; if (!b || !attacker || !target) return false;
		if (this.movePriority(attacker, moveId) <= 0) return false;
		if (target.side === attacker.side) return false;
		if (b.field.terrain === 'psychicterrain' && (target.isGrounded ? target.isGrounded() : true)) return true;
		const blockers = ['armortail', 'queenlymajesty', 'dazzling'];
		const tAlly = target.side.active.find(p => p && p !== target && !p.fainted);
		return blockers.includes(b.toID(target.ability)) || !!(tAlly && blockers.includes(b.toID(tAlly.ability)));
	}
	// does `a` (using moveA) act before `d` (using moveD)? Priority first, then Speed — reversed
	// under Trick Room. Speed ties count as "not first" (pessimistic).
	actsFirst(a, moveA, d, moveD, tr = this.trActive()) {
		const pa = this.movePriority(a, moveA), pd = this.movePriority(d, moveD);
		if (pa !== pd) return pa > pd;
		const sa = this.effSpe(a), sd = this.effSpe(d);
		return tr ? sa < sd : sa > sd;
	}
	// a foe's strongest attack on `me` this turn: { pct (of my max HP), moveId }
	bestHitOn(f, me) {
		const b = this.battle; let best = { pct: 0, moveId: null };
		if (!b || !f || !me || (f.volatiles && f.volatiles.commanding)) return best;
		for (const ms of this.foeSlots(f)) {
			const m = b.dex.moves.get(ms.id); if (!m.basePower || ms.disabled) continue;
			let pct = this.estPct(f, m.id, me);
			if (['allAdjacentFoes', 'allAdjacent'].includes(m.target)) pct *= 0.75;
			if (pct > best.pct) best = { pct, moveId: m.id };
		}
		return best;
	}
	// damage (% of my CURRENT max HP) I expect to take before I act with `myMoveId`
	dangerBefore(me, myMoveId) {
		let sum = 0;
		for (const f of this.foeActive()) {
			const h = this.bestHitOn(f, me);
			if (h.pct > 0 && this.actsFirst(f, h.moveId, me, myMoveId)) sum += h.pct;
		}
		return sum;
	}
	// the Pokémon each side actually brought (first N after team preview), still standing
	brought(side) {
		if (!side) return [];
		const n = (this.battle && this.battle.ruleTable && this.battle.ruleTable.pickedTeamSize) || 4;
		return side.pokemon.slice(0, n).filter(p => p && !p.fainted);
	}
	// How often my brought mons move before the foe's brought mons, from -1 (never) to +1 (always),
	// weighted toward my attackers. Used to decide whether Trick Room / Tailwind / speed drops help.
	speedEdge({ tr = this.trActive(), myMult = 1, foeMult = 1 } = {}) {
		const mine = this.brought(this.mySide), foes = this.brought(this.foeSide);
		if (!mine.length || !foes.length) return 0;
		let e = 0, w = 0;
		for (const m of mine) {
			const wt = Math.max(m.getStat('atk', false, true), m.getStat('spa', false, true)) / 100;
			for (const f of foes) {
				const sm = this.effSpe(m) * myMult, sf = this.effSpe(f) * foeMult;
				e += wt * ((tr ? sm < sf : sm > sf) ? 1 : -1); w += wt;
			}
		}
		return w ? e / w : 0;
	}

	// If this Pokemon Mega-Evolves, what weather (if any) would its mega ability set?
	// (Champions weather wars: Char-Y->Drought, Froslass->Snow Warning, etc. are mega-gated.)
	megaWeatherOf(pokemon) {
		const b = this.battle; if (!b || !pokemon || !pokemon.item) return null;
		if (/-Mega/.test(pokemon.species.name)) return null;        // already mega-evolved
		const item = b.dex.items.get(pokemon.item);
		if (!item.megaStone) return null;
		const mega = b.dex.species.get(item.megaStone);
		const ab = b.toID((mega.abilities && mega.abilities['0']) || '');
		return { drought: 'sunnyday', desolateland: 'sunnyday', drizzle: 'raindance',
			primordialsea: 'raindance', sandstream: 'sandstorm', snowwarning: 'snowscape', snowcloak: null }[ab] || null;
	}

	// ---- ability-based immunities (Levitate, Lightning Rod, Water Absorb, ...) ----
	// getImmunity() only knows TYPE immunities; without this the bot fires Earthquake
	// into Levitate Rotom and Thunderbolt into Lightning Rod Sceptile.
	abilityBlocks(m, attacker, defender) {
		const b = this.battle;
		if (b.toID(attacker.ability) === 'moldbreaker' || b.toID(attacker.ability) === 'teravolt' || b.toID(attacker.ability) === 'turboblaze') return false;
		const ab = b.toID(defender.ability);
		if (m.type === 'Ground' && defender.isGrounded && !defender.isGrounded()) return true;   // Levitate / Air Balloon / Flying
		const IMM = { Electric: ['lightningrod', 'voltabsorb', 'motordrive'], Water: ['stormdrain', 'waterabsorb', 'dryskin'],
			Fire: ['flashfire', 'wellbakedbody'], Grass: ['sapsipper'], Ground: ['eartheater'] };
		return (IMM[m.type] || []).includes(ab);
	}
	// a single-target Electric/Water move gets pulled into Lightning Rod / Storm Drain on the field
	// (foe OR my own ally). Returns the redirecting Pokemon, or null.
	redirector(m, attacker) {
		const b = this.battle;
		if (!['Electric', 'Water'].includes(m.type) || !['normal', 'any', 'adjacentFoe'].includes(m.target)) return null;
		if (['moldbreaker', 'teravolt', 'turboblaze'].includes(b.toID(attacker.ability))) return null;
		const want = m.type === 'Electric' ? 'lightningrod' : 'stormdrain';
		const all = [...(this.mySide ? this.mySide.active : []), ...(this.foeSide ? this.foeSide.active : [])];
		return all.find(p => p && !p.fainted && p !== attacker && b.toID(p.ability) === want) || null;
	}

	// ---- rough damage % of a move vs a defender (lvl 50, avg roll) ----
	// We run out of live battle context, so we can't fire the sim's ability/item modify
	// events (they crash) — instead we fold the modifiers that actually swing decisions
	// (Technician, Adaptability, weather, Life Orb, multi-hit, etc.) in by hand.
	// damage estimates are pure functions of the board, which can't change inside one decision: memoize per
	// decision (cleared at the start of every receiveRequest) — rollouts call this thousands of times
	estPct(attacker, moveId, defender) {
		if (!attacker || !defender) return 0;
		if (!this._memo) this._memo = new Map();
		let ma = this._memo.get(attacker); if (!ma) { ma = new Map(); this._memo.set(attacker, ma); }
		const k = moveId + '|' + (defender.side ? defender.side.id : '') + (defender.position != null ? defender.position : '') + defender.species.id;
		let v = ma.get(k); if (v === undefined) { v = this._estPct(attacker, moveId, defender); ma.set(k, v); }
		return v;
	}
	_estPct(attacker, moveId, defender) {
		const b = this.battle; if (!b || !attacker || !defender) return 0;
		const m = b.dex.moves.get(moveId);
		if (!m.basePower || m.category === 'Status') return 0;
		if (this.priorityBlocked(attacker, moveId, defender)) return 0;
		if (!b.dex.getImmunity(m.type, defender)) return 0;
		if (this.abilityBlocks(m, attacker, defender)) return 0;
		const abil = b.toID(attacker.ability), item = b.toID(attacker.item), w = b.field.weather;
		let bp = m.basePower;
		const perHit = bp;                                       // base power of a single hit (for Technician)
		// HP-scaling nukes
		if (['eruption', 'waterspout', 'dragonenergy'].includes(m.id)) bp = Math.max(1, Math.floor(150 * attacker.hp / attacker.maxhp));
		// Last Respects: +50 BP per fainted ally — a lethal lategame cleaner the bot must respect
		if (m.id === 'lastrespects') { const f = attacker.side ? attacker.side.pokemon.filter(p => p.fainted).length : 0; bp = Math.min(50 + 50 * f, 500); }
		// multi-hit: score the whole barrage, not one hit (Population Bomb etc.)
		const HITS = { populationbomb: (item === 'widelens' || abil === 'skilllink') ? 9 : 6, bulletseed: item === 'loadeddice' ? 4.5 : abil === 'skilllink' ? 5 : 3.2, rockblast: item === 'loadeddice' ? 4.5 : abil === 'skilllink' ? 5 : 3.2, iciclespear: abil === 'skilllink' ? 5 : 3.2, pinmissile: abil === 'skilllink' ? 5 : 3.2, tailslap: abil === 'skilllink' ? 5 : 3.2, watershuriken: 3, bonemerang: 2, dragondarts: 2, dualwingbeat: 2, doublehit: 2, twineedle: 2 };
		if (HITS[m.id]) bp *= HITS[m.id];
		const eff = b.dex.getEffectiveness(m.type, defender);   // integer doublings
		const typeMult = Math.pow(2, eff);
		let stab = attacker.hasType(m.type) ? 1.5 : 1;
		if (stab > 1 && abil === 'adaptability') stab = 2;
		const phys = m.category === 'Physical';
		// stat quirks the plain formula misses (found by comparing with the search: the bot clicked Wave Crash
		// where the search used Dondozo's Body Press): Body Press hits with the USER's Defense (incl. Iron Defense /
		// Commander boosts), Foul Play with the TARGET's Attack, Psyshock-type moves hit physical Defense
		const atkSrc = m.overrideOffensivePokemon === 'target' ? defender : attacker;
		const atkStat = m.overrideOffensiveStat || (phys ? 'atk' : 'spa');
		const atk = atkSrc.getStat(atkStat, false, true);   // includes boosts (so a -2 nuke reads weak)
		const defStat = m.overrideDefensiveStat || (phys ? 'def' : 'spd');
		const def = Math.max(1, defender.getStat(defStat, false, true));
		const base = Math.floor(Math.floor((2 * 50 / 5 + 2) * bp * atk / def) / 50) + 2;
		// ability / item / weather multipliers
		let mod = 1;
		if (abil === 'technician' && perHit <= 60) mod *= 1.5;
		if (abil === 'sheerforce' && m.secondary) mod *= 1.3;
		if (abil === 'fairyaura' && m.type === 'Fairy') mod *= 1.33;
		if (abil === 'toughclaws' && m.flags && m.flags.contact) mod *= 1.3;
		if ((abil === 'hugepower' || abil === 'purepower') && phys) mod *= 2;
		if ((w === 'sunnyday' || w === 'desolateland')) { if (m.type === 'Fire') mod *= 1.5; if (m.type === 'Water') mod *= 0.5; }
		if ((w === 'raindance' || w === 'primordialsea')) { if (m.type === 'Water') mod *= 1.5; if (m.type === 'Fire') mod *= 0.5; }
		if (item === 'lifeorb') mod *= 1.3;
		// type-boosting items (Miracle Seed, Mystic Water, Charcoal, Fairy Feather, ...) +20%: the fast bot used to
		// ignore them, so it thought swapping Miracle Seed for Assault Vest cost nothing (the smart bot disagreed)
		const itData = attacker.item && this._W.itemTerrain ? b.dex.items.get(attacker.item) : null;
		if (itData) {
			const boosts = { 'Miracle Seed': 'Grass', 'Mystic Water': 'Water', 'Charcoal': 'Fire', 'Fairy Feather': 'Fairy', 'Magnet': 'Electric', 'Never-Melt Ice': 'Ice', 'Black Belt': 'Fighting', 'Poison Barb': 'Poison', 'Soft Sand': 'Ground', 'Sharp Beak': 'Flying', 'Twisted Spoon': 'Psychic', 'Silver Powder': 'Bug', 'Hard Stone': 'Rock', 'Spell Tag': 'Ghost', 'Dragon Fang': 'Dragon', 'Black Glasses': 'Dark', 'Metal Coat': 'Steel', 'Silk Scarf': 'Normal' };
			if (boosts[itData.name] === m.type) mod *= 1.2;
		}
		// terrain: Grassy / Electric / Psychic boost their type 1.3x for grounded attackers; Misty halves Dragon
		const ter = this._W.itemTerrain ? b.field.terrain : ''; const grounded = attacker.isGrounded ? attacker.isGrounded() : true;
		if (grounded && ((ter === 'grassyterrain' && m.type === 'Grass') || (ter === 'electricterrain' && m.type === 'Electric') || (ter === 'psychicterrain' && m.type === 'Psychic'))) mod *= 1.3;
		if (ter === 'mistyterrain' && m.type === 'Dragon' && (defender.isGrounded ? defender.isGrounded() : true)) mod *= 0.5;
		// Assault Vest on the defender: 1.5x Sp. Def vs special attacks
		if (this._W.itemTerrain && !phys && defender.item && b.toID(defender.item) === 'assaultvest') mod /= 1.5;
		if (item === 'choiceband' && phys) mod *= 1.5;
		if (item === 'choicespecs' && !phys) mod *= 1.5;
		if (item === 'expertbelt' && eff > 0) mod *= 1.2;
		const dmg = base * stab * typeMult * mod * 0.925;       // avg roll
		return dmg / defender.maxhp * 100;
	}

	// ---- score one (move, target) option; returns {score, suffix, foeSlot, dmgPct} ----
	scoreOption(mIdx, active, mv, foes, ally, turn, planned) {
		const b = this.battle;
		const me = this.mySide ? this.mySide.active[mIdx] : null;
		const id = b ? b.toID(mv.move) : mv.move;
		const target = mv.target;

		// --- Beat Up into my own Justified partner: every hit (one per healthy party member) is a Dark hit, so
		// each one triggers Justified: +1 Attack per hit, e.g. +4 in one turn for a Choice Band Terrakion.
		// (Also Stamina: +1 Def per hit; Rattled: +1 Spe per hit.)
		if (id === 'beatup' && ally && !ally.fainted && this.mySide) {
			const ab = b.toID(ally.ability); const stat = { justified: 'atk', stamina: 'def', rattled: 'spe' }[ab];
			if (stat) {
				const hits = this.mySide.pokemon.filter(p => p && !p.fainted && !p.status && (this.brought(this.mySide).includes(p))).length;
				const room = 6 - (ally.boosts[stat] || 0);
				const gain = Math.min(hits, room);
				// +Attack only matters if the partner has attacks that USE Attack: Body Press hits with Defense and Foul
				// Play with the target's Attack, so a Body Press Cobalion gains little from Justified boosts
				const usesAtk = (ally.moveSlots || []).some(ms => { const mm = b.dex.moves.get(ms.id); return mm.category === 'Physical' && !mm.overrideOffensiveStat && !mm.overrideOffensivePokemon; });
				const physical = Math.max(ally.getStat('atk', false, true), 1) >= ally.getStat('spa', false, true) && usesAtk;
				const healthy = ally.hp / ally.maxhp > 0.35;
				if (gain >= 2 && healthy && (stat !== 'atk' || physical)) return { score: 40 + 18 * gain, suffix: ` -${(mIdx ^ 1) + 1}`, ally: true };
			}
		}
		// --- game-plan / status moves ---
		if (id === 'trickroom') {
			// Judge the BROUGHT team, not the setter: compare how often my four move first now vs
			// with the room flipped. Using TR while it is up ends it — right only when it hurts us
			// (reverse their Trick Room), never when it's ours.
			const now = this.speedEdge(), flipped = this.speedEdge({ tr: !this.trActive() });
			const gain = flipped - now;
			// a big flip (e.g. a slow team vs Tailwind/Scarf attackers) outranks a single KO: the room
			// wins the next four turns, and the setter moves last anyway so a KO now rarely denies anything
			if (this.trActive()) return { score: gain > 0.15 ? 70 + 60 * gain : -60 };
			if (gain <= 0.15) return { score: gain > 0 ? 20 : -40 };
			return { score: Math.min(260, (turn <= 2 ? this._W.trBase : this._W.trBase - 30) + 80 * gain) };
		}
		if (id === 'perishsong') {
			// Perish Song beats what can't switch: a commanded Dondozo (Commander traps both), a
			// trapped foe, or a boosted set-up sweeper. Needs a bench to escape our own count.
			const foesAll = this.foeSide ? this.foeSide.active.filter(p => p && !p.fainted) : [];
			if (foesAll.some(f => f.volatiles && f.volatiles.perishsong)) return { score: -40 };
			const bench = this.brought(this.mySide).filter(p => !p.isActive).length;
			const trapped = foesAll.filter(f => f.volatiles && (f.volatiles.commanded || f.trapped));
			const boosted = foesAll.filter(f => Object.values(f.boosts || {}).reduce((a, v) => a + Math.max(0, v), 0) >= 2);
			if (!bench && !trapped.length) return { score: -20 };
			return { score: trapped.length ? 90 : boosted.length ? 50 : -10 };
		}
		if (id === 'imprison') {
			// Imprison blocks every foe from using moves we know. Its big use: a Trick Room
			// user with Imprison stops the opponent's Trick Room for as long as it stays in.
			const myMoves = me ? (me.moveSlots || []).map(ms => b.toID(ms.id)) : [];
			const foeAll = this.foeSide ? this.foeSide.pokemon.filter(p => p && !p.fainted) : [];
			const blocks = foeAll.some(f => this.foeSlots(f).some(ms => myMoves.includes(b.toID(ms.id)) && b.toID(ms.id) !== 'imprison'));
			const blocksTR = myMoves.includes('trickroom') && foeAll.some(f => this.foeSlots(f).some(ms => b.toID(ms.id) === 'trickroom'));
			if (me && me.volatiles && me.volatiles['imprison']) return { score: -40 };
			return { score: blocksTR ? (this.trActive() ? 10 : 95) : blocks ? 20 : -20 };
		}
		if (['sleeppowder', 'spore', 'hypnosis', 'lovelykiss', 'darkvoid'].includes(id)) {
			// sleep is premium disruption — buys the Trick Room / setup turn
			return { score: foes.length ? 50 : -10 };
		}
		if (id === 'yawn') return { score: foes.length ? 22 : -10 };
		if (id === 'tailwind') {
			if (this.twActive() || this.trActive()) return { score: -30 };
			// only worth a turn if doubling OUR Speed actually flips match-ups (a Trick Room team doesn't want it)
			const gain = this.speedEdge({ tr: false, myMult: 2 }) - this.speedEdge({ tr: false });
			// like Trick Room, get the mode online turn 1 — high, but below a clean game-ending KO (>=160)
			return { score: gain > 0.1 ? (turn <= 1 ? this._W.tailwindT1 : this._W.tailwindT1 - 35) : 5 };
		}
		if (id === 'fakeout') {                                          // turn 1 only, and only into a foe it can hit
			if (turn > 1) return { score: -40 };
			const hittable = foes.filter(f => !this.priorityBlocked(me, 'fakeout', f));
			if (!hittable.length) return { score: -40 };
			const t = hittable.sort((x, y) => Math.max(y.getStat('atk', false, true), y.getStat('spa', false, true)) - Math.max(x.getStat('atk', false, true), x.getStat('spa', false, true)))[0];
			return { score: this._W.fakeOutT1, suffix: ` ${this.foeSide.active.indexOf(t) + 1}` };
		}
		if (['ragepowder', 'followme'].includes(id)) {
			if (!ally || ally.fainted) return { score: -20 };
			// redirect attacks off a valuable partner — a Mega/sweeper or a frail setter it's protecting
			const allyMega = /-Mega/.test(ally.species.name) || (ally.item && b.dex.items.get(ally.item).megaStone);
			const allyFrail = (ally.getStat('def', false, true) + ally.getStat('spd', false, true)) < 205;
			return { score: (turn <= 2 ? 34 : 24) + (allyMega ? 12 : 0) + (allyFrail ? 6 : 0) };
		}
		if (['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark'].includes(id)) {
			const lastId = me && me.lastMove ? me.lastMove.id : '';
			if (['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark'].includes(lastId) && me.volatiles && me.volatiles.stall) return { score: -40 };
			if (this.trHurtsMe(me)) return { score: 36 };          // stall out the enemy Trick Room turns
			// threatened: foes that move BEFORE me (speed, Trick Room, priority) would KO me first
			const hpPct = me ? 100 * me.hp / me.maxhp : 100;
			const pre = me ? this.dangerBefore(me, 'tackle') : 0;
			if (pre >= hpPct) return { score: this._W.protectThreat };
			if (this._h && me) {
				const foeTW = this.foeSide && this.foeSide.sideConditions['tailwind'];
				// their Tailwind: stall a turn when both foes now outspeed me
				if (foeTW && !this.trActive() && foes.length && foes.every(f => this.actsFirst(f, 'tackle', me, 'tackle'))) return { score: this._W.protectTW };
				// turn 1 vs a Fake Out user: shield the Mega / the mon that matters
				const fakeOut = turn <= 1 && foes.some(f => this.foeSlots(f).some(ms => b.toID(ms.id) === 'fakeout'));
				const megaPick = this.bestMegaHolder();
				if (fakeOut && megaPick && megaPick.mon === me) return { score: this._W.protectFakeOut };
				// double-targeted: both foes together take me out this turn even if I move first
				const total = foes.reduce((a, f) => a + this.bestHitOn(f, me).pct, 0);
				if (foes.length >= 2 && total >= hpPct) return { score: this._W.protectDouble };
			}
			if (pre >= hpPct * 0.6) return { score: 18 };
			// don't spam; use when low or to stall a clearly winning board
			return { score: (me && me.hp / me.maxhp < 0.4) ? 20 : (turn <= 1 ? -5 : this._W.protectIdle) };
		}
		if (['irondefense', 'acidarmor', 'cosmicpower', 'curse', 'amnesia', 'coil', 'quiverdance', 'agility'].includes(id)) {
			// defensive setup: Iron Defense / Curse feed Body Press; useless into Unaware or once maxed
			const healthy = me && me.hp / me.maxhp > 0.5;
			const unaware = foes.some(f => b.toID(f.ability) === 'unaware');
			const hasPress = me && (me.moveSlots || []).some(ms => b.toID(ms.id) === 'bodypress');
			const stat = { irondefense: 'def', acidarmor: 'def', cosmicpower: 'def', curse: 'def', amnesia: 'spd', coil: 'atk', quiverdance: 'spa', agility: 'spe' }[id];
			if (!healthy || unaware || (me && me.boosts[stat] >= 4)) return { score: -10 };
			if (id === 'agility' && this.trActive()) return { score: -30 };
			const safe = foes.length < 2 || this.dangerBefore(me, id) < 35;
			return { score: (hasPress && ['def'].includes(stat) ? 26 : 14) + (safe ? 8 : -10) };
		}
		if (['nastyplot', 'swordsdance', 'calmmind', 'bulkup', 'dragondance', 'shellsmash', 'victorydance', 'tidyup'].includes(id)) {
			// set up when healthy AND safe: behind a redirecting partner (Follow Me), out-speeding
			// the board, or down to one foe. This is what enables a Calm Mind "balance mode".
			const healthy = me && me.hp / me.maxhp > 0.65;
			if (!healthy) return { score: 8 };
			const allyRedirects = ally && !ally.fainted && (ally.moveSlots || []).some(ms => ['followme', 'ragepowder'].includes(b.toID(ms.id)));
			const faster = me && foes.length && me.getStat('spe', false, true) > Math.max(...foes.map(f => f.getStat('spe', false, true)));
			return { score: (allyRedirects || foes.length < 2 || faster) ? 30 : 14 };
		}
		// --- protective moves that react to the foe's kit ---
		if (id === 'wideguard') return { score: this.foeHasSpread() ? 40 : (turn <= 1 ? -8 : 4) };
		if (id === 'quickguard') return { score: this.foeHasPriority() ? 34 : (turn <= 1 ? -8 : 3) };
		// --- disruption / status, differentiated by what it accomplishes ---
		if (id === 'willowisp') return { score: this.foePhysical() ? 28 : 8 };   // cripple a physical attacker
		if (id === 'thunderwave') return { score: 16 };                          // slow a fast foe
		if (id === 'taunt') {
			// anti-TR: a live TR setter that hasn't gone up yet is the #1 Taunt target
			if (this.foeTRSetters().length) return { score: 60 };
			return { score: (this.foeHasSetup() && turn <= 3) ? 44 : 22 };       // shut off setup/Tailwind
		}
		if (id === 'encore') return { score: this.foeTRSetters().length ? 40 : 16 };  // lock a TR setter off Trick Room
		if (id === 'partingshot') return { score: 15 };                          // pivot + double debuff
		if (id === 'helpinghand') return { score: (ally && !ally.fainted) ? 18 : -20 };
		if (['reflect', 'lightscreen', 'auroraveil', 'safeguard'].includes(id)) return { score: turn <= 2 ? 18 : 6 };

		// --- damaging moves: best target ---
		const spread = ['allAdjacentFoes', 'allAdjacent'].includes(target);
		let best = { pct: 0, suffix: '' };
		if (spread) {
			const total = foes.reduce((a, f) => a + this.estPct(me, id, f) * 0.75, 0);  // spread ×0.75
			const koBonus = foes.filter(f => this.estPct(me, id, f) * 0.75 >= 100 * f.hp / f.maxhp).length * (this._hSp ? this._W.spreadKO : 40);
			// spread chip still lands when one foe Protects — humans click spread moves twice as often as the old rules
			const both = this._hSp && foes.length >= 2 && foes.every(f => this.estPct(me, id, f) > 0) ? this._W.spreadBoth : 0;
			let allyTerm = 0;
			// moves that also hit my OWN partner (Discharge, Earthquake, Surf...): the old scoring ignored the ally.
			// Lightning Rod / Volt Absorb / Motor Drive / type immunity: no damage — and Lightning Rod (incl. a Mega
			// Sceptile that Mega Evolves this turn, before moves) turns the Discharge into +1 Sp. Atk for the partner.
			if (target === 'allAdjacent' && ally && !ally.fainted && !(this._cfg && this._cfg.allyAware === false)) {
				const mm = b.dex.moves.get(id);
				const allyMegaAb = () => { const it = ally.item && b.dex.items.get(ally.item); if (!it || !it.megaStone || /-Mega/.test(ally.species.name)) return '';
					const ms = b.dex.species.get(it.megaStone[ally.species.name] || Object.values(it.megaStone)[0]); return ms.exists ? b.toID(ms.abilities['0']) : ''; };
				const ab = b.toID(ally.ability), mab = allyMegaAb();
				const rod = mm.type === 'Electric' && (ab === 'lightningrod' || mab === 'lightningrod');
				const typeImmune = !b.dex.getImmunity(mm.type, ally) || this.abilityBlocks(mm, me, ally);
				if (rod) { const special = ally.getStat('spa', false, true) >= ally.getStat('atk', false, true); allyTerm = special && (ally.boosts.spa || 0) < 6 ? 22 : 4; }
				else if (!typeImmune) {
					const dmg = this.estPct(me, id, ally) * 0.75, allyHp = 100 * ally.hp / ally.maxhp;
					allyTerm = -dmg - (dmg >= allyHp ? 60 : 0);
				}
			}
			best = { pct: total + koBonus + both + allyTerm, suffix: '' };
		} else if (['self', 'adjacentAlly'].includes(target)) {
			return { score: 0 };
		} else {
			// Lightning Rod / Storm Drain soaks single-target Electric/Water moves: the hit does
			// nothing. Into my OWN ally it's a deliberate +1 Sp. Atk boost (the Sceptile + Rotom
			// combo), worth a little; into a foe it's a wasted turn that boosts them.
			const rd = this.redirector(b.dex.moves.get(id), me);
			if (rd) {
				const mine = this.mySide && this.mySide.active.includes(rd);
				return { score: mine ? 12 : -30 };
			}
			// pick the foe we hit hardest / can KO (focus-fire + priority revenge logic)
			const prio = (b.dex.moves.get(id).priority || 0) > 0;
			const sucker = id === 'suckerpunch';
			const trSetters = this.foeTRSetters();
			foes.forEach((f) => {
				const slot = this.foeSide.active.indexOf(f) + 1;   // 1-based foe slot
				let dmg = this.estPct(me, id, f);
				if (sucker) dmg *= 0.9;                             // conditional: fails if the foe doesn't attack
				const foeHp = 100 * f.hp / f.maxhp;
				const already = (planned && planned[slot]) || 0;
				let pct = dmg;
				if (dmg >= foeHp) pct += this._W.koSolo;                        // solo KO
				else if (already + dmg >= foeHp) pct += this._W.koCombined;         // combined focus-fire KO
				else if (already > 0) pct += 8;                     // chip the already-targeted foe
				if (prio && dmg >= foeHp) pct += 22;                // priority secures the KO before they move
				// out-speeding (incl. Trick Room / Tailwind / Scarf) means the KO also denies their attack
				else if (dmg >= foeHp && this.actsFirst(me, id, f, this.bestHitOn(f, me).moveId)) pct += 18;
				if (trSetters.includes(f)) pct += 18;              // anti-TR: gang the setter to KO it before TR goes up
				if (pct > best.pct) best = { pct, suffix: (this.needsTarget(target) ? ` ${slot}` : ''), foeSlot: slot, dmgPct: dmg };
			});
		}
		let score = best.pct;
		// recoil (Wave Crash, Brave Bird, Flare Blitz, Wood Hammer, Head Smash): the search sees the HP it costs
		const rc = b.dex.moves.get(id).recoil;
		if (rc && this._W.recoilPen) score *= 1 - this._W.recoilPen * (rc[0] / rc[1]);
		// speed-control attacks (Icy Wind, Electroweb, Bulldoze, Rock Tomb...): value the turn-order flip
		const mvData = b.dex.moves.get(id);
		const spDrop = mvData.secondary && mvData.secondary.boosts && mvData.secondary.boosts.spe;
		if (spDrop && !this.trActive() && mvData.secondary.chance >= 100) {
			const gain = this.speedEdge({ tr: false, foeMult: 2 / 3 }) - this.speedEdge({ tr: false });
			if (gain > 0) score += Math.min(30, gain * 40);
		}
		// if foes acting first (speed, Trick Room, priority) would KO me, this attack probably never happens
		if (me && score > 0) {
			const hpPct = 100 * me.hp / me.maxhp;
			if (this.dangerBefore(me, id) >= hpPct) score *= this._W.dangerMult;
		}
		return { score, suffix: best.suffix, foeSlot: best.foeSlot, dmgPct: best.dmgPct };
	}

	needsTarget(t) { return ['normal', 'any', 'adjacentFoe'].includes(t); }

	// ---------- main decision ----------
	receiveRequest(request) {
		this._rs = null;   // re-seed the deterministic choices from this decision's battle state
		this._memo = null; this._speMemo = null;
		if (request.wait) return;
		if (request.forceSwitch) {
			// send in the mon that best threatens the current foes (no double-picking)
			const foes = this.foeActive();
			const chosen = [];
			const choices = request.forceSwitch.map((must) => {
				if (!must) return 'pass';
				const cands = range(1, 6).filter(j => {
					const p = request.side.pokemon[j - 1];
					return p && !p.active && !p.condition.endsWith(' fnt') && !chosen.includes(j);
				});
				if (!cands.length) return 'pass';
				const best = cands.map(j => {
					const mon = this.mySide ? this.mySide.pokemon[j - 1] : null;
					const moves = (request.side.pokemon[j - 1].moves || []);
					const power = mon ? Math.max(0, ...moves.map(mid => Math.max(0, ...foes.map(f => this.estPct(mon, mid, f))))) : 0;
					return { j, power };
				}).sort((a, b) => b.power - a.power)[0];
				chosen.push(best.j);
				return `switch ${best.j}`;
			});
			return this.choose(choices.join(', '));
		}
		if (request.teamPreview) {
			return this.choose(this.chooseTeamPreview(request.side.pokemon));
		}
		if (!request.active) return;

		const turn = this.battle ? this.battle.turn : 1;
		const foes = this.foeActive();
		let canMegaEvo = true;
		// With two Mega stones, Mega Evolve the one that matters most in THIS matchup, not whichever
		// happens to be on the field first: score each brought stone holder by its Mega's best hit on
		// the foes' brought Pokémon. Hold the Mega for a much better one in the back (until turn 3).
		const megaPick = this.bestMegaHolder();
		const planned = {};              // foeSlot -> cumulative damage % planned this turn (focus-fire)
		const switching = [];            // bench slots already claimed by a voluntary switch this turn
		const choices = request.active.map((active, i) => {
			const pm = request.side.pokemon[i];
			if (pm.condition.endsWith(' fnt') || pm.commanding) return 'pass';
			// voluntary switch: escape our own Perish Song count before it hits 0 this turn
			const myLive = this.mySide ? this.mySide.active[i] : null;
			const perish = myLive && myLive.volatiles && myLive.volatiles.perishsong;
			if (perish && perish.duration <= 1 && !active.trapped && !active.maybeTrapped) {
				const j = this.pickSwitch(request, switching);
				if (j) { switching.push(j); return `switch ${j}`; }
			}
			// don't gate on this mon's canMegaEvo here — that wrongly blocks Mega when a non-Mega
			// mon (e.g. a Tailwind lead) comes before the Mega mon. canMegaEvo is cleared only after
			// we actually Mega-Evolve one this turn (below).
			const ally = this.mySide ? this.mySide.active[i ^ 1] : null;

			const legal = range(1, active.moves.length)
				.filter(j => !active.moves[j - 1].disabled)
				.map(j => ({ slot: j, move: active.moves[j - 1].move, target: active.moves[j - 1].target }));
			if (!legal.length) return 'pass';

			const scored = legal.map(mv => {
				const s = this.scoreOption(i, active, mv, foes, ally, turn, planned);
				return { mv, ...s };
			});
			// blend in the policy network: rules say what's sensible, the net says what strong players do here
			if (this._net && this.battle && this.mySide && this.mySide.active[i]) {
				try {
					const names = scored.map(x => this.battle.dex.moves.get(x.mv.move).name);
					const p = this._net.probs(viewFromBattle(this.battle, this.mySide, i), names);
					scored.forEach((x, k) => { x.score += NET_WEIGHT * p[k]; });
				} catch (e) { /* rules only */ }
			}
			scored.sort((a, b) => b.score - a.score);

			// voluntary switch (humans: 9.5% of actions): I'd be KO'd before moving, my best line is weak, and
			// Protect isn't an option this turn — bring in a bench mon that takes the hits better
			if (this._hSw && myLive && !active.trapped && !active.maybeTrapped) {
				const hpPct = 100 * myLive.hp / myLive.maxhp;
				const protOk = scored.some(x => PROTECT_IDS.includes(this.battle.toID(x.mv.move)) && x.score > 0);
				if (!protOk && scored[0].score < this._W.switchBelow && this.dangerBefore(myLive, 'tackle') >= hpPct) {
					const j = this.pickSwitch(request, switching);
					const cand = j && this.mySide.pokemon[j - 1];
					if (cand && foes.every(f => this.bestHitOn(f, cand).pct < 55)) { switching.push(j); return `switch ${j}`; }
				}
			}
			const pick = scored[0];
			// record planned damage on the target so the partner can focus-fire the same foe
			if (pick.foeSlot && pick.dmgPct) planned[pick.foeSlot] = (planned[pick.foeSlot] || 0) + pick.dmgPct;
			// resolve the target suffix for the picked move (status foe/ally moves need one too)
			let suffix = pick.suffix || '';
			if (!suffix) {
				const t = pick.mv.target;
				const foeSlots = this.foeSide ? this.foeSide.active.map((f, k) => (f && !f.fainted && !(f.volatiles && f.volatiles.commanding)) ? k + 1 : 0).filter(Boolean) : [1];
				if (['normal', 'any', 'adjacentFoe'].includes(t)) suffix = ` ${foeSlots[0] || 1}`;
				else if (t === 'adjacentAlly') suffix = ` -${(i ^ 1) + 1}`;
				else if (t === 'adjacentAllyOrSelf') suffix = (ally && !ally.fainted) ? ` -${(i ^ 1) + 1}` : ` -${i + 1}`;
			}
			let choice = `move ${pick.mv.slot}${suffix}`;
			// --- Mega-evolution timing (one mega per battle) ---
			if (canMegaEvo && active.canMegaEvo && megaPick && this.mySide.active[i] !== megaPick.mon
				&& megaPick.value > (megaPick.scores.get(this.mySide.active[i]) || 0) * 1.25 && turn < 3
				&& !(this._cfg && this._cfg.megaSpecies !== undefined)) {
				// hold: a clearly better Mega is still to come (active one keeps its normal move)
			} else if (canMegaEvo && active.canMegaEvo) {
				const myMon = this.mySide ? this.mySide.active[i] : null;
				const baseName = (myMon && myMon.species) ? (myMon.species.baseSpecies || myMon.species.name) : '';
				const myWeather = this.megaWeatherOf(myMon);   // weather my mega would set, or null
				let doMega = true;
				if (myWeather) {
					// Weather-war logic: our weather ability only fires on Mega Evolution, so
					// time it to set weather LAST and override the opponent.
					const cur = this.battle.field.weather;                       // current weather id ('' if none)
					const foeWeatherThreat = foes.some(f => this.megaWeatherOf(f)); // un-megaed weather-mega on their side
					if (cur && cur !== myWeather) doMega = true;                 // override their active weather NOW
					else if (!cur && foeWeatherThreat) doMega = false;           // HOLD: let them commit, override next
					else doMega = true;                                          // no threat -> set our weather
				}
				// optimizer override: only Mega the designated mon (null = never Mega)
				if (this._cfg && this._cfg.megaSpecies !== undefined) {
					doMega = doMega && this._cfg.megaSpecies !== null && baseName === this._cfg.megaSpecies;
				}
				if (doMega) { choice += ' mega'; canMegaEvo = false; }
			}
			return choice;
		});
		this.choose(choices.join(', '));
	}

	// value of Mega Evolving each brought stone holder: its Mega form's best estimated hit on the foes
	bestMegaHolder() {
		const b = this.battle; if (!b || !this.mySide) return null;
		const foes = this.brought(this.foeSide); if (!foes.length) return null;
		const scores = new Map(); let best = null;
		for (const mon of this.brought(this.mySide)) {
			if (!mon.item || /-Mega/.test(mon.species.name)) continue;
			const it = b.dex.items.get(mon.item); if (!it.megaStone) continue;
			const megaName = it.megaStone[mon.species.name] || Object.values(it.megaStone)[0];
			const mega = b.dex.species.get(megaName); if (!mega.exists) continue;
			const ratio = s => (mega.baseStats[s] || 1) / (mon.species.baseStats[s] || 1);
			let v = 0;
			for (const f of foes) {
				let hit = 0;
				for (const ms of (mon.moveSlots || [])) {
					const m = b.dex.moves.get(ms.id); if (!m.basePower) continue;
					const typeBoost = mega.types.includes(m.type) && !mon.hasType(m.type) ? 1.5 : 1;
					hit = Math.max(hit, this.estPct(mon, m.id, f) * ratio(m.category === 'Physical' ? 'atk' : 'spa') * typeBoost);
				}
				v += Math.min(hit, 120);
			}
			v += (this.megaWeatherOf(mon) ? 25 : 0) + ratio('spe') * 10;
			scores.set(mon, v);
			if (!best || v > best.value) best = { mon, value: v };
		}
		if (best) best.scores = scores;
		return best;
	}

	// best bench Pokémon to switch in (brought, healthy, not already claimed), by threat on current foes
	pickSwitch(request, claimed = []) {
		const foes = this.foeActive();
		const n = (this.battle && this.battle.ruleTable && this.battle.ruleTable.pickedTeamSize) || 4;
		const cands = range(1, Math.min(n, request.side.pokemon.length)).filter(j => {
			const p = request.side.pokemon[j - 1];
			return p && !p.active && !p.condition.endsWith(' fnt') && !claimed.includes(j);
		});
		if (!cands.length) return 0;
		return cands.map(j => {
			const mon = this.mySide ? this.mySide.pokemon[j - 1] : null;
			const moves = (request.side.pokemon[j - 1].moves || []);
			const power = mon ? Math.max(0, ...moves.map(mid => Math.max(0, ...foes.map(f => this.estPct(mon, mid, f))))) : 0;
			const risk = mon ? Math.max(0, ...foes.map(f => this.bestHitOn(f, mon).pct)) : 0;
			return { j, v: power - 0.5 * risk };
		}).sort((a, b) => b.v - a.v)[0].j;
	}

	// ---------- bring-6 / pick-4 ----------
	// Preview SEARCH (config.previewSearch = games per candidate): instead of trusting the hand-scored bring,
	// generate a few sensible bring/lead options (default, Trick Room four, fast four, top-4 by value), play quick
	// simulated games of each vs the opponent's likely bring, and bring the best. Open team sheets only — it needs
	// the opponent's six sets. Simulated games use the plain rules (no recursion).
	chooseTeamPreview(team) {
		if (this._cfg && this._cfg.previewSearch && !this._cfg.order && !this._hidden && this.battle) {
			try { const r = this._previewSearch(team); if (r) return r; } catch (e) { /* fall back to the heuristic */ }
		}
		return this._chooseTeamPreview(team);
	}
	_previewSearch(team) {
		const b = this.battle; const G = this._cfg.previewSearch;
		const mine = this.mySide, foe = this.foeSide; if (!mine || !foe) return null;
		const { Teams } = require('../pokemon-showdown/dist/sim');
		const { newBattle, policyChoice, pending, submit } = require('./search/sync-battle.js');
		const packOf = side => Teams.pack(side.pokemon.map(p => Object.assign({}, p.set)));
		const myPacked = packOf(mine), foePacked = packOf(foe);
		const base = Object.assign({}, this._cfg); delete base.previewSearch;
		const order = cfg => { const saved = this._cfg; this._cfg = cfg; try { return this._chooseTeamPreview(team).replace(/^team /, ''); } finally { this._cfg = saved; } };
		const cands = new Set([order(base)]);
		// alternative fours: Trick Room mode / fast mode / straight top-4, each with the bot's own lead logic
		const n = (b.ruleTable && b.ruleTable.pickedTeamSize) || 4;
		const idx = [...Array(team.length).keys()].map(i => i + 1);
		const hasTR = i => (team[i - 1].moves || []).some(m => b.toID(m) === 'trickroom');
		const trFour = idx.filter(hasTR).slice(0, 1).concat(idx.filter(i => !hasTR(i))).slice(0, n);
		const fastFour = idx.filter(i => !hasTR(i)).slice(0, n);
		for (const four of [trFour, fastFour]) if (four.length === n) cands.add(order(Object.assign({}, base, { bringOnly: four })));
		if (cands.size < 3) cands.add(order(Object.assign({}, base, { bringOnly: idx.slice(0, n) })));
		if (cands.size === 1) return null;
		const meP1 = this._sideId === 'p1';
		let best = null;
		for (const o of cands) {
			let score = 0;
			for (let g = 0; g < G; g++) {
				const sb = newBattle(meP1 ? myPacked : foePacked, meP1 ? foePacked : myPacked, [17 + g, 29, 31, 37]); let guard = 0;
				while (!sb.ended && guard++ < 300) { const p = pending(sb); if (!p.length) break;
					const picks = p.map(s => [s.id, policyChoice(sb, s.id, s.id === this._sideId ? Object.assign({}, base, { order: o }) : null)]);
					for (const [id, c] of picks) submit(sb, id, c); }
				score += !sb.ended ? 0.5 : sb.winner === sb.sides[meP1 ? 0 : 1].name ? 1 : 0;
			}
			if (!best || score > best.score) best = { o, score };
		}
		return `team ${best.o}`;
	}
	_chooseTeamPreview(team) {
		if (this._cfg && this._cfg.order) return `team ${this._cfg.order.replace(/\s+/g, '')}`;  // forced by optimizer
		// Reg M-B brings 4. Pick a COHERENT four: speed control to set the mode, redirection/
		// disruption to protect the setter, the Mega for power, and hit hard — not four attackers.
		const n = this.battle && this.battle.ruleTable ? (this.battle.ruleTable.pickedTeamSize || 4) : 4;
		if (!this.battle || team.length <= n) return 'default';
		const b = this.battle;
		// Open Team Sheets: scout the opponent's six so the bring adapts to THIS matchup
		const foe6 = this.foeSide ? this.foeSide.pokemon.filter(p => p) : [];
		const matchupVal = (mon, moves) => {
			if (!foe6.length || !mon) return 0;
			let pressure = 0, threat = 0;
			for (const f of foe6) {
				let best = 0;
				for (const mid of moves) { const d = this.estPct(mon, mid, f); if (d > best) best = d; }
				pressure += Math.min(best, 110);                                  // how hard I hit each of their mons
				const fmoves = this.foeSlots(f).map(ms => b.toID(ms.id));
				for (const mid of fmoves) { const d = this.estPct(f, mid, mon); if (d > threat) threat = d; }  // their best hit on me
			}
			pressure /= foe6.length;
			// keep this a FLEX-slot tuner, not an override of the core game plan (speed control +100, redirect +55)
			return pressure * 0.22 - Math.max(0, threat - 70) * 0.35;           // reward offense; penalize being OHKO fodder
		};
		const scored = team.map((p, i) => {
			const mon = this.mySide.pokemon[i];
			const moves = (p.moves || []).map(m => b.toID(m));
			const ability = mon ? b.toID(mon.ability || (mon.set && mon.set.ability)) : '';
			let val = 0;
			const isSpeedCtrl = moves.some(m => ['trickroom', 'tailwind', 'icywind', 'electroweb'].includes(m));
			if (isSpeedCtrl) val += 100;                                              // the game plan
			if (moves.some(m => ['ragepowder', 'followme'].includes(m))) val += 55;   // redirection protects the setter
			if (moves.some(m => ['sleeppowder', 'spore', 'hypnosis'].includes(m))) val += 35;  // disruption buys a turn
			if (moves.includes('fakeout')) val += 32;
			// abilities that shield the setter from Fake Out / priority while TR goes up (e.g. Farigiraf's Armor Tail)
			if (['armortail', 'queenlymajesty', 'dazzling'].includes(ability)) val += 24;
			if (['intimidate'].includes(ability)) val += 28;
			if (['drought', 'drizzle', 'sandstream', 'snowwarning', 'orichalcumpulse', 'protosynthesis'].includes(ability)) val += 30;  // weather
			if (moves.some(m => ['helpinghand', 'partingshot', 'willowisp', 'taunt', 'encore'].includes(m))) val += 14;
			if (moves.includes('protect')) val += 6;
			const hasMega = !!(mon && mon.item && b.dex.items.get(mon.item).megaStone);
			if (hasMega) val += 26;                                                  // bringing the Mega
			const off = mon ? Math.max(mon.getStat('atk', false, true), mon.getStat('spa', false, true)) : 0;
			val += off / 4;
			val += matchupVal(mon, moves);                                          // adapt the bring to the opponent's six
			// what strong players actually bring into this six (replays): +W per unit of log-odds
			const ppw = this._cfg && this._cfg.previewPrior != null ? this._cfg.previewPrior : PREVIEW_W;
			const myNames = mon ? [mon.species.name, mon.species.baseSpecies] : [];
			const foeNames = foe6.map(f => f.species.name);
			const leadLo = ppw && mon ? previewLogit(myNames, foeNames, 2) : 0;
			if (ppw && mon) val += ppw * previewLogit(myNames, foeNames, 1);
			// does this mon shield a co-lead setter? redirection, Fake Out, or a priority-blocking ability
			const guardsSetter = moves.some(m => ['ragepowder', 'followme', 'fakeout'].includes(m))
				|| ['armortail', 'queenlymajesty', 'dazzling', 'intimidate'].includes(ability);
			const hasTR = moves.includes('trickroom');
			const spe = mon ? mon.getStat('spe', false, true) : 100;
			const hasTW = moves.includes('tailwind');
			return { i: i + 1, val, isSpeedCtrl, guardsSetter, hasMega, hasTR, hasTW, spe, off, leadLo, ppw };
		}).sort((a, b) => b.val - a.val);
		// MODE: a team with Trick Room picks between a Trick Room four (setter + its slowest hitters)
		// and a fast four (no setter: Tailwind / naturally fast mons), whichever fits THIS opponent.
		let modeBring = null; this._mode = 'natural';
		const trSet = scored.filter(x => x.hasTR);
		if (trSet.length && !this._vary && !(this._cfg && this._cfg.bringOnly)) {
			const fs = foe6.map(p => p.getStat('spe', false, true)).sort((a, b) => a - b);
			const foeMed = fs.length ? fs[Math.floor(fs.length / 2)] : 100;
			const clamp = v => Math.max(-40, Math.min(40, v));
			const trVal = x => x.val - (x.isSpeedCtrl && !x.hasTR ? 60 : 0) + clamp((foeMed - x.spe) * 0.6);
			const fastVal = x => x.val + clamp((x.spe - foeMed) * 0.4);
			const setter = trSet.slice().sort((a, b) => b.val - a.val)[0];
			const trBring = [setter, ...scored.filter(x => x !== setter).sort((a, b) => trVal(b) - trVal(a)).slice(0, n - 1)];
			const fastBring = scored.filter(x => !x.hasTR).sort((a, b) => fastVal(b) - fastVal(a)).slice(0, n);
			// Compare the two fours on the SAME footing: their value without the flat speed-control bonus,
			// plus how often each four actually moves first against THIS opponent's six (Trick Room flips
			// the order; a Tailwind setter in the fast four counts as ~1.5x speed over the game).
			const foeSpe = foe6.map(p => p.getStat('spe', false, true));
			const edge = (four, tr) => {
				const tw = !tr && four.some(x => x.hasTW) ? 1.5 : 1; let e = 0, w = 0;
				for (const x of four) { if (tr && x.hasTR) continue; const wt = Math.max(1, x.off) / 100;
					for (const fsp of foeSpe) { e += wt * ((tr ? x.spe < fsp : x.spe * tw > fsp) ? 1 : -1); w += wt; } }
				return w ? e / w : 0;
			};
			const core = x => x.val - (x.isSpeedCtrl ? 100 : 0);
			const trScore = trBring.reduce((a, x) => a + core(x), 0) + 140 * edge(trBring, true);
			const fastScore = fastBring.length >= n ? fastBring.reduce((a, x) => a + core(x), 0) + 140 * edge(fastBring, false) : -Infinity;
			this._modeScores = { tr: Math.round(trScore), fast: Math.round(fastScore) };
			if (trScore >= fastScore) { this._mode = 'tr'; modeBring = trBring; } else { this._mode = 'fast'; modeBring = fastBring; }
		}
		// Matrix "best line" mode: the search fixes WHICH four to bring (bringOnly) and lets
		// the bot order the leads/Mega. Restrict scoring to those four, keep them all.
		let pool = scored;
		if (this._cfg && this._cfg.bringOnly) { const set = new Set(this._cfg.bringOnly); pool = scored.filter(x => set.has(x.i)); }
		const bring = this._vary ? this._varyBring(pool, n) : (modeBring || pool.slice(0, n));
		// leads: one speed-control mon to set the mode + a partner that PROTECTS the setter,
		// so TR reliably goes up. Best partner = a redirect / Fake Out / priority-blocker (even if
		// it's a second setter like Farigiraf, whose Armor Tail stops Fake Out & priority).
		const setters = this._mode === 'tr' ? bring.filter(x => x.hasTR)
			: this._mode === 'fast' ? bring.filter(x => x.isSpeedCtrl && !x.hasTR) : bring.filter(x => x.isSpeedCtrl);
		let leads;
		if (setters.length) {
			const setter = setters[0];
			const others = bring.filter(x => x !== setter);
			let partner;
			if (this._vary) {
				// vary the co-lead for practice diversity, but keep it sane: prefer a guard
				// that protects the setter, else a second speed-setter, else anything.
				const guards = others.filter(x => x.guardsSetter);
				const seconds = others.filter(x => x.isSpeedCtrl);
				const pool = guards.length ? guards : seconds.length ? seconds : others;
				partner = pool[Math.floor(this._rand() * pool.length)];
			} else {
				partner = others.find(x => x.guardsSetter && !x.isSpeedCtrl)   // ideal: dedicated guard (Vivillon)
					|| others.find(x => x.guardsSetter)                              // a guard that also sets (Farigiraf/Armor Tail)
					|| others.find(x => !x.isSpeedCtrl)                              // any non-setter
					|| others[0];
			}
			const rest = bring.filter(x => x !== setter && x !== partner);
			leads = [setter, partner, ...rest];
		} else {
			leads = bring.slice();
			// no speed-control plan to build the leads around: lead what strong players lead into this six
			if (leads.length && leads[0].ppw) leads.sort((a, b) => (b.val + b.ppw * b.leadLo) - (a.val + a.ppw * a.leadLo));
			if (this._vary && leads.length > 1 && this._rand() < 0.5) [leads[0], leads[1]] = [leads[1], leads[0]];
		}
		// Commander: Dondozo + Tatsugiri only work together — bring both and lead them side by side
		const sp = i => { const m = this.mySide.pokemon[i - 1]; return m ? m.species.baseSpecies : ''; };
		const dz = scored.find(x => sp(x.i) === 'Dondozo'), tg = scored.find(x => sp(x.i) === 'Tatsugiri');
		if (dz && tg && !(this._cfg && (this._cfg.order || this._cfg.bringOnly))) {
			const rest = leads.filter(x => x !== dz && x !== tg).slice(0, Math.max(0, n - 2));
			leads = [dz, tg, ...rest];
		}
		return `team ${leads.map(x => x.i).join('')}`;
	}

	// Practice-mode bring: keep the core (speed control + the Mega) but draw the rest
	// from the strongest remaining mons with a little randomness, so each Arena game
	// brings a fresh, still-coherent four.
	_varyBring(scored, n) {
		const pool = scored.slice();
		const pick = [];
		const take = pred => { const i = pool.findIndex(pred); if (i >= 0) pick.push(pool.splice(i, 1)[0]); };
		take(x => x.isSpeedCtrl);   // always keep a way to control speed
		take(x => x.hasMega);       // always bring the Mega for power
		while (pick.length < n && pool.length) {
			const top = pool.slice(0, Math.max(2, n - pick.length + 1));   // consider the best few remaining
			const c = top[Math.floor(this._rand() * top.length)];
			pick.push(c); pool.splice(pool.indexOf(c), 1);
		}
		return pick.slice(0, n);
	}
}

module.exports = { GameplanBot, DEFAULT_NET, setHiddenPrior, DEFAULT_W };
