import { describe, expect, it } from "vitest";
import { parsePoe2Item } from "../parser/itemParser";
import { StatIndex } from "../services/tradeData";
import {
  canProjectCatalystQuality,
  detectDefaultCatalyst,
  getMaxCatalystQuality,
  projectCatalystMods,
  projectFlatDefenseAtQ20,
} from "../services/qualityProjection";
import type { TradeStatGroup } from "../types/poe2";

const MOCK_GROUPS: TradeStatGroup[] = [
  {
    id: "implicit",
    label: "Implicit",
    entries: [
      {
        id: "implicit.inc_max_mana",
        text: "#% increased maximum Mana",
        type: "implicit",
      },
    ],
  },
  {
    id: "explicit",
    label: "Explicit",
    entries: [
      { id: "explicit.life", text: "+# to maximum Life", type: "explicit" },
      { id: "explicit.max_mana", text: "+# to maximum Mana", type: "explicit" },
      {
        id: "explicit.inc_max_mana",
        text: "#% increased maximum Mana",
        type: "explicit",
      },
      {
        id: "explicit.mana_eff",
        text: "#% increased Mana Cost Efficiency of Spells",
        type: "explicit",
      },
      {
        id: "explicit.mana_regen",
        text: "#% increased Mana Regeneration Rate",
        type: "explicit",
      },
      { id: "explicit.fire_res", text: "+#% to Fire Resistance", type: "explicit" },
      { id: "explicit.cold_res", text: "+#% to Cold Resistance", type: "explicit" },
      {
        id: "explicit.light_res",
        text: "+#% to Lightning Resistance",
        type: "explicit",
      },
      {
        id: "explicit.chaos_res",
        text: "+#% to Chaos Resistance",
        type: "explicit",
      },
      {
        id: "explicit.phys_atk",
        text: "Adds # to # Physical Damage to Attacks",
        type: "explicit",
      },
      {
        id: "explicit.spell_lvl",
        text: "+# to Level of all Spell Skills",
        type: "explicit",
      },
      {
        id: "explicit.spirit",
        text: "+# to Spirit",
        type: "explicit",
      },
    ],
  },
  {
    id: "pseudo",
    label: "Pseudo",
    entries: [
      {
        id: "pseudo.total_ele_res",
        text: "+#% total Elemental Resistance",
        type: "pseudo",
      },
      {
        id: "pseudo.total_life",
        text: "+# total maximum Life",
        type: "pseudo",
      },
      {
        id: "pseudo.total_mana",
        text: "+# total maximum Mana",
        type: "pseudo",
      },
    ],
  },
];

const statIndex = new StatIndex(MOCK_GROUPS);

