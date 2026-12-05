import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppSettings,
  NinjaPriceSnapshot,
  ParsedItem,
  RateLimitPolicyStatus,
  RustItemAnalysis,
  SearchFilterToggles,
  TradeMetadata,
  TradeSearchResult,
} from "../types/poe2";
import { loadTradeMetadata, StatIndex } from "../services/tradeData";
import { loadNinjaPriceSnapshot } from "../services/ninjaPrices";
import {
  loadPatchDataPack,
  type PatchDataPackStatus,
} from "../services/patchDataPack";
import {
  detectDefaultCatalyst,
  getMaxCatalystQuality,
  projectCatalystMods,
  type CatalystType,
} from "../services/qualityProjection";
import { computeDefaultMin, parsePoe2Item } from "../parser/itemParser";
import {
  clearSearchCache,
  createDefaultFilterToggles,
  executeBulkExchangeSearch,
  executeTradeSearch,
  fetchMoreListings,
  getRateLimitStatus,
  resolveBulkTradeTag,
} from "../services/tradeQuery";
import {
  applyBackendSettings,
  loadSavedSettings,
  saveAndBroadcastMetadataSummary,
  saveAndBroadcastSettings,
} from "../services/settingsStore";

export interface CooldownBannerState {
  waitSecs: number;
  is429: boolean;
  message: string;
}

