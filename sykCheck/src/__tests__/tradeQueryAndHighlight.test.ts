import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { parsePoe2Item } from "../parser/itemParser";
import { StatIndex } from "../services/tradeData";
import {
  buildTradeSearchPayload,
  computeListingDerivedStats,
  createDefaultFilterToggles,
  extractListingSockets,
  summarizeListings,
} from "../services/tradeQuery";
import {
  buildSearchedModMatcher,
  isModMatchedBySearch,
} from "../components/ListingTable";
import type { TradeListingItem } from "../types/poe2";
import {
  FIXTURE_CRAFTED_WAND,
  FIXTURE_MAGEBLOOD,
  FIXTURE_OPTION_JEWEL,
  FIXTURE_SKILL_GEM,
  MOCK_STAT_GROUPS,
} from "./fixtures/poe2Fixtures";

describe("tradeQuery payload builder & summary", () => {
  const statIndex = new StatIndex(MOCK_STAT_GROUPS);

  it("serializes option-only and hybrid numeric+option Unique Jewel filters correctly", () => {
    const item = parsePoe2Item(FIXTURE_OPTION_JEWEL, statIndex)!;
    item.mods.forEach((m) => {
      if (m.statId) m.enabled = true;
    });
    const payload = buildTradeSearchPayload(item, createDefaultFilterToggles(item));
    const query = payload.query as {
      name: string;
      type: string;
      stats: Array<{ filters: Array<{ id: string; value?: Record<string, unknown> }> }>;
    };

    expect(query.name).toBe("Megalomaniac");
    expect(query.type).toBe("Diamond");
    const filters = query.stats[0].filters;
    expect(filters).toHaveLength(5);
    expect(filters.find((f) => f.id === "explicit.stat_prism_skill")?.value).toEqual({
      option: 77,
      min: 2,
    });
    expect(filters.find((f) => f.id === "explicit.stat_atd_small")?.value).toEqual({
      option: 201,
    });
  });

  it("repeats merged duplicate Mageblood Legacy variants in Trade2 stats", () => {
    const mb = parsePoe2Item(FIXTURE_MAGEBLOOD, statIndex)!;
    const payload = buildTradeSearchPayload(mb, createDefaultFilterToggles(mb));
    const filters = (
      payload.query as { stats: Array<{ filters: Array<{ id: string }> }> }
    ).stats[0].filters;
    const graniteEntries = filters.filter((f) => f.id === "explicit.stat_264262054|6");
    expect(graniteEntries).toHaveLength(2);
  });

  it("omits stat filters on Skill Gems and sets gem_level and quality", () => {
    const gem = parsePoe2Item(FIXTURE_SKILL_GEM, statIndex)!;
    const payload = buildTradeSearchPayload(gem, createDefaultFilterToggles(gem));
    const query = payload.query as {
      type: string;
      filters: { misc_filters: { filters: Record<string, unknown> } };
      stats: Array<{ filters: unknown[] }>;
    };
    expect(query.type).toBe("Spark");
    expect(query.filters.misc_filters.filters.gem_level).toEqual({ min: 20 });
    expect(query.filters.misc_filters.filters.quality).toEqual({ min: 20 });
    expect(query.stats[0].filters).toHaveLength(0);
  });

  it("serializes indexedFilter and currencyFilter together inside trade_filters", () => {
    const gem = parsePoe2Item(FIXTURE_SKILL_GEM, statIndex)!;
    const toggles = createDefaultFilterToggles(gem, {
      currencyFilter: "divine",
      indexedFilter: "3days",
    });
    const payload = buildTradeSearchPayload(gem, toggles);
    const tradeFilters = (
      payload.query as {
        filters: { trade_filters: { filters: Record<string, unknown> } };
      }
    ).filters.trade_filters.filters;
    expect(tradeFilters.price).toEqual({ option: "divine" });
    expect(tradeFilters.indexed).toEqual({ option: "3days" });
    expect(tradeFilters.collapse).toEqual({ option: "true" });

    const uncollapsedPayload = buildTradeSearchPayload(gem, {
      ...toggles,
      collapseListings: false,
    });
    const uncollapsedTrade = (
      uncollapsedPayload.query as {
        filters: { trade_filters: { filters: Record<string, unknown> } };
      }
    ).filters.trade_filters.filters;
    expect(uncollapsedTrade.collapse).toBeUndefined();
  });

  it("summarizes listing prices using dominant currency min and median", () => {
    const makeListing = (amount: number, currency: string): TradeListingItem => ({
      id: `${currency}-${amount}`,
      priceAmount: amount,
      priceCurrency: currency,
      priceType: "~price",
      accountName: "seller",
      characterName: "char",
      isOnline: true,
      indexedAt: "",
      corrupted: false,
      itemName: "Test",
      baseType: "Test",
      implicitMods: [],
      explicitMods: [],
      runeMods: [],
      enchantMods: [],
      fracturedMods: [],
      desecratedMods: [],
    });

    const summary = summarizeListings([
      makeListing(10, "exalted"),
      makeListing(20, "exalted"),
      makeListing(30, "exalted"),
      makeListing(1, "divine"),
    ]);
    expect(summary).toEqual({
      currency: "exalted",
      min: 10,
      median: 20,
      sampleCount: 3,
    });
  });
});

