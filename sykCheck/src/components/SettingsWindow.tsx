/**
 * กรอบหน้าต่างตั้งค่า (Settings Window — เปิดได้ตลอดเวลาแม้ยังไม่ได้เข้าเกม PoE 2)
 * - เปิดอยู่กึ่งกลางจอของจอที่เมาส์อยู่ และสามารถคลิกแถบหัวด้านบนลากย้ายข้ามจอได้อิสระ
 * - ด้านในบรรจุ SettingsDrawer ซึ่งเป็นตัวจัดการ 6 แท็บตั้งค่าทั้งหมด
 */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppSettings, MetadataSummary } from "../types/poe2";
import {
  loadMetadataSummary,
  loadSavedSettings,
  makeHeaderDragHandler,
  saveAndBroadcastSettings,
  useOverlayCloseKeys,
} from "../services/settingsStore";
import { SettingsDrawer } from "./SettingsDrawer";
import { OverlayResizeHandles } from "./OverlayResizeHandles";

export function SettingsWindow() {
  const [settings, setSettings] = useState<AppSettings>(loadSavedSettings);
  const [meta, setMeta] = useState<MetadataSummary>(loadMetadataSummary);

  useOverlayCloseKeys("settings", false, settings.toggleOverlayHotkey);

  useEffect(() => {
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
      listen<MetadataSummary>("poe2:meta-summary", (e) => {
        if (e.payload) setMeta(e.payload);
      }),
    );

    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  const handleClose = () => {
    void invoke("hide_window", { label: "settings", refocusGame: true });
  };

  const handleSaveSettings = async (next: AppSettings) => {
    setSettings(next);
    await saveAndBroadcastSettings(next);
  };

  const handleTestItem = async (rawText: string) => {
    await invoke("open_window", { label: "main" });
    await invoke("broadcast_event", {
      event: "poe2:test-item",
      payload: rawText,
    });
  };

  const handleReadClipboard = async () => {
    await invoke("open_window", { label: "main" });
    await invoke("broadcast_event", {
      event: "poe2:read-clipboard",
      payload: true,
    });
  };

  const uiZoom = Math.max(0.82, Math.min(1.38, settings.fontSize / 13));

  return (
    <div className="overlay-shell pc-flush-top">
      <OverlayResizeHandles />

      <div className="min-frame" style={{ zoom: uiZoom }}>
        <header
          className="min-topbar"
          onMouseDown={makeHeaderDragHandler("settings")}
        >
          <div className="min-brand">
            <span className="standalone-title">SETTINGS</span>
            <span className="min-league">{settings.league}</span>
          </div>

          <div className="header-actions">
            <button
              type="button"
              className="min-icon-btn"
              onClick={handleClose}
              title="Close Settings (Esc / Space)"
            >
              —
            </button>
          </div>
        </header>

        <main className="overlay-body settings-body">
          <SettingsDrawer
            settings={settings}
            leagues={meta.leagues}
            metadataLoading={meta.loading}
            metadataStatCount={meta.statCount}
            metadataLoadedAt={meta.loadedAt}
            patchPackVersion={meta.patchPackVersion}
            patchPackUpdatedAt={meta.patchPackUpdatedAt}
            patchPackSource={meta.patchPackSource}
            onSaveSettings={(next) => void handleSaveSettings(next)}
            onRefreshMetadata={() =>
              void invoke("broadcast_event", {
                event: "poe2:refresh-metadata",
                payload: true,
              })
            }
            onClearSearchCache={() =>
              void invoke("broadcast_event", {
                event: "poe2:clear-cache",
                payload: true,
              })
            }
            onTestItemText={(raw) => void handleTestItem(raw)}
            onReadClipboard={() => void handleReadClipboard()}
            onQuit={() => void invoke("quit_app")}
            onClose={handleClose}
          />
        </main>
      </div>
    </div>
  );
}
