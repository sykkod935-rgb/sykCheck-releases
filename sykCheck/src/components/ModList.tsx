/**
 * รายการ Mod ทั้งหมดของไอเทม (แสดงอยู่กลางหน้าต่าง Price Check)
 * ลำดับการแสดงผลจากบนลงล่าง:
 * 1. แถบเครื่องมือด้านบน: TIERING | ปุ่ม All/None, 90%, 80%, Any
 * 2. กลุ่มด้านบน (Implicit / Augment Rune / Enchant / Grants Skill)
 * 3. กลุ่ม Pseudo (ผลรวมเช่น Total Res / Total Life — แสดงขึ้นมาก่อน Prefix/Suffix)
 * 4. กลุ่มหลัก (Prefix / Suffix / Unique Explicit + Dropdown เปลี่ยน Legacy/Azmeri Spirit แบบไร้กรอบ)
 * 5. แถวสถานะไอเทม (Corrupted / Fractured / Sanctified — โชว์เฉพาะอันที่ไอเทมมีจริง)
 * 6. Mod Local ที่ซ่อนไว้ (พับได้) และป้าย Open Prefix / Open Suffix
 * พร้อมวัดพิกัดแต่ละแถวส่งไปซิงก์ให้หน้าต่างลิ้นชัก Min/Max ด้านซ้าย (ModBoundsWindow) ตรงบรรทัด 1:1
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ParsedItem, ParsedMod } from "../types/poe2";
import {
  MOD_BOUNDS_EXPANDED_WIDTH_CSS,
  type AlignedModBoundRow,
} from "./ModBoundsWindow";
import {
  computeModRollQuality,
  formatModTierCode,
  getHiddenModInfo,
  type HiddenModInfo,
} from "../services/modHelpers";

type RowBucket = "top" | "main" | "pseudo" | "hidden";

export interface ModListProps {
  item: ParsedItem;
  mods: ParsedMod[];
  corrupted: "any" | "yes" | "no";
  fractured: "any" | "yes" | "no";
  sanctified: "any" | "yes" | "no";
  onToggleCorrupted: () => void;
  onToggleFractured: () => void;
  onToggleSanctified: () => void;
  onToggleMod: (modId: string) => void;
  onSelectAllMods: (enabled: boolean) => void;
  onApplyRollPercent: (percent: number | null) => void;
  onSelectModVariant?: (
    modId: string,
    statId: string,
    label: string,
    optionId?: number | string,
  ) => void;
}

function variantOptionKey(statId: string, optionId?: number | string): string {
  return optionId !== undefined ? `${statId}::${optionId}` : statId;
}

export const ModList = memo(function ModList({
  item,
  mods,
  corrupted,
  fractured,
  sanctified,
  onToggleCorrupted,
  onToggleFractured,
  onToggleSanctified,
  onToggleMod,
  onSelectAllMods,
  onApplyRollPercent,
  onSelectModVariant,
}: ModListProps) {
  const [showHiddenMods, setShowHiddenMods] = useState(false);
  const listElRef = useRef<HTMLDivElement | null>(null);
  const rowElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const lastSyncedItemRef = useRef<string>("");

  useEffect(() => {
    setShowHiddenMods(false);
  }, [item.rawText]);

  const isUnique = item.rarity === "Unique";

  const {
    topMods,
    mainMods,
    pseudoMods,
    displayPseudoMods,
    hiddenLocalMods,
    hiddenInfoById,
    craftedCount,
    isCultivatedVaalUnique,
    hasNumericMods,
    totalCount,
    selectedModCount,
  } = useMemo(() => {
    const top: ParsedMod[] = [];
    const main: ParsedMod[] = [];
    const pseudo: ParsedMod[] = [];
    const hidden: ParsedMod[] = [];
    const infoMap = new Map<string, HiddenModInfo>();
    let crafted = 0;
    let hasMutated = false;
    let numericCount = 0;

    for (const m of mods) {
      if (m.statId && m.rollValue !== null) {
        numericCount++;
      }
      if (m.isMutated || /\(mutated\)/i.test(m.rawText)) {
        hasMutated = true;
      }
      if (m.modType === "pseudo") {
        if (m.statId) pseudo.push(m);
        continue;
      }
      if (m.modType === "crafted") crafted++;

      const localInfo = getHiddenModInfo(m, item);
      if (localInfo) {
        infoMap.set(m.id, localInfo);
        if (!m.enabled) {
          hidden.push(m);
          continue;
        }
      }

      if (
        !m.isFractured &&
        (m.modType === "implicit" ||
          m.modType === "enchant" ||
          m.modType === "rune" ||
          m.modType === "skill")
      ) {
        top.push(m);
      } else {
        main.push(m);
      }
    }

    const visiblePseudos = pseudo.filter(
      (m) => m.id !== "pseudo-empty-prefix" && m.id !== "pseudo-empty-suffix",
    );
    const allPrimary = [...top, ...main, ...hidden];
    const selected =
      allPrimary.filter((m) => m.enabled).length +
      pseudo.filter((m) => m.enabled).length;
    return {
      topMods: top,
      mainMods: main,
      pseudoMods: pseudo,
      displayPseudoMods: visiblePseudos,
      hiddenLocalMods: hidden,
      hiddenInfoById: infoMap,
      craftedCount: crafted,
      isCultivatedVaalUnique: isUnique && hasMutated,
      hasNumericMods: numericCount > 0,
      totalCount: allPrimary.length + visiblePseudos.length,
      selectedModCount: selected,
    };
  }, [mods, item, isUnique]);

  const emptyPrefixMod = useMemo(
    () => pseudoMods.find((m) => m.id === "pseudo-empty-prefix"),
    [pseudoMods],
  );
  const emptySuffixMod = useMemo(
    () => pseudoMods.find((m) => m.id === "pseudo-empty-suffix"),
    [pseudoMods],
  );

  // Item status rows shown as regular selectable mod lines ONLY when this item actually has them
  const itemStatusRows = useMemo(() => {
    const rows: Array<{
      id: string;
      tag: string;
      tagClass: string;
      textClass: string;
      label: string;
      active: boolean;
      onToggle: () => void;
    }> = [];
    if (item.corrupted) {
      rows.push({
        id: "status-corrupted",
        tag: "COR",
        tagClass: "tier-kind-corrupted",
        textClass: "eval-text-corrupted",
        label: "Corrupted",
        active: corrupted === "yes",
        onToggle: onToggleCorrupted,
      });
    }
    if (item.hasFractured) {
      rows.push({
        id: "status-fractured",
        tag: "FRC",
        tagClass: "tier-kind-fractured",
        textClass: "eval-text-fractured",
        label: "Fractured",
        active: fractured === "yes",
        onToggle: onToggleFractured,
      });
    }
    if (item.sanctified) {
      rows.push({
        id: "status-sanctified",
        tag: "SAN",
        tagClass: "tier-kind-sanctified",
        textClass: "eval-text-sanctified",
        label: "Sanctified",
        active: sanctified === "yes",
        onToggle: onToggleSanctified,
      });
    }
    return rows;
  }, [
    item.corrupted,
    item.hasFractured,
    item.sanctified,
    corrupted,
    fractured,
    sanctified,
    onToggleCorrupted,
    onToggleFractured,
    onToggleSanctified,
  ]);

  const hasAnySectionContent = totalCount > 0 || itemStatusRows.length > 0;
  const hasFooterStatusPills =
    isCultivatedVaalUnique || Boolean(emptyPrefixMod) || Boolean(emptySuffixMod);

  const orderedDisplayedMods = useMemo(
    () => [
      ...topMods,
      ...displayPseudoMods,
      ...mainMods,
      ...(showHiddenMods ? hiddenLocalMods : []),
    ],
    [topMods, displayPseudoMods, mainMods, hiddenLocalMods, showHiddenMods],
  );

  const syncAlignedBoundsWindow = useCallback(() => {
    if (!hasNumericMods) {
      lastSyncedItemRef.current = "";
      void invoke("hide_mod_bounds").catch(() => {});
      return;
    }
    const listEl = listElRef.current;
    if (!listEl) return;
    const listRect = listEl.getBoundingClientRect();
    if (listRect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const headerChromeCss = 25; // shell pad(2) + border(1) + topbar(19) + canvas top margin(3)
    const footerChromeCss = 6; // canvas bottom margin(3) + border(1) + shell pad(2)

    const rows: AlignedModBoundRow[] = [];
    let maxBottom = 0;

    for (const mod of orderedDisplayedMods) {
      if (!mod.statId || mod.rollValue === null) continue;
      const el = rowElsRef.current.get(mod.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.height <= 0) continue;
      const y = Math.round(r.top - listRect.top);
      const h = Math.round(r.height);
      if (y + h > maxBottom) maxBottom = y + h;
      rows.push({
        id: mod.id,
        cleanText: mod.cleanText,
        min: mod.min,
        max: mod.max,
        rollValue: mod.rollValue,
        enabled: mod.enabled,
        y,
        h,
      });
    }

    if (rows.length === 0) {
      lastSyncedItemRef.current = "";
      void invoke("hide_mod_bounds").catch(() => {});
      return;
    }

    const canvasHeight = Math.max(Math.round(listRect.height), maxBottom, 24);
    const anchorTopOffset = Math.max(
      0,
      Math.round((listRect.top - headerChromeCss) * dpr),
    );
    const targetHeight = Math.ceil(
      (canvasHeight + headerChromeCss + footerChromeCss) * dpr,
    );

    const isNewItem = lastSyncedItemRef.current !== item.rawText;
    lastSyncedItemRef.current = item.rawText;

    void invoke("show_mod_bounds", {
      payload: {
        itemKey: item.rawText,
        canvasHeight,
        anchorTopOffset,
        targetHeight,
        rows,
      },
      openIfHidden: true,
      anchorTopOffset,
      targetHeight,
      // Auto-expand to full width when opening a new item; preserve user's collapsed/expanded width on same item
      targetWidth: isNewItem
        ? Math.round(MOD_BOUNDS_EXPANDED_WIDTH_CSS * dpr)
        : undefined,
    }).catch(() => {});
  }, [hasNumericMods, item.rawText, orderedDisplayedMods]);

  useEffect(() => {
    let rafId = window.requestAnimationFrame(() => {
      syncAlignedBoundsWindow();
    });
    const listEl = listElRef.current;
    const scrollParent = listEl?.closest(".overlay-body");
    const schedule = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        syncAlignedBoundsWindow();
      });
    };
    const ro = listEl ? new ResizeObserver(schedule) : null;
    if (ro && listEl) ro.observe(listEl);
    scrollParent?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("focus", schedule);

    let disposed = false;
    let unlistenClosed: (() => void) | undefined;
    void listen("sykcheck:mod-bounds-closed", () => {
      if (!disposed) {
        lastSyncedItemRef.current = "";
      }
    }).then((u) => {
      if (disposed) u();
      else unlistenClosed = u;
    });

    return () => {
      disposed = true;
      unlistenClosed?.();
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      scrollParent?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("focus", schedule);
    };
  }, [syncAlignedBoundsWindow]);

  const renderModRow = (mod: ParsedMod, bucket: RowBucket) => {
    const matched = Boolean(mod.statId);
    const localInfo = hiddenInfoById.get(mod.id);
    const isMutated = Boolean(mod.isMutated || /\(mutated\)/i.test(mod.rawText));
    const tierCode =
      bucket === "top" || bucket === "pseudo" || isUnique
        ? null
        : formatModTierCode(mod);
    const rollQuality = computeModRollQuality(mod);

    const isDesecrated = mod.modType === "desecrated";
    const textKindClass = isMutated
      ? "eval-text-mutated"
      : mod.isFractured
        ? "eval-text-fractured"
        : bucket === "pseudo"
          ? "eval-text-pseudo"
          : mod.modType === "rune" || mod.modType === "enchant"
            ? "eval-text-rune"
            : mod.modType === "skill"
              ? "eval-text-skill"
              : mod.modType === "crafted"
                ? "eval-text-crafted"
                : isDesecrated
                  ? "eval-text-desecrated"
                  : "eval-text-mod";

    const rowTooltip = [
      mod.cleanText,
      mod.affix === "prefix"
        ? "Prefix"
        : mod.affix === "suffix"
          ? "Suffix"
          : "",
      mod.affixName ? `"${mod.affixName}"` : "",
      mod.tier !== undefined ? `Tier ${mod.tier}` : "",
      rollQuality
        ? `Roll: ${rollQuality.percent}% (${rollQuality.rangeSummary})`
        : "",
      mod.projectedFrom !== undefined && mod.rollValue !== null
        ? `Quality Projected: ${mod.projectedFrom} → ${mod.rollValue}`
        : "",
      localInfo ? localInfo.reason : "",
      !matched ? "Not recognized in PoE 2 Trade2 stat list" : "",
    ]
      .filter(Boolean)
      .join(" • ");

    const activeVariantValue = mod.statId
      ? variantOptionKey(mod.statId, mod.optionId)
      : "";

    return (
      <div
        key={mod.id}
        ref={(el) => {
          if (el) rowElsRef.current.set(mod.id, el);
          else rowElsRef.current.delete(mod.id);
        }}
        role="button"
        tabIndex={matched ? 0 : -1}
        className={`eval-1line-row ${isUnique ? "is-unique-row" : ""} ${
          isDesecrated ? "is-desecrated-row" : ""
        } ${mod.enabled ? "is-active" : "is-inactive"} ${
          !matched ? "is-unmatched" : ""
        } ${bucket === "hidden" ? "is-hidden-row" : ""}`}
        onClick={() => matched && onToggleMod(mod.id)}
        onKeyDown={(e) => {
          if (matched && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onToggleMod(mod.id);
          }
        }}
        title={rowTooltip}
      >
        {/* Left Column: Tier code (P1/P3/S1/S2/PS/IMP/AUG) on non-Unique items */}
        {!isUnique && (
          <span
            className={`eval-tier-col ${
              bucket === "pseudo"
                ? "tier-kind-pseudo"
                : bucket === "top"
                  ? mod.modType === "rune"
                    ? "tier-kind-rune"
                    : mod.modType === "skill"
                      ? "tier-kind-skill"
                      : "tier-kind-imp"
                  : tierCode
                    ? `tier-kind-${tierCode.kind}`
                    : ""
            }`}
          >
            {bucket === "pseudo"
              ? mod.mergedCount && mod.mergedCount > 1
                ? `PS×${mod.mergedCount}`
                : "PS"
              : bucket === "top"
                ? mod.modType === "rune"
                  ? "AUG"
                  : mod.modType === "skill"
                    ? "SKL"
                    : "IMP"
                : tierCode?.text ?? ""}
          </span>
        )}

        {/* Center Column: Full-width single-line PoE SmallCaps Mod Text */}
        <div className="eval-1line-center">
          <span
            className={`eval-mod-pill eval-1line-pill ${textKindClass} ${
              mod.enabled ? "pill-selected" : ""
            } ${mod.projectedFrom !== undefined ? "eval-mod-projected" : ""}`}
          >
            {!matched && (
              <span
                className="eval-unrecognized-icon"
                title="Not recognized in PoE 2 Trade2 stat list"
              >
                ⚠
              </span>
            )}

            {mod.isVariant &&
            mod.statVariants &&
            mod.statVariants.length > 1 &&
            onSelectModVariant ? (
              <select
                className="mod-variant-select mod-variant-frameless"
                value={activeVariantValue}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const chosen = mod.statVariants?.find(
                    (v) =>
                      variantOptionKey(v.statId, v.optionId) === e.target.value,
                  );
                  if (chosen) {
                    onSelectModVariant(
                      mod.id,
                      chosen.statId,
                      chosen.label,
                      chosen.optionId,
                    );
                  }
                }}
                title="Click to switch variant modifier"
              >
                {mod.statVariants.map((v) => {
                  const key = variantOptionKey(v.statId, v.optionId);
                  return (
                    <option key={key} value={key}>
                      {v.label}
                    </option>
                  );
                })}
              </select>
            ) : (
              <span className="eval-mod-text-ellipsis">{mod.cleanText}</span>
            )}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="eval-mods-section">
      {hasAnySectionContent && (
        <>
          <div className="poe-gold-divider" />

          {/* Slim Edge Header: TIERING on non-Unique | Compact All/90%/80%/Any on right */}
          <div className="eval-col-headers">
            <span className="eval-col-lbl">{isUnique ? "" : "TIERING"}</span>
            <div className="eval-micro-tools">
              <button
                type="button"
                className="eval-micro-btn"
                onClick={() => onSelectAllMods(selectedModCount === 0)}
                title="Toggle all matched mods"
              >
                {selectedModCount === 0 ? "All" : "None"}
              </button>
              <button
                type="button"
                className="eval-micro-btn"
                onClick={() => onApplyRollPercent(90)}
                title="Set Min to 90% of roll"
              >
                90%
              </button>
              <button
                type="button"
                className="eval-micro-btn"
                onClick={() => onApplyRollPercent(80)}
                title="Set Min to 80% of roll"
              >
                80%
              </button>
              <button
                type="button"
                className="eval-micro-btn"
                onClick={() => onApplyRollPercent(null)}
                title="Clear Min/Max values"
              >
                Any
              </button>
            </div>
          </div>

          <div className="eval-mods-list" ref={listElRef}>
            {/* Implicit / Augment(Rune) / Enchant / Grants Skill */}
            {topMods.length > 0 && (
              <>
                <div className="eval-top-mods">
                  {topMods.map((m) => renderModRow(m, "top"))}
                </div>
                {(displayPseudoMods.length > 0 ||
                  mainMods.length > 0 ||
                  hiddenLocalMods.length > 0 ||
                  itemStatusRows.length > 0) && (
                  <div className="poe-gold-divider divider-subtle" />
                )}
              </>
            )}

            {/* Pseudo Totals — displayed ABOVE Prefix/Suffix immediately whenever available */}
            {displayPseudoMods.length > 0 && (
              <>
                <div className="eval-pseudo-mods">
                  {displayPseudoMods.map((m) => renderModRow(m, "pseudo"))}
                </div>
                {(mainMods.length > 0 ||
                  hiddenLocalMods.length > 0 ||
                  itemStatusRows.length > 0) && (
                  <div className="poe-gold-divider divider-subtle" />
                )}
              </>
            )}

            {/* Main Prefix / Suffix / Unique Explicit Rows */}
            {mainMods.map((m) => renderModRow(m, "main"))}

            {craftedCount > 0 && (
              <div className="eval-crafted-note">
                {craftedCount} CRAFTED MODIFIER{craftedCount > 1 ? "S" : ""}
              </div>
            )}

            {/* Item Status Rows (Corrupted / Fractured / Sanctified) — shown ONLY if present on this item */}
            {itemStatusRows.length > 0 && (
              <>
                {(mainMods.length > 0 ||
                  displayPseudoMods.length > 0 ||
                  topMods.length > 0) && (
                  <div className="poe-gold-divider divider-subtle" />
                )}
                {itemStatusRows.map((row) => (
                  <div
                    key={row.id}
                    role="button"
                    tabIndex={0}
                    className={`eval-1line-row ${isUnique ? "is-unique-row" : ""} ${
                      row.active ? "is-active" : "is-inactive"
                    }`}
                    onClick={row.onToggle}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        row.onToggle();
                      }
                    }}
                    title={`Click to ${row.active ? "remove" : "include"} ${row.label} filter`}
                  >
                    {!isUnique && (
                      <span className={`eval-tier-col ${row.tagClass}`}>
                        {row.tag}
                      </span>
                    )}
                    <div className="eval-1line-center">
                      <span
                        className={`eval-mod-pill eval-1line-pill ${row.textClass} ${
                          row.active ? "pill-selected" : ""
                        }`}
                      >
                        <span className="eval-mod-text-ellipsis">
                          {row.label}
                        </span>
                      </span>
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* Hidden Local Mods toggle (local weapon/armour mods already rolled into DPS/Def) */}
            {hiddenLocalMods.length > 0 && (
              <div className="eval-drawer-toggles">
                <button
                  type="button"
                  className={`eval-hidden-toggle ${showHiddenMods ? "active" : ""}`}
                  onClick={() => setShowHiddenMods((v) => !v)}
                  title="Local modifiers already rolled into Weapon DPS or Armour Defense"
                >
                  <span className="eval-hidden-chev">↕</span>
                  <span>
                    {showHiddenMods
                      ? `Hide ${hiddenLocalMods.length} Local`
                      : `Show ${hiddenLocalMods.length} Hidden Mod${hiddenLocalMods.length > 1 ? "s" : ""}`}
                  </span>
                </button>
              </div>
            )}

            {showHiddenMods && hiddenLocalMods.length > 0 && (
              <div className="eval-hidden-group">
                {hiddenLocalMods.map((m) => renderModRow(m, "hidden"))}
              </div>
            )}
          </div>
        </>
      )}

      {hasFooterStatusPills && (
        <>
          <div className="poe-gold-divider" />
          <div className="eval-status-row">
            {isCultivatedVaalUnique && (
              <span
                className="eval-status-pill status-cultivated"
                title="Cultivated Vaal Unique with mutated modifier"
              >
                CULTIVATED VAAL UNIQUE
              </span>
            )}

            {emptyPrefixMod && (
              <button
                type="button"
                className={`eval-status-pill status-open-affix ${
                  emptyPrefixMod.enabled ? "active" : ""
                }`}
                onClick={() => onToggleMod(emptyPrefixMod.id)}
                title={`Toggle "${emptyPrefixMod.cleanText}" filter for crafting bases`}
              >
                OPEN P: {emptyPrefixMod.rollValue}
              </button>
            )}

            {emptySuffixMod && (
              <button
                type="button"
                className={`eval-status-pill status-open-affix ${
                  emptySuffixMod.enabled ? "active" : ""
                }`}
                onClick={() => onToggleMod(emptySuffixMod.id)}
                title={`Toggle "${emptySuffixMod.cleanText}" filter for crafting bases`}
              >
                OPEN S: {emptySuffixMod.rollValue}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
});
