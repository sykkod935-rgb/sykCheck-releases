import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  AppSettings,
  MapCheckConfig,
  MetadataSummary,
  SavedMapProfile,
  SavedTabletProfile,
  TabletCheckConfig,
} from "../types/poe2";

export const SETTINGS_KEY = "poe2_overlay_settings_v6";
export const META_SUMMARY_KEY = "poe2_overlay_meta_summary_v1";

export const DEFAULT_MAP_CHECK: MapCheckConfig = {
  rarity: { normal: false, magic: false, rare: false },
  minTier: "15",
  maxTier: "16",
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
};

export const DEFAULT_TABLET_CHECK: TabletCheckConfig = {
  rarity: { normal: false, magic: false, rare: false },
  tabletTypes: [],
  minUses: "",
  matchType: "any",
  wantedModIds: [],
  customQuery: "",
};

export const DEFAULT_SETTINGS: AppSettings = {
  league: "Standard",
  hotkey: "Ctrl+D",
  toggleOverlayHotkey: "Shift+Space",
  toggleMapTabletHotkey: "Alt+M",
  chatCommands: [
    { id: "hideout", text: "/hideout", hotkey: "F5", pressEnter: true },
    { id: "exit", text: "/exit", hotkey: "F9", pressEnter: true },
    { id: "ty", text: "@last ty", hotkey: "", pressEnter: true },
    { id: "invite", text: "/invite @last", hotkey: "", pressEnter: true },
    { id: "trade", text: "/tradewith @last", hotkey: "", pressEnter: true },
    { id: "ho-last", text: "/hideout @last", hotkey: "", pressEnter: true },
  ],
  fontSize: 13,
  lockToGame: true,
  autoHideOnBlur: true,
  onlyInGame: true,
  priceCheck: {
    item: {
      autoSearch: true,
      defaultRollPercent: 85,
      defaultOnlineStatus: "available",
      defaultCurrency: "any",
      autoUseBaseOnRare: false,
      restoreClipboard: true,
    },
    gem: {
      includeGemLevel: true,
      includeQuality: true,
    },
  },
  mapCheck: DEFAULT_MAP_CHECK,
  mapProfiles: [],
  tabletCheck: DEFAULT_TABLET_CHECK,
  tabletProfiles: [],
};

