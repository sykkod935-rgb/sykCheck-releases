import { invoke } from "@tauri-apps/api/core";
import { sanitizePoeCdnIconUrl } from "./urlSafety";
import type {
  AffixSlot,
  BulkExchangeListing,
  ListingModLine,
  ListingSocketSlot,
  ParsedItem,
  RateLimitPolicyStatus,
  SearchFilterToggles,
  TradeListingItem,
  TradeSearchResult,
  TradeStaticEntry,
} from "../types/poe2";

const ITEM_CLASS_TO_CATEGORY: Record<string, string> = {
  "Body Armours": "armour.chest",
  Boots: "armour.boots",
  Gloves: "armour.gloves",
  Helmets: "armour.helmet",
  Shields: "armour.shield",
  Bucklers: "armour.buckler",
  Foci: "armour.focus",
  Quivers: "armour.quiver",
  Amulets: "accessory.amulet",
  Belts: "accessory.belt",
  Rings: "accessory.ring",
  Bows: "weapon.bow",
  Crossbows: "weapon.crossbow",
  "One Hand Maces": "weapon.onemace",
  "Two Hand Maces": "weapon.twomace",
  Quarterstaves: "weapon.warstaff",
  Staves: "weapon.staff",
  Wands: "weapon.wand",
  Sceptres: "weapon.sceptre",
  Spears: "weapon.spear",
  Flails: "weapon.flail",
  Daggers: "weapon.dagger",
  Claws: "weapon.claw",
  "One Hand Swords": "weapon.onesword",
  "Two Hand Swords": "weapon.twosword",
  "One Hand Axes": "weapon.oneaxe",
  "Two Hand Axes": "weapon.twoaxe",
  Jewels: "jewel",
  "Life Flasks": "flask.life",
  "Mana Flasks": "flask.mana",
  Charms: "flask.charm",
  Waystones: "map.waystone",
};

interface CachedSearchEntry {
  result: TradeSearchResult;
  expiresAt: number;
}

const SEARCH_CACHE_TTL_MS = 300_000; // 5-minute local cache (matches EE2 dynamic TTL, zero extra GGG hits)
const MAX_CACHE_ENTRIES = 80;
const searchCache = new Map<string, CachedSearchEntry>();
const inFlightSearches = new Map<string, Promise<TradeSearchResult>>();

function getCachedSearch(key: string): TradeSearchResult | null {
  const hit = searchCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    searchCache.delete(key);
    return null;
  }
  return { ...hit.result, fromCache: true };
}

function setCachedSearch(key: string, result: TradeSearchResult) {
  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(key, {
    result: { ...result, fromCache: false },
    expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
  });
}

export function clearSearchCache() {
  searchCache.clear();
}

export function createDefaultFilterToggles(
  item: ParsedItem,
  opts?: {
    onlineStatus?: SearchFilterToggles["onlineStatus"];
    currencyFilter?: SearchFilterToggles["currencyFilter"];
    indexedFilter?: SearchFilterToggles["indexedFilter"];
    collapseListings?: boolean;
    autoUseBaseOnRare?: boolean;
    includeGemLevel?: boolean;
    includeQuality?: boolean;
  },
): SearchFilterToggles {
  const isGem =
    item.rarity === "Gem" || item.itemClass.toLowerCase().includes("gem");
  const isUniqueOrCurrency =
    item.rarity === "Unique" || item.rarity === "Currency" || isGem;

  return {
    useBaseType:
      isUniqueOrCurrency ||
      (item.rarity === "Rare" && Boolean(opts?.autoUseBaseOnRare)),
    useRarity: item.rarity === "Unique",
    useItemLevel: false,
    minItemLevel: item.itemLevel ? String(item.itemLevel) : "",
    useGemLevel: isGem && item.gemLevel !== undefined && (opts?.includeGemLevel ?? true),
    minGemLevel: item.gemLevel !== undefined ? String(item.gemLevel) : "",
    useQuality: isGem && item.quality !== undefined && item.quality > 0 && (opts?.includeQuality ?? true),
    minQuality: item.quality !== undefined ? String(item.quality) : "",
    useSockets: false,
    minSockets: item.sockets ? String(item.sockets) : "",
    corrupted: "any",
    fractured: "any",
    sanctified: "any",
    useArmour: false,
    minArmour: item.defenses.armour
      ? String(Math.floor(item.defenses.armour * 0.85))
      : "",
    useEvasion: false,
    minEvasion: item.defenses.evasion
      ? String(Math.floor(item.defenses.evasion * 0.85))
      : "",
    useEnergyShield: false,
    minEnergyShield: item.defenses.energyShield
      ? String(Math.floor(item.defenses.energyShield * 0.85))
      : "",
    useTotalDps: false,
    minTotalDps: item.weapon?.totalDps
      ? String(Math.floor(item.weapon.totalDps * 0.85))
      : "",
    usePDps: false,
    minPDps: item.weapon?.pDps
      ? String(Math.floor(item.weapon.pDps * 0.85))
      : "",
    useEDps: false,
    minEDps: item.weapon?.eDps
      ? String(Math.floor(item.weapon.eDps * 0.85))
      : "",
    onlineStatus: opts?.onlineStatus ?? "available",
    currencyFilter: opts?.currencyFilter ?? "any",
    indexedFilter: opts?.indexedFilter ?? "any",
    collapseListings: opts?.collapseListings ?? true,
  };
}

