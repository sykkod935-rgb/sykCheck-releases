/**
 * ระบบโหลดและอัปเดตชุดข้อมูลแพตช์ PoE 2 (Patch Data Pack) แบบไม่ต้องออกตัวติดตั้ง .exe ใหม่
 * - ดึงไฟล์ `poe2-patch-data.json` จาก GitHub (`sykCheck-releases`) ผ่าน Rust backend (มีแคช 24 ชม.)
 * - ครอบคลุมฐานข้อมูลส่วนเสริมที่ไม่ได้มาจาก GGG Trade2 API โดยตรง:
 *   1. Waystone Regex Tokens (`waystone.tokens` / `waystone.extraTokens`)
 *   2. Tablet Regex Tokens (`tablet.tokens` / `tablet.extraTokens`)
 *   3. Extra Bulk Currency Tags (`bulkTags`)
 *   4. Extra Mageblood Legacy Variants (`magebloodLegacies`)
 * - ปลอดภัย 100% เมื่อออฟไลน์หรือยังไม่ได้อัปโหลดไฟล์บน GitHub (จะกลับไปใช้ข้อมูลติดมากับแอปอัตโนมัติ)
 */
import { invoke } from "@tauri-apps/api/core";
import type { ModStatVariant } from "../types/poe2";
import {
  applyWaystonePatchTokens,
  resetWaystoneModsToBundled,
  type RawWaystoneToken,
} from "./waystoneRegex";
import {
  applyTabletPatchTokens,
  resetTabletModsToBundled,
  type RawTabletToken,
} from "./tabletRegex";
import {
  applyBulkTagOverrides,
  resetBulkTagOverrides,
} from "./tradeQuery";
import {
  applyMagebloodLegacyOverrides,
  resetMagebloodLegaciesToBundled,
} from "../parser/itemParser";

export const PATCH_DATA_CACHE_KEY = "sykcheck_patch_data_v1";

export interface PatchDataPack {
  schemaVersion: 1;
  patchVersion?: string;
  updatedAt?: string;
  notes?: string;
  waystone?: {
    tokens?: RawWaystoneToken[];
    extraTokens?: RawWaystoneToken[];
  };
  tablet?: {
    tokens?: RawTabletToken[];
    extraTokens?: RawTabletToken[];
  };
  bulkTags?: Record<string, string>;
  magebloodLegacies?: ModStatVariant[];
}

export interface PatchDataPackStatus {
  source: "bundled" | "cache" | "remote";
  patchVersion?: string;
  updatedAt?: string;
  loadedAt: number;
}

let currentStatus: PatchDataPackStatus = {
  source: "bundled",
  loadedAt: 0,
};

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // isolate subscriber errors
    }
  }
}

