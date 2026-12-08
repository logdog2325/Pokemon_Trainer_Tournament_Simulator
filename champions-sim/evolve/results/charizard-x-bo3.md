# Mega Charizard X — GA result (tournament, open team sheets, best of 3)

Locks: Charizard species + Charizardite X. Start: a top-cut Charizard X tournament team (Garchomp / Whimsicott /
Rillaboom / Gholdengo / Basculegion). Exploration of 60 shells around Charizard → top 3 by the smart bot →
8 GA rounds (population 3, smart-bot replacement) → clean-up → final comparison.

## Final comparison (deterministic smart bot, 24 most-faced archetypes × 8 games, same dice for every team)

| Team | Smart bot |
|---|---|
| **GA winner: Regidrago @ Dragon Fang over Rillaboom, Adamant Garchomp, bulkier Basculegion** | **65.1%** |
| Tournament team as is | 54.7% |
| Tournament team with GA-tuned spreads (Gholdengo/Charizard HP, Whimsicott Def) | 53.1% |

Conclusion: the GA winner beats the tournament team by about 10 points. The smart bot preferred it at both
migrations, and the clean-up confirmed both kept changes (Garchomp Adamant 66.3% vs 53.6% without;
Basculegion spread 66.3% vs 60.3% without). The spread-only tweaks to the original team did not help.

Worst matchups (fast bot): Froslass / Raichu-Y, Meganium, Raichu-Y / Charizard-Y.

## GA winner (Regidrago version)
```
Charizard @ Charizardite X  
Ability: Blaze  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Adamant Nature  
- Dragon Claw  
- Flare Blitz  
- Swords Dance  
- Protect  

Garchomp @ Choice Band  
Ability: Rough Skin  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Adamant Nature  
- Dragon Claw  
- Stomping Tantrum  
- Poison Jab  
- Rock Slide  

Whimsicott @ Focus Sash  
Ability: Prankster  
Level: 50  
EVs: 2 HP / 32 SpA / 32 Spe  
Timid Nature  
- Tailwind  
- Moonblast  
- Sunny Day  
- Protect  

Regidrago @ Dragon Fang  
Ability: Dragon's Maw  
Level: 50  
EVs: 32 SpA / 11 SpD / 23 Spe  
Timid Nature  
- Dragon Energy  
- Earth Power  
- Draco Meteor  
- Protect  

Gholdengo @ Choice Specs  
Ability: Good as Gold  
Level: 50  
EVs: 2 HP / 32 SpA / 32 Spe  
Timid Nature  
- Make It Rain  
- Shadow Ball  
- Thunderbolt  
- Power Gem  

Basculegion @ Life Orb  
Ability: Adaptability  
Level: 50  
EVs: 32 Atk / 11 SpD / 23 Spe  
Adamant Nature  
- Last Respects  
- Liquidation  
- Aqua Jet  
- Protect  

```
## Tournament team, GA-tuned spreads (version A at round 6)
```
Charizard @ Charizardite X  
Ability: Blaze  
Level: 50  
EVs: 6 HP / 32 Atk / 28 Spe  
Adamant Nature  
- Dragon Claw  
- Flare Blitz  
- Swords Dance  
- Protect  

Garchomp @ Choice Band  
Ability: Rough Skin  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Jolly Nature  
- Dragon Claw  
- Stomping Tantrum  
- Poison Jab  
- Rock Slide  

Whimsicott @ Focus Sash  
Ability: Prankster  
Level: 50  
EVs: 2 HP / 4 Def / 32 SpA / 28 Spe  
Timid Nature  
- Tailwind  
- Moonblast  
- Sunny Day  
- Protect  

Rillaboom @ Assault Vest  
Ability: Grassy Surge  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Adamant Nature  
- Wood Hammer  
- Grassy Glide  
- High Horsepower  
- Fake Out  

Gholdengo @ Choice Specs  
Ability: Good as Gold  
Level: 50  
EVs: 10 HP / 32 SpA / 24 Spe  
Timid Nature  
- Make It Rain  
- Shadow Ball  
- Thunderbolt  
- Power Gem  

Basculegion @ Life Orb  
Ability: Adaptability  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Adamant Nature  
- Last Respects  
- Liquidation  
- Aqua Jet  
- Protect  

```
## Tournament team original
```
Charizard @ Charizardite X  
Ability: Blaze  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Adamant Nature  
- Dragon Claw  
- Flare Blitz  
- Swords Dance  
- Protect  

Garchomp @ Choice Band  
Ability: Rough Skin  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Jolly Nature  
- Dragon Claw  
- Stomping Tantrum  
- Poison Jab  
- Rock Slide  

Whimsicott @ Focus Sash  
Ability: Prankster  
Level: 50  
EVs: 2 HP / 32 SpA / 32 Spe  
Timid Nature  
- Tailwind  
- Moonblast  
- Sunny Day  
- Protect  

Rillaboom @ Assault Vest  
Ability: Grassy Surge  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Adamant Nature  
- Wood Hammer  
- Grassy Glide  
- High Horsepower  
- Fake Out  

Gholdengo @ Choice Specs  
Ability: Good as Gold  
Level: 50  
EVs: 2 HP / 32 SpA / 32 Spe  
Timid Nature  
- Make It Rain  
- Shadow Ball  
- Thunderbolt  
- Power Gem  

Basculegion @ Life Orb  
Ability: Adaptability  
Level: 50  
EVs: 2 HP / 32 Atk / 32 Spe  
Adamant Nature  
- Last Respects  
- Liquidation  
- Aqua Jet  
- Protect  

```
