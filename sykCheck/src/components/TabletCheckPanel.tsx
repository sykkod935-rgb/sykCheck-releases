import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import type {
  SavedTabletProfile,
  TabletCheckConfig,
  TabletKind,
} from "../types/poe2";
import {
  buildTabletStashQuery,
  TABLET_KINDS,
  TABLET_MODS,
  TABLET_TAG_GROUPS,
  TABLET_TAG_THEME,
  type TabletModTag,
} from "../services/tabletRegex";
import { subscribePatchDataUpdates } from "../services/patchDataPack";

function tabletTagVars(tag: TabletModTag): CSSProperties {
  const theme = TABLET_TAG_THEME[tag];
  return {
    "--tab-accent": theme.accent,
    "--tab-tint": theme.tint,
    "--tab-active-bg": theme.activeBg,
    "--tab-border": theme.border,
  } as CSSProperties;
}

interface Props {
  config: TabletCheckConfig;
  profiles: SavedTabletProfile[];
  onChange: (next: TabletCheckConfig) => void;
  onChangeProfiles: (next: SavedTabletProfile[]) => void;
  onNotify?: (msg: string) => void;
}

const KIND_TO_TAG: Record<TabletKind, TabletModTag> = {
  irradiated: "default",
  ritual: "ritual",
  delirium: "delirium",
  breach: "breach",
  abyss: "abyss",
  temple: "incursion",
  overseer: "map_boss",
  expedition: "expedition",
};

export function TabletCheckPanel({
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
    return buildTabletStashQuery(config);
  }, [config, patchRev]);
  const filterQ = modSearch.trim().toLowerCase();

  const toggleType = (kind: TabletKind) => {
    const exists = config.tabletTypes.includes(kind);
    onChange({
      ...config,
      tabletTypes: exists
        ? config.tabletTypes.filter((x) => x !== kind)
        : [...config.tabletTypes, kind],
    });
  };

  const toggleMod = (id: string) => {
    const exists = config.wantedModIds.includes(id);
    onChange({
      ...config,
      wantedModIds: exists
        ? config.wantedModIds.filter((x) => x !== id)
        : [...config.wantedModIds, id],
    });
  };

  const handleSelectProfile = (id: string) => {
    setSelectedProfileId(id);
    const found = profiles.find((p) => p.id === id);
    if (found) {
      onChange({
        ...found.config,
        rarity: { ...found.config.rarity },
        tabletTypes: [...found.config.tabletTypes],
        wantedModIds: [...found.config.wantedModIds],
      });
      onNotify?.(`Loaded tablet profile: ${found.name}`);
    }
  };

  const handleSaveProfile = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created: SavedTabletProfile = {
      id: `tab-${Date.now()}`,
      name: trimmed,
      config: {
        ...config,
        rarity: { ...config.rarity },
        tabletTypes: [...config.tabletTypes],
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
      onNotify?.("Copied Tablet filter — paste (Ctrl+V) in Stash");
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
      tabletTypes: [],
      minUses: "",
      matchType: "any",
      wantedModIds: [],
      customQuery: "",
    });
  };

  // If user selected specific tablet types (and isn't searching), show Universal + matching tags first
  const visibleGroups = useMemo(() => {
    if (filterQ || config.tabletTypes.length === 0) return TABLET_TAG_GROUPS;
    const allowed = new Set<TabletModTag>(["default"]);
    for (const k of config.tabletTypes) allowed.add(KIND_TO_TAG[k]);
    return TABLET_TAG_GROUPS.filter((g) => allowed.has(g.key));
  }, [filterQ, config.tabletTypes]);

  return (
    <div className="profile-builder">
      {/* My Tablet Profiles */}
      <div className="builder-block">
        <div className="block-header-row">
          <span className="block-title">My Tablet Profiles</span>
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
              placeholder="Profile name (e.g. Breach + Ritual)..."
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

      {/* Tablet Type (All 8 PoE2 Types), Rarity & Uses */}
      <div className="builder-block">
        <div className="block-title">Tablet Type, Rarity &amp; Uses</div>
        <div className="type-selector-row">
          {TABLET_KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              style={tabletTagVars(k.tag)}
              className={`sq-chip tablet-kind-chip ${config.tabletTypes.includes(k.id) ? "active" : ""}`}
              onClick={() => toggleType(k.id)}
            >
              <span className="tablet-kind-dot" />
              {k.label}
            </button>
          ))}
        </div>

        <div className="inline-stat-row" style={{ alignItems: "flex-end" }}>
          <label className="sq-field" style={{ width: 115 }}>
            <span>Min Uses (1-18)</span>
            <input
              type="number"
              min={1}
              max={18}
              placeholder="Any"
              value={config.minUses}
              onChange={(e) => onChange({ ...config, minUses: e.target.value })}
            />
          </label>
          <div className="sq-field" style={{ flex: 1 }}>
            <span>Rarity</span>
            <div className="type-selector-row">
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
        </div>
      </div>

      {/* Real PoE2 0.5.5.10 Tablet Mods (86 mods grouped by mechanic) */}
      <div className="builder-block">
        <div className="block-header-row">
          <span className="block-title">
            Modifiers to Include ({config.wantedModIds.length})
          </span>
          <div className="min-mode-pills">
            <button
              type="button"
              className={`mode-pill ${config.matchType === "any" ? "active" : ""}`}
              onClick={() => onChange({ ...config, matchType: "any" })}
            >
              Any
            </button>
            <button
              type="button"
              className={`mode-pill ${config.matchType === "all" ? "active" : ""}`}
              onClick={() => onChange({ ...config, matchType: "all" })}
            >
              All
            </button>
          </div>
        </div>

        <input
          type="text"
          className="ee-text-input"
          placeholder={`Search ${TABLET_MODS.length} PoE2 tablet mods...`}
          value={modSearch}
          onChange={(e) => setModSearch(e.target.value)}
        />

        <div className="sq-mod-list sq-mod-list-tall">
          {visibleGroups.map((g) => {
            const items = TABLET_MODS.filter(
              (m) =>
                m.tag === g.key &&
                (!filterQ ||
                  m.label.toLowerCase().includes(filterQ) ||
                  g.label.toLowerCase().includes(filterQ)),
            );
            if (items.length === 0) return null;
            const selectedInGroup = items.filter((m) =>
              config.wantedModIds.includes(m.id),
            ).length;
            return (
              <div
                key={g.key}
                className="tablet-mod-group"
                style={tabletTagVars(g.key)}
              >
                <div className="sub-group-label tablet-group-hdr">
                  <span className="tablet-group-hdr-left">
                    <span className="tablet-kind-dot" />
                    <span>{g.label}</span>
                  </span>
                  <span className="tablet-group-count">
                    {selectedInGroup > 0
                      ? `${selectedInGroup}/${items.length}`
                      : items.length}
                  </span>
                </div>
                {items.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`sq-mod-item tablet-mod-item ${config.wantedModIds.includes(m.id) ? "active" : ""}`}
                    title={`${g.label} • ${m.prefix ? "Prefix" : "Suffix"} • Token: ${m.regex}`}
                    onClick={() => toggleMod(m.id)}
                  >
                    <span className={`sq-mod-affix ${m.prefix ? "pre" : "suf"}`}>
                      {m.prefix ? "P" : "S"}
                    </span>
                    <span className="sq-mod-label">{m.label}</span>
                  </button>
                ))}
              </div>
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
            value={config.customQuery}
            onChange={(e) =>
              onChange({ ...config, customQuery: e.target.value })
            }
          />
        </div>
      )}
    </div>
  );
}