function numOrUndefined(val: string): number | undefined {
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

export function buildTradeSearchPayload(
  item: ParsedItem,
  toggles: SearchFilterToggles,
): Record<string, unknown> {
  const query: Record<string, unknown> = {
    status: { option: toggles.onlineStatus },
  };

  if (item.rarity === "Unique" && !item.unidentified) {
    query.name = item.name;
    query.type = item.baseType;
  } else if (
    item.rarity === "Currency" ||
    item.rarity === "Gem" ||
    toggles.useBaseType
  ) {
    query.type = item.baseType;
  }

  const filters: Record<string, unknown> = {};

  const typeFilters: Record<string, unknown> = {};
  if (!query.type) {
    const cat = ITEM_CLASS_TO_CATEGORY[item.itemClass];
    if (cat) {
      typeFilters.category = { option: cat };
    }
  }
  if (
    toggles.useRarity &&
    item.rarity !== "Unknown" &&
    item.rarity !== "Currency" &&
    item.rarity !== "Gem"
  ) {
    typeFilters.rarity = { option: item.rarity.toLowerCase() };
  }
  if (Object.keys(typeFilters).length > 0) {
    filters.type_filters = { filters: typeFilters };
  }

  const eqFilters: Record<string, unknown> = {};
  if (toggles.useArmour) {
    const min = numOrUndefined(toggles.minArmour);
    if (min !== undefined) eqFilters.ar = { min };
  }
  if (toggles.useEvasion) {
    const min = numOrUndefined(toggles.minEvasion);
    if (min !== undefined) eqFilters.ev = { min };
  }
  if (toggles.useEnergyShield) {
    const min = numOrUndefined(toggles.minEnergyShield);
    if (min !== undefined) eqFilters.es = { min };
  }
  if (toggles.useTotalDps) {
    const min = numOrUndefined(toggles.minTotalDps);
    if (min !== undefined) eqFilters.dps = { min };
  }
  if (toggles.usePDps) {
    const min = numOrUndefined(toggles.minPDps);
    if (min !== undefined) eqFilters.pdps = { min };
  }
  if (toggles.useEDps) {
    const min = numOrUndefined(toggles.minEDps);
    if (min !== undefined) eqFilters.edps = { min };
  }
  if (toggles.useSockets) {
    const min = numOrUndefined(toggles.minSockets);
    if (min !== undefined) eqFilters.rune_sockets = { min };
  }
  if (Object.keys(eqFilters).length > 0) {
    filters.equipment_filters = { filters: eqFilters };
  }

  const miscFilters: Record<string, unknown> = {};
  if (toggles.useItemLevel) {
    const min = numOrUndefined(toggles.minItemLevel);
    if (min !== undefined) miscFilters.ilvl = { min };
  }
  if (toggles.useGemLevel) {
    const min = numOrUndefined(toggles.minGemLevel);
    if (min !== undefined) miscFilters.gem_level = { min };
  }
  if (toggles.useQuality) {
    const min = numOrUndefined(toggles.minQuality);
    if (min !== undefined) miscFilters.quality = { min };
  }
  if (toggles.corrupted === "yes") {
    miscFilters.corrupted = { option: "true" };
  } else if (toggles.corrupted === "no") {
    miscFilters.corrupted = { option: "false" };
  }
  if (toggles.fractured === "yes") {
    miscFilters.fractured_item = { option: "true" };
  } else if (toggles.fractured === "no") {
    miscFilters.fractured_item = { option: "false" };
  }
  if (toggles.sanctified === "yes") {
    miscFilters.sanctified = { option: "true" };
  } else if (toggles.sanctified === "no") {
    miscFilters.sanctified = { option: "false" };
  }
  if (Object.keys(miscFilters).length > 0) {
    filters.misc_filters = { filters: miscFilters };
  }

  const tradeFilters: Record<string, unknown> = {};
  if (toggles.currencyFilter !== "any") {
    tradeFilters.price = { option: toggles.currencyFilter };
  }
  if (toggles.indexedFilter && toggles.indexedFilter !== "any") {
    tradeFilters.indexed = { option: toggles.indexedFilter };
  }
  if (toggles.collapseListings !== false) {
    tradeFilters.collapse = { option: "true" };
  }
  if (Object.keys(tradeFilters).length > 0) {
    filters.trade_filters = { filters: tradeFilters };
  }

  if (Object.keys(filters).length > 0) {
    query.filters = filters;
  }

  const isGem =
    item.rarity === "Gem" || item.itemClass.toLowerCase().includes("gem");
  const statFilters = isGem
    ? []
    : item.mods
        .filter((m) => m.enabled && m.statId)
        .flatMap((m) => {
          const value: Record<string, number | string> = {};
          if (m.optionId !== undefined) value.option = m.optionId;
          const min = numOrUndefined(m.min);
          const max = numOrUndefined(m.max);
          if (min !== undefined) value.min = min;
          if (max !== undefined) value.max = max;
          const entry = {
            id: m.statId!,
            ...(Object.keys(value).length > 0 ? { value } : {}),
            disabled: false,
          };
          // For merged non-numeric variant mods (e.g. Mageblood ×2 Legacy of Granite),
          // emit one stat entry per duplicate copy so GGG matches items with all copies
          const repeat =
            m.isVariant && (m.mergedCount ?? 1) > 1 ? m.mergedCount! : 1;
          return Array.from({ length: repeat }, () => ({ ...entry }));
        });

  query.stats = [
    {
      type: "and",
      filters: statFilters,
    },
  ];

  return {
    query,
    sort: { price: "asc" },
  };
}

interface RawExtendedModMeta {
  name?: string;
  tier?: string;
  level?: number;
}

interface RawFetchEntry {
  id: string;
  listing?: {
    indexed?: string;
    account?: {
      name?: string;
      lastCharacterName?: string;
      online?: unknown;
    };
    price?: { amount?: number; currency?: string; type?: string };
  };
  item?: {
    ilvl?: number;
    corrupted?: boolean;
    name?: string;
    typeLine?: string;
    baseType?: string;
    frameType?: number;
    icon?: string;
    w?: number;
    h?: number;
    sockets?: Array<{
      group?: number;
      type?: string;
      item?: string;
    }>;
    socketedItems?: Array<{
      socket?: number;
      frameType?: number;
      gemSockets?: unknown[];
      support?: boolean;
      name?: string;
      typeLine?: string;
      baseType?: string;
      icon?: string;
    }>;
    properties?: Array<{
      name?: string;
      values?: Array<[string, number]>;
    }>;
    implicitMods?: unknown[];
    explicitMods?: unknown[];
    runeMods?: unknown[];
    enchantMods?: unknown[];
    fracturedMods?: unknown[];
    desecratedMods?: unknown[];
    craftedMods?: unknown[];
    mutatedMods?: unknown[];
    sanctifiedMods?: unknown[];
    grantedSkills?: Array<{
      name?: string;
      values?: Array<[string, number]>;
    }>;
    extended?: {
      dps?: number;
      pdps?: number;
      edps?: number;
      ar?: number;
      ev?: number;
      es?: number;
      mods?: {
        implicit?: RawExtendedModMeta[];
        enchant?: RawExtendedModMeta[];
        rune?: RawExtendedModMeta[];
        explicit?: RawExtendedModMeta[];
        fractured?: RawExtendedModMeta[];
        desecrated?: RawExtendedModMeta[];
        crafted?: RawExtendedModMeta[];
        mutated?: RawExtendedModMeta[];
        sanctified?: RawExtendedModMeta[];
      };
      hashes?: {
        implicit?: Array<[string, number[] | null]>;
        enchant?: Array<[string, number[] | null]>;
        rune?: Array<[string, number[] | null]>;
        explicit?: Array<[string, number[] | null]>;
        fractured?: Array<[string, number[] | null]>;
        desecrated?: Array<[string, number[] | null]>;
        crafted?: Array<[string, number[] | null]>;
        mutated?: Array<[string, number[] | null]>;
        sanctified?: Array<[string, number[] | null]>;
      };
    };
  };
}

function cleanPoeMarkup(text: string): string {
  return text
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .trim();
}

function normalizeModStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const s = cleanPoeMarkup(entry);
      if (s) out.push(s);
    } else if (entry && typeof entry === "object") {
      const obj = entry as Record<string, unknown>;
      // PoE2 Trade2 returns { description, domain, hash, mods: [...] }
      if (typeof obj.description === "string") {
        const s = cleanPoeMarkup(obj.description);
        if (s) out.push(s);
      } else if (typeof obj.text === "string") {
        const s = cleanPoeMarkup(obj.text);
        if (s) out.push(s);
      } else if (Array.isArray(obj.mods)) {
        out.push(...normalizeModStrings(obj.mods));
      }
    }
  }
  return out;
}