export function usePriceCheck() {
  const [settings, setSettings] = useState<AppSettings>(loadSavedSettings);
  const [metadata, setMetadata] = useState<TradeMetadata | null>(null);
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [ninjaSnapshot, setNinjaSnapshot] =
    useState<NinjaPriceSnapshot | null>(null);
  const statIndexRef = useRef<StatIndex | null>(null);
  const metadataRef = useRef<TradeMetadata | null>(null);
  metadataRef.current = metadata;

  const [item, setItem] = useState<ParsedItem | null>(null);
  const [toggles, setToggles] = useState<SearchFilterToggles | null>(null);
  const [searchResult, setSearchResult] = useState<TradeSearchResult | null>(
    null,
  );
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);
  const [filtersDirty, setFiltersDirty] = useState(false);
  const [statusNote, setStatusNote] = useState<string>("Ready");
  const [rateStatus, setRateStatus] = useState<RateLimitPolicyStatus | null>(
    null,
  );
  const [gameLinked, setGameLinked] = useState<{
    running: boolean;
    active: boolean;
  }>({ running: false, active: false });
  const [cooldownBanner, setCooldownBanner] =
    useState<CooldownBannerState | null>(null);
  const [catalystProj, setCatalystProj] = useState<{
    enabled: boolean;
    catalyst: CatalystType;
  }>({ enabled: false, catalyst: "Resistance" });

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const itemRef = useRef(item);
  itemRef.current = item;
  const baseItemRef = useRef<ParsedItem | null>(null);
  const togglesRef = useRef(toggles);
  togglesRef.current = toggles;
  const filtersDirtyRef = useRef(filtersDirty);
  filtersDirtyRef.current = filtersDirty;
  const searchResultRef = useRef(searchResult);
  searchResultRef.current = searchResult;
  const loadingMoreRef = useRef(loadingMore);
  loadingMoreRef.current = loadingMore;

  const baseTypesRef = useRef<string[]>([]);
  const lastRustAnalysisRef = useRef<{
    rawText: string;
    analysis: RustItemAnalysis | null;
  } | null>(null);
  const didInitRef = useRef(false);
  const lastCaptureRef = useRef<{ raw: string; at: number } | null>(null);
  const searchSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const refreshRateLimit = useCallback(async () => {
    try {
      const list = await getRateLimitStatus();
      const budget =
        list.find((p) => p.policy === "5m_budget") ||
        list.find((p) => p.policy === "search") ||
        null;
      setRateStatus(budget);
    } catch {
      // ignore
    }
  }, []);

  const syncMetadata = useCallback(
    async (force = false) => {
      setMetadataLoading(true);
      setMetadataError(null);
      try {
        const [{ metadata: loaded, statIndex }, patchRes] = await Promise.all([
          loadTradeMetadata(force),
          loadPatchDataPack(force).catch(() => ({
            pack: null,
            status: {
              source: "bundled",
              loadedAt: Date.now(),
            } as PatchDataPackStatus,
          })),
        ]);
        statIndexRef.current = statIndex;
        baseTypesRef.current = loaded.baseTypes ?? [];
        setMetadata(loaded);

        void invoke("broadcast_event", {
          event: "poe2:patch-data-updated",
          payload: patchRes.pack,
        }).catch(() => {});

        // If an item was captured before metadata/statIndex finished loading,
        // immediately re-resolve its mods while preserving its original Rust analysis.
        const existingItem = itemRef.current;
        if (existingItem && existingItem.mods.some((m) => !m.statId)) {
          const cachedRust =
            lastRustAnalysisRef.current &&
            lastRustAnalysisRef.current.rawText === existingItem.rawText
              ? lastRustAnalysisRef.current.analysis
              : null;
          const reparsed = parsePoe2Item(
            existingItem.rawText,
            statIndex,
            settingsRef.current.priceCheck.item.defaultRollPercent,
            cachedRust,
            baseTypesRef.current,
          );
          if (reparsed) {
            if (existingItem.defenses.calculated && !reparsed.defenses.calculated) {
              reparsed.defenses = existingItem.defenses;
            }
            if (existingItem.hasFractured && !reparsed.hasFractured) {
              reparsed.hasFractured = true;
            }
            baseItemRef.current = reparsed;
            setCatalystProj({
              enabled: false,
              catalyst: detectDefaultCatalyst(reparsed),
            });
            setItem(reparsed);
          }
        }

        const statCount = loaded.statGroups.reduce(
          (sum, g) => sum + g.entries.length,
          0,
        );
        void saveAndBroadcastMetadataSummary({
          leagues: loaded.leagues,
          statCount,
          loadedAt: loaded.loadedAt,
          loading: false,
          patchPackVersion: patchRes.status.patchVersion,
          patchPackUpdatedAt: patchRes.status.updatedAt,
          patchPackSource: patchRes.status.source,
        });

        setSettings((prev) => {
          const exists = loaded.leagues.some((l) => l.id === prev.league);
          const nextLeague = exists
            ? prev.league
            : loaded.leagues[0]?.id || "Standard";
          if (nextLeague === prev.league) return prev;
          const updated = { ...prev, league: nextLeague };
          void saveAndBroadcastSettings(updated);
          return updated;
        });
        setStatusNote(`Synced ${loaded.leagues.length} leagues`);
        if (force) {
          void loadNinjaPriceSnapshot(settingsRef.current.league, true)
            .then((snap) => {
              if (snap) setNinjaSnapshot(snap);
            })
            .catch(() => {});
        }
      } catch (err) {
        setMetadataError(String(err));
        setStatusNote("Offline / Sync failed");
      } finally {
        setMetadataLoading(false);
        void refreshRateLimit();
      }
    },
    [refreshRateLimit],
  );

  const runSearch = useCallback(
    async (
      targetItem: ParsedItem,
      targetToggles: SearchFilterToggles,
      bypassCache = false,
    ) => {
      clearPendingDebounce();
      const requestId = ++searchSeqRef.current;
      setSearching(true);
      setSearchError(null);
      try {
        const league = settingsRef.current.league;
        const bulkTag = resolveBulkTradeTag(
          targetItem,
          metadataRef.current?.currencyMap,
        );
        const res = bulkTag
          ? await executeBulkExchangeSearch(
              league,
              targetItem,
              bulkTag,
              targetToggles,
              bypassCache,
            )
          : await executeTradeSearch(
              league,
              targetItem,
              targetToggles,
              bypassCache,
            );
        if (requestId !== searchSeqRef.current) return;
        setFiltersDirty(false);
        setSearchResult(res);
        setStatusNote(
          res.fromCache
            ? `Cached: ${res.total.toLocaleString()}`
            : res.mode === "bulk"
              ? `${res.total.toLocaleString()} offers (Bulk)`
              : `${res.total.toLocaleString()} listings`,
        );
      } catch (err) {
        if (requestId !== searchSeqRef.current) return;
        setSearchError(String(err));
        setSearchResult(null);
        setStatusNote("Rate limited / Error");
      } finally {
        if (requestId === searchSeqRef.current) {
          setSearching(false);
        }
        void refreshRateLimit();
      }
    },
    [clearPendingDebounce, refreshRateLimit],
  );

  const scheduleDebouncedSearch = useCallback(
    (nextItem: ParsedItem, nextToggles: SearchFilterToggles, delayMs = 350) => {
      clearPendingDebounce();
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void runSearch(nextItem, nextToggles, false);
      }, delayMs);
    },
    [clearPendingDebounce, runSearch],
  );

  useEffect(() => clearPendingDebounce, [clearPendingDebounce]);

  // Single 1s ticker while cooldown banner is active (zero timers when idle)
  const cooldownActive = Boolean(cooldownBanner && cooldownBanner.waitSecs > 0);
  useEffect(() => {
    if (!cooldownActive) {
      void refreshRateLimit();
      return;
    }
    const id = window.setInterval(() => {
      setCooldownBanner((prev) => {
        if (!prev || prev.waitSecs <= 1) return null;
        const nextSecs = prev.waitSecs - 1;
        const prefix = prev.message.includes("Safe Guard")
          ? "Safe Guard (28/30 ใน 5 นาที)"
          : prev.message.includes("Cloudflare")
            ? "Cloudflare Cooldown (429)"
            : prev.is429
              ? "API Cooldown (429)"
              : "API Cooldown";
        return {
          ...prev,
          waitSecs: nextSecs,
          message: `${prefix}: รอ ${nextSecs} วินาที...`,
        };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldownActive, refreshRateLimit]);

  const handleLoadMore = useCallback(async () => {
    const current = searchResultRef.current;
    if (!current || loadingMoreRef.current) return;
    const seq = searchSeqRef.current;
    setLoadingMore(true);
    try {
      const updated = await fetchMoreListings(current);
      if (seq !== searchSeqRef.current) return;
      setSearchResult(updated);
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      setSearchError(String(err));
    } finally {
      if (seq === searchSeqRef.current) {
        setLoadingMore(false);
      }
      void refreshRateLimit();
    }
  }, [refreshRateLimit]);

  const handleRawItemText = useCallback(
    async (rawText: string, providedAnalysis?: RustItemAnalysis | null) => {
      const now = Date.now();
      if (
        lastCaptureRef.current &&
        lastCaptureRef.current.raw === rawText &&
        now - lastCaptureRef.current.at < 350
      ) {
        return;
      }
      lastCaptureRef.current = { raw: rawText, at: now };

      const pc = settingsRef.current.priceCheck.item;
      const gem = settingsRef.current.priceCheck.gem;

      let analysis = providedAnalysis ?? null;
      if (!analysis) {
        try {
          analysis = await invoke<RustItemAnalysis>("parse_item_rust", {
            rawText,
          });
        } catch {
          analysis = null;
        }
      }

      const parsed = parsePoe2Item(
        rawText,
        statIndexRef.current,
        pc.defaultRollPercent,
        analysis,
        baseTypesRef.current,
      );
      if (!parsed) {
        setSearchError("Clipboard text is not a valid Path of Exile 2 item.");
        setStatusNote("Invalid item text");
        return;
      }
      lastRustAnalysisRef.current = {
        rawText: parsed.rawText,
        analysis,
      };

      const defaultToggles = createDefaultFilterToggles(parsed, {
        onlineStatus: pc.defaultOnlineStatus,
        currencyFilter: pc.defaultCurrency,
        autoUseBaseOnRare: pc.autoUseBaseOnRare,
        includeGemLevel: gem.includeGemLevel,
        includeQuality: gem.includeQuality,
      });

      baseItemRef.current = parsed;
      setCatalystProj({
        enabled: false,
        catalyst: detectDefaultCatalyst(parsed),
      });
      setItem(parsed);
      setToggles(defaultToggles);
      setSearchResult(null);
      setSearchError(null);
      setFiltersCollapsed(false);
      setFiltersDirty(false);
      setStatusNote(parsed.baseType || parsed.name);

      if (pc.autoSearch) {
        // Auto-search ONLY once on initial item capture (350ms deferral for rapid Ctrl+D scanning)
        scheduleDebouncedSearch(parsed, defaultToggles, 350);
      }
    },
    [scheduleDebouncedSearch],
  );

  const handleReadClipboard = useCallback(async () => {
    try {
      const text = await invoke<string>("read_clipboard");
      void handleRawItemText(text);
    } catch (err) {
      setSearchError(String(err));
    }
  }, [handleRawItemText]);

  // Background poe.ninja PoE 2 price snapshot loader (30m cache, 0 GGG API hits)
  useEffect(() => {
    let cancelled = false;
    const activeLeague = settings.league;
    if (!activeLeague) return;
    void loadNinjaPriceSnapshot(activeLeague, false)
      .then((snap) => {
        if (!cancelled) {
          setNinjaSnapshot(snap);
        }
      })
      .catch(() => {
        // best-effort; never block Trade2 overlay
      });
    return () => {
      cancelled = true;
    };
  }, [settings.league]);

  // Initial startup sync (runs once)
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    void syncMetadata(false);
    void applyBackendSettings(settingsRef.current);
    void invoke<{ running: boolean; active: boolean }>("get_game_status")
      .then(setGameLinked)
      .catch(() => {});
  }, [syncMetadata]);

  // Event-driven Tauri IPC listeners
  useEffect(() => {
    let disposed = false;
    const cleanups: Array<() => void> = [];
    const register = (p: Promise<() => void>) => {
      void p.then((unlisten) => {
        if (disposed) unlisten();
        else cleanups.push(unlisten);
      });
    };

    register(
      listen<{ rawText: string; analysis?: RustItemAnalysis }>(
        "poe2:item-captured",
        (event) => {
          void handleRawItemText(event.payload.rawText, event.payload.analysis);
        },
      ),
    );
    register(
      listen<{ message: string }>("poe2:capture-error", (event) => {
        setStatusNote(event.payload.message);
      }),
    );
    register(
      listen<{ running: boolean; active: boolean }>(
        "poe2:game-status",
        (event) => {
          setGameLinked(event.payload);
        },
      ),
    );
    register(
      listen<AppSettings>("poe2:settings-updated", (event) => {
        if (event.payload) {
          setSettings(event.payload);
          setStatusNote("Settings synced");
        }
      }),
    );
    register(
      listen<string>("poe2:test-item", (event) => {
        if (typeof event.payload === "string") {
          void handleRawItemText(event.payload);
        }
      }),
    );
    register(
      listen("poe2:read-clipboard", () => {
        void handleReadClipboard();
      }),
    );
    register(
      listen("poe2:refresh-metadata", () => {
        void syncMetadata(true);
      }),
    );
    register(
      listen("poe2:clear-cache", () => {
        clearSearchCache();
        setStatusNote("Search cache cleared");
      }),
    );
    register(
      listen<{
        active: boolean;
        policy: string;
        waitSecs: number;
        is429: boolean;
        message: string;
      }>("rate-limit-status", (event) => {
        const p = event.payload;
        if (!p || !p.active || p.waitSecs <= 0) {
          setCooldownBanner(null);
        } else {
          setCooldownBanner({
            waitSecs: p.waitSecs,
            is429: p.is429,
            message: p.message || `API Cooldown: รอ ${p.waitSecs} วินาที...`,
          });
        }
      }),
    );

    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
    };
  }, [handleRawItemText, handleReadClipboard, syncMetadata]);

  // Stable memoized callbacks (keep React.memo effective on FilterPanel / ModList / ItemSummary)
  const handleChangeToggles = useCallback(
    (nextToggles: SearchFilterToggles) => {
      clearPendingDebounce();
      setToggles(nextToggles);
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleToggleMod = useCallback(
    (modId: string) => {
      clearPendingDebounce();
      setItem((prev) =>
        prev
          ? {
              ...prev,
              mods: prev.mods.map((m) =>
                m.id === modId ? { ...m, enabled: !m.enabled } : m,
              ),
            }
          : prev,
      );
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleSelectAllMods = useCallback(
    (enabled: boolean) => {
      clearPendingDebounce();
      setItem((prev) =>
        prev
          ? {
              ...prev,
              mods: prev.mods.map((m) =>
                m.statId && m.modType !== "pseudo" ? { ...m, enabled } : m,
              ),
            }
          : prev,
      );
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleChangeModBound = useCallback(
    (modId: string, bound: "min" | "max", value: string) => {
      clearPendingDebounce();
      setItem((prev) =>
        prev
          ? {
              ...prev,
              mods: prev.mods.map((m) =>
                m.id === modId ? { ...m, [bound]: value, enabled: true } : m,
              ),
            }
          : prev,
      );
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleApplyRollPercent = useCallback(
    (percent: number | null) => {
      clearPendingDebounce();
      setItem((prev) =>
        prev
          ? {
              ...prev,
              mods: prev.mods.map((m) => ({
                ...m,
                min:
                  percent === null
                    ? ""
                    : computeDefaultMin(m.rollValue, percent),
                max: "",
              })),
            }
          : prev,
      );
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleSelectModVariant = useCallback(
    (
      modId: string,
      statId: string,
      label: string,
      optionId?: number | string,
    ) => {
      clearPendingDebounce();
      setItem((prev) =>
        prev
          ? {
              ...prev,
              mods: prev.mods.map((m) =>
                m.id === modId
                  ? {
                      ...m,
                      statId,
                      statLabel: label,
                      cleanText: label,
                      optionId,
                      enabled: true,
                    }
                  : m,
              ),
            }
          : prev,
      );
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleSplitMergedMod = useCallback(
    (modId: string) => {
      clearPendingDebounce();
      setItem((prev) => {
        if (!prev) return prev;
        const nextMods: typeof prev.mods = [];
        for (const m of prev.mods) {
          if (
            m.id === modId &&
            m.mergedChildren &&
            m.mergedChildren.length > 1
          ) {
            const groupId = `split-${m.id}`;
            const originSnapshot = { ...m };
            m.mergedChildren.forEach((child, idx) => {
              nextMods.push({
                ...child,
                id: `${m.id}-part-${idx}`,
                splitGroupId: groupId,
                mergedOrigin: idx === 0 ? originSnapshot : undefined,
                mergedCount: undefined,
                mergedChildren: undefined,
              });
            });
          } else {
            nextMods.push(m);
          }
        }
        return { ...prev, mods: nextMods };
      });
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleRemergeSplitGroup = useCallback(
    (splitGroupId: string) => {
      clearPendingDebounce();
      setItem((prev) => {
        if (!prev) return prev;
        const origin = prev.mods.find(
          (m) => m.splitGroupId === splitGroupId && m.mergedOrigin,
        )?.mergedOrigin;
        if (!origin) return prev;
        const nextMods: typeof prev.mods = [];
        let inserted = false;
        for (const m of prev.mods) {
          if (m.splitGroupId === splitGroupId) {
            if (!inserted) {
              nextMods.push({ ...origin });
              inserted = true;
            }
          } else {
            nextMods.push(m);
          }
        }
        return { ...prev, mods: nextMods };
      });
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleChangeCatalystProjection = useCallback(
    (enabled: boolean, catalyst: CatalystType) => {
      clearPendingDebounce();
      setCatalystProj({ enabled, catalyst });
      const base = baseItemRef.current;
      if (!base) return;
      const targetQ = getMaxCatalystQuality(base);
      if (targetQ <= 0) return;
      const rollPct = settingsRef.current.priceCheck.item.defaultRollPercent;

      setItem((prev) => {
        if (!prev) return prev;
        if (enabled) {
          const nextMods = projectCatalystMods(
            base,
            targetQ,
            catalyst,
            statIndexRef.current,
            rollPct,
            prev.mods,
          );
          return { ...prev, mods: nextMods };
        }
        // Restore original unprojected mods while preserving user's enabled/max selections
        const prevById = new Map(prev.mods.map((m) => [m.id, m]));
        const restoredMods = base.mods.map((bm) => {
          const cur = prevById.get(bm.id);
          return {
            ...bm,
            enabled: cur?.enabled ?? bm.enabled,
            max: cur?.max ?? bm.max,
            projectedFrom: undefined,
          };
        });
        return { ...prev, mods: restoredMods };
      });
      setFiltersDirty(true);
    },
    [clearPendingDebounce],
  );

  const handleSearchNow = useCallback(() => {
    const curItem = itemRef.current;
    const curToggles = togglesRef.current;
    if (!curItem || !curToggles) return;
    void runSearch(curItem, curToggles, !filtersDirtyRef.current);
  }, [runSearch]);

  const handleToggleFilters = useCallback(() => {
    setFiltersCollapsed((v) => !v);
  }, []);

  // Hide detached ModBoundsWindow if item is cleared or filters collapse
  useEffect(() => {
    if (!item || filtersCollapsed) {
      void invoke("hide_mod_bounds").catch(() => {});
    }
  }, [item, filtersCollapsed]);

  // Listen to edits / search actions coming back from the detached ModBoundsWindow
  useEffect(() => {
    let disposed = false;
    const cleanups: Array<() => void> = [];
    const register = (p: Promise<() => void>) => {
      void p.then((unlisten) => {
        if (disposed) unlisten();
        else cleanups.push(unlisten);
      });
    };

    register(
      listen<{ modId: string; bound: "min" | "max"; value: string }>(
        "poe2:mod-bound-update",
        (event) => {
          const p = event.payload;
          if (!p?.modId || (p.bound !== "min" && p.bound !== "max")) return;
          handleChangeModBound(p.modId, p.bound, String(p.value ?? ""));
        },
      ),
    );
    register(
      listen<{ percent: number | null }>("poe2:mod-roll-percent", (event) => {
        const pct = event.payload?.percent;
        handleApplyRollPercent(typeof pct === "number" ? pct : null);
      }),
    );
    register(
      listen("poe2:mod-bounds-search", () => {
        handleSearchNow();
      }),
    );

    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
    };
  }, [handleChangeModBound, handleApplyRollPercent, handleSearchNow]);

  return {
    settings,
    metadata,
    metadataLoading,
    metadataError,
    ninjaSnapshot,
    item,
    toggles,
    searchResult,
    searching,
    loadingMore,
    searchError,
    filtersCollapsed,
    filtersDirty,
    statusNote,
    setStatusNote,
    rateStatus,
    gameLinked,
    cooldownBanner,
    syncMetadata,
    handleRawItemText,
    handleReadClipboard,
    handleLoadMore,
    handleSearchNow,
    handleToggleFilters,
    handleChangeToggles,
    handleToggleMod,
    handleSelectAllMods,
    handleChangeModBound,
    handleApplyRollPercent,
    handleSelectModVariant,
    handleSplitMergedMod,
    handleRemergeSplitGroup,
    catalystProj,
    handleChangeCatalystProjection,
  };
}
