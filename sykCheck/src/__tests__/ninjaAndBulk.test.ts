import { describe, expect, it } from "vitest";
import {
  computeStackPriceValue,
  formatAutoCurrencyValue,
  lookupNinjaPrice,
  parseNinjaOverviewPayload,
} from "../services/ninjaPrices";
import {
  buildBulkExchangePayload,
  createDefaultFilterToggles,
  parseBulkExchangeResponse,
  resolveBulkTradeTag,
} from "../services/tradeQuery";
import type {
  NinjaPriceSnapshot,
  ParsedItem,
  TradeStaticEntry,
} from "../types/poe2";

function makeCurrencyItem(overrides: Partial<ParsedItem> = {}): ParsedItem {
  return {
    rawText: "",
    itemClass: "Stackable Currency",
    rarity: "Currency",
    name: "Divine Orb",
    baseType: "Divine Orb",
    corrupted: false,
    mirrored: false,
    unidentified: false,
    hasFractured: false,
    defenses: {},
    mods: [],
    stackSize: 1,
    ...overrides,
  };
}

describe("poe.ninja PoE 2 exchange pricing", () => {
  it("parses divine-primary overview payloads, joins metadata, and self-indexes Divine/Exalted", () => {
    const raw = {
      core: {
        primary: "divine",
        rates: { exalted: 118.4, chaos: 14.2 },
        items: [
          { id: "vaal", name: "Vaal Orb", detailsId: "vaal-orb" },
          { id: "mirror", name: "Mirror of Kalandra", detailsId: "mirror" },
        ],
      },
      lines: [
        {
          id: "vaal",
          primaryValue: 0.025,
          volumePrimaryValue: 540,
          sparkline: { totalChange: -4.64 },
        },
        {
          id: "mirror",
          primaryValue: 820,
          volumePrimaryValue: 18,
          sparkline: { totalChange: 6.23 },
        },
      ],
    };

    const parsed = parseNinjaOverviewPayload("Currency", raw);
    expect(parsed.divineToExalted).toBe(118);
    expect(parsed.divineToChaos).toBe(14.2);

    const vaal = parsed.entries.find((e) => e.id === "vaal");
    expect(vaal?.name).toBe("Vaal Orb");
    expect(vaal?.divineValue).toBeCloseTo(0.025, 4);
    expect(vaal?.exaltedValue).toBeCloseTo(0.025 * 118.4, 2);
    expect(vaal?.changePct).toBe(-4.6);

    const divine = parsed.entries.find((e) => e.id === "divine");
    expect(divine?.name).toBe("Divine Orb");
    expect(divine?.divineValue).toBe(1);
    expect(divine?.exaltedValue).toBeCloseTo(118.4, 2);

    const exalted = parsed.entries.find((e) => e.id === "exalted");
    expect(exalted?.name).toBe("Exalted Orb");
    expect(exalted?.exaltedValue).toBe(1);
  });

  it("parses exalted-primary overview payloads and derives divine rate", () => {
    const raw = {
      core: {
        primary: "exalted",
        rates: { divine: 0.01 },
      },
      items: [{ id: "soul-core-of-azcapa", name: "Soul Core of Azcapa" }],
      lines: [{ id: "soul-core-of-azcapa", primaryValue: 45 }],
    };

    const parsed = parseNinjaOverviewPayload("SoulCores", raw);
    expect(parsed.divineToExalted).toBe(100);
    const core = parsed.entries[0];
    expect(core.name).toBe("Soul Core of Azcapa");
    expect(core.exaltedValue).toBe(45);
    expect(core.divineValue).toBeCloseTo(0.45, 4);
  });

  it("looks up currency/stackables while ignoring Rare and Magic gear", () => {
    const snapshot: NinjaPriceSnapshot = {
      league: "Standard",
      loadedAt: Date.now(),
      divineToExalted: 120,
      divineToChaos: 15,
      byName: {
        "vaal orb": {
          id: "vaal",
          name: "Vaal Orb",
          category: "Currency",
          divineValue: 0.025,
          exaltedValue: 3,
        },
      },
      byId: {
        vaal: {
          id: "vaal",
          name: "Vaal Orb",
          category: "Currency",
          divineValue: 0.025,
          exaltedValue: 3,
        },
      },
    };

    const vaalItem = makeCurrencyItem({ name: "Vaal Orb", baseType: "Vaal Orb" });
    expect(lookupNinjaPrice(vaalItem, snapshot)?.id).toBe("vaal");

    const rareItem = makeCurrencyItem({
      rarity: "Rare",
      name: "Vaal Orb",
      baseType: "Dueling Wand",
    });
    expect(lookupNinjaPrice(rareItem, snapshot)).toBeNull();
  });

  it("formats auto currency values and stack values with Exalted -> Divine conversion", () => {
    expect(formatAutoCurrencyValue(0.05, 120)).toEqual({
      amount: 6,
      currency: "exalted",
      label: "6 ex",
    });
    expect(formatAutoCurrencyValue(2.4, 120)).toEqual({
      amount: 2.4,
      currency: "divine",
      label: "2.4 div",
    });
    // Divine Orb inspected directly should prefer Exalted readout
    expect(formatAutoCurrencyValue(1, 120, true)).toEqual({
      amount: 120,
      currency: "exalted",
      label: "120 ex",
    });

    // Stack of 50 items at 4 ex each = 200 ex -> auto-converts to Divine when >= 120 ex
    expect(computeStackPriceValue(4, "exalted", 50, 120)).toEqual({
      amount: 1.67,
      currency: "divine",
      label: "1.67 div",
    });
    // Small stack stays in Exalted
    expect(computeStackPriceValue(3, "exalted", 10, 120)).toEqual({
      amount: 30,
      currency: "exalted",
      label: "30 ex",
    });
    // Single item returns null
    expect(computeStackPriceValue(3, "exalted", 1, 120)).toBeNull();
  });
});