function parseAffixFromTier(tier?: string): AffixSlot | undefined {
  if (!tier) return undefined;
  const upper = tier.trim().toUpperCase();
  if (upper.startsWith("P")) return "prefix";
  if (upper.startsWith("S")) return "suffix";
  return undefined;
}

function buildDetailedGroup(
  texts: string[],
  kind: ListingModLine["kind"],
  extMods?: RawExtendedModMeta[],
  extHashes?: Array<[string, number[] | null]>,
): ListingModLine[] {
  return texts.map((text, idx) => {
    const hashEntry = extHashes?.[idx];
    const modIndices = Array.isArray(hashEntry?.[1]) ? hashEntry[1] : [];
    const meta =
      modIndices.length > 0 && extMods
        ? extMods[modIndices[0]]
        : undefined;
    const tier = meta?.tier?.trim() || undefined;
    const affix = parseAffixFromTier(tier);
    return {
      text,
      kind,
      statId: typeof hashEntry?.[0] === "string" ? hashEntry[0] : undefined,
      affix,
      tier,
      name: meta?.name || undefined,
    };
  });
}

function parsePropFirstNumber(raw: RawFetchEntry["item"], pattern: RegExp): number | undefined {
  const props = raw?.properties;
  if (!Array.isArray(props)) return undefined;
  for (const p of props) {
    if (p?.name && pattern.test(cleanPoeMarkup(p.name))) {
      const valStr = p.values?.[0]?.[0];
      if (valStr) {
        const m = valStr.match(/(\d+(?:\.\d+)?)/);
        if (m) return parseFloat(m[1]);
      }
    }
  }
  return undefined;
}

function extractQualityInfo(raw: RawFetchEntry["item"]): {
  quality?: number;
  qualityType?: string;
} {
  const props = raw?.properties;
  if (!Array.isArray(props)) return {};
  for (const p of props) {
    if (!p?.name) continue;
    const cleanedName = cleanPoeMarkup(p.name).trim();
    const m = cleanedName.match(/^quality(?:\s*\(([^)]+)\))?$/i);
    if (!m) continue;
    const valStr = p.values?.[0]?.[0];
    if (!valStr) continue;
    const numMatch = valStr.match(/(\d+(?:\.\d+)?)/);
    if (numMatch) {
      return {
        quality: Math.round(parseFloat(numMatch[1])),
        qualityType: m[1]?.trim() || undefined,
      };
    }
  }
  return {};
}

