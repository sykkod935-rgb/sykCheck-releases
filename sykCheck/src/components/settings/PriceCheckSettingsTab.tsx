import { useState } from "react";
import type { AppSettings, OnlineStatusOption } from "../../types/poe2";

type PriceCheckSubTab = "item" | "gem";

interface Props {
  draft: AppSettings;
  onChangeDraft: (next: AppSettings) => void;
}

export function PriceCheckSettingsTab({ draft, onChangeDraft }: Props) {
  const [pcSubTab, setPcSubTab] = useState<PriceCheckSubTab>("item");

  return (
    <div className="min-pane">
      <div className="min-subtabs">
        {(
          [
            ["item", "Item"],
            ["gem", "Gem"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`min-nav-pill ${pcSubTab === id ? "active" : ""}`}
            onClick={() => setPcSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {pcSubTab === "item" && (
        <div className="min-pane">
          <label className="setting-checkbox">
            <input
              type="checkbox"
              checked={draft.priceCheck.item.autoSearch}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    item: {
                      ...draft.priceCheck.item,
                      autoSearch: e.target.checked,
                    },
                  },
                })
              }
            />
            <span>Auto-search immediately on item capture</span>
          </label>

          <label className="setting-checkbox">
            <input
              type="checkbox"
              checked={draft.priceCheck.item.autoUseBaseOnRare}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    item: {
                      ...draft.priceCheck.item,
                      autoUseBaseOnRare: e.target.checked,
                    },
                  },
                })
              }
            />
            <span>Enable Base Type filter by default on Rare items</span>
          </label>

          <label className="setting-checkbox">
            <input
              type="checkbox"
              checked={draft.priceCheck.item.restoreClipboard}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    item: {
                      ...draft.priceCheck.item,
                      restoreClipboard: e.target.checked,
                    },
                  },
                })
              }
            />
            <span>
              Restore previous clipboard text after Price Check (uncheck to keep
              item text for PoB / Craft of Exile)
            </span>
          </label>

          <div className="setting-group">
            <label className="min-label">
              Default Min Roll:{" "}
              <strong>{draft.priceCheck.item.defaultRollPercent}%</strong>
            </label>
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              value={draft.priceCheck.item.defaultRollPercent}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    item: {
                      ...draft.priceCheck.item,
                      defaultRollPercent: Number(e.target.value),
                    },
                  },
                })
              }
            />
          </div>

          <div className="min-kv">
            <span>Default Status</span>
            <select
              className="compact-select"
              value={draft.priceCheck.item.defaultOnlineStatus}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    item: {
                      ...draft.priceCheck.item,
                      defaultOnlineStatus: e.target
                        .value as OnlineStatusOption,
                    },
                  },
                })
              }
            >
              <option value="available">Instant Buyout and In Person</option>
              <option value="securable">Instant Buyout</option>
              <option value="onlineleague">In Person (Online in League)</option>
              <option value="online">In Person (Online)</option>
              <option value="any">Any</option>
            </select>
          </div>

          <div className="min-kv">
            <span>Default Currency</span>
            <select
              className="compact-select"
              value={draft.priceCheck.item.defaultCurrency}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    item: {
                      ...draft.priceCheck.item,
                      defaultCurrency: e.target
                        .value as AppSettings["priceCheck"]["item"]["defaultCurrency"],
                    },
                  },
                })
              }
            >
              <option value="any">All Currency</option>
              <option value="exalted">Exalted Orb</option>
              <option value="divine">Divine Orb</option>
              <option value="chaos">Chaos Orb</option>
            </select>
          </div>
        </div>
      )}

      {pcSubTab === "gem" && (
        <div className="min-pane">
          <div className="min-hint">
            Filter preferences for Skill Gems &amp; Support Gems
          </div>
          <label className="setting-checkbox">
            <input
              type="checkbox"
              checked={draft.priceCheck.gem.includeGemLevel}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    gem: {
                      ...draft.priceCheck.gem,
                      includeGemLevel: e.target.checked,
                    },
                  },
                })
              }
            />
            <span>Include Gem Level filter automatically</span>
          </label>

          <label className="setting-checkbox">
            <input
              type="checkbox"
              checked={draft.priceCheck.gem.includeQuality}
              onChange={(e) =>
                onChangeDraft({
                  ...draft,
                  priceCheck: {
                    ...draft.priceCheck,
                    gem: {
                      ...draft.priceCheck.gem,
                      includeQuality: e.target.checked,
                    },
                  },
                })
              }
            />
            <span>Include Gem Quality filter automatically</span>
          </label>
        </div>
      )}
    </div>
  );
}
