import { sanitizePoeCdnIconUrl } from "./urlSafety";
import {
  normalizeLooseKey,
  normalizeModLine,
  normalizeStatTemplate,
} from "./tradeData";
import type {
  ParsedMod,
  TradeListingItem,
  TradeStaticEntry,
} from "../types/poe2";

export type ListingSortKey =
  | "price"
  | "ilvl"
  | "quality"
  | "listed"
  | "dps"
  | "defense";

export type ListingSortDir = "asc" | "desc";

export function isRateLimitError(error: string | null): boolean {
  if (!error) return false;
  const lower = error.toLowerCase();
  return (
    lower.includes("429") ||
    lower.includes("rate limit") ||
    lower.includes("cooling down")
  );
}

export function getListingDefenseTotal(
  item: TradeListingItem,
): number | undefined {
  if (
    item.armour === undefined &&
    item.evasion === undefined &&
    item.energyShield === undefined
  ) {
    return undefined;
  }
  return (item.armour ?? 0) + (item.evasion ?? 0) + (item.energyShield ?? 0);
}

function getListingSortValue(
  item: TradeListingItem,
  key: Exclude<ListingSortKey, "price">,
): number | undefined {
  switch (key) {
    case "ilvl":
      return item.itemLevel;
    case "quality":
      return item.quality;
    case "dps":
      return item.dps;
    case "defense":
      return getListingDefenseTotal(item);
    case "listed": {
      const ts = Date.parse(item.indexedAt);
      return Number.isFinite(ts) ? ts : undefined;
    }
  }
}

/**
 * Pure client-side listing sorter (zero extra API calls).
 * - "price" preserves the Trade API's currency-normalized server order (asc) or reverses it (desc).
 * - Numeric/date columns always keep missing values at the bottom and break ties by original order.
 */
export function sortListings(
  listings: TradeListingItem[],
  key: ListingSortKey,
  dir: ListingSortDir,
): TradeListingItem[] {
  if (listings.length <= 1) return listings.slice();
  if (key === "price") {
    return dir === "asc" ? listings.slice() : listings.slice().reverse();
  }
  const indexed = listings.map((item, idx) => ({
    item,
    idx,
    val: getListingSortValue(item, key),
  }));
  indexed.sort((a, b) => {
    const aMissing = a.val === undefined || !Number.isFinite(a.val);
    const bMissing = b.val === undefined || !Number.isFinite(b.val);
    if (aMissing && bMissing) return a.idx - b.idx;
    if (aMissing) return 1;
    if (bMissing) return -1;
    const diff = dir === "asc" ? a.val! - b.val! : b.val! - a.val!;
    return diff !== 0 ? diff : a.idx - b.idx;
  });
  return indexed.map((entry) => entry.item);
}

export type HighlightBucket =
  | "implicit"
  | "enchant"
  | "rune"
  | "fractured"
  | "explicit"
  | "desecrated"
  | "crafted"
  | "mutated"
  | "sanctified";

interface BucketMatcher {
  statIds: Set<string>;
  statSuffixes: Set<string>;
  normKeys: Set<string>;
  looseKeys: Set<string>;
  exactTexts: Set<string>;
}

export type SearchedModMatcher = Partial<Record<HighlightBucket, BucketMatcher>>;

function extractStatSuffix(statId?: string): string {
  if (!statId) return "";
  const dot = statId.indexOf(".");
  const tail = dot >= 0 ? statId.slice(dot + 1) : statId;
  return tail.split("|")[0];
}

