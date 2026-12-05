/**
 * หน้าต่างหลักของ sykCheck (Price Check Overlay)
 * โครงสร้างหน้าจอจากบนลงล่าง:
 * 1. OverlayHeader   — แถบด้านบน (โลโก้, ชื่อลีก, ปุ่มพับส่วนไอเทม, ตั้งค่า, ปิด)
 * 2. แบนเนอร์แจ้งเตือน — อัปเดตเวอร์ชันใหม่ / Cooldown 429 / ซิงก์ข้อมูลไม่สำเร็จ
 * 3. FilterPanel     — การ์ดไอเทมด้านบน (ชื่อไอเทม, ค่าสถานะ, รายการ Mod)
 * 4. ListingTable    — ราคาประเมิน, ตัวกรองตลาด, และตารางรายการสินค้าที่ขายอยู่
 * 5. Footer          — สถานะเชื่อมต่อเกม PoE 2 และโควตา Trade API
 */
import { invoke } from "@tauri-apps/api/core";
import { useOverlayCloseKeys } from "./services/settingsStore";
import { usePriceCheck } from "./hooks/usePriceCheck";
import { useUpdater } from "./hooks/useUpdater";
import { OverlayHeader } from "./components/OverlayHeader";
import { FilterPanel } from "./components/FilterPanel";
import { ListingTable } from "./components/ListingTable";
import { OverlayResizeHandles } from "./components/OverlayResizeHandles";
import "./App.css";

const QUICK_SAMPLE_BOW = `Item Class: Bows
Rarity: Rare
Blight Needle
Dualstring Bow
--------
Physical Damage: 92-178 (augmented)
Elemental Damage: 28-56 (augmented)
Critical Hit Chance: 5.00%
Attacks per Second: 1.38 (augmented)
--------
Sockets: S S
--------
Item Level: 79
--------
{ Implicit Modifier }
Bow Attacks fire an additional Arrow (implicit)
--------
{ Prefix Modifier "Tyrannical" (Tier: 2) — Damage, Physical, Attack }
112(110-134)% increased Physical Damage
{ Prefix Modifier "Flaring" (Tier: 1) — Damage, Physical, Attack }
Adds 18(15-22) to 34(28-40) Physical Damage
{ Prefix Modifier "Incinerating" (Tier: 2) — Damage, Elemental, Fire, Attack }
Adds 28(25-32) to 56(50-62) Fire Damage
{ Suffix Modifier "of Celebration" (Tier: 2) — Attack, Speed }
15(14-16)% increased Attack Speed
{ Suffix Modifier "of the Ranger" (Tier: 1) — Gem }
+2 to Level of all Projectile Skills`;

const QUICK_SAMPLE_BOOTS = `Item Class: Boots
Rarity: Rare
Rune Goad
Wanderer Shoes
--------
Quality: +20% (augmented)
Evasion Rating: 210 (augmented)
Energy Shield: 81 (augmented)
--------
Sockets: S S
--------
Item Level: 82
--------
{ Implicit Modifier }
5% increased Movement Speed (implicit)
--------
{ Rune Modifier }
20% increased Armour, Evasion and Energy Shield (rune)
--------
{ Prefix Modifier "Cheetah's" (Tier: 1) }
35% increased Movement Speed (fractured)
{ Prefix Modifier "Seraphim's" (Tier: 1) }
92(92-100)% increased Evasion and Energy Shield
{ Prefix Modifier "Sapphire" (Tier: 2) }
+93(90-104) to maximum Mana
{ Suffix Modifier "of the Magpie" (Tier: 1) }
17(15-18)% increased Rarity of Items found
{ Suffix Modifier "of the Tempest" (Tier: 3) }
+31(31-35)% to Lightning Resistance`;

const QUICK_SAMPLE_GEM = `Item Class: Skill Gems
Rarity: Gem
Spark
--------
Level: 20 (Max)
Quality: +20% (augmented)
--------
Item Level: 82`;

const QUICK_SAMPLE_MAGEBLOOD = `Item Class: Belts
Rarity: Unique
Mageblood
Utility Belt
--------
Item Level: 80
--------
{ Implicit Modifier }
20% of Flask Recovery applied Instantly (implicit)
{ Implicit Modifier }
Has 2(1-3) Charm Slots (implicit)
--------
All Mage's Legacies have 46(25-50)% increased effect per duplicate Mage's Legacy you have
Legacy of Granite(Armour) — Unscalable Value
Legacy of Bismuth(All Elemental Resistances) — Unscalable Value
Legacy of Granite(Armour) — Unscalable Value
Legacy of Quicksilver(Movement Speed) — Unscalable Value`;

