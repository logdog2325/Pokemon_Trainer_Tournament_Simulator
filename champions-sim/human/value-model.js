/*
 * Position value (p1 win probability) shared by train-value.mjs (replay snapshots) and the search (live
 * battles). A position = { sides:[{alive, hp, megaUsed, tw, spe}, {...}], tr (turns left), turn }.
 */
'use strict';
function valueFeatures(s) {
	const [a, b] = s.sides; const t = Math.min(s.turn || 1, 20) / 10;
	const trFor = s.tr ? Math.max(-1, Math.min(1, (b.spe - a.spe) / 40)) * s.tr / 5 : 0;   // TR favours the slower side
	const twFor = (a.tw - b.tw) / 4;
	return [a.alive - b.alive, a.hp - b.hp, (a.alive - b.alive) * t, (a.hp - b.hp) * t, trFor, twFor, a.megaUsed - b.megaUsed,
		(a.alive - b.alive) === 0 ? 0 : Math.sign(a.alive - b.alive) / Math.max(1, Math.min(a.alive, b.alive))];
}
// live Showdown battle -> position (4 brought per side in Champions doubles)
function positionOf(battle) {
	const side = sd => {
		const n = (battle.ruleTable && battle.ruleTable.pickedTeamSize) || 4;
		const brought = sd.pokemon.slice(0, n);
		const live = brought.filter(p => !p.fainted && p.hp > 0);
		const spe = live.length ? live.reduce((a, p) => a + (p.species.baseStats.spe || 80), 0) / live.length : 80;
		const tw = sd.sideConditions && sd.sideConditions.tailwind ? (sd.sideConditions.tailwind.duration || 4) : 0;
		return { alive: live.length, hp: live.reduce((a, p) => a + p.hp / p.maxhp, 0), megaUsed: brought.some(p => /-Mega/.test(p.species.name)) ? 1 : 0, tw, spe };
	};
	const trs = battle.field.pseudoWeather && battle.field.pseudoWeather.trickroom;
	return { sides: [side(battle.sides[0]), side(battle.sides[1])], tr: trs ? (trs.duration || 5) : 0, turn: battle.turn };
}
function valueOf(model, pos) {
	const x = valueFeatures(pos); const z = x.reduce((a, v, k) => a + v * (model.w[k] || 0), 0);
	return 1 / (1 + Math.exp(-z));
}
module.exports = { valueFeatures, positionOf, valueOf };
