import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { parsePoe2Item } from "../parser/itemParser";
import { StatIndex } from "../services/tradeData";
import { createDefaultFilterToggles } from "../services/tradeQuery";
import {
  applySearchProfile,
  computeModDisplayScore,
  computeModRollQuality,
  formatCopyBuyoutPrice,
  formatModTierCode,
  getHiddenModInfo,
  stepNumericByWheel,
} from "../services/modHelpers";
import type { ParsedMod } from "../types/poe2";
import {
  FIXTURE_FRACTURED_BOOTS,
  FIXTURE_MAGEBLOOD,
  FIXTURE_RARE_BOW,
  MOCK_BASE_TYPES,
  MOCK_STAT_GROUPS,
} from "./fixtures/poe2Fixtures";

function makeMod(rawText: string, cleanText: string): ParsedMod {
  return {
    id: "m-1",
    rawText,
    cleanText,
    modType: "explicit",
    isFractured: false,
    statId: "explicit.test",
    statLabel: cleanText,
    values: [],
    rollValue: null,
    enabled: false,
    min: "",
    max: "",
  };
}

describe("modHelpers — Roll Quality %", () => {
  it("computes single-range, dual-range, perfect, and negative roll percentages", () => {
    const low = computeModRollQuality(
      makeMod("112(110-134)% increased Physical Damage", "112% increased Physical Damage"),
    );
    expect(low).toEqual({ percent: 8, grade: "low", rangeSummary: "110-134" });

    const dual = computeModRollQuality(
      makeMod(
        "Adds 18(15-22) to 34(28-40) Physical Damage",
        "Adds 18 to 34 Physical Damage",
      ),
    );
    // (3/7 + 6/12) / 2 = (0.4285 + 0.5) / 2 = 0.464 -> 46%
    expect(dual).toEqual({
      percent: 46,
      grade: "mid",
      rangeSummary: "15-22 / 28-40",
    });

    const high = computeModRollQuality(
      makeMod(
        "All Mage's Legacies have 46(25-50)% increased effect",
        "All Mage's Legacies have 46% increased effect",
      ),
    );
    expect(high).toEqual({ percent: 84, grade: "high", rangeSummary: "25-50" });

    const perfect = computeModRollQuality(
      makeMod("+35(31-35)% to Lightning Resistance", "+35% to Lightning Resistance"),
    );
    expect(perfect).toEqual({
      percent: 100,
      grade: "perfect",
      rangeSummary: "31-35",
    });

    const negative = computeModRollQuality(
      makeMod("-12(-15--10)% to Fire Resistance", "-12% to Fire Resistance"),
    );
    expect(negative).toEqual({
      percent: 60,
      grade: "mid",
      rangeSummary: "-15--10",
    });
  });

  it("returns null when no range annotation exists", () => {
    expect(
      computeModRollQuality(
        makeMod("35% increased Movement Speed (fractured)", "35% increased Movement Speed"),
      ),
    ).toBeNull();
    expect(
      computeModRollQuality(
        makeMod("Legacy of Granite(Armour) — Unscalable Value", "Legacy of Granite"),
      ),
    ).toBeNull();
  });
});

