import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  applyPatchDataPack,
  getPatchDataPackStatus,
  loadPatchDataPack,
  PATCH_DATA_CACHE_KEY,
  subscribePatchDataUpdates,
  validatePatchDataPack,
  type PatchDataPack,
} from "../services/patchDataPack";
import { buildWaystoneRegex, WAYSTONE_MODS } from "../services/waystoneRegex";
import { buildTabletStashQuery, TABLET_MODS } from "../services/tabletRegex";
import { resolveBulkTradeTag } from "../services/tradeQuery";
import { POE2_MAGEBLOOD_LEGACIES } from "../parser/itemParser";
import type { MapCheckConfig, ParsedItem, TabletCheckConfig } from "../types/poe2";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

const BASE_MAP_CONFIG: MapCheckConfig = {
  rarity: { normal: false, magic: false, rare: false },
  minTier: "",
  maxTier: "",
  minRevives: "",
  maxRevives: "",
  itemRarity: "",
  packSize: "",
  monsterRarity: "",
  monsterEffectiveness: "",
  waystoneDropChance: "",
  corrupted: "any",
  delirious: false,
  wantedMatchType: "any",
  avoidModIds: [],
  wantedModIds: [],
  customRegex: "",
};

const BASE_TABLET_CONFIG: TabletCheckConfig = {
  rarity: { normal: false, magic: false, rare: false },
  tabletTypes: [],
  minUses: "",
  matchType: "any",
  wantedModIds: [],
  customQuery: "",
};

function makeCurrencyItem(name: string): ParsedItem {
  return {
    rawText: "",
    itemClass: "Stackable Currency",
    rarity: "Currency",
    name,
    baseType: name,
    stackSize: 1,
    corrupted: false,
    unidentified: false,
    mirrored: false,
    hasFractured: false,
    defenses: {},
    mods: [],
  };
}