function toTargetBuckets(mod: ParsedMod): HighlightBucket[] {
  const id = mod.statId ?? "";
  if (mod.modType === "rune" || id.startsWith("rune.")) return ["rune"];
  if (mod.modType === "enchant" || id.startsWith("enchant.")) return ["enchant"];
  if (
    mod.modType === "implicit" ||
    mod.modType === "skill" ||
    id.startsWith("implicit.") ||
    id.startsWith("skill.")
  ) {
    return ["implicit"];
  }
  if (
    mod.isFractured ||
    mod.modType === "fractured" ||
    id.startsWith("fractured.")
  ) {
    return ["fractured"];
  }
  // Explicit / Crafted / Desecrated affix searches can match explicit, crafted,
  // desecrated, or fractured lines on Trade2 listings, while NEVER crossing into
  // rune / enchant / implicit lines (except "Can have # additional Crafted Modifier(s)",
  // which PoE2 Trade API returns under runeMods).
  const buckets: HighlightBucket[] = [
    "explicit",
    "crafted",
    "desecrated",
    "fractured",
    "mutated",
    "sanctified",
  ];
  if (/\bcrafted modifier/i.test(mod.cleanText)) {
    buckets.push("rune");
  }
  return buckets;
}

function getOrCreateBucket(
  matcher: SearchedModMatcher,
  bucket: HighlightBucket,
): BucketMatcher {
  let b = matcher[bucket];
  if (!b) {
    b = {
      statIds: new Set(),
      statSuffixes: new Set(),
      normKeys: new Set(),
      looseKeys: new Set(),
      exactTexts: new Set(),
    };
    matcher[bucket] = b;
  }
  return b;
}

export function buildSearchedModMatcher(mods?: ParsedMod[]): SearchedModMatcher {
  const matcher: SearchedModMatcher = {};
  if (!mods) return matcher;

  for (const m of mods) {
    if (!m.enabled || m.modType === "pseudo") continue;
    const targets = toTargetBuckets(m);
    const exact = normalizeStatTemplate(m.cleanText);
    const isOptionOrVariant = m.optionId !== undefined || m.isVariant;
    const normClean = isOptionOrVariant ? "" : normalizeModLine(m.cleanText);
    const looseClean = normClean ? normalizeLooseKey(normClean) : "";
    const normLabel =
      !isOptionOrVariant && m.statLabel
        ? normalizeStatTemplate(m.statLabel)
        : "";
    const looseLabel = normLabel ? normalizeLooseKey(normLabel) : "";
    const statSuffix = !isOptionOrVariant
      ? extractStatSuffix(m.statId ?? undefined)
      : "";

    for (const target of targets) {
      const bucket = getOrCreateBucket(matcher, target);
      if (exact) bucket.exactTexts.add(exact);
      if (isOptionOrVariant) continue;
      if (m.statId) bucket.statIds.add(m.statId);
      if (statSuffix) bucket.statSuffixes.add(statSuffix);
      if (normClean) bucket.normKeys.add(normClean);
      if (looseClean) bucket.looseKeys.add(looseClean);
      if (normLabel) bucket.normKeys.add(normLabel);
      if (looseLabel) bucket.looseKeys.add(looseLabel);
    }
  }
  return matcher;
}

export function isModMatchedBySearch(
  matcher: SearchedModMatcher,
  kind: HighlightBucket,
  text: string,
  statId?: string,
): boolean {
  const bucket = matcher[kind];
  if (!bucket) return false;
  if (statId) {
    if (bucket.statIds.has(statId)) return true;
    const suffix = extractStatSuffix(statId);
    if (suffix && bucket.statSuffixes.has(suffix)) return true;
  }
  const exact = normalizeStatTemplate(text);
  if (exact && bucket.exactTexts.has(exact)) {
    return true;
  }
  const norm = normalizeModLine(text);
  if (norm && bucket.normKeys.has(norm)) {
    return true;
  }
  const loose = norm ? normalizeLooseKey(norm) : "";
  return Boolean(loose && bucket.looseKeys.has(loose));
}

const CURRENCY_META: Record<
  string,
  { label: string; full: string; cls: string }