function extractListingCombatStats(raw: RawFetchEntry["item"]) {
  const ext = raw?.extended;
  const round1 = (v?: number) =>
    typeof v === "number" && Number.isFinite(v) && v > 0
      ? Math.round(v * 10) / 10
      : undefined;
  const round0 = (v?: number) =>
    typeof v === "number" && Number.isFinite(v) && v > 0
      ? Math.round(v)
      : undefined;

  const armour = round0(ext?.ar) ?? round0(parsePropFirstNumber(raw, /^armour$/i));
  const evasion =
    round0(ext?.ev) ?? round0(parsePropFirstNumber(raw, /^evasion rating$/i));
  const energyShield =
    round0(ext?.es) ?? round0(parsePropFirstNumber(raw, /^energy shield$/i));
  const block = round0(parsePropFirstNumber(raw, /^block chance$/i));
  const spirit = round0(parsePropFirstNumber(raw, /^spirit$/i));

  let dps = round1(ext?.dps);
  let pdps = round1(ext?.pdps);
  let edps = round1(ext?.edps);

  // Fallback DPS calculation from item properties if Trade2 extended.dps is absent
  if (dps === undefined && Array.isArray(raw?.properties)) {
    const aps = parsePropFirstNumber(raw, /^attacks per second$/i);
    if (aps && aps > 0) {
      let physAvg = 0;
      let eleAvg = 0;
      let chaosAvg = 0;
      const sumRanges = (vals?: Array<[string, number]>) => {
        let sum = 0;
        for (const v of vals || []) {
          const m = v?.[0]?.match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/);
          if (m) sum += (parseFloat(m[1]) + parseFloat(m[2])) / 2;
        }
        return sum;
      };
      for (const p of raw.properties) {
        const name = p?.name ? cleanPoeMarkup(p.name).toLowerCase() : "";
        if (name === "physical damage") physAvg += sumRanges(p.values);
        else if (
          name === "elemental damage" ||
          name === "fire damage" ||
          name === "cold damage" ||
          name === "lightning damage"
        ) {
          eleAvg += sumRanges(p.values);
        } else if (name === "chaos damage") {
          chaosAvg += sumRanges(p.values);
        }
      }
      if (physAvg + eleAvg + chaosAvg > 0) {
        pdps = pdps ?? round1(physAvg * aps);
        edps = edps ?? round1(eleAvg * aps);
        dps = round1((physAvg + eleAvg + chaosAvg) * aps);
      }
    }
  }

  return { dps, pdps, edps, armour, evasion, energyShield, block, spirit };
}

function sumDefenseModContributions(lines: string[]) {
  let pctAr = 0;
  let pctEv = 0;
  let pctEs = 0;
  let flatAr = 0;
  let flatEv = 0;
  let flatEs = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const lower = line.toLowerCase();
    if (
      lower.includes("global") ||
      lower.includes("from equipped") ||
      lower.includes("while ") ||
      lower.includes("if you") ||
      lower.includes("recently") ||
      lower.includes("minions")
    ) {
      continue;
    }

    const pctMatch = line.match(
      /^(\d+(?:\.\d+)?)%\s+increased\s+(.+)$/i,
    );
    if (pctMatch) {
      const val = parseFloat(pctMatch[1]);
      const target = pctMatch[2].toLowerCase();
      if (
        Number.isFinite(val) &&
        !target.includes("maximum") &&
        !target.includes("recharge") &&
        !target.includes("recovery")
      ) {
        if (target.includes("armour")) pctAr += val;
        if (target.includes("evasion")) pctEv += val;
        if (target.includes("energy shield")) pctEs += val;
      }
      continue;
    }

    const flatMatch = line.match(/^\+?(\d+(?:\.\d+)?)\s+to\s+(.+)$/i);
    if (flatMatch) {
      const val = parseFloat(flatMatch[1]);
      const target = flatMatch[2].toLowerCase();
      if (Number.isFinite(val)) {
        if (target === "armour") flatAr += val;
        else if (target === "evasion rating" || target === "evasion") flatEv += val;
        else if (target === "maximum energy shield" || target === "energy shield") {
          flatEs += val;
        }
      }
    }
  }

  return { pctAr, pctEv, pctEs, flatAr, flatEv, flatEs };
}

/**
 * Computes PoE 2 listing secondary stats for hover item cards:
 * - `noAsDps`: Weapon DPS stripped of local `% increased Attack Speed`
 * - `noRuneArmour` / `noRuneEvasion` / `noRuneEnergyShield`: Armour defenses stripped of socketed Rune mods
 */
export function computeListingDerivedStats(
  combat: {
    dps?: number;
    armour?: number;
    evasion?: number;
    energyShield?: number;
  },
  quality: number | undefined,
  localPoolMods: string[],
  runeMods: string[],
): {
  noAsDps?: number;
  noRuneArmour?: number;
  noRuneEvasion?: number;
  noRuneEnergyShield?: number;
} {
  let noAsDps: number | undefined;
  if (combat.dps !== undefined && combat.dps > 0) {
    let localApsPct = 0;
    for (const line of [...localPoolMods, ...runeMods]) {
      const lower = line.toLowerCase();
      if (
        lower.includes("while ") ||
        lower.includes("if you") ||
        lower.includes("recently") ||
        lower.includes("minions") ||
        lower.includes("with bows") ||
        lower.includes("with ")
      ) {
        continue;
      }
      const m = line.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Attack\s+Speed$/i);
      if (m) {
        const v = parseFloat(m[1]);
        if (Number.isFinite(v) && v > 0) localApsPct += v;
      }
    }
    if (localApsPct > 0) {
      noAsDps = Math.round((combat.dps / (1 + localApsPct / 100)) * 10) / 10;
    }
  }

  let noRuneArmour: number | undefined;
  let noRuneEvasion: number | undefined;
  let noRuneEnergyShield: number | undefined;

  if (runeMods.length > 0) {
    const runeContrib = sumDefenseModContributions(runeMods);
    const localContrib = sumDefenseModContributions(localPoolMods);
    const qMult = 1 + (quality ?? 0) / 100;

    const stripRune = (
      total: number | undefined,
      pctLocal: number,
      pctRune: number,
      flatRune: number,
    ): number | undefined => {
      if (total === undefined || total <= 0 || (pctRune <= 0 && flatRune <= 0)) {
        return undefined;
      }
      const withRuneMult = (1 + (pctLocal + pctRune) / 100) * qMult;
      const basePlusFlat = total / withRuneMult;
      const stripped = Math.floor(
        Math.max(0, basePlusFlat - flatRune) * (1 + pctLocal / 100) * qMult,
      );
      return stripped > 0 && stripped < total ? stripped : undefined;
    };

    noRuneArmour = stripRune(
      combat.armour,
      localContrib.pctAr,
      runeContrib.pctAr,
      runeContrib.flatAr,
    );
    noRuneEvasion = stripRune(
      combat.evasion,
      localContrib.pctEv,
      runeContrib.pctEv,
      runeContrib.flatEv,
    );
    noRuneEnergyShield = stripRune(
      combat.energyShield,
      localContrib.pctEs,
      runeContrib.pctEs,
      runeContrib.flatEs,
    );
  }

  return { noAsDps, noRuneArmour, noRuneEvasion, noRuneEnergyShield };
}

