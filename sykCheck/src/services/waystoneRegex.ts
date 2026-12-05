import waystoneRaw from "../data/waystone.en.json";
import type { MapCheckConfig, RarityFlags } from "../types/poe2";

export interface WaystoneModToken {
  id: string;
  label: string;
  regex: string;
  prefix: boolean;
  modName?: string;
}

export interface RawWaystoneToken {
  id: number;
  regex: string;
  rawText: string;
  options?: {
    name?: string;
    prefix?: boolean;
    tags?: string[];
  };
}

function mapRawWaystoneTokens(rawTokens: RawWaystoneToken[]): WaystoneModToken[] {
  return rawTokens
    .map((t) => ({
      id: String(t.id),
      label: t.rawText.replace(/\|/g, " / "),
      regex: t.regex,
      prefix: Boolean(t.options?.prefix),
      modName: t.options?.name,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const BUNDLED_WAYSTONE_MODS: WaystoneModToken[] = mapRawWaystoneTokens(
  waystoneRaw.tokens as RawWaystoneToken[],
);

export const WAYSTONE_MODS: WaystoneModToken[] = [...BUNDLED_WAYSTONE_MODS];

export function resetWaystoneModsToBundled(): void {
  WAYSTONE_MODS.splice(0, WAYSTONE_MODS.length, ...BUNDLED_WAYSTONE_MODS);
}

/**
 * Applies dynamic PoE 2 patch updates to `WAYSTONE_MODS` in-place.
 * - If `tokens` is provided (non-empty), replaces the base list.
 * - If `extraTokens` is provided, merges by token `id` on top of the base list.
 */
export function applyWaystonePatchTokens(opts?: {
  tokens?: RawWaystoneToken[];
  extraTokens?: RawWaystoneToken[];
}): void {
  const base =
    opts?.tokens && opts.tokens.length > 0
      ? mapRawWaystoneTokens(opts.tokens)
      : [...BUNDLED_WAYSTONE_MODS];

  if (!opts?.extraTokens || opts.extraTokens.length === 0) {
    WAYSTONE_MODS.splice(0, WAYSTONE_MODS.length, ...base);
    return;
  }

  const byId = new Map<string, WaystoneModToken>();
  for (const m of base) byId.set(m.id, m);
  for (const m of mapRawWaystoneTokens(opts.extraTokens)) {
    byId.set(m.id, m);
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  WAYSTONE_MODS.splice(0, WAYSTONE_MODS.length, ...merged);
}

export function buildRarityRegex(r: RarityFlags): string {
  if ((r.normal && r.magic && r.rare) || (!r.normal && !r.magic && !r.rare)) {
    return "";
  }
  const letters = [
    r.normal ? "n" : "",
    r.magic ? "m" : "",
    r.rare ? "r" : "",
  ].filter(Boolean);
  if (letters.length === 1) return `"y: ${letters[0]}"`;
  return `"y: (${letters.join("|")})"`;
}

function digitGe(d: number): string {
  return d >= 9 ? "9" : `[${d}-9]`;
}

/**
 * Generates exact compact PoE2 regex matching integers >= val (1..999+).
 */
function buildMinPercentRegex(raw: string): string {
  const num = parseInt(raw.trim(), 10);
  if (Number.isNaN(num) || num <= 0) return "";
  if (num >= 1000) return "\\d{4,}";

  if (num >= 100) {
    const h = Math.floor(num / 100);
    const t = Math.floor((num % 100) / 10);
    const u = num % 10;
    if (t === 0 && u === 0) return `${digitGe(h)}\\d\\d`;
    const branches: string[] = [];
    if (u === 0) {
      branches.push(`${h}${digitGe(t)}\\d`);
    } else {
      branches.push(`${h}${t}${digitGe(u)}`);
      if (t < 9) branches.push(`${h}${digitGe(t + 1)}\\d`);
    }
    if (h < 9) branches.push(`${digitGe(h + 1)}\\d\\d`);
    return branches.length === 1 ? branches[0] : `(${branches.join("|")})`;
  }

  if (num >= 10) {
    const t = Math.floor(num / 10);
    const u = num % 10;
    const branches: string[] = [];
    if (u === 0) {
      branches.push(`${digitGe(t)}\\d`);
    } else {
      branches.push(`${t}${digitGe(u)}`);
      if (t < 9) branches.push(`${digitGe(t + 1)}\\d`);
    }
    branches.push("\\d{3}");
    return `(${branches.join("|")})`;
  }

  return `(${digitGe(num)}|\\d{2,})`;
}

function rangeInts(start: number, endExclusive: number): number[] {
  if (endExclusive <= start) return [];
  const out: number[] = [];
  for (let i = start; i < endExclusive; i++) out.push(i);
  return out;
}

/**
 * Matches exact PoE2 Waystone naming: "Waystone (Tier 15)" -> "er 1[56]\)"
 * Supports all tier ranges 1-16 cleanly, e.g. T1-5 -> "er [1-5]\)", T8-15 -> "er ([89]|1[0-5])\)".
 */
function buildTierRegex(minStr: string, maxStr: string): string {
  const minVal = minStr.trim() === "" ? 0 : parseInt(minStr, 10);
  const maxVal = maxStr.trim() === "" ? 0 : parseInt(maxStr, 10);
  if (Number.isNaN(minVal) || Number.isNaN(maxVal)) return "";
  if (minVal === 0 && maxVal === 0) return "";
  if (maxVal !== 0 && minVal > maxVal) return "";

  const lo = Math.max(1, minVal || 1);
  const hi = Math.min(16, maxVal || 16);
  if (lo <= 1 && hi >= 16) return "";

  const ones = rangeInts(lo, Math.min(10, hi + 1));
  const teens = rangeInts(Math.max(10, lo), hi + 1);

  const onesStr =
    ones.length === 0
      ? ""
      : ones.length === 1
        ? `${ones[0]}`
        : ones.length > 2
          ? `[${ones[0]}-${ones[ones.length - 1]}]`
          : `[${ones.join("")}]`;

  const teensStr =
    teens.length === 0
      ? ""
      : teens.length === 1
        ? `${teens[0]}`
        : teens.length > 2
          ? `1[${teens[0] % 10}-${teens[teens.length - 1] % 10}]`
          : `1[${teens.map((n) => n % 10).join("")}]`;

  if (onesStr && teensStr) {
    return `"er (${onesStr}|${teensStr})\\)"`;
  }
  const single = onesStr || teensStr;
  return single ? `"er ${single}\\)"` : "";
}

/**
 * Matches exact PoE2 Waystone revives: "Revives Available: 0" -> "le: 0"
 */
function buildRevivesRegex(minStr: string, maxStr: string): string {
  const minVal = minStr.trim() === "" ? 0 : parseInt(minStr, 10);
  const maxVal = maxStr.trim() === "" ? 6 : parseInt(maxStr, 10);
  if (Number.isNaN(minVal) || Number.isNaN(maxVal)) return "";
  if (minVal > maxVal || minVal < 0 || maxVal < 0) return "";
  if (minVal <= 0 && maxVal >= 6) return "";

  const lo = Math.max(0, minVal);
  const hi = Math.min(6, maxVal);
  const vals = rangeInts(lo, hi + 1);
  if (vals.length === 0) return "";
  const expr =
    vals.length === 1
      ? `${vals[0]}`
      : vals.length > 2
        ? `[${vals[0]}-${vals[vals.length - 1]}]`
        : `[${vals.join("")}]`;
  return `"le: ${expr}"`;
}

export function buildWaystoneRegex(cfg: MapCheckConfig): string {
  const parts: string[] = [];

  const rarityPart = buildRarityRegex(cfg.rarity);
  if (rarityPart) parts.push(rarityPart);

  const tierPart = buildTierRegex(cfg.minTier, cfg.maxTier);
  if (tierPart) parts.push(tierPart);

  const revPart = buildRevivesRegex(cfg.minRevives, cfg.maxRevives);
  if (revPart) parts.push(revPart);

  const wantedRegexes = WAYSTONE_MODS.filter((m) =>
    cfg.wantedModIds.includes(m.id),
  ).map((m) => m.regex);
  if (wantedRegexes.length > 0) {
    if (cfg.wantedMatchType === "all") {
      parts.push(...wantedRegexes.map((r) => `"${r}"`));
    } else {
      parts.push(`"${wantedRegexes.join("|")}"`);
    }
  }

  const avoidRegexes = WAYSTONE_MODS.filter((m) =>
    cfg.avoidModIds.includes(m.id),
  ).map((m) => m.regex);
  if (avoidRegexes.length > 0) {
    parts.push(`!"${avoidRegexes.join("|")}"`);
  }

  if (cfg.delirious) parts.push("delir");
  if (cfg.corrupted === "yes") parts.push("corr");
  else if (cfg.corrupted === "no") parts.push("!corr");

  const yieldFields: Array<[string, string]> = [
    ["m rar.*", cfg.itemRarity],
    ["p c.*", cfg.waystoneDropChance],
    ["r ef.*", cfg.monsterEffectiveness],
    ["r rar.*", cfg.monsterRarity],
    ["k s.*", cfg.packSize],
  ];
  for (const [prefix, val] of yieldFields) {
    const numRx = buildMinPercentRegex(val);
    if (numRx) parts.push(`"${prefix}${numRx}%"`);
  }

  if (cfg.customRegex.trim()) {
    parts.push(cfg.customRegex.trim());
  }

  return parts.join(" ").trim();
}