> = {
  divine: { label: "div", full: "Divine Orb", cls: "cur-divine" },
  "divine-orb": { label: "div", full: "Divine Orb", cls: "cur-divine" },
  exalted: { label: "ex", full: "Exalted Orb", cls: "cur-exalted" },
  "exalted-orb": { label: "ex", full: "Exalted Orb", cls: "cur-exalted" },
  "greater-exalted-orb": {
    label: "G. ex",
    full: "Greater Exalted Orb",
    cls: "cur-exalted",
  },
  "perfect-exalted-orb": {
    label: "P. ex",
    full: "Perfect Exalted Orb",
    cls: "cur-exalted",
  },
  chaos: { label: "chaos", full: "Chaos Orb", cls: "cur-chaos" },
  "chaos-orb": { label: "chaos", full: "Chaos Orb", cls: "cur-chaos" },
  "greater-chaos-orb": {
    label: "G. chaos",
    full: "Greater Chaos Orb",
    cls: "cur-chaos",
  },
  "perfect-chaos-orb": {
    label: "P. chaos",
    full: "Perfect Chaos Orb",
    cls: "cur-chaos",
  },
  mirror: { label: "mir", full: "Mirror of Kalandra", cls: "cur-mirror" },
  "mirror-of-kalandra": {
    label: "mir",
    full: "Mirror of Kalandra",
    cls: "cur-mirror",
  },
  alch: { label: "alch", full: "Orb of Alchemy", cls: "cur-other" },
  regal: { label: "regal", full: "Regal Orb", cls: "cur-other" },
  "greater-regal-orb": {
    label: "G. regal",
    full: "Greater Regal Orb",
    cls: "cur-other",
  },
  "perfect-regal-orb": {
    label: "P. regal",
    full: "Perfect Regal Orb",
    cls: "cur-other",
  },
  vaal: { label: "vaal", full: "Vaal Orb", cls: "cur-other" },
  annul: { label: "annul", full: "Orb of Annulment", cls: "cur-other" },
  "orb-of-annulment": {
    label: "annul",
    full: "Orb of Annulment",
    cls: "cur-other",
  },
  chance: { label: "chance", full: "Orb of Chance", cls: "cur-other" },
  artificer: { label: "artif", full: "Artificer's Orb", cls: "cur-other" },
  gcp: { label: "gcp", full: "Gemcutter's Prism", cls: "cur-other" },
  aug: { label: "aug", full: "Orb of Augmentation", cls: "cur-other" },
  "greater-orb-of-augmentation": {
    label: "G. aug",
    full: "Greater Orb of Augmentation",
    cls: "cur-other",
  },
  "perfect-orb-of-augmentation": {
    label: "P. aug",
    full: "Perfect Orb of Augmentation",
    cls: "cur-other",
  },
  transmute: { label: "trans", full: "Orb of Transmutation", cls: "cur-other" },
  "greater-orb-of-transmutation": {
    label: "G. trans",
    full: "Greater Orb of Transmutation",
    cls: "cur-other",
  },
  "perfect-orb-of-transmutation": {
    label: "P. trans",
    full: "Perfect Orb of Transmutation",
    cls: "cur-other",
  },
};

export function formatCurrency(cur: string) {
  const key = cur.toLowerCase();
  return CURRENCY_META[key] || { label: cur, full: cur, cls: "cur-other" };
}

export function getCurrencyIconUrl(
  curId: string,
  currencyMap?: Record<string, TradeStaticEntry>,
): string | undefined {
  const entry = currencyMap?.[curId] || currencyMap?.[curId.toLowerCase()];
  return sanitizePoeCdnIconUrl(entry?.image);
}

export function frameClass(frameType?: number): string {
  switch (frameType) {
    case 1:
      return "rarity-magic";
    case 2:
      return "rarity-rare";
    case 3:
      return "rarity-unique";
    case 4:
      return "rarity-gem";
    case 5:
      return "rarity-currency";
    case 12:
      return "rarity-magic header-runeforged";
    case 13:
      return "rarity-rare header-runeforged";
    case 14:
      return "rarity-unique header-runeforged";
    default:
      return "rarity-normal";
  }
}

export type EstimateReliability =
  | "Very High"
  | "High"
  | "Moderate"
  | "Low"
  | "Very Low";

export interface ListingEstimateStats {
  currency: string;
  estimate: number;
  min: number;
  max: number;
  sampleCount: number;
  reliability: EstimateReliability;
  reliabilityClass: string;
}

