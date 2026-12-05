import type { TradeStatGroup } from "../../types/poe2";

export const MOCK_BASE_TYPES: string[] = [
  "Expert Dualstring Bow",
  "Dualstring Bow",
  "Wanderer Shoes",
  "Galvanic Wand",
  "Utility Belt",
  "Grand Regalia",
  "Gold Ring",
  "Diamond",
  "Bow",
];

export const MOCK_STAT_GROUPS: TradeStatGroup[] = [
  {
    id: "explicit",
    label: "Explicit",
    entries: [
      { id: "explicit.stat_inc_phys", text: "#% increased Physical Damage (Local)", type: "explicit" },
      { id: "explicit.stat_flat_phys", text: "Adds # to # Physical Damage (Local)", type: "explicit" },
      { id: "explicit.stat_flat_fire", text: "Adds # to # Fire Damage (Local)", type: "explicit" },
      { id: "explicit.stat_aps", text: "#% increased Attack Speed (Local)", type: "explicit" },
      { id: "explicit.stat_proj_lvl", text: "+# to Level of all Projectile Skills", type: "explicit" },
      { id: "explicit.stat_spell_lvl", text: "+# to Level of all Spell Skills", type: "explicit" },
      { id: "explicit.stat_inc_ev_es", text: "#% increased Evasion and Energy Shield (Local)", type: "explicit" },
      { id: "explicit.stat_life", text: "+# to maximum Life", type: "explicit" },
      { id: "explicit.stat_mana", text: "+# to maximum Mana", type: "explicit" },
      { id: "explicit.stat_rarity", text: "#% increased Rarity of Items found", type: "explicit" },
      { id: "explicit.stat_light_res", text: "+#% to Lightning Resistance", type: "explicit" },
      { id: "explicit.stat_fire_res", text: "+#% to Fire Resistance", type: "explicit" },
      { id: "explicit.stat_cd", text: "Skills have +# seconds to Cooldown", type: "explicit" },
      { id: "explicit.stat_onslaught", text: "You have Onslaught while on Full Life", type: "explicit" },
      { id: "explicit.stat_rune_eff", text: "#% increased effect of Socketed Runes", type: "explicit" },
      { id: "explicit.stat_arrow", text: "Bow Attacks fire # additional Arrows", type: "explicit" },
      { id: "explicit.stat_crafted_slot", text: "Can have # additional Crafted Modifiers", type: "explicit" },
      {
        id: "explicit.stat_mageblood_eff",
        text: "All Mage's Legacies have #% increased effect per duplicate Mage's Legacy you have",
        type: "explicit",
      },
      { id: "explicit.stat_264262054|3", text: "Legacy of Bismuth", type: "explicit" },
      { id: "explicit.stat_264262054|6", text: "Legacy of Granite", type: "explicit" },
      { id: "explicit.stat_264262054|8", text: "Legacy of Quicksilver", type: "explicit" },
      {
        id: "explicit.stat_wind_multiline",
        text: "Wind Skills which can be boosted by Elemental Ground Surfaces treat you\nas being boosted by Chilled Ground",
        type: "explicit",
      },
      {
        id: "explicit.stat_allocates",
        text: "Allocates #",
        type: "explicit",
        option: {
          options: [
            { id: 101, text: "Beef" },
            { id: 102, text: "Pure Power" },
          ],
        },
      },
      {
        id: "explicit.stat_ring_size",
        text: "Only affects Passives in # Ring",
        type: "explicit",
        option: {
          options: [
            { id: 1, text: "Small" },
            { id: 5, text: "Massive" },
          ],
        },
      },
      {
        id: "explicit.stat_prism_skill",
        text: "+# to Level of all # Skills",
        type: "explicit",
        option: {
          options: [
            { id: 77, text: "Spark" },
            { id: 78, text: "Arc" },
          ],
        },
      },
      {
        id: "explicit.stat_atd_small",
        text: "Small Passive Skills in Radius also grant #",
        type: "explicit",
        option: {
          options: [
            { id: 201, text: "+4% to Fire Resistance" },
            { id: 202, text: "+4% to Cold Resistance" },
          ],
        },
      },
    ],
  },
  {
    id: "implicit",
    label: "Implicit",
    entries: [
      { id: "implicit.stat_arrow", text: "Bow Attacks fire # additional Arrows", type: "implicit" },
      { id: "implicit.stat_ms", text: "#% increased Movement Speed", type: "implicit" },
      { id: "implicit.stat_flask", text: "#% of Flask Recovery applied Instantly", type: "implicit" },
      { id: "implicit.stat_charm", text: "Has # Charm Slots", type: "implicit" },
    ],
  },
  {
    id: "rune",
    label: "Rune",
    entries: [
      { id: "rune.stat_def", text: "#% increased Armour, Evasion and Energy Shield", type: "rune" },
      { id: "rune.stat_spell_lvl", text: "+# to Level of all Spell Skills", type: "rune" },
    ],
  },
  {
    id: "fractured",
    label: "Fractured",
    entries: [
      { id: "fractured.stat_ms", text: "#% increased Movement Speed", type: "fractured" },
    ],
  },
  {
    id: "crafted",
    label: "Crafted",
    entries: [
      { id: "crafted.stat_mana", text: "+# to maximum Mana", type: "crafted" },
      { id: "crafted.stat_cast", text: "#% increased Cast Speed", type: "crafted" },
      { id: "crafted.stat_crafted_slot", text: "Can have # additional Crafted Modifiers", type: "crafted" },
    ],
  },
  {
    id: "pseudo",
    label: "Pseudo",
    entries: [
      { id: "pseudo.pseudo_total_ele_res", text: "+#% total Elemental Resistance", type: "pseudo" },
      { id: "pseudo.pseudo_total_mana", text: "+# total maximum Mana", type: "pseudo" },
    ],
  },
];

