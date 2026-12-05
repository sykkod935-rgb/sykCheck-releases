import tabletRaw from "../data/tablet.en.json";
import { buildRarityRegex } from "./waystoneRegex";
import type { TabletCheckConfig, TabletKind } from "../types/poe2";

export type TabletModTag =
  | "default"
  | "breach"
  | "delirium"
  | "ritual"
  | "expedition"
  | "incursion"
  | "abyss"
  | "map_boss";

export interface TabletModToken {
  id: string;
  label: string;
  regex: string;
  prefix: boolean;
  tag: TabletModTag;
}

export interface RawTabletToken {
  id: number;
  regex: string;
  rawText: string;
  options?: {
    prefix?: boolean;
    tags?: string[];
  };
}

export interface TabletTagTheme {
  accent: string;
  tint: string;
  activeBg: string;
  border: string;
}

export const TABLET_TAG_THEME: Record<TabletModTag, TabletTagTheme> = {
  default: {
    accent: "#e8c87a",
    tint: "rgba(232, 200, 122, 0.10)",
    activeBg: "rgba(232, 200, 122, 0.24)",
    border: "rgba(232, 200, 122, 0.55)",
  },
  breach: {
    accent: "#c882ff",
    tint: "rgba(182, 92, 255, 0.12)",
    activeBg: "rgba(182, 92, 255, 0.28)",
    border: "rgba(200, 130, 255, 0.62)",
  },
  delirium: {
    accent: "#9cc8f0",
    tint: "rgba(130, 185, 235, 0.11)",
    activeBg: "rgba(130, 185, 235, 0.26)",
    border: "rgba(156, 200, 240, 0.58)",
  },
  ritual: {
    accent: "#ff6e76",
    tint: "rgba(235, 72, 82, 0.12)",
    activeBg: "rgba(235, 72, 82, 0.28)",
    border: "rgba(255, 110, 118, 0.64)",
  },
  expedition: {
    accent: "#52e6d8",
    tint: "rgba(62, 214, 200, 0.11)",
    activeBg: "rgba(62, 214, 200, 0.26)",
    border: "rgba(82, 230, 216, 0.60)",
  },
  abyss: {
    accent: "#64eb84",
    tint: "rgba(74, 220, 110, 0.11)",
    activeBg: "rgba(74, 220, 110, 0.26)",
    border: "rgba(100, 235, 132, 0.60)",
  },
  incursion: {
    accent: "#ff9b54",
    tint: "rgba(242, 130, 56, 0.12)",
    activeBg: "rgba(242, 130, 56, 0.28)",
    border: "rgba(255, 155, 84, 0.64)",
  },
  map_boss: {
    accent: "#f7b538",
    tint: "rgba(245, 168, 36, 0.12)",
    activeBg: "rgba(245, 168, 36, 0.28)",
    border: "rgba(247, 181, 56, 0.65)",
  },
};

export const TABLET_KINDS: Array<{
  id: TabletKind;
  label: string;
  regex: string;
  tag: TabletModTag;
}> = [
  { id: "irradiated", label: "Irradiated", regex: "rra", tag: "default" },
  { id: "ritual", label: "Ritual", regex: "tual", tag: "ritual" },
  { id: "delirium", label: "Delirium", regex: "liri", tag: "delirium" },
  { id: "breach", label: "Breach", regex: "eac", tag: "breach" },
  { id: "abyss", label: "Abyss", regex: "byss", tag: "abyss" },
  { id: "temple", label: "Temple", regex: "empl", tag: "incursion" },
  { id: "overseer", label: "Overseer", regex: "eer", tag: "map_boss" },
  { id: "expedition", label: "Expedition", regex: "xped", tag: "expedition" },
];

export const TABLET_TAG_GROUPS: Array<{ key: TabletModTag; label: string }> = [
  { key: "default", label: "Universal / Irradiated" },
  { key: "breach", label: "Breach" },
  { key: "delirium", label: "Delirium" },
  { key: "ritual", label: "Ritual" },
  { key: "expedition", label: "Expedition" },
  { key: "abyss", label: "Abyss" },
  { key: "incursion", label: "Temple / Vaal" },
  { key: "map_boss", label: "Overseer / Map Boss" },
];

