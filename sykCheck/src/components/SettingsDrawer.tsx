/**
 * เนื้อหาภายในหน้าต่างตั้งค่า แบ่งออกเป็น 6 แท็บด้านบน:
 * 1. Hotkeys     — ตั้งปุ่มลัดเปิด Price Check / Settings / Map & Tablet
 * 2. Chat        — ตั้งคีย์ลัดคำสั่งแชทในเกม (เช่น /hideout)
 * 3. General     — ขนาดตัวอักษร (Zoom), เลือกลีก, ล็อกหน้าต่างกับเกม, คืนค่า Clipboard
 * 4. Price Check — ค่าเริ่มต้นตอนเช็กราคา (แยกไฟล์ไปที่ settings/PriceCheckSettingsTab.tsx)
 * 5. Debug       — ตรวจสถานะ Hook/Rate Limit และทดสอบแปะข้อความไอเทม (แยกไปที่ settings/DiagnosticsTab.tsx)
 * 6. About       — ดูเวอร์ชันแอปและกดเช็ก/ติดตั้งอัปเดตเวอร์ชันใหม่
 */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { HotkeyInput } from "./settings/HotkeyInput";
import { PriceCheckSettingsTab } from "./settings/PriceCheckSettingsTab";
import {
  DiagnosticsTab,
  type HotkeyDebugSnapshot,
} from "./settings/DiagnosticsTab";
import type {
  AppSettings,
  ChatCommandConfig,
  RateLimitPolicyStatus,
  TradeLeague,
} from "../types/poe2";

type SettingsTab =
  | "hotkeys"
  | "chat"
  | "general"
  | "pricecheck"
  | "debug"
  | "about";

interface Props {
  settings: AppSettings;
  leagues: TradeLeague[];
  metadataLoading: boolean;
  metadataStatCount: number;
  metadataLoadedAt?: number;
  patchPackVersion?: string;
  patchPackUpdatedAt?: string;
  patchPackSource?: "bundled" | "cache" | "remote";
  onSaveSettings: (next: AppSettings) => void;
  onRefreshMetadata: () => void;
  onClearSearchCache: () => void;
  onTestItemText: (rawText: string) => void;
  onReadClipboard: () => void;
  onQuit: () => void;
  onClose: () => void;
}

