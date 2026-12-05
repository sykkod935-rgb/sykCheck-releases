import type {
  AffixSlot,
  ItemDefenses,
  ItemRarity,
  ModStatVariant,
  ModType,
  ParsedItem,
  ParsedMod,
  RustItemAnalysis,
  WeaponStats,
} from "../types/poe2";
import type { StatIndex } from "../services/tradeData";
import {
  computeRollFromModValues,
  doesModMatchCatalyst,
  parseCatalystType,
  replaceNumbersInModText,
  scaleModValueByRatio,
} from "../services/catalystQuality";

const SEPARATOR = "--------";

const PROPERTY_PREFIXES_LOWER = [
  "item class:",
  "rarity:",
  "quality:",
  "quality (",
  "item level:",
  "sockets:",
  "stack size:",
  "level:",
  "requires:",
  "requirements:",
  "armour:",
  "evasion rating:",
  "energy shield:",
  "runic ward:",
  "block chance:",
  "spirit:",
  "physical damage:",
  "elemental damage:",
  "fire damage:",
  "cold damage:",
  "lightning damage:",
  "chaos damage:",
  "critical hit chance:",
  "attacks per second:",
  "weapon range:",
  "reload time:",
  "charm slots:",
  "mana cost:",
  "cast time:",
  "limited to:",
  "radius:",
  "waystone tier:",
  "revives available:",
  "item rarity:",
  "monster pack size:",
  "waystone drop chance:",
  "monster rarity:",
  "monster effectiveness:",
  "area level:",
  "charges:",
  "consumes ",
  "currently has ",
  "lasts ",
  "recovers ",
  "used when ",
  "place into ",
  "right click",
  "left click",
  "shift click",
  "cannot be used",
  "can be used ",
  "travel to ",
  "socket into ",
  "insert into ",
  "waystones can ",
  "tablets can ",
  "used automatically ",
  "drag onto ",
  "hold ",
  "press ",
  "combine ",
  "note:",
];

function parseFirstNumber(text: string): number | undefined {
  const m = stripRollRanges(text).match(/(\d+(\.\d+)?)/);
  return m ? parseFloat(m[1]) : undefined;
}

function parseDamageRanges(text: string): number {
  const cleaned = stripRollRanges(text);
  let totalAvg = 0;
  const regex = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const min = parseFloat(match[1]);
    const max = parseFloat(match[2]);
    totalAvg += (min + max) / 2;
  }
  return totalAvg;
}

/**
 * All 14 official Path of Exile 2 Mageblood "Legacy of ..." Trade2 stat variants
 * (from /api/trade2/data/stats `explicit.stat_264262054|1..14`).
 */
const BUNDLED_MAGEBLOOD_LEGACIES: ModStatVariant[] = [
  { statId: "explicit.stat_264262054|1", label: "Legacy of Amethyst" },
  { statId: "explicit.stat_264262054|2", label: "Legacy of Basalt" },
  { statId: "explicit.stat_264262054|3", label: "Legacy of Bismuth" },
  { statId: "explicit.stat_264262054|4", label: "Legacy of Diamond" },
  { statId: "explicit.stat_264262054|5", label: "Legacy of Gold" },
  { statId: "explicit.stat_264262054|6", label: "Legacy of Granite" },
  { statId: "explicit.stat_264262054|7", label: "Legacy of Jade" },
  { statId: "explicit.stat_264262054|8", label: "Legacy of Quicksilver" },
  { statId: "explicit.stat_264262054|9", label: "Legacy of Ruby" },
  { statId: "explicit.stat_264262054|10", label: "Legacy of Sapphire" },
  { statId: "explicit.stat_264262054|11", label: "Legacy of Silver" },
  { statId: "explicit.stat_264262054|12", label: "Legacy of Stibnite" },
  { statId: "explicit.stat_264262054|13", label: "Legacy of Sulphur" },
  { statId: "explicit.stat_264262054|14", label: "Legacy of Topaz" },
];

export const POE2_MAGEBLOOD_LEGACIES: ModStatVariant[] = [
  ...BUNDLED_MAGEBLOOD_LEGACIES,
];

export function resetMagebloodLegaciesToBundled(): void {
  POE2_MAGEBLOOD_LEGACIES.splice(
    0,
    POE2_MAGEBLOOD_LEGACIES.length,
    ...BUNDLED_MAGEBLOOD_LEGACIES,
  );
}

/**
 * Merges extra/updated Mageblood Legacy variants from a PoE 2 Patch Data Pack
 * onto the bundled 14 legacies (deduped by `statId`).
 */
export function applyMagebloodLegacyOverrides(extra?: ModStatVariant[]): void {
  const byId = new Map<string, ModStatVariant>();
  for (const item of BUNDLED_MAGEBLOOD_LEGACIES) {
    byId.set(item.statId, item);
  }
  if (extra) {
    for (const item of extra) {
      const statId = item.statId?.trim();
      const label = item.label?.trim();
      if (statId && label) {
        byId.set(statId, { statId, label });
      }
    }
  }
  POE2_MAGEBLOOD_LEGACIES.splice(
    0,
    POE2_MAGEBLOOD_LEGACIES.length,
    ...Array.from(byId.values()),
  );
}

/**
 * Strips PoE2 advanced mod roll-range annotations like:
 *   "Gain 28(28-30)% of Damage as Extra Chaos Damage" -> "Gain 28% of Damage as Extra Chaos Damage"
 *   "Legacy of Granite(Armour) — Unscalable Value" -> "Legacy of Granite"
 */
