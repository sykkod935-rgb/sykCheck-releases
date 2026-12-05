import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { MapCheckConfig, SavedMapProfile } from "../types/poe2";
import { buildWaystoneRegex, WAYSTONE_MODS } from "../services/waystoneRegex";
import { subscribePatchDataUpdates } from "../services/patchDataPack";

interface Props {
  config: MapCheckConfig;
  profiles: SavedMapProfile[];
  onChange: (next: MapCheckConfig) => void;
  onChangeProfiles: (next: SavedMapProfile[]) => void;
  onNotify?: (msg: string) => void;
}

export function MapCheckPanel({
  config,
  profiles,
  onChange,
  onChangeProfiles,
  onNotify,
}: Props) {
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [modSearch, setModSearch] = useState("");
  const [modMode, setModMode] = useState<"avoid" | "wanted">("avoid");
  const [copied, setCopied] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [patchRev, setPatchRev] = useState(0);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return subscribePatchDataUpdates(() => setPatchRev((n) => n + 1));
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const query = useMemo(() => {
    void patchRev;
    return buildWaystoneRegex(config);
  }, [config, patchRev]);
  const filterQ = modSearch.trim().toLowerCase();
  const visibleMods = useMemo(() => {
    void patchRev;
    return WAYSTONE_MODS.filter(
      (m) =>
        !filterQ ||
        m.label.toLowerCase().includes(filterQ) ||
        (m.modName?.toLowerCase().includes(filterQ) ?? false),
    );
  }, [filterQ, patchRev]);

  const toggleMod = (id: string) => {
    if (modMode === "avoid") {
      const exists = config.avoidModIds.includes(id);
      onChange({
        ...config,
        avoidModIds: exists
          ? config.avoidModIds.filter((x) => x !== id)
          : [...config.avoidModIds, id],
        // Prevent selecting the same mod in both avoid & wanted
        wantedModIds: exists
          ? config.wantedModIds
          : config.wantedModIds.filter((x) => x !== id),
      });
    } else {
      const exists = config.wantedModIds.includes(id);
      onChange({
        ...config,
        wantedModIds: exists
          ? config.wantedModIds.filter((x) => x !== id)
          : [...config.wantedModIds, id],
        avoidModIds: exists
          ? config.avoidModIds
          : config.avoidModIds.filter((x) => x !== id),
      });
    }
  };

  const handleSelectProfile = (id: string) => {
    setSelectedProfileId(id);
    const found = profiles.find((p) => p.id === id);
    if (found) {
      onChange({
        ...found.config,
        rarity: { ...found.config.rarity },
        avoidModIds: [...found.config.avoidModIds],
        wantedModIds: [...found.config.wantedModIds],
      });
      onNotify?.(`Loaded profile: ${found.name}`);
    }
  };

  const handleSaveProfile = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created: SavedMapProfile = {
      id: `map-${Date.now()}`,
      name: trimmed,
      config: {
        ...config,
        rarity: { ...config.rarity },
        avoidModIds: [...config.avoidModIds],
        wantedModIds: [...config.wantedModIds],
      },
    };
    onChangeProfiles([...profiles, created]);
    setSelectedProfileId(created.id);
    setNewName("");
    setCreating(false);
    onNotify?.(`Saved profile: ${trimmed}`);
  };

  const handleDeleteProfile = () => {
    if (!selectedProfileId) return;
    onChangeProfiles(profiles.filter((p) => p.id !== selectedProfileId));
    setSelectedProfileId("");
    onNotify?.("Profile deleted");
  };

  const scheduleCopiedReset = () => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copiedTimerRef.current = null;
    }, 1400);
  };

  const handleCopy = async () => {
    if (!query) return;
    try {
      await invoke("copy_to_clipboard", { text: query });
      setCopied(true);
      onNotify?.("Copied Waystone filter — paste (Ctrl+V) in Stash");
      scheduleCopiedReset();
    } catch {
      try {
        await navigator.clipboard?.writeText(query);
        setCopied(true);
        scheduleCopiedReset();
      } catch {
        onNotify?.("Failed to copy to clipboard");
      }
    }
  };

  const handleClear = () => {
    setSelectedProfileId("");
    onChange({
      rarity: { normal: false, magic: false, rare: false },
      minTier: "",
      maxTier: "",
      minRevives: "",
      maxRevives: "",
      itemRarity: "",
      packSize: "",
      monsterRarity: "",
      monsterEffectiveness: "",
      waystoneDropChance: "",
      corrupted: "any",
      delirious: false,
      wantedMatchType: "any",
      avoidModIds: [],
      wantedModIds: [],
      customRegex: "",
    });
  };

  return (
    <div className="profile-builder">
      {/* My Map Profiles */}
      <div className="builder-block">
        <div className="block-header-row">
          <span className="block-title">My Map Profiles</span>
          {!creating && (
            <button
              type="button"
              className="tiny-btn"
              onClick={() => setCreating(true)}
            >
              + Create Profile
            </button>
          )}
        </div>

        {creating ? (
          <div className="profile-create-row">
            <input
              type="text"
              className="ee-text-input"
              placeholder="Profile name (e.g. T15 6-Mod)..."
              value={newName}
              autoFocus
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSaveProfile();
                if (e.key === "Escape") setCreating(false);
              }}
            />
            <button
              type="button"
              className="min-primary-btn"
              disabled={!newName.trim()}
              onClick={handleSaveProfile}
            >
              Save
            </button>
            <button
              type="button"
              className="min-ghost-btn"
              onClick={() => {
                setCreating(false);
                setNewName("");
              }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="profile-select-row">
            <select
              className="compact-select"
              style={{ flex: 1 }}
              value={selectedProfileId}
              onChange={(e) => handleSelectProfile(e.target.value)}
            >
              <option value="">
                {profiles.length === 0
                  ? "No saved profiles yet — click + Create Profile"
                  : "Select a saved profile..."}
              </option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {selectedProfileId && (
              <button
                type="button"
                className="min-danger-btn"
                onClick={handleDeleteProfile}
              >
                Delete
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tier, Revives & State */}
      <div className="builder-block">
        <div className="block-title">Tier, Revives &amp; State</div>
        <div className="map-thresholds">
          <label className="sq-field">
            <span>Min Tier (1-16)</span>
            <input
              type="number"
              min={1}
              max={16}
              placeholder="Any"
              value={config.minTier}
              onChange={(e) => onChange({ ...config, minTier: e.target.value })}
            />
          </label>
          <label className="sq-field">
            <span>Max Tier (1-16)</span>
            <input
              type="number"
              min={1}
              max={16}
              placeholder="Any"
              value={config.maxTier}
              onChange={(e) => onChange({ ...config, maxTier: e.target.value })}
            />
          </label>
          <label className="sq-field">
            <span>Corrupted</span>
            <select
              value={config.corrupted}
              onChange={(e) =>
                onChange({
                  ...config,
                  corrupted: e.target.value as MapCheckConfig["corrupted"],
                })
              }
            >
              <option value="any">Any</option>
              <option value="no">Uncorrupted</option>
              <option value="yes">Corrupted</option>
            </select>
          </label>
          <label className="sq-field" title="0-0 finds 6+ modifier waystones">
            <span>Min Revives (0-6)</span>
            <input
              type="number"
              min={0}
              max={6}
              placeholder="0"
              value={config.minRevives}
              onChange={(e) =>
                onChange({ ...config, minRevives: e.target.value })
              }
            />
          </label>
          <label className="sq-field" title="0-0 finds 6+ modifier waystones">
            <span>Max Revives (0-6)</span>
            <input
              type="number"
              min={0}
              max={6}
              placeholder="6"
              value={config.maxRevives}
              onChange={(e) =>
                onChange({ ...config, maxRevives: e.target.value })
              }
            />
          </label>
          <div className="sq-field">
            <span>State</span>
            <button
              type="button"
              className={`sq-chip chip-wanted ${config.delirious ? "active" : ""}`}
              style={{ height: 26 }}
              onClick={() =>
                onChange({ ...config, delirious: !config.delirious })
              }
            >
              Delirious
            </button>
          </div>
        </div>

        <div className="type-selector-row" style={{ marginTop: 2 }}>
          <span className="sub-group-label" style={{ alignSelf: "center", marginRight: 4 }}>
            Rarity:
          </span>
          {(["normal", "magic", "rare"] as const).map((rk) => (
            <button
              key={rk}
              type="button"
              className={`sq-chip ${config.rarity[rk] ? "active" : ""}`}
              onClick={() =>
                onChange({
                  ...config,
                  rarity: { ...config.rarity, [rk]: !config.rarity[rk] },
                })
              }
            >
              {rk[0].toUpperCase() + rk.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Yield & Quantity Thresholds */}
      <div className="builder-block">
        <div className="block-title">Quantity &amp; Yield (Min %)</div>
        <div className="map-thresholds">
          <label className="sq-field">
            <span>Item Rarity (IIR)</span>
            <input
              type="number"
              min={0}
              placeholder="Any"
              value={config.itemRarity}
              onChange={(e) =>
                onChange({ ...config, itemRarity: e.target.value })
              }
            />
          </label>
          <label className="sq-field">
            <span>Pack Size</span>
            <input
              type="number"
              min={0}
              placeholder="Any"
              value={config.packSize}
              onChange={(e) =>
                onChange({ ...config, packSize: e.target.value })
              }
            />
          </label>
          <label className="sq-field">
            <span>Waystone Drop</span>
            <input
              type="number"
              min={0}
              placeholder="Any"
              value={config.waystoneDropChance}
              onChange={(e) =>
                onChange({ ...config, waystoneDropChance: e.target.value })
              }
            />
          </label>
          <label className="sq-field">
            <span>Monster Rarity</span>
            <input
              type="number"
              min={0}
              placeholder="Any"
              value={config.monsterRarity}
              onChange={(e) =>
                onChange({ ...config, monsterRarity: e.target.value })
              }
            />
          </label>
          <label className="sq-field">
            <span>Monster Eff.</span>
            <input
              type="number"
              min={0}
              placeholder="Any"
              value={config.monsterEffectiveness}
              onChange={(e) =>
                onChange({ ...config, monsterEffectiveness: e.target.value })
              }
            />
          </label>
        </div>
      </div>

      {/* Real PoE2 0.5.5.10 Waystone Mod Picker */}
      <div className="builder-block">
        <div className="block-header-row">
          <div className="min-mode-pills">
            <button
              type="button"
              className={`mode-pill ${modMode === "avoid" ? "active" : ""}`}
              onClick={() => setModMode("avoid")}
            >
              Avoid ({config.avoidModIds.length})
            </button>
            <button
              type="button"
              className={`mode-pill ${modMode === "wanted" ? "active" : ""}`}
              onClick={() => setModMode("wanted")}
            >
              Wanted ({config.wantedModIds.length})
            </button>
          </div>

          {modMode === "wanted" && (
            <div className="min-mode-pills">
              <button
                type="button"
                className={`mode-pill ${config.wantedMatchType === "any" ? "active" : ""}`}
                onClick={() => onChange({ ...config, wantedMatchType: "any" })}
              >
                Any
              </button>
              <button
                type="button"
                className={`mode-pill ${config.wantedMatchType === "all" ? "active" : ""}`}
                onClick={() => onChange({ ...config, wantedMatchType: "all" })}
              >
                All
              </button>
            </div>
          )}
        </div>

        <input
          type="text"
          className="ee-text-input"
          placeholder={`Search ${WAYSTONE_MODS.length} PoE2 waystone mods...`}
          value={modSearch}
          onChange={(e) => setModSearch(e.target.value)}
        />

        <div className="sq-mod-list">
          {visibleMods.map((m) => {
            const isAvoid = config.avoidModIds.includes(m.id);
            const isWanted = config.wantedModIds.includes(m.id);
            const active = modMode === "avoid" ? isAvoid : isWanted;
            const otherState =
              modMode === "avoid" && isWanted
                ? "wanted"
                : modMode === "wanted" && isAvoid
                  ? "avoid"
                  : null;
            const cls =
              modMode === "avoid"
                ? `sq-mod-item chip-avoid ${active ? "active" : ""}`
                : `sq-mod-item chip-wanted ${active ? "active" : ""}`;
            return (
              <button
                key={m.id}
                type="button"
                className={cls}
                title={`${m.prefix ? "Prefix" : "Suffix"} • Token: ${m.regex}`}
                onClick={() => toggleMod(m.id)}
              >
                <span className={`sq-mod-affix ${m.prefix ? "pre" : "suf"}`}>
                  {m.prefix ? "P" : "S"}
                </span>
                <span className="sq-mod-label">{m.label}</span>
                {otherState && (
                  <span className={`sq-mod-other ${otherState}`}>
                    {otherState === "avoid" ? "AVOID" : "WANT"}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Copy & Actions */}
      <div className="builder-action-bar">
        <button
          type="button"
          className="min-primary-btn"
          style={{ flex: 1 }}
          disabled={!query}
          onClick={() => void handleCopy()}
        >
          {copied ? "Copied ✓ (Paste in Stash)" : "Copy Stash Filter"}
        </button>
        <button type="button" className="min-ghost-btn" onClick={handleClear}>
          Reset
        </button>
        <button
          type="button"
          className="min-ghost-btn"
          onClick={() => setShowRaw((v) => !v)}
        >
          {showRaw ? "Hide" : "Query"}
        </button>
      </div>

      {showRaw && (
        <div className="raw-query-drawer">
          <div className="raw-query-meta">
            <span>Stash Search Query (poe2.re compatible)</span>
            <span
              className={
                query.length > 250 ? "char-counter over" : "char-counter"
              }
            >
              {query.length} / 250
            </span>
          </div>
          <div className="map-regex-output">
            {query || "(No filters selected)"}
          </div>
          <input
            type="text"
            className="ee-text-input"
            placeholder="Optional extra keyword..."
            value={config.customRegex}
            onChange={(e) =>
              onChange({ ...config, customRegex: e.target.value })
            }
          />
        </div>
      )}
    </div>
  );
}