export function SettingsDrawer({
  settings,
  leagues,
  metadataLoading,
  metadataStatCount,
  metadataLoadedAt,
  patchPackVersion,
  patchPackUpdatedAt,
  patchPackSource,
  onSaveSettings,
  onRefreshMetadata,
  onClearSearchCache,
  onTestItemText,
  onReadClipboard,
  onQuit,
  onClose,
}: Props) {
  const [tab, setTab] = useState<SettingsTab>("hotkeys");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [recordingFieldId, setRecordingFieldId] = useState<string | null>(null);
  const [activeWinTitle, setActiveWinTitle] = useState("");
  const [appVersion, setAppVersion] = useState<string>("");
  const [updateChecking, setUpdateChecking] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [manualUpdate, setManualUpdate] = useState<{
    version: string;
    url: string;
  } | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [updateInstalling, setUpdateInstalling] = useState(false);

  useEffect(() => {
    void invoke<string>("get_app_version")
      .then((v) => {
        if (v) setAppVersion(v);
      })
      .catch(() => {});
  }, []);
  const [ratePolicies, setRatePolicies] = useState<RateLimitPolicyStatus[]>([]);
  const [hotkeyDebug, setHotkeyDebug] = useState<HotkeyDebugSnapshot | null>(
    null,
  );

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    void invoke("set_hook_paused", { paused: recordingFieldId !== null }).catch(
      () => {},
    );
    const onBlur = () => {
      if (recordingFieldId !== null) setRecordingFieldId(null);
    };
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      void invoke("set_hook_paused", { paused: false }).catch(() => {});
    };
  }, [recordingFieldId]);

  const handleCheckUpdate = async () => {
    if (updateChecking || updateInstalling) return;
    setUpdateChecking(true);
    setUpdateMsg("Checking for updates...");
    setAvailableUpdate(null);
    setManualUpdate(null);
    try {
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setUpdateMsg(`New version v${update.version} is available!`);
      } else {
        setUpdateMsg(
          appVersion
            ? `You are on the latest version (v${appVersion}).`
            : "You are on the latest version.",
        );
      }
    } catch (updaterErr) {
      // Fallback to GitHub Releases API when latest.json is missing / unsigned / prerelease
      try {
        const gh = await invoke<{
          currentVersion: string;
          latestVersion: string;
          hasUpdate: boolean;
          releaseUrl: string;
          downloadUrl?: string | null;
        }>("check_github_update");
        if (gh.hasUpdate) {
          setManualUpdate({
            version: gh.latestVersion,
            url: gh.downloadUrl || gh.releaseUrl,
          });
          setUpdateMsg(
            `New version v${gh.latestVersion} is available on GitHub (current: v${gh.currentVersion}).`,
          );
        } else {
          setUpdateMsg(
            `You are on the latest version (v${gh.currentVersion}).`,
          );
        }
      } catch (ghErr) {
        const reason = String(ghErr || updaterErr)
          .replace(/^Error:\s*/i, "")
          .slice(0, 140);
        setUpdateMsg(`Unable to check updates: ${reason}`);
      }
    } finally {
      setUpdateChecking(false);
    }
  };

  const handleDownloadAndInstallUpdate = async () => {
    if (!availableUpdate || updateInstalling) return;
    setUpdateInstalling(true);
    try {
      let total = 0;
      let downloaded = 0;
      setUpdateMsg("Downloading update...");
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          downloaded = 0;
          setUpdateMsg("Downloading 0%...");
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            const pct = Math.min(100, Math.round((downloaded / total) * 100));
            setUpdateMsg(`Downloading ${pct}%...`);
          }
        } else if (event.event === "Finished") {
          setUpdateMsg("Installing & restarting...");
        }
      });
      await relaunch();
    } catch (err) {
      setUpdateMsg(`Update failed: ${String(err)}`);
      setUpdateInstalling(false);
    }
  };

  const refreshDebug = async () => {
    try {
      const [title, rates, hk] = await Promise.all([
        invoke<string>("get_active_window_title"),
        invoke<RateLimitPolicyStatus[]>("get_rate_limit_status"),
        invoke<{
          hookInstalled: boolean;
          paused: boolean;
          onlyInGame: boolean;
          poe2UipiWarning: boolean;
          bindings: string[];
          lastEvent: string;
        }>("get_hotkey_debug_info"),
      ]);
      setActiveWinTitle(title || "(none)");
      setRatePolicies(rates || []);
      setHotkeyDebug(hk);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (tab !== "debug") return;
    void refreshDebug();
  }, [tab]);

  const updateChatCmd = (id: string, patch: Partial<ChatCommandConfig>) => {
    setDraft((prev) => ({
      ...prev,
      chatCommands: prev.chatCommands.map((c) =>
        c.id === id ? { ...c, ...patch } : c,
      ),
    }));
  };

  const removeChatCmd = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      chatCommands: prev.chatCommands.filter((c) => c.id !== id),
    }));
  };

  const addChatCmd = () => {
    setDraft((prev) => ({
      ...prev,
      chatCommands: [
        ...prev.chatCommands,
        {
          id: `cmd-${Date.now()}`,
          text: "/hideout",
          hotkey: "",
          pressEnter: true,
        },
      ],
    }));
  };

  const handleSave = () => {
    onSaveSettings(draft);
    onClose();
  };

  return (
    <div className="min-settings-root">
      {/* Minimal Horizontal Pill Navigation */}
      <nav className="min-settings-nav">
        {(
          [
            ["hotkeys", "Hotkeys"],
            ["chat", "Chat"],
            ["general", "General"],
            ["pricecheck", "Price Check"],
            ["debug", "Debug"],
            ["about", "About"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`min-nav-pill ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* Content Area */}
      <section className="min-settings-body">
        {tab === "hotkeys" && (
          <div className="min-pane">
            <div className="min-hint">
              Click any shortcut box and press keys • Press{" "}
              <strong>Backspace</strong> to clear
            </div>

            <div className="min-kv">
              <span>Price Check Item</span>
              <HotkeyInput
                fieldId="price-check"
                value={draft.hotkey}
                recordingFieldId={recordingFieldId}
                onSetRecordingField={setRecordingFieldId}
                onChange={(v) => setDraft({ ...draft, hotkey: v })}
              />
            </div>

            <div className="min-kv">
              <span>Toggle Settings Window</span>
              <HotkeyInput
                fieldId="toggle-settings"
                value={draft.toggleOverlayHotkey}
                recordingFieldId={recordingFieldId}
                onSetRecordingField={setRecordingFieldId}
                onChange={(v) => setDraft({ ...draft, toggleOverlayHotkey: v })}
              />
            </div>

            <div className="min-kv">
              <span>Toggle Map &amp; Tablet Window</span>
              <HotkeyInput
                fieldId="toggle-map-tablet"
                value={draft.toggleMapTabletHotkey}
                recordingFieldId={recordingFieldId}
                onSetRecordingField={setRecordingFieldId}
                onChange={(v) =>
                  setDraft({ ...draft, toggleMapTabletHotkey: v })
                }
              />
            </div>

            <div className="min-hint">
              Shortcuts are intercepted cleanly before reaching Path of Exile 2
              so your character will not walk or dodge-roll. Press{" "}
              <strong>Space</strong> or <strong>Esc</strong> to close any open
              overlay window.
            </div>
          </div>
        )}

        {tab === "chat" && (
          <div className="min-pane">
            <div className="min-hint">
              Send chat commands in Path of Exile 2 with a single keystroke
            </div>

            <div className="ee-chat-list">
              {draft.chatCommands.map((cmd) => (
                <div key={cmd.id} className="ee-chat-card">
                  <input
                    type="text"
                    className="ee-text-input"
                    value={cmd.text}
                    placeholder="/hideout"
                    onChange={(e) =>
                      updateChatCmd(cmd.id, { text: e.target.value })
                    }
                  />
                  <div className="ee-chat-controls">
                    <label className="ee-inline-check">
                      <input
                        type="checkbox"
                        checked={cmd.pressEnter}
                        onChange={(e) =>
                          updateChatCmd(cmd.id, {
                            pressEnter: e.target.checked,
                          })
                        }
                      />
                      <span>press Enter</span>
                    </label>

                    <button
                      type="button"
                      className="ee-remove-btn"
                      onClick={() => removeChatCmd(cmd.id)}
                    >
                      Remove
                    </button>

                    <HotkeyInput
                      fieldId={`chat-${cmd.id}`}
                      value={cmd.hotkey}
                      recordingFieldId={recordingFieldId}
                      onSetRecordingField={setRecordingFieldId}
                      onChange={(v) => updateChatCmd(cmd.id, { hotkey: v })}
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              className="min-ghost-btn"
              onClick={addChatCmd}
            >
              + Add command
            </button>
          </div>
        )}

        {tab === "general" && (
          <div className="min-pane">
            <div className="min-section-label">Display</div>
            <div className="setting-group">
              <label className="min-label">
                Font Size: <strong>{draft.fontSize}px</strong>
              </label>
              <div className="setting-row">
                <input
                  type="range"
                  min={11}
                  max={18}
                  step={1}
                  style={{ flex: 1 }}
                  value={draft.fontSize}
                  onChange={(e) =>
                    setDraft({ ...draft, fontSize: Number(e.target.value) })
                  }
                />
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => setDraft({ ...draft, fontSize: 13 })}
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="min-divider" />
            <div className="min-section-label">Game Window</div>

            <label className="setting-checkbox">
              <input
                type="checkbox"
                checked={draft.lockToGame}
                onChange={(e) =>
                  setDraft({ ...draft, lockToGame: e.target.checked })
                }
              />
              <span>Lock overlay to PoE2 window (auto-hide on Alt-Tab)</span>
            </label>

            <label className="setting-checkbox">
              <input
                type="checkbox"
                checked={draft.autoHideOnBlur}
                onChange={(e) =>
                  setDraft({ ...draft, autoHideOnBlur: e.target.checked })
                }
              />
              <span>Auto-hide overlay when clicking back into game</span>
            </label>

            <label className="setting-checkbox">
              <input
                type="checkbox"
                checked={draft.onlyInGame}
                onChange={(e) =>
                  setDraft({ ...draft, onlyInGame: e.target.checked })
                }
              />
              <span>Only trigger hotkeys when PoE2 is active</span>
            </label>

            <div className="min-divider" />
            <div className="min-section-label">
              League {metadataLoading && <span className="sync-inline-note">• Syncing...</span>}
            </div>
            <div className="setting-row">
              <select
                className="setting-select"
                value={draft.league}
                onChange={(e) => {
                  const nextLeague = e.target.value;
                  const nextDraft = { ...draft, league: nextLeague };
                  setDraft(nextDraft);
                  onSaveSettings(nextDraft);
                  onClearSearchCache();
                  onRefreshMetadata();
                }}
              >
                {leagues.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.text}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {tab === "pricecheck" && (
          <PriceCheckSettingsTab draft={draft} onChangeDraft={setDraft} />
        )}

        {tab === "debug" && (
          <DiagnosticsTab
            activeWinTitle={activeWinTitle}
            metadataStatCount={metadataStatCount}
            metadataLoadedAt={metadataLoadedAt}
            metadataLoading={metadataLoading}
            patchPackVersion={patchPackVersion}
            patchPackUpdatedAt={patchPackUpdatedAt}
            patchPackSource={patchPackSource}
            ratePolicies={ratePolicies}
            hotkeyDebug={hotkeyDebug}
            onRefreshDebug={() => void refreshDebug()}
            onClearSearchCache={onClearSearchCache}
            onRefreshMetadata={onRefreshMetadata}
            onTestItemText={onTestItemText}
            onReadClipboard={onReadClipboard}
            onClose={onClose}
          />
        )}

        {tab === "about" && (
          <div className="min-pane ee-about-pane">
            <div className="poe-crest">◆</div>
            <h2 className="about-title">sykCheck</h2>
            <div className="about-version">
              {appVersion ? `v${appVersion}` : "sykCheck"}
            </div>

            <div className="about-update-box">
              {availableUpdate ? (
                <button
                  type="button"
                  className="min-primary-btn"
                  disabled={updateInstalling}
                  onClick={() => void handleDownloadAndInstallUpdate()}
                >
                  {updateInstalling
                    ? "Updating..."
                    : `Install v${availableUpdate.version} & Restart`}
                </button>
              ) : manualUpdate ? (
                <button
                  type="button"
                  className="min-primary-btn"
                  onClick={() =>
                    void invoke("open_external_url", { url: manualUpdate.url })
                  }
                >
                  Download v{manualUpdate.version}
                </button>
              ) : (
                <button
                  type="button"
                  className="min-ghost-btn"
                  disabled={updateChecking}
                  onClick={() => void handleCheckUpdate()}
                >
                  {updateChecking ? "Checking..." : "Check Update"}
                </button>
              )}
              {updateMsg && <div className="about-update-msg">{updateMsg}</div>}
            </div>
          </div>
        )}
      </section>

      {/* Minimal Footer Actions */}
      <div className="min-settings-footer">
        <div className="settings-footer-left">
          <img
            src="/app-icon.png"
            alt="sykCheck"
            className="footer-app-icon"
          />
          <button type="button" className="min-danger-btn" onClick={onQuit}>
            Quit App
          </button>
        </div>
        <div className="min-footer-right">
          <button
            type="button"
            className="min-ghost-btn"
            onClick={() => {
              setDraft(settings);
              onClose();
            }}
          >
            Cancel
          </button>
          <button type="button" className="min-primary-btn" onClick={handleSave}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