export const FIXTURE_RARE_BOW = `Item Class: Bows
Rarity: Rare
Blight Needle
Dualstring Bow
--------
Quality: +10% (augmented)
Physical Damage: 90-170 (augmented)
Elemental Damage: 28-56 (augmented)
Critical Hit Chance: 5.00%
Attacks per Second: 1.38 (augmented)
--------
Sockets: S S
--------
Item Level: 79
--------
{ Implicit Modifier }
Bow Attacks fire an additional Arrow (implicit)
--------
{ Prefix Modifier "Tyrannical" (Tier: 2) — Damage, Physical, Attack }
112(110-134)% increased Physical Damage
{ Prefix Modifier "Flaring" (Tier: 1) — Damage, Physical, Attack }
Adds 18(15-22) to 34(28-40) Physical Damage
{ Prefix Modifier "Incinerating" (Tier: 2) — Damage, Elemental, Fire, Attack }
Adds 28(25-32) to 56(50-62) Fire Damage
{ Suffix Modifier "of Celebration" (Tier: 2) — Attack, Speed }
15(14-16)% increased Attack Speed
{ Suffix Modifier "of the Ranger" (Tier: 1) — Gem }
+2 to Level of all Projectile Skills`;

export const FIXTURE_FRACTURED_BOOTS = `Item Class: Boots
Rarity: Rare
Rune Goad
Wanderer Shoes
--------
Quality: +20% (augmented)
Evasion Rating: 210 (augmented)
Energy Shield: 81 (augmented)
--------
Sockets: S S
--------
Item Level: 82
--------
{ Implicit Modifier }
5% increased Movement Speed (implicit)
--------
{ Rune Modifier }
20% increased Armour, Evasion and Energy Shield (rune)
--------
{ Prefix Modifier "Cheetah's" (Tier: 1) }
35% increased Movement Speed (fractured)
{ Prefix Modifier "Seraphim's" (Tier: 1) }
92(92-100)% increased Evasion and Energy Shield
{ Prefix Modifier "Sapphire" (Tier: 2) }
+93(90-104) to maximum Mana
{ Suffix Modifier "of the Magpie" (Tier: 1) }
17(15-18)% increased Rarity of Items found
{ Suffix Modifier "of the Tempest" (Tier: 3) }
+31(31-35)% to Lightning Resistance`;

