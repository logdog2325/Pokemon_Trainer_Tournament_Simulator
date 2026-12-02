#!/usr/bin/env node
/* Checks for champions-sim/patches/regmd-2026-12-02.mjs. Run after building the engine:
 *   node champions-sim/patches/test-regmd-2026-12-02.js
 */
const path = require('path');
const { Dex, Battle, Teams, TeamValidator } = require(path.resolve(__dirname, '..', '..', 'pokemon-showdown', 'dist', 'sim'));
const MD = 'gen9championsvgc2026regmd', MC = 'gen9championsvgc2026regmc';
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); };

const D = Dex.mod('championsregmd'), C = Dex.mod('champions');
const species = ['Grumpig', 'Flygon', 'Zangoose', 'Seviper', 'Kecleon', 'Regirock', 'Regice', 'Registeel', 'Latias', 'Latias-Mega',
	'Latios', 'Latios-Mega', 'Porygon-Z', 'Heatran', 'Heatran-Mega', 'Regigigas', 'Cryogonal', 'Cobalion', 'Terrakion', 'Virizion',
	'Greninja-Bond', 'Regieleki', 'Regidrago', 'Grafaiai', 'Flamigo', 'Dondozo', 'Tatsugiri', 'Tatsugiri-Droopy', 'Tatsugiri-Stretchy',
	'Tatsugiri-Curly-Mega', 'Tatsugiri-Droopy-Mega', 'Tatsugiri-Stretchy-Mega'];
check('all new species/Megas legal in Reg M-D', species.every(s => !D.species.get(s).isNonstandard),
	species.filter(s => D.species.get(s).isNonstandard).join(','));
check('none of them legal in Reg M-C', species.every(s => C.species.get(s).isNonstandard));
const items = ['Choice Band', 'Choice Specs', 'Assault Vest', 'Weakness Policy', 'Toxic Orb', 'Flame Orb', 'Adrenaline Orb',
	'Mirror Herb', 'Latiasite', 'Latiosite', 'Heatranite', 'Tatsugirinite'];
check('all new items legal in Reg M-D', items.every(i => !D.items.get(i).isNonstandard));
check('new items still illegal in Reg M-C', items.every(i => C.items.get(i).isNonstandard));
check('Mega Heatran has Water Compaction', D.species.get('Heatran-Mega').abilities[0] === 'Water Compaction');
check('Mega Tatsugiri has Special Grade', D.species.get('Tatsugiri-Curly-Mega').abilities[0] === 'Special Grade');
check('Reg M-D formats exist', [MD, MD + 'bo3', 'gen9championsbssregmd'].every(f => Dex.formats.get(f).exists));

const team = `Dondozo @ Leftovers\nAbility: Unaware\nLevel: 50\nEVs: 32 HP / 32 Atk / 2 Def\nAdamant Nature\n- Wave Crash\n- Order Up\n- Earthquake\n- Protect\n\n` +
	`Tatsugiri @ Tatsugirinite\nAbility: Commander\nLevel: 50\nEVs: 2 HP / 32 SpA / 32 Spe\nModest Nature\n- Draco Meteor\n- Muddy Water\n- Icy Wind\n- Protect\n\n` +
	`Heatran @ Heatranite\nAbility: Flash Fire\nLevel: 50\nEVs: 2 HP / 32 SpA / 32 Spe\nModest Nature\n- Heat Wave\n- Earth Power\n- Magma Storm\n- Protect\n\n` +
	`Latios @ Latiosite\nAbility: Levitate\nLevel: 50\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Draco Meteor\n- Luster Purge\n- Ice Beam\n- Protect\n\n` +
	`Cobalion @ Choice Band\nAbility: Justified\nLevel: 50\nEVs: 2 HP / 32 Atk / 32 Spe\nJolly Nature\n- Close Combat\n- Iron Head\n- Stone Edge\n- Sacred Sword\n\n` +
	`Regieleki @ Choice Specs\nAbility: Transistor\nLevel: 50\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Thunder Cage\n- Electroweb\n- Volt Switch\n- Thunderbolt`;
const t = Teams.import(team);
const vMD = TeamValidator.get(MD).validateTeam(t), vMC = TeamValidator.get(MC).validateTeam(t);
check('sample Reg M-D team validates in M-D', !vMD, vMD ? vMD.join(' | ') : '');
check('same team is rejected in M-C', !!vMC);

function battle(p1, choices) {
	const b = new Battle({ formatid: MD, seed: [1, 2, 3, 4] });
	b.setPlayer('p1', { team: Teams.pack(p1) }); b.setPlayer('p2', { team: Teams.pack(t) });
	b.makeChoices('team 123456', 'team 123456');
	for (const [x, y] of choices) { b.sides[0].choose(x); b.sides[1].choose(y); b.commitChoices(); }
	return b.log.join('\n');
}
let log = battle(t, [['move orderup 2, pass', 'move protect, move protect']]);
check('Commander activates (Dondozo +2 all)', /ability: Commander/.test(log) && /-boost\|p1a: Dondozo\|spe\|2/.test(log));
check('Order Up is usable', /\|move\|p1a: Dondozo\|Order Up/.test(log));
log = battle([t[1], t[2], t[0], t[3], t[4], t[5]], [['move protect mega, move protect', 'move protect, move protect']]);
check('Mega Tatsugiri: Special Grade gives +1 Sp. Atk', /-ability\|p1a: Tatsugiri\|Special Grade/.test(log) && /-boost\|p1a: Tatsugiri\|spa\|1/.test(log));
log = battle([t[2], t[1], t[0], t[3], t[4], t[5]], [['move protect mega, move protect', 'move protect, move protect']]);
check('Heatran Mega Evolves', /-mega\|p1a: Heatran\|Heatran\|Heatranite/.test(log));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