function inferAugmentKind(raw?: string): string | undefined {
  if (!raw) return undefined;
  const compact = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!compact) return undefined;
  if (compact.includes("soulcore")) return "soulcore";
  if (compact.includes("sacred")) return "sacredtalisman";
  if (compact.includes("primal")) return "primaltalisman";
  if (compact.includes("vivid")) return "vividtalisman";
  if (compact.includes("wild") || compact.includes("idol") || compact.includes("talisman")) {
    return "wildtalisman";
  }
  if (compact === "blue" || compact === "red" || compact === "green") return compact;
  if (compact.includes("rune") || compact.includes("augment") || compact.includes("forged")) {
    return "rune";
  }
  return "rune";
}

function isSkillGemSocketedItem(si: {
  frameType?: number;
  gemSockets?: unknown[];
  support?: boolean;
  baseType?: string;
  typeLine?: string;
}): boolean {
  // PoE 2 Trade2 places innate Granted Skill gems (e.g. Spellslinger, Skeletal Warrior)
  // inside `socketedItems` with frameType === 4 (Gem) or gemSockets — NEVER treat those as socketed runes!
  if (si.frameType === 4 || si.support || (Array.isArray(si.gemSockets) && si.gemSockets.length > 0)) {
    return true;
  }
  const label = `${si.baseType || ""} ${si.typeLine || ""}`.toLowerCase();
  if (label.includes("skill gem") || label.includes("support gem") || label.includes("meta gem")) {
    return true;
  }
  return false;
}

export function extractListingSockets(
  raw: RawFetchEntry["item"],
  runeMods: string[] = [],
): ListingSocketSlot[] | undefined {
  if (!Array.isArray(raw?.sockets) || raw.sockets.length === 0) {
    return undefined;
  }

  // Only inspect genuine socketed augments (exclude innate Granted Skill gems!)
  const augmentNameByIdx = new Map<number, string>();
  if (Array.isArray(raw.socketedItems)) {
    raw.socketedItems.forEach((si, i) => {
      if (isSkillGemSocketedItem(si)) return;
      const idx = typeof si.socket === "number" ? si.socket : i;
      const label = (si.baseType || si.typeLine || si.name || "").trim();
      if (label) {
        augmentNameByIdx.set(idx, label);
      }
    });
  }

  const slots: ListingSocketSlot[] = raw.sockets.map((s, idx) => {
    const rawType = (s.type || "rune").toLowerCase();
    const augmentName = augmentNameByIdx.get(idx);
    // Trust GGG's explicit `sockets[].item` first; only fall back to non-gem socketed augment name
    // when `s.item` is absent AND the item actually has `runeMods` (or explicit non-gem augment).
    const itemKind =
      inferAugmentKind(s.item) ??
      (augmentName ? inferAugmentKind(augmentName) : undefined);
    return {
      type: rawType,
      itemKind,
      socketedName: itemKind ? augmentName : undefined,
    };
  });

  // Fallback ONLY when GGG omitted `sockets[].item` AND `socketedItems` yet the item has actual `runeMods`
  const anyFilled = slots.some((sl) => Boolean(sl.itemKind));
  if (!anyFilled && runeMods.length > 0) {
    const fillCount = Math.min(slots.length, runeMods.length);
    for (let i = 0; i < fillCount; i++) {
      const modText = runeMods[i];
      slots[i].itemKind = /forged by/i.test(modText)
        ? "wildtalisman"
        : /soul core/i.test(modText)
          ? "soulcore"
          : "rune";
      slots[i].socketedName = modText;
    }
  }

  return slots;
}

function normalizeGrantedSkills(
  raw: RawFetchEntry["item"],
): string[] {
  const skills = raw?.grantedSkills;
  if (!Array.isArray(skills)) return [];
  const out: string[] = [];
  for (const sk of skills) {
    const label = sk.name || "Grants Skill";
    const val = sk.values?.[0]?.[0];
    if (val) {
      out.push(cleanPoeMarkup(`${label}: ${val}`));
    }
  }
  return out;
}

