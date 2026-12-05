import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { computeDefaultMin, parsePoe2Item } from "../parser/itemParser";
import { StatIndex } from "../services/tradeData";
import parityFixtures from "../../shared-fixtures/parser_parity.json";
import {
  FIXTURE_FRACTURED_BOOTS,
  FIXTURE_MAGEBLOOD,
  FIXTURE_MAGIC_BOW,
  FIXTURE_MULTILINE_UNIQUE,
  FIXTURE_NEGATIVE_UNIQUE,
  FIXTURE_OPTION_JEWEL,
  FIXTURE_RARE_BOW,
  FIXTURE_SKILL_GEM,
  MOCK_BASE_TYPES,
  MOCK_STAT_GROUPS,
} from "./fixtures/poe2Fixtures";

describe("itemParser", () => {
  const statIndex = new StatIndex(MOCK_STAT_GROUPS);

  it("computes min roll bounds safely for integers, decimals, and negatives", () => {
    expect(computeDefaultMin(100, 85)).toBe("85");
    expect(computeDefaultMin(0.5, 85)).toBe("0.42");
    expect(computeDefaultMin(1.5, 85)).toBe("1.2");
    expect(computeDefaultMin(-12, 85)).toBe("-12");
    expect(computeDefaultMin(null, 85)).toBe("");
  });

  it("parses rare weapon DPS, Avg Hit, Q20 projection, and No-AS DPS", () => {
    const item = parsePoe2Item(FIXTURE_RARE_BOW, statIndex, 85, null, MOCK_BASE_TYPES);
    expect(item).not.toBeNull();
    expect(item!.rarity).toBe("Rare");
    expect(item!.baseType).toBe("Dualstring Bow");
    expect(item!.weapon).toBeDefined();
    // physAvg = 130, eleAvg = 42, avgHit = 172, aps = 1.38, localApsPct = 15 => baseAps = 1.2
    expect(item!.weapon!.avgHit).toBe(172);
    expect(item!.weapon!.localApsPct).toBe(15);
    expect(item!.weapon!.noAsDps).toBe(206.4);
    expect(item!.weapon!.q20TotalDps).toBeGreaterThan(item!.weapon!.totalDps);
  });

  it("parses rare fractured boots with implicit, rune, fractured, prefix/suffix, and pseudo totals", () => {
    const item = parsePoe2Item(FIXTURE_FRACTURED_BOOTS, statIndex);
    expect(item).not.toBeNull();
    expect(item!.hasFractured).toBe(true);
    expect(item!.mods.some((m) => m.isFractured && m.statId === "fractured.stat_ms")).toBe(true);
    expect(item!.mods.some((m) => m.modType === "rune" && m.statId === "rune.stat_def")).toBe(true);
    expect(item!.mods.some((m) => m.modType === "pseudo" && m.statId === "pseudo.pseudo_total_ele_res")).toBe(true);
  });

  it("resolves exact base type on Magic single-line items using longest match", () => {
    const item = parsePoe2Item(FIXTURE_MAGIC_BOW, statIndex, 85, null, MOCK_BASE_TYPES);
    expect(item).not.toBeNull();
    expect(item!.rarity).toBe("Magic");
    expect(item!.baseType).toBe("Expert Dualstring Bow");
  });

  it("parses Skill Gems with level, quality, and corrupted state", () => {
    const item = parsePoe2Item(FIXTURE_SKILL_GEM, statIndex);
    expect(item).not.toBeNull();
    expect(item!.rarity).toBe("Gem");
    expect(item!.gemLevel).toBe(20);
    expect(item!.quality).toBe(20);
    expect(item!.corrupted).toBe(true);
  });

  it("keeps unheaded Unique explicit section on Mageblood, deduplicates Legacy variants, and strips flavor text", () => {
    const item = parsePoe2Item(FIXTURE_MAGEBLOOD, statIndex);
    expect(item).not.toBeNull();
    expect(item!.isMageblood).toBe(true);
    expect(item!.duplicateLegacyCount).toBe(1);
    const explicits = item!.mods.filter((m) => m.modType === "explicit");
    // 4 separate Legacy lines + 1 "All Mage's Legacies have ..." line = 5 explicit rows
    expect(explicits).toHaveLength(5);
    expect(explicits.every((m) => Boolean(m.statId))).toBe(true);
    const granites = explicits.filter((m) => m.cleanText === "Legacy of Granite");
    expect(granites).toHaveLength(2);
    expect(item!.mods.some((m) => m.cleanText.includes("endless power"))).toBe(false);
  });

  it("merges multi-line Unique mods, skips reminder tooltips, keeps { Unique Modifier — Rune } explicit, and strips (mutated)", () => {
    const item = parsePoe2Item(FIXTURE_MULTILINE_UNIQUE, statIndex);
    expect(item).not.toBeNull();
    const explicits = item!.mods.filter((m) => m.modType === "explicit");
    expect(explicits).toHaveLength(5);
    expect(explicits.every((m) => Boolean(m.statId))).toBe(true);
    expect(item!.mods.some((m) => m.cleanText.includes("Onslaught grants"))).toBe(false);
    expect(item!.mods.some((m) => m.statId === "implicit.stat_charm")).toBe(true);
  });

  it("resolves option-only and hybrid numeric+option Unique Jewel mods cleanly", () => {
    const item = parsePoe2Item(FIXTURE_OPTION_JEWEL, statIndex);
    expect(item).not.toBeNull();
    const explicits = item!.mods.filter((m) => m.modType === "explicit");
    expect(explicits).toHaveLength(5);
    expect(explicits.every((m) => Boolean(m.statId) && m.optionId !== undefined)).toBe(true);

    const prism = explicits.find((m) => m.cleanText.includes("Spark"))!;
    expect(prism.optionId).toBe(77);
    expect(prism.rollValue).toBe(3);

    const atd = explicits.find((m) => m.cleanText.includes("Small Passive"))!;
    expect(atd.optionId).toBe(201);
    expect(atd.rollValue).toBeNull();
    expect(atd.min).toBe("");
  });

  it("handles negative rolls and negates inverted polarity rolls", () => {
    const item = parsePoe2Item(FIXTURE_NEGATIVE_UNIQUE, statIndex);
    expect(item).not.toBeNull();
    const explicits = item!.mods.filter((m) => m.modType === "explicit");
    expect(explicits).toHaveLength(3);
    expect(explicits.every((m) => Boolean(m.statId))).toBe(true);

    const rarity = explicits.find((m) => m.statId === "explicit.stat_rarity")!;
    expect(rarity.rollValue).toBe(-12);
    expect(rarity.min).toBe("-12");
  });

  it("extracts positive bounds from hyphenated ranges (10-20) without treating second bound as negative", () => {
    const raw = `Item Class: Rings
Rarity: Rare
Test Band
Gold Ring
--------
Item Level: 80
--------
Adds 10-20 Fire Damage
-15% to Fire Resistance`;

    const item = parsePoe2Item(raw, statIndex);
    expect(item).not.toBeNull();
    const fire = item!.mods.find((m) => m.cleanText === "Adds 10-20 Fire Damage")!;
    expect(fire.values).toEqual([10, 20]);
    expect(fire.rollValue).toBe(15);

    const negRes = item!.mods.find((m) => m.cleanText === "-15% to Fire Resistance")!;
    expect(negRes.values).toEqual([-15]);
    expect(negRes.rollValue).toBe(-15);
  });

  it("matches shared Rust/TS parser_parity.json fixtures identically", () => {
    expect(parityFixtures.length).toBeGreaterThan(0);
    for (const fixture of parityFixtures) {
      const parsed = parsePoe2Item(fixture.rawText, statIndex);
      expect(parsed, `fixture ${fixture.name} should parse`).not.toBeNull();
      expect(parsed!.quality ?? 0, `quality in ${fixture.name}`).toBe(
        fixture.expectedQuality,
      );
      expect(parsed!.hasFractured, `hasFractured in ${fixture.name}`).toBe(
        fixture.expectedHasFractured,
      );

      const nonPseudo = parsed!.mods
        .filter((m) => m.modType !== "pseudo")
        .map((m) => ({
          cleanText: m.cleanText,
          modType: m.modType,
          isFractured: m.isFractured,
        }));
      expect(nonPseudo, `mods in ${fixture.name}`).toEqual(
        fixture.expectedMods,
      );
    }
  });

  it("keeps Desecrated + Explicit duplicate stats separate (no merging) and parses Runic Ward & isMutated", () => {
    const customIndex = new StatIndex([
      ...MOCK_STAT_GROUPS,
      {
        id: "explicit",
        label: "Explicit",
        entries: [
          {
            id: "explicit.stat_extra_chaos",
            text: "Gain #% of Damage as Extra Chaos Damage",
            type: "explicit",
          },
        ],
      },
      {
        id: "desecrated",
        label: "Desecrated",
        entries: [
          {
            id: "desecrated.stat_extra_chaos",
            text: "Gain #% of Damage as Extra Chaos Damage",
            type: "desecrated",
          },
        ],
      },
      {
        id: "skill",
        label: "Skill",
        entries: [
          {
            id: "skill.stat_spellslinger",
            text: "Grants Skill: Level # Spellslinger",
            type: "skill",
          },
        ],
      },
    ]);

    const wandRaw = `Item Class: Wands
Rarity: Rare
Soul Spell
Dueling Wand
--------
Quality: +20% (augmented)
Runic Ward: 221
--------
Sockets: S S
--------
Item Level: 84
--------
Grants Skill: Level 19 Spellslinger
--------
{ Desecrated Prefix Modifier }
Gain 28(28-30)% of Damage as Extra Chaos Damage (desecrated)
{ Prefix Modifier }
Gain 26(24-28)% of Damage as Extra Chaos Damage`;

    const wand = parsePoe2Item(wandRaw, customIndex)!;
    expect(wand.defenses.runicWard).toBe(221);
    expect(wand.isRuneforged).toBe(true);
    expect(wand.isDesecrated).toBe(true);

    const extraChaosMods = wand.mods.filter((m) =>
      m.cleanText.includes("Extra Chaos Damage"),
    );
    expect(extraChaosMods).toHaveLength(2);
    expect(extraChaosMods[0].cleanText).toBe(
      "Gain 28% of Damage as Extra Chaos Damage",
    );
    expect(extraChaosMods[1].cleanText).toBe(
      "Gain 26% of Damage as Extra Chaos Damage",
    );
    expect(extraChaosMods[0].mergedCount).toBeUndefined();
    expect(extraChaosMods[1].mergedCount).toBeUndefined();

    const skillMod = wand.mods.find((m) => m.modType === "skill")!;
    expect(skillMod.enabled).toBe(true);

    const mutatedUnique = parsePoe2Item(FIXTURE_MULTILINE_UNIQUE, statIndex)!;
    expect(mutatedUnique.mods.some((m) => m.isMutated)).toBe(true);
  });

  it("computes hybrid duo-res, Str->Life pseudo totals, empty prefix/suffix pseudos, and suppresses Q20 on Corrupted", () => {
    const pseudoIndex = new StatIndex([
      ...MOCK_STAT_GROUPS,
      {
        id: "pseudo",
        label: "Pseudo",
        entries: [
          {
            id: "pseudo.pseudo_total_ele_res",
            text: "+#% total Elemental Resistance",
            type: "pseudo",
          },
          {
            id: "pseudo.pseudo_total_chaos_res",
            text: "+#% total to Chaos Resistance",
            type: "pseudo",
          },
          {
            id: "pseudo.pseudo_total_life",
            text: "+# total maximum Life",
            type: "pseudo",
          },
          {
            id: "pseudo.pseudo_empty_prefix",
            text: "# Empty Prefix Modifiers",
            type: "pseudo",
          },
          {
            id: "pseudo.pseudo_empty_suffix",
            text: "# Empty Suffix Modifiers",
            type: "pseudo",
          },
        ],
      },
    ]);

    const rareRing = `Item Class: Rings
Rarity: Rare
Storm Band
Gold Ring
--------
Item Level: 82
--------
{ Prefix Modifier (Tier: 1) }
+80 to maximum Life
{ Suffix Modifier (Tier: 2) }
+20% to Fire and Cold Resistances
{ Suffix Modifier (Tier: 2) }
+15% to Fire and Chaos Resistances
{ Suffix Modifier (Tier: 2) }
+20 to Strength and Intelligence`;

    const parsedRing = parsePoe2Item(rareRing, pseudoIndex)!;
    // Ele res: Fire+Cold (20*2=40) + Fire+Chaos (15) = 55%
    const eleRes = parsedRing.mods.find(
      (m) => m.statId === "pseudo.pseudo_total_ele_res",
    );
    expect(eleRes?.rollValue).toBe(55);
    const chaosRes = parsedRing.mods.find(
      (m) => m.statId === "pseudo.pseudo_total_chaos_res",
    );
    expect(chaosRes?.rollValue).toBe(15);
    // Life: 80 + (20 Str * 2) = 120
    const life = parsedRing.mods.find(
      (m) => m.statId === "pseudo.pseudo_total_life",
    );
    expect(life?.rollValue).toBe(120);
    // 1 Prefix, 3 Suffixes -> 2 Empty Prefixes, 0 Empty Suffixes
    const emptyP = parsedRing.mods.find((m) => m.id === "pseudo-empty-prefix");
    const emptyS = parsedRing.mods.find((m) => m.id === "pseudo-empty-suffix");
    expect(emptyP?.rollValue).toBe(2);
    expect(emptyS).toBeUndefined();

    // Corrupted bow must suppress Q20 DPS projection and empty-affix pseudos
    const corruptedBow = parsePoe2Item(
      `${FIXTURE_RARE_BOW}\n--------\nCorrupted`,
      pseudoIndex,
      85,
      null,
      MOCK_BASE_TYPES,
    )!;
    expect(corruptedBow.corrupted).toBe(true);
    expect(corruptedBow.weapon?.q20TotalDps).toBeUndefined();
    expect(
      corruptedBow.mods.some((m) => m.id === "pseudo-empty-prefix"),
    ).toBe(false);
  });

  it("ignores Charm property lines and exposes switchable Azmeri Spirit variants on Rite of Passage", () => {
    const charmIndex = new StatIndex([
      {
        id: "explicit",
        label: "Explicit",
        entries: [
          {
            id: "explicit.stat_rarity",
            text: "#% increased Rarity of Items found",
            type: "explicit",
          },
          {
            id: "explicit.stat_boar",
            text: "Possessed by Spirit of the Boar for # seconds",
            type: "explicit",
          },
          {
            id: "explicit.stat_cat",
            text: "Possessed by Spirit of the Cat for # seconds",
            type: "explicit",
          },
          {
            id: "explicit.stat_wolf",
            text: "Possessed by Spirit of the Wolf for # seconds",
            type: "explicit",
          },
        ],
      },
    ]);

    const charmRaw = `Item Class: Charms
Rarity: Unique
Rite of Passage
Golden Charm
--------
Lasts 1.00 Seconds
Consumes 80 of 80 Charges on use
Currently has 80 Charges
15% increased Rarity of Items found
--------
Requirements:
Level: 50
--------
Item Level: 80
--------
Used when you kill a Rare or Unique enemy (implicit)
--------
Possessed by Spirit of the Boar for 18(10-20) seconds`;

    const parsed = parsePoe2Item(charmRaw, charmIndex)!;
    expect(parsed.name).toBe("Rite of Passage");
    expect(parsed.baseType).toBe("Golden Charm");
    expect(parsed.mods.some((m) => /consumes/i.test(m.cleanText))).toBe(false);
    expect(parsed.mods.some((m) => /used when/i.test(m.cleanText))).toBe(false);
    expect(parsed.mods).toHaveLength(2);
    expect(parsed.mods.every((m) => Boolean(m.statId))).toBe(true);

    const rarityMod = parsed.mods.find((m) =>
      /increased rarity of items found/i.test(m.cleanText),
    )!;
    expect(rarityMod.enabled).toBe(false);

    const spiritMod = parsed.mods.find((m) =>
      /possessed by spirit of the/i.test(m.cleanText),
    )!;
    expect(spiritMod.enabled).toBe(true);
    expect(spiritMod.rollValue).toBe(18);
    expect(spiritMod.isVariant).toBe(true);
    expect(spiritMod.statVariants?.map((v) => v.statId)).toEqual([
      "explicit.stat_boar",
      "explicit.stat_cat",
      "explicit.stat_wolf",
    ]);
    expect(spiritMod.statVariants?.[1].label).toBe(
      "Possessed by Spirit of the Cat for 18 seconds",
    );
  });

  it("parses Catalyst Quality on Rings and Amulets without leaking into mods", () => {
    const breachRingRaw = `Item Class: Rings
Rarity: Rare
Storm Band
Breach Ring
--------
Quality (Attack Modifiers): +40% (augmented)
--------
Requirements:
Level: 65
--------
Item Level: 82
--------
{ Prefix Modifier (Tier: 1) }
+80 to maximum Life`;

    const amuletRaw = `Item Class: Amulets
Rarity: Rare
Fate Collar
Solar Amulet
--------
Quality (Life and Mana Modifiers): +20% (augmented)
--------
Item Level: 80
--------
+15 to Spirit (implicit)
--------
+72 to maximum Life`;

    const parsedRing = parsePoe2Item(breachRingRaw, statIndex)!;
    expect(parsedRing.quality).toBe(40);
    expect(parsedRing.qualityType).toBe("Attack Modifiers");
    expect(parsedRing.mods.some((m) => /quality/i.test(m.cleanText))).toBe(false);

    const parsedAmulet = parsePoe2Item(amuletRaw, statIndex)!;
    expect(parsedAmulet.quality).toBe(20);
    expect(parsedAmulet.qualityType).toBe("Life and Mana Modifiers");
    expect(parsedAmulet.mods.some((m) => /quality/i.test(m.cleanText))).toBe(false);
  });

  it("does not auto-select non-numeric Unique mods (even if mutated), except Mageblood Legacies", () => {
    const uniqueIndex = new StatIndex([
      ...MOCK_STAT_GROUPS,
      {
        id: "explicit",
        label: "Explicit",
        entries: [
          {
            id: "explicit.stat_energy_double",
            text: "Energy Generation is doubled",
            type: "explicit",
          },
          {
            id: "explicit.stat_poison_contrib",
            text: "All Damage from Hits Contributes to Poison Magnitude",
            type: "explicit",
          },
          {
            id: "explicit.stat_str_req",
            text: "Strength can satisfy other Attribute Requirements of Melee Weapons and Melee Skills",
            type: "explicit",
          },
          {
            id: "explicit.stat_max_life",
            text: "+# to maximum Life",
            type: "explicit",
          },
        ],
      },
    ]);

    const uniqueRaw = `Item Class: Gloves
Rarity: Unique
Plaguefinger
Gauze Wraps
--------
Item Level: 80
--------
+65(50-80) to maximum Life
Energy Generation is doubled (mutated)
All Damage from Hits Contributes to Poison Magnitude
Strength can satisfy other Attribute Requirements of Melee Weapons and Melee Skills`;

    const parsed = parsePoe2Item(uniqueRaw, uniqueIndex)!;
    const lifeMod = parsed.mods.find((m) =>
      /maximum Life/i.test(m.cleanText),
    )!;
    const energyMod = parsed.mods.find(
      (m) => m.statId === "explicit.stat_energy_double",
    )!;
    const poisonMod = parsed.mods.find(
      (m) => m.statId === "explicit.stat_poison_contrib",
    )!;
    const strReqMod = parsed.mods.find((m) => m.statId === "explicit.stat_str_req")!;

    expect(lifeMod.enabled).toBe(true);
    expect(energyMod.enabled).toBe(false);
    expect(poisonMod.enabled).toBe(false);
    expect(strReqMod.enabled).toBe(false);

    // Mageblood Legacy mods remain auto-selected as the explicit exception
    const mb = parsePoe2Item(FIXTURE_MAGEBLOOD, statIndex)!;
    const legacies = mb.mods.filter((m) => m.isVariant);
    expect(legacies.length).toBeGreaterThan(0);
    expect(legacies.every((m) => m.enabled)).toBe(true);
  });
});
