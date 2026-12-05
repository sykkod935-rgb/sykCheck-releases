import { useState } from "react";
import type { RateLimitPolicyStatus } from "../../types/poe2";

const SAMPLE_RARE_BOW = `Item Class: Bows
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

const SAMPLE_UNIQUE = `Item Class: Gloves
Rarity: Unique
Facebreaker
Stocky Mitts
--------
Quality: +20% (augmented)
Item Level: 82
--------
780% more Unarmed Physical Damage`;

const SAMPLE_CURRENCY = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 1/20`;

export interface HotkeyDebugSnapshot {
  hookInstalled: boolean;
  paused: boolean;
  onlyInGame: boolean;
  poe2UipiWarning: boolean;
  bindings: string[];
  lastEvent: string;
}

interface Props {
  activeWinTitle: string;
  metadataStatCount: number;
  metadataLoadedAt?: number;
  metadataLoading: boolean;
  patchPackVersion?: string;
  patchPackUpdatedAt?: string;
  patchPackSource?: "bundled" | "cache" | "remote";
  ratePolicies: RateLimitPolicyStatus[];
  hotkeyDebug: HotkeyDebugSnapshot | null;
  onRefreshDebug: () => void;
  onClearSearchCache: () => void;
  onRefreshMetadata: () => void;
  onTestItemText: (rawText: string) => void;
  onReadClipboard: () => void;
  onClose: () => void;
}

export function DiagnosticsTab({
  activeWinTitle,
  metadataStatCount,
  metadataLoadedAt,
  metadataLoading,
  patchPackVersion,
  patchPackUpdatedAt,
  patchPackSource,
  ratePolicies,
  hotkeyDebug,
  onRefreshDebug,
  onClearSearchCache,
  onRefreshMetadata,
  onTestItemText,
  onReadClipboard,
  onClose,
}: Props) {
  const [pasteText, setPasteText] = useState("");

  return (
    <div className="min-pane">
      <div className="min-section-label">Diagnostics</div>
      <div className="ee-debug-box">
        <div>
          <span>Foreground Window:</span> <strong>{activeWinTitle}</strong>
        </div>
        <div>
          <span>Loaded Trade2 Stats:</span>{" "}
          <strong>{metadataStatCount.toLocaleString()}</strong>
        </div>
        <div>
          <span>Metadata Synced:</span>{" "}
          <strong>
            {metadataLoadedAt
              ? new Date(metadataLoadedAt).toLocaleTimeString()
              : "Not synced"}
          </strong>
        </div>
        <div>
          <span>Patch Data Pack:</span>{" "}
          <strong>
            {patchPackSource && patchPackSource !== "bundled"
              ? `${patchPackVersion ? `v${patchPackVersion}` : "Custom"}${patchPackUpdatedAt ? ` (${patchPackUpdatedAt})` : ""}${patchPackSource === "cache" ? " [cached]" : ""}`
              : "Built-in"}
          </strong>
        </div>
        {ratePolicies.map((p) => (
          <div key={p.policy}>
            <span>Rate Limit ({p.policy}):</span>{" "}
            <strong>
              {p.usedHits}/{p.maxHits} (wait {p.waitMs}ms)
            </strong>
          </div>
        ))}
        {hotkeyDebug && (
          <>
            <div>
              <span>Keyboard Hook:</span>{" "}
              <strong>
                {hotkeyDebug.hookInstalled ? "Active" : "Not Installed"}
                {hotkeyDebug.paused ? " (PAUSED)" : ""}
              </strong>
            </div>
            {hotkeyDebug.poe2UipiWarning && (
              <div style={{ color: "#ff8a8a" }}>
                <span>Admin / UIPI Warning:</span>{" "}
                <strong>
                  PoE2 is running as Administrator — run Overlay as Admin too so
                  hotkeys work!
                </strong>
              </div>
            )}
            <div>
              <span>Last Hotkey Fired:</span>{" "}
              <strong>{hotkeyDebug.lastEvent || "(none)"}</strong>
            </div>
            <div>
              <span>Registered Hotkeys:</span>{" "}
              <strong>
                {hotkeyDebug.bindings.length > 0
                  ? hotkeyDebug.bindings.join(" • ")
                  : "(none)"}
              </strong>
            </div>
          </>
        )}
      </div>

      <div className="sample-buttons">
        <button type="button" className="tiny-btn" onClick={onRefreshDebug}>
          Refresh Diagnostics
        </button>
        <button type="button" className="tiny-btn" onClick={onClearSearchCache}>
          Clear Search Cache
        </button>
        <button
          type="button"
          className="tiny-btn"
          disabled={metadataLoading}
          onClick={onRefreshMetadata}
        >
          Force Resync
        </button>
      </div>

      <div className="min-divider" />
      <div className="min-section-label">Quick Item Tester</div>
      <div className="sample-buttons">
        <button
          type="button"
          className="tiny-btn"
          onClick={() => {
            onTestItemText(SAMPLE_RARE_BOW);
            onClose();
          }}
        >
          Rare Bow (DPS)
        </button>
        <button
          type="button"
          className="tiny-btn"
          onClick={() => {
            onTestItemText(SAMPLE_UNIQUE);
            onClose();
          }}
        >
          Facebreaker
        </button>
        <button
          type="button"
          className="tiny-btn"
          onClick={() => {
            onTestItemText(SAMPLE_CURRENCY);
            onClose();
          }}
        >
          Divine Orb
        </button>
        <button
          type="button"
          className="tiny-btn"
          onClick={() => {
            onReadClipboard();
            onClose();
          }}
        >
          Clipboard
        </button>
      </div>

      <textarea
        className="paste-textarea"
        rows={4}
        placeholder="Paste raw PoE2 Ctrl+C item text here..."
        value={pasteText}
        onChange={(e) => setPasteText(e.target.value)}
      />
      <button
        type="button"
        className="min-primary-btn"
        disabled={!pasteText.trim()}
        onClick={() => {
          onTestItemText(pasteText);
          onClose();
        }}
      >
        Parse &amp; Price Check
      </button>
    </div>
  );
}
