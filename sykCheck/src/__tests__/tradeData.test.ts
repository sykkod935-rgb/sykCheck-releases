import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import {
  StatIndex,
  normalizeLooseKey,
  normalizeModLine,
  normalizeStatTemplate,
} from "../services/tradeData";
import { MOCK_STAT_GROUPS } from "./fixtures/poe2Fixtures";

describe("tradeData normalization & StatIndex", () => {
  const index = new StatIndex(MOCK_STAT_GROUPS);

  it("preserves hyphenated number ranges while normalizing signs, punctuation, and PoE2 tags", () => {
    expect(normalizeModLine("Adds 10-20 Fire Damage")).toBe(
      "adds #-# fire damage",
    );
    expect(normalizeStatTemplate("Adds #-# Fire Damage (Local)")).toBe(
      "adds #-# fire damage",
    );
    expect(
      normalizeModLine("All Mage’s Legacies have 46(25–50)% increased effect"),
    ).toBe("all mage's legacies have #% increased effect");
    expect(
      normalizeModLine("+85(70-100) to maximum Life (mutated) — Unscalable Value"),
    ).toBe("# to maximum life");
  });

  it("matches singular/plural and a/an additional modifiers via loose fallback", () => {
    expect(normalizeLooseKey("can have # additional crafted modifiers")).toBe(
      "can have # additional crafted modifier",
    );
    const charmMatch = index.match("Has 1 Charm Slot", "implicit");
    expect(charmMatch?.statId).toBe("implicit.stat_charm");

    const arrowMatch = index.match("Bow Attacks fire an additional Arrow", "explicit");
    expect(arrowMatch?.statId).toBe("explicit.stat_arrow");

    const craftedSlot = index.match("Can have 1 additional Crafted Modifier", "crafted");
    expect(craftedSlot?.statId).toBe("crafted.stat_crafted_slot");
  });

  it("matches multi-line stat templates via matchMultiLine", () => {
    const joined =
      "Wind Skills which can be boosted by Elemental Ground Surfaces treat you as being boosted by Chilled Ground";
    const matches = index.matchMultiLine(joined, "explicit");
    expect(matches[0]?.statId).toBe("explicit.stat_wind_multiline");
  });

  it("matches option-only and hybrid numeric+option stats accurately", () => {
    const alloc = index.match("Allocates Pure Power", "explicit");
    expect(alloc).toMatchObject({
      statId: "explicit.stat_allocates",
      optionId: 102,
      optionOnly: true,
    });

    const prism = index.match("+3 to Level of all Spark Skills", "explicit");
    expect(prism).toMatchObject({
      statId: "explicit.stat_prism_skill",
      optionId: 77,
      optionOnly: false,
    });

    const atd = index.match(
      "Small Passive Skills in Radius also grant +4% to Fire Resistance",
      "explicit",
    );
    expect(atd).toMatchObject({
      statId: "explicit.stat_atd_small",
      optionId: 201,
      optionOnly: true,
    });
  });

  it("flags inverted polarity matches (reduced -> increased)", () => {
    const match = index.match("12% reduced Rarity of Items found", "explicit");
    expect(match?.statId).toBe("explicit.stat_rarity");
    expect(match?.inverted).toBe(true);
  });

  it("ranks preferred modType ahead of fallback types", () => {
    expect(index.match("+1 to Level of all Spell Skills", "rune")?.statId).toBe(
      "rune.stat_spell_lvl",
    );
    expect(index.match("+1 to Level of all Spell Skills", "explicit")?.statId).toBe(
      "explicit.stat_spell_lvl",
    );
  });
});