function mapRawListings(entries: RawFetchEntry[]): TradeListingItem[] {
  return (entries || [])
    .filter((r) => r && r.listing?.price)
    .map((r) => {
      const grantedSkills = normalizeGrantedSkills(r.item);
      const rawImplicitMods = normalizeModStrings(r.item?.implicitMods);
      const implicitMods = [...grantedSkills, ...rawImplicitMods];
      const explicitMods = normalizeModStrings(r.item?.explicitMods);
      const runeMods = normalizeModStrings(r.item?.runeMods);
      const enchantMods = normalizeModStrings(r.item?.enchantMods);
      const fracturedMods = normalizeModStrings(r.item?.fracturedMods);
      const desecratedMods = normalizeModStrings(r.item?.desecratedMods);
      const craftedMods = normalizeModStrings(r.item?.craftedMods);
      const mutatedMods = normalizeModStrings(r.item?.mutatedMods);
      const sanctifiedMods = normalizeModStrings(r.item?.sanctifiedMods);

      const topDetailedMods: ListingModLine[] = [
        ...buildDetailedGroup(
          enchantMods,
          "enchant",
          r.item?.extended?.mods?.enchant,
          r.item?.extended?.hashes?.enchant,
        ),
        ...buildDetailedGroup(
          runeMods,
          "rune",
          r.item?.extended?.mods?.rune,
          r.item?.extended?.hashes?.rune,
        ),
        ...grantedSkills.map((text) => ({ text, kind: "implicit" as const })),
        ...buildDetailedGroup(
          rawImplicitMods,
          "implicit",
          r.item?.extended?.mods?.implicit,
          r.item?.extended?.hashes?.implicit,
        ),
      ];

      const detailedMods: ListingModLine[] = [
        ...buildDetailedGroup(
          fracturedMods,
          "fractured",
          r.item?.extended?.mods?.fractured,
          r.item?.extended?.hashes?.fractured,
        ),
        ...buildDetailedGroup(
          explicitMods,
          "explicit",
          r.item?.extended?.mods?.explicit,
          r.item?.extended?.hashes?.explicit,
        ),
        ...buildDetailedGroup(
          desecratedMods,
          "desecrated",
          r.item?.extended?.mods?.desecrated,
          r.item?.extended?.hashes?.desecrated,
        ),
        ...buildDetailedGroup(
          craftedMods,
          "crafted",
          r.item?.extended?.mods?.crafted,
          r.item?.extended?.hashes?.crafted,
        ),
        ...buildDetailedGroup(
          mutatedMods,
          "mutated",
          r.item?.extended?.mods?.mutated,
          r.item?.extended?.hashes?.mutated,
        ),
        ...buildDetailedGroup(
          sanctifiedMods,
          "sanctified",
          r.item?.extended?.mods?.sanctified,
          r.item?.extended?.hashes?.sanctified,
        ),
      ];

      const { quality, qualityType } = extractQualityInfo(r.item);
      const combat = extractListingCombatStats(r.item);
      const derived = computeListingDerivedStats(
        combat,
        quality,
        [...explicitMods, ...fracturedMods, ...desecratedMods, ...craftedMods],
        runeMods,
      );
      const sockets = extractListingSockets(r.item, runeMods);

      return {
        id: r.id,
        priceAmount: r.listing?.price?.amount ?? 0,
        priceCurrency: r.listing?.price?.currency ?? "exalted",
        priceType: r.listing?.price?.type ?? "~price",
        accountName: r.listing?.account?.name ?? "Unknown",
        characterName: r.listing?.account?.lastCharacterName ?? "",
        isOnline: Boolean(r.listing?.account?.online),
        indexedAt: r.listing?.indexed ?? "",
        itemLevel: r.item?.ilvl,
        quality,
        qualityType,
        ...combat,
        ...derived,
        corrupted: Boolean(r.item?.corrupted),
        itemName: r.item?.name || r.item?.typeLine || "",
        baseType: r.item?.baseType || r.item?.typeLine || "",
        frameType: r.item?.frameType,
        icon: sanitizePoeCdnIconUrl(r.item?.icon),
        itemWidth: r.item?.w,
        itemHeight: r.item?.h,
        sockets,
        implicitMods,
        explicitMods,
        runeMods,
        enchantMods,
        fracturedMods,
        desecratedMods,
        craftedMods,
        mutatedMods,
        sanctifiedMods,
        topDetailedMods,
        detailedMods,
      };
    });
}

export async function executeTradeSearch(
  league: string,
  item: ParsedItem,
  toggles: SearchFilterToggles,
  bypassCache = false,
): Promise<TradeSearchResult> {
  const payload = buildTradeSearchPayload(item, toggles);
  const cacheKey = `${league}::${JSON.stringify(payload)}`;

  if (!bypassCache) {
    const cached = getCachedSearch(cacheKey);
    if (cached) return cached;
    const pending = inFlightSearches.get(cacheKey);
    if (pending) return pending;
  }

  const run = async (): Promise<TradeSearchResult> => {
    const searchRes = await invoke<{
      id: string;
      result: string[];
      total: number;
    }>("trade_search", {
      league,
      query: payload,
    });

    const queryId = typeof searchRes.id === "string" ? searchRes.id : "";
    const allIds = searchRes.result || [];
    const total = searchRes.total ?? allIds.length;
    const tradeUrl = queryId
      ? `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`
      : `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}`;

    if (allIds.length === 0) {
      return {
        queryId,
        total,
        allIds: [],
        fetchedCount: 0,
        listings: [],
        tradeUrl,
        fromCache: false,
      };
    }

    // Strictly fetch ONLY the first 10 items (1 single GET request) per search
    const firstChunk = allIds.slice(0, 10);
    const fetchRes = await invoke<{ result: RawFetchEntry[] }>("trade_fetch", {
      ids: firstChunk,
      queryId,
    });

    const result: TradeSearchResult = {
      queryId,
      total,
      allIds,
      fetchedCount: firstChunk.length,
      listings: mapRawListings(fetchRes.result),
      tradeUrl,
      fromCache: false,
    };

    setCachedSearch(cacheKey, result);
    return result;
  };

  const promise = run().finally(() => {
    if (inFlightSearches.get(cacheKey) === promise) {
      inFlightSearches.delete(cacheKey);
    }
  });
  inFlightSearches.set(cacheKey, promise);
  return promise;
}

