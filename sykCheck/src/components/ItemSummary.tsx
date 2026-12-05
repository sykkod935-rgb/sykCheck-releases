/**
 * ส่วนหัวการ์ดข้อมูลไอเทม (อยู่ด้านบนสุดของ FilterPanel)
 * แสดง:
 * 1. แถบชื่อไอเทมแบบ 3 ชิ้นตามกรอบในเกม PoE 2 (คลิกเพื่อเปิด/ปิดการกรอง Base Type)
 * 2. แถวค่าพื้นฐาน: Rarity, Item Level, Sockets, Quality (คลิกเพื่อเปิด/ปิดตัวกรอง)
 * 3. แถบค่าพลังอาวุธ (Total DPS / pDPS / eDPS + โหมดจำลอง @20%Q) และค่าป้องกัน (Armour / Evasion / ES / Ward + No Rune)
 */
import { memo, useEffect, useState } from "react";
import type {
  DefenseCalcDetail,
  ItemRarity,
  ParsedItem,
  SearchFilterToggles,
} from "../types/poe2";
import { stepNumericByWheel } from "../services/modHelpers";
import {
  canProjectCatalystQuality,
  CATALYST_OPTIONS,
  getMaxCatalystQuality,
  projectFlatDefenseAtQ20,
  type CatalystType,
} from "../services/qualityProjection";

const RARITY_CLASS: Record<ItemRarity, string> = {
  Normal: "rarity-normal",
  Magic: "rarity-magic",
  Rare: "rarity-rare",
  Unique: "rarity-unique",
  Currency: "rarity-currency",
  Gem: "rarity-gem",
  Quest: "rarity-normal",
  Unknown: "rarity-normal",
};

interface Props {
  item: ParsedItem;
  toggles: SearchFilterToggles;
  onChangeToggles: (next: SearchFilterToggles) => void;
  catalystProj?: { enabled: boolean; catalyst: CatalystType };
  onChangeCatalystProjection?: (enabled: boolean, catalyst: CatalystType) => void;
}

function isValidNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function formatDefenseTooltip(label: string, d?: DefenseCalcDetail): string {
  if (!d) return `${label} (click to toggle filter)`;
  const parts = [`Base ${d.base}`];
  if (d.flatLocal !== 0) parts.push(`+${d.flatLocal} Flat`);
  if (isValidNumber(d.flatRune) && d.flatRune !== 0) {
    parts.push(`+${d.flatRune} Flat Rune`);
  }
  if (d.pctLocal !== 0 || d.pctRune !== 0) {
    parts.push(`×(1 + (${d.pctLocal}% Local + ${d.pctRune}% Rune))`);
  }
  if (d.quality > 0) parts.push(`×(1 + ${d.quality}% Q)`);
  if (isValidNumber(d.q20Total) && d.quality < 20) {
    parts.push(`| @20%Q: ${d.q20Total}`);
  }
  if (isValidNumber(d.noRuneTotal)) {
    parts.push(`| No Rune: ${d.noRuneTotal}`);
    if (isValidNumber(d.noRuneQ20Total) && d.quality < 20) {
      parts.push(`(@20%Q: ${d.noRuneQ20Total})`);
    }
  }
  return `${label}: ${parts.join(" ")}`;
}