function primaryTag(tags?: string[]): TabletModTag {
  const first = tags?.[0];
  if (
    first === "breach" ||
    first === "delirium" ||
    first === "ritual" ||
    first === "expedition" ||
    first === "incursion" ||
    first === "abyss" ||
    first === "map_boss"
  ) {
    return first;
  }
  return "default";
}

function mapRawTabletTokens(rawTokens: RawTabletToken[]): TabletModToken[] {
  return rawTokens
    .map((t) => ({
      id: String(t.id),
      label: t.rawText.replace(/\|/g, " / "),
      regex: t.regex,
      prefix: Boolean(t.options?.prefix),
      tag: primaryTag(t.options?.tags),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const BUNDLED_TABLET_MODS: TabletModToken[] = mapRawTabletTokens(
  tabletRaw.tokens as RawTabletToken[],
);

export const TABLET_MODS: TabletModToken[] = [...BUNDLED_TABLET_MODS];

export function resetTabletModsToBundled(): void {
  TABLET_MODS.splice(0, TABLET_MODS.length, ...BUNDLED_TABLET_MODS);
}

/**
 * Applies dynamic PoE 2 patch updates to `TABLET_MODS` in-place.
 * - If `tokens` is provided (non-empty), replaces the base list.
 * - If `extraTokens` is provided, merges by token `id` on top of the base list.
 */
export function applyTabletPatchTokens(opts?: {
  tokens?: RawTabletToken[];
  extraTokens?: RawTabletToken[];
}): void {
  const base =
    opts?.tokens && opts.tokens.length > 0
      ? mapRawTabletTokens(opts.tokens)
      : [...BUNDLED_TABLET_MODS];

  if (!opts?.extraTokens || opts.extraTokens.length === 0) {
    TABLET_MODS.splice(0, TABLET_MODS.length, ...base);
    return;
  }

  const byId = new Map<string, TabletModToken>();
  for (const m of base) byId.set(m.id, m);
  for (const m of mapRawTabletTokens(opts.extraTokens)) {
    byId.set(m.id, m);
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  TABLET_MODS.splice(0, TABLET_MODS.length, ...merged);
}

function buildTabletTypeRegex(selected: TabletKind[]): string {
  if (selected.length === 0 || selected.length === TABLET_KINDS.length) {
    return "";
  }
  const tokens = TABLET_KINDS.filter((k) => selected.includes(k.id)).map(
    (k) => k.regex,
  );
  if (tokens.length === 0) return "";
  if (tokens.length === 1) return `"${tokens[0]}"`;
  return `"(${tokens.join("|")})"`;
}

/**
 * Matches exact PoE2 Tablet uses: "8 uses remaining" -> "([8-9]|1[0-8]) us"
 */
function buildMinUsesRegex(minUsesStr: string): string {
  const t = parseInt(minUsesStr.trim(), 10);
  if (Number.isNaN(t) || t < 1 || t > 18) return "";
  if (t === 1) return "";
  const expr =
    t < 10
      ? `(${t === 9 ? "9" : `[${t}-9]`}|1[0-8])`
      : t === 18
        ? "18"
        : `1[${t % 10}-8]`;
  return `"${expr} us"`;
}

export function buildTabletStashQuery(cfg: TabletCheckConfig): string {
  const parts: string[] = [];

  const rarityPart = buildRarityRegex(cfg.rarity);
  if (rarityPart) parts.push(rarityPart);

  const typePart = buildTabletTypeRegex(cfg.tabletTypes);
  if (typePart) parts.push(typePart);

  const usesPart = buildMinUsesRegex(cfg.minUses);
  if (usesPart) parts.push(usesPart);

  const modRegexes = TABLET_MODS.filter((m) =>
    cfg.wantedModIds.includes(m.id),
  ).map((m) => m.regex);

  if (modRegexes.length > 0) {
    if (cfg.matchType === "all") {
      parts.push(...modRegexes.map((r) => `"${r}"`));
    } else {
      parts.push(`"${modRegexes.join("|")}"`);
    }
  }

  if (cfg.customQuery.trim()) {
    parts.push(cfg.customQuery.trim());
  }

  return parts.join(" ").trim();
}
