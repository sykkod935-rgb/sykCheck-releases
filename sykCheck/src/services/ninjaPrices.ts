import { invoke } from "@tauri-apps/api/core";
import type {
  NinjaPriceEntry,
  NinjaPriceSnapshot,
  ParsedItem,
} from "../types/poe2";

const NINJA_LS_PREFIX = "sykcheck_ninja_v1_";
const NINJA_TTL_MS = 30 * 60 * 1000; // 30 minutes

export const NINJA_CATEGORIES = [
  "Currency",
  "Fragments",
  "Essences",
  "SoulCores",
  "Runes",
  "Delirium",
  "Breach",
  "Ritual",
  "Expedition",
  "UncutGems",
] as const;

interface RawNinjaItemMeta {
  id?: string;
  name?: string;
  detailsId?: string;
  category?: string;
}

interface RawNinjaLine {
  id?: string;
  name?: string;
  detailsId?: string;
  primaryValue?: number;
  volumePrimaryValue?: number;
  sparkline?: {
    totalChange?: number;
  };
}

interface RawNinjaOverview {
  core?: {
    primary?: string;
    secondary?: string;
    rates?: Record<string, number>;
    items?: RawNinjaItemMeta[];
  };
  items?: RawNinjaItemMeta[];
  lines?: RawNinjaLine[];
}

export interface ParsedNinjaCategory {
  divineToExalted: number | null;
  divineToChaos: number | null;
  entries: NinjaPriceEntry[];
}

const memCache = new Map<string, NinjaPriceSnapshot>();

function roundPrice(val: number): number {
  if (!Number.isFinite(val)) return 0;
  if (val >= 100) return Math.round(val);
  if (val >= 10) return Math.round(val * 10) / 10;
  return Math.round(val * 100) / 100;
}

/**
 * Pure parser for poe.ninja PoE 2 `/api/economy/exchange/current/overview` responses.
 * Handles both `primary === "divine"` and `primary === "exalted"` reference currencies.
 */