describe("Trade2 Bulk Exchange query & response", () => {
  it("resolves official GGG bulk tags from currencyMap or fallback and rejects non-bulk gear", () => {
    const currencyMap: Record<string, TradeStaticEntry> = {
      "soul-core-of-azcapa": {
        id: "soul-core-of-azcapa",
        text: "Soul Core of Azcapa",
      },
    };

    const soulCore = makeCurrencyItem({
      name: "Soul Core of Azcapa",
      baseType: "Soul Core of Azcapa",
      stackSize: 5,
    });
    expect(resolveBulkTradeTag(soulCore, currencyMap)).toBe(
      "soul-core-of-azcapa",
    );

    const greaterEx = makeCurrencyItem({
      name: "Greater Exalted Orb",
      baseType: "Greater Exalted Orb",
    });
    expect(resolveBulkTradeTag(greaterEx)).toBe("greater-exalted-orb");

    const rareWand = makeCurrencyItem({
      rarity: "Rare",
      name: "Blight Bane",
      baseType: "Dueling Wand",
      stackSize: undefined,
    });
    expect(resolveBulkTradeTag(rareWand, currencyMap)).toBeNull();
  });

  it("normalizes exchange status to online|any and avoids have === want", () => {
    const item = makeCurrencyItem();
    const toggles = createDefaultFilterToggles(item, {
      onlineStatus: "securable",
      currencyFilter: "divine",
    });
    const payload = buildBulkExchangePayload("divine", toggles, 5) as {
      engine: string;
      query: {
        status: { option: string };
        have: string[];
        want: string[];
        minimum?: number;
      };
    };

    expect(payload.engine).toBe("new");
    // securable is unsupported by /exchange, must normalize to "online"
    expect(payload.query.status.option).toBe("online");
    expect(payload.query.want).toEqual(["divine"]);
    // should never request have:["divine"] for want:["divine"]
    expect(payload.query.have).toEqual(["exalted"]);
    expect(payload.query.minimum).toBe(5);
  });

  it("parses bulk exchange offers sorted by unitPrice with stock and exchange URL", () => {
    const res = parseBulkExchangeResponse(
      {
        id: "ex123",
        total: 42,
        result: {
          b: {
            id: "b",
            listing: {
              indexed: "2026-01-01T00:00:00Z",
              account: { name: "SellerTwo", online: {} },
              offers: [
                {
                  exchange: { currency: "exalted", amount: 240 },
                  item: { amount: 2, stock: 12 },
                },
              ],
            },
          },
          a: {
            id: "a",
            listing: {
              indexed: "2026-01-01T01:00:00Z",
              account: { name: "SellerOne", online: {} },
              offers: [
                {
                  exchange: { currency: "exalted", amount: 115 },
                  item: { amount: 1, stock: 4 },
                },
              ],
            },
          },
        },
      },
      "Dawn of the Hunt",
      "divine",
      "Divine Orb",
    );

    expect(res.mode).toBe("bulk");
    expect(res.bulkWantTag).toBe("divine");
    expect(res.tradeUrl).toBe(
      "https://www.pathofexile.com/trade2/exchange/poe2/Dawn%20of%20the%20Hunt/ex123",
    );
    expect(res.bulkListings).toHaveLength(2);
    expect(res.bulkListings?.[0].accountName).toBe("SellerOne");
    expect(res.bulkListings?.[0].unitPrice).toBe(115);
    expect(res.bulkListings?.[0].stock).toBe(4);
    expect(res.bulkListings?.[1].accountName).toBe("SellerTwo");
    expect(res.bulkListings?.[1].unitPrice).toBe(120);
    expect(res.bulkListings?.[1].itemAmount).toBe(2);
    expect(res.bulkListings?.[1].stock).toBe(12);
    expect(res.listings).toHaveLength(2);
  });
});
