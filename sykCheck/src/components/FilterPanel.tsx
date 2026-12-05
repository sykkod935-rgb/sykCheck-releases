/**
 * การ์ดรวมส่วนคัดกรองไอเทมด้านบนของหน้าต่าง Price Check
 * - แสดง ItemSummary (ชื่อไอเทม + ค่าสถานะพื้นฐาน)
 * - ถ้าเป็น Skill/Support Gem: แสดงกล่องกรอง Level, Quality และสถานะ Corrupted
 * - ถ้าเป็นอุปกรณ์/ไอเทมทั่วไป: แสดง ModList (รายการ Mod ที่เลือกกรองได้)
 */
import { memo } from "react";
import type {
  ParsedItem,
  SearchFilterToggles,
} from "../types/poe2";
import { ItemSummary } from "./ItemSummary";
import { ModList } from "./ModList";
import { stepNumericByWheel } from "../services/modHelpers";
import type { CatalystType } from "../services/qualityProjection";

interface Props {
  item: ParsedItem;
  toggles: SearchFilterToggles;
  onChangeToggles: (next: SearchFilterToggles) => void;
  onToggleMod: (modId: string) => void;
  onSelectAllMods: (enabled: boolean) => void;
  onApplyRollPercent: (percent: number | null) => void;
  onSelectModVariant?: (
    modId: string,
    statId: string,
    label: string,
    optionId?: number | string,
  ) => void;
  catalystProj?: { enabled: boolean; catalyst: CatalystType };
  onChangeCatalystProjection?: (enabled: boolean, catalyst: CatalystType) => void;
  onSearch: () => void;
}

export const FilterPanel = memo(function FilterPanel({
  item,
  toggles,
  onChangeToggles,
  onToggleMod,
  onSelectAllMods,
  onApplyRollPercent,
  onSelectModVariant,
  catalystProj,
  onChangeCatalystProjection,
  onSearch,
}: Props) {
  const isGem =
    item.rarity === "Gem" || item.itemClass.toLowerCase().includes("gem");

  const toggleCorrupted = () => {
    onChangeToggles({
      ...toggles,
      corrupted: toggles.corrupted === "yes" ? "any" : "yes",
    });
  };

  const toggleFractured = () => {
    onChangeToggles({
      ...toggles,
      fractured: toggles.fractured === "yes" ? "any" : "yes",
    });
  };

  const toggleSanctified = () => {
    onChangeToggles({
      ...toggles,
      sanctified: toggles.sanctified === "yes" ? "any" : "yes",
    });
  };

  return (
    <section className="poe-eval-card">
      <ItemSummary
        item={item}
        toggles={toggles}
        onChangeToggles={onChangeToggles}
        catalystProj={catalystProj}
        onChangeCatalystProjection={onChangeCatalystProjection}
      />

      {isGem ? (
        <div className="eval-gem-body">
          <div className="gem-filters-grid">
            <div
              className={`gem-filter-card ${toggles.useGemLevel ? "active" : ""}`}
            >
              <button
                type="button"
                className="gem-filter-toggle"
                onClick={() =>
                  onChangeToggles({
                    ...toggles,
                    useGemLevel: !toggles.useGemLevel,
                  })
                }
                title="Toggle Gem Level filter"
              >
                <span className="gem-filter-label">LEVEL</span>
                <span className="gem-filter-cur">
                  {item.gemLevel !== undefined ? `Lv ${item.gemLevel}` : "Any"}
                </span>
              </button>
              <div className="gem-filter-input-row">
                <span className="gem-input-prefix">≥</span>
                <input
                  type="number"
                  min={1}
                  max={21}
                  className="gem-filter-input"
                  placeholder="min"
                  value={toggles.minGemLevel}
                  title="Min Gem Level • Scroll ±1 | Shift ±5"
                  onWheel={(e) => {
                    e.stopPropagation();
                    e.currentTarget.blur();
                    const next = stepNumericByWheel(
                      toggles.minGemLevel,
                      item.gemLevel ?? 1,
                      e.deltaY,
                      { shiftKey: e.shiftKey },
                      { min: 1, max: 21, allowDecimal: false },
                    );
                    onChangeToggles({
                      ...toggles,
                      useGemLevel: true,
                      minGemLevel: next,
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onSearch();
                    }
                  }}
                  onChange={(e) =>
                    onChangeToggles({
                      ...toggles,
                      useGemLevel: e.target.value.trim() !== "",
                      minGemLevel: e.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div
              className={`gem-filter-card ${toggles.useQuality ? "active" : ""}`}
            >
              <button
                type="button"
                className="gem-filter-toggle"
                onClick={() =>
                  onChangeToggles({
                    ...toggles,
                    useQuality: !toggles.useQuality,
                  })
                }
                title="Toggle Gem Quality filter"
              >
                <span className="gem-filter-label">QUALITY</span>
                <span className="gem-filter-cur gem-qual-cur">
                  +{item.quality ?? 0}%
                </span>
              </button>
              <div className="gem-filter-input-row">
                <span className="gem-input-prefix">≥</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  className="gem-filter-input"
                  placeholder="0"
                  value={toggles.minQuality}
                  title="Min Gem Quality % • Scroll ±1 | Shift ±5"
                  onWheel={(e) => {
                    e.stopPropagation();
                    e.currentTarget.blur();
                    const next = stepNumericByWheel(
                      toggles.minQuality,
                      item.quality ?? 0,
                      e.deltaY,
                      { shiftKey: e.shiftKey },
                      { min: 0, max: 23, allowDecimal: false },
                    );
                    onChangeToggles({
                      ...toggles,
                      useQuality: true,
                      minQuality: next,
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onSearch();
                    }
                  }}
                  onChange={(e) =>
                    onChangeToggles({
                      ...toggles,
                      useQuality: e.target.value.trim() !== "",
                      minQuality: e.target.value,
                    })
                  }
                />
                <span className="gem-input-suffix">%</span>
              </div>
            </div>

            {item.corrupted && (
              <button
                type="button"
                className={`gem-filter-card gem-corrupt-card ${
                  toggles.corrupted === "yes" ? "active state-yes" : ""
                } item-is-corrupted`}
                onClick={toggleCorrupted}
                title="Toggle Corrupted filter"
              >
                <span className="gem-filter-label">STATUS</span>
                <span className="gem-corrupt-val-row">
                  <strong className="gem-corrupt-val">Corrupted</strong>
                </span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {item.isMageblood &&
            item.duplicateLegacyCount !== undefined &&
            item.duplicateLegacyCount > 0 && (
              <div className="eval-mageblood-dup">
                <span>Duplicates:</span>
                <strong>{item.duplicateLegacyCount}</strong>
              </div>
            )}

          <ModList
            item={item}
            mods={item.mods}
            corrupted={toggles.corrupted}
            fractured={toggles.fractured}
            sanctified={toggles.sanctified}
            onToggleCorrupted={toggleCorrupted}
            onToggleFractured={toggleFractured}
            onToggleSanctified={toggleSanctified}
            onToggleMod={onToggleMod}
            onSelectAllMods={onSelectAllMods}
            onApplyRollPercent={onApplyRollPercent}
            onSelectModVariant={onSelectModVariant}
          />
        </>
      )}
    </section>
  );
});
