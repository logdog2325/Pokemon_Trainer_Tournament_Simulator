/*
 * Behaviour checks for GameplanBot's speed-control logic (Trick Room / Tailwind / turn order),
 * Perish Song piloting and team-preview mode choice. Plays real Reg M-D battles bot-vs-bot.
 *   node champions-sim/test-bot-speed.js
 */
const path = require('path');
const DIST = path.join(__dirname, '..', 'pokemon-showdown', 'dist');
const { BattleStream, getPlayerStreams, Teams } = require(path.join(DIST, 'sim'));
const { GameplanBot } = require('./gameplan-bot.js');
const FORMAT = 'gen9championsvgc2026regmd';
const S = (n, it, ab, ev, nat, mv) => `${n} @ ${it}\nAbility: ${ab}\nLevel: 50\nEVs: ${ev}\n${nat} Nature\n` + mv.map(m => '- ' + m).join('\n');

const TR_TEAM = [
	S('Farigiraf', 'Sitrus Berry', 'Armor Tail', '32 HP / 32 Def / 2 SpD', 'Relaxed', ['Trick Room', 'Psychic', 'Helping Hand', 'Protect']),
	S('Heatran', 'Heatranite', 'Flash Fire', '32 HP / 2 Def / 32 SpA', 'Quiet', ['Heat Wave', 'Earth Power', 'Flash Cannon', 'Protect']),
	S('Primarina', 'Leftovers', 'Liquid Voice', '32 HP / 2 Def / 32 SpA', 'Quiet', ['Hyper Voice', 'Moonblast', 'Perish Song', 'Protect']),
	S('Rillaboom', 'Miracle Seed', 'Grassy Surge', '32 HP / 32 Atk / 2 SpD', 'Brave', ['Fake Out', 'Grassy Glide', 'Wood Hammer', 'High Horsepower']),
	S('Kingambit', 'Black Glasses', 'Defiant', '32 HP / 32 Atk / 2 SpD', 'Brave', ['Kowtow Cleave', 'Sucker Punch', 'Iron Head', 'Protect']),
	S('Incineroar', 'Chople Berry', 'Intimidate', '32 HP / 2 Def / 32 SpD', 'Sassy', ['Fake Out', 'Flare Blitz', 'Parting Shot', 'Darkest Lariat']),
].join('\n\n');
const FAST_TEAM = [
	S('Whimsicott', 'Focus Sash', 'Prankster', '32 HP / 2 SpD / 32 Spe', 'Timid', ['Tailwind', 'Moonblast', 'Encore', 'Protect']),
	S('Latios', 'Latiosite', 'Levitate', '32 SpA / 32 Spe', 'Timid', ['Dragon Pulse', 'Luster Purge', 'Aura Sphere', 'Protect']),
	S('Sneasler', 'White Herb', 'Unburden', '2 HP / 32 Atk / 32 Spe', 'Jolly', ['Close Combat', 'Dire Claw', 'Fake Out', 'Protect']),
	S('Garchomp', 'Life Orb', 'Rough Skin', '2 HP / 32 Atk / 32 Spe', 'Jolly', ['Earthquake', 'Rock Slide', 'Dragon Claw', 'Protect']),
	S('Gholdengo', 'Choice Specs', 'Good as Gold', '2 HP / 32 SpA / 32 Spe', 'Timid', ['Make It Rain', 'Shadow Ball', 'Power Gem', 'Trick']),
	S('Regieleki', 'Magnet', 'Transistor', '2 HP / 32 SpA / 32 Spe', 'Timid', ['Electroweb', 'Thunderbolt', 'Volt Switch', 'Protect']),
].join('\n\n');
const DOZO_TEAM = [
	S('Dondozo', 'Leftovers', 'Unaware', '32 HP / 32 Def / 2 SpD', 'Impish', ['Wave Crash', 'Order Up', 'Earthquake', 'Protect']),
	S('Tatsugiri', 'Tatsugirinite', 'Commander', '2 HP / 32 SpA / 32 Spe', 'Modest', ['Draco Meteor', 'Muddy Water', 'Icy Wind', 'Protect']),
	S('Incineroar', 'Sitrus Berry', 'Intimidate', '32 HP / 2 Def / 32 SpD', 'Careful', ['Fake Out', 'Flare Blitz', 'Parting Shot', 'Darkest Lariat']),
	S('Kingambit', 'Black Glasses', 'Defiant', '32 HP / 32 Atk / 2 SpD', 'Adamant', ['Kowtow Cleave', 'Sucker Punch', 'Iron Head', 'Protect']),
	S('Whimsicott', 'Focus Sash', 'Prankster', '32 HP / 2 SpD / 32 Spe', 'Timid', ['Tailwind', 'Moonblast', 'Encore', 'Protect']),
	S('Garchomp', 'Life Orb', 'Rough Skin', '2 HP / 32 Atk / 32 Spe', 'Jolly', ['Earthquake', 'Rock Slide', 'Dragon Claw', 'Protect']),
].join('\n\n');

