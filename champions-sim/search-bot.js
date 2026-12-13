/*
 * SearchBot — GameplanBot plus a one-turn lookahead search at every move decision.
 * ---------------------------------------------------------------------------
 * The approach ladder-strength Showdown bots use: for each turn,
 *   1. take each side's most plausible joint actions (GameplanBot's scores, always including
 *      the heuristic's own pick and a Protect line),
 *   2. copy the battle for every (our action, their action) pair and play the copy forward a
 *      few turns with GameplanBot on both sides — several times with different RNG seeds
 *      (damage rolls, crits, accuracy, speed ties),
 *   3. solve the resulting payoff table as a simultaneous-move game (regret matching) and play
 *      our best line; with a human prior (built from Showdown replays) it best-responds to
 *      what real players actually click instead of to a perfect opponent.
 * Team preview and forced switches stay with GameplanBot.
 *
 *   new SearchBot(playerStream, { battle, side, search: { k, perMon, samples, horizon }, prior })
 */
const fs = require('fs');
const path = require('path');
const { GameplanBot } = require('./gameplan-bot.js');
const { searchTurn } = require('./search/search.js');

const DEFAULT_SEARCH = { k: 4, kFoe: 4, perMon: 2, samples: 2, horizon: 3, humanBlend: 0.5 };

function loadPrior(file = path.join(__dirname, 'human', 'move-prior.json')) {
	try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

class SearchBot extends GameplanBot {
	constructor(playerStream, opts = {}) {
		super(playerStream, opts);
		this._search = Object.assign({}, DEFAULT_SEARCH, opts.search || {});
		this._prior = opts.prior === undefined ? loadPrior() : opts.prior;
		this.searches = 0; this.fallbacks = 0;
	}
	receiveRequest(request) {
		if (request.wait || request.forceSwitch || request.teamPreview || !request.active || !this.battle) {
			return super.receiveRequest(request);
		}
		// our own Perish Song escape is a switch — keep the heuristic's rule for that
		const mine = this.mySide ? this.mySide.active : [];
		if (mine.some(p => p && p.volatiles && p.volatiles.perishsong && p.volatiles.perishsong.duration <= 1)) {
			return super.receiveRequest(request);
		}
		try {
			const r = searchTurn(this.battle, this._sideId, Object.assign({}, this._search, { prior: this._prior }));
			if (r && r.best && r.best.choice && r.best.choice !== 'default') {
				this.searches++;
				return this.choose(r.best.choice);
			}
		} catch (e) { /* fall through to the heuristic */ }
		this.fallbacks++;
		return super.receiveRequest(request);
	}
}

module.exports = { SearchBot, loadPrior };
