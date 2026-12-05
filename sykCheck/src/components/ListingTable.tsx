/**
 * ส่วนแสดงราคาตลาดและตารางรายการสินค้าด้านล่างของหน้าต่าง Price Check
 * โครงสร้างจากบนลงล่าง:
 * 1. แถบ Estimated Value — ราคาประเมินกลาง + เรทจาก poe.ninja + ปุ่มคัดลอกราคา
 * 2. แถบ Meta Strip — จำนวนผลลัพธ์, ปุ่ม 1/Seller (กันคนปั่นราคา), ลิงก์เปิดเว็บ Trade, ปุ่ม Search/Refresh
 * 3. แถว Dropdown 3 ช่อง — Currency | Trade Status (5 แบบตาม PoE 2) | Listed Time
 * 4. ตารางรายการสินค้า (กดหัวตารางเพื่อเรียงลำดับได้ / ชี้เมาส์เพื่อดูการ์ดไอเทมด้านซ้าย) + ปุ่ม Load More
 */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatCopyBuyoutPrice } from "../services/modHelpers";
import {
  computeStackPriceValue,
  formatAutoCurrencyValue,
  lookupNinjaPrice,
} from "../services/ninjaPrices";
import {
  buildSearchedModMatcher,
  collapseListingsByAccount,
  computeListingEstimateStats,
  formatCurrency,
  formatTimeAgo,
  getCurrencyIconUrl,
  getListingDefenseTotal,
  isModMatchedBySearch,
  isRateLimitError,
  sortListings,
  type CollapsedTradeListing,
  type HighlightBucket,
  type ListingSortDir,
  type ListingSortKey,
  type SearchedModMatcher,
} from "../services/listingHelpers";
import type {
  BulkExchangeListing,
  IndexedTimeOption,
  NinjaPriceSnapshot,
  OnlineStatusOption,
  ParsedItem,
  ParsedMod,
  SearchFilterToggles,
  TradeListingItem,
  TradeSearchResult,
  TradeStaticEntry,
} from "../types/poe2";

export {
  buildSearchedModMatcher,
  isModMatchedBySearch,
  isRateLimitError,
  sortListings,
  type HighlightBucket,
  type ListingSortDir,
  type ListingSortKey,
  type SearchedModMatcher,
};

interface Props {
  item: ParsedItem;
  toggles: SearchFilterToggles;
  result: TradeSearchResult | null;
  mods?: ParsedMod[];
  currencyMap?: Record<string, TradeStaticEntry>;
  ninjaSnapshot?: NinjaPriceSnapshot | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  filtersDirty?: boolean;
  onChangeToggles: (next: SearchFilterToggles) => void;
  onSearch: () => void;
  onLoadMore: () => void;
}

type BulkSortKey = "price" | "stock" | "listed";
type CollapsedBulkListing = BulkExchangeListing & { collapsedCount?: number };

function formatBulkUnitRate(rate: number): string {
  if (!Number.isFinite(rate)) return "0";
  if (rate >= 100) return String(Math.round(rate));
  if (rate >= 10) return String(Math.round(rate * 10) / 10);
  return String(Math.round(rate * 100) / 100);
}

function CopyIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );
}