export function loadSavedSettings(): AppSettings {
  try {
    const raw =
      localStorage.getItem(SETTINGS_KEY) ||
      localStorage.getItem("poe2_overlay_settings_v5") ||
      localStorage.getItem("poe2_overlay_settings_v4");
    if (raw) {
      const parsed = JSON.parse(raw);
      const safeMap: MapCheckConfig = {
        ...DEFAULT_MAP_CHECK,
        ...(parsed.mapCheck || {}),
        rarity: {
          ...DEFAULT_MAP_CHECK.rarity,
          ...(parsed.mapCheck?.rarity || {}),
        },
        avoidModIds: Array.isArray(parsed.mapCheck?.avoidModIds)
          ? parsed.mapCheck.avoidModIds.filter((x: string) => /^-?\d+$/.test(x))
          : [],
        wantedModIds: Array.isArray(parsed.mapCheck?.wantedModIds)
          ? parsed.mapCheck.wantedModIds.filter((x: string) => /^-?\d+$/.test(x))
          : [],
      };
      const safeTablet: TabletCheckConfig = {
        ...DEFAULT_TABLET_CHECK,
        ...(parsed.tabletCheck || {}),
        rarity: {
          ...DEFAULT_TABLET_CHECK.rarity,
          ...(parsed.tabletCheck?.rarity || {}),
        },
        tabletTypes: Array.isArray(parsed.tabletCheck?.tabletTypes)
          ? parsed.tabletCheck.tabletTypes
          : [],
        wantedModIds: Array.isArray(parsed.tabletCheck?.wantedModIds)
          ? parsed.tabletCheck.wantedModIds.filter((x: string) =>
              /^-?\d+$/.test(x),
            )
          : [],
      };
      // Migrate legacy top-level defaultRollPercent / autoSearch from v4/v5 configs if nested fields are absent
      const legacyAutoSearch =
        typeof parsed.autoSearch === "boolean" ? parsed.autoSearch : undefined;
      const legacyRollPercent =
        typeof parsed.defaultRollPercent === "number" &&
        Number.isFinite(parsed.defaultRollPercent)
          ? parsed.defaultRollPercent
          : undefined;
      const {
        autoSearch: _legacyAuto,
        defaultRollPercent: _legacyRoll,
        ...restParsed
      } = parsed as Record<string, unknown>;
      void _legacyAuto;
      void _legacyRoll;

      return {
        ...DEFAULT_SETTINGS,
        ...restParsed,
        toggleMapTabletHotkey:
          typeof parsed.toggleMapTabletHotkey === "string"
            ? parsed.toggleMapTabletHotkey
            : DEFAULT_SETTINGS.toggleMapTabletHotkey,
        chatCommands: Array.isArray(parsed.chatCommands)
          ? parsed.chatCommands
          : DEFAULT_SETTINGS.chatCommands,
        priceCheck: {
          item: {
            ...DEFAULT_SETTINGS.priceCheck.item,
            ...(legacyAutoSearch !== undefined
              ? { autoSearch: legacyAutoSearch }
              : {}),
            ...(legacyRollPercent !== undefined
              ? { defaultRollPercent: legacyRollPercent }
              : {}),
            ...(parsed.priceCheck?.item || {}),
          },
          gem: {
            ...DEFAULT_SETTINGS.priceCheck.gem,
            ...(parsed.priceCheck?.gem || {}),
          },
        },
        mapCheck: safeMap,
        mapProfiles: Array.isArray(parsed.mapProfiles)
          ? parsed.mapProfiles.filter((p: SavedMapProfile) => p?.config?.rarity)
          : [],
        tabletCheck: safeTablet,
        tabletProfiles: Array.isArray(parsed.tabletProfiles)
          ? parsed.tabletProfiles.filter((p: SavedTabletProfile) =>
              Array.isArray(p?.config?.tabletTypes),
            )
          : [],
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

export async function applyBackendSettings(cfg: AppSettings): Promise<void> {
  try {
    await invoke("set_only_in_game", { enabled: cfg.onlyInGame });
    await invoke("set_lock_to_game", { enabled: cfg.lockToGame });
    await invoke("set_auto_hide_on_blur", { enabled: cfg.autoHideOnBlur });
    await invoke("set_restore_clipboard", {
      enabled: cfg.priceCheck.item.restoreClipboard,
    });
    await invoke("sync_hotkeys", {
      config: {
        priceCheck: cfg.hotkey,
        toggleOverlay: cfg.toggleOverlayHotkey,
        toggleMapTablet: cfg.toggleMapTabletHotkey,
        chatCommands: cfg.chatCommands,
      },
    });
  } catch {
    // ignore outside Tauri
  }
}

export async function saveAndBroadcastSettings(
  next: AppSettings,
): Promise<void> {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  await applyBackendSettings(next);
  try {
    await invoke("broadcast_event", {
      event: "poe2:settings-updated",
      payload: next,
    });
  } catch {
    // ignore
  }
}

export function loadMetadataSummary(): MetadataSummary {
  try {
    const raw = localStorage.getItem(META_SUMMARY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MetadataSummary;
      if (Array.isArray(parsed.leagues)) return parsed;
    }
  } catch {
    // ignore
  }
  return {
    leagues: [{ id: "Standard", realm: "poe2", text: "Standard" }],
    statCount: 0,
    loading: false,
  };
}

export async function saveAndBroadcastMetadataSummary(
  summary: MetadataSummary,
): Promise<void> {
  try {
    localStorage.setItem(META_SUMMARY_KEY, JSON.stringify(summary));
    await invoke("broadcast_event", {
      event: "poe2:meta-summary",
      payload: summary,
    });
  } catch {
    // ignore
  }
}

export type OverlayWindowLabel = "main" | "map_tablet" | "settings";

export type ResizeDirection =
  | "North"
  | "South"
  | "East"
  | "West"
  | "NorthEast"
  | "NorthWest"
  | "SouthEast"
  | "SouthWest";

export function startResize(dir: ResizeDirection) {
  return (e: React.MouseEvent) => {
    e.preventDefault();
    void getCurrentWindow().startResizeDragging(dir);
  };
}

export function makeHeaderDragHandler(label: OverlayWindowLabel) {
  return (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, select, textarea, a")) return;
    e.preventDefault();
    void invoke("start_overlay_drag", { label });
  };
}

export interface DomKeyEventLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/**
 * Matches a DOM KeyboardEvent against a configured hotkey string (e.g. "Shift+Space",
 * "Ctrl+Shift+S", "F8", "Alt+`") so window close fallbacks honor user-configured bindings.
 */
export function matchesDomHotkey(e: DomKeyEventLike, combo?: string): boolean {
  const trimmed = combo?.trim();
  if (!trimmed || e.metaKey) return false;

  let wantCtrl = false;
  let wantAlt = false;
  let wantShift = false;
  let wantKey = "";

  for (const rawPart of trimmed.split("+")) {
    const p = rawPart.trim().toUpperCase();
    if (!p) continue;
    if (p === "CTRL" || p === "CONTROL") wantCtrl = true;
    else if (p === "ALT") wantAlt = true;
    else if (p === "SHIFT") wantShift = true;
    else wantKey = p;
  }

  if (!wantKey) return false;
  if (
    e.ctrlKey !== wantCtrl ||
    e.altKey !== wantAlt ||
    e.shiftKey !== wantShift
  ) {
    return false;
  }

  const code = e.code.toUpperCase();
  const key = e.key.toUpperCase();
  if (wantKey === "SPACE") return code === "SPACE" || e.key === " ";
  if (wantKey === "ESC" || wantKey === "ESCAPE") return key === "ESCAPE" || code === "ESCAPE";
  if (wantKey === "ENTER" || wantKey === "RETURN") return key === "ENTER" || code === "ENTER";
  if (wantKey === "TAB") return key === "TAB" || code === "TAB";
  if (wantKey === "`" || wantKey === "BACKQUOTE" || wantKey === "TILDE") {
    return code === "BACKQUOTE" || e.key === "`" || e.key === "~";
  }
  if (/^F([1-9]|1\d|2[0-4])$/.test(wantKey)) return key === wantKey || code === wantKey;
  if (/^[A-Z]$/.test(wantKey)) return code === `KEY${wantKey}` || key === wantKey;
  if (/^[0-9]$/.test(wantKey)) return code === `DIGIT${wantKey}` || key === wantKey;
  if (/^NUMPAD[0-9]$/.test(wantKey)) return code === wantKey;
  return key === wantKey || code === wantKey;
}

/**
 * Closes/hides the overlay window when pressing Spacebar (like PoE2's Close All UI),
 * Escape, or the window's configured toggle hotkey, AND notifies the Rust keyboard hook
 * whenever focus enters/leaves a text input so Spacebar works natively for typing.
 */
export function useOverlayCloseKeys(
  label: OverlayWindowLabel,
  disabled = false,
  toggleHotkey?: string,
) {
  useEffect(() => {
    const isTextControl = (el: Element | null): boolean => {
      if (!el) return false;
      const htmlEl = el as HTMLElement;
      const tag = htmlEl.tagName;
      if (tag === "TEXTAREA" || tag === "SELECT") return true;
      if (tag === "INPUT") {
        const type = (htmlEl as HTMLInputElement).type?.toLowerCase();
        // Checkboxes/radios/ranges do not need text spaces, but text/number/search do
        return type !== "checkbox" && type !== "radio" && type !== "range";
      }
      return (
        Boolean(htmlEl.isContentEditable) ||
        Boolean(htmlEl.classList?.contains("hotkey-recorder"))
      );
    };

    const syncTyping = () => {
      void invoke("set_typing_in_input", {
        typing: isTextControl(document.activeElement),
      }).catch(() => {});
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (disabled) return;
      const active = document.activeElement as HTMLElement | null;
      const isRecordingHotkey = Boolean(
        active?.classList.contains("hotkey-recorder") &&
          active.classList.contains("recording"),
      );
      if (isRecordingHotkey) return;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        void invoke("hide_window", { label, refocusGame: true });
        return;
      }

      if (toggleHotkey && matchesDomHotkey(e, toggleHotkey)) {
        if (isTextControl(active)) return;
        e.preventDefault();
        e.stopPropagation();
        void invoke("hide_window", { label, refocusGame: true });
        return;
      }

      if (
        (e.code === "Space" || e.key === " ") &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.metaKey
      ) {
        if (isTextControl(active)) return;

        e.preventDefault();
        e.stopPropagation();
        void invoke("hide_window", { label, refocusGame: true });
      }
    };

    const onBlur = () => {
      void invoke("set_typing_in_input", { typing: false }).catch(() => {});
    };

    window.addEventListener("focusin", syncTyping, true);
    window.addEventListener("focusout", syncTyping, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("focusin", syncTyping, true);
      window.removeEventListener("focusout", syncTyping, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
      void invoke("set_typing_in_input", { typing: false }).catch(() => {});
    };
  }, [label, disabled, toggleHotkey]);
}
