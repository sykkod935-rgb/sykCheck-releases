import { computeDefaultMin } from "../parser/itemParser";
import type {
  ParsedItem,
  ParsedMod,
  SearchFilterToggles,
} from "../types/poe2";

export type SearchProfileId = "quick" | "base" | "exact" | "broad";

export type RollQualityGrade = "perfect" | "high" | "mid" | "low";

export interface ModRollQuality {
  percent: number;
  grade: RollQualityGrade;
  rangeSummary: string;
}

export interface HiddenModInfo {
  kind: "dps" | "defense";
  badge: "DPS" | "DEF";
  reason: string;
}

export interface AppliedSearchProfile {
  profile: SearchProfileId;
  nextMods: ParsedMod[];
  nextToggles: SearchFilterToggles;
}

export interface WheelStepOptions {
  min?: number;
  max?: number;
  allowDecimal?: boolean;
}

/**
 * Adjusts a numeric input string via mouse wheel:
 * - Scroll Up / Down: ±1
 * - Shift + Scroll: ±5
 * - Alt + Scroll: ±0.1 (when allowDecimal !== false)
 */
export function stepNumericByWheel(
  currentValue: string,
  fallback: number | null | undefined,
  deltaY: number,
  mods: { shiftKey?: boolean; altKey?: boolean },
  opts?: WheelStepOptions,
): string {
  if (deltaY === 0) return currentValue;
  const allowDecimal = opts?.allowDecimal !== false;
  const step = mods.altKey && allowDecimal ? 0.1 : mods.shiftKey ? 5 : 1;
  const dir = deltaY < 0 ? 1 : -1;

  const trimmed = currentValue.trim();
  const parsed = trimmed !== "" ? Number(trimmed) : Number.NaN;
  const base = Number.isFinite(parsed)
    ? parsed
    : fallback !== null && fallback !== undefined && Number.isFinite(fallback)
      ? fallback
      : 0;

  let next = Math.round((base + dir * step) * 100) / 100;
  if (opts?.min !== undefined && next < opts.min) next = opts.min;
  if (opts?.max !== undefined && next > opts.max) next = opts.max;
  if (!allowDecimal) next = Math.round(next);
  return String(next);
}

/**
 * Formats a market estimate into a Path of Exile 2 stash-ready buyout note.
 */
export function formatCopyBuyoutPrice(amount: number, currency: string): string {
  const cleanCurrency = currency.trim().toLowerCase() || "exalted";
  return `~b/o ${amount} ${cleanCurrency}`;
}

export interface ModTierCode {
  text: string;
  kind: "prefix" | "suffix" | "fractured" | "crafted" | "desecrated" | "other";
}

/**
 * Formats compact left-column Tiering label matching the PoE 2 tooltip layout:
 * e.g. "P1", "S1", "S2", "P + P", "F", "C".
 */
export function formatModTierCode(mod: ParsedMod): ModTierCode | null {
  if (mod.mergedChildren && mod.mergedChildren.length > 1) {
    const parts = mod.mergedChildren.map((child) => {
      if (child.affix === "prefix") {
        return child.tier !== undefined ? `P${child.tier}` : "P";
      }
      if (child.affix === "suffix") {
        return child.tier !== undefined ? `S${child.tier}` : "S";
      }
      if (child.isFractured) return "F";
      return "M";
    });
    const firstAffix = mod.mergedChildren[0]?.affix;
    return {
      text: parts.join(" + "),
      kind:
        firstAffix === "prefix"
          ? "prefix"
          : firstAffix === "suffix"
            ? "suffix"
            : mod.isFractured
              ? "fractured"
              : "other",
    };
  }

  if (mod.affix === "prefix") {
    return {
      text: mod.tier !== undefined ? `P${mod.tier}` : "P",
      kind: "prefix",
    };
  }
  if (mod.affix === "suffix") {
    return {
      text: mod.tier !== undefined ? `S${mod.tier}` : "S",
      kind: "suffix",
    };
  }
  if (mod.isFractured) {
    return {
      text: mod.tier !== undefined ? `F${mod.tier}` : "F",
      kind: "fractured",
    };
  }
  if (mod.modType === "crafted") {
    return { text: "C", kind: "crafted" };
  }
  if (mod.modType === "desecrated") {
    return { text: "D", kind: "desecrated" };
  }
  return null;
}

