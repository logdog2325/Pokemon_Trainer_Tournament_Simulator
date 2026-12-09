# Mono-Regi — GA result (tournament, open team sheets, best of 3)

Locks: all six Regis (species). Start: a top player's mono-Regi team for the current regulation (screenshot),
with tournament natures and calculated spreads. 8 GA rounds (single population) → clean-up → final comparison.

## Final comparison (deterministic smart bot, 24 most-faced archetypes × 8 games, same dice for every team)

| Team | Smart bot |
|---|---|
| **GA winner: bulky Bold Choice Specs Regice (Charge Beam over Mirror Coat), Regidrago 8 SpA → SpD** | **24.0%** |
| Original team | 12.5% |

Conclusion: the GA roughly doubles the win rate, but mono-Regi stays far below the field. The only changes that
survived are Regice's (Bold 32 HP / 32 Def, Choice Specs, Charge Beam) and Regidrago's spread; the clean-up dropped
Drain Punch over Crush Grip on Regigigas (smart bot 19.9% with it vs 35.9% without). Charge Beam on a Choice item
is wasteful — a coverage move there is worth testing by hand.

## Mono-Regi GA winner
```
Regigigas @ Sitrus Berry  
Ability: Slow Start  
Level: 50  
EVs: 10 HP / 9 Atk / 29 Def / 18 Spe  
Adamant Nature  
- Protect  
- Crush Grip  
- Thunder Wave  
- Wide Guard  

Regirock @ Choice Band  
Ability: Clear Body  
Level: 50  
EVs: 15 HP / 19 Atk / 32 SpD  
Impish Nature  
- Stone Edge  
- Rock Slide  
- Superpower  
- Ice Punch  

Regice @ Choice Specs  
Ability: Ice Body  
Level: 50  
EVs: 32 HP / 32 Def / 2 SpD  
Bold Nature  
- Ice Beam  
- Icy Wind  
- Focus Blast  
- Charge Beam  

Registeel @ Leftovers  
Ability: Clear Body  
Level: 50  
EVs: 16 HP / 32 Atk / 2 Def / 16 Spe  
Impish Nature  
- Protect  
- Heavy Slam  
- Body Press  
- Iron Defense  

Regieleki @ Focus Sash  
Ability: Transistor  
Level: 50  
EVs: 17 Def / 32 SpA / 17 Spe  
Timid Nature  
- Protect  
- Thunderbolt  
- Volt Switch  
- Electroweb  

Regidrago @ Life Orb  
Ability: Dragon's Maw  
Level: 50  
EVs: 15 SpA / 19 SpD / 32 Spe  
Timid Nature  
- Protect  
- Dragon Energy  
- Draco Meteor  
- Earth Power  

```
## Original team (top player screenshot)
```
Regigigas @ Sitrus Berry  
Ability: Slow Start  
Level: 50  
EVs: 10 HP / 9 Atk / 29 Def / 18 Spe  
Adamant Nature  
- Protect  
- Crush Grip  
- Thunder Wave  
- Wide Guard  

Regirock @ Choice Band  
Ability: Clear Body  
Level: 50  
EVs: 15 HP / 19 Atk / 32 SpD  
Impish Nature  
- Stone Edge  
- Rock Slide  
- Superpower  
- Ice Punch  

Regice @ Assault Vest  
Ability: Ice Body  
Level: 50  
EVs: 4 HP / 19 Def / 32 SpA / 11 Spe  
Modest Nature  
- Ice Beam  
- Icy Wind  
- Focus Blast  
- Mirror Coat  

Registeel @ Leftovers  
Ability: Clear Body  
Level: 50  
EVs: 16 HP / 32 Atk / 2 Def / 16 Spe  
Impish Nature  
- Protect  
- Heavy Slam  
- Body Press  
- Iron Defense  

Regieleki @ Focus Sash  
Ability: Transistor  
Level: 50  
EVs: 17 Def / 32 SpA / 17 Spe  
Timid Nature  
- Protect  
- Thunderbolt  
- Volt Switch  
- Electroweb  

Regidrago @ Life Orb  
Ability: Dragon's Maw  
Level: 50  
EVs: 23 SpA / 11 SpD / 32 Spe  
Timid Nature  
- Protect  
- Dragon Energy  
- Draco Meteor  
- Earth Power  

```
