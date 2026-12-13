#!/usr/bin/env node
/*
 * Pokémon Champions Regulation M-D (Dec 2, 2026 - Mar 3, 2027) — new Pokémon, Megas and items.
 * Sources: Serebii's Reg M-D page (https://www.serebii.net/pokemonchampions/rankedbattle/regulationm-d.shtml),
 * Nintendo Life's v1.3.0 article, and the datamine screenshot of new Pokémon/items.
 * ---------------------------------------------------------------------------
 * Adds a NEW mod `championsregmd` (inherits `champions`, i.e. Reg M-C) so Reg M-C stays unchanged,
 * and three formats: [Gen 9 Champions] VGC 2026 Reg M-D, ... (Bo3), BSS Reg M-D.
 * Idempotent: the mod files are rewritten each run; the formats block is tagged with PATCH_TAG.
 *
 *   node champions-sim/patches/regmd-2026-12-02.mjs      (then rebuild: cd pokemon-showdown && node build)
 *
 * setup-champions-engine.sh runs every champions-sim/patches/*.mjs after overlaying the official data.
 *
 * New Pokémon (24): Grumpig, Flygon, Zangoose, Seviper, Kecleon, Regirock, Regice, Registeel, Latias,
 *   Latios, Porygon-Z, Heatran, Regigigas, Cryogonal, Cobalion, Terrakion, Virizion, Greninja (Battle Bond),
 *   Regieleki, Regidrago, Grafaiai, Flamigo, Dondozo, Tatsugiri (Curly / Droopy / Stretchy)
 * New Megas: Mega Latias, Mega Latios, Mega Heatran, Mega Tatsugiri (all three forms)
 * New items: Choice Band, Choice Specs, Assault Vest, Weakness Policy, Toxic Orb, Flame Orb, Adrenaline Orb,
 *   Mirror Herb, Latiasite, Latiosite, Heatranite, Tatsugirinite
 *
 * REAL DATA (Serebii Pokémon Champions Pokédex, fetched 2026-12-04):
 *   - Learnsets for every new species are the real Champions movepools (see LEARNSETS).
 *   - Mega stats/abilities: Mega Heatran = Water Compaction; Mega Tatsugiri (all forms) = Special Order
 *     ("When the Pokémon enters a battle, its Sp. Atk stat is boosted by 1 stage"); Mega Latias/Latios = Levitate.
 *   - Battle Bond (Greninja-Bond): no Ash-Greninja form; after its first KO it gets +1 Atk / Sp. Atk / Speed,
 *     once per battle, and it can still Mega Evolve with Greninjite.
 *   - Signature moves Champions had marked "Past" are re-enabled (all are in the real learnsets): Mist Ball,
 *     Luster Purge, Magma Storm, Crush Grip, Thunder Cage, Dragon Energy, Doodle, Order Up, Conversion, Conversion 2.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PS = process.env.SHOWDOWN_DIR || path.resolve(__dirname, '..', '..', 'pokemon-showdown');
const MOD = path.join(PS, 'data', 'mods', 'championsregmd');
const FORMATS = path.join(PS, 'config', 'formats.ts');
const PATCH_TAG = 'regmd-2026-12-02';

const NEW_SPECIES = ['grumpig', 'flygon', 'zangoose', 'seviper', 'kecleon', 'regirock', 'regice', 'registeel',
	'latias', 'latios', 'porygonz', 'heatran', 'regigigas', 'cryogonal', 'cobalion', 'terrakion', 'virizion',
	'greninjabond', 'regieleki', 'regidrago', 'grafaiai', 'flamigo', 'dondozo',
	'tatsugiri', 'tatsugiridroopy', 'tatsugiristretchy'];
const NEW_MEGAS = ['latiasmega', 'latiosmega', 'heatranmega',
	'tatsugiricurlymega', 'tatsugiridroopymega', 'tatsugiristretchymega'];
const NEW_ITEMS = ['choiceband', 'choicespecs', 'assaultvest', 'weaknesspolicy', 'toxicorb', 'flameorb',
	'adrenalineorb', 'mirrorherb', 'latiasite', 'latiosite', 'heatranite', 'tatsugirinite'];

// Signature moves that Champions currently marks "Past": re-enabled in M-D for the species that own them.
const SIGNATURE_MOVES = {
	latias: ['mistball'], latios: ['lusterpurge'], heatran: ['magmastorm'], regigigas: ['crushgrip'],
	regieleki: ['thundercage'], regidrago: ['dragonenergy'], grafaiai: ['doodle'], dondozo: ['orderup'],
	porygonz: ['conversion', 'conversion2'],
};

// Movepools (move ids): the REAL Champions learnsets, copied from Serebii's Pokémon Champions Pokédex
// (serebii.net/pokedex-champions/<species>/, fetched 2026-12-04; Greninja-Bond from its Battle Bond page,
// the three Tatsugiri forms share one list). Signature moves are already in these lists.
const LEARNSETS = {
	cobalion: ['aerialace', 'airslash', 'aurasphere', 'bodypress', 'bodyslam', 'bounce', 'brickbreak', 'calmmind', 'closecombat', 'coaching', 'doubleedge', 'endure', 'facade', 'flashcannon', 'focusblast', 'gigaimpact', 'heavyslam', 'helpinghand', 'hyperbeam', 'irondefense', 'ironhead', 'megahorn', 'metalburst', 'metalsound', 'poisonjab', 'protect', 'psychup', 'quickattack', 'quickguard', 'raindance', 'reflect', 'rest', 'reversal', 'roar', 'round', 'sacredsword', 'safeguard', 'sandstorm', 'scaryface', 'sleeptalk', 'smartstrike', 'snore', 'stealthrock', 'steelbeam', 'stoneedge', 'substitute', 'sunnyday', 'superpower', 'swordsdance', 'taunt', 'thunderwave', 'upperhand', 'vacuumwave', 'voltswitch', 'xscissor', 'zenheadbutt'],
	cryogonal: ['acidarmor', 'acrobatics', 'ancientpower', 'auroraveil', 'avalanche', 'bind', 'blizzard', 'bodyslam', 'chillingwater', 'confuseray', 'endure', 'explosion', 'facade', 'flashcannon', 'freezedry', 'frostbreath', 'gigaimpact', 'haze', 'hyperbeam', 'icebeam', 'iceshard', 'icespinner', 'iciclespear', 'icywind', 'irondefense', 'lightscreen', 'nightslash', 'poisonjab', 'protect', 'raindance', 'rapidspin', 'recover', 'reflect', 'rest', 'round', 'scaryface', 'selfdestruct', 'sheercold', 'slash', 'sleeptalk', 'snore', 'snowscape', 'solarbeam', 'substitute', 'tripleaxel', 'waterpulse'],
	dondozo: ['aquatail', 'avalanche', 'bodypress', 'bodyslam', 'bulldoze', 'chillingwater', 'crunch', 'curse', 'dive', 'doubleedge', 'earthquake', 'endure', 'facade', 'flail', 'gigaimpact', 'heavyslam', 'hydropump', 'hyperbeam', 'icefang', 'irontail', 'liquidation', 'nobleroar', 'orderup', 'outrage', 'protect', 'raindance', 'rest', 'rockslide', 'scaryface', 'sleeptalk', 'soak', 'stompingtantrum', 'substitute', 'surf', 'thrash', 'tickle', 'waterfall', 'waterpulse', 'wavecrash', 'zenheadbutt'],
	flamigo: ['acrobatics', 'aerialace', 'agility', 'aircutter', 'airslash', 'bravebird', 'bulkup', 'chillingwater', 'closecombat', 'copycat', 'detect', 'doubleteam', 'dualwingbeat', 'endeavor', 'endure', 'facade', 'featherdance', 'feint', 'fling', 'fly', 'focusenergy', 'gigaimpact', 'hurricane', 'hyperbeam', 'liquidation', 'lowkick', 'lowsweep', 'lunge', 'megakick', 'payback', 'pounce', 'protect', 'psychup', 'quickguard', 'rest', 'reversal', 'roost', 'skyattack', 'sleeptalk', 'substitute', 'swordsdance', 'tailwind', 'taunt', 'thief', 'throatchop', 'upperhand', 'uturn', 'waterpulse', 'wideguard'],
	flygon: ['aerialace', 'agility', 'aircutter', 'airslash', 'alluringvoice', 'attract', 'bite', 'bodyslam', 'boomburst', 'breakingswipe', 'brutalswing', 'bugbite', 'bugbuzz', 'bulldoze', 'crunch', 'dig', 'doubleedge', 'dracometeor', 'dragoncheer', 'dragonclaw', 'dragondance', 'dragonpulse', 'dragonrush', 'dragontail', 'dualwingbeat', 'earthpower', 'earthquake', 'endure', 'facade', 'feint', 'fireblast', 'firepunch', 'firespin', 'firstimpression', 'fissure', 'flail', 'flamethrower', 'fly', 'focusenergy', 'gigadrain', 'gigaimpact', 'heatwave', 'helpinghand', 'hyperbeam', 'irontail', 'megakick', 'mudshot', 'mudslap', 'outrage', 'protect', 'psychicnoise', 'quickattack', 'rest', 'rockslide', 'rocktomb', 'roost', 'round', 'sandstorm', 'sandtomb', 'scaleshot', 'scorchingsands', 'screech', 'sleeptalk', 'snore', 'solarbeam', 'stealthrock', 'steelwing', 'stoneedge', 'strugglebug', 'substitute', 'sunnyday', 'superpower', 'tailwind', 'throatchop', 'thunderpunch', 'uproar', 'uturn', 'vacuumwave'],
	grafaiai: ['acidspray', 'acrobatics', 'batonpass', 'bite', 'copycat', 'crosspoison', 'dig', 'doodle', 'doubleedge', 'encore', 'endeavor', 'endure', 'facade', 'flatter', 'fling', 'foulplay', 'gigaimpact', 'gunkshot', 'helpinghand', 'knockoff', 'lowkick', 'lowsweep', 'mudshot', 'mudslap', 'nastyplot', 'partingshot', 'poisonfang', 'poisonjab', 'pounce', 'protect', 'psychup', 'raindance', 'rest', 'scaryface', 'shadowclaw', 'skittersmack', 'slash', 'sleeptalk', 'sludgebomb', 'sludgewave', 'substitute', 'sunnyday', 'superfang', 'swagger', 'switcheroo', 'swordsdance', 'taunt', 'thief', 'throatchop', 'toxic', 'toxicspikes', 'trailblaze', 'uturn', 'venoshock', 'xscissor'],
	greninjabond: ['acrobatics', 'aerialace', 'blizzard', 'bounce', 'brickbreak', 'brutalswing', 'chillingwater', 'counter', 'darkpulse', 'dig', 'dive', 'doubleteam', 'endure', 'extrasensory', 'facade', 'fling', 'flipturn', 'gigaimpact', 'grassknot', 'gunkshot', 'haze', 'helpinghand', 'hydrocannon', 'hydropump', 'hyperbeam', 'icebeam', 'icepunch', 'icywind', 'liquidation', 'lowkick', 'lowsweep', 'mudshot', 'mudslap', 'nightslash', 'protect', 'quickattack', 'raindance', 'rest', 'rockslide', 'rocktomb', 'roleplay', 'round', 'shadowsneak', 'skittersmack', 'sleeptalk', 'sludgewave', 'smackdown', 'snore', 'snowscape', 'spikes', 'substitute', 'surf', 'switcheroo', 'swordsdance', 'taunt', 'thief', 'toxicspikes', 'trailblaze', 'upperhand', 'uturn', 'waterfall', 'waterpulse', 'watershuriken', 'weatherball'],
	grumpig: ['allyswitch', 'amnesia', 'belch', 'bodypress', 'bodyslam', 'bounce', 'brickbreak', 'bulldoze', 'calmmind', 'chargebeam', 'chillingwater', 'confuseray', 'dazzlinggleam', 'dig', 'drainpunch', 'earthpower', 'encore', 'endeavor', 'endure', 'energyball', 'expandingforce', 'extrasensory', 'facade', 'firepunch', 'flashcannon', 'fling', 'focusblast', 'focuspunch', 'futuresight', 'gigaimpact', 'grassknot', 'helpinghand', 'hyperbeam', 'hypervoice', 'hypnosis', 'icepunch', 'icywind', 'imprison', 'irontail', 'lightscreen', 'lowkick', 'lowsweep', 'lunge', 'mirrorcoat', 'mudshot', 'mudslap', 'nastyplot', 'nightshade', 'payback', 'powergem', 'protect', 'psychic', 'psychicnoise', 'psychicterrain', 'psychup', 'psyshock', 'raindance', 'reflect', 'rest', 'round', 'seedbomb', 'shadowball', 'simplebeam', 'skillswap', 'sleeptalk', 'snarl', 'snore', 'snowscape', 'stompingtantrum', 'storedpower', 'substitute', 'sunnyday', 'taunt', 'teeterdance', 'thief', 'thunderpunch', 'thunderwave', 'trailblaze', 'trick', 'trickroom', 'uproar', 'whirlwind', 'zenheadbutt'],
	heatran: ['ancientpower', 'bodypress', 'bodyslam', 'bulldoze', 'burningjealousy', 'crunch', 'darkpulse', 'dig', 'dragonpulse', 'earthpower', 'earthquake', 'endure', 'facade', 'fireblast', 'firefang', 'firespin', 'flamecharge', 'flamethrower', 'flareblitz', 'flashcannon', 'gigaimpact', 'hardpress', 'heatcrash', 'heatwave', 'heavyslam', 'hyperbeam', 'irondefense', 'ironhead', 'lavaplume', 'lunge', 'magmastorm', 'metalsound', 'overheat', 'payback', 'pounce', 'powergem', 'protect', 'rest', 'rockblast', 'rockslide', 'rocktomb', 'round', 'sandstorm', 'scaryface', 'scorchingsands', 'selfdestruct', 'sleeptalk', 'snore', 'solarbeam', 'stealthrock', 'steelbeam', 'stompingtantrum', 'stoneedge', 'substitute', 'sunnyday', 'taunt', 'uproar', 'willowisp'],
	kecleon: ['aerialace', 'ancientpower', 'attract', 'bind', 'blizzard', 'bodyslam', 'brickbreak', 'chargebeam', 'dig', 'drainpunch', 'endure', 'facade', 'fakeout', 'feint', 'fireblast', 'firepunch', 'firstimpression', 'flamethrower', 'fling', 'foulplay', 'grassknot', 'icebeam', 'icepunch', 'icywind', 'irontail', 'knockoff', 'lowkick', 'megakick', 'nastyplot', 'powerwhip', 'protect', 'raindance', 'rest', 'rockslide', 'rocktomb', 'round', 'scaleshot', 'screech', 'shadowball', 'shadowclaw', 'shadowsneak', 'skillswap', 'slash', 'sleeptalk', 'snore', 'solarbeam', 'stealthrock', 'substitute', 'suckerpunch', 'sunnyday', 'thief', 'thunder', 'thunderbolt', 'thunderpunch', 'thunderwave', 'trick', 'trickroom', 'wonderroom'],
	latias: ['aerialace', 'agility', 'aircutter', 'airslash', 'alluringvoice', 'aurasphere', 'batonpass', 'bodyslam', 'breakingswipe', 'bulldoze', 'calmmind', 'chargebeam', 'charm', 'chillingwater', 'dive', 'doubleedge', 'dracometeor', 'dragoncheer', 'dragonclaw', 'dragondance', 'dragonpulse', 'drainingkiss', 'dualwingbeat', 'earthquake', 'endure', 'energyball', 'facade', 'fly', 'futuresight', 'gigaimpact', 'grassknot', 'guardsplit', 'healingwish', 'healpulse', 'helpinghand', 'hyperbeam', 'icebeam', 'icywind', 'lightscreen', 'liquidation', 'magicroom', 'mistball', 'mysticalfire', 'outrage', 'protect', 'psychic', 'psychocut', 'psychup', 'psyshock', 'raindance', 'recover', 'reflect', 'reflecttype', 'rest', 'roar', 'round', 'safeguard', 'sandstorm', 'scaleshot', 'shadowball', 'shadowclaw', 'sleeptalk', 'snore', 'solarbeam', 'steelwing', 'storedpower', 'substitute', 'sunnyday', 'surf', 'tailwind', 'thunder', 'thunderbolt', 'thunderwave', 'triattack', 'trick', 'waterfall', 'waterpulse', 'weatherball', 'whirlpool', 'wish', 'zenheadbutt'],
	latios: ['aerialace', 'agility', 'aircutter', 'airslash', 'allyswitch', 'aurasphere', 'batonpass', 'bodyslam', 'breakingswipe', 'bulldoze', 'calmmind', 'chargebeam', 'chillingwater', 'dive', 'doubleedge', 'dracometeor', 'dragoncheer', 'dragonclaw', 'dragondance', 'dragonpulse', 'dualwingbeat', 'earthquake', 'endure', 'energyball', 'facade', 'flipturn', 'fly', 'futuresight', 'gigaimpact', 'grassknot', 'healpulse', 'helpinghand', 'hyperbeam', 'icebeam', 'icywind', 'lightscreen', 'liquidation', 'lusterpurge', 'memento', 'mysticalfire', 'outrage', 'powersplit', 'protect', 'psychic', 'psychicnoise', 'psychocut', 'psychup', 'psyshock', 'raindance', 'recover', 'reflect', 'rest', 'roar', 'round', 'safeguard', 'sandstorm', 'scaleshot', 'shadowball', 'shadowclaw', 'simplebeam', 'sleeptalk', 'snore', 'solarbeam', 'steelwing', 'storedpower', 'substitute', 'sunnyday', 'surf', 'tailwind', 'thunder', 'thunderbolt', 'thunderwave', 'triattack', 'trick', 'waterfall', 'waterpulse', 'weatherball', 'wish', 'wonderroom', 'zenheadbutt'],
	porygonz: ['agility', 'blizzard', 'charge', 'chargebeam', 'confuseray', 'conversion', 'conversion2', 'darkpulse', 'discharge', 'doubleedge', 'eerieimpulse', 'electroweb', 'endure', 'facade', 'foulplay', 'gigaimpact', 'gravity', 'guardswap', 'hyperbeam', 'icebeam', 'icywind', 'irontail', 'lockon', 'magnetrise', 'metalsound', 'nastyplot', 'powerswap', 'protect', 'psychic', 'psyshock', 'raindance', 'recover', 'recycle', 'rest', 'round', 'selfdestruct', 'shadowball', 'sleeptalk', 'snore', 'solarbeam', 'speedswap', 'substitute', 'sunnyday', 'thief', 'thunder', 'thunderbolt', 'thunderwave', 'triattack', 'trick', 'trickroom', 'uproar', 'voltswitch', 'wonderroom', 'zapcannon', 'zenheadbutt'],
	regice: ['amnesia', 'ancientpower', 'avalanche', 'blizzard', 'bodypress', 'bodyslam', 'brickbreak', 'bulldoze', 'chargebeam', 'curse', 'earthquake', 'endure', 'explosion', 'facade', 'flashcannon', 'fling', 'focusblast', 'focuspunch', 'gigaimpact', 'gravity', 'hammerarm', 'heavyslam', 'hyperbeam', 'icebeam', 'icepunch', 'icespinner', 'iciclespear', 'icywind', 'ironhead', 'lockon', 'megakick', 'mirrorcoat', 'protect', 'psychup', 'raindance', 'rest', 'rockslide', 'rocktomb', 'round', 'safeguard', 'selfdestruct', 'sleeptalk', 'snore', 'snowscape', 'stompingtantrum', 'substitute', 'superpower', 'thunder', 'thunderbolt', 'thunderpunch', 'thunderwave', 'zapcannon'],
	regidrago: ['ancientpower', 'bite', 'bodyslam', 'breakingswipe', 'crunch', 'dracometeor', 'dragoncheer', 'dragonclaw', 'dragondance', 'dragonenergy', 'dragonpulse', 'earthpower', 'earthquake', 'endure', 'explosion', 'facade', 'firefang', 'focusenergy', 'gigaimpact', 'hammerarm', 'hyperbeam', 'icefang', 'lightscreen', 'outrage', 'protect', 'reflect', 'rest', 'reversal', 'round', 'safeguard', 'scaleshot', 'selfdestruct', 'sleeptalk', 'snore', 'substitute', 'thrash', 'thunderfang'],
	regieleki: ['acrobatics', 'agility', 'ancientpower', 'assurance', 'bodyslam', 'bounce', 'charge', 'chargebeam', 'eerieimpulse', 'electricterrain', 'electroball', 'electroweb', 'endure', 'explosion', 'extremespeed', 'facade', 'gigaimpact', 'hyperbeam', 'lightscreen', 'lockon', 'magnetrise', 'protect', 'raindance', 'rapidspin', 'reflect', 'rest', 'risingvoltage', 'round', 'safeguard', 'screech', 'selfdestruct', 'sleeptalk', 'snore', 'substitute', 'supercellslam', 'thrash', 'thunder', 'thunderbolt', 'thundercage', 'thunderwave', 'voltswitch', 'wildcharge', 'zapcannon'],
	regigigas: ['avalanche', 'bodypress', 'bodyslam', 'brickbreak', 'bulldoze', 'confuseray', 'crushgrip', 'darkestlariat', 'doubleedge', 'drainpunch', 'earthpower', 'earthquake', 'endure', 'facade', 'firepunch', 'fling', 'focusblast', 'focuspunch', 'gigaimpact', 'gravity', 'hammerarm', 'hardpress', 'heatcrash', 'heavyslam', 'highhorsepower', 'hyperbeam', 'icepunch', 'icywind', 'ironhead', 'knockoff', 'megakick', 'payback', 'protect', 'psychup', 'raindance', 'rest', 'rockslide', 'rocktomb', 'round', 'safeguard', 'sleeptalk', 'smackdown', 'snore', 'stompingtantrum', 'stoneedge', 'substitute', 'sunnyday', 'superpower', 'terrainpulse', 'thunder', 'thunderbolt', 'thunderpunch', 'thunderwave', 'wideguard', 'zenheadbutt'],
	regirock: ['ancientpower', 'bodypress', 'bodyslam', 'brickbreak', 'bulldoze', 'chargebeam', 'counter', 'curse', 'dig', 'doubleedge', 'drainpunch', 'earthpower', 'earthquake', 'endure', 'explosion', 'facade', 'firepunch', 'flashcannon', 'fling', 'focusblast', 'focuspunch', 'gigaimpact', 'gravity', 'hammerarm', 'hardpress', 'heavyslam', 'hyperbeam', 'icepunch', 'irondefense', 'ironhead', 'lockon', 'megakick', 'meteorbeam', 'powergem', 'protect', 'psychup', 'rest', 'rockblast', 'rockslide', 'rocktomb', 'round', 'safeguard', 'sandstorm', 'sandtomb', 'selfdestruct', 'sleeptalk', 'smackdown', 'snore', 'stealthrock', 'stompingtantrum', 'stoneedge', 'substitute', 'sunnyday', 'superpower', 'thunder', 'thunderbolt', 'thunderpunch', 'thunderwave', 'zapcannon'],
	registeel: ['amnesia', 'ancientpower', 'bodypress', 'bodyslam', 'brickbreak', 'bulldoze', 'chargebeam', 'curse', 'doubleedge', 'earthquake', 'endure', 'explosion', 'facade', 'flashcannon', 'fling', 'focusblast', 'focuspunch', 'gigaimpact', 'gravity', 'hammerarm', 'hardpress', 'heavyslam', 'hyperbeam', 'icepunch', 'icespinner', 'irondefense', 'ironhead', 'lockon', 'megakick', 'metalburst', 'metalsound', 'meteorbeam', 'protect', 'psychup', 'raindance', 'rest', 'rockslide', 'rocktomb', 'round', 'safeguard', 'sandstorm', 'sandtomb', 'selfdestruct', 'shadowclaw', 'sleeptalk', 'snore', 'stealthrock', 'steelbeam', 'steelroller', 'stompingtantrum', 'substitute', 'sunnyday', 'superpower', 'thunder', 'thunderbolt', 'thunderpunch', 'thunderwave', 'zapcannon'],
	seviper: ['acidspray', 'assurance', 'belch', 'bite', 'bodyslam', 'breakingswipe', 'brickbreak', 'brutalswing', 'bulldoze', 'coil', 'crunch', 'curse', 'darkpulse', 'dig', 'doubleedge', 'earthquake', 'endeavor', 'endure', 'facade', 'feint', 'finalgambit', 'firefang', 'flamethrower', 'gastroacid', 'gigadrain', 'gigaimpact', 'glare', 'gunkshot', 'haze', 'helpinghand', 'hyperbeam', 'icefang', 'ironhead', 'irontail', 'knockoff', 'lashout', 'nightslash', 'payback', 'poisonfang', 'poisonjab', 'pounce', 'powerwhip', 'protect', 'psychicfangs', 'raindance', 'rest', 'reversal', 'round', 'scaleshot', 'scaryface', 'screech', 'seedbomb', 'skittersmack', 'sleeptalk', 'sludgebomb', 'sludgewave', 'snarl', 'snore', 'spitup', 'stockpile', 'substitute', 'sunnyday', 'swagger', 'swallow', 'switcheroo', 'swordsdance', 'taunt', 'thief', 'throatchop', 'thunderfang', 'toxic', 'trailblaze', 'venoshock', 'wrap', 'xscissor', 'zenheadbutt'],
	tatsugiri: ['batonpass', 'chillingwater', 'counter', 'dracometeor', 'dragoncheer', 'dragondance', 'dragonpulse', 'endure', 'facade', 'gigaimpact', 'helpinghand', 'hydropump', 'hyperbeam', 'icywind', 'lunge', 'memento', 'mirrorcoat', 'muddywater', 'nastyplot', 'outrage', 'protect', 'raindance', 'rapidspin', 'rest', 'sleeptalk', 'soak', 'substitute', 'surf', 'taunt', 'tripleaxel', 'waterpulse', 'whirlpool'],
	tatsugiridroopy: ['batonpass', 'chillingwater', 'counter', 'dracometeor', 'dragoncheer', 'dragondance', 'dragonpulse', 'endure', 'facade', 'gigaimpact', 'helpinghand', 'hydropump', 'hyperbeam', 'icywind', 'lunge', 'memento', 'mirrorcoat', 'muddywater', 'nastyplot', 'outrage', 'protect', 'raindance', 'rapidspin', 'rest', 'sleeptalk', 'soak', 'substitute', 'surf', 'taunt', 'tripleaxel', 'waterpulse', 'whirlpool'],
	tatsugiristretchy: ['batonpass', 'chillingwater', 'counter', 'dracometeor', 'dragoncheer', 'dragondance', 'dragonpulse', 'endure', 'facade', 'gigaimpact', 'helpinghand', 'hydropump', 'hyperbeam', 'icywind', 'lunge', 'memento', 'mirrorcoat', 'muddywater', 'nastyplot', 'outrage', 'protect', 'raindance', 'rapidspin', 'rest', 'sleeptalk', 'soak', 'substitute', 'surf', 'taunt', 'tripleaxel', 'waterpulse', 'whirlpool'],
	terrakion: ['aerialace', 'airslash', 'aurasphere', 'bodyslam', 'brickbreak', 'bulldoze', 'calmmind', 'closecombat', 'coaching', 'doubleedge', 'earthpower', 'earthquake', 'endure', 'facade', 'focusblast', 'gigaimpact', 'headsmash', 'helpinghand', 'highhorsepower', 'hyperbeam', 'ironhead', 'megahorn', 'poisonjab', 'protect', 'psychup', 'quickattack', 'quickguard', 'reflect', 'rest', 'reversal', 'roar', 'rockblast', 'rockslide', 'rocktomb', 'round', 'sacredsword', 'safeguard', 'sandstorm', 'scaryface', 'sleeptalk', 'smackdown', 'smartstrike', 'snore', 'stealthrock', 'stompingtantrum', 'stoneedge', 'substitute', 'superpower', 'swordsdance', 'taunt', 'upperhand', 'xscissor', 'zenheadbutt'],
	virizion: ['aerialace', 'airslash', 'aurasphere', 'bodyslam', 'bounce', 'brickbreak', 'bulletseed', 'calmmind', 'closecombat', 'coaching', 'doubleedge', 'endure', 'energyball', 'facade', 'focusblast', 'gigadrain', 'gigaimpact', 'grassknot', 'grassyglide', 'helpinghand', 'hornleech', 'hyperbeam', 'leafblade', 'leafstorm', 'lightscreen', 'megahorn', 'protect', 'psychup', 'quickattack', 'quickguard', 'reflect', 'rest', 'reversal', 'roar', 'round', 'sacredsword', 'safeguard', 'scaryface', 'seedbomb', 'sleeptalk', 'smartstrike', 'snore', 'solarbeam', 'solarblade', 'stoneedge', 'substitute', 'sunnyday', 'superpower', 'swordsdance', 'synthesis', 'taunt', 'trailblaze', 'upperhand', 'vacuumwave', 'xscissor', 'zenheadbutt'],
	zangoose: ['aerialace', 'agility', 'aurasphere', 'batonpass', 'bellydrum', 'blizzard', 'bodyslam', 'brickbreak', 'closecombat', 'counter', 'crushclaw', 'curse', 'detect', 'dig', 'disable', 'doubleedge', 'doublehit', 'endeavor', 'endure', 'facade', 'fakeout', 'feint', 'finalgambit', 'fireblast', 'firepunch', 'flail', 'flamethrower', 'fling', 'focusblast', 'focuspunch', 'gigaimpact', 'grassknot', 'gunkshot', 'helpinghand', 'hyperbeam', 'icebeam', 'icepunch', 'icywind', 'irontail', 'knockoff', 'lowkick', 'lowsweep', 'nightslash', 'payback', 'poisonjab', 'powertrip', 'protect', 'quickattack', 'quickguard', 'raindance', 'rest', 'reversal', 'roar', 'rockslide', 'rocktomb', 'round', 'seedbomb', 'shadowball', 'shadowclaw', 'slash', 'sleeptalk', 'snore', 'solarbeam', 'substitute', 'sunnyday', 'surf', 'switcheroo', 'swordsdance', 'taunt', 'thief', 'throatchop', 'thunder', 'thunderbolt', 'thunderpunch', 'thunderwave', 'upperhand', 'xscissor', 'zenheadbutt'],
};

const header = `// AUTO-GENERATED by champions-sim/patches/${path.basename(fileURLToPath(import.meta.url))} — do not edit by hand.\n`;
const ent = (id, body) => `\t${id}: {\n${body}\t},\n`;
const files = {
	'scripts.ts': `${header}export const Scripts: ModdedBattleScriptsData = {\n\tinherit: 'champions',\n\tgen: 9,\n};\n`,
	'formats-data.ts': `${header}export const FormatsData: import('../../../sim/dex-species').ModdedSpeciesFormatsDataTable = {\n` +
		[...NEW_SPECIES, ...NEW_MEGAS].map(id => ent(id, `\t\ttier: "OU",\n\t\tdoublesTier: "DOU",\n`)).join('') + `};\n`,
	'items.ts': `${header}export const Items: import('../../../sim/dex-items').ModdedItemDataTable = {\n` +
		NEW_ITEMS.map(id => ent(id, `\t\tinherit: true,\n\t\tisNonstandard: null,\n`)).join('') +
		// Champions' canMegaEvo matches the exact species name, so Greninja-Bond needs its own Greninjite entry.
		ent('greninjite', `\t\tinherit: true,\n\t\tmegaStone: { "Greninja": "Greninja-Mega", "Greninja-Bond": "Greninja-Mega" },\n` +
			`\t\titemUser: ["Greninja", "Greninja-Bond"],\n`) + `};\n`,
	'moves.ts': `${header}export const Moves: import('../../../sim/dex-moves').ModdedMoveDataTable = {\n` +
		Object.values(SIGNATURE_MOVES).flat().map(id => ent(id, `\t\tinherit: true,\n\t\tisNonstandard: null,\n`)).join('') + `};\n`,
	'pokedex.ts': `${header}export const Pokedex: import('../../../sim/dex-species').ModdedSpeciesDataTable = {\n` +
		ent('heatranmega', `\t\tinherit: true,\n\t\tabilities: { 0: "Water Compaction" },\n`) +
		['tatsugiricurlymega', 'tatsugiridroopymega', 'tatsugiristretchymega']
			.map(id => ent(id, `\t\tinherit: true,\n\t\tabilities: { 0: "Special Order" },\n`)).join('') + `};\n`,
	'abilities.ts': `${header}export const Abilities: import('../../../sim/dex-abilities').ModdedAbilityDataTable = {\n` +
		ent('specialorder', [
			`\t\t// Mega Tatsugiri (Serebii): "When the Pokémon enters a battle, its Sp. Atk stat is boosted by 1 stage."`,
			`\t\tonStart(pokemon) {`,
			`\t\t\tthis.boost({ spa: 1 }, pokemon);`,
			`\t\t},`,
			`\t\tflags: {},`,
			`\t\tname: "Special Order",`,
			`\t\trating: 3,`,
			`\t\tnum: 10001,`,
		].join('\n') + '\n') +
		ent('battlebond', [
			`\t\t// Champions Greninja-Bond: no Ash-Greninja transformation. The first time it KOs a Pokémon with a`,
			`\t\t// move, it gets +1 Atk, +1 Sp. Atk and +1 Speed, once per battle; it can still Mega Evolve with Greninjite.`,
			`\t\tinherit: true,`,
			`\t\tonSourceAfterFaint(length, target, source, effect) {`,
			`\t\t\tif (source.bondTriggered) return;`,
			`\t\t\tif (effect?.effectType !== 'Move') return;`,
			`\t\t\tif (source.species.id === 'greninjabond' && source.hp && !source.transformed && source.side.foePokemonLeft()) {`,
			`\t\t\t\tthis.boost({ atk: 1, spa: 1, spe: 1 }, source, source, this.effect);`,
			`\t\t\t\tthis.add('-activate', source, 'ability: Battle Bond');`,
			`\t\t\t\tsource.bondTriggered = true;`,
			`\t\t\t}`,
			`\t\t},`,
		].join('\n') + '\n') + `};\n`,
	'learnsets.ts': `${header}export const Learnsets: import('../../../sim/dex-species').ModdedLearnsetDataTable = {\n` +
		Object.entries(LEARNSETS).map(([id, moves]) =>
			ent(id, `\t\tlearnset: {\n${moves.map(m => `\t\t\t${m}: ["9M"],`).join('\n')}\n\t\t},\n`)).join('') + `};\n`,
};

fs.mkdirSync(MOD, { recursive: true });
for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(MOD, f), s);
console.log(`  championsregmd: wrote ${Object.keys(files).length} files (${NEW_SPECIES.length} species, ${NEW_MEGAS.length} megas, ${NEW_ITEMS.length} items, ${Object.values(SIGNATURE_MOVES).flat().length} signature moves)`);

// Formats: insert the Reg M-D block right before the Reg M-C VGC entry (so M-D lists first).
let fsrc = fs.readFileSync(FORMATS, 'utf8');
if (fsrc.includes(PATCH_TAG)) {
	console.log('  config/formats.ts: Reg M-D formats already present');
} else {
	const anchor = '\t{\n\t\tname: "[Gen 9 Champions] VGC 2026 Reg M-C",';
	if (!fsrc.includes(anchor)) throw new Error('Reg M-C format anchor not found in config/formats.ts');
	const block = [
		`\t// [${PATCH_TAG}] Reg M-D (added by champions-sim/patches/regmd-2026-12-02.mjs)`,
		`\t{`,
		`\t\tname: "[Gen 9 Champions] VGC 2026 Reg M-D",`,
		`\t\tmod: 'championsregmd',`,
		`\t\tgameType: 'doubles',`,
		`\t\tbestOfDefault: true,`,
		`\t\truleset: ['Flat Rules', 'VGC Timer', 'Open Team Sheets'],`,
		`\t},`,
		`\t{`,
		`\t\tname: "[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)",`,
		`\t\tmod: 'championsregmd',`,
		`\t\tgameType: 'doubles',`,
		`\t\truleset: ['Flat Rules', 'VGC Timer', 'Force Open Team Sheets', 'Best of = 3'],`,
		`\t},`,
		`\t{`,
		`\t\tname: "[Gen 9 Champions] BSS Reg M-D",`,
		`\t\tmod: 'championsregmd',`,
		`\t\tbestOfDefault: true,`,
		`\t\truleset: ['Flat Rules', 'VGC Timer'],`,
		`\t},`,
	].join('\n') + '\n';
	fsrc = fsrc.replace(anchor, block + anchor);
	fs.writeFileSync(FORMATS, fsrc);
	console.log('  config/formats.ts: added VGC 2026 Reg M-D, Reg M-D (Bo3), BSS Reg M-D');
}
console.log(`${PATCH_TAG}: done.`);