function toNormalizedScoreValue(rawScore: number): number {
  // Map heuristic score (~0..115) cleanly into 0.1 .. 5.0 display scale
  const clamped = Math.max(2, Math.min(110, rawScore));
  return Math.round((clamped / 22) * 10) / 10;
}

/**
 * Formats right-column Scoring value (0.1–5.0, or "1.0 + 1.3" for merged mods).
 */
export function computeModDisplayScore(
  mod: ParsedMod,
  item: ParsedItem,
): string | null {
  if (!mod.statId || mod.modType === "pseudo") return null;
  if (mod.mergedChildren && mod.mergedChildren.length > 1) {
    return mod.mergedChildren
      .map((child) => toNormalizedScoreValue(scoreModValue(child, item)).toFixed(1))
      .join(" + ");
  }
  const raw = scoreModValue(mod, item);
  if (raw <= -500) return null;
  // For local property mods, compute display score without the Quick-Top-3 local penalty
  const baseRaw = getHiddenModInfo(mod, item) !== null ? raw + 60 : raw;
  return toNormalizedScoreValue(baseRaw).toFixed(1);
}

/**
 * Extracts PoE 2 Ctrl+Alt+C roll-range annotations like:
 *   "112(110-134)% increased Physical Damage" -> 8%
 *   "Adds 18(15-22) to 34(28-40) Physical Damage" -> average of both bounds
 *   "-12(-15--10)% ..." -> handles negative ranges safely
 */
function extractRollRatiosFromText(rawText: string): {
  ratios: number[];
  ranges: string[];
} {
  const ratios: number[] = [];
  const ranges: string[] = [];
  const regex =
    /([+-]?\d+(?:\.\d+)?)\(\s*([+-]?\d+(?:\.\d+)?)\s*[-–—]\s*([+-]?\d+(?:\.\d+)?)\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawText)) !== null) {
    const val = parseFloat(match[1]);
    const boundA = parseFloat(match[2]);
    const boundB = parseFloat(match[3]);
    if (
      !Number.isFinite(val) ||
      !Number.isFinite(boundA) ||
      !Number.isFinite(boundB)
    ) {
      continue;
    }
    const low = Math.min(boundA, boundB);
    const high = Math.max(boundA, boundB);
    if (high <= low) continue;
    const clamped = Math.max(0, Math.min(1, (val - low) / (high - low)));
    ratios.push(clamped);
    ranges.push(`${boundA}-${boundB}`);
  }
  return { ratios, ranges };
}

export function computeModRollQuality(mod: ParsedMod): ModRollQuality | null {
  let { ratios, ranges } = extractRollRatiosFromText(mod.rawText);

  if (ratios.length === 0 && mod.mergedChildren && mod.mergedChildren.length > 0) {
    for (const child of mod.mergedChildren) {
      const childResult = extractRollRatiosFromText(child.rawText);
      ratios = ratios.concat(childResult.ratios);
      ranges = ranges.concat(childResult.ranges);
    }
  }

  if (ratios.length === 0) return null;

  const avg = ratios.reduce((acc, r) => acc + r, 0) / ratios.length;
  const percent = Math.round(avg * 100);
  const grade: RollQualityGrade =
    percent >= 100
      ? "perfect"
      : percent >= 75
        ? "high"
        : percent >= 40
          ? "mid"
          : "low";

  return {
    percent,
    grade,
    rangeSummary: ranges.join(" / "),
  };
}

/**
 * Identifies explicit local property modifiers that are already rolled into
 * top-level Weapon DPS or Armour Defense stats, so they can be collapsed
 * under "Show X Hidden Mods" when not actively selected.
 *
 * Strictly conservative:
 * - Never hides Unique, Fractured, Implicit, Enchant, Rune, Crafted, Desecrated, or Skill mods.
 * - Never hides hybrid mods that carry non-defense stats (e.g., Life / Mana / Resists).
 */