describe("ListingCard searched-mod highlight matcher", () => {
  const statIndex = new StatIndex(MOCK_STAT_GROUPS);

  it("isolates Rune from Explicit while matching Crafted across affix buckets and Crafted Modifier in runeMods", () => {
    const wand = parsePoe2Item(FIXTURE_CRAFTED_WAND, statIndex)!;
    for (const m of wand.mods) {
      if (m.modType === "rune") m.enabled = false;
      if (m.modType === "explicit" && m.cleanText.includes("Spell Skills")) m.enabled = true;
      if (m.modType === "crafted") m.enabled = true;
    }

    const matcher = buildSearchedModMatcher(wand.mods);

    // Explicit +1 Spell highlights Explicit only, never Rune
    expect(
      isModMatchedBySearch(matcher, "explicit", "+1 to Level of all Spell Skills", "explicit.stat_spell_lvl"),
    ).toBe(true);
    expect(
      isModMatchedBySearch(matcher, "rune", "+1 to Level of all Spell Skills", "rune.stat_spell_lvl"),
    ).toBe(false);

    // Crafted Cast Speed highlights across crafted, explicit, and desecrated lines
    expect(
      isModMatchedBySearch(matcher, "crafted", "25% increased Cast Speed", "crafted.stat_cast"),
    ).toBe(true);
    expect(
      isModMatchedBySearch(matcher, "explicit", "35% increased Cast Speed", "explicit.stat_cast"),
    ).toBe(true);
    expect(
      isModMatchedBySearch(matcher, "desecrated", "20% increased Cast Speed"),
    ).toBe(true);

    // "Can have 1/2 additional Crafted Modifier(s)" highlights in both rune and crafted sections
    expect(
      isModMatchedBySearch(matcher, "rune", "Can have 1 additional Crafted Modifier"),
    ).toBe(true);
    expect(
      isModMatchedBySearch(matcher, "crafted", "Can have 2 additional Crafted Modifiers"),
    ).toBe(true);
  });

  it("does not cross-highlight sibling option/variant mods sharing a base statId", () => {
    const jewel = parsePoe2Item(FIXTURE_OPTION_JEWEL, statIndex)!;
    for (const m of jewel.mods) {
      m.enabled = m.cleanText === "Allocates Beef";
    }
    const matcher = buildSearchedModMatcher(jewel.mods);

    expect(
      isModMatchedBySearch(matcher, "explicit", "Allocates Beef", "explicit.stat_allocates"),
    ).toBe(true);
    expect(
      isModMatchedBySearch(matcher, "explicit", "Allocates Pure Power", "explicit.stat_allocates"),
    ).toBe(false);
  });

  it("highlights mutated and sanctified listing card lines for matching affix searches without touching rune", () => {
    const wand = parsePoe2Item(FIXTURE_CRAFTED_WAND, statIndex)!;
    for (const m of wand.mods) {
      m.enabled = m.cleanText.includes("maximum Mana");
    }
    const matcher = buildSearchedModMatcher(wand.mods);

    expect(
      isModMatchedBySearch(matcher, "mutated", "+130 to maximum Mana", "mutated.stat_mana"),
    ).toBe(true);
    expect(
      isModMatchedBySearch(matcher, "sanctified", "+130 to maximum Mana", "sanctified.stat_mana"),
    ).toBe(true);
    expect(
      isModMatchedBySearch(matcher, "rune", "+130 to maximum Mana", "rune.stat_mana"),
    ).toBe(false);
  });

  it("computes No-AS DPS for listed weapons and No-Rune Def for listed armour", () => {
    const weaponDerived = computeListingDerivedStats(
      { dps: 575 },
      20,
      ["120% increased Physical Damage", "15% increased Attack Speed"],
      [],
    );
    // 575 / 1.15 = 500
    expect(weaponDerived.noAsDps).toBe(500);

    const armourDerived = computeListingDerivedStats(
      { evasion: 264, energyShield: 132 },
      20,
      ["100% increased Evasion and Energy Shield"],
      ["20% increased Armour, Evasion and Energy Shield"],
    );
    // 264 / (1 + 1.2) * (1 + 1.0) = 240, 132 / 2.2 * 2.0 = 120
    expect(armourDerived.noRuneEvasion).toBe(240);
    expect(armourDerived.noRuneEnergyShield).toBe(120);
    expect(armourDerived.noRuneArmour).toBeUndefined();
  });

  it("leaves sockets empty when only innate Granted Skill gems are in socketedItems, and uses official socketed augment kinds when filled", () => {
    // 1. Wand with 2 empty rune sockets + innate Spellslinger gem in socketedItems (must stay EMPTY!)
    const wandWithSkillGemOnly = extractListingSockets(
      {
        sockets: [{ group: 0, type: "rune" }, { group: 1, type: "rune" }],
        socketedItems: [
          {
            socket: 0,
            frameType: 4,
            typeLine: "Spellslinger",
            icon: "https://web.poecdn.com/gen/image/spellslinger.png",
          },
        ],
      },
      [],
    );
    expect(wandWithSkillGemOnly).toHaveLength(2);
    expect(wandWithSkillGemOnly?.[0].itemKind).toBeUndefined();
    expect(wandWithSkillGemOnly?.[1].itemKind).toBeUndefined();

    // 2. Item with explicit sockets[].item (e.g. rune + wildtalisman)
    const filledBySocketItem = extractListingSockets(
      {
        sockets: [
          { group: 0, type: "rune", item: "rune" },
          { group: 1, type: "rune", item: "wildtalisman" },
        ],
      },
      ["+1 to Level of all Spell Skills", "Forged by the Betrayal of Aldur"],
    );
    expect(filledBySocketItem?.[0].itemKind).toBe("rune");
    expect(filledBySocketItem?.[1].itemKind).toBe("wildtalisman");

    // 3. Fallback from runeMods when GGG omits sockets[].item and socketedItems
    const fallbackFilled = extractListingSockets(
      { sockets: [{ group: 0, type: "rune" }, { group: 1, type: "rune" }] },
      ["Forged by the Betrayal of Aldur", "+1 to Level of all Spell Skills"],
    );
    expect(fallbackFilled?.[0].itemKind).toBe("wildtalisman");
    expect(fallbackFilled?.[1].itemKind).toBe("rune");
  });
});
