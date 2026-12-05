import { invoke } from "@tauri-apps/api/core";
import { sanitizePoeCdnIconUrl } from "./urlSafety";
import type {
  ModType,
  TradeLeague,
  TradeMetadata,
  TradeStatEntry,
  TradeStatGroup,
  TradeStaticEntry,
} from "../types/poe2";

const CACHE_KEY = "poe2_overlay_trade_metadata_v3";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (aligned with Rust app_cache_dir TTL)

function toFullCdnUrl(image: string): string | undefined {
  return sanitizePoeCdnIconUrl(image);
}

export interface StatLookupMatch {
  statId: string;
  label: string;
  type: string;
  optionId?: number | string;
  optionOnly?: boolean;
  inverted?: boolean;
}

interface IndexedStat {
  entry: TradeStatEntry;
  optionId?: number | string;
  optionOnly?: boolean;
  isMultiLine?: boolean;
}

const PLURAL_TO_SINGULAR: Array<[RegExp, string]> = [
  [/\bslots\b/g, "slot"],
  [/\bsockets\b/g, "socket"],
  [/\barrows\b/g, "arrow"],
  [/\bprojectiles\b/g, "projectile"],
  [/\btargets\b/g, "target"],
  [/\btimes\b/g, "time"],
  [/\bcurses\b/g, "curse"],
  [/\bcharges\b/g, "charge"],
  [/\bseconds\b/g, "second"],
  [/\bmetres\b/g, "metre"],
  [/\bmeters\b/g, "meter"],
  [/\bstacks\b/g, "stack"],
  [/\bskills\b/g, "skill"],
  [/\bgems\b/g, "gem"],
  [/\btotems\b/g, "totem"],
  [/\bminions\b/g, "minion"],
  [/\benemies\b/g, "enemy"],
  [/\ballies\b/g, "ally"],
  [/\bstages\b/g, "stage"],
  [/\bhits\b/g, "hit"],
  [/\bchains\b/g, "chain"],
  [/\bsplits\b/g, "split"],
  [/\blevels\b/g, "level"],
  [/\bcharms\b/g, "charm"],
  [/\bflasks\b/g, "flask"],
  [/\brunes\b/g, "rune"],
  [/\bjewels\b/g, "jewel"],
  [/\bpassives\b/g, "passive"],
  [/\bnotables\b/g, "notable"],
  [/\bnodes\b/g, "node"],
  [/\brings\b/g, "ring"],
  [/\buses\b/g, "use"],
  [/\bailments\b/g, "ailment"],
  [/\bdebuffs\b/g, "debuff"],
  [/\bbuffs\b/g, "buff"],
  [/\bbolts\b/g, "bolt"],
  [/\bgrenades\b/g, "grenade"],
  [/\bspears\b/g, "spear"],
  [/\bcompanions\b/g, "companion"],
  [/\bspirits\b/g, "spirit"],
  [/\bmodifiers\b/g, "modifier"],
  [/\bstats\b/g, "stat"],
  [/\bbonuses\b/g, "bonus"],
  [/\beffects\b/g, "effect"],
  [/\bvalues\b/g, "value"],
  [/\bprefixes\b/g, "prefix"],
  [/\bsuffixes\b/g, "suffix"],
  [/\benchantments\b/g, "enchantment"],
];

const POLARITY_SWAPS: Array<[RegExp, string]> = [
  [/\breduced\b/g, "increased"],
  [/\bincreased\b/g, "reduced"],
  [/\bdecreased\b/g, "increased"],
  [/\bless\b/g, "more"],
  [/\bmore\b/g, "less"],
  [/\bslower\b/g, "faster"],
  [/\bfaster\b/g, "slower"],
  [/\bshorter\b/g, "longer"],
  [/\blonger\b/g, "shorter"],
  [/\blower\b/g, "higher"],
  [/\bhigher\b/g, "lower"],
  [/\bloses\b/g, "gains"],
  [/\blose\b/g, "gain"],
];

function normalizePunctuation(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00A0/g, " ");
}

