/**
 * หน้าต่างการ์ดไอเทมลอยด้านซ้าย (แสดงรายละเอียดไอเทมเต็มใบเมื่อเอาเมาส์ชี้แถวสินค้าใน ListingTable)
 * - แสดงกรอบชื่อไอเทม, ค่าสถานะ, ซ็อกเก็ต/รูน, และ Mod ทุกบรรทัดพร้อมไฮไลต์สี Mod ที่ตรงกับที่เรากำลังค้นหา
 * - กดปุ่ม Pin (หมุด) เพื่อตรึงการ์ดค้างไว้เทียบกับไอเทมในเกมได้
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  buildSearchedModMatcher,
  formatCurrency,
  formatTimeAgo,
  frameClass,
  getCurrencyIconUrl,
  isModMatchedBySearch,
} from "../services/listingHelpers";
import type {
  ListingModLine,
  ListingSocketSlot,
  ParsedMod,
  TradeListingItem,
  TradeStaticEntry,
} from "../types/poe2";

const OFFICIAL_AUGMENT_SPRITES: Record<string, string> = {
  rune: "/poe2-augments/rune.png",
  soulcore: "/poe2-augments/soulcore.png",
  sacredtalisman: "/poe2-augments/sacredtalisman.png",
  primaltalisman: "/poe2-augments/primaltalisman.png",
  vividtalisman: "/poe2-augments/vividtalisman.png",
  wildtalisman: "/poe2-augments/wildtalisman.png",
  blue: "/poe2-augments/blue.png",
  red: "/poe2-augments/red.png",
  green: "/poe2-augments/green.png",
};

function getOfficialSocketSprite(slot: ListingSocketSlot): string {
  if (slot.itemKind && OFFICIAL_AUGMENT_SPRITES[slot.itemKind]) {
    return OFFICIAL_AUGMENT_SPRITES[slot.itemKind];
  }
  if (slot.type === "jewel") {
    return "/poe2-augments/empty-jewel.png";
  }
  return "/poe2-augments/empty-socket.png";
}

export interface DetachedListingCardPayload {
  entry: TradeListingItem;
  currencyMap?: Record<string, TradeStaticEntry>;
  searchedMods?: ParsedMod[];
}

interface HoverState {
  altPressed: boolean;
  cursorInCard: boolean;
  cursorInMain: boolean;
  pinned: boolean;
}

export function ListingCardWindow() {
  const [payload, setPayload] = useState<DetachedListingCardPayload | null>(
    null,
  );
  const [pinned, setPinned] = useState(false);
  const [altHeld, setAltHeld] = useState(false);
  const cardWrapRef = useRef<HTMLDivElement | null>(null);
  const outsideTicksRef = useRef(0);

  useEffect(() => {
    let disposed = false;
    const cleanups: Array<() => void> = [];

    void listen<DetachedListingCardPayload>(
      "sykcheck:listing-card-data",
      (event) => {
        if (disposed || !event.payload?.entry) return;
        outsideTicksRef.current = 0;
        setPayload(event.payload);
      },
    ).then((fn) => {
      if (disposed) fn();
      else cleanups.push(fn);
    });

    void listen<boolean>("sykcheck:listing-card-pin", (event) => {
      if (disposed) return;
      setPinned(Boolean(event.payload));
    }).then((fn) => {
      if (disposed) fn();
      else cleanups.push(fn);
    });

    void listen("sykcheck:listing-card-hidden", () => {
      if (disposed) return;
      outsideTicksRef.current = 0;
      setPayload(null);
      setAltHeld(false);
    }).then((fn) => {
      if (disposed) fn();
      else cleanups.push(fn);
    });

    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  // Auto-fit detached window height to the rendered item card
  useEffect(() => {
    const el = cardWrapRef.current;
    if (!el || !payload) return;
    const syncHeight = () => {
      const rect = el.getBoundingClientRect();
      const target = Math.ceil(rect.height * (window.devicePixelRatio || 1)) + 8;
      if (target > 120) {
        void invoke("resize_listing_card", { height: target }).catch(() => {});
      }
    };
    syncHeight();
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [payload, pinned, altHeld]);

  // Poll Alt key & cursor hover state ONLY while an unpinned card payload is active (0% idle CPU)
  useEffect(() => {
    if (!payload || pinned) {
      setAltHeld(false);
      return;
    }
    let active = true;

    const timer = window.setInterval(async () => {
      try {
        const st = await invoke<HoverState>("get_listing_card_hover_state");
        if (!active) return;
        setAltHeld(st.altPressed);
        setPinned(st.pinned);

        if (!st.pinned && !st.altPressed && !st.cursorInCard && !st.cursorInMain) {
          outsideTicksRef.current += 1;
          if (outsideTicksRef.current >= 2) {
            outsideTicksRef.current = 0;
            void invoke("hide_listing_card", { force: true }).catch(() => {});
            setPayload(null);
          }
        } else {
          outsideTicksRef.current = 0;
        }
      } catch {
        // ignore outside Tauri
      }
    }, 65);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [payload, pinned]);

  const searchedMatcher = useMemo(
    () => buildSearchedModMatcher(payload?.searchedMods),
    [payload?.searchedMods],
  );

  if (!payload?.entry) {
    return null;
  }

  const { entry, currencyMap } = payload;
  const cur = formatCurrency(entry.priceCurrency || "exalted");
  const curIcon = getCurrencyIconUrl(
    entry.priceCurrency || "exalted",
    currencyMap,
  );

  const implicitMods = entry.implicitMods ?? [];
  const enchantMods = entry.enchantMods ?? [];
  const runeMods = entry.runeMods ?? [];
  const fracturedMods = entry.fracturedMods ?? [];
  const explicitMods = entry.explicitMods ?? [];
  const desecratedMods = entry.desecratedMods ?? [];
  const craftedMods = entry.craftedMods ?? [];
  const mutatedMods = entry.mutatedMods ?? [];
  const sanctifiedMods = entry.sanctifiedMods ?? [];

  const topDetailed: ListingModLine[] =
    entry.topDetailedMods ?? [
      ...enchantMods.map((text) => ({ text, kind: "enchant" as const })),
      ...runeMods.map((text) => ({ text, kind: "rune" as const })),
      ...implicitMods.map((text) => ({ text, kind: "implicit" as const })),
    ];
  const detailed: ListingModLine[] =
    entry.detailedMods ?? [
      ...fracturedMods.map((text) => ({ text, kind: "fractured" as const })),
      ...explicitMods.map((text) => ({ text, kind: "explicit" as const })),
      ...desecratedMods.map((text) => ({ text, kind: "desecrated" as const })),
      ...craftedMods.map((text) => ({ text, kind: "crafted" as const })),
      ...mutatedMods.map((text) => ({ text, kind: "mutated" as const })),
      ...sanctifiedMods.map((text) => ({ text, kind: "sanctified" as const })),
    ];

  const cardPrefixes = detailed.filter((m) => m.affix === "prefix");
  const cardSuffixes = detailed.filter((m) => m.affix === "suffix");
  const cardOther = detailed.filter((m) => !m.affix);
  const hasAffixSplit = cardPrefixes.length > 0 || cardSuffixes.length > 0;
  const hasTopMods = topDetailed.length > 0;
  const hasExplicitMods = detailed.length > 0;
  const isTwoLine = Boolean(
    entry.baseType && entry.baseType !== entry.itemName,
  );
  const showPinControls = altHeld || pinned;

  const handleTogglePin = async () => {
    const next = !pinned;
    setPinned(next);
    try {
      await invoke("set_listing_card_pinned", { pinned: next });
    } catch {
      // ignore
    }
  };

  const handleClose = async () => {
    setPinned(false);
    setPayload(null);
    try {
      await invoke("hide_listing_card", { force: true });
    } catch {
      // ignore
    }
  };

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if (!pinned || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button")) return;
    e.preventDefault();
    void invoke("start_overlay_drag", { label: "listing_card" }).catch(
      () => {},
    );
  };

  const renderDetailedLine = (m: ListingModLine, idx: number) => {
    const highlighted = isModMatchedBySearch(
      searchedMatcher,
      m.kind,
      m.text,
      m.statId,
    );
    return (
      <div
        key={`${m.kind}-${idx}`}
        className={`card-mod-line ${highlighted ? "card-mod-matched" : ""} ${
          m.kind === "desecrated" ? "card-mod-desecrated-row" : ""
        }`}
      >
        {m.affix && (
          <span
            className={`affix-pill affix-${m.affix} ${m.tier === "P1" || m.tier === "S1" ? "affix-t1" : ""}`}
            title={m.name || (m.affix === "prefix" ? "Prefix" : "Suffix")}
          >
            {m.tier || (m.affix === "prefix" ? "P" : "S")}
          </span>
        )}
        {m.kind === "crafted" && (
          <span className="mod-tag tag-crafted">CRAFT</span>
        )}
        <span className={`card-mod mod-${m.kind}`}>{m.text}</span>
      </div>
    );
  };

  const isDesecratedCard =
    desecratedMods.length > 0 ||
    detailed.some((m) => m.kind === "desecrated");
  const isRuneforgedCard =
    entry.frameType === 12 ||
    entry.frameType === 13 ||
    entry.frameType === 14 ||
    /\bruneforged\b/i.test(entry.baseType || "") ||
    /\bruneforged\b/i.test(entry.itemName || "");

  return (
    <div
      className="detached-card-root"
      onMouseLeave={() => {
        if (!pinned && !altHeld) {
          void invoke("hide_listing_card", { force: false }).catch(() => {});
        }
      }}
    >
      <div
        ref={cardWrapRef}
        className={`poe-listing-card detached-listing-card ${frameClass(entry.frameType)} ${
          isRuneforgedCard ? "header-runeforged" : ""
        } ${isDesecratedCard ? "header-desecrated" : ""} ${
          pinned ? "is-pinned-card" : ""
        }`}
      >
        {showPinControls && (
          <div className="detached-card-actions">
            <button
              type="button"
              className={`card-pin-btn ${pinned ? "is-pinned" : ""}`}
              onClick={() => void handleTogglePin()}
              title={
                pinned
                  ? "Unpin card (auto-hide on mouse leave)"
                  : "Pin card so it stays open"
              }
            >
              {pinned ? "📌 Pinned" : "📌 Pin"}
            </button>
            {pinned && (
              <button
                type="button"
                className="card-pin-close-btn"
                onClick={() => void handleClose()}
                title="Close pinned item card"
              >
                ×
              </button>
            )}
          </div>
        )}

        {/* Real 3-Slice PoE2 Card Header (draggable when pinned) */}
        <div
          className={`poe2-sprite-header card-sprite-header ${
            isTwoLine ? "two-line" : "one-line"
          } ${pinned ? "is-draggable" : ""}`}
          onMouseDown={handleHeaderMouseDown}
        >
          <div className="poe2-sprite-left" />
          <div className="poe2-sprite-middle">
            <div className="poe2-bar-text">
              <div className="poe-card-name">
                {entry.itemName || entry.baseType}
              </div>
              {isTwoLine && (
                <div className="poe-card-base">{entry.baseType}</div>
              )}
            </div>
          </div>
          <div className="poe2-sprite-right" />
        </div>

        <div className="poe-card-body detached-card-body">
          <div className="poe-card-meta-row">
            {entry.itemLevel !== undefined && (
              <span className="poe-card-ilvl">
                iLvl <strong>{entry.itemLevel}</strong>
              </span>
            )}
            {entry.quality !== undefined && (
              <span
                className="poe-card-ilvl"
                title={
                  entry.qualityType
                    ? `Quality (${entry.qualityType}): +${entry.quality}%`
                    : undefined
                }
              >
                {entry.qualityType
                  ? `Quality (${entry.qualityType.replace(/\s+Modifiers$/i, "").trim()})`
                  : "Quality"}{" "}
                <strong>+{entry.quality}%</strong>
              </span>
            )}
          </div>

          {(entry.dps !== undefined ||
            entry.armour !== undefined ||
            entry.evasion !== undefined ||
            entry.energyShield !== undefined ||
            entry.block !== undefined ||
            entry.spirit !== undefined) && (
            <div className="poe-card-stats-strip">
              {entry.dps !== undefined && (
                <span className="card-stat-chip stat-dps">
                  DPS <strong>{entry.dps}</strong>
                </span>
              )}
              {entry.noAsDps !== undefined && (
                <span
                  className="card-stat-chip stat-noas"
                  title="Weapon DPS without local Attack Speed"
                >
                  No-AS <strong>{entry.noAsDps}</strong>
                </span>
              )}
              {entry.pdps !== undefined && (
                <span className="card-stat-chip">
                  pDPS <strong>{entry.pdps}</strong>
                </span>
              )}
              {entry.edps !== undefined && (
                <span className="card-stat-chip stat-ele">
                  eDPS <strong>{entry.edps}</strong>
                </span>
              )}
              {entry.armour !== undefined && (
                <span className="card-stat-chip">
                  AR <strong>{entry.armour}</strong>
                </span>
              )}
              {entry.evasion !== undefined && (
                <span className="card-stat-chip">
                  EV <strong>{entry.evasion}</strong>
                </span>
              )}
              {entry.energyShield !== undefined && (
                <span className="card-stat-chip stat-es">
                  ES <strong>{entry.energyShield}</strong>
                </span>
              )}
              {entry.block !== undefined && (
                <span className="card-stat-chip">
                  Blk <strong>{entry.block}%</strong>
                </span>
              )}
              {entry.spirit !== undefined && (
                <span className="card-stat-chip">
                  Sp <strong>{entry.spirit}</strong>
                </span>
              )}
            </div>
          )}

          {(entry.noRuneArmour !== undefined ||
            entry.noRuneEvasion !== undefined ||
            entry.noRuneEnergyShield !== undefined) && (
            <div
              className="poe-card-norune-strip"
              title="Base defense without socketed Rune bonuses"
            >
              <span className="norune-lbl">No Rune:</span>
              {entry.noRuneArmour !== undefined && (
                <span>
                  AR <strong>{entry.noRuneArmour}</strong>
                </span>
              )}
              {entry.noRuneEvasion !== undefined && (
                <span>
                  EV <strong>{entry.noRuneEvasion}</strong>
                </span>
              )}
              {entry.noRuneEnergyShield !== undefined && (
                <span>
                  ES <strong>{entry.noRuneEnergyShield}</strong>
                </span>
              )}
            </div>
          )}

          {(entry.icon || (entry.sockets && entry.sockets.length > 0)) && (
            <div className="poe-card-icon-box">
              <div className="poe-card-icon-stage">
                {entry.icon && (
                  <img
                    src={entry.icon}
                    alt={entry.itemName}
                    className="poe-card-icon"
                    loading="lazy"
                  />
                )}
                {entry.sockets && entry.sockets.length > 0 && (
                  <div
                    className={`poe-card-socket-grid cols-${
                      entry.itemWidth === 1 || entry.sockets.length === 1
                        ? 1
                        : Math.min(2, entry.sockets.length)
                    }`}
                  >
                    {entry.sockets.map((slot, sIdx) => {
                      const title = slot.socketedName
                        ? slot.socketedName
                        : slot.itemKind
                          ? `Socketed: ${slot.itemKind}`
                          : "Empty Rune Socket";
                      return (
                        <img
                          key={`sock-${sIdx}`}
                          src={getOfficialSocketSprite(slot)}
                          alt={title}
                          className="poe-card-socket-img"
                          title={title}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {hasTopMods && (
            <div className="poe-card-mods">
              {topDetailed.map((m, i) => (
                <div
                  key={`top-${m.kind}-${i}`}
                  className={`card-mod mod-${m.kind} ${
                    isModMatchedBySearch(searchedMatcher, m.kind, m.text, m.statId)
                      ? "card-mod-matched"
                      : ""
                  }`}
                >
                  {m.text}
                </div>
              ))}
            </div>
          )}

          {hasTopMods && hasExplicitMods && <div className="poe-card-divider" />}

          {hasExplicitMods &&
            (hasAffixSplit ? (
              <div className="poe-card-affix-groups">
                {cardPrefixes.length > 0 && (
                  <div className="card-affix-block">
                    <div className="card-affix-title hdr-prefix">
                      Prefixes ({cardPrefixes.length})
                    </div>
                    {cardPrefixes.map(renderDetailedLine)}
                  </div>
                )}
                {cardSuffixes.length > 0 && (
                  <div className="card-affix-block">
                    <div className="card-affix-title hdr-suffix">
                      Suffixes ({cardSuffixes.length})
                    </div>
                    {cardSuffixes.map(renderDetailedLine)}
                  </div>
                )}
                {cardOther.length > 0 && (
                  <div className="card-affix-block">
                    {cardOther.map(renderDetailedLine)}
                  </div>
                )}
              </div>
            ) : (
              <div className="poe-card-mods">
                {detailed.map((m, i) => (
                  <div
                    key={`bot-${m.kind}-${i}`}
                    className={`card-mod mod-${m.kind} ${
                      isModMatchedBySearch(
                        searchedMatcher,
                        m.kind,
                        m.text,
                        m.statId,
                      )
                        ? "card-mod-matched"
                        : ""
                    }`}
                  >
                    {m.text}
                  </div>
                ))}
              </div>
            ))}

          {entry.corrupted && <div className="card-corrupted">Corrupted</div>}
        </div>

        <div className="poe-card-footer">
          <div className="card-seller-info">
            <span
              className={`online-dot ${entry.isOnline ? "online" : "offline"}`}
              title={entry.isOnline ? "Online" : "Instant Buyout / Offline"}
            />
            <span className="card-seller-name" title={entry.accountName}>
              {entry.accountName}
            </span>
            <span className="card-age">{formatTimeAgo(entry.indexedAt)}</span>
          </div>

          <div className="card-price-group">
            {!pinned && (
              <span className="card-alt-hint" title="Hold Alt to show Pin button">
                Alt: Pin
              </span>
            )}
            <span className={`card-price-pill ${cur.cls}`}>
              <span>{entry.priceAmount}×</span>
              {curIcon ? (
                <img
                  src={curIcon}
                  alt={cur.full}
                  className="cur-icon-md"
                  title={cur.full}
                />
              ) : (
                <span>{cur.label}</span>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