export function getHiddenModInfo(
  mod: ParsedMod,
  item: ParsedItem,
): HiddenModInfo | null {
  if (
    item.rarity === "Unique" ||
    item.rarity === "Gem" ||
    item.rarity === "Currency"
  ) {
    return null;
  }
  if (mod.isFractured || mod.modType !== "explicit") {
    return null;
  }

  const text = mod.cleanText.trim();
  const lower = text.toLowerCase();

  // 1. Local Weapon DPS modifiers (rolled into Weapon DPS / pDPS / eDPS)
  if (item.weapon) {
    const isGlobalOrConditional =
      /\b(to spells|for spells|with spells|to attacks|with attacks|with bows|with crossbow|with mace|with quarterstaff|while |if |recently|against |per |when |enemies|allies)\b/i.test(
        lower,
      );
    if (!isGlobalOrConditional) {
      const isLocalPhysPct = /^\+?\d+(?:\.\d+)?%\s+increased physical damage$/i.test(
        text,
      );
      const isLocalFlatDmg =
        /^adds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\s+(physical|fire|cold|lightning|chaos)\s+damage$/i.test(
          text,
        );
      const isLocalAttackSpeed =
        /^\+?\d+(?:\.\d+)?%\s+increased attack speed$/i.test(text);
      const isLocalCritChance =
        /^(?:\+?\d+(?:\.\d+)?%\s+to critical hit chance|\+?\d+(?:\.\d+)?%\s+increased critical hit chance)$/i.test(
          text,
        );

      if (
        isLocalPhysPct ||
        isLocalFlatDmg ||
        isLocalAttackSpeed ||
        isLocalCritChance
      ) {
        return {
          kind: "dps",
          badge: "DPS",
          reason:
            "Included in Weapon DPS — filter via the DPS pill above, or click to include manually.",
        };
      }
    }
    return null;
  }

  // 2. Local Armour Defense modifiers (rolled into AR / EV / ES)
  const hasArmourDef =
    item.defenses.armour !== undefined ||
    item.defenses.evasion !== undefined ||
    item.defenses.energyShield !== undefined;

  if (hasArmourDef) {
    const isGlobalOrHybridOther =
      /\b(life|mana|spirit|resistance|from equipped|while |if |recently|per |allies|shield|focus|global)\b/i.test(
        lower.replace(/energy shield/g, ""),
      );
    if (!isGlobalOrHybridOther) {
      const isLocalFlatDef =
        /^\+\d+(?:\.\d+)?\s+to\s+(armour|evasion rating|maximum energy shield)$/i.test(
          text,
        );
      const isLocalPctDef =
        /^\+?\d+(?:\.\d+)?%\s+increased\s+(?:armour|evasion(?:\s+rating)?|energy shield)(?:\s*(?:,|and)\s*(?:armour|evasion(?:\s+rating)?|energy shield))*$/i.test(
          text,
        );

      if (isLocalFlatDef || isLocalPctDef) {
        return {
          kind: "defense",
          badge: "DEF",
          reason:
            "Included in Armour Defense — filter via the AR/EV/ES pills above, or click to include manually.",
        };
      }
    }
  }

  return null;
}