export function stripRollRanges(line: string): string {
  return line
    .replace(/\s*[—–-]\s*Unscalable Value\b/gi, "")
    .replace(
      /(?<=\d)\(\s*[+-]?\d+(?:\.\d+)?%?\s*(?:[-–—]\s*[+-]?\d+(?:\.\d+)?%?)?\s*\)/g,
      "",
    )
    .replace(
      /\(\s*[+-]?\d+(?:\.\d+)?%?\s*[-–—]\s*[+-]?\d+(?:\.\d+)?%?\s*\)/g,
      "",
    )
    .replace(/^(Legacy of [A-Za-z]+)\s*\([^)]*\)/i, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractModNumbers(line: string): number[] {
  const cleaned = stripRollRanges(line);
  const nums: number[] = [];
  // Do not consume '-' in hyphenated ranges like "10-20" as a negative sign on the second number
  const matches = cleaned.match(/(?<!\d)[+-]?\d+(?:\.\d+)?|\d+(?:\.\d+)?/g);
  if (!matches) return nums;
  for (const m of matches) {
    const val = parseFloat(m);
    if (!Number.isNaN(val)) nums.push(val);
  }
  return nums;
}

function detectModType(
  line: string,
  itemClass: string,
): { modType: ModType; cleanText: string } {
  let modType: ModType =
    itemClass.toLowerCase().includes("relic") ? "sanctum" : "explicit";

  if (/^Grants Skill:/i.test(line)) {
    modType = "skill";
  } else if (/\(implicit\)/i.test(line)) {
    modType = "implicit";
  } else if (/\(enchant\)/i.test(line)) {
    modType = "enchant";
  } else if (/\(rune\)/i.test(line)) {
    modType = "rune";
  } else if (/\(fractured\)/i.test(line)) {
    modType = "fractured";
  } else if (/\(desecrated\)/i.test(line)) {
    modType = "desecrated";
  } else if (/\(crafted\)/i.test(line)) {
    modType = "crafted";
  }

  const withoutTags = line
    .replace(
      /\s*\((implicit|enchant|rune|fractured|desecrated|crafted|augmented|bonded|unscalable|mutated|sanctified|corrupted|soul core|talisman)\)\s*/gi,
      " ",
    )
    .trim();

  return {
    modType,
    cleanText: stripRollRanges(withoutTags),
  };
}

function isPropertyOrMetaLine(line: string): boolean {
  if (!line) return true;
  if (line.startsWith("{") && line.endsWith("}")) return true;
  // Skip standalone PoE2 Ctrl+Alt+C keyword reminder tooltips like "(Onslaught grants ...)"
  if (line.startsWith("(") && line.endsWith(")")) return true;
  if (/^(Corrupted|Unidentified|Mirrored|Split|Sanctified)$/i.test(line))
    return true;
  if (/^(Str|Dex|Int|Level|Strength|Dexterity|Intelligence):/i.test(line))
    return true;
  if (/^Forged by /i.test(line)) return true;
  const lower = line.toLowerCase();
  return PROPERTY_PREFIXES_LOWER.some((prefix) => lower.startsWith(prefix));
}

interface ModHeaderMeta {
  affix?: AffixSlot;
  tier?: number;
  name?: string;
  modType?: ModType;
  tags?: string[];
}

/**
 * Parses PoE2 Advanced Item Description headers from Ctrl+Alt+C, e.g.:
 *   { Prefix Modifier "Flaring" (Tier: 1) — Damage, Physical, Attack }
 *   { Suffix Modifier "of the Tempest" (Tier: 2) — Elemental, Lightning, Resistance }
 *   { Desecrated Prefix Modifier "..." (Tier: 1) }
 *   { Fractured Suffix Modifier "..." (Tier: 2) }
 *   { Implicit Modifier — ... }
 */
function parseModHeader(line: string): ModHeaderMeta | null {
  if (!line.startsWith("{") || !line.endsWith("}")) return null;

  // Only inspect the modifier kind before any "—" tag list so "{ Unique Modifier — Rune }"
  // stays explicit instead of being misclassified as a rune mod.
  const parts = line.slice(1, -1).split(/[—–]/);
  const head = parts[0] ?? "";
  const rawTags = parts.length > 1 ? parts.slice(1).join(",") : "";
  const tags = rawTags
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  let affix: AffixSlot | undefined;
  if (/\bPrefix\b/i.test(head)) affix = "prefix";
  else if (/\bSuffix\b/i.test(head)) affix = "suffix";

  const tierMatch = line.match(/Tier:\s*(\d+)/i);
  const tier = tierMatch ? parseInt(tierMatch[1], 10) : undefined;

  const nameMatch = line.match(/"([^"]+)"/);
  const name = nameMatch ? nameMatch[1] : undefined;

  let modType: ModType | undefined;
  if (/\bImplicit\b/i.test(head)) modType = "implicit";
  else if (/\bEnchant\b/i.test(head)) modType = "enchant";
  else if (/\bRune\b/i.test(head)) modType = "rune";
  else if (/\bFractured\b/i.test(head)) modType = "fractured";
  else if (/\bDesecrated\b/i.test(head)) modType = "desecrated";
  else if (/\bCrafted\b/i.test(head)) modType = "crafted";

  return { affix, tier, name, modType, tags: tags.length > 0 ? tags : undefined };
}

function parseRarity(raw: string): ItemRarity {
  const lower = raw.trim().toLowerCase();
  if (lower === "normal") return "Normal";
  if (lower === "magic") return "Magic";
  if (lower === "rare") return "Rare";
  if (lower === "unique") return "Unique";
  if (lower === "currency") return "Currency";
  if (lower === "gem") return "Gem";
  if (lower === "quest") return "Quest";
  return "Unknown";
}

export function computeDefaultMin(roll: number | null, percent: number): string {
  if (roll === null) return "";
  if (roll <= 0) return String(roll);
  // Preserve fractional precision for small decimal rolls (e.g. +0.5% Crit, 1.5% Life Regen)
  // so min NEVER exceeds the item's actual roll value!
  if (roll < 1) {
    const scaled = Math.floor(roll * percent) / 100;
    return String(Math.min(roll, Math.max(0.01, scaled)));
  }
  if (!Number.isInteger(roll)) {
    const scaled = Math.floor((roll * percent) / 10) / 10;
    return String(Math.min(roll, Math.max(0.1, scaled)));
  }
  const scaled = Math.floor((roll * percent) / 100);
  return String(Math.max(1, scaled));
}

function computeRollValue(values: number[]): number | null {
  if (values.length >= 2) {
    return Math.round(((values[0] + values[1]) / 2) * 10) / 10;
  }
  if (values.length === 1) return values[0];
  return null;
}

/**
 * Synthesizes Exiled Exchange 2-style PSEUDO total rows (Elemental Res, Chaos Res,
 * Total Life, Total Mana, Total Attributes) when matching GGG Trade2 pseudo stat IDs exist.
 */