function play(t1, t2, seed, cfg1) {
	return new Promise(resolve => {
		const bs = new BattleStream(); const s = getPlayerStreams(bs);
		const b1 = new GameplanBot(s.p1, { battle: bs, side: 'p1', config: cfg1 }); b1.start();
		const b2 = new GameplanBot(s.p2, { battle: bs, side: 'p2' }); b2.start();
		let log = '', done = false;
		(async () => { for await (const c of s.omniscient) { log += c + '\n'; if (!done && /^\|(win\||tie$)/m.test(c)) { done = true; resolve({ log, b1, b2 }); } } })();
		s.omniscient.write(`>start ${JSON.stringify({ formatid: FORMAT, seed })}\n>player p1 ${JSON.stringify({ name: 'A', team: Teams.pack(Teams.import(t1)) })}\n>player p2 ${JSON.stringify({ name: 'B', team: Teams.pack(Teams.import(t2)) })}`);
	});
}

let pass = 0, fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`); ok ? pass++ : fail++; };

(async () => {
	// 1) Trick Room team vs fast team: picks TR mode, sets TR early, gets TR turns
	let trSetEarly = 0, trMode = 0, fastPicked = 0, games = 6;
	for (let g = 0; g < games; g++) {
		const { log, b1, b2 } = await play(TR_TEAM, FAST_TEAM, [g + 1, 2, 3, 4]);
		if (process.env.DEBUG) console.log('modes', b1._mode, b2._mode, log.split('\n').filter(l => /\|move\|/.test(l)).slice(0, 4).join(' / '));
		if (b1._mode === 'tr') trMode++;
		if (b2._mode !== 'tr') fastPicked++;
		const turns = log.split('|turn|');
		const early = turns.slice(0, 3).join('').match(/\|move\|p1[ab]: Farigiraf\|Trick Room/);
		if (early) trSetEarly++;
	}
	check('TR team chooses Trick Room mode vs a fast team', trMode === games, `${trMode}/${games}`);
	check('TR team sets Trick Room in the first two turns', trSetEarly >= games - 1, `${trSetEarly}/${games}`);
	check('fast team (no TR) never picks TR mode', fastPicked === games, `${fastPicked}/${games}`);

	// 2) Fast team never sets Tailwind under Trick Room, and the TR team doesn't reverse its own room
	let badTW = 0, selfReverse = 0;
	for (let g = 0; g < games; g++) {
		const { log } = await play(TR_TEAM, FAST_TEAM, [g + 11, 2, 3, 4]);
		let tr = false; let trBy = null;
		for (const line of log.split('\n')) {
			if (/\|-fieldstart\|move: Trick Room/.test(line)) { tr = true; trBy = (line.match(/\[of\] (p\d)/) || [])[1]; }
			if (/\|-fieldend\|move: Trick Room/.test(line)) tr = false;
			if (tr && /\|move\|p2[ab]: [^|]+\|Tailwind/.test(line)) badTW++;
			if (tr && trBy === 'p1' && /\|move\|p1[ab]: [^|]+\|Trick Room/.test(line)) selfReverse++;
		}
	}
	check('no Tailwind wasted under Trick Room', badTW === 0, `${badTW}`);
	check('TR team never cancels its own Trick Room', selfReverse === 0, `${selfReverse}`);

	// 3) Perish Song into Commander Dondozo, then switch out before our own count ends
	let perishUsed = 0, perishEscapes = 0, dozoPerished = 0;
	for (let g = 0; g < games; g++) {
		const lead = [S('Primarina', 'Leftovers', 'Liquid Voice', '32 HP / 2 Def / 32 SpA', 'Quiet', ['Hyper Voice', 'Moonblast', 'Perish Song', 'Protect']),
			S('Farigiraf', 'Sitrus Berry', 'Armor Tail', '32 HP / 32 Def / 2 SpD', 'Relaxed', ['Trick Room', 'Psychic', 'Helping Hand', 'Protect'])].join('\n\n');
		const rest = TR_TEAM.split('\n\n').filter(x => !/^(Primarina|Farigiraf)/.test(x)).join('\n\n');
		const { log } = await play(lead + '\n\n' + rest, DOZO_TEAM, [g + 21, 2, 3, 4], { order: '1234' });   // lead Primarina + Farigiraf
		if (/\|move\|p1[ab]: Primarina\|Perish Song/.test(log)) perishUsed++;
		if (/\|-start\|p2a: Dondozo\|perish0|\|faint\|p2[ab]: Dondozo/.test(log) && /perish/.test(log)) dozoPerished++;
		// our side reached perish1 but nobody of ours fainted to perish0
		if (/\|-start\|p1[ab]: [^|]+\|perish1/.test(log) && !/\|-start\|p1[ab]: [^|]+\|perish0/.test(log)) perishEscapes++;
	}
	check('uses Perish Song against Commander Dondozo', perishUsed >= games - 1, `${perishUsed}/${games}`);
	check('switches out before its own Perish count ends', perishEscapes >= perishUsed - 1, `${perishEscapes}/${perishUsed}`);
	console.log(`\n${pass} passed, ${fail} failed`);
	process.exit(fail ? 1 : 0);
})();