function App() {
  useOverlayCloseKeys("main");

  const {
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
    handleApplyRollPercent,
    handleSelectModVariant,
    catalystProj,
    handleChangeCatalystProjection,
  } = usePriceCheck();

  const {
    pendingUpdate,
    updateDismissed,
    updatingStatus,
    dismissUpdate,
    installUpdate,
  } = useUpdater(setStatusNote);

  const uiZoom = Math.max(0.82, Math.min(1.38, settings.fontSize / 13));

  return (
    <div className="overlay-shell pc-flush-top">
      <OverlayResizeHandles />

      <div className="min-frame" style={{ zoom: uiZoom }}>
        {/* === 1. แถบหัวด้านบนของหน้าต่าง Price Check === */}
        <OverlayHeader
          item={item}
          league={settings.league}
          filtersCollapsed={filtersCollapsed}
          onToggleFilters={handleToggleFilters}
        />

        {/* === 2. แบนเนอร์แจ้งอัปเดตเวอร์ชันใหม่ (Auto-Updater) === */}
        {pendingUpdate && !updateDismissed && (
          <div className="update-banner">
            <span className="update-banner-text">
              New update <strong>v{pendingUpdate.version}</strong> available
            </span>
            <div className="update-banner-actions">
              <button
                type="button"
                className="tiny-btn update-install-btn"
                disabled={Boolean(updatingStatus)}
                onClick={() => void installUpdate()}
              >
                {updatingStatus ?? "Update & Restart"}
              </button>
              {!updatingStatus && (
                <button
                  type="button"
                  className="min-icon-btn"
                  onClick={dismissUpdate}
                  title="Dismiss"
                >
                  ×
                </button>
              )}
            </div>
          </div>
        )}

        {/* === 3. แบนเนอร์นับถอยหลังเวลาติด Rate Limit / Cooldown === */}
        {cooldownBanner && (
          <div
            className={`cooldown-banner ${cooldownBanner.is429 ? "is-429" : ""}`}
          >
            <span className="cooldown-dot" />
            <span>{cooldownBanner.message}</span>
          </div>
        )}

        {/* === 4. พื้นที่เนื้อหาหลัก (ข้อมูลไอเทม + รายการ Mod + ตารางราคา) === */}
        <main className="overlay-body">
          {/* แบนเนอร์แจ้งเตือนเมื่อซิงก์ข้อมูล Trade2 ไม่สำเร็จ */}
          {metadataError && (
            <div className="metadata-banner" title={metadataError}>
              <span>
                Trade2 metadata sync failed:{" "}
                {metadataError.length > 90
                  ? `${metadataError.slice(0, 90)}…`
                  : metadataError}
              </span>
              <button
                type="button"
                className="tiny-btn"
                onClick={() => void syncMetadata(true)}
              >
                Retry
              </button>
            </div>
          )}

          {item && toggles ? (
            <>
              {!filtersCollapsed && (
                <FilterPanel
                  item={item}
                  toggles={toggles}
                  onChangeToggles={handleChangeToggles}
                  onToggleMod={handleToggleMod}
                  onSelectAllMods={handleSelectAllMods}
                  onApplyRollPercent={handleApplyRollPercent}
                  onSelectModVariant={handleSelectModVariant}
                  catalystProj={catalystProj}
                  onChangeCatalystProjection={handleChangeCatalystProjection}
                  onSearch={handleSearchNow}
                />
              )}
              <ListingTable
                item={item}
                toggles={toggles}
                result={searchResult}
                mods={item.mods}
                currencyMap={metadata?.currencyMap}
                ninjaSnapshot={ninjaSnapshot}
                loading={searching}
                loadingMore={loadingMore}
                error={searchError}
                filtersDirty={filtersDirty}
                onChangeToggles={handleChangeToggles}
                onSearch={handleSearchNow}
                onLoadMore={handleLoadMore}
              />
            </>
          ) : (
            <div className="empty-state">
              <div className="poe-crest">◆</div>
              <div className="empty-title">sykCheck</div>
              <p className="empty-desc">
                Hover an item in Inventory or Stash and press{" "}
                <span className="kbd">{settings.hotkey || "Ctrl+D"}</span> to
                check price &amp; defense. Press{" "}
                <span className="kbd">Space</span> to close.
              </p>

              <div className="empty-actions">
                <button
                  type="button"
                  className="min-primary-btn"
                  onClick={() => void handleReadClipboard()}
                >
                  Check Clipboard
                </button>
                <button
                  type="button"
                  className="min-ghost-btn"
                  onClick={() =>
                    void invoke("open_window", { label: "map_tablet" })
                  }
                >
                  Map &amp; Tablet
                </button>
              </div>

              <div className="quick-samples">
                <span className="quick-samples-label">Sample:</span>
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => void handleRawItemText(QUICK_SAMPLE_BOOTS)}
                >
                  Fractured Boots
                </button>
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => void handleRawItemText(QUICK_SAMPLE_BOW)}
                >
                  Rare Bow
                </button>
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => void handleRawItemText(QUICK_SAMPLE_GEM)}
                >
                  Lv20 Gem
                </button>
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => void handleRawItemText(QUICK_SAMPLE_MAGEBLOOD)}
                >
                  Mageblood
                </button>
              </div>

              {searchError && (
                <div className="listings-error">{searchError}</div>
              )}
            </div>
          )}
        </main>

        {/* === 5. แถบสถานะด้านล่าง (สถานะเชื่อมต่อ PoE 2 + โควตา API 5 นาที) === */}
        <footer className="min-footer">
          <div className="footer-left">
            <img
              src="/app-icon.png"
              alt="sykCheck"
              className="footer-app-icon"
            />
            <span
              className={`rate-pill ${gameLinked.running ? "rate-ok" : "rate-warn"}`}
              title={
                gameLinked.running
                  ? "Overlay linked to Path of Exile 2 window"
                  : "Waiting for Path of Exile 2"
              }
            >
              {gameLinked.running ? "PoE2" : "Idle"}
            </span>
            {rateStatus && (
              <span
                className={`rate-pill ${
                  rateStatus.waitMs > 0 ||
                  rateStatus.usedHits >= rateStatus.maxHits - 2
                    ? "rate-warn"
                    : "rate-ok"
                }`}
                title="Safe 5-Minute Trade API Budget (prevents Cloudflare 429)"
              >
                {rateStatus.waitMs > 0
                  ? `${Math.ceil(rateStatus.waitMs / 1000)}s`
                  : `${rateStatus.usedHits}/${rateStatus.maxHits}`}
              </span>
            )}
            <span className="footer-status" title={statusNote}>
              {metadataLoading ? "Syncing..." : statusNote}
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default App;