export function parseNinjaOverviewPayload(
  category: string,
  raw: unknown,
  knownRates?: { divineToExalted?: number | null; divineToChaos?: number | null },
): ParsedNinjaCategory {
  if (!raw || typeof raw !== "object") {
    return {
      divineToExalted: knownRates?.divineToExalted ?? null,
      divineToChaos: knownRates?.divineToChaos ?? null,
      entries: [],
    };
  }

  const data = raw as RawNinjaOverview;
  const primary = (data.core?.primary || "divine").toLowerCase();
  const rates = data.core?.rates || {};

  let divToEx = knownRates?.divineToExalted ?? null;
  let divToChaos = knownRates?.divineToChaos ?? null;

  if (primary === "divine") {
    if (typeof rates.exalted === "number" && rates.exalted > 0) {
      divToEx = rates.exalted;
    }
    if (typeof rates.chaos === "number" && rates.chaos > 0) {
      divToChaos = rates.chaos;
    }
  } else if (primary === "exalted") {
    if (typeof rates.divine === "number" && rates.divine > 0) {
      divToEx = 1 / rates.divine;
    }
    if (
      divToEx &&
      typeof rates.chaos === "number" &&
      rates.chaos > 0
    ) {
      divToChaos = divToEx * rates.chaos;
    }
  }

  const metaById = new Map<string, RawNinjaItemMeta>();
  for (const list of [data.core?.items, data.items]) {
    if (!Array.isArray(list)) continue;
    for (const it of list) {
      if (it?.id) metaById.set(it.id, it);
    }
  }

  const lines = Array.isArray(data.lines) ? data.lines : [];

  // Fallback rate derivation from lines if core.rates omitted them
  if (divToEx === null && primary === "divine") {
    const exLine = lines.find(
      (l) =>
        l.id?.toLowerCase() === "exalted" ||
        l.name?.toLowerCase() === "exalted orb",
    );
    if (exLine?.primaryValue && exLine.primaryValue > 0) {
      divToEx = 1 / exLine.primaryValue;
    }
  }
  if (divToEx === null && primary === "exalted") {
    const divLine = lines.find(
      (l) =>
        l.id?.toLowerCase() === "divine" ||
        l.name?.toLowerCase() === "divine orb",
    );
    if (divLine?.primaryValue && divLine.primaryValue > 0) {
      divToEx = divLine.primaryValue;
    }
  }

  const entries: NinjaPriceEntry[] = [];
  for (const line of lines) {
    if (typeof line.primaryValue !== "number" || line.primaryValue <= 0) {
      continue;
    }
    const meta = line.id ? metaById.get(line.id) : undefined;
    const id = (line.id || meta?.id || "").trim();
    const name = (line.name || meta?.name || id).trim();
    if (!name) continue;

    let divineValue: number;
    let exaltedValue: number;
    if (primary === "divine") {
      divineValue = line.primaryValue;
      exaltedValue = divToEx ? line.primaryValue * divToEx : 0;
    } else if (primary === "exalted") {
      exaltedValue = line.primaryValue;
      divineValue = divToEx ? line.primaryValue / divToEx : 0;
    } else {
      divineValue = line.primaryValue;
      exaltedValue = divToEx ? line.primaryValue * divToEx : 0;
    }

    const chaosValue =
      divToChaos && divineValue > 0 ? divineValue * divToChaos : undefined;

    entries.push({
      id: id || name.toLowerCase().replace(/\s+/g, "-"),
      name,
      category,
      divineValue,
      exaltedValue,
      chaosValue,
      changePct:
        typeof line.sparkline?.totalChange === "number"
          ? Math.round(line.sparkline.totalChange * 10) / 10
          : undefined,
      volume:
        typeof line.volumePrimaryValue === "number"
          ? Math.round(line.volumePrimaryValue)
          : undefined,
      detailsId: line.detailsId || meta?.detailsId,
    });
  }

  // Ensure core primary currency itself (Divine Orb / Exalted Orb) is indexed
  if (category === "Currency") {
    if (divToEx && !entries.some((e) => e.id.toLowerCase() === "divine")) {
      entries.push({
        id: "divine",
        name: "Divine Orb",
        category: "Currency",
        divineValue: 1,
        exaltedValue: divToEx,
        chaosValue: divToChaos ?? undefined,
        detailsId: "divine-orb",
      });
    }
    if (divToEx && !entries.some((e) => e.id.toLowerCase() === "exalted")) {
      entries.push({
        id: "exalted",
        name: "Exalted Orb",
        category: "Currency",
        divineValue: 1 / divToEx,
        exaltedValue: 1,
        chaosValue: divToChaos ? divToChaos / divToEx : undefined,
        detailsId: "exalted-orb",
      });
    }
  }

  return {
    divineToExalted: divToEx ? roundPrice(divToEx) : null,
    divineToChaos: divToChaos ? roundPrice(divToChaos) : null,
    entries,
  };
}