export const FIXTURE_MAGIC_BOW = `Item Class: Bows
Rarity: Magic
Superior Flaring Expert Dualstring Bow of Celebration
--------
Item Level: 81
--------
{ Prefix Modifier "Flaring" (Tier: 1) }
Adds 18 to 34 Physical Damage
{ Suffix Modifier "of Celebration" (Tier: 2) }
15% increased Attack Speed`;

export const FIXTURE_SKILL_GEM = `Item Class: Skill Gems
Rarity: Gem
Spark
--------
Level: 20 (Max)
Quality: +20% (augmented)
--------
Item Level: 82
--------
Corrupted`;

export const FIXTURE_MAGEBLOOD = `Item Class: Belts
Rarity: Unique
Mageblood
Utility Belt
--------
Item Level: 80
--------
{ Implicit Modifier }
20% of Flask Recovery applied Instantly (implicit)
{ Implicit Modifier }
Has 2(1-3) Charm Slots (implicit)
--------
All Mage’s Legacies have 46(25-50)% increased effect per duplicate Mage’s Legacy you have
Legacy of Granite(Armour) — Unscalable Value
Legacy of Bismuth(All Elemental Resistances) — Unscalable Value
Legacy of Granite(Armour) — Unscalable Value
Legacy of Quicksilver(Movement Speed) — Unscalable Value
--------
"A belt of endless power."`;

export const FIXTURE_MULTILINE_UNIQUE = `Item Class: Body Armours
Rarity: Unique
Tempest Garb
Grand Regalia
--------
Item Level: 82
--------
{ Implicit Modifier }
Has 1 Charm Slot (implicit)
--------
{ Unique Modifier }
Wind Skills which can be boosted by Elemental Ground Surfaces treat you
as being boosted by Chilled Ground
{ Unique Modifier }
You have Onslaught while on Full Life
(Onslaught grants 20% increased Skill Speed and 10% increased Movement Speed)
{ Unique Modifier — Rune }
100% increased effect of Socketed Runes
{ Unique Modifier }
Bow Attacks fire an additional Arrow
{ Unique Modifier }
+85(70-100) to maximum Life (mutated)
--------
"Carried by the cold gale."`;

export const FIXTURE_OPTION_JEWEL = `Item Class: Jewels
Rarity: Unique
Megalomaniac
Diamond
--------
Item Level: 81
--------
Allocates Beef
Allocates Pure Power
Only affects Passives in Massive Ring
+3(1-3) to Level of all Spark Skills
Small Passive Skills in Radius also grant +4% to Fire Resistance
--------
"Madness is a doorway."`;

export const FIXTURE_NEGATIVE_UNIQUE = `Item Class: Rings
Rarity: Unique
Ventor's Gamble
Gold Ring
--------
Item Level: 80
--------
-15(-40-40)% to Fire Resistance
12(0-40)% reduced Rarity of Items found
Skills have -1(-4--2) second to Cooldown`;

export const FIXTURE_CRAFTED_WAND = `Item Class: Wands
Rarity: Rare
Damnation Branch
Galvanic Wand
--------
Item Level: 81
--------
{ Rune Modifier }
+1 to Level of all Spell Skills (rune)
--------
{ Prefix Modifier "Sapphire" (Tier: 1) }
+154 to maximum Mana
{ Suffix Modifier "of the Archmage" (Tier: 1) }
+1 to Level of all Spell Skills
{ Crafted Suffix Modifier }
22% increased Cast Speed (crafted)
Can have 1 additional Crafted Modifier (crafted)`;
