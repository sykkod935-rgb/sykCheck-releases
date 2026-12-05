/**
 * ตัวคำนวณจำลองค่าสถานะที่ +20% Quality (และ +40% Quality สำหรับ Breach Ring)
 * ครอบคลุมไอเทมทุกประเภทใน Path of Exile 2 ที่รับ Quality ได้:
 * - อาวุธกายภาพ (Blacksmith's Whetstone): +20% Physical Damage -> pDPS / Total DPS / Avg Hit
 * - เกราะ / โล่ / Focus (Armourer's Scrap): +20% Armour / Evasion / Energy Shield / Runic Ward
 * - Sceptre (Arcanist's Etcher): +20% Spirit
 * - Ring & Amulet (Catalysts): +20% (หรือ +40% สำหรับ Breach Ring) กับ Mod ที่ตรงหมวด Catalyst
 *   พร้อมคำนวณค่า Pseudo Totals (เช่น Total Ele Res, Total Life, Total Attributes) ใหม่ให้อัตโนมัติ
 */
import type { ParsedItem, ParsedMod } from "../types/poe2";
import type { StatIndex } from "./tradeData";
import { buildPseudoMods, computeDefaultMin } from "../parser/itemParser";
import {
  CATALYST_OPTIONS,
  computeRollFromModValues,
  doesModMatchCatalyst,
  parseCatalystType,
  replaceNumbersInModText,
  scaleModValueByRatio,
  type CatalystOption,
  type CatalystType,
} from "./catalystQuality";

export {
  CATALYST_OPTIONS,
  doesModMatchCatalyst,
  parseCatalystType,
  type CatalystOption,
  type CatalystType,
};

export function isRingOrAmulet(item: ParsedItem): boolean {
  const cls = item.itemClass.toLowerCase();
  return cls === "rings" || cls === "amulets";
}

export function isBreachRing(item: ParsedItem): boolean {
  return (
    item.baseType.toLowerCase().includes("breach ring") ||
    item.name.toLowerCase().includes("breach ring")
  );
}

/**
 * Maximum Catalyst Quality for Rings & Amulets in Path of Exile 2:
 * - Breach Ring: 40%
 * - Standard Rings & Amulets: 20%
 */
export function getMaxCatalystQuality(item: ParsedItem): number {
  if (!isRingOrAmulet(item)) return 0;
  return isBreachRing(item) ? 40 : 20;
}

export function canProjectCatalystQuality(item: ParsedItem): boolean {
  if (item.corrupted || item.mirrored) return false;
  const maxQ = getMaxCatalystQuality(item);
  if (maxQ <= 0) return false;
  const curQ = item.quality ?? 0;
  return curQ < maxQ;
}

/**
 * Auto-selects the best default Catalyst for a Ring or Amulet:
 * - If the item already has Catalyst quality (`item.qualityType`), keeps that exact Catalyst.
 * - Otherwise picks the Catalyst matching the most scalable modifiers on the item.
 */