export const ItemSummary = memo(function ItemSummary({
  item,
  toggles,
  onChangeToggles,
  catalystProj,
  onChangeCatalystProjection,
}: Props) {
  const [useQ20Projection, setUseQ20Projection] = useState(false);

  useEffect(() => {
    setUseQ20Projection(false);
  }, [item.rawText]);

  const isGem =
    item.rarity === "Gem" || item.itemClass.toLowerCase().includes("gem");
  const isUnique = item.rarity === "Unique";
  const rarityClass = RARITY_CLASS[item.rarity] || "rarity-normal";
  const calc = item.defenses.calculated;

  const hasDefenses =
    item.defenses.armour !== undefined ||
    item.defenses.evasion !== undefined ||
    item.defenses.energyShield !== undefined ||
    item.defenses.runicWard !== undefined;

  // Guard against Rust serde serializing Option::None as `null`
  const noRuneAr = isValidNumber(calc?.armour?.noRuneTotal)
    ? calc!.armour!.noRuneTotal
    : undefined;
  const noRuneEv = isValidNumber(calc?.evasion?.noRuneTotal)
    ? calc!.evasion!.noRuneTotal
    : undefined;
  const noRuneEs = isValidNumber(calc?.energyShield?.noRuneTotal)
    ? calc!.energyShield!.noRuneTotal
    : undefined;

  const hasNoRuneDef =
    noRuneAr !== undefined || noRuneEv !== undefined || noRuneEs !== undefined;

  const isModifiable = !item.corrupted && !item.mirrored;

  const q20Ar = isModifiable
    ? projectFlatDefenseAtQ20(
        item.defenses.armour,
        item.quality,
        calc?.armour?.q20Total,
      )
    : undefined;
  const q20Ev = isModifiable
    ? projectFlatDefenseAtQ20(
        item.defenses.evasion,
        item.quality,
        calc?.evasion?.q20Total,
      )
    : undefined;
  const q20Es = isModifiable
    ? projectFlatDefenseAtQ20(
        item.defenses.energyShield,
        item.quality,
        calc?.energyShield?.q20Total,
      )
    : undefined;
  const q20Ward = isModifiable ? item.defenses.q20RunicWard : undefined;
  const q20Spirit = isModifiable ? item.defenses.q20Spirit : undefined;

  const hasDefQ20 =
    isModifiable &&
    (isValidNumber(q20Ar) ||
      isValidNumber(q20Ev) ||
      isValidNumber(q20Es) ||
      isValidNumber(q20Ward));

  const hasWeaponQ20 = isModifiable && isValidNumber(item.weapon?.q20TotalDps);
  const hasSpiritQ20 = isModifiable && isValidNumber(q20Spirit);
  const hasCatalystQ =
    Boolean(onChangeCatalystProjection) && canProjectCatalystQuality(item);
  const maxCatalystQ = getMaxCatalystQuality(item);

  const handleToggleDefQ20 = () => {
    const nextQ20 = !useQ20Projection;
    setUseQ20Projection(nextQ20);

    const arVal =
      nextQ20 && isValidNumber(q20Ar) ? q20Ar : item.defenses.armour;
    const evVal =
      nextQ20 && isValidNumber(q20Ev) ? q20Ev : item.defenses.evasion;
    const esVal =
      nextQ20 && isValidNumber(q20Es) ? q20Es : item.defenses.energyShield;

    onChangeToggles({
      ...toggles,
      minArmour:
        arVal !== undefined ? String(Math.floor(arVal * 0.85)) : toggles.minArmour,
      minEvasion:
        evVal !== undefined ? String(Math.floor(evVal * 0.85)) : toggles.minEvasion,
      minEnergyShield:
        esVal !== undefined
          ? String(Math.floor(esVal * 0.85))
          : toggles.minEnergyShield,
    });
  };

  const handleToggleWeaponQ20 = () => {
    const nextQ20 = !useQ20Projection;
    setUseQ20Projection(nextQ20);
    if (!item.weapon) return;
    const dpsVal =
      nextQ20 && isValidNumber(item.weapon.q20TotalDps)
        ? item.weapon.q20TotalDps
        : item.weapon.totalDps;
    const pDpsVal =
      nextQ20 && isValidNumber(item.weapon.q20PDps)
        ? item.weapon.q20PDps
        : item.weapon.pDps;
    onChangeToggles({
      ...toggles,
      minTotalDps: String(Math.floor(dpsVal * 0.85)),
      minPDps: pDpsVal > 0 ? String(Math.floor(pDpsVal * 0.85)) : toggles.minPDps,
    });
  };

  const showTwoLineHeader =
    isUnique && Boolean(item.baseType) && item.baseType !== item.name;

  const headerPrimary =
    isUnique || isGem ? item.name || item.baseType : item.baseType || item.name;

  const canToggleBase =
    !isUnique &&
    item.rarity !== "Currency" &&
    !isGem &&
    Boolean(item.baseType);

  const displayedAr =
    useQ20Projection && isValidNumber(q20Ar) ? q20Ar : item.defenses.armour;
  const displayedEv =
    useQ20Projection && isValidNumber(q20Ev) ? q20Ev : item.defenses.evasion;
  const displayedEs =
    useQ20Projection && isValidNumber(q20Es)
      ? q20Es
      : item.defenses.energyShield;
  const displayedWard =
    useQ20Projection && isValidNumber(q20Ward)
      ? q20Ward
      : item.defenses.runicWard;
  const displayedSpirit =
    useQ20Projection && isValidNumber(q20Spirit)
      ? q20Spirit
      : item.defenses.spirit;
  const displayedDps =
    useQ20Projection && isValidNumber(item.weapon?.q20TotalDps)
      ? item.weapon!.q20TotalDps
      : item.weapon?.totalDps;
  const displayedPDps =
    useQ20Projection && isValidNumber(item.weapon?.q20PDps)
      ? item.weapon!.q20PDps
      : item.weapon?.pDps;
  const displayedAvgHit =
    useQ20Projection && isValidNumber(item.weapon?.q20AvgHit)
      ? item.weapon!.q20AvgHit
      : item.weapon?.avgHit;

  const headerModifierClasses = [
    item.isRuneforged ? "header-runeforged" : "",
    item.isDesecrated ? "header-desecrated" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={`eval-item-top ${rarityClass} ${headerModifierClasses}`}>
      {/* Authentic PoE 2 Ornate 3-Slice Sprite Header */}
      <div
        role={canToggleBase ? "button" : undefined}
        tabIndex={canToggleBase ? 0 : undefined}
        className={`poe2-sprite-header eval-sprite-header ${
          showTwoLineHeader ? "two-line" : "one-line"
        } ${canToggleBase ? "is-clickable" : ""} ${
          canToggleBase && toggles.useBaseType ? "base-active" : ""
        }`}
        onClick={() => {
          if (canToggleBase) {
            onChangeToggles({
              ...toggles,
              useBaseType: !toggles.useBaseType,
            });
          }
        }}
        onKeyDown={(e) => {
          if (canToggleBase && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onChangeToggles({
              ...toggles,
              useBaseType: !toggles.useBaseType,
            });
          }
        }}
        title={
          canToggleBase
            ? toggles.useBaseType
              ? `Base Type filter ON (${item.baseType}) — click to search any ${item.itemClass}`
              : `Base Type filter OFF — click to restrict to ${item.baseType}`
            : item.name
        }
      >
        <div className="poe2-sprite-left" />
        <div className="poe2-sprite-middle">
          <div className="poe2-bar-text">
            <div className="poe2-bar-name">{headerPrimary}</div>
            {showTwoLineHeader && (
              <div className="poe2-bar-base">{item.baseType}</div>
            )}
          </div>
        </div>
        <div className="poe2-sprite-right" />
      </div>

      {/* Centered PoE 2 Tooltip Property Lines */}
      {!isGem && (
        <div className="eval-props-stack">
          {/* Compact top metadata row: Rarity (hidden on Unique) + iLvl + Sockets + Quality */}
          <div className="eval-meta-pills-row">
            {!isUnique &&
              item.rarity !== "Unknown" &&
              item.rarity !== "Currency" && (
                <button
                  type="button"
                  className={`eval-prop-pill ${toggles.useRarity ? "active" : ""}`}
                  onClick={() =>
                    onChangeToggles({
                      ...toggles,
                      useRarity: !toggles.useRarity,
                    })
                  }
                  title="Click to toggle Rarity filter"
                >
                  <span className="eval-prop-lbl">RARITY:</span>
                  <strong
                    className={`eval-prop-val eval-rarity-${item.rarity.toLowerCase()}`}
                  >
                    {item.rarity}
                  </strong>
                </button>
              )}

            {item.itemLevel !== undefined && (
              <div
                className={`eval-prop-pill ${toggles.useItemLevel ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="eval-prop-toggle"
                  onClick={() =>
                    onChangeToggles({
                      ...toggles,
                      useItemLevel: !toggles.useItemLevel,
                    })
                  }
                  title="Click to toggle minimum Item Level filter"
                >
                  <span className="eval-prop-lbl">ILVL:</span>
                  <strong className="eval-prop-val">{item.itemLevel}</strong>
                </button>
                {toggles.useItemLevel && (
                  <input
                    type="number"
                    className="eval-inline-input"
                    value={toggles.minItemLevel}
                    placeholder="min"
                    title="Min Item Level • Scroll ±1 | Shift ±5"
                    onClick={(e) => e.stopPropagation()}
                    onWheel={(e) => {
                      e.stopPropagation();
                      e.currentTarget.blur();
                      const next = stepNumericByWheel(
                        toggles.minItemLevel,
                        item.itemLevel,
                        e.deltaY,
                        { shiftKey: e.shiftKey },
                        { min: 1, max: 100, allowDecimal: false },
                      );
                      onChangeToggles({
                        ...toggles,
                        useItemLevel: true,
                        minItemLevel: next,
                      });
                    }}
                    onChange={(e) =>
                      onChangeToggles({
                        ...toggles,
                        useItemLevel: true,
                        minItemLevel: e.target.value,
                      })
                    }
                  />
                )}
              </div>
            )}

            {item.sockets !== undefined && item.sockets > 0 && (
              <div
                className={`eval-prop-pill ${toggles.useSockets ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="eval-prop-toggle"
                  onClick={() =>
                    onChangeToggles({
                      ...toggles,
                      useSockets: !toggles.useSockets,
                    })
                  }
                  title="Click to toggle minimum Rune Sockets filter"
                >
                  <span className="eval-prop-lbl">SOCKETS:</span>
                  <strong className="eval-prop-val">{item.sockets}</strong>
                </button>
                {toggles.useSockets && (
                  <input
                    type="number"
                    className="eval-inline-input"
                    value={toggles.minSockets}
                    placeholder="min"
                    title="Min Rune Sockets • Scroll ±1"
                    onClick={(e) => e.stopPropagation()}
                    onWheel={(e) => {
                      e.stopPropagation();
                      e.currentTarget.blur();
                      const next = stepNumericByWheel(
                        toggles.minSockets,
                        item.sockets ?? 1,
                        e.deltaY,
                        { shiftKey: false },
                        { min: 0, max: 6, allowDecimal: false },
                      );
                      onChangeToggles({
                        ...toggles,
                        useSockets: true,
                        minSockets: next,
                      });
                    }}
                    onChange={(e) =>
                      onChangeToggles({
                        ...toggles,
                        useSockets: true,
                        minSockets: e.target.value,
                      })
                    }
                  />
                )}
              </div>
            )}

            {((item.quality !== undefined && item.quality > 0) ||
              toggles.useQuality) && (() => {
              const shortQualType = item.qualityType
                ?.replace(/\s+Modifiers$/i, "")
                .trim();
              return (
                <div
                  className={`eval-prop-pill ${toggles.useQuality ? "active" : ""}`}
                >
                  <button
                    type="button"
                    className="eval-prop-toggle"
                    onClick={() =>
                      onChangeToggles({
                        ...toggles,
                        useQuality: !toggles.useQuality,
                      })
                    }
                    title={
                      item.qualityType
                        ? `Quality (${item.qualityType}): +${item.quality ?? 0}% • Click to toggle minimum Quality filter`
                        : "Click to toggle minimum Quality filter"
                    }
                  >
                    <span className="eval-prop-lbl">
                      {shortQualType ? `Q (${shortQualType}):` : "Q:"}
                    </span>
                    <strong className="eval-prop-val eval-val-blue">
                      +{item.quality ?? 0}%
                    </strong>
                  </button>
                  {toggles.useQuality && (
                    <input
                      type="number"
                      min={0}
                      max={50}
                      className="eval-inline-input"
                      value={toggles.minQuality}
                      placeholder="min"
                      title="Min Quality % • Scroll ±1 | Shift ±5"
                      onClick={(e) => e.stopPropagation()}
                      onWheel={(e) => {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        const next = stepNumericByWheel(
                          toggles.minQuality,
                          item.quality ?? 0,
                          e.deltaY,
                          { shiftKey: e.shiftKey },
                          { min: 0, max: 50, allowDecimal: false },
                        );
                        onChangeToggles({
                          ...toggles,
                          useQuality: true,
                          minQuality: next,
                        });
                      }}
                      onChange={(e) =>
                        onChangeToggles({
                          ...toggles,
                          useQuality: true,
                          minQuality: e.target.value,
                        })
                      }
                    />
                  )}
                </div>
              );
            })()}
          </div>

          {/* Weapon DPS Centered Strip + Q20% Toggle */}
          {item.weapon && (
            <div className="eval-combat-strip">
              <div className="eval-def-row">
                <button
                  type="button"
                  className={`eval-prop-pill ${toggles.useTotalDps ? "active" : ""}`}
                  onClick={() =>
                    onChangeToggles({
                      ...toggles,
                      useTotalDps: !toggles.useTotalDps,
                    })
                  }
                  title={`Total DPS ${displayedDps} (APS ${item.weapon.aps ?? "-"}, Crit ${item.weapon.crit ?? "-"}%) • Click to filter`}
                >
                  <span className="eval-prop-lbl">DPS:</span>
                  <strong className="eval-prop-val eval-val-gold">
                    {displayedDps}
                  </strong>
                </button>
                {hasWeaponQ20 && (
                  <button
                    type="button"
                    className={`eval-q20-btn ${useQ20Projection ? "active" : ""}`}
                    onClick={handleToggleWeaponQ20}
                    title={`Toggle 20% Quality DPS projection (${item.weapon.q20TotalDps})`}
                  >
                    Q 20%
                  </button>
                )}
              </div>
              <div className="eval-sub-metrics">
                {displayedPDps !== undefined && displayedPDps > 0 && (
                  <span>
                    pDPS <strong>{displayedPDps}</strong>
                  </span>
                )}
                {item.weapon.eDps > 0 && (
                  <span className="eval-val-blue">
                    eDPS <strong>{item.weapon.eDps}</strong>
                  </span>
                )}
                {item.weapon.cDps > 0 && (
                  <span className="eval-val-chaos">
                    cDPS <strong>{item.weapon.cDps}</strong>
                  </span>
                )}
                <span
                  className="eval-val-teal"
                  title={`Average Hit (no Attack Speed): ${displayedAvgHit ?? item.weapon.avgHit}${
                    item.weapon.noAsDps !== undefined
                      ? ` | Base-AS DPS: ${item.weapon.noAsDps}`
                      : ""
                  }`}
                >
                  NoAS{" "}
                  <strong>{item.weapon.noAsDps ?? displayedAvgHit ?? item.weapon.avgHit}</strong>
                </span>
              </div>
            </div>
          )}

          {/* Armour Defenses Centered Strip + Q20% Toggle + Runic Ward */}
          {hasDefenses && (
            <div className="eval-combat-strip">
              <div className="eval-def-row">
                {displayedAr !== undefined && (
                  <button
                    type="button"
                    className={`eval-prop-pill ${toggles.useArmour ? "active" : ""}`}
                    onClick={() =>
                      onChangeToggles({
                        ...toggles,
                        useArmour: !toggles.useArmour,
                      })
                    }
                    title={formatDefenseTooltip("Armour", calc?.armour)}
                  >
                    <span className="eval-prop-lbl">AR:</span>
                    <strong className="eval-prop-val">{displayedAr}</strong>
                  </button>
                )}
                {displayedEv !== undefined && (
                  <button
                    type="button"
                    className={`eval-prop-pill ${toggles.useEvasion ? "active" : ""}`}
                    onClick={() =>
                      onChangeToggles({
                        ...toggles,
                        useEvasion: !toggles.useEvasion,
                      })
                    }
                    title={formatDefenseTooltip("Evasion", calc?.evasion)}
                  >
                    <span className="eval-prop-lbl">EV:</span>
                    <strong className="eval-prop-val">{displayedEv}</strong>
                  </button>
                )}
                {displayedEs !== undefined && (
                  <button
                    type="button"
                    className={`eval-prop-pill ${toggles.useEnergyShield ? "active" : ""}`}
                    onClick={() =>
                      onChangeToggles({
                        ...toggles,
                        useEnergyShield: !toggles.useEnergyShield,
                      })
                    }
                    title={formatDefenseTooltip(
                      "Energy Shield",
                      calc?.energyShield,
                    )}
                  >
                    <span className="eval-prop-lbl">ES:</span>
                    <strong className="eval-prop-val eval-val-blue">
                      {displayedEs}
                    </strong>
                  </button>
                )}
                {displayedWard !== undefined && (
                  <span
                    className="eval-prop-pill is-static"
                    title={
                      q20Ward !== undefined
                        ? `Runic Ward: ${item.defenses.runicWard} | @20%Q: ${q20Ward}`
                        : "Runic Ward"
                    }
                  >
                    <span className="eval-prop-lbl">WARD:</span>
                    <strong className="eval-prop-val eval-val-teal">
                      {displayedWard}
                    </strong>
                  </span>
                )}
                {hasDefQ20 && (
                  <button
                    type="button"
                    className={`eval-q20-btn ${useQ20Projection ? "active" : ""}`}
                    onClick={handleToggleDefQ20}
                    title="Toggle 20% Quality defense projection for display & min filters"
                  >
                    Q 20%
                  </button>
                )}
              </div>

              {hasNoRuneDef && (
                <div className="eval-sub-metrics eval-val-teal">
                  <span>No Rune:</span>
                  {noRuneAr !== undefined && (
                    <span>
                      AR <strong>{noRuneAr}</strong>
                    </span>
                  )}
                  {noRuneEv !== undefined && (
                    <span>
                      EV <strong>{noRuneEv}</strong>
                    </span>
                  )}
                  {noRuneEs !== undefined && (
                    <span>
                      ES <strong>{noRuneEs}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Ring & Amulet Catalyst Quality Projection (Q 20% / Q 40% for Breach Ring) */}
          {hasCatalystQ && catalystProj && onChangeCatalystProjection && (
            <div className="eval-def-row">
              <button
                type="button"
                className={`eval-q20-btn ${catalystProj.enabled ? "active" : ""}`}
                onClick={() =>
                  onChangeCatalystProjection(
                    !catalystProj.enabled,
                    catalystProj.catalyst,
                  )
                }
                title={`Toggle +${maxCatalystQ}% Catalyst Quality projection (${catalystProj.catalyst}) on matching mods & pseudo totals`}
              >
                Q {maxCatalystQ}%
              </button>
              <select
                className="eval-catalyst-select"
                value={catalystProj.catalyst}
                onChange={(e) =>
                  onChangeCatalystProjection(
                    true,
                    e.target.value as CatalystType,
                  )
                }
                title="Select Catalyst type for Quality projection"
              >
                {catalystProj.catalyst === "Life and Mana" && (
                  <option value="Life and Mana">Life &amp; Mana</option>
                )}
                {CATALYST_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Misc Core Props (Spirit / Block / Stack) */}
          {!hasDefenses &&
            !item.weapon &&
            (displayedSpirit !== undefined ||
              item.defenses.block !== undefined ||
              item.stackSize !== undefined) && (
              <div className="eval-def-row">
                {displayedSpirit !== undefined && (
                  <span
                    className="eval-prop-static"
                    title={
                      q20Spirit !== undefined
                        ? `Spirit: ${item.defenses.spirit} | @20%Q: ${q20Spirit}`
                        : undefined
                    }
                  >
                    SPIRIT: <strong>{displayedSpirit}</strong>
                  </span>
                )}
                {hasSpiritQ20 && (
                  <button
                    type="button"
                    className={`eval-q20-btn ${useQ20Projection ? "active" : ""}`}
                    onClick={() => setUseQ20Projection((v) => !v)}
                    title={`Toggle 20% Quality Spirit projection (${q20Spirit})`}
                  >
                    Q 20%
                  </button>
                )}
                {item.defenses.block !== undefined && (
                  <span className="eval-prop-static">
                    BLOCK: <strong>{item.defenses.block}%</strong>
                  </span>
                )}
                {item.stackSize !== undefined && (
                  <span className="eval-prop-static">
                    STACK: <strong>{item.stackSize}</strong>
                  </span>
                )}
              </div>
            )}
        </div>
      )}
    </div>
  );
});