export function buildPseudoMods(
  mods: ParsedMod[],
  statIndex: StatIndex | null,
  defaultRollPercent: number,
  ctx?: {
    rarity: ItemRarity;
    itemClass: string;
    corrupted: boolean;
    mirrored: boolean;
  },
): ParsedMod[] {
  if (!statIndex) return [];

  let eleRes = 0;
  let eleResSources = 0;
  let fireRes = 0;
  let fireSources = 0;
  let coldRes = 0;
  let coldSources = 0;
  let lightRes = 0;
  let lightSources = 0;
  let chaosRes = 0;
  let chaosResSources = 0;

  let totalLife = 0;
  let lifeSources = 0;
  let totalMana = 0;
  let manaSources = 0;
  let totalEs = 0;
  let esSources = 0;
  let incEs = 0;
  let incEsSources = 0;
  let moveSpeed = 0;
  let moveSpeedSources = 0;

  let totalStr = 0;
  let strSources = 0;
  let totalDex = 0;
  let dexSources = 0;
  let totalInt = 0;
  let intSources = 0;

  for (const mod of mods) {
    const t = mod.cleanText;
    const val = mod.values[0];
    if (val === undefined) continue;

    if (/^[+-]?\d+% to All Resistances$/i.test(t)) {
      eleRes += val * 3;
      eleResSources++;
      fireRes += val;
      fireSources++;
      coldRes += val;
      coldSources++;
      lightRes += val;
      lightSources++;
      chaosRes += val;
      chaosResSources++;
    } else if (/^[+-]?\d+% to all Elemental Resistances$/i.test(t)) {
      eleRes += val * 3;
      eleResSources++;
      fireRes += val;
      fireSources++;
      coldRes += val;
      coldSources++;
      lightRes += val;
      lightSources++;
    } else if (/^[+-]?\d+% to Fire and Cold Resistances$/i.test(t)) {
      eleRes += val * 2;
      eleResSources++;
      fireRes += val;
      fireSources++;
      coldRes += val;
      coldSources++;
    } else if (/^[+-]?\d+% to Fire and Lightning Resistances$/i.test(t)) {
      eleRes += val * 2;
      eleResSources++;
      fireRes += val;
      fireSources++;
      lightRes += val;
      lightSources++;
    } else if (/^[+-]?\d+% to Cold and Lightning Resistances$/i.test(t)) {
      eleRes += val * 2;
      eleResSources++;
      coldRes += val;
      coldSources++;
      lightRes += val;
      lightSources++;
    } else if (/^[+-]?\d+% to Fire and Chaos Resistances$/i.test(t)) {
      eleRes += val;
      eleResSources++;
      fireRes += val;
      fireSources++;
      chaosRes += val;
      chaosResSources++;
    } else if (/^[+-]?\d+% to Cold and Chaos Resistances$/i.test(t)) {
      eleRes += val;
      eleResSources++;
      coldRes += val;
      coldSources++;
      chaosRes += val;
      chaosResSources++;
    } else if (/^[+-]?\d+% to Lightning and Chaos Resistances$/i.test(t)) {
      eleRes += val;
      eleResSources++;
      lightRes += val;
      lightSources++;
      chaosRes += val;
      chaosResSources++;
    } else if (/^[+-]?\d+% to Fire Resistance$/i.test(t)) {
      eleRes += val;
      eleResSources++;
      fireRes += val;
      fireSources++;
    } else if (/^[+-]?\d+% to Cold Resistance$/i.test(t)) {
      eleRes += val;
      eleResSources++;
      coldRes += val;
      coldSources++;
    } else if (/^[+-]?\d+% to Lightning Resistance$/i.test(t)) {
      eleRes += val;
      eleResSources++;
      lightRes += val;
      lightSources++;
    } else if (/^[+-]?\d+% to Chaos Resistance$/i.test(t)) {
      chaosRes += val;
      chaosResSources++;
    } else if (/^[+-]?\d+ to maximum Life$/i.test(t)) {
      totalLife += val;
      lifeSources++;
    } else if (/^[+-]?\d+ to maximum Mana$/i.test(t)) {
      totalMana += val;
      manaSources++;
    } else if (/^[+-]?\d+ to maximum Energy Shield$/i.test(t)) {
      totalEs += val;
      esSources++;
    } else if (/^\d+% increased maximum Energy Shield$/i.test(t)) {
      incEs += val;
      incEsSources++;
    } else if (/^\d+% increased Movement Speed$/i.test(t)) {
      moveSpeed += val;
      moveSpeedSources++;
    } else if (/^[+-]?\d+ to all Attributes$/i.test(t)) {
      totalStr += val;
      totalDex += val;
      totalInt += val;
      strSources++;
      dexSources++;
      intSources++;
    } else if (/^[+-]?\d+ to Strength and Dexterity$/i.test(t)) {
      totalStr += val;
      totalDex += val;
      strSources++;
      dexSources++;
    } else if (/^[+-]?\d+ to Strength and Intelligence$/i.test(t)) {
      totalStr += val;
      totalInt += val;
      strSources++;
      intSources++;
    } else if (/^[+-]?\d+ to Dexterity and Intelligence$/i.test(t)) {
      totalDex += val;
      totalInt += val;
      dexSources++;
      intSources++;
    } else if (/^[+-]?\d+ to Strength$/i.test(t)) {
      totalStr += val;
      strSources++;
    } else if (/^[+-]?\d+ to Dexterity$/i.test(t)) {
      totalDex += val;
      dexSources++;
    } else if (/^[+-]?\d+ to Intelligence$/i.test(t)) {
      totalInt += val;
      intSources++;
    }
  }

  // PoE 2: every 1 Strength grants +2 maximum Life (matches EE2 required: true on flat Life)
  if (lifeSources > 0 && totalStr > 0) {
    totalLife += totalStr * 2;
    lifeSources += strSources;
  }

  const pseudos: ParsedMod[] = [];
  let pIdx = 0;

  const tryAddPseudo = (
    total: number,
    sources: number,
    minSources: number,
    label: string,
    templates: string[],
  ) => {
    if (total <= 0 || sources < minSources) return;
    const match = statIndex.matchPseudo(templates);
    if (!match) return;
    pseudos.push({
      id: `pseudo-${pIdx++}`,
      rawText: label,
      cleanText: label,
      modType: "pseudo",
      isFractured: false,
      statId: match.statId,
      statLabel: match.label,
      values: [total],
      rollValue: total,
      mergedCount: sources > 1 ? sources : undefined,
      enabled: false,
      min: computeDefaultMin(total, defaultRollPercent),
      max: "",
    });
  };

  tryAddPseudo(
    eleRes,
    eleResSources,
    1,
    `${eleRes}% total Elemental Resistance`,
    ["+#% total Elemental Resistance"],
  );
  tryAddPseudo(fireRes, fireSources, 2, `${fireRes}% total to Fire Resistance`, [
    "+#% total to Fire Resistance",
  ]);
  tryAddPseudo(coldRes, coldSources, 2, `${coldRes}% total to Cold Resistance`, [
    "+#% total to Cold Resistance",
  ]);
  tryAddPseudo(
    lightRes,
    lightSources,
    2,
    `${lightRes}% total to Lightning Resistance`,
    ["+#% total to Lightning Resistance"],
  );
  tryAddPseudo(
    chaosRes,
    chaosResSources,
    1,
    `${chaosRes}% total to Chaos Resistance`,
    ["+#% total to Chaos Resistance"],
  );
  tryAddPseudo(totalLife, lifeSources, 1, `${totalLife} total maximum Life`, [
    "+# total maximum Life",
  ]);
  tryAddPseudo(totalMana, manaSources, 1, `${totalMana} total maximum Mana`, [
    "+# total maximum Mana",
  ]);
  tryAddPseudo(
    totalEs,
    esSources,
    1,
    `${totalEs} total maximum Energy Shield`,
    ["+# total maximum Energy Shield"],
  );
  tryAddPseudo(
    incEs,
    incEsSources,
    2,
    `${incEs}% total increased maximum Energy Shield`,
    ["#% total increased maximum Energy Shield"],
  );
  tryAddPseudo(
    moveSpeed,
    moveSpeedSources,
    2,
    `${moveSpeed}% increased Movement Speed`,
    ["#% increased Movement Speed"],
  );

  const totalAttrs = totalStr + totalDex + totalInt;
  const attrKinds =
    (totalStr > 0 ? 1 : 0) + (totalDex > 0 ? 1 : 0) + (totalInt > 0 ? 1 : 0);
  tryAddPseudo(totalAttrs, attrKinds, 2, `${totalAttrs} total to Attributes`, [
    "+# total to Attributes",
  ]);
  tryAddPseudo(totalStr, strSources, 2, `${totalStr} total to Strength`, [
    "+# total to Strength",
  ]);
  tryAddPseudo(totalDex, dexSources, 2, `${totalDex} total to Dexterity`, [
    "+# total to Dexterity",
  ]);
  tryAddPseudo(totalInt, intSources, 2, `${totalInt} total to Intelligence`, [
    "+# total to Intelligence",
  ]);

  // # Empty Prefix / Suffix Modifiers for modifiable Rare/Magic items with Ctrl+Alt+C affix info
  if (
    ctx &&
    (ctx.rarity === "Rare" || ctx.rarity === "Magic") &&
    !ctx.corrupted &&
    !ctx.mirrored
  ) {
    const hasAffixMetadata = mods.some(
      (m) => m.affix === "prefix" || m.affix === "suffix",
    );
    if (hasAffixMetadata) {
      let prefixCount = 0;
      let suffixCount = 0;
      for (const m of mods) {
        if (m.affix === "prefix") prefixCount++;
        else if (m.affix === "suffix") suffixCount++;
      }
      const isJewel = ctx.itemClass.toLowerCase().includes("jewel");
      const maxPerSide = ctx.rarity === "Magic" ? 1 : isJewel ? 2 : 3;
      const emptyPrefix = Math.max(0, maxPerSide - prefixCount);
      const emptySuffix = Math.max(0, maxPerSide - suffixCount);

      if (emptyPrefix > 0) {
        const match = statIndex.matchPseudo([
          "# Empty Prefix Modifiers",
          "# Empty Prefix Modifier",
        ]);
        if (match) {
          const label = `${emptyPrefix} Empty Prefix Modifier${emptyPrefix > 1 ? "s" : ""}`;
          pseudos.push({
            id: "pseudo-empty-prefix",
            rawText: label,
            cleanText: label,
            modType: "pseudo",
            isFractured: false,
            statId: match.statId,
            statLabel: match.label,
            values: [emptyPrefix],
            rollValue: emptyPrefix,
            enabled: false,
            min: String(emptyPrefix),
            max: "",
          });
        }
      }

      if (emptySuffix > 0) {
        const match = statIndex.matchPseudo([
          "# Empty Suffix Modifiers",
          "# Empty Suffix Modifier",
        ]);
        if (match) {
          const label = `${emptySuffix} Empty Suffix Modifier${emptySuffix > 1 ? "s" : ""}`;
          pseudos.push({
            id: "pseudo-empty-suffix",
            rawText: label,
            cleanText: label,
            modType: "pseudo",
            isFractured: false,
            statId: match.statId,
            statLabel: match.label,
            values: [emptySuffix],
            rollValue: emptySuffix,
            enabled: false,
            min: String(emptySuffix),
            max: "",
          });
        }
      }
    }
  }

  return pseudos;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extracts the true PoE 2 base item type from a Magic (or Superior Normal) single-line item name.
 * Example: "Flaring Dualstring Bow of the Falcon" -> "Dualstring Bow"
 * 1. Longest whole-word match against official `/api/trade2/data/items` base types
 * 2. Fallback: strips Ctrl+Alt+C Prefix/Suffix affix names and "of ..." suffix
 */
function resolveSingleLineBaseType(
  rawName: string,
  rarity: ItemRarity,
  knownBaseTypes?: string[],
  prefixNames: string[] = [],
  suffixNames: string[] = [],
): string {
  let cleaned = rawName
    .replace(/^(Superior|Exceptional|Synthesised|Blighted)\s+/i, "")
    .trim();
  if (!cleaned) return rawName.trim();

  if (rarity !== "Magic") {
    return cleaned;
  }

  // 1. Official PoE2 Trade2 baseTypes list (sorted longest-first)
  if (knownBaseTypes && knownBaseTypes.length > 0) {
    const lower = cleaned.toLowerCase();
    for (const candidate of knownBaseTypes) {
      const cLower = candidate.toLowerCase();
      if (!lower.includes(cLower)) continue;
      const re = new RegExp(`(^|\\s)${escapeRegex(cLower)}($|\\s)`, "i");
      if (re.test(cleaned)) {
        return candidate;
      }
    }
  }

  // 2. Fallback using Ctrl+Alt+C prefix/suffix affix names
  for (const sfx of suffixNames) {
    const s = sfx.trim();
    if (!s) continue;
    const re = new RegExp(`\\s+${escapeRegex(s)}$`, "i");
    if (re.test(cleaned)) {
      cleaned = cleaned.replace(re, "").trim();
      break;
    }
  }
  for (const pfx of prefixNames) {
    const p = pfx.trim();
    if (!p) continue;
    const re = new RegExp(`^${escapeRegex(p)}\\s+`, "i");
    if (re.test(cleaned)) {
      cleaned = cleaned.replace(re, "").trim();
      break;
    }
  }

  // Final heuristic for plain Ctrl+C Magic items without metadata
  cleaned = cleaned.replace(/\s+of\s+.+$/i, "").trim();
  return cleaned || rawName.trim();
}

export function parsePoe2Item(
  rawText: string,
  statIndex: StatIndex | null,
  defaultRollPercent = 85,
  rustAnalysis?: RustItemAnalysis | null,
  knownBaseTypes?: string[],
): ParsedItem | null {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized || !normalized.includes("Rarity:")) {
    return null;
  }

  const sections = normalized
    .split(SEPARATOR)
    .map((s) =>
      s
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .filter((lines) => lines.length > 0);

  if (sections.length === 0) return null;

  const headerLines = sections[0];
  let itemClass = "";
  let rarity: ItemRarity = "Unknown";
  const nameLines: string[] = [];

  for (const line of headerLines) {
    if (line.startsWith("Item Class:")) {
      itemClass = line.replace("Item Class:", "").trim();
    } else if (line.startsWith("Rarity:")) {
      rarity = parseRarity(line.replace("Rarity:", ""));
    } else {
      nameLines.push(line);
    }
  }

  let name = "";
  let baseType = "";
  if (nameLines.length >= 2) {
    name = nameLines[0];
    baseType = nameLines[1];
  } else if (nameLines.length === 1) {
    name = nameLines[0];
    baseType = nameLines[0];
  }

  if (!name.trim() || rarity === "Unknown") {
    return null;
  }

  let itemLevel: number | undefined;
  let quality: number | undefined;
  let qualityType: string | undefined;
  let gemLevel: number | undefined;
  let sockets: number | undefined;
  let stackSize: number | undefined;
  let corrupted = false;
  let unidentified = false;
  let mirrored = false;
  let sanctified = false;

  const defenses: ItemDefenses = {};
  let physAvg = 0;
  let eleAvg = 0;
  let chaosAvg = 0;
  let aps: number | undefined;
  let crit: number | undefined;

  const candidateModLines: Array<{
    line: string;
    sectionIdx: number;
    headerGroupId: number;
    hasHeader: boolean;
    tier?: number;
    affix?: AffixSlot;
    affixName?: string;
    headerModType?: ModType;
    headerTags?: string[];
  }> = [];

  // If Ctrl+Alt+C advanced modifier headers ({ Prefix Modifier ... } etc.) exist on a non-Unique item,
  // sections WITHOUT any { ... } header or explicit mod tag are usage descriptions or lore text.
  // On Unique items, PoE2 Ctrl+Alt+C often emits { Implicit/Rune Modifier } headers while leaving
  // the Unique Explicit modifier section without { ... } headers, so never skip unheaded Unique sections!
  const hasAnyAdvancedHeader = sections.some((sec) =>
    sec.some((l) => l.startsWith("{") && l.endsWith("}")),
  );
  let headerGroupSeq = 0;

  for (let i = 1; i < sections.length; i++) {
    const lines = sections[i];
    const first = lines[0];

    if (first === "Requirements:" || first.startsWith("Requires:")) continue;

    if (lines.length === 1 && first === "Corrupted") {
      corrupted = true;
      continue;
    }
    if (lines.length === 1 && first === "Unidentified") {
      unidentified = true;
      continue;
    }
    if (lines.length === 1 && first === "Mirrored") {
      mirrored = true;
      continue;
    }
    if (lines.length === 1 && first === "Sanctified") {
      sanctified = true;
      continue;
    }

    let sectionHasStats = false;
    let sectionHasHeader = false;
    let sectionHasExplicitModTag = false;
    for (const line of lines) {
      if (line.startsWith("{") && line.endsWith("}")) {
        sectionHasHeader = true;
      } else if (line.startsWith("Item Level:")) {
        itemLevel = parseFirstNumber(line);
      } else if (/^Quality(?:\s*\([^)]+\))?:/i.test(line)) {
        const qm = line.match(/^Quality(?:\s*\(([^)]+)\))?:\s*/i);
        if (qm) {
          quality = parseFirstNumber(line.slice(qm[0].length));
          if (qm[1]) {
            qualityType = qm[1].trim();
          }
        }
      } else if (
        line.startsWith("Level:") &&
        (rarity === "Gem" || itemClass.toLowerCase().includes("gem"))
      ) {
        gemLevel = parseFirstNumber(line);
      } else if (line.startsWith("Gem Level:")) {
        gemLevel = parseFirstNumber(line);
      } else if (line.startsWith("Sockets:")) {
        const sockPart = line.replace("Sockets:", "").trim();
        const matches = sockPart.match(/[SRGBW]/g);
        sockets = matches ? matches.length : 0;
      } else if (line.startsWith("Stack Size:")) {
        stackSize = parseFirstNumber(line);
      } else if (line.startsWith("Armour:")) {
        defenses.armour = parseFirstNumber(line);
      } else if (line.startsWith("Evasion Rating:")) {
        defenses.evasion = parseFirstNumber(line);
      } else if (line.startsWith("Energy Shield:")) {
        defenses.energyShield = parseFirstNumber(line);
      } else if (/^runic ward:/i.test(line)) {
        defenses.runicWard = parseFirstNumber(line);
      } else if (/^block chance:/i.test(line)) {
        defenses.block = parseFirstNumber(line);
      } else if (line.startsWith("Spirit:")) {
        defenses.spirit = parseFirstNumber(line);
      } else if (line.startsWith("Physical Damage:")) {
        physAvg += parseDamageRanges(line);
      } else if (
        line.startsWith("Elemental Damage:") ||
        line.startsWith("Fire Damage:") ||
        line.startsWith("Cold Damage:") ||
        line.startsWith("Lightning Damage:")
      ) {
        eleAvg += parseDamageRanges(line);
      } else if (line.startsWith("Chaos Damage:")) {
        chaosAvg += parseDamageRanges(line);
      } else if (line.startsWith("Attacks per Second:")) {
        aps = parseFirstNumber(line);
      } else if (line.startsWith("Critical Hit Chance:")) {
        crit = parseFirstNumber(line);
      } else if (line === "Corrupted") {
        corrupted = true;
      } else if (line === "Unidentified") {
        unidentified = true;
      } else if (line === "Mirrored") {
        mirrored = true;
      } else if (line === "Sanctified") {
        sanctified = true;
      } else if (!isPropertyOrMetaLine(line)) {
        sectionHasStats = true;
        if (
          /\((implicit|enchant|rune|fractured|desecrated|crafted|mutated|sanctified|corrupted)\)/i.test(
            line,
          ) ||
          /^Grants Skill:/i.test(line)
        ) {
          sectionHasExplicitModTag = true;
        }
      }
    }

    if (sectionHasStats) {
      // Skip pure description / flavor-text blocks on non-Unique items when advanced headers are present
      if (
        rarity !== "Unique" &&
        hasAnyAdvancedHeader &&
        !sectionHasHeader &&
        !sectionHasExplicitModTag
      ) {
        continue;
      }

      let currentHeader: ModHeaderMeta | null = null;
      let currentGroupId = ++headerGroupSeq;
      for (const line of lines) {
        const header = parseModHeader(line);
        if (header) {
          currentHeader = header;
          currentGroupId = ++headerGroupSeq;
          continue;
        }
        if (!isPropertyOrMetaLine(line)) {
          candidateModLines.push({
            line,
            sectionIdx: i,
            headerGroupId: currentGroupId,
            hasHeader: Boolean(currentHeader),
            tier: currentHeader?.tier,
            affix: currentHeader?.affix,
            affixName: currentHeader?.name,
            headerModType: currentHeader?.modType,
            headerTags: currentHeader?.tags,
          });
        }
      }
    }
  }

  let weapon: WeaponStats | undefined;
  if (aps && (physAvg > 0 || eleAvg > 0 || chaosAvg > 0)) {
    const pDps = Math.round(physAvg * aps * 10) / 10;
    const eDps = Math.round(eleAvg * aps * 10) / 10;
    const cDps = Math.round(chaosAvg * aps * 10) / 10;
    const totalDps = Math.round((pDps + eDps + cDps) * 10) / 10;
    const pHit = Math.round(physAvg * 10) / 10;
    const eHit = Math.round(eleAvg * 10) / 10;
    const cHit = Math.round(chaosAvg * 10) / 10;
    const avgHit = Math.round((physAvg + eleAvg + chaosAvg) * 10) / 10;

    // Sum local "% increased Attack Speed" modifiers (explicit / fractured / implicit / rune)
    // to derive DPS without Attack Speed bonuses (base APS DPS)
    let localApsPct = 0;
    for (const entry of candidateModLines) {
      const cleaned = stripRollRanges(entry.line).toLowerCase();
      if (
        cleaned.includes("% increased attack speed") &&
        !cleaned.includes("global") &&
        !cleaned.includes("while ") &&
        !cleaned.includes("if ") &&
        !cleaned.includes("when ") &&
        !cleaned.includes("recently") &&
        !cleaned.includes("minion")
      ) {
        const m = cleaned.match(/([+-]?\d+(?:\.\d+)?)%\s+increased\s+attack\s+speed/);
        if (m) localApsPct += parseFloat(m[1]);
      }
    }
    const baseAps = localApsPct > 0 ? aps / (1 + localApsPct / 100) : aps;
    const noAsDps =
      localApsPct > 0
        ? Math.round((physAvg + eleAvg + chaosAvg) * baseAps * 10) / 10
        : undefined;

    // Project 20% Quality DPS & Avg Hit ONLY on modifiable items (!corrupted && !mirrored) when quality < 20%
    const curQ = quality ?? 0;
    let q20PDps: number | undefined;
    let q20TotalDps: number | undefined;
    let q20AvgHit: number | undefined;
    if (!corrupted && !mirrored && curQ < 20 && physAvg > 0) {
      const factor = (100 + 20) / (100 + curQ);
      q20PDps = Math.round(pDps * factor * 10) / 10;
      q20TotalDps = Math.round((q20PDps + eDps + cDps) * 10) / 10;
      q20AvgHit = Math.round((physAvg * factor + eleAvg + chaosAvg) * 10) / 10;
    }

    weapon = {
      pDps,
      eDps,
      cDps,
      totalDps,
      avgHit,
      pHit,
      eHit,
      cHit,
      q20AvgHit,
      localApsPct: localApsPct > 0 ? localApsPct : undefined,
      noAsDps,
      aps,
      crit,
      q20PDps,
      q20TotalDps,
    };
  }

  const rawMods: ParsedMod[] = [];
  let modIdx = 0;

  const isMageblood =
    name.toLowerCase().includes("mageblood") ||
    baseType.toLowerCase().includes("mageblood");
  const isRiteOfPassage =
    name.toLowerCase().includes("rite of passage") ||
    baseType.toLowerCase().includes("golden charm");
  // In Path of Exile 2, Ctrl+Alt+C (Advanced Item Description) outputs unscaled base mod values
  // before Catalyst Quality (e.g. +171 instead of +239 on a +40% Mana Catalyst ring), whereas
  // plain Ctrl+C outputs the already-scaled in-game tooltip values.
  const isAdvancedCopy =
    hasAnyAdvancedHeader ||
    /\(\s*[+-]?\d+(?:\.\d+)?%?\s*[-–—]\s*[+-]?\d+(?:\.\d+)?%?\s*\)/.test(
      normalized,
    );
  const activeItemCatalyst =
    isAdvancedCopy && quality !== undefined && quality > 0
      ? parseCatalystType(qualityType)
      : null;

  // Prepare candidate lines & merge multi-line Unique explicit mods (e.g. 2-3 line Trade2 templates)
  const preparedLines = candidateModLines
    .map((entry) => {
      const detected = detectModType(entry.line, itemClass);
      const modType: ModType =
        detected.modType === "explicit" && entry.headerModType
          ? entry.headerModType
          : detected.modType;
      const cleanText = detected.cleanText;
      if (!cleanText) return null;
      return { ...entry, modType, cleanText };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  type EvaluatedLine = (typeof preparedLines)[number] & {
    matched: ReturnType<StatIndex["matchAll"]>[number] | null;
    allMatches: ReturnType<StatIndex["matchAll"]>;
    values: number[];
  };

  const evaluated: EvaluatedLine[] = [];
  const canJoinLines = (
    a: (typeof preparedLines)[number],
    b: (typeof preparedLines)[number],
  ) =>
    a.sectionIdx === b.sectionIdx &&
    a.headerGroupId === b.headerGroupId &&
    a.modType === b.modType;

  for (let idx = 0; idx < preparedLines.length; ) {
    const cur = preparedLines[idx];

    if (statIndex) {
      // 1. Prefer genuine multi-line Trade2 templates (3-line, then 2-line)
      let multiMatched: {
        span: number;
        matches: ReturnType<StatIndex["matchAll"]>;
        joinedClean: string;
        joinedRaw: string;
      } | null = null;

      for (const span of [3, 2]) {
        if (idx + span > preparedLines.length) continue;
        let joinable = true;
        for (let k = 1; k < span; k++) {
          if (!canJoinLines(cur, preparedLines[idx + k])) {
            joinable = false;
            break;
          }
        }
        if (!joinable) continue;
        const slice = preparedLines.slice(idx, idx + span);
        const joinedClean = slice.map((s) => s.cleanText).join(" ");
        const matches = statIndex.matchMultiLine(joinedClean, cur.modType);
        if (matches.length > 0) {
          multiMatched = {
            span,
            matches,
            joinedClean,
            joinedRaw: slice.map((s) => s.line).join("\n"),
          };
          break;
        }
      }

      if (multiMatched) {
        evaluated.push({
          ...cur,
          line: multiMatched.joinedRaw,
          cleanText: multiMatched.joinedClean,
          matched: multiMatched.matches[0],
          allMatches: multiMatched.matches,
          values: extractModNumbers(multiMatched.joinedClean),
        });
        idx += multiMatched.span;
        continue;
      }

      // 2. Single-line match
      const singleMatches = statIndex.matchAll(cur.cleanText, cur.modType);
      if (singleMatches.length > 0) {
        evaluated.push({
          ...cur,
          matched: singleMatches[0],
          allMatches: singleMatches,
          values: extractModNumbers(cur.cleanText),
        });
        idx += 1;
        continue;
      }

      // 3. Fallback: if single line failed to match, try joining 2 or 3 wrapped lines
      for (const span of [2, 3]) {
        if (idx + span > preparedLines.length) continue;
        let joinable = true;
        for (let k = 1; k < span; k++) {
          if (!canJoinLines(cur, preparedLines[idx + k])) {
            joinable = false;
            break;
          }
        }
        if (!joinable) continue;
        const slice = preparedLines.slice(idx, idx + span);
        const joinedClean = slice.map((s) => s.cleanText).join(" ");
        const matches = statIndex.matchAll(joinedClean, cur.modType);
        if (matches.length > 0) {
          multiMatched = {
            span,
            matches,
            joinedClean,
            joinedRaw: slice.map((s) => s.line).join("\n"),
          };
          break;
        }
      }

      if (multiMatched) {
        evaluated.push({
          ...cur,
          line: multiMatched.joinedRaw,
          cleanText: multiMatched.joinedClean,
          matched: multiMatched.matches[0],
          allMatches: multiMatched.matches,
          values: extractModNumbers(multiMatched.joinedClean),
        });
        idx += multiMatched.span;
        continue;
      }
    }

    evaluated.push({
      ...cur,
      matched: null,
      allMatches: [],
      values: extractModNumbers(cur.cleanText),
    });
    idx += 1;
  }

  // Identify trailing prose/flavor sections (sections where every line is unmatched, has no header, and has no numeric stat)
  const proseSections = new Set<number>();
  const bySection = new Map<number, typeof evaluated>();
  for (const itemLine of evaluated) {
    const arr = bySection.get(itemLine.sectionIdx) || [];
    arr.push(itemLine);
    bySection.set(itemLine.sectionIdx, arr);
  }
  const lastSectionIdx = Math.max(-1, ...Array.from(bySection.keys()));
  for (const [secIdx, items] of bySection.entries()) {
    const allPlainProse = items.every(
      (it) =>
        !it.hasHeader &&
        !it.matched &&
        it.values.length === 0 &&
        it.modType === "explicit",
    );
    const hasSentencePunctuation = items.some((it) =>
      /[.!?"”'’]$/.test(it.cleanText),
    );
    if (
      allPlainProse &&
      (hasSentencePunctuation ||
        (rarity === "Unique" && secIdx === lastSectionIdx) ||
        rarity === "Currency")
    ) {
      proseSections.add(secIdx);
    }
  }

  for (const entry of evaluated) {
    if (proseSections.has(entry.sectionIdx)) continue;
    // Drop individual unmatched usage/flavor sentences ending in prose punctuation
    if (
      !entry.matched &&
      !entry.hasHeader &&
      entry.modType === "explicit" &&
      /[.!?"”]$/.test(entry.cleanText)
    ) {
      continue;
    }
    if (
      rarity === "Unique" &&
      !entry.matched &&
      !entry.hasHeader &&
      entry.values.length === 0
    ) {
      continue;
    }

    const isOptionOnly = Boolean(entry.matched?.optionOnly);
    let effectiveValues = isOptionOnly ? [] : entry.values;
    let displayCleanText = entry.cleanText;
    let rollValue = computeRollValue(effectiveValues);
    const isUnscalable =
      /\bunscalable\b/i.test(entry.line) ||
      /\bto level of\b/i.test(entry.cleanText) ||
      /\bcharm slot/i.test(entry.cleanText);

    // Apply the item's own Catalyst Quality (e.g. Quality (Mana Modifiers): +40%)
    // to matching scalable mods on Ctrl+Alt+C captures so mod values, min filters,
    // and Pseudo totals match the in-game tooltip and official PoE 2 Trade site.
    let unscaledValues: number[] | undefined;
    if (
      activeItemCatalyst &&
      quality !== undefined &&
      quality > 0 &&
      !isOptionOnly &&
      doesModMatchCatalyst(
        {
          modType: entry.modType,
          isUnscalable,
          rollValue,
          values: effectiveValues,
          cleanText: entry.cleanText,
          tags: entry.headerTags,
        },
        activeItemCatalyst,
      )
    ) {
      const scaled = effectiveValues.map((v) =>
        scaleModValueByRatio(v, 100 + quality, 100),
      );
      unscaledValues = [...effectiveValues];
      effectiveValues = scaled;
      displayCleanText = replaceNumbersInModText(entry.cleanText, scaled);
      rollValue = computeRollFromModValues(scaled);
    }

    if (entry.matched?.inverted && rollValue !== null && rollValue > 0) {
      rollValue = -rollValue;
    }
    const isFractured =
      entry.modType === "fractured" || /\(fractured\)/i.test(entry.line);
    const isMutated = /\(mutated\)/i.test(entry.line);
    const isMagebloodLegacyMod = /^Legacy of [A-Za-z]+$/i.test(entry.cleanText);
    const isAzmeriSpiritMod =
      /^Possessed by Spirit of the .+? for \d+(?:\.\d+)? seconds?\b/i.test(
        entry.cleanText,
      );

    // Resolve variant choices from live StatIndex (Mageblood 14 Legacies & Rite of Passage Azmeri Spirits)
    let statVariants: ModStatVariant[] | undefined;
    let resolvedStatId = entry.matched?.statId ?? null;
    let resolvedStatLabel = entry.matched?.label ?? null;
    let resolvedOptionId = entry.matched?.optionId;

    if (isMagebloodLegacyMod) {
      const liveLegacies = statIndex
        ? statIndex
            .findBySubstrings(["legacy of "], "explicit")
            .filter((m) => /^Legacy of [A-Za-z]+$/i.test(m.label))
            .map((m) => ({
              statId: m.statId,
              label: m.label,
              optionId: m.optionId,
            }))
        : [];
      const legacyList =
        liveLegacies.length >= 10
          ? liveLegacies.sort((a, b) => a.label.localeCompare(b.label))
          : POE2_MAGEBLOOD_LEGACIES;

      statVariants = legacyList;
      if (!resolvedStatId) {
        const direct = legacyList.find(
          (v) => v.label.toLowerCase() === entry.cleanText.toLowerCase(),
        );
        if (direct) {
          resolvedStatId = direct.statId;
          resolvedStatLabel = direct.label;
          resolvedOptionId = direct.optionId;
        }
      }
    } else if (isAzmeriSpiritMod && statIndex) {
      const durationStr =
        rollValue !== null ? String(rollValue) : "10-20";
      const liveSpirits = statIndex
        .findBySubstrings(["possessed by spirit of the", "seconds"], "explicit")
        .filter((m) =>
          /^Possessed by Spirit of the .+? for (?:#|\d+(?:\.\d+)?) seconds?\b/i.test(
            m.label,
          ),
        )
        .map((m) => ({
          statId: m.statId,
          optionId: m.optionId,
          label: m.label.replace(/#/g, durationStr),
        }));
      if (liveSpirits.length > 1) {
        liveSpirits.sort((a, b) => a.label.localeCompare(b.label));
        statVariants = liveSpirits;
        if (!resolvedStatId) {
          const direct = liveSpirits.find(
            (v) => v.label.toLowerCase() === entry.cleanText.toLowerCase(),
          );
          if (direct) {
            resolvedStatId = direct.statId;
            resolvedStatLabel = direct.label;
            resolvedOptionId = direct.optionId;
          }
        }
      }
    }

    // Auto-select every matched Prefix/Suffix/Fractured mod on Rare/Magic items,
    // Mageblood's core mods, and Unique explicit mods that carry a numeric roll value.
    // Non-Mageblood Unique mods WITHOUT a numeric value (e.g. "Energy Generation is doubled",
    // "Used when you kill a Rare or Unique enemy") are intentionally NOT auto-selected.
    const isPrefixOrSuffix =
      entry.affix === "prefix" || entry.affix === "suffix";
    const autoEnableExplicit =
      !hasAnyAdvancedHeader &&
      (rarity === "Rare" || rarity === "Magic") &&
      (entry.modType === "explicit" ||
        entry.modType === "crafted" ||
        entry.modType === "desecrated" ||
        isFractured);
    const isMagebloodCoreMod =
      isMageblood &&
      (isMagebloodLegacyMod ||
        /charm slot/i.test(entry.cleanText) ||
        /mage['’]s legac/i.test(entry.cleanText));
    const isSkillGrant =
      entry.modType === "skill" &&
      (rarity !== "Unique" || isMageblood || rollValue !== null);
    const isRiteOfPassageBaseRarity =
      isRiteOfPassage &&
      /^[+-]?\d+(?:\.\d+)?%\s+increased\s+rarity\s+of\s+items\s+found$/i.test(
        entry.cleanText,
      );
    const isUniqueKeyMod =
      rarity === "Unique" &&
      !isMageblood &&
      entry.modType === "explicit" &&
      rollValue !== null &&
      !isRiteOfPassageBaseRarity;
    const autoEnabled =
      Boolean(resolvedStatId) &&
      (isSkillGrant ||
        ((rarity === "Rare" || rarity === "Magic") &&
          (isPrefixOrSuffix || isFractured || autoEnableExplicit)) ||
        isMagebloodCoreMod ||
        isUniqueKeyMod);

    rawMods.push({
      id: `mod-${modIdx++}`,
      rawText: entry.line,
      cleanText: displayCleanText,
      modType: isFractured ? "fractured" : entry.modType,
      isFractured,
      isMutated: isMutated || undefined,
      isVariant: isMagebloodLegacyMod || Boolean(isAzmeriSpiritMod && statVariants && statVariants.length > 1),
      affix: entry.affix,
      affixName: entry.affixName,
      tags: entry.headerTags,
      isUnscalable: isUnscalable || undefined,
      unscaledValues,
      statId: resolvedStatId,
      statLabel: resolvedStatLabel,
      optionId: resolvedOptionId,
      statVariants,
      values: effectiveValues,
      rollValue,
      tier: entry.tier,
      enabled: autoEnabled,
      min: computeDefaultMin(rollValue, defaultRollPercent),
      max: "",
    });
  }

  // Track duplicate "Legacy of ..." mods on Mageblood while keeping all mod lines
  // separate (matching the in-game PoE 2 item card layout; no auto-merging of duplicate mods).
  let duplicateLegacyCount = 0;
  const processedRawMods = rawMods;
  if (isMageblood) {
    const seenLegacy = new Set<string>();
    for (const m of rawMods) {
      if (m.isVariant) {
        const key = m.cleanText.toLowerCase();
        if (seenLegacy.has(key)) {
          duplicateLegacyCount++;
        } else {
          seenLegacy.add(key);
        }
      }
    }
  }

  // Keep every mod line separate (duplicate merging removed by design)
  const finalMods = processedRawMods;
  // Synthesize pseudo totals (rendered above Prefix/Suffix in ModList)
  const pseudoMods = buildPseudoMods(
    processedRawMods,
    statIndex,
    defaultRollPercent,
    { rarity, itemClass, corrupted, mirrored },
  );

  // Project 20% Quality Runic Ward & Sceptre Spirit on modifiable items when quality < 20%
  const itemCurQ = quality ?? 0;
  if (!corrupted && !mirrored && itemCurQ < 20) {
    const q20Factor = (100 + 20) / (100 + itemCurQ);
    if (defenses.runicWard !== undefined && defenses.runicWard > 0) {
      defenses.q20RunicWard = Math.floor(defenses.runicWard * q20Factor);
    }
    if (
      defenses.spirit !== undefined &&
      defenses.spirit > 0 &&
      itemClass.toLowerCase() === "sceptres"
    ) {
      defenses.q20Spirit = Math.floor(defenses.spirit * q20Factor);
    }
  }

  // Apply Rust-computed PoE 2 net defenses (including local % + Runes + Quality formula)
  if (rustAnalysis?.defenses) {
    defenses.calculated = rustAnalysis.defenses;
    if (rustAnalysis.defenses.armour) {
      defenses.armour = rustAnalysis.defenses.armour.total;
    }
    if (rustAnalysis.defenses.evasion) {
      defenses.evasion = rustAnalysis.defenses.evasion.total;
    }
    if (rustAnalysis.defenses.energyShield) {
      defenses.energyShield = rustAnalysis.defenses.energyShield.total;
    }
  }

  const hasFractured =
    Boolean(rustAnalysis?.hasFractured) || finalMods.some((m) => m.isFractured);
  const isRuneforged =
    defenses.runicWard !== undefined ||
    /\bruneforged\b/i.test(baseType) ||
    /\bruneforged\b/i.test(name);
  const isDesecrated =
    rawMods.some((m) => m.modType === "desecrated") ||
    /\(desecrated\)/i.test(normalized) ||
    /\{\s*Desecrated\b/i.test(normalized);

  if (nameLines.length === 1 && (rarity === "Magic" || rarity === "Normal")) {
    const prefixNames = candidateModLines
      .filter((c) => c.affix === "prefix" && c.affixName)
      .map((c) => c.affixName!);
    const suffixNames = candidateModLines
      .filter((c) => c.affix === "suffix" && c.affixName)
      .map((c) => c.affixName!);
    baseType = resolveSingleLineBaseType(
      name,
      rarity,
      knownBaseTypes,
      prefixNames,
      suffixNames,
    );
  }

  return {
    rawText: normalized,
    itemClass,
    rarity,
    name,
    baseType,
    itemLevel,
    quality,
    qualityType,
    gemLevel,
    sockets,
    stackSize,
    corrupted,
    unidentified,
    mirrored,
    sanctified,
    hasFractured,
    isRuneforged,
    isDesecrated,
    isMageblood,
    duplicateLegacyCount: isMageblood ? duplicateLegacyCount : undefined,
    defenses,
    weapon,
    mods: [...finalMods, ...pseudoMods],
  };
}
