/**
 * หน้าต่างสร้างข้อความกรอง Stash สำหรับ Waystone (Map) และ Tablet
 * - เปิดใช้งานได้แม้ไม่ได้เข้าเกม PoE 2, ลากย้ายข้ามจอได้ และบันทึกตำแหน่งล่าสุดไว้อัตโนมัติ (map_position.json)
 * - มีปุ่ม Pin (หมุด) สำหรับปักหมุดค้างไว้บนจอเกมโดยไม่แย่งปุ่ม Spacebar กลิ้งหลบใน PoE 2
 * - สลับระหว่างแท็บ MAP (MapCheckPanel) และแท็บ TABLET (TabletCheckPanel)
 */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppSettings,
  MapCheckConfig,
  SavedMapProfile,
  SavedTabletProfile,
  TabletCheckConfig,
} from "../types/poe2";
import {
  loadSavedSettings,
  makeHeaderDragHandler,
  saveAndBroadcastSettings,
  useOverlayCloseKeys,
} from "../services/settingsStore";
import {
  applyPatchDataPack,
  restoreCachedPatchDataPack,
  validatePatchDataPack,
} from "../services/patchDataPack";
import { MapCheckPanel } from "./MapCheckPanel";
import { TabletCheckPanel } from "./TabletCheckPanel";
import { OverlayResizeHandles } from "./OverlayResizeHandles";

const MAP_PINNED_KEY = "sykcheck_map_pinned_v1";

function loadMapPinned(): boolean {
  try {
    return localStorage.getItem(MAP_PINNED_KEY) === "1";
  } catch {
    return false;
  }
}

function PinIcon({ pinned }: { pinned: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill={pinned ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{
        transform: pinned ? "rotate(0deg)" : "rotate(45deg)",
        transition: "transform 0.14s ease",
      }}
      aria-hidden="true"
    >
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  );
}

export function MapTabletWindow() {
  const [settings, setSettings] = useState<AppSettings>(loadSavedSettings);
  const [activeTab, setActiveTab] = useState<"map" | "tablet">("map");
  const [pinned, setPinned] = useState<boolean>(loadMapPinned);
  const [statusNote, setStatusNote] = useState<string>(
    "Copy filter & paste (Ctrl+V) in Stash",
  );

  useOverlayCloseKeys("map_tablet", pinned);

  useEffect(() => {
    void invoke("set_map_pinned", { pinned }).catch(() => {});
  }, [pinned]);

  const togglePin = () => {
    setPinned((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MAP_PINNED_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      setStatusNote(
        next
          ? "Pinned on top of PoE2 (stays open when clicking game)"
          : "Unpinned (auto-hides when clicking game)",
      );
      return next;
    });
  };

  useEffect(() => {
    restoreCachedPatchDataPack();
    let disposed = false;
    const cleanups: Array<() => void> = [];
    const register = (p: Promise<() => void>) => {
      void p.then((u) => {
        if (disposed) u();
        else cleanups.push(u);
      });
    };

    register(
      listen<AppSettings>("poe2:settings-updated", (e) => {
        if (e.payload) setSettings(e.payload);
      }),
    );

    register(
      listen<unknown>("poe2:patch-data-updated", (e) => {
        const validated = e.payload ? validatePatchDataPack(e.payload) : null;
        applyPatchDataPack(validated, validated ? "remote" : "bundled");
      }),
    );

    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  const persist = (next: AppSettings) => {
    setSettings(next);
    void saveAndBroadcastSettings(next);
  };

  const handleUpdateMapCheck = (next: MapCheckConfig) =>
    persist({ ...settings, mapCheck: next });
  const handleUpdateMapProfiles = (next: SavedMapProfile[]) =>
    persist({ ...settings, mapProfiles: next });
  const handleUpdateTabletCheck = (next: TabletCheckConfig) =>
    persist({ ...settings, tabletCheck: next });
  const handleUpdateTabletProfiles = (next: SavedTabletProfile[]) =>
    persist({ ...settings, tabletProfiles: next });

  const uiZoom = Math.max(0.82, Math.min(1.38, settings.fontSize / 13));

  return (
    <div className="overlay-shell">
      <OverlayResizeHandles />

      <div className="min-frame" style={{ zoom: uiZoom }}>
        <header
          className="min-topbar"
          onMouseDown={makeHeaderDragHandler("map_tablet")}
        >
          <div className="min-brand">
            <div className="min-mode-pills">
              <button
                type="button"
                className={`mode-pill ${activeTab === "map" ? "active" : ""}`}
                onClick={() => setActiveTab("map")}
              >
                MAP
              </button>
              <button
                type="button"
                className={`mode-pill ${activeTab === "tablet" ? "active" : ""}`}
                onClick={() => setActiveTab("tablet")}
              >
                TABLET
              </button>
            </div>
            <span className="min-league">Stash Filter</span>
            {pinned && <span className="pin-badge">PINNED</span>}
          </div>

          <div className="header-actions">
            <button
              type="button"
              className={`min-icon-btn pin-icon-btn ${pinned ? "pinned" : ""}`}
              onClick={togglePin}
              title={
                pinned
                  ? "Unpin window (allow auto-hide on click / Space)"
                  : "Pin on top of game (stay open while clicking PoE2)"
              }
            >
              <PinIcon pinned={pinned} />
            </button>
            <button
              type="button"
              className="min-icon-btn"
              onClick={() => void invoke("open_window", { label: "settings" })}
              title="Open Settings"
            >
              ⚙
            </button>
            <button
              type="button"
              className="min-icon-btn"
              onClick={() =>
                void invoke("hide_window", {
                  label: "map_tablet",
                  refocusGame: true,
                })
              }
              title={pinned ? "Hide (Alt+M)" : "Hide (Space / Esc)"}
            >
              —
            </button>
          </div>
        </header>

        <main className="overlay-body">
          <div className="map-view-scroll">
            {activeTab === "map" ? (
              <MapCheckPanel
                config={settings.mapCheck}
                profiles={settings.mapProfiles}
                onChange={handleUpdateMapCheck}
                onChangeProfiles={handleUpdateMapProfiles}
                onNotify={setStatusNote}
              />
            ) : (
              <TabletCheckPanel
                config={settings.tabletCheck}
                profiles={settings.tabletProfiles}
                onChange={handleUpdateTabletCheck}
                onChangeProfiles={handleUpdateTabletProfiles}
                onNotify={setStatusNote}
              />
            )}
          </div>
        </main>

        <footer className="min-footer">
          <div className="footer-left">
            <img
              src="/app-icon.png"
              alt="sykCheck"
              className="footer-app-icon"
            />
            <span className="footer-status" title={statusNote}>
              {statusNote}
            </span>
          </div>
          {pinned && <span className="pin-footer-tag">Pinned On Top</span>}
        </footer>
      </div>
    </div>
  );
}