export function subscribePatchDataUpdates(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPatchDataPackStatus(): PatchDataPackStatus {
  return currentStatus;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validateRawTokens<T extends { id: number; regex: string; rawText: string }>(
  raw: unknown,
): T[] | null {
  if (!Array.isArray(raw) || raw.length > 2000) return null;
  const out: T[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) return null;
    if (typeof item.id !== "number" || !Number.isInteger(item.id)) return null;
    if (
      typeof item.regex !== "string" ||
      !item.regex.trim() ||
      item.regex.length > 256
    ) {
      return null;
    }
    if (
      typeof item.rawText !== "string" ||
      !item.rawText.trim() ||
      item.rawText.length > 512
    ) {
      return null;
    }
    const cleanOptions: Record<string, unknown> = {};
    if (isPlainObject(item.options)) {
      if (typeof item.options.name === "string") {
        cleanOptions.name = item.options.name;
      }
      if (typeof item.options.prefix === "boolean") {
        cleanOptions.prefix = item.options.prefix;
      }
      if (Array.isArray(item.options.tags)) {
        cleanOptions.tags = item.options.tags.filter(
          (t): t is string => typeof t === "string",
        );
      }
    }
    out.push({
      id: item.id,
      regex: item.regex,
      rawText: item.rawText,
      ...(Object.keys(cleanOptions).length > 0 ? { options: cleanOptions } : {}),
    } as unknown as T);
  }
  return out;
}

/**
 * Strictly validates an unknown JSON value as a v1 `PatchDataPack`.
 * Returns `null` if any field violates schema or safety bounds.
 */
export function validatePatchDataPack(raw: unknown): PatchDataPack | null {
  if (!isPlainObject(raw)) return null;
  if (raw.schemaVersion !== 1) return null;

  const pack: PatchDataPack = { schemaVersion: 1 };

  if (raw.patchVersion !== undefined) {
    if (
      typeof raw.patchVersion !== "string" ||
      !raw.patchVersion.trim() ||
      raw.patchVersion.length > 64
    ) {
      return null;
    }
    pack.patchVersion = raw.patchVersion.trim();
  }

  if (raw.updatedAt !== undefined) {
    if (typeof raw.updatedAt !== "string" || raw.updatedAt.length > 64) {
      return null;
    }
    pack.updatedAt = raw.updatedAt.trim();
  }

  if (raw.notes !== undefined) {
    if (typeof raw.notes !== "string" || raw.notes.length > 512) return null;
    pack.notes = raw.notes.trim();
  }

  if (raw.waystone !== undefined) {
    if (!isPlainObject(raw.waystone)) return null;
    const sec: NonNullable<PatchDataPack["waystone"]> = {};
    if (raw.waystone.tokens !== undefined) {
      const valid = validateRawTokens<RawWaystoneToken>(raw.waystone.tokens);
      if (!valid) return null;
      sec.tokens = valid;
    }
    if (raw.waystone.extraTokens !== undefined) {
      const valid = validateRawTokens<RawWaystoneToken>(
        raw.waystone.extraTokens,
      );
      if (!valid) return null;
      sec.extraTokens = valid;
    }
    pack.waystone = sec;
  }

  if (raw.tablet !== undefined) {
    if (!isPlainObject(raw.tablet)) return null;
    const sec: NonNullable<PatchDataPack["tablet"]> = {};
    if (raw.tablet.tokens !== undefined) {
      const valid = validateRawTokens<RawTabletToken>(raw.tablet.tokens);
      if (!valid) return null;
      sec.tokens = valid;
    }
    if (raw.tablet.extraTokens !== undefined) {
      const valid = validateRawTokens<RawTabletToken>(raw.tablet.extraTokens);
      if (!valid) return null;
      sec.extraTokens = valid;
    }
    pack.tablet = sec;
  }

  if (raw.bulkTags !== undefined) {
    if (!isPlainObject(raw.bulkTags)) return null;
    const entries = Object.entries(raw.bulkTags);
    if (entries.length > 2000) return null;
    const cleanTags: Record<string, string> = {};
    for (const [k, v] of entries) {
      if (
        !k.trim() ||
        k.length > 128 ||
        typeof v !== "string" ||
        !v.trim() ||
        v.length > 128
      ) {
        return null;
      }
      cleanTags[k.trim().toLowerCase()] = v.trim();
    }
    pack.bulkTags = cleanTags;
  }

  if (raw.magebloodLegacies !== undefined) {
    if (
      !Array.isArray(raw.magebloodLegacies) ||
      raw.magebloodLegacies.length > 200
    ) {
      return null;
    }
    const cleanLegacies: ModStatVariant[] = [];
    for (const item of raw.magebloodLegacies) {
      if (!isPlainObject(item)) return null;
      if (
        typeof item.statId !== "string" ||
        !item.statId.trim() ||
        item.statId.length > 128 ||
        typeof item.label !== "string" ||
        !item.label.trim() ||
        item.label.length > 160
      ) {
        return null;
      }
      cleanLegacies.push({
        statId: item.statId.trim(),
        label: item.label.trim(),
      });
    }
    pack.magebloodLegacies = cleanLegacies;
  }

  return pack;
}

export function applyPatchDataPack(
  pack: PatchDataPack | null,
  source: "bundled" | "cache" | "remote" = pack ? "remote" : "bundled",
): PatchDataPackStatus {
  if (!pack) {
    resetWaystoneModsToBundled();
    resetTabletModsToBundled();
    resetBulkTagOverrides();
    resetMagebloodLegaciesToBundled();
    currentStatus = {
      source: "bundled",
      loadedAt: Date.now(),
    };
    notifyListeners();
    return currentStatus;
  }

  applyWaystonePatchTokens(pack.waystone);
  applyTabletPatchTokens(pack.tablet);
  applyBulkTagOverrides(pack.bulkTags);
  applyMagebloodLegacyOverrides(pack.magebloodLegacies);

  currentStatus = {
    source,
    patchVersion: pack.patchVersion,
    updatedAt: pack.updatedAt,
    loadedAt: Date.now(),
  };

  if (source === "remote") {
    try {
      localStorage.setItem(PATCH_DATA_CACHE_KEY, JSON.stringify(pack));
    } catch {
      // ignore storage quota issues
    }
  }

  notifyListeners();
  return currentStatus;
}

function readCachedPackFromStorage(): PatchDataPack | null {
  try {
    const raw = localStorage.getItem(PATCH_DATA_CACHE_KEY);
    if (!raw) return null;
    return validatePatchDataPack(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Synchronously hydrates any previously downloaded patch pack from `localStorage`
 * so secondary windows (`map_tablet`, `settings`) immediately see updated data on mount.
 */
export function restoreCachedPatchDataPack(): PatchDataPackStatus {
  const cached = readCachedPackFromStorage();
  return applyPatchDataPack(cached, cached ? "cache" : "bundled");
}

/**
 * Fetches `poe2-patch-data.json` via the Rust backend (`fetch_patch_data_pack`),
 * validates & applies it live, and cleanly falls back to cached or bundled data on failure.
 */
export async function loadPatchDataPack(
  forceRefresh = false,
): Promise<{ pack: PatchDataPack | null; status: PatchDataPackStatus }> {
  try {
    const raw = await invoke<unknown | null>("fetch_patch_data_pack", {
      forceRefresh,
    });
    if (raw === null || raw === undefined) {
      // Not published on GitHub yet (404) — use built-in bundled data cleanly
      try {
        localStorage.removeItem(PATCH_DATA_CACHE_KEY);
      } catch {
        // ignore
      }
      return { pack: null, status: applyPatchDataPack(null, "bundled") };
    }

    const validated = validatePatchDataPack(raw);
    if (validated) {
      return {
        pack: validated,
        status: applyPatchDataPack(validated, "remote"),
      };
    }
  } catch {
    // Non-fatal: fall back to cached localStorage pack or built-in bundled data
  }

  const cached = readCachedPackFromStorage();
  if (cached) {
    return { pack: cached, status: applyPatchDataPack(cached, "cache") };
  }
  return { pack: null, status: applyPatchDataPack(null, "bundled") };
}