const HIGH_VALUE_STAT_PATTERNS: Array<{ re: RegExp; bonus: number }> = [
  { re: /\+\d+ to level of all .*skills?/i, bonus: 48 },
  { re: /increased movement speed/i, bonus: 46 },
  { re: /additional arrow|additional projectile/i, bonus: 44 },
  { re: /to spirit\b/i, bonus: 40 },
  { re: /gain .*damage as extra/i, bonus: 30 },
  { re: /critical hit chance|critical damage bonus/i, bonus: 28 },
  { re: /increased cast speed|increased attack speed/i, bonus: 26 },
  { re: /increased rarity of items found/i, bonus: 26 },
  { re: /to all elemental resistances|chaos resistance/i, bonus: 25 },
  { re: /increased spell damage|increased elemental damage/i, bonus: 24 },
  { re: /to maximum life|to maximum energy shield/i, bonus: 22 },
  { re: /to (fire|cold|lightning) resistance/i, bonus: 19 },
  { re: /to maximum mana|mana regeneration/i, bonus: 16 },
  { re: /to all attributes|to (strength|dexterity|intelligence)/i, bonus: 14 },
  { re: /charm slots|mage['’]s legac|legacy of /i, bonus: 36 },
];

const LOW_VALUE_STAT_PATTERNS: RegExp[] = [
  /light radius/i,
  /reduced attribute requirements/i,
  /thorns damage/i,
  /stun threshold/i,
  /life per enemy killed|mana per enemy killed/i,
  /reduced.*duration on you/i,
];

/**
 * Scores a modifier's relative pricing importance (used by Quick Top-3 profile).
 */
export function scoreModValue(mod: ParsedMod, item: ParsedItem): number {
  if (!mod.statId || mod.modType === "pseudo") return -1000;

  let score = 10;

  if (mod.isFractured) score += 38;

  if (mod.tier === 1) score += 30;
  else if (mod.tier === 2) score += 20;
  else if (mod.tier === 3) score += 11;
  else if (mod.tier === 4) score += 5;

  const quality = computeModRollQuality(mod);
  if (quality) {
    score += Math.round(quality.percent * 0.12);
  }

  for (const { re, bonus } of HIGH_VALUE_STAT_PATTERNS) {
    if (re.test(mod.cleanText)) {
      score += bonus;
      break;
    }
  }

  for (const re of LOW_VALUE_STAT_PATTERNS) {
    if (re.test(mod.cleanText)) {
      score -= 18;
      break;
    }
  }

  if (mod.modType === "rune") score -= 28;
  if (mod.modType === "implicit") {
    score += /additional arrow|movement speed|spirit|charm slot/i.test(
      mod.cleanText,
    )
      ? 10
      : -4;
  }

  if (getHiddenModInfo(mod, item) !== null) {
    score -= 60;
  }

  return score;
}

function widenMinByTenPercent(mod: ParsedMod): string {
  if (mod.rollValue === null) return "";
  const currentNum = Number(mod.min);
  if (mod.min.trim() !== "" && Number.isFinite(currentNum)) {
    if (currentNum <= 0) return String(currentNum);
    // Reduce current min by 10% (clamped to sensible step so clicking Broad visibly widens)
    const lowered =
      currentNum < 10
        ? Math.floor(currentNum * 0.9 * 10) / 10
        : Math.floor(currentNum * 0.9);
    const next = lowered === currentNum && currentNum > 1 ? currentNum - 1 : lowered;
    return String(Math.max(1, next));
  }
  return computeDefaultMin(mod.rollValue, 90);
}

function relaxDefenseOrDpsMin(
  currentValue: number | undefined,
  currentMinStr: string,
  ratio: number,
): string {
  if (currentValue === undefined || currentValue <= 0) return currentMinStr;
  const target = Math.floor(currentValue * ratio);
  return target > 0 ? String(target) : "";
}

/**
 * Applies one of the 4 one-click Price Check profiles inspired by PoE Overlay II:
 * - "quick": Smart Top-3 valuable mods + top-level DPS/Defense pill (collapses local mods)
 * - "base": Crafting Base — Base Type + iLvl + Implicit + Fractured only
 * - "exact": All matched mods enabled at 100% exact roll values
 * - "broad": Widens active mod minimums by -10% (and relaxes DPS/Def to 80%)
 */
export function applySearchProfile(
  profile: SearchProfileId,
  item: ParsedItem,
  toggles: SearchFilterToggles,
  defaultRollPercent: number,
): AppliedSearchProfile {
  const nextToggles: SearchFilterToggles = { ...toggles };

  if (profile === "base") {
    nextToggles.useBaseType = Boolean(item.baseType);
    nextToggles.useItemLevel = item.itemLevel !== undefined;
    if (item.itemLevel !== undefined && !nextToggles.minItemLevel.trim()) {
      nextToggles.minItemLevel = String(item.itemLevel);
    }
    nextToggles.fractured = item.hasFractured ? "yes" : "any";
    nextToggles.useArmour = false;
    nextToggles.useEvasion = false;
    nextToggles.useEnergyShield = false;
    nextToggles.useTotalDps = false;
    nextToggles.usePDps = false;
    nextToggles.useEDps = false;

    const nextMods = item.mods.map((m) => {
      const keep =
        Boolean(m.statId) &&
        (m.isFractured || m.modType === "implicit" || m.modType === "enchant");
      return {
        ...m,
        enabled: keep,
        min: keep ? computeDefaultMin(m.rollValue, defaultRollPercent) : m.min,
        max: "",
      };
    });

    return { profile, nextMods, nextToggles };
  }

  if (profile === "exact") {
    const nextMods = item.mods.map((m) => {
      const enable = Boolean(m.statId) && m.modType !== "pseudo";
      return {
        ...m,
        enabled: enable,
        min:
          enable && m.rollValue !== null
            ? computeDefaultMin(m.rollValue, 100)
            : "",
        max: "",
      };
    });
    return { profile, nextMods, nextToggles };
  }

  if (profile === "quick") {
    const hasLocalDpsMods = item.mods.some(
      (m) => getHiddenModInfo(m, item)?.kind === "dps",
    );
    const hasLocalDefMods = item.mods.some(
      (m) => getHiddenModInfo(m, item)?.kind === "defense",
    );

    if (item.weapon && hasLocalDpsMods) {
      nextToggles.useTotalDps = true;
      nextToggles.minTotalDps = relaxDefenseOrDpsMin(
        item.weapon.totalDps,
        nextToggles.minTotalDps,
        0.85,
      );
    } else if (hasLocalDefMods) {
      if (item.defenses.armour !== undefined) {
        nextToggles.useArmour = true;
        nextToggles.minArmour = relaxDefenseOrDpsMin(
          item.defenses.armour,
          nextToggles.minArmour,
          0.85,
        );
      }
      if (item.defenses.evasion !== undefined) {
        nextToggles.useEvasion = true;
        nextToggles.minEvasion = relaxDefenseOrDpsMin(
          item.defenses.evasion,
          nextToggles.minEvasion,
          0.85,
        );
      }
      if (item.defenses.energyShield !== undefined) {
        nextToggles.useEnergyShield = true;
        nextToggles.minEnergyShield = relaxDefenseOrDpsMin(
          item.defenses.energyShield,
          nextToggles.minEnergyShield,
          0.85,
        );
      }
    }

    // Pick top 3 highest-scoring non-local mods (exclude rune unless nothing else)
    const candidates = item.mods
      .filter(
        (m) =>
          Boolean(m.statId) &&
          m.modType !== "pseudo" &&
          m.modType !== "rune" &&
          getHiddenModInfo(m, item) === null,
      )
      .map((m) => ({ mod: m, score: scoreModValue(m, item) }))
      .sort((a, b) => b.score - a.score);

    const selectedIds = new Set(candidates.slice(0, 3).map((c) => c.mod.id));

    // Fallback: if item only had local/rune mods (e.g. pure phys weapon with no suffixes),
    // still enable DPS pill cleanly and keep 0 redundant local mods checked
    const nextMods = item.mods.map((m) => {
      const enabled = selectedIds.has(m.id);
      return {
        ...m,
        enabled,
        min: enabled
          ? computeDefaultMin(m.rollValue, defaultRollPercent)
          : m.min,
        max: "",
      };
    });

    return { profile, nextMods, nextToggles };
  }

  // "broad": Widen active mods by -10% (if none are enabled, enable non-local matched mods first)
  const hasAnyEnabled = item.mods.some(
    (m) => m.enabled && Boolean(m.statId) && m.modType !== "pseudo",
  );

  if (nextToggles.useTotalDps && item.weapon) {
    nextToggles.minTotalDps = relaxDefenseOrDpsMin(
      item.weapon.totalDps,
      nextToggles.minTotalDps,
      0.8,
    );
  }
  if (nextToggles.useArmour && item.defenses.armour !== undefined) {
    nextToggles.minArmour = relaxDefenseOrDpsMin(
      item.defenses.armour,
      nextToggles.minArmour,
      0.8,
    );
  }
  if (nextToggles.useEvasion && item.defenses.evasion !== undefined) {
    nextToggles.minEvasion = relaxDefenseOrDpsMin(
      item.defenses.evasion,
      nextToggles.minEvasion,
      0.8,
    );
  }
  if (nextToggles.useEnergyShield && item.defenses.energyShield !== undefined) {
    nextToggles.minEnergyShield = relaxDefenseOrDpsMin(
      item.defenses.energyShield,
      nextToggles.minEnergyShield,
      0.8,
    );
  }

  const nextMods = item.mods.map((m) => {
    const active = hasAnyEnabled
      ? m.enabled
      : Boolean(m.statId) &&
        m.modType !== "pseudo" &&
        m.modType !== "rune" &&
        getHiddenModInfo(m, item) === null;
    return {
      ...m,
      enabled: active,
      min: active ? widenMinByTenPercent(m) : m.min,
      max: "",
    };
  });

  return { profile, nextMods, nextToggles };
}