export interface CollapsedTradeListing extends TradeListingItem {
  collapsedCount?: number;
}

/**
 * Collapses duplicate listings posted by the same accountName (anti price-fixer protection),
 * keeping the first (cheapest in current sort) entry per seller and recording `collapsedCount`.
 */
export function collapseListingsByAccount(
  listings: TradeListingItem[],
): CollapsedTradeListing[] {
  if (listings.length <= 1) return listings.slice();
  const out: CollapsedTradeListing[] = [];
  const indexByAccount = new Map<string, number>();

  for (const entry of listings) {
    const acct = entry.accountName?.trim().toLowerCase();
    if (!acct) {
      out.push({ ...entry });
      continue;
    }
    const existingIdx = indexByAccount.get(acct);
    if (existingIdx === undefined) {
      indexByAccount.set(acct, out.length);
      out.push({ ...entry, collapsedCount: 1 });
    } else {
      out[existingIdx].collapsedCount =
        (out[existingIdx].collapsedCount ?? 1) + 1;
    }
  }
  return out;
}

/**
 * Computes Estimated Value (median), Range (min–max), and Reliability from
 * fetched listings in the dominant currency (zero extra API calls).
 * Deduplicates by seller account when >= 2 distinct sellers exist so a single
 * price-fixer posting multiple cheap listings cannot skew the median estimate.
 */
export function computeListingEstimateStats(
  listings: TradeListingItem[],
): ListingEstimateStats | null {
  if (listings.length === 0) return null;

  const uniqueSellers = new Set(
    listings
      .map((l) => l.accountName?.trim().toLowerCase())
      .filter((a): a is string => Boolean(a)),
  );
  const effectiveListings =
    uniqueSellers.size >= 2 ? collapseListingsByAccount(listings) : listings;

  const buckets = new Map<string, number[]>();
  for (const item of effectiveListings) {
    const cur = (item.priceCurrency || "exalted").toLowerCase();
    const list = buckets.get(cur) ?? [];
    list.push(item.priceAmount);
    buckets.set(cur, list);
  }

  let dominantCurrency = "exalted";
  let values: number[] = [];
  for (const [cur, nums] of buckets.entries()) {
    if (nums.length > values.length) {
      dominantCurrency = cur;
      values = nums;
    }
  }
  if (values.length === 0) return null;

  const sorted = values.slice().sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const midIdx = Math.floor(sorted.length / 2);
  const estimate =
    sorted.length % 2 === 1
      ? sorted[midIdx]
      : Math.round(((sorted[midIdx - 1] + sorted[midIdx]) / 2) * 100) / 100;

  const spreadRatio = estimate > 0 ? (max - min) / estimate : 10;

  let reliability: EstimateReliability;
  let reliabilityClass: string;
  if (sorted.length < 3) {
    reliability = spreadRatio <= 0.2 && sorted.length === 2 ? "Low" : "Very Low";
    reliabilityClass = reliability === "Low" ? "rel-low" : "rel-vlow";
  } else if (sorted.length >= 6 && spreadRatio <= 0.3) {
    reliability = "Very High";
    reliabilityClass = "rel-vhigh";
  } else if (sorted.length >= 4 && spreadRatio <= 0.65) {
    reliability = "High";
    reliabilityClass = "rel-high";
  } else if (spreadRatio <= 1.35) {
    reliability = "Moderate";
    reliabilityClass = "rel-mod";
  } else if (spreadRatio <= 2.6) {
    reliability = "Low";
    reliabilityClass = "rel-low";
  } else {
    reliability = "Very Low";
    reliabilityClass = "rel-vlow";
  }

  return {
    currency: dominantCurrency,
    estimate,
    min,
    max,
    sampleCount: sorted.length,
    reliability,
    reliabilityClass,
  };
}

export function formatTimeAgo(isoDate: string): string {
  if (!isoDate) return "";
  const ms = Date.now() - new Date(isoDate).getTime();
  if (Number.isNaN(ms) || ms < 0) return "now";
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}