describe("modHelpers — Hidden Local Mods", () => {
  const statIndex = new StatIndex(MOCK_STAT_GROUPS);

  it("identifies local weapon DPS mods on rare bows without hiding +Skills or Implicits", () => {
    const bow = parsePoe2Item(
      FIXTURE_RARE_BOW,
      statIndex,
      85,
      null,
      MOCK_BASE_TYPES,
    )!;
    const hidden = bow.mods.filter((m) => getHiddenModInfo(m, bow)?.kind === "dps");
    expect(hidden.map((m) => m.cleanText)).toEqual([
      "112% increased Physical Damage",
      "Adds 18 to 34 Physical Damage",
      "Adds 28 to 56 Fire Damage",
      "15% increased Attack Speed",
    ]);

    const projSkill = bow.mods.find((m) =>
      m.cleanText.includes("Projectile Skills"),
    )!;
    const implicitArrow = bow.mods.find((m) =>
      m.cleanText.includes("additional Arrow"),
    )!;
    expect(getHiddenModInfo(projSkill, bow)).toBeNull();
    expect(getHiddenModInfo(implicitArrow, bow)).toBeNull();
  });

  it("identifies local armour defense mods on boots without hiding fractured, rune, or resist mods", () => {
    const boots = parsePoe2Item(
      FIXTURE_FRACTURED_BOOTS,
      statIndex,
      85,
      null,
      MOCK_BASE_TYPES,
    )!;
    const hidden = boots.mods.filter(
      (m) => getHiddenModInfo(m, boots)?.kind === "defense",
    );
    expect(hidden).toHaveLength(1);
    expect(hidden[0].cleanText).toContain("Evasion and Energy Shield");

    const fracturedMs = boots.mods.find((m) => m.isFractured)!;
    const runeMod = boots.mods.find((m) => m.modType === "rune")!;
    expect(getHiddenModInfo(fracturedMs, boots)).toBeNull();
    expect(getHiddenModInfo(runeMod, boots)).toBeNull();
  });

  it("never hides modifiers on Unique items", () => {
    const mb = parsePoe2Item(FIXTURE_MAGEBLOOD, statIndex)!;
    expect(mb.mods.some((m) => getHiddenModInfo(m, mb) !== null)).toBe(false);
  });
});

describe("modHelpers — Search Profiles", () => {
  const statIndex = new StatIndex(MOCK_STAT_GROUPS);

  it("Quick Top-3 on Rare Bow enables DPS pill, unchecks local DPS mods, and keeps high-value non-local mods", () => {
    const bow = parsePoe2Item(
      FIXTURE_RARE_BOW,
      statIndex,
      85,
      null,
      MOCK_BASE_TYPES,
    )!;
    const toggles = createDefaultFilterToggles(bow);
    const applied = applySearchProfile("quick", bow, toggles, 85);

    expect(applied.nextToggles.useTotalDps).toBe(true);
    const enabledMods = applied.nextMods.filter((m) => m.enabled);
    expect(enabledMods.map((m) => m.cleanText)).toContain(
      "+2 to Level of all Projectile Skills",
    );
    expect(enabledMods.map((m) => m.cleanText)).toContain(
      "Bow Attacks fire an additional Arrow",
    );
    // All local DPS mods are unchecked so they collapse cleanly
    const enabledLocal = enabledMods.filter(
      (m) => getHiddenModInfo(m, bow) !== null,
    );
    expect(enabledLocal).toHaveLength(0);
  });

  it("Crafting Base on Fractured Boots enables Base, iLvl, Fractured=Yes, and only Implicit + Fractured mods", () => {
    const boots = parsePoe2Item(
      FIXTURE_FRACTURED_BOOTS,
      statIndex,
      85,
      null,
      MOCK_BASE_TYPES,
    )!;
    const toggles = createDefaultFilterToggles(boots);
    const applied = applySearchProfile("base", boots, toggles, 85);

    expect(applied.nextToggles.useBaseType).toBe(true);
    expect(applied.nextToggles.useItemLevel).toBe(true);
    expect(applied.nextToggles.fractured).toBe("yes");
    expect(applied.nextToggles.useEvasion).toBe(false);
    expect(applied.nextToggles.useEnergyShield).toBe(false);

    const enabledMods = applied.nextMods.filter((m) => m.enabled);
    expect(
      enabledMods.every((m) => m.isFractured || m.modType === "implicit"),
    ).toBe(true);
    expect(enabledMods.some((m) => m.isFractured)).toBe(true);
  });

  it("Exact selects all matched non-pseudo mods with 100% min values", () => {
    const boots = parsePoe2Item(
      FIXTURE_FRACTURED_BOOTS,
      statIndex,
      85,
      null,
      MOCK_BASE_TYPES,
    )!;
    const toggles = createDefaultFilterToggles(boots);
    const applied = applySearchProfile("exact", boots, toggles, 85);

    const matchedNonPseudo = applied.nextMods.filter(
      (m) => Boolean(m.statId) && m.modType !== "pseudo",
    );
    expect(matchedNonPseudo.every((m) => m.enabled)).toBe(true);
    const mana = matchedNonPseudo.find((m) => m.cleanText.includes("Mana"))!;
    expect(mana.min).toBe("93");
  });

  it("Broad -10% widens active min rolls and relaxes active DPS/Def thresholds", () => {
    const boots = parsePoe2Item(
      FIXTURE_FRACTURED_BOOTS,
      statIndex,
      100,
      null,
      MOCK_BASE_TYPES,
    )!;
    const toggles = {
      ...createDefaultFilterToggles(boots),
      useEvasion: true,
      minEvasion: "200",
    };
    const applied = applySearchProfile("broad", boots, toggles, 85);

    const mana = applied.nextMods.find((m) => m.cleanText.includes("Mana"))!;
    expect(Number(mana.min)).toBeLessThan(93);
    expect(Number(applied.nextToggles.minEvasion)).toBeLessThan(200);
  });
});