export async function fetchMoreListings(
  current: TradeSearchResult,
): Promise<TradeSearchResult> {
  const nextChunk = current.allIds.slice(
    current.fetchedCount,
    current.fetchedCount + 10,
  );
  if (nextChunk.length === 0) return current;

  const fetchRes = await invoke<{ result: RawFetchEntry[] }>("trade_fetch", {
    ids: nextChunk,
    queryId: current.queryId,
  });

  return {
    ...current,
    fetchedCount: current.fetchedCount + nextChunk.length,
    listings: [...current.listings, ...mapRawListings(fetchRes.result)],
    fromCache: false,
  };
}

export async function getRateLimitStatus(): Promise<RateLimitPolicyStatus[]> {
  return invoke<RateLimitPolicyStatus[]>("get_rate_limit_status");
}

const FALLBACK_BULK_TAGS: Record<string, string> = {
  "divine orb": "divine",
  "exalted orb": "exalted",
  "chaos orb": "chaos",
  "vaal orb": "vaal",
  "regal orb": "regal",
  "orb of alchemy": "alch",
  "orb of annulment": "annul",
  "orb of chance": "chance",
  "orb of augmentation": "aug",
  "orb of transmutation": "transmute",
  "mirror of kalandra": "mirror",
  "artificer's orb": "artificer",
  "gemcutter's prism": "gcp",
  "greater exalted orb": "greater-exalted-orb",
  "perfect exalted orb": "perfect-exalted-orb",
  "greater chaos orb": "greater-chaos-orb",
  "perfect chaos orb": "perfect-chaos-orb",
  "greater regal orb": "greater-regal-orb",
  "perfect regal orb": "perfect-regal-orb",
  "greater orb of transmutation": "greater-orb-of-transmutation",
  "perfect orb of transmutation": "perfect-orb-of-transmutation",
  "greater orb of augmentation": "greater-orb-of-augmentation",
  "perfect orb of augmentation": "perfect-orb-of-augmentation",
};

let dynamicBulkTags: Record<string, string> = {};

export function applyBulkTagOverrides(tags?: Record<string, string>): void {
  const next: Record<string, string> = {};
  if (tags) {
    for (const [k, v] of Object.entries(tags)) {
      const nk = k.trim().toLowerCase();
      const nv = typeof v === "string" ? v.trim() : "";
      if (nk && nv) next[nk] = nv;
    }
  }
  dynamicBulkTags = next;
}

export function resetBulkTagOverrides(): void {
  dynamicBulkTags = {};
}

/**
 * Resolves the official GGG Trade2 bulk exchange tag (e.g. "divine", "vaal", "soul-core-of-azcapa")
 * for stackable Currency / Fragment / Essence / Rune / Soul Core items using `/api/trade2/data/static`.
 */
export function resolveBulkTradeTag(
  item: ParsedItem,
  currencyMap?: Record<string, TradeStaticEntry>,
): string | null {
  const isStackableBulk =
    item.rarity === "Currency" ||
    (item.stackSize !== undefined &&
      item.rarity !== "Unique" &&
      item.rarity !== "Rare" &&
      item.rarity !== "Magic" &&
      item.rarity !== "Gem");

  if (!isStackableBulk) return null;

  const candidates = [item.baseType, item.name]
    .map((s) => s?.trim().toLowerCase())
    .filter((s): s is string => Boolean(s));

  if (currencyMap) {
    for (const key of candidates) {
      for (const entry of Object.values(currencyMap)) {
        if (
          entry?.id &&
          (entry.text?.trim().toLowerCase() === key ||
            entry.id.trim().toLowerCase() === key)
        ) {
          return entry.id;
        }
      }
    }
  }

  for (const key of candidates) {
    if (dynamicBulkTags[key]) return dynamicBulkTags[key];
    if (FALLBACK_BULK_TAGS[key]) return FALLBACK_BULK_TAGS[key];
  }
  return null;
}

/**
 * Builds an official Path of Exile 2 `/api/trade2/exchange/poe2/{league}` request payload.
 * Note: GGG's `/exchange` API only supports `online` or `any` status (not `securable`/`available`).
 */
export function buildBulkExchangePayload(
  wantTag: string,
  toggles: SearchFilterToggles,
  minStock?: number,
): Record<string, unknown> {
  const wantLower = wantTag.toLowerCase();
  let have: string[];
  if (toggles.currencyFilter !== "any") {
    if (toggles.currencyFilter === wantLower) {
      have = wantLower === "divine" ? ["exalted"] : ["divine"];
    } else {
      have = [toggles.currencyFilter];
    }
  } else if (wantLower === "divine") {
    have = ["exalted", "chaos"];
  } else if (wantLower === "exalted") {
    have = ["divine", "chaos"];
  } else {
    have = ["exalted", "divine"];
  }

  const query: Record<string, unknown> = {
    status: { option: toggles.onlineStatus === "any" ? "any" : "online" },
    have,
    want: [wantTag],
  };
  if (minStock !== undefined && minStock > 1) {
    query.minimum = minStock;
  }

  return {
    engine: "new",
    query,
    sort: { have: "asc" },
  };
}

interface RawBulkOffer {
  exchange?: { currency?: string; amount?: number };
  item?: { amount?: number; stock?: number };
}

