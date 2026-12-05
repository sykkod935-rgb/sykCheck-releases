import { describe, expect, it } from "vitest";
import {
  WAYSTONE_MODS,
  buildRarityRegex,
  buildWaystoneRegex,
} from "../services/waystoneRegex";
import {
  TABLET_MODS,
  buildTabletStashQuery,
} from "../services/tabletRegex";
import {
  DEFAULT_MAP_CHECK,
  DEFAULT_TABLET_CHECK,
} from "../services/settingsStore";

describe("waystoneRegex & tabletRegex", () => {
  it("builds rarity regex only when a strict subset is selected", () => {
    expect(buildRarityRegex({ normal: false, magic: false, rare: false })).toBe("");
    expect(buildRarityRegex({ normal: true, magic: true, rare: true })).toBe("");
    expect(buildRarityRegex({ normal: false, magic: false, rare: true })).toBe('"y: r"');
    expect(buildRarityRegex({ normal: true, magic: true, rare: false })).toBe('"y: (n|m)"');
  });

  it("builds deterministic Waystone stash regex for tier, revives, avoid/want mods, and yield", () => {
    const firstMod = WAYSTONE_MODS[0];
    const secondMod = WAYSTONE_MODS[1];
    expect(firstMod).toBeDefined();
    expect(secondMod).toBeDefined();

    const regex = buildWaystoneRegex({
      ...DEFAULT_MAP_CHECK,
      rarity: { normal: false, magic: false, rare: true },
      minTier: "15",
      maxTier: "16",
      minRevives: "0",
      maxRevives: "2",
      corrupted: "no",
      delirious: true,
      itemRarity: "120",
      wantedMatchType: "any",
      wantedModIds: [firstMod.id],
      avoidModIds: [secondMod.id],
    });

    expect(regex).toContain('"y: r"');
    expect(regex).toContain('"er 1[56]\\)"');
    expect(regex).toContain('"le: [0-2]"');
    expect(regex).toContain(`"${firstMod.regex}"`);
    expect(regex).toContain(`!"${secondMod.regex}"`);
    expect(regex).toContain("delir");
    expect(regex).toContain("!corr");
    expect(regex).toContain('"m rar.*(1[2-9]\\d|[2-9]\\d\\d)%"');
  });

  it("builds deterministic Tablet stash regex for kinds, min uses, and wanted mods", () => {
    const firstMod = TABLET_MODS[0];
    const secondMod = TABLET_MODS[1];
    expect(firstMod).toBeDefined();
    expect(secondMod).toBeDefined();

    const regex = buildTabletStashQuery({
      ...DEFAULT_TABLET_CHECK,
      rarity: { normal: false, magic: true, rare: false },
      tabletTypes: ["breach", "ritual"],
      minUses: "8",
      matchType: "all",
      wantedModIds: [firstMod.id, secondMod.id],
    });

    expect(regex).toContain('"y: m"');
    expect(regex).toContain('"(tual|eac)"');
    expect(regex).toContain('"([8-9]|1[0-8]) us"');
    expect(regex).toContain(`"${firstMod.regex}"`);
    expect(regex).toContain(`"${secondMod.regex}"`);
  });
});