describe("modHelpers — Mouse Wheel Step & Copy Price", () => {
  it("steps numeric values by ±1, Shift ±5, and Alt ±0.1 with clean decimal rounding and bounds", () => {
    expect(stepNumericByWheel("10", null, -100, {})).toBe("11");
    expect(stepNumericByWheel("10", null, 100, {})).toBe("9");
    expect(stepNumericByWheel("10", null, -100, { shiftKey: true })).toBe("15");
    expect(stepNumericByWheel("10", null, 100, { shiftKey: true })).toBe("5");
    expect(stepNumericByWheel("1.2", null, -100, { altKey: true })).toBe("1.3");
    expect(stepNumericByWheel("1.2", null, 100, { altKey: true })).toBe("1.1");

    // Empty input starts from fallback roll value
    expect(stepNumericByWheel("", 82, -100, {})).toBe("83");

    // Clamping & integer-only mode (e.g. Quality 0..30)
    expect(
      stepNumericByWheel("29", 20, -100, { shiftKey: true }, { min: 0, max: 30, allowDecimal: false }),
    ).toBe("30");
    expect(
      stepNumericByWheel("2", 20, 100, { shiftKey: true }, { min: 0, max: 30, allowDecimal: false }),
    ).toBe("0");
    expect(
      stepNumericByWheel("20", 20, -100, { altKey: true }, { min: 0, max: 30, allowDecimal: false }),
    ).toBe("21");
  });

  it("formats buyout price strings cleanly for PoE 2 stash notes", () => {
    expect(formatCopyBuyoutPrice(15, "exalted")).toBe("~b/o 15 exalted");
    expect(formatCopyBuyoutPrice(2.5, "Divine")).toBe("~b/o 2.5 divine");
  });

  it("formats Tiering codes (P1/S1/F/P+P) and 0.1–5.0 Scoring values cleanly", () => {
    const statIndex = new StatIndex(MOCK_STAT_GROUPS);
    const bow = parsePoe2Item(
      FIXTURE_RARE_BOW,
      statIndex,
      85,
      null,
      MOCK_BASE_TYPES,
    )!;
    const projSkill = bow.mods.find((m) =>
      m.cleanText.includes("Projectile Skills"),
    )!;
    expect(formatModTierCode(projSkill)).toEqual({ text: "S1", kind: "suffix" });
    const score = computeModDisplayScore(projSkill, bow);
    expect(score).not.toBeNull();
    expect(Number(score)).toBeGreaterThanOrEqual(3.5);
    expect(Number(score)).toBeLessThanOrEqual(5.0);
  });
});