interface RawBulkEntry {
  id?: string;
  listing?: {
    indexed?: string;
    account?: {
      name?: string;
      lastCharacterName?: string;
      online?: unknown;
    };
    offers?: RawBulkOffer[];
  };
}

interface RawBulkExchangeResponse {
  id?: string;
  total?: number;
  result?: Record<string, RawBulkEntry>;
}

/**
 * Parses a GGG `/api/trade2/exchange/poe2/{league}` response into a `TradeSearchResult`
 * populated with `mode: "bulk"` and sorted `bulkListings` (plus compatible `listings` entries).
 */
export function parseBulkExchangeResponse(
  raw: RawBulkExchangeResponse,
  league: string,
  wantTag: string,
  itemName: string,
): TradeSearchResult {
  const queryId = raw.id || "";
  const total = typeof raw.total === "number" ? raw.total : 0;
  const tradeUrl = queryId
    ? `https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`
    : `https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}`;

  const bulkListings: BulkExchangeListing[] = [];
  const entries = raw.result ? Object.values(raw.result) : [];

  for (const entry of entries) {
    const offer = entry?.listing?.offers?.[0];
    const exAmt = offer?.exchange?.amount;
    const itemAmt = offer?.item?.amount;
    const exCur = offer?.exchange?.currency;
    if (
      typeof exAmt !== "number" ||
      typeof itemAmt !== "number" ||
      exAmt <= 0 ||
      itemAmt <= 0 ||
      !exCur
    ) {
      continue;
    }
    const unitPrice = Math.round((exAmt / itemAmt) * 1000) / 1000;
    const stock =
      typeof offer?.item?.stock === "number" ? offer.item.stock : itemAmt;
    bulkListings.push({
      id: entry.id || `${exCur}-${exAmt}-${bulkListings.length}`,
      exchangeCurrency: exCur,
      exchangeAmount: exAmt,
      itemAmount: itemAmt,
      unitPrice,
      stock,
      accountName: entry.listing?.account?.name || "Unknown",
      characterName: entry.listing?.account?.lastCharacterName || "",
      isOnline: Boolean(entry.listing?.account?.online),
      indexedAt: entry.listing?.indexed || "",
    });
  }

  bulkListings.sort((a, b) => a.unitPrice - b.unitPrice);
  const topBulk = bulkListings.slice(0, 15);

  const compatListings: TradeListingItem[] = topBulk.map((b) => ({
    id: b.id,
    priceAmount:
      b.unitPrice >= 10
        ? Math.round(b.unitPrice * 10) / 10
        : Math.round(b.unitPrice * 100) / 100,
    priceCurrency: b.exchangeCurrency,
    priceType: "~b/o",
    accountName: b.accountName,
    characterName: b.characterName,
    isOnline: b.isOnline,
    indexedAt: b.indexedAt,
    corrupted: false,
    itemName,
    baseType: itemName,
    implicitMods: [],
    explicitMods: [],
    runeMods: [],
    enchantMods: [],
    fracturedMods: [],
    desecratedMods: [],
  }));

  return {
    queryId,
    total,
    allIds: topBulk.map((b) => b.id),
    fetchedCount: topBulk.length,
    listings: compatListings,
    tradeUrl,
    fromCache: false,
    mode: "bulk",
    bulkWantTag: wantTag,
    bulkListings: topBulk,
  };
}

export async function executeBulkExchangeSearch(
  league: string,
  item: ParsedItem,
  wantTag: string,
  toggles: SearchFilterToggles,
  bypassCache = false,
): Promise<TradeSearchResult> {
  const payload = buildBulkExchangePayload(wantTag, toggles);
  const cacheKey = `bulk::${league}::${JSON.stringify(payload)}`;

  if (!bypassCache) {
    const cached = getCachedSearch(cacheKey);
    if (cached) return cached;
    const active = inFlightSearches.get(cacheKey);
    if (active) return active;
  }

  const run = async (): Promise<TradeSearchResult> => {
    const raw = await invoke<RawBulkExchangeResponse>("trade_exchange", {
      league,
      query: payload,
    });
    const result = parseBulkExchangeResponse(
      raw,
      league,
      wantTag,
      item.baseType || item.name,
    );
    setCachedSearch(cacheKey, result);
    return result;
  };

  const promise = run().finally(() => {
    if (inFlightSearches.get(cacheKey) === promise) {
      inFlightSearches.delete(cacheKey);
    }
  });
  inFlightSearches.set(cacheKey, promise);
  return promise;
}

export interface PriceSummary {
  currency: string;
  min: number;
  median: number;
  sampleCount: number;
}

export function summarizeListings(
  listings: TradeListingItem[],
): PriceSummary | null {
  if (listings.length === 0) return null;

  // Group by most common currency in the top listings (ignore 0/invalid prices)
  const counts = new Map<string, number[]>();
  for (const l of listings) {
    if (!Number.isFinite(l.priceAmount) || l.priceAmount <= 0) continue;
    const cur = l.priceCurrency.toLowerCase();
    const arr = counts.get(cur) || [];
    arr.push(l.priceAmount);
    counts.set(cur, arr);
  }

  let bestCur = "";
  let bestPrices: number[] = [];
  for (const [cur, prices] of counts.entries()) {
    if (prices.length > bestPrices.length) {
      bestCur = cur;
      bestPrices = prices;
    }
  }

  if (bestPrices.length === 0) return null;
  bestPrices.sort((a, b) => a - b);
  const min = bestPrices[0];
  const median = bestPrices[Math.floor(bestPrices.length / 2)];

  return {
    currency: bestCur,
    min,
    median,
    sampleCount: bestPrices.length,
  };
}