describe("Quality Projection Engine (@20%Q / @40%Q Breach Ring)", () => {
  it("computes max Catalyst quality (20% standard, 40% Breach Ring) and respects corrupted/max caps", () => {
    const cleanRing = parsePoe2Item(
      `Item Class: Rings
Rarity: Rare
Storm Band
Gold Ring
--------
Item Level: 80
--------
+80 to maximum Life`,
      statIndex,
    )!;
    expect(getMaxCatalystQuality(cleanRing)).toBe(20);
    expect(canProjectCatalystQuality(cleanRing)).toBe(true);

    const breachRingAt20 = parsePoe2Item(
      `Item Class: Rings
Rarity: Rare
Storm Band
Breach Ring
--------
Quality (Attack Modifiers): +20% (augmented)
--------
Item Level: 82
--------
Adds 12 to 24 Physical Damage to Attacks`,
      statIndex,
    )!;
    expect(getMaxCatalystQuality(breachRingAt20)).toBe(40);
    expect(canProjectCatalystQuality(breachRingAt20)).toBe(true);
    expect(detectDefaultCatalyst(breachRingAt20)).toBe("Attack");

    const breachRingAt40 = parsePoe2Item(
      `Item Class: Rings
Rarity: Rare
Storm Band
Breach Ring
--------
Quality (Attack Modifiers): +40% (augmented)
--------
Item Level: 82
--------
Adds 14 to 28 Physical Damage to Attacks`,
      statIndex,
    )!;
    expect(canProjectCatalystQuality(breachRingAt40)).toBe(false);

    const corruptedRing = parsePoe2Item(
      `Item Class: Rings
Rarity: Rare
Storm Band
Breach Ring
--------
Item Level: 82
--------
+80 to maximum Life
--------
Corrupted`,
      statIndex,
    )!;
    expect(canProjectCatalystQuality(corruptedRing)).toBe(false);
  });

  it("projects Ring Resistance & Life mods + recalculates Pseudo totals at 20%Q without scaling unscalable mods", () => {
    const ring = parsePoe2Item(
      `Item Class: Amulets
Rarity: Rare
Fate Collar
Solar Amulet
--------
Item Level: 82
--------
{ Prefix Modifier "Vigorous" (Tier: 1) — Life }
+100 to maximum Life
{ Prefix Modifier "Magister's" (Tier: 1) — Caster, Gem }
+2 to Level of all Spell Skills
{ Suffix Modifier "of the Phoenix" (Tier: 2) — Elemental, Fire, Resistance }
+30% to Fire Resistance
{ Suffix Modifier "of the Glacier" (Tier: 2) — Elemental, Cold, Resistance }
+30% to Cold Resistance
{ Prefix Modifier "of Spirit" (Tier: 2) }
+30 to Spirit`,
      statIndex,
      85,
    )!;

    // Auto-detects Resistance because 2 Resistance mods match vs 1 Life mod
    expect(detectDefaultCatalyst(ring)).toBe("Resistance");

    const resProj = projectCatalystMods(ring, 20, "Resistance", statIndex, 85);
    const fireMod = resProj.find((m) => m.statId === "explicit.fire_res")!;
    const lifeMod = resProj.find((m) => m.statId === "explicit.life")!;
    const spellLvl = resProj.find((m) => m.statId === "explicit.spell_lvl")!;
    const spiritMod = resProj.find((m) => m.statId === "explicit.spirit")!;
    const pseudoEle = resProj.find((m) => m.statId === "pseudo.total_ele_res")!;

    expect(fireMod.rollValue).toBe(36);
    expect(fireMod.cleanText).toBe("+36% to Fire Resistance");
    expect(fireMod.projectedFrom).toBe(30);
    // Non-matching Life mod stays 100
    expect(lifeMod.rollValue).toBe(100);
    expect(lifeMod.projectedFrom).toBeUndefined();
    // Unscalable "+2 to Level of all Spell Skills" and "+30 to Spirit" never scale
    expect(spellLvl.rollValue).toBe(2);
    expect(spiritMod.rollValue).toBe(30);
    // Pseudo Total Elemental Resistance jumps from 60 -> 72
    expect(pseudoEle.rollValue).toBe(72);
    expect(pseudoEle.projectedFrom).toBe(60);

    // Caster Catalyst must STILL never scale "+2 to Level of all Spell Skills"
    const casterProj = projectCatalystMods(ring, 20, "Caster", statIndex, 85);
    expect(
      casterProj.find((m) => m.statId === "explicit.spell_lvl")!.rollValue,
    ).toBe(2);

    // Life Catalyst scales Life 100 -> 120 and updates pseudo total Life
    const lifeProj = projectCatalystMods(ring, 20, "Life", statIndex, 85);
    expect(lifeProj.find((m) => m.statId === "explicit.life")!.rollValue).toBe(
      120,
    );
    expect(
      lifeProj.find((m) => m.statId === "pseudo.total_life")!.rollValue,
    ).toBe(120);
  });

  it("automatically applies item Catalyst Quality on Ctrl+Alt+C rings (Kraken Loop +40% Mana) without double-scaling plain Ctrl+C", () => {
    const krakenLoopCtrlAltC = `Item Class: Rings
Rarity: Rare
Kraken Loop
Mnemonic Ring
--------
Quality (Mana Modifiers): +40% (augmented)
--------
Requirements:
Level: 64
--------
Item Level: 82
--------
{ Implicit Modifier }
6(5-6)% increased maximum Mana (implicit)
--------
{ Fractured Prefix Modifier }
26(20-30)% increased Mana Cost Efficiency of Spells (fractured)
{ Prefix Modifier "Djinni's" (Tier: 1) — Mana }
+171(160-179) to maximum Mana
{ Prefix Modifier }
5(4-6)% increased maximum Mana (desecrated)
{ Suffix Modifier "of Bameth" (Tier: 1) — Chaos, Resistance }
+26(24-27)% to Chaos Resistance
{ Suffix Modifier "of the Philosopher" (Tier: 1) — Mana }
69(60-69)% increased Mana Regeneration Rate
{ Suffix Modifier "of the Tempest" (Tier: 3) — Elemental, Lightning, Resistance }
+34(31-35)% to Lightning Resistance`;

    const parsed = parsePoe2Item(krakenLoopCtrlAltC, statIndex, 85)!;
    expect(parsed.quality).toBe(40);
    expect(parsed.qualityType).toBe("Mana Modifiers");

    const impMana = parsed.mods.find((m) => m.modType === "implicit")!;
    const fracEff = parsed.mods.find((m) => m.statId === "explicit.mana_eff")!;
    const flatMana = parsed.mods.find((m) => m.statId === "explicit.max_mana")!;
    const desecMana = parsed.mods.find((m) => m.modType === "desecrated")!;
    const chaosRes = parsed.mods.find((m) => m.statId === "explicit.chaos_res")!;
    const manaRegen = parsed.mods.find((m) => m.statId === "explicit.mana_regen")!;
    const lightRes = parsed.mods.find((m) => m.statId === "explicit.light_res")!;
    const pseudoMana = parsed.mods.find((m) => m.statId === "pseudo.total_mana")!;

    // Must match exact in-game tooltip values after +40% Mana Catalyst
    expect(impMana.cleanText).toBe("8% increased maximum Mana");
    expect(fracEff.cleanText).toBe("36% increased Mana Cost Efficiency of Spells");
    expect(flatMana.cleanText).toBe("+239 to maximum Mana");
    expect(desecMana.cleanText).toBe("7% increased maximum Mana");
    expect(manaRegen.cleanText).toBe("96% increased Mana Regeneration Rate");
    // Non-Mana mods remain untouched
    expect(chaosRes.cleanText).toBe("+26% to Chaos Resistance");
    expect(lightRes.cleanText).toBe("+34% to Lightning Resistance");
    // Pseudo total maximum Mana reflects the +40% boosted 239 (not 171!)
    expect(pseudoMana.rollValue).toBe(239);

    // Plain Ctrl+C (no { ... } headers, no roll ranges) already has in-game values -> must NOT double-scale!
    const krakenLoopPlainCtrlC = `Item Class: Rings
Rarity: Rare
Kraken Loop
Mnemonic Ring
--------
Quality (Mana Modifiers): +40% (augmented)
--------
Item Level: 82
--------
+239 to maximum Mana`;
    const plainParsed = parsePoe2Item(krakenLoopPlainCtrlC, statIndex, 85)!;
    expect(
      plainParsed.mods.find((m) => m.statId === "explicit.max_mana")!.rollValue,
    ).toBe(239);
  });

  it("scales Breach Ring from 20% -> 40% without double-dipping and handles switching Catalyst types", () => {
    const breachAt20 = parsePoe2Item(
      `Item Class: Rings
Rarity: Rare
Storm Band
Breach Ring
--------
Quality (Attack Modifiers): +20% (augmented)
--------
Item Level: 82
--------
{ Prefix Modifier "Flaring" (Tier: 1) — Damage, Physical, Attack }
Adds 10(8-12) to 20(18-24) Physical Damage to Attacks
{ Prefix Modifier "Vigorous" (Tier: 1) — Life }
+100(90-109) to maximum Life`,
      statIndex,
      85,
    )!;

    // On initial Ctrl+Alt+C parse, +20% Attack Catalyst is already applied: 10-20 -> 12-24
    expect(
      breachAt20.mods.find((m) => m.statId === "explicit.phys_atk")!.values,
    ).toEqual([12, 24]);

    // Scaling same catalyst (Attack 20% -> 40%): exact base 10-20 * 140/100 = 14-28
    const sameCat = projectCatalystMods(breachAt20, 40, "Attack", statIndex, 85);
    const atkMod = sameCat.find((m) => m.statId === "explicit.phys_atk")!;
    expect(atkMod.values).toEqual([14, 28]);
    expect(atkMod.cleanText).toBe("Adds 14 to 28 Physical Damage to Attacks");

    // Switching from Attack 20% -> Life 40%: Attack restores exact base 10-20, Life scales to 140
    const switchedCat = projectCatalystMods(
      breachAt20,
      40,
      "Life",
      statIndex,
      85,
    );
    expect(
      switchedCat.find((m) => m.statId === "explicit.phys_atk")!.values,
    ).toEqual([10, 20]);
    expect(
      switchedCat.find((m) => m.statId === "explicit.life")!.rollValue,
    ).toBe(140);
  });

  it("computes @20%Q projections for Sceptre Spirit, Runic Ward, and flat defense fallbacks", () => {
    const sceptre = parsePoe2Item(
      `Item Class: Sceptres
Rarity: Rare
Omen Sceptre
Rattling Sceptre
--------
Spirit: 100
--------
Item Level: 80
--------
+50 to maximum Mana`,
      statIndex,
    )!;
    expect(sceptre.defenses.spirit).toBe(100);
    expect(sceptre.defenses.q20Spirit).toBe(120);

    const corruptedSceptre = parsePoe2Item(
      `Item Class: Sceptres
Rarity: Rare
Omen Sceptre
Rattling Sceptre
--------
Spirit: 100
--------
Item Level: 80
--------
Corrupted`,
      statIndex,
    )!;
    expect(corruptedSceptre.defenses.q20Spirit).toBeUndefined();

    const wardArmour = parsePoe2Item(
      `Item Class: Body Armours
Rarity: Rare
Runic Vest
Runeforged Coat
--------
Runic Ward: 100
--------
Item Level: 80
--------
+50 to maximum Life`,
      statIndex,
    )!;
    expect(wardArmour.defenses.runicWard).toBe(100);
    expect(wardArmour.defenses.q20RunicWard).toBe(120);

    expect(projectFlatDefenseAtQ20(500, 0)).toBe(600);
    expect(projectFlatDefenseAtQ20(550, 10)).toBe(600);
    expect(projectFlatDefenseAtQ20(600, 20)).toBeUndefined();
  });
});
