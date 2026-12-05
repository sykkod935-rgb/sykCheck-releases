/**
 * ตัวช่วยจับคู่หมวด Catalyst Quality ของ Path of Exile 2 และคำนวณสเกลตัวเลข Mod
 * แยกออกมาเป็นโมดูลอิสระเพื่อให้ทั้ง `itemParser.ts` (คูณ Quality จริงของไอเทมจาก Ctrl+Alt+C)
 * และ `qualityProjection.ts` (จำลอง @20%Q / @40%Q) ใช้งานร่วมกันได้โดยไม่มี circular import
 */
import type { ParsedMod } from "../types/poe2";

export type CatalystType =
  | "Resistance"
  | "Attack"
  | "Life"
  | "Mana"
  | "Defence"
  | "Attribute"
  | "Caster"
  | "Speed"
  | "Physical"
  | "Fire"
  | "Cold"
  | "Lightning"
  | "Chaos"
  | "Life and Mana";

export interface CatalystOption {
  id: CatalystType;
  label: string;
}

export const CATALYST_OPTIONS: CatalystOption[] = [
  { id: "Resistance", label: "Resistance" },
  { id: "Attack", label: "Attack" },
  { id: "Life", label: "Life" },
  { id: "Mana", label: "Mana" },
  { id: "Defence", label: "Defence" },
  { id: "Attribute", label: "Attribute" },
  { id: "Caster", label: "Caster" },
  { id: "Speed", label: "Speed" },
  { id: "Physical", label: "Physical" },
  { id: "Fire", label: "Fire" },
  { id: "Cold", label: "Cold" },
  { id: "Lightning", label: "Lightning" },
  { id: "Chaos", label: "Chaos" },
];

/**
 * Parses an item's `qualityType` string (e.g. "Attack Modifiers", "Mana Modifiers",
 * "Life and Mana Modifiers") into a normalized `CatalystType`.
 */
export function parseCatalystType(qualityType?: string): CatalystType | null {
  if (!qualityType) return null;
  const norm = qualityType
    .replace(/\s+modifiers?$/i, "")
    .trim()
    .toLowerCase();
  if (!norm) return null;
  if (norm === "life and mana") return "Life and Mana";
  if (norm === "life") return "Life";
  if (norm === "mana") return "Mana";
  if (norm === "defence" || norm === "defences" || norm === "defense") {
    return "Defence";
  }
  if (norm === "physical") return "Physical";
  if (norm === "fire") return "Fire";
  if (norm === "cold") return "Cold";
  if (norm === "lightning") return "Lightning";
  if (norm === "chaos") return "Chaos";
  if (norm === "attack") return "Attack";
  if (norm === "caster") return "Caster";
  if (norm === "speed") return "Speed";
  if (norm === "attribute" || norm === "attributes") return "Attribute";
  if (norm === "resistance" || norm === "elemental") return "Resistance";
  return null;
}

const CATALYST_HEADER_TAGS: Record<CatalystType, string[]> = {
  Life: ["life"],
  Mana: ["mana"],
  "Life and Mana": ["life", "mana"],
  Defence: ["defences", "defence", "defense"],
  Physical: ["physical"],
  Fire: ["fire"],
  Cold: ["cold"],
  Lightning: ["lightning"],
  Chaos: ["chaos"],
  Attack: ["attack"],
  Caster: ["caster"],
  Speed: ["speed"],
  Attribute: ["attribute", "attributes"],
  Resistance: ["resistance", "elemental"],
};

const CATALYST_TEXT_PATTERNS: Record<CatalystType, RegExp> = {
  Life: /\blife\b/i,
  Mana: /\bmana\b/i,
  "Life and Mana": /\b(life|mana)\b/i,
  Defence: /\b(armour|evasion|energy shield|deflection|ward)\b/i,
  Physical: /\b(physical|bleed|bleeding|impale)\b/i,
  Fire: /\b(fire|ignite|igniting|burning)\b/i,
  Cold: /\b(cold|freeze|freezing|chill|chilling)\b/i,
  Lightning: /\b(lightning|shock|shocking|electrocute)\b/i,
  Chaos: /\b(chaos|poison|poisoning|wither)\b/i,
  Attack: /\b(attacks?|accuracy|melee|bow)\b/i,
  Caster: /\b(spells?|cast speed|casting)\b/i,
  Speed:
    /\b(attack speed|cast speed|movement speed|skill speed|projectile speed|action speed|cooldown recovery)\b/i,
  Attribute: /\b(strength|dexterity|intelligence|attributes?)\b/i,
  Resistance: /\b(resistance|resistances)\b/i,
};

/**
 * Checks whether a modifier is eligible to be scaled by a given PoE 2 Catalyst.
 * Uses official PoE 2 header tags (`{ ... — Mana, Life, Resistance }`) when present,
 * falling back to text patterns when headers have no tag list (e.g. Implicit / Fractured / Ctrl+C).
 */
export function doesModMatchCatalyst(
  mod: Pick<
    ParsedMod,
    "modType" | "isUnscalable" | "rollValue" | "values" | "cleanText" | "tags"
  >,
  catalyst: CatalystType,
): boolean {
  if (
    mod.modType === "pseudo" ||
    mod.modType === "rune" ||
    mod.modType === "enchant" ||
    mod.modType === "skill" ||
    mod.isUnscalable ||
    mod.rollValue === null ||
    mod.values.length === 0
  ) {
    return false;
  }

  // Never scale "+# to Level of ... Skills" or "+# to Spirit" (unscalable by Catalysts in PoE 2)
  if (
    /\bto level of\b/i.test(mod.cleanText) ||
    /\bto spirit\b/i.test(mod.cleanText)
  ) {
    return false;
  }

  if (mod.tags && mod.tags.length > 0) {
    const allowedTags = CATALYST_HEADER_TAGS[catalyst];
    const modTagsLower = mod.tags.map((t) => t.toLowerCase());
    if (allowedTags.some((t) => modTagsLower.includes(t))) {
      return true;
    }
    return false;
  }

  return CATALYST_TEXT_PATTERNS[catalyst].test(mod.cleanText);
}

/**
 * Scales a numeric mod value by exact integer ratio `num / den` (e.g. `140 / 100` for +40% Quality)
 * using PoE 2 truncation toward zero while avoiding IEEE-754 drift (like `20 * 1.15 = 22.999999999999996`).
 */
export function scaleModValueByRatio(
  val: number,
  num: number,
  den: number,
): number {
  if (den <= 0 || num === den) return val;
  const eps = val >= 0 ? 1e-9 : -1e-9;
  const scaled = (val * num) / den + eps;
  if (!Number.isInteger(val)) {
    return Math.trunc(scaled * 10) / 10;
  }
  return Math.trunc(scaled);
}

export function replaceNumbersInModText(
  text: string,
  nextValues: number[],
): string {
  let idx = 0;
  return text.replace(/(?<!\d)[+-]?\d+(?:\.\d+)?|\d+(?:\.\d+)?/g, (token) => {
    if (idx >= nextValues.length) return token;
    const next = nextValues[idx++];
    const hadPlus = token.startsWith("+");
    if (hadPlus && next >= 0) return `+${next}`;
    return String(next);
  });
}

export function computeRollFromModValues(values: number[]): number | null {
  if (values.length >= 2) {
    return Math.round(((values[0] + values[1]) / 2) * 10) / 10;
  }
  if (values.length === 1) return values[0];
  return null;
}