describe("PoE 2 Patch Data Pack service", () => {
  const initialWaystoneCount = WAYSTONE_MODS.length;
  const initialTabletCount = TABLET_MODS.length;
  const initialLegacyCount = POE2_MAGEBLOOD_LEGACIES.length;
  const memoryStorage = new Map<string, string>();

  beforeEach(() => {
    vi.clearAllMocks();
    memoryStorage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => memoryStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memoryStorage.set(k, String(v));
      },
      removeItem: (k: string) => {
        memoryStorage.delete(k);
      },
      clear: () => {
        memoryStorage.clear();
      },
    });
    applyPatchDataPack(null, "bundled");
  });

  afterEach(() => {
    applyPatchDataPack(null, "bundled");
    memoryStorage.clear();
    vi.unstubAllGlobals();
  });

  it("validates well-formed full and partial v1 packs and rejects malformed inputs", () => {
    const valid = validatePatchDataPack({
      schemaVersion: 1,
      patchVersion: "0.3.0",
      updatedAt: "2026-12-03",
      waystone: {
        extraTokens: [
          {
            id: 9001,
            regex: "newchaos",
            rawText: "Monsters deal #% extra Chaos Damage",
            options: { prefix: true },
          },
        ],
      },
      bulkTags: { "Greater Divine Orb": "greater-divine-orb" },
      magebloodLegacies: [
        { statId: "explicit.stat_264262054|15", label: "Legacy of Corundum" },
      ],
    });
    expect(valid).not.toBeNull();
    expect(valid?.bulkTags?.["greater divine orb"]).toBe("greater-divine-orb");

    // Partial minimal pack
    expect(validatePatchDataPack({ schemaVersion: 1 })).not.toBeNull();

    // Malformed cases
    expect(validatePatchDataPack(null)).toBeNull();
    expect(validatePatchDataPack({ schemaVersion: 2 })).toBeNull();
    expect(
      validatePatchDataPack({
        schemaVersion: 1,
        waystone: {
          extraTokens: [{ id: 1, regex: "", rawText: "Missing regex" }],
        },
      }),
    ).toBeNull();
    expect(
      validatePatchDataPack({
        schemaVersion: 1,
        bulkTags: { "divine orb": "" },
      }),
    ).toBeNull();
    expect(
      validatePatchDataPack({
        schemaVersion: 1,
        magebloodLegacies: [{ statId: "", label: "Bad" }],
      }),
    ).toBeNull();
  });

  it("merges Waystone, Tablet, Bulk Tags, and Mageblood Legacies and resets cleanly", () => {
    const pack: PatchDataPack = {
      schemaVersion: 1,
      patchVersion: "0.3.0",
      updatedAt: "2026-12-03",
      waystone: {
        extraTokens: [
          {
            id: 99001,
            regex: "patchmap",
            rawText: "Patch 0.3.0 Test Waystone Mod",
            options: { prefix: true },
          },
        ],
      },
      tablet: {
        extraTokens: [
          {
            id: 99002,
            regex: "patchtab",
            rawText: "Patch 0.3.0 Test Breach Tablet Mod",
            options: { prefix: false, tags: ["breach"] },
          },
        ],
      },
      bulkTags: {
        "ancient vaal orb": "ancient-vaal-orb",
      },
      magebloodLegacies: [
        { statId: "explicit.stat_264262054|15", label: "Legacy of Corundum" },
      ],
    };

    const listener = vi.fn();
    const unsub = subscribePatchDataUpdates(listener);

    const status = applyPatchDataPack(pack, "remote");
    expect(status.source).toBe("remote");
    expect(status.patchVersion).toBe("0.3.0");
    expect(listener).toHaveBeenCalledTimes(1);

    // Waystone extraToken merged without losing bundled mods
    expect(WAYSTONE_MODS.length).toBe(initialWaystoneCount + 1);
    expect(
      buildWaystoneRegex({ ...BASE_MAP_CONFIG, avoidModIds: ["99001"] }),
    ).toBe('!"patchmap"');

    // Tablet extraToken merged with tag preserved
    expect(TABLET_MODS.length).toBe(initialTabletCount + 1);
    const addedTablet = TABLET_MODS.find((m) => m.id === "99002");
    expect(addedTablet?.tag).toBe("breach");
    expect(
      buildTabletStashQuery({ ...BASE_TABLET_CONFIG, wantedModIds: ["99002"] }),
    ).toBe('"patchtab"');

    // Bulk currency tag resolved via patch pack when GGG map doesn't have it
    expect(resolveBulkTradeTag(makeCurrencyItem("Ancient Vaal Orb"))).toBe(
      "ancient-vaal-orb",
    );
    // Live GGG currencyMap still takes precedence when present
    expect(
      resolveBulkTradeTag(makeCurrencyItem("Ancient Vaal Orb"), {
        "ancient-vaal-live": {
          id: "ancient-vaal-live",
          text: "Ancient Vaal Orb",
        },
      }),
    ).toBe("ancient-vaal-live");

    // Mageblood legacies extended without losing bundled 14
    expect(POE2_MAGEBLOOD_LEGACIES.length).toBe(initialLegacyCount + 1);
    expect(
      POE2_MAGEBLOOD_LEGACIES.some((l) => l.label === "Legacy of Corundum"),
    ).toBe(true);

    // Unsubscribe works & reset restores bundled defaults
    unsub();
    applyPatchDataPack(null, "bundled");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(WAYSTONE_MODS.length).toBe(initialWaystoneCount);
    expect(TABLET_MODS.length).toBe(initialTabletCount);
    expect(POE2_MAGEBLOOD_LEGACIES.length).toBe(initialLegacyCount);
    expect(resolveBulkTradeTag(makeCurrencyItem("Ancient Vaal Orb"))).toBeNull();
  });

  it("loads remote pack via Tauri command, handles 404 cleanly, and falls back to cache offline", async () => {
    const remotePack: PatchDataPack = {
      schemaVersion: 1,
      patchVersion: "0.3.1",
      updatedAt: "2026-12-04",
      bulkTags: { "mirror shard": "mirror-shard" },
    };

    // 1. Remote fetch succeeds & caches to localStorage
    mockedInvoke.mockResolvedValueOnce(remotePack);
    const loaded = await loadPatchDataPack(false);
    expect(loaded.status.source).toBe("remote");
    expect(loaded.status.patchVersion).toBe("0.3.1");
    expect(localStorage.getItem(PATCH_DATA_CACHE_KEY)).toBeTruthy();
    expect(resolveBulkTradeTag(makeCurrencyItem("Mirror Shard"))).toBe(
      "mirror-shard",
    );

    // 2. Network error falls back cleanly to localStorage cache
    applyPatchDataPack(null, "bundled");
    mockedInvoke.mockRejectedValueOnce(new Error("Offline"));
    const fallback = await loadPatchDataPack(false);
    expect(fallback.status.source).toBe("cache");
    expect(fallback.status.patchVersion).toBe("0.3.1");
    expect(resolveBulkTradeTag(makeCurrencyItem("Mirror Shard"))).toBe(
      "mirror-shard",
    );

    // 3. HTTP 404 (Rust returns null) cleanly uses bundled data
    mockedInvoke.mockResolvedValueOnce(null);
    const notPublished = await loadPatchDataPack(true);
    expect(notPublished.status.source).toBe("bundled");
    expect(getPatchDataPackStatus().source).toBe("bundled");
    expect(resolveBulkTradeTag(makeCurrencyItem("Mirror Shard"))).toBeNull();
  });
});