export function detectDefaultCatalyst(item: ParsedItem): CatalystType {
  const existing = parseCatalystType(item.qualityType);
  if (existing) return existing;

  let best: CatalystType = "Resistance";
  let bestScore = -1;

  for (const opt of CATALYST_OPTIONS) {
    let score = 0;
    for (const mod of item.mods) {
      if (doesModMatchCatalyst(mod, opt.id)) {
        score += mod.enabled ? 2 : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = opt.id;
    }
  }

  return best;
}

/**
 * Projects a Ring/Amulet's modifiers to `targetQuality`% (e.g. 20% or 40% for Breach Ring)
 * with the selected `catalyst`, recalculating `cleanText`, `values`, `rollValue`, `min`,
 * and all synthesized `pseudo` totals while preserving user-toggled `enabled` & `max` states.
 */
export function projectCatalystMods(
  baseItem: ParsedItem,
  targetQuality: number,
  catalyst: CatalystType,
  statIndex: StatIndex | null,
  defaultRollPercent: number,
  currentMods?: ParsedMod[],
): ParsedMod[] {
  const curQ = baseItem.quality ?? 0;
  const existingCatalyst = parseCatalystType(baseItem.qualityType);
  const currentById = new Map<string, ParsedMod>();
  for (const m of currentMods ?? baseItem.mods) {
    currentById.set(m.id, m);
  }

  const baseNonPseudo = baseItem.mods.filter((m) => m.modType !== "pseudo");
  const projectedNonPseudo: ParsedMod[] = baseNonPseudo.map((baseMod) => {
    const curState = currentById.get(baseMod.id);
    const matchesTarget = doesModMatchCatalyst(baseMod, catalyst);
    const matchesExisting =
      curQ > 0 &&
      existingCatalyst !== null &&
      doesModMatchCatalyst(baseMod, existingCatalyst);

    if (baseMod.values.length === 0 || baseMod.rollValue === null) {
      return {
        ...baseMod,
        enabled: curState?.enabled ?? baseMod.enabled,
        min: curState?.min ?? baseMod.min,
        max: curState?.max ?? baseMod.max,
        projectedFrom: undefined,
      };
    }

    let nextValues: number[] | null = null;
    if (baseMod.unscaledValues && baseMod.unscaledValues.length === baseMod.values.length) {
      // Exact base values from Ctrl+Alt+C are available -> scale directly with zero double-truncation
      if (matchesTarget) {
        nextValues = baseMod.unscaledValues.map((v) =>
          scaleModValueByRatio(v, 100 + targetQuality, 100),
        );
      } else if (matchesExisting) {
        nextValues = [...baseMod.unscaledValues];
      }
    } else if (matchesTarget && matchesExisting) {
      // Plain Ctrl+C item scaling up with the same catalyst (e.g. +20% -> +40%)
      nextValues = baseMod.values.map((v) =>
        scaleModValueByRatio(v, 100 + targetQuality, 100 + curQ),
      );
    } else if (matchesTarget) {
      // Newly boosted by selected catalyst (0% -> targetQuality%)
      nextValues = baseMod.values.map((v) =>
        scaleModValueByRatio(v, 100 + targetQuality, 100),
      );
    } else if (matchesExisting) {
      // Replacing an existing different catalyst removes its old bonus
      nextValues = baseMod.values.map((v) =>
        scaleModValueByRatio(v, 100, 100 + curQ),
      );
    }

    if (!nextValues) {
      return {
        ...baseMod,
        enabled: curState?.enabled ?? baseMod.enabled,
        min: curState?.min ?? baseMod.min,
        max: curState?.max ?? baseMod.max,
        projectedFrom: undefined,
      };
    }

    const nextRoll = computeRollFromModValues(nextValues);
    const changed = nextRoll !== null && nextRoll !== baseMod.rollValue;

    return {
      ...baseMod,
      values: nextValues,
      rollValue: nextRoll,
      cleanText: changed
        ? replaceNumbersInModText(baseMod.cleanText, nextValues)
        : baseMod.cleanText,
      enabled: curState?.enabled ?? baseMod.enabled,
      min: computeDefaultMin(nextRoll, defaultRollPercent),
      max: curState?.max ?? baseMod.max,
      projectedFrom: changed ? baseMod.rollValue : undefined,
    };
  });

  // Recompute pseudo totals from the projected non-pseudo mods
  const nextPseudos = buildPseudoMods(
    projectedNonPseudo,
    statIndex,
    defaultRollPercent,
    {
      rarity: baseItem.rarity,
      itemClass: baseItem.itemClass,
      corrupted: baseItem.corrupted,
      mirrored: baseItem.mirrored,
    },
  ).map((p) => {
    const basePseudo = baseItem.mods.find(
      (bm) => bm.modType === "pseudo" && bm.statId === p.statId,
    );
    const curPseudo = (currentMods ?? baseItem.mods).find(
      (cm) => cm.modType === "pseudo" && cm.statId === p.statId,
    );
    const changed =
      basePseudo?.rollValue !== null &&
      basePseudo?.rollValue !== undefined &&
      p.rollValue !== null &&
      p.rollValue !== basePseudo.rollValue;
    return {
      ...p,
      enabled: curPseudo?.enabled ?? p.enabled,
      max: curPseudo?.max ?? p.max,
      projectedFrom: changed ? basePseudo!.rollValue! : undefined,
    };
  });

  return [...projectedNonPseudo, ...nextPseudos];
}

/**
 * Fallback multiplicative 20% Quality projection for Armour / Evasion / ES / Runic Ward / Spirit
 * when Rust's detailed breakdown isn't present.
 */
export function projectFlatDefenseAtQ20(
  displayed: number | undefined,
  currentQuality: number | undefined,
  calculatedQ20?: number,
): number | undefined {
  if (typeof calculatedQ20 === "number" && Number.isFinite(calculatedQ20)) {
    return calculatedQ20;
  }
  if (displayed === undefined || displayed <= 0) return undefined;
  const curQ = currentQuality ?? 0;
  if (curQ >= 20) return undefined;
  return Math.floor((displayed * 120) / (100 + curQ));
}
