import { describe, expect, it } from "vitest";
import { isRateLimitError, sortListings } from "../components/ListingTable";
import {
  collapseListingsByAccount,
  computeListingEstimateStats,
  formatCurrency,
} from "../services/listingHelpers";
import type { TradeListingItem } from "../types/poe2";

function makeListing(
  overrides: Partial<TradeListingItem> & { id: string },
): TradeListingItem {
  return {
    priceAmount: 10,
    priceCurrency: "exalted",
    priceType: "~price",
    accountName: "Exile",
    characterName: "ExileChar",
    isOnline: true,
    indexedAt: "2026-11-28T10:00:00Z",
    corrupted: false,
    itemName: "Test Item",
    baseType: "Expert Dualstring Bow",
    implicitMods: [],
    explicitMods: [],
    runeMods: [],
    enchantMods: [],
    fracturedMods: [],
    desecratedMods: [],
    ...overrides,
  };
}

describe("sortListings (client-side, zero extra API calls)", () => {
  const sample: TradeListingItem[] = [
    makeListing({
      id: "first-cheapest",
      priceAmount: 50,
      priceCurrency: "exalted",
      itemLevel: 79,
      quality: 10,
      dps: 410,
      armour: 120,
      indexedAt: "2026-11-28T08:00:00Z",
    }),
    makeListing({
      id: "second-mid",
      priceAmount: 1,
      priceCurrency: "divine",
      itemLevel: 82,
      quality: 20,
      dps: 620,
      evasion: 200,
      energyShield: 150,
      indexedAt: "2026-11-28T12:00:00Z",
    }),
    makeListing({
      id: "third-missing-stats",
      priceAmount: 2,
      priceCurrency: "divine",
      itemLevel: undefined,
      quality: undefined,
      dps: undefined,
      indexedAt: "2026-11-28T10:00:00Z",
    }),
  ];

  it("preserves server price order on price asc and reverses on price desc without mutating input", () => {
    const asc = sortListings(sample, "price", "asc");
    expect(asc.map((x) => x.id)).toEqual([
      "first-cheapest",
      "second-mid",
      "third-missing-stats",
    ]);
    expect(asc).not.toBe(sample);

    const desc = sortListings(sample, "price", "desc");
    expect(desc.map((x) => x.id)).toEqual([
      "third-missing-stats",
      "second-mid",
      "first-cheapest",
    ]);
  });

  it("sorts by iLvl and Quality while keeping missing values at the bottom", () => {
    expect(sortListings(sample, "ilvl", "desc").map((x) => x.id)).toEqual([
      "second-mid",
      "first-cheapest",
      "third-missing-stats",
    ]);
    expect(sortListings(sample, "ilvl", "asc").map((x) => x.id)).toEqual([
      "first-cheapest",
      "second-mid",
      "third-missing-stats",
    ]);
    expect(sortListings(sample, "quality", "desc").map((x) => x.id)).toEqual([
      "second-mid",
      "first-cheapest",
      "third-missing-stats",
    ]);
  });

  it("sorts by DPS and combined Defense (Armour + Evasion + ES) with missing entries last", () => {
    expect(sortListings(sample, "dps", "desc").map((x) => x.id)).toEqual([
      "second-mid",
      "first-cheapest",
      "third-missing-stats",
    ]);
    expect(sortListings(sample, "defense", "desc").map((x) => x.id)).toEqual([
      "second-mid", // 200 + 150 = 350
      "first-cheapest", // 120
      "third-missing-stats", // undefined
    ]);
  });

  it("sorts by Listed timestamp (newest first on desc, oldest first on asc)", () => {
    expect(sortListings(sample, "listed", "desc").map((x) => x.id)).toEqual([
      "second-mid",
      "third-missing-stats",
      "first-cheapest",
    ]);
    expect(sortListings(sample, "listed", "asc").map((x) => x.id)).toEqual([
      "first-cheapest",
      "third-missing-stats",
      "second-mid",
    ]);
  });
});

describe("isRateLimitError", () => {
  it("detects HTTP 429 and cooldown messages so Retry button stays hidden during cooldown", () => {
    expect(
      isRateLimitError(
        "Rate limited by Path of Exile Trade API (HTTP 429). Cooling down for 60s.",
      ),
    ).toBe(true);
    expect(isRateLimitError("Cooling down for 12s")).toBe(true);
    expect(isRateLimitError("Network error: connection timed out")).toBe(false);
    expect(isRateLimitError("GGG Trade Search HTTP 503: Service Unavailable")).toBe(
      false,
    );
    expect(isRateLimitError(null)).toBe(false);
  });
});

describe("computeListingEstimateStats", () => {
  it("computes tight spread as Very High reliability and wide spread as Very Low", () => {
    const tight = [10, 10, 11, 11, 12, 12].map((priceAmount, i) =>
      makeListing({ id: `t-${i}`, priceAmount, priceCurrency: "divine" }),
    );
    const tightStats = computeListingEstimateStats(tight)!;
    expect(tightStats.currency).toBe("divine");
    expect(tightStats.estimate).toBe(11);
    expect(tightStats.min).toBe(10);
    expect(tightStats.max).toBe(12);
    expect(tightStats.reliability).toBe("Very High");

    const wide = [1, 5, 8, 20, 60].map((priceAmount, i) =>
      makeListing({ id: `w-${i}`, priceAmount, priceCurrency: "divine" }),
    );
    const wideStats = computeListingEstimateStats(wide)!;
    expect(wideStats.estimate).toBe(8);
    expect(wideStats.min).toBe(1);
    expect(wideStats.max).toBe(60);
    expect(wideStats.reliability).toBe("Very Low");
  });

  it("collapses duplicate listings per account and resists single-account price fixing in median", () => {
    const listings = [
      makeListing({ id: "pf-1", accountName: "PriceFixer", priceAmount: 1 }),
      makeListing({ id: "pf-2", accountName: "pricefixer", priceAmount: 1 }),
      makeListing({ id: "pf-3", accountName: "PriceFixer", priceAmount: 1 }),
      makeListing({ id: "real-1", accountName: "SellerA", priceAmount: 20 }),
      makeListing({ id: "real-2", accountName: "SellerB", priceAmount: 22 }),
      makeListing({ id: "real-3", accountName: "SellerC", priceAmount: 24 }),
    ];
    const collapsed = collapseListingsByAccount(listings);
    expect(collapsed).toHaveLength(4);
    expect(collapsed[0].collapsedCount).toBe(3);

    // Without collapsing, median of [1,1,1,20,22,24] would be 10.5;
    // With 1-per-seller dedupe, [1,20,22,24] gives 21!
    const stats = computeListingEstimateStats(listings)!;
    expect(stats.estimate).toBe(21);
  });

  it("formats Greater and Perfect PoE 2 currency orbs cleanly", () => {
    expect(formatCurrency("greater-exalted-orb").label).toBe("G. ex");
    expect(formatCurrency("perfect-chaos-orb").label).toBe("P. chaos");
    expect(formatCurrency("greater-regal-orb").label).toBe("G. regal");
    expect(formatCurrency("perfect-orb-of-transmutation").label).toBe("P. trans");
  });
});