function readLocalSnapshot(league: string): NinjaPriceSnapshot | null {
  try {
    const raw = localStorage.getItem(`${NINJA_LS_PREFIX}${league.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NinjaPriceSnapshot;
    if (
      !parsed ||
      parsed.league !== league ||
      Date.now() - parsed.loadedAt > NINJA_TTL_MS
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalSnapshot(snapshot: NinjaPriceSnapshot): void {
  try {
    localStorage.setItem(
      `${NINJA_LS_PREFIX}${snapshot.league.toLowerCase()}`,
      JSON.stringify(snapshot),
    );
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Loads poe.ninja PoE 2 exchange prices in the background with a 30-minute cache.
 * Zero GGG Trade API calls. Fails gracefully to null when offline or unavailable.
 */
export async function loadNinjaPriceSnapshot(
  league: string,
  force = false,
): Promise<NinjaPriceSnapshot | null> {
  const key = league.trim();
  if (!key) return null;

  if (!force) {
    const mem = memCache.get(key);
    if (mem && Date.now() - mem.loadedAt < NINJA_TTL_MS) {
      return mem;
    }
    const local = readLocalSnapshot(key);
    if (local) {
      memCache.set(key, local);
      return local;
    }
  }

  // Fetch Currency first so we always know Divine <-> Exalted conversion rate
  let divineToExalted: number | null = null;
  let divineToChaos: number | null = null;
  const byName: Record<string, NinjaPriceEntry> = {};
  const byId: Record<string, NinjaPriceEntry> = {};

  const indexEntries = (entries: NinjaPriceEntry[]) => {
    for (const entry of entries) {
      byName[entry.name.toLowerCase()] = entry;
      byId[entry.id.toLowerCase()] = entry;
    }
  };

  try {
    const curRaw = await invoke<unknown>("fetch_ninja_overview", {
      league: key,
      category: "Currency",
      force,
    });
    const curParsed = parseNinjaOverviewPayload("Currency", curRaw);
    divineToExalted = curParsed.divineToExalted;
    divineToChaos = curParsed.divineToChaos;
    indexEntries(curParsed.entries);
  } catch {
    // Continue gracefully — league may not be on poe.ninja yet or offline
  }

  // Fetch remaining stackable categories concurrently (best-effort)
  const restCategories = NINJA_CATEGORIES.filter((c) => c !== "Currency");
  const results = await Promise.allSettled(
    restCategories.map(async (category) => {
      const raw = await invoke<unknown>("fetch_ninja_overview", {
        league: key,
        category,
        force,
      });
      return parseNinjaOverviewPayload(category, raw, {
        divineToExalted,
        divineToChaos,
      });
    }),
  );

  for (const res of results) {
    if (res.status === "fulfilled") {
      if (divineToExalted === null && res.value.divineToExalted) {
        divineToExalted = res.value.divineToExalted;
      }
      if (divineToChaos === null && res.value.divineToChaos) {
        divineToChaos = res.value.divineToChaos;
      }
      indexEntries(res.value.entries);
    }
  }

  if (Object.keys(byName).length === 0 && divineToExalted === null) {
    return null;
  }

  const snapshot: NinjaPriceSnapshot = {
    league: key,
    loadedAt: Date.now(),
    divineToExalted,
    divineToChaos,
    byName,
    byId,
  };
  memCache.set(key, snapshot);
  writeLocalSnapshot(snapshot);
  return snapshot;
}

export function lookupNinjaPrice(
  item: ParsedItem,
  snapshot: NinjaPriceSnapshot | null,
): NinjaPriceEntry | null {
  if (!snapshot) return null;
  if (item.rarity === "Rare" || item.rarity === "Magic") return null;
  const candidates = [item.name, item.baseType]
    .map((s) => s?.trim().toLowerCase())
    .filter((s): s is string => Boolean(s));

  for (const key of candidates) {
    if (snapshot.byName[key]) return snapshot.byName[key];
    if (snapshot.byId[key]) return snapshot.byId[key];
    const slug = key.replace(/['’]/g, "").replace(/\s+/g, "-");
    if (snapshot.byId[slug]) return snapshot.byId[slug];
  }
  return null;
}

export interface FormattedPriceValue {
  amount: number;
  currency: "divine" | "exalted";
  label: string;
}

/**
 * Formats a Divine-denominated value into Divine (>= 0.9 div) or Exalted Orb (< 0.9 div).
 */
export function formatAutoCurrencyValue(
  divineValue: number,
  divineToExalted: number | null,
  preferExalted = false,
): FormattedPriceValue {
  if (
    !preferExalted &&
    (divineValue >= 0.9 || !divineToExalted || divineToExalted <= 0)
  ) {
    const amt = roundPrice(divineValue);
    return { amount: amt, currency: "divine", label: `${amt} div` };
  }
  const exAmt = roundPrice(divineValue * (divineToExalted ?? 1));
  return { amount: exAmt, currency: "exalted", label: `${exAmt} ex` };
}

/**
 * Computes total stack value (unit price × stackSize) for stackable currency/fragments.
 */
export function computeStackPriceValue(
  unitAmount: number,
  unitCurrency: string,
  stackSize: number,
  divineToExalted: number | null,
): FormattedPriceValue | null {
  if (!Number.isFinite(unitAmount) || unitAmount <= 0 || stackSize <= 1) {
    return null;
  }
  const total = unitAmount * stackSize;
  const cur = unitCurrency.toLowerCase();
  if (cur === "divine" || cur === "div") {
    const amt = roundPrice(total);
    return { amount: amt, currency: "divine", label: `${amt} div` };
  }
  if ((cur === "exalted" || cur === "ex") && divineToExalted && total >= divineToExalted) {
    const divAmt = roundPrice(total / divineToExalted);
    return { amount: divAmt, currency: "divine", label: `${divAmt} div` };
  }
  const amt = roundPrice(total);
  return { amount: amt, currency: "exalted", label: `${amt} ${cur === "chaos" ? "chaos" : "ex"}` };
}