export function normalizeLooseKey(key: string): string {
  let out = key
    .replace(/\([^)]*\)/g, " ")
    .replace(/#\s*%/g, "#%")
    .replace(/\b(?:a|an)\s+(additional|extra)\b/g, "# $1")
    .replace(/\.+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  for (const [re, rep] of PLURAL_TO_SINGULAR) {
    out = out.replace(re, rep);
  }
  return out;
}

function replaceNthHash(template: string, indexFromZero: number, value: string): string {
  let seen = 0;
  return template.replace(/#/g, (m) => (seen++ === indexFromZero ? value : m));
}

function pushMap(map: Map<string, IndexedStat[]>, key: string, item: IndexedStat) {
  if (!key) return;
  const arr = map.get(key);
  if (arr) {
    arr.push(item);
  } else {
    map.set(key, [item]);
  }
}

export class StatIndex {
  private byTemplate = new Map<string, IndexedStat[]>();
  private byLiteralOption = new Map<string, IndexedStat[]>();
  private byLooseTemplate = new Map<string, IndexedStat[]>();
  private multiLineExactKeys = new Set<string>();
  private multiLineLooseKeys = new Set<string>();

  constructor(groups: TradeStatGroup[]) {
    for (const group of groups) {
      for (const entry of group.entries) {
        const isMultiLine = entry.text.includes("\n");
        const key = normalizeStatTemplate(entry.text);
        if (!key) continue;

        const baseItem: IndexedStat = { entry, isMultiLine };
        pushMap(this.byTemplate, key, baseItem);
        const looseKey = normalizeLooseKey(key);
        pushMap(this.byLooseTemplate, looseKey, baseItem);

        if (isMultiLine) {
          this.multiLineExactKeys.add(key);
          this.multiLineLooseKeys.add(looseKey);
        }

        // Index GGG option-based stats (e.g. Megalomaniac "Allocates #",
        // Controlled Metamorphosis "Only affects Passives in # Ring",
        // Prism of Belief "+# to Level of all # Skills", From Nothing,
        // Against the Darkness, Heroic Tragedy, Anointed Amulets)
        const options = entry.option?.options;
        if (options && options.length > 0) {
          const hashMatches = key.match(/#/g);
          const hashCount = hashMatches ? hashMatches.length : 0;
          if (hashCount > 0) {
            const optionOnly = hashCount === 1;
            const targetHashIdx = hashCount - 1;
            for (const opt of options) {
              if (!opt.text) continue;
              const optIsMultiLine = isMultiLine || opt.text.includes("\n");
              const optLiteral = normalizeStatTemplate(opt.text);
              const optNormalized = normalizeModLine(opt.text);
              if (!optLiteral) continue;

              const item: IndexedStat = {
                entry,
                optionId: opt.id,
                optionOnly,
                isMultiLine: optIsMultiLine,
              };

              const literalFilled = replaceNthHash(key, targetHashIdx, optLiteral)
                .replace(/\s+/g, " ")
                .trim();
              const hashFilled = replaceNthHash(key, targetHashIdx, optNormalized)
                .replace(/\s+/g, " ")
                .trim();

              if (optionOnly) {
                pushMap(this.byLiteralOption, literalFilled, item);
              }
              pushMap(this.byTemplate, hashFilled, item);
              const looseFilled = normalizeLooseKey(hashFilled);
              pushMap(this.byLooseTemplate, looseFilled, item);

              if (optIsMultiLine) {
                this.multiLineExactKeys.add(hashFilled);
                this.multiLineLooseKeys.add(looseFilled);
              }
            }
          }
        }
      }
    }
  }

  match(cleanLine: string, preferredType: ModType): StatLookupMatch | null {
    const all = this.matchAll(cleanLine, preferredType);
    return all.length > 0 ? all[0] : null;
  }

  /**
   * Matches a joined multi-line modifier ONLY if it hits a known multi-line
   * template from /api/trade2/data/stats (exact or loose).
   */
  matchMultiLine(joinedLine: string, preferredType: ModType): StatLookupMatch[] {
    const key = normalizeModLine(joinedLine);
    const looseKey = normalizeLooseKey(key);
    if (
      !this.multiLineExactKeys.has(key) &&
      !this.multiLineLooseKeys.has(looseKey)
    ) {
      return [];
    }
    return this.matchAll(joinedLine, preferredType);
  }

  /**
   * Returns ALL matching Trade2 stat entries for a mod line (including Legacy vs Current variants
   * when GGG's /data/stats exposes multiple stat IDs for the same or legacy-tagged wording).
   */
  matchAll(cleanLine: string, preferredType: ModType): StatLookupMatch[] {
    const literalKey = normalizeStatTemplate(cleanLine);
    const key = normalizeModLine(cleanLine);
    const seen = new Set<string>();
    const collected: Array<IndexedStat & { inverted: boolean }> = [];

    const addList = (list?: IndexedStat[], inverted = false) => {
      if (!list) return;
      for (const item of list) {
        const dedupeKey = `${item.entry.id}::${item.optionId ?? ""}`;
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey);
          collected.push({ ...item, inverted });
        }
      }
    };

    // 1. Exact literal option match (distinguishes fixed-number option texts first)
    addList(this.byLiteralOption.get(literalKey), false);

    // 2. Exact template match
    addList(this.byTemplate.get(key), false);
    addList(this.byTemplate.get(key.replace(/#%/g, "# %")), false);
    addList(this.byTemplate.get(key.replace(/#\s+%/g, "#%")), false);

    // 3. Polarity-swapped exact match (e.g. "reduced" <-> "increased", "less" <-> "more")
    if (collected.length === 0) {
      for (const [re, rep] of POLARITY_SWAPS) {
        if (!re.test(key)) continue;
        re.lastIndex = 0;
        const swapped = key.replace(re, rep);
        if (swapped !== key) {
          addList(this.byTemplate.get(swapped), true);
        }
      }
    }

    // 4. Tier 2 loose fallback (parenthetical qualifiers stripped, singular/plural, a/an -> #)
    if (collected.length === 0) {
      const looseKey = normalizeLooseKey(key);
      addList(this.byLooseTemplate.get(looseKey), false);

      // Handle "Grants Skill: X" <-> "Grants Skill: Level # X"
      if (looseKey.startsWith("grants skill:") && !looseKey.includes("level #")) {
        addList(
          this.byLooseTemplate.get(
            looseKey.replace(/^grants skill:\s*/, "grants skill: level # "),
          ),
          false,
        );
      }

      if (collected.length === 0) {
        for (const [re, rep] of POLARITY_SWAPS) {
          if (!re.test(looseKey)) continue;
          re.lastIndex = 0;
          const swapped = looseKey.replace(re, rep);
          if (swapped !== looseKey) {
            addList(this.byLooseTemplate.get(swapped), true);
          }
        }
      }
    }

    if (collected.length === 0) return [];

    // Rank preferredType first, then explicit, then others; prefer non-inverted
    collected.sort((a, b) => {
      const score = (item: IndexedStat & { inverted: boolean }) => {
        const typeScore =
          item.entry.type === preferredType
            ? 0
            : item.entry.type === "explicit"
              ? 1
              : 2;
        return typeScore * 2 + (item.inverted ? 1 : 0);
      };
      return score(a) - score(b);
    });

    return collected.map((item) => ({
      statId: item.entry.id,
      label: item.entry.text,
      type: item.entry.type,
      optionId: item.optionId,
      optionOnly: item.optionOnly,
      inverted: item.inverted || undefined,
    }));
  }

  /**
   * Finds stat entries whose normalized template contains all given lowercase substrings.
   * Useful for discovering Legacy / alternate stat IDs for specific Uniques like Mageblood.
   */
  findBySubstrings(
    substrings: string[],
    preferredType: ModType = "explicit",
  ): StatLookupMatch[] {
    const out: IndexedStat[] = [];
    const seen = new Set<string>();
    for (const [tpl, items] of this.byTemplate.entries()) {
      if (substrings.every((sub) => tpl.includes(sub))) {
        for (const item of items) {
          const k = `${item.entry.id}::${item.optionId ?? ""}`;
          if (!seen.has(k)) {
            seen.add(k);
            out.push(item);
          }
        }
      }
    }
    out.sort((a, b) => {
      const sa = a.entry.type === preferredType ? 0 : 1;
      const sb = b.entry.type === preferredType ? 0 : 1;
      return sa - sb;
    });
    return out.map((item) => {
      let label = item.entry.text;
      if (item.optionId !== undefined && item.entry.option?.options) {
        const opt = item.entry.option.options.find(
          (o) => o.id === item.optionId,
        );
        if (opt?.text) {
          const hashMatches = label.match(/#/g);
          const hashCount = hashMatches ? hashMatches.length : 0;
          if (hashCount > 0) {
            label = replaceNthHash(label, hashCount - 1, opt.text)
              .replace(/\s+/g, " ")
              .trim();
          }
        }
      }
      return {
        statId: item.entry.id,
        label,
        type: item.entry.type,
        optionId: item.optionId,
        optionOnly: item.optionOnly,
      };
    });
  }

  matchPseudo(templates: string[]): StatLookupMatch | null {
    for (const tpl of templates) {
      const key = normalizeStatTemplate(tpl);
      const candidates = this.byTemplate.get(key);
      if (candidates && candidates.length > 0) {
        const pseudo = candidates.find((c) => c.entry.type === "pseudo");
        if (pseudo) {
          return {
            statId: pseudo.entry.id,
            label: pseudo.entry.text,
            type: pseudo.entry.type,
          };
        }
      }
    }
    return null;
  }
}

export function normalizeStatTemplate(text: string): string {
  return normalizePunctuation(text)
    .toLowerCase()
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\((local|global)\)/gi, "")
    .replace(/(?<![\d#])[+-]?#/g, "#")
    .replace(/\.+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeModLine(line: string): string {
  return normalizePunctuation(line)
    .toLowerCase()
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\s*-\s*unscalable value\b/gi, "")
    .replace(
      /(?<=\d)\(\s*[+-]?\d+(?:\.\d+)?%?\s*(?:-\s*[+-]?\d+(?:\.\d+)?%?)?\s*\)/g,
      "",
    )
    .replace(
      /\(\s*[+-]?\d+(?:\.\d+)?%?\s*-\s*[+-]?\d+(?:\.\d+)?%?\s*\)/g,
      "",
    )
    .replace(
      /\((implicit|enchant|rune|fractured|desecrated|crafted|augmented|bonded|unscalable|mutated|sanctified|corrupted|soul core|talisman)\)/gi,
      "",
    )
    .replace(/^legacy of ([a-z]+)\s*\([^)]*\)/i, "legacy of $1")
    .replace(/(?<![\d#])[+-]?\d+(?:\.\d+)?|\d+(?:\.\d+)?/g, "#")
    .replace(/\.+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

let inFlightMetadataLoad: Promise<{
  metadata: TradeMetadata;
  statIndex: StatIndex;
}> | null = null;

function readCachedMetadata(allowStale: boolean): TradeMetadata | null {
  try {
    const cachedRaw = localStorage.getItem(CACHE_KEY);
    if (!cachedRaw) return null;
    const cached = JSON.parse(cachedRaw) as TradeMetadata;
    if (
      !cached ||
      !Array.isArray(cached.leagues) ||
      cached.leagues.length === 0 ||
      !Array.isArray(cached.statGroups) ||
      cached.statGroups.length === 0
    ) {
      return null;
    }
    if (!allowStale && Date.now() - cached.loadedAt >= CACHE_TTL_MS) {
      return null;
    }
    return cached;
  } catch {
    return null;
  }
}

export async function loadTradeMetadata(forceRefresh = false): Promise<{
  metadata: TradeMetadata;
  statIndex: StatIndex;
}> {
  if (!forceRefresh && inFlightMetadataLoad) {
    return inFlightMetadataLoad;
  }

  const run = async () => {
    if (!forceRefresh) {
      const fresh = readCachedMetadata(false);
      if (fresh && Array.isArray(fresh.baseTypes) && fresh.baseTypes.length > 0) {
        return {
          metadata: fresh,
          statIndex: new StatIndex(fresh.statGroups),
        };
      }
    }

    try {
      // Fetch sequentially through Rust's 24h app_cache_dir file cache + DynamicRateLimiter
      const leaguesRes = await invoke<{ result: TradeLeague[] }>(
        "fetch_trade_data",
        {
          resource: "leagues",
          forceRefresh,
        },
      );
      const statsRes = await invoke<{ result: TradeStatGroup[] }>(
        "fetch_trade_data",
        {
          resource: "stats",
          forceRefresh,
        },
      );
      const staticRes = await invoke<{
        result: Array<{ id: string; entries: TradeStaticEntry[] }>;
      }>("fetch_trade_data", { resource: "static", forceRefresh }).catch(() => ({
        result: [],
      }));
      const itemsRes = await invoke<{
        result: Array<{
          id: string;
          entries: Array<{
            name?: string;
            type?: string;
            text?: string;
            image?: string;
          }>;
        }>;
      }>("fetch_trade_data", { resource: "items", forceRefresh }).catch(() => ({
        result: [],
      }));

      const poe2Leagues = (leaguesRes.result || []).filter(
        (l) => !l.realm || l.realm === "poe2",
      );

      const currencyMap: Record<string, TradeStaticEntry> = {};
      const itemIconMap: Record<string, string> = {};
      const baseTypeSet = new Set<string>();

      for (const group of staticRes.result || []) {
        for (const entry of group.entries || []) {
          if (entry.id) {
            currencyMap[entry.id] = entry;
          }
          if (entry.image) {
            const url = toFullCdnUrl(entry.image);
            if (url) {
              if (entry.text) itemIconMap[entry.text.trim().toLowerCase()] = url;
              if (entry.id) itemIconMap[entry.id.trim().toLowerCase()] = url;
            }
          }
        }
      }
      for (const group of itemsRes.result || []) {
        for (const entry of group.entries || []) {
          if (entry.type) {
            const trimmedType = entry.type.trim();
            if (trimmedType) baseTypeSet.add(trimmedType);
          }
          if (!entry.image) continue;
          const url = toFullCdnUrl(entry.image);
          if (!url) continue;
          if (entry.name) itemIconMap[entry.name.trim().toLowerCase()] = url;
          if (entry.type) itemIconMap[entry.type.trim().toLowerCase()] = url;
          if (entry.text) itemIconMap[entry.text.trim().toLowerCase()] = url;
        }
      }

      // Longest-first order so Magic base matching picks "Expert Dualstring Bow" before "Bow"
      const baseTypes = Array.from(baseTypeSet).sort(
        (a, b) => b.length - a.length,
      );

      const metadata: TradeMetadata = {
        leagues:
          poe2Leagues.length > 0
            ? poe2Leagues
            : [{ id: "Standard", realm: "poe2", text: "Standard" }],
        statGroups: statsRes.result || [],
        currencyMap,
        itemIconMap,
        baseTypes,
        loadedAt: Date.now(),
      };

      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(metadata));
      } catch {
        // non-fatal
      }

      return {
        metadata,
        statIndex: new StatIndex(metadata.statGroups),
      };
    } catch (err) {
      if (!forceRefresh) {
        const stale = readCachedMetadata(true);
        if (stale) {
          return {
            metadata: stale,
            statIndex: new StatIndex(stale.statGroups),
          };
        }
      }
      throw err;
    }
  };

  const promise = run().finally(() => {
    if (inFlightMetadataLoad === promise) {
      inFlightMetadataLoad = null;
    }
  });
  inFlightMetadataLoad = promise;
  return promise;
}