export const ListingTable = memo(function ListingTable({
  item,
  toggles,
  result,
  mods,
  currencyMap,
  ninjaSnapshot = null,
  loading,
  loadingMore,
  error,
  filtersDirty = false,
  onChangeToggles,
  onSearch,
  onLoadMore,
}: Props) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<ListingSortKey>("price");
  const [sortDir, setSortDir] = useState<ListingSortDir>("asc");
  const [bulkSortKey, setBulkSortKey] = useState<BulkSortKey>("price");
  const [bulkSortDir, setBulkSortDir] = useState<ListingSortDir>("asc");
  const [copiedPrice, setCopiedPrice] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      void invoke("hide_listing_card", { force: false }).catch(() => {});
    };
  }, []);

  useEffect(() => {
    setHoveredId(null);
    setSortKey("price");
    setSortDir("asc");
    setBulkSortKey("price");
    setBulkSortDir("asc");
    setCopiedPrice(false);
    void invoke("hide_listing_card", { force: false }).catch(() => {});
  }, [result?.queryId]);

  const handleSortClick = (nextKey: ListingSortKey) => {
    if (sortKey === nextKey) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === "price" ? "asc" : "desc");
    }
  };

  const handleBulkSortClick = (nextKey: BulkSortKey) => {
    if (bulkSortKey === nextKey) {
      setBulkSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setBulkSortKey(nextKey);
      setBulkSortDir(nextKey === "price" ? "asc" : "desc");
    }
  };

  const isBulkMode =
    result?.mode === "bulk" && Array.isArray(result.bulkListings);

  const estimateStats = useMemo(
    () => (result ? computeListingEstimateStats(result.listings) : null),
    [result],
  );

  const divToEx = ninjaSnapshot?.divineToExalted ?? null;

  const ninjaEntry = useMemo(
    () => lookupNinjaPrice(item, ninjaSnapshot),
    [item, ninjaSnapshot],
  );

  const ninjaFormatted = useMemo(() => {
    if (!ninjaEntry) return null;
    const isDivineOrb = ninjaEntry.id.toLowerCase() === "divine";
    return formatAutoCurrencyValue(ninjaEntry.divineValue, divToEx, isDivineOrb);
  }, [ninjaEntry, divToEx]);

  const stackValue = useMemo(() => {
    if (!item.stackSize || item.stackSize <= 1) return null;
    if (estimateStats) {
      return computeStackPriceValue(
        estimateStats.estimate,
        estimateStats.currency,
        item.stackSize,
        divToEx,
      );
    }
    if (ninjaFormatted) {
      return computeStackPriceValue(
        ninjaFormatted.amount,
        ninjaFormatted.currency,
        item.stackSize,
        divToEx,
      );
    }
    return null;
  }, [item.stackSize, estimateStats, ninjaFormatted, divToEx]);

  const divEquivText = useMemo(() => {
    if (!estimateStats || !divToEx || divToEx <= 0) return null;
    const cur = estimateStats.currency.toLowerCase();
    if (cur !== "exalted" && cur !== "ex") return null;
    if (estimateStats.estimate < divToEx * 0.5) return null;
    const divVal = Math.round((estimateStats.estimate / divToEx) * 100) / 100;
    return `≈ ${divVal} div`;
  }, [estimateStats, divToEx]);

  // Contextual 4th column: DPS on attack weapons (never show DPS=0 on Caster Wands/Staves),
  // Def on armour, Q% on caster weapons / jewelry / gems
  const metricColKind: "dps" | "defense" | "quality" = useMemo(() => {
    const hasRealAttackDps =
      (item.weapon !== undefined && item.weapon.totalDps > 0) ||
      Boolean(result?.listings.some((entry) => (entry.dps ?? 0) > 0));
    if (hasRealAttackDps) {
      return "dps";
    }
    if (
      item.defenses.armour !== undefined ||
      item.defenses.evasion !== undefined ||
      item.defenses.energyShield !== undefined ||
      result?.listings.some(
        (entry) => (getListingDefenseTotal(entry) ?? 0) > 0,
      )
    ) {
      return "defense";
    }
    return "quality";
  }, [item, result]);

  const collapseSellers = toggles.collapseListings !== false;

  const sortedListings: CollapsedTradeListing[] = useMemo(() => {
    if (!result || isBulkMode) return [];
    const sorted = sortListings(result.listings, sortKey, sortDir);
    return collapseSellers ? collapseListingsByAccount(sorted) : sorted;
  }, [result, isBulkMode, sortKey, sortDir, collapseSellers]);

  const sortedBulkListings: CollapsedBulkListing[] = useMemo(() => {
    if (!result || !isBulkMode || !result.bulkListings) return [];
    const copy = [...result.bulkListings];
    const dir = bulkSortDir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      if (bulkSortKey === "price") {
        return (a.unitPrice - b.unitPrice) * dir;
      }
      if (bulkSortKey === "stock") {
        return (a.stock - b.stock) * dir;
      }
      const ta = a.indexedAt ? Date.parse(a.indexedAt) : 0;
      const tb = b.indexedAt ? Date.parse(b.indexedAt) : 0;
      return ((Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb)) * dir;
    });
    if (!collapseSellers) return copy;
    const byAcc = new Map<string, CollapsedBulkListing>();
    const out: CollapsedBulkListing[] = [];
    for (const entry of copy) {
      const key = (entry.accountName || "").trim().toLowerCase();
      if (!key || key === "unknown") {
        out.push({ ...entry, collapsedCount: 1 });
        continue;
      }
      const existing = byAcc.get(key);
      if (existing) {
        existing.collapsedCount = (existing.collapsedCount ?? 1) + 1;
      } else {
        const clone: CollapsedBulkListing = { ...entry, collapsedCount: 1 };
        byAcc.set(key, clone);
        out.push(clone);
      }
    }
    return out;
  }, [result, isBulkMode, bulkSortKey, bulkSortDir, collapseSellers]);

  const showDetachedCard = (
    entry: TradeListingItem,
    el: HTMLElement | null,
    forceUpdate = false,
  ) => {
    setHoveredId(entry.id);
    const ratio =
      el && window.innerHeight > 0
        ? Math.max(
            0.1,
            Math.min(0.9, el.getBoundingClientRect().top / window.innerHeight),
          )
        : 0.55;
    void invoke("show_listing_card", {
      payload: {
        entry,
        currencyMap,
        searchedMods: mods ?? [],
      },
      anchorYRatio: ratio,
      forceUpdate,
    }).catch(() => {});
  };

  const hideDetachedCard = () => {
    setHoveredId(null);
    void invoke("hide_listing_card", { force: false }).catch(() => {});
  };

  const handleOpenTrade = async () => {
    if (!result?.tradeUrl) return;
    try {
      await invoke("open_external_url", { url: result.tradeUrl });
    } catch {
      // Blocked or failed by native URL validation
    }
  };

  const handleOpenNinja = async () => {
    const leagueSlug = (ninjaSnapshot?.league || "standard")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const url = `https://poe.ninja/poe2/economy/${encodeURIComponent(leagueSlug || "standard")}/currency`;
    try {
      await invoke("open_external_url", { url });
    } catch {
      // Blocked or failed by native URL validation
    }
  };

  const copyTarget = estimateStats
    ? { amount: estimateStats.estimate, currency: estimateStats.currency }
    : ninjaFormatted
      ? { amount: ninjaFormatted.amount, currency: ninjaFormatted.currency }
      : null;

  const handleCopyPrice = async () => {
    if (!copyTarget) return;
    const text = formatCopyBuyoutPrice(copyTarget.amount, copyTarget.currency);
    let ok = false;
    try {
      await invoke("copy_to_clipboard", { text });
      ok = true;
    } catch {
      try {
        await navigator.clipboard?.writeText(text);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedPrice(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedPrice(false);
        copiedTimerRef.current = null;
      }, 2000);
    }
  };

  const summaryCur = estimateStats
    ? formatCurrency(estimateStats.currency)
    : null;
  const summaryIcon = estimateStats
    ? getCurrencyIconUrl(estimateStats.currency, currencyMap)
    : undefined;
  const ninjaCur = ninjaFormatted
    ? formatCurrency(ninjaFormatted.currency)
    : null;
  const ninjaIcon = ninjaFormatted
    ? getCurrencyIconUrl(ninjaFormatted.currency, currencyMap)
    : undefined;
  const remaining =
    result && !isBulkMode
      ? Math.max(0, result.allIds.length - result.fetchedCount)
      : 0;
  const sortArrow = (key: ListingSortKey) =>
    sortKey === key ? (sortDir === "asc" ? "↑ " : "↓ ") : "";
  const bulkSortArrow = (key: BulkSortKey) =>
    bulkSortKey === key ? (bulkSortDir === "asc" ? "↑ " : "↓ ") : "";
  const displayedCount = isBulkMode
    ? sortedBulkListings.length
    : sortedListings.length;

  const rateLimited = isRateLimitError(error);

  return (
    <div className="listings-wrapper eval-market-wrap">
      {/* Compact Single-Line Estimated Value Bar */}
      <div className="eval-estimate-card eval-est-1line">
        <div className="eval-est-left">
          <span
            className="eval-est-title"
            title="Estimated median price from fetched Trade2 listings, paired with live poe.ninja PoE 2 rates."
          >
            {isBulkMode ? "Bulk" : "Est."}
          </span>

          {loading ? (
            <span className="eval-est-loading">
              <span className="spinner" />
              {ninjaFormatted && ninjaCur ? (
                <span className={`eval-est-value ${ninjaCur.cls}`}>
                  ≈ <strong>{ninjaFormatted.amount}</strong>
                  {ninjaIcon ? (
                    <img
                      src={ninjaIcon}
                      alt={ninjaCur.full}
                      className="eval-est-orb"
                      title={ninjaCur.full}
                    />
                  ) : (
                    <span className="eval-est-cur-txt">{ninjaCur.label}</span>
                  )}
                </span>
              ) : (
                <span>Searching...</span>
              )}
            </span>
          ) : estimateStats && summaryCur ? (
            <span className={`eval-est-value ${summaryCur.cls}`}>
              <span className="eval-est-approx">≈</span>
              <strong>{estimateStats.estimate}</strong>
              {summaryIcon ? (
                <img
                  src={summaryIcon}
                  alt={summaryCur.full}
                  className="eval-est-orb"
                  title={summaryCur.full}
                />
              ) : (
                <span className="eval-est-cur-txt">{summaryCur.label}</span>
              )}
              {divEquivText && (
                <span
                  className="eval-div-equiv"
                  title={`Converted using live poe.ninja rate (1 Div ≈ ${Math.round(divToEx ?? 0)} ex)`}
                >
                  ({divEquivText})
                </span>
              )}
            </span>
          ) : ninjaFormatted && ninjaCur ? (
            <span className={`eval-est-value ${ninjaCur.cls}`}>
              <span className="eval-est-approx">≈</span>
              <strong>{ninjaFormatted.amount}</strong>
              {ninjaIcon ? (
                <img
                  src={ninjaIcon}
                  alt={ninjaCur.full}
                  className="eval-est-orb"
                  title={ninjaCur.full}
                />
              ) : (
                <span className="eval-est-cur-txt">{ninjaCur.label}</span>
              )}
            </span>
          ) : (
            <span className="eval-est-empty">
              {error ? "Paused" : result ? "No match" : "Ready"}
            </span>
          )}

          {copyTarget && (
            <button
              type="button"
              className={`hero-copy-btn eval-est-copy ${copiedPrice ? "copied" : ""}`}
              onClick={() => void handleCopyPrice()}
              title={
                copiedPrice
                  ? "Copied!"
                  : `Copy "${formatCopyBuyoutPrice(copyTarget.amount, copyTarget.currency)}"`
              }
              aria-label="Copy estimated price"
            >
              {copiedPrice ? <CheckIcon /> : <CopyIcon />}
            </button>
          )}
        </div>

        <div className="eval-est-right">
          {!loading && estimateStats && summaryCur && (
            <span
              className="eval-est-range"
              title={`Range: ${estimateStats.min}–${estimateStats.max}${summaryCur.label} | Reliability: ${estimateStats.reliability}`}
            >
              <span>
                {estimateStats.min === estimateStats.max
                  ? `${estimateStats.min}`
                  : `${estimateStats.min}–${estimateStats.max}`}
                {summaryCur.label}
              </span>
              <span className="eval-ninja-dot">·</span>
              <strong className={estimateStats.reliabilityClass}>
                {estimateStats.reliability}
              </strong>
            </span>
          )}

          {stackValue && item.stackSize && (
            <span
              className="eval-stack-pill"
              title={`Total value for stack of ${item.stackSize}`}
            >
              ×{item.stackSize} <strong>{stackValue.label}</strong>
            </span>
          )}

          {divToEx !== null && divToEx > 0 && (
            <span
              className="eval-ninja-rate"
              title={
                ninjaFormatted && ninjaEntry
                  ? `poe.ninja ≈ ${ninjaFormatted.label}${ninjaEntry.changePct ? ` (${ninjaEntry.changePct > 0 ? "+" : ""}${ninjaEntry.changePct}% 7d)` : ""} • Live rate (${ninjaSnapshot?.league ?? "Standard"})`
                  : `Live poe.ninja PoE 2 exchange rate (${ninjaSnapshot?.league ?? "Standard"}) — 0 GGG API hits`
              }
            >
              <button
                type="button"
                className="eval-ninja-link"
                onClick={() => void handleOpenNinja()}
                title="Open poe.ninja PoE 2 Economy"
              >
                poe.ninja
              </button>
              <span>
                1d≈<strong>{Math.round(divToEx)}ex</strong>
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Results Meta Strip: 10/29 | Results from pathofexile.com/trade | ↻ Refresh / Search */}
      <div className="eval-meta-strip">
        <span className="eval-meta-count">
          {result ? `${displayedCount}/${result.total.toLocaleString()}` : "0/0"}
          {isBulkMode && <span className="bulk-mode-badge">Bulk</span>}
          {result?.fromCache && <span className="cache-badge">cached</span>}
          <button
            type="button"
            className={`eval-collapse-seller-btn ${collapseSellers ? "active" : ""}`}
            onClick={() =>
              onChangeToggles({
                ...toggles,
                collapseListings: !collapseSellers,
              })
            }
            title={
              collapseSellers
                ? "Collapse same-account listings ON (anti price-fixer) — click to show all duplicates"
                : "Collapse same-account listings OFF — click to hide duplicate listings per seller"
            }
          >
            1/Seller
          </button>
        </span>

        {result?.tradeUrl ? (
          <button
            type="button"
            className="eval-trade-link"
            onClick={() => void handleOpenTrade()}
            title={
              isBulkMode
                ? "Open Bulk Exchange on pathofexile.com/trade2/exchange"
                : "Open search on pathofexile.com/trade2"
            }
          >
            Results from{" "}
            <span>
              {isBulkMode ? "trade2/exchange" : "pathofexile.com/trade"}
            </span>
          </button>
        ) : (
          <span className="eval-trade-link is-static">
            pathofexile.com/trade2
          </span>
        )}

        <div className="eval-meta-right">
          {filtersDirty && (
            <button
              type="button"
              className="eval-search-pill"
              disabled={loading}
              onClick={onSearch}
              title="Run Trade2 search with updated filters"
            >
              {loading ? "..." : "Search •"}
            </button>
          )}
          <button
            type="button"
            className={`eval-refresh-btn ${filtersDirty ? "is-dirty" : ""}`}
            disabled={loading}
            onClick={onSearch}
            title={
              filtersDirty
                ? "Search Market with updated filters"
                : "Refresh market listings"
            }
            aria-label="Search or refresh market"
          >
            <RefreshIcon />
          </button>
        </div>
      </div>

      {/* === แถวตัวกรองตลาด 3 ช่อง: สกุลเงิน | สถานะการขาย (Trade Status) | ช่วงเวลาลงขาย === */}
      <div className="eval-trade-filters">
        <select
          className="eval-filter-select"
          value={toggles.currencyFilter}
          onChange={(e) =>
            onChangeToggles({
              ...toggles,
              currencyFilter:
                e.target.value as SearchFilterToggles["currencyFilter"],
            })
          }
          title="Currency Filter"
        >
          <option value="any">All Currencies</option>
          <option value="exalted">Exalted Orb</option>
          <option value="divine">Divine Orb</option>
          <option value="chaos">Chaos Orb</option>
        </select>

        <select
          className="eval-filter-select"
          value={toggles.onlineStatus}
          onChange={(e) =>
            onChangeToggles({
              ...toggles,
              onlineStatus: e.target.value as OnlineStatusOption,
            })
          }
          title="Trade Status"
        >
          <option value="available">Instant Buyout and In Person</option>
          <option value="securable">Instant Buyout</option>
          <option value="onlineleague">In Person (Online in League)</option>
          <option value="online">In Person (Online)</option>
          <option value="any">Any</option>
        </select>

        <select
          className="eval-filter-select"
          value={toggles.indexedFilter ?? "any"}
          disabled={isBulkMode}
          onChange={(e) =>
            onChangeToggles({
              ...toggles,
              indexedFilter: e.target.value as IndexedTimeOption,
            })
          }
          title={
            isBulkMode
              ? "Indexed filter is not used by Trade2 Bulk Exchange"
              : "Listed Time (Indexed Filter)"
          }
        >
          <option value="any">Any Time</option>
          <option value="1day">1 Day</option>
          <option value="3days">3 Days</option>
          <option value="1week">7 Days</option>
          <option value="2weeks">14 Days</option>
        </select>
      </div>

      {/* Error / Empty / Table Body */}
      {error ? (
        <div className="listings-error">
          <div className="listings-error-text">
            <strong>Trade Notice:</strong> {error}
          </div>
          {!rateLimited && (
            <button
              type="button"
              className="tiny-btn listings-retry-btn"
              onClick={onSearch}
            >
              Retry
            </button>
          )}
        </div>
      ) : !result ? (
        <div className="listings-empty">
          Toggle modifiers above, then press <strong>Search</strong> or{" "}
          <strong>↻</strong> to query live prices.
        </div>
      ) : isBulkMode ? (
        sortedBulkListings.length === 0 ? (
          <div className="listings-empty">
            No matching bulk offers found. Try switching Currency or Status.
          </div>
        ) : (
          <div className="listings-table eval-table eval-bulk-table">
            <div className="listing-row listing-head eval-table-head eval-bulk-row">
              <button
                type="button"
                className={`listing-sort-btn ${bulkSortKey === "price" ? "active" : ""}`}
                onClick={() => handleBulkSortClick("price")}
                title="Sort by unit exchange price"
              >
                {bulkSortArrow("price")}Price
              </button>
              <button
                type="button"
                className={`listing-sort-btn ${bulkSortKey === "stock" ? "active" : ""}`}
                onClick={() => handleBulkSortClick("stock")}
                title="Sort by available seller stock"
              >
                {bulkSortArrow("stock")}Stock
              </button>
              <span>Account</span>
              <button
                type="button"
                className={`listing-sort-btn listing-sort-btn-right ${bulkSortKey === "listed" ? "active" : ""}`}
                onClick={() => handleBulkSortClick("listed")}
                title="Sort by Listed time"
              >
                {bulkSortArrow("listed")}Listed
              </button>
            </div>

            <div className="listings-scroll">
              {sortedBulkListings.map((entry) => {
                const cur = formatCurrency(entry.exchangeCurrency);
                const curIcon = getCurrencyIconUrl(
                  entry.exchangeCurrency,
                  currencyMap,
                );
                return (
                  <div
                    key={entry.id}
                    className="listing-row eval-table-row eval-bulk-row"
                  >
                    <span className={`listing-price ${cur.cls}`}>
                      {formatBulkUnitRate(entry.unitPrice)}×
                      {curIcon ? (
                        <img
                          src={curIcon}
                          alt={cur.label}
                          className="cur-icon-sm"
                          title={cur.full}
                        />
                      ) : (
                        <small> {cur.label}</small>
                      )}
                      {entry.itemAmount > 1 && (
                        <span
                          className="bulk-ratio-sub"
                          title={`Offer ratio: ${entry.exchangeAmount} ${cur.full} for ${entry.itemAmount} item(s)`}
                        >
                          {entry.exchangeAmount}:{entry.itemAmount}
                        </span>
                      )}
                    </span>
                    <span
                      className="bulk-stock-val"
                      title={`Seller stock: ${entry.stock.toLocaleString()}`}
                    >
                      {entry.stock.toLocaleString()}
                    </span>
                    <span className="listing-seller" title={entry.accountName}>
                      {entry.accountName}
                      {entry.collapsedCount && entry.collapsedCount > 1 && (
                        <span
                          className="seller-dup-badge"
                          title={`${entry.collapsedCount} offers from this seller collapsed`}
                        >
                          ×{entry.collapsedCount}
                        </span>
                      )}
                    </span>
                    <span className="listing-time">
                      {formatTimeAgo(entry.indexedAt)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )
      ) : result.listings.length === 0 ? (
        <div className="listings-empty">
          No matching listings found. Try clicking <strong>80%</strong> /{" "}
          <strong>Any</strong> or unchecking a modifier.
        </div>
      ) : (
        <div className="listings-table eval-table">
          <div className="listing-row listing-head eval-table-head">
            <button
              type="button"
              className={`listing-sort-btn ${sortKey === "price" ? "active" : ""}`}
              onClick={() => handleSortClick("price")}
              title="Sort by market price order"
            >
              {sortArrow("price")}Price
            </button>
            <button
              type="button"
              className={`listing-sort-btn ${sortKey === "ilvl" ? "active" : ""}`}
              onClick={() => handleSortClick("ilvl")}
              title="Sort by Item Level"
            >
              {sortArrow("ilvl")}iLvl
            </button>
            <button
              type="button"
              className={`listing-sort-btn ${sortKey === metricColKind ? "active" : ""}`}
              onClick={() => handleSortClick(metricColKind)}
              title={
                metricColKind === "dps"
                  ? "Sort by Weapon DPS"
                  : metricColKind === "defense"
                    ? "Sort by total AR+EV+ES"
                    : "Sort by Quality %"
              }
            >
              {sortArrow(metricColKind)}
              {metricColKind === "dps"
                ? "DPS"
                : metricColKind === "defense"
                  ? "Def"
                  : "Q%"}
            </button>
            <span>Account</span>
            <button
              type="button"
              className={`listing-sort-btn listing-sort-btn-right ${sortKey === "listed" ? "active" : ""}`}
              onClick={() => handleSortClick("listed")}
              title="Sort by Listed time"
            >
              {sortArrow("listed")}Listed
            </button>
          </div>

          <div className="listings-scroll" onMouseLeave={hideDetachedCard}>
            {sortedListings.map((entry) => {
              const cur = formatCurrency(entry.priceCurrency);
              const curIcon = getCurrencyIconUrl(
                entry.priceCurrency,
                currencyMap,
              );
              const isHovered = hoveredId === entry.id;
              const metricValue =
                metricColKind === "dps"
                  ? entry.dps !== undefined
                    ? String(Math.round(entry.dps))
                    : "0"
                  : metricColKind === "defense"
                    ? (() => {
                        const d = getListingDefenseTotal(entry);
                        return d !== undefined ? String(d) : "-";
                      })()
                    : entry.quality !== undefined
                      ? `${entry.quality}%`
                      : "-";

              return (
                <div
                  key={entry.id}
                  className={`listing-row eval-table-row eval-hover-row ${
                    isHovered ? "listing-row-active" : ""
                  }`}
                  onMouseEnter={(e) =>
                    showDetachedCard(entry, e.currentTarget, false)
                  }
                  onClick={(e) =>
                    showDetachedCard(entry, e.currentTarget, true)
                  }
                  title="Hover to preview item card • Hold Alt on card to Pin"
                >
                  <span className={`listing-price ${cur.cls}`}>
                    {entry.priceAmount}×
                    {curIcon ? (
                      <img
                        src={curIcon}
                        alt={cur.label}
                        className="cur-icon-sm"
                        title={cur.full}
                      />
                    ) : (
                      <small> {cur.label}</small>
                    )}
                  </span>
                  <span className="listing-ilvl">
                    {entry.itemLevel ?? "-"}
                    {entry.corrupted && (
                      <span className="corrupt-dot" title="Corrupted">
                        ●
                      </span>
                    )}
                  </span>
                  <span
                    className="listing-qual"
                    title={
                      metricColKind === "quality" &&
                      entry.quality !== undefined &&
                      entry.qualityType
                        ? `Quality (${entry.qualityType}): +${entry.quality}%`
                        : undefined
                    }
                  >
                    {metricValue}
                  </span>
                  <span className="listing-seller" title={entry.accountName}>
                    {entry.accountName}
                    {entry.collapsedCount && entry.collapsedCount > 1 && (
                      <span
                        className="seller-dup-badge"
                        title={`${entry.collapsedCount} listings from this seller collapsed`}
                      >
                        ×{entry.collapsedCount}
                      </span>
                    )}
                  </span>
                  <span className="listing-time">
                    {formatTimeAgo(entry.indexedAt)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {remaining > 0 && (
        <button
          type="button"
          className="load-more-btn"
          disabled={loadingMore}
          onClick={onLoadMore}
        >
          {loadingMore
            ? "Loading next 10..."
            : `Load +${Math.min(10, remaining)} more listings`}
        </button>
      )}
    </div>
  );
});
