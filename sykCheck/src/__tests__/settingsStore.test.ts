import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(),
}));

import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  loadSavedSettings,
  matchesDomHotkey,
  type DomKeyEventLike,
} from "../services/settingsStore";

function makeKey(partial: Partial<DomKeyEventLike>): DomKeyEventLike {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...partial,
  };
}

describe("matchesDomHotkey", () => {
  it("matches Space, letter, function, and modifier combinations accurately", () => {
    expect(
      matchesDomHotkey(
        makeKey({ key: " ", code: "Space", shiftKey: true }),
        "Shift+Space",
      ),
    ).toBe(true);
    expect(
      matchesDomHotkey(
        makeKey({ key: " ", code: "Space", shiftKey: false }),
        "Shift+Space",
      ),
    ).toBe(false);
    expect(
      matchesDomHotkey(
        makeKey({ key: "S", code: "KeyS", ctrlKey: true, shiftKey: true }),
        "Ctrl+Shift+S",
      ),
    ).toBe(true);
    expect(
      matchesDomHotkey(
        makeKey({ key: "F8", code: "F8" }),
        "F8",
      ),
    ).toBe(true);
    expect(
      matchesDomHotkey(
        makeKey({ key: "`", code: "Backquote", altKey: true }),
        "Alt+`",
      ),
    ).toBe(true);
  });

  it("rejects mismatched modifiers, metaKey, and empty bindings", () => {
    expect(
      matchesDomHotkey(
        makeKey({ key: " ", code: "Space", shiftKey: true, ctrlKey: true }),
        "Shift+Space",
      ),
    ).toBe(false);
    expect(
      matchesDomHotkey(
        makeKey({ key: " ", code: "Space", shiftKey: true, metaKey: true }),
        "Shift+Space",
      ),
    ).toBe(false);
    expect(matchesDomHotkey(makeKey({ key: "F8", code: "F8" }), "")).toBe(false);
  });
});

describe("loadSavedSettings legacy migration", () => {
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it("migrates legacy v4/v5 top-level defaultRollPercent and autoSearch into priceCheck.item", () => {
    const store = new Map<string, string>([
      [
        "poe2_overlay_settings_v5",
        JSON.stringify({
          league: "Standard",
          defaultRollPercent: 75,
          autoSearch: false,
        }),
      ],
    ]);
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
      configurable: true,
      writable: true,
    });

    const loaded = loadSavedSettings();
    expect(loaded.priceCheck.item.defaultRollPercent).toBe(75);
    expect(loaded.priceCheck.item.autoSearch).toBe(false);
    expect("defaultRollPercent" in loaded).toBe(false);
    expect("autoSearch" in loaded).toBe(false);
  });

  it("prefers nested priceCheck.item values over legacy top-level fields", () => {
    const store = new Map<string, string>([
      [
        SETTINGS_KEY,
        JSON.stringify({
          defaultRollPercent: 70,
          autoSearch: false,
          priceCheck: {
            item: {
              ...DEFAULT_SETTINGS.priceCheck.item,
              defaultRollPercent: 90,
              autoSearch: true,
            },
            gem: DEFAULT_SETTINGS.priceCheck.gem,
          },
        }),
      ],
    ]);
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
      configurable: true,
      writable: true,
    });

    const loaded = loadSavedSettings();
    expect(loaded.priceCheck.item.defaultRollPercent).toBe(90);
    expect(loaded.priceCheck.item.autoSearch).toBe(true);
  });
});
