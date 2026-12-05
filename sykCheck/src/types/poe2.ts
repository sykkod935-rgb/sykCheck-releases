export type ItemRarity =
  | "Normal"
  | "Magic"
  | "Rare"
  | "Unique"
  | "Currency"
  | "Gem"
  | "Quest"
  | "Unknown";

export type ModType =
  | "pseudo"
  | "skill"
  | "explicit"
  | "implicit"
  | "enchant"
  | "rune"
  | "fractured"
  | "desecrated"
  | "crafted"
  | "sanctum";

export type AffixSlot = "prefix" | "suffix";

export interface ModStatVariant {
  statId: string;
  label: string;
  optionId?: number | string;
  isLegacy?: boolean;
}

export interface ParsedMod {
  id: string;
  rawText: string;
  cleanText: string;
  modType: ModType;
  isFractured: boolean;
  isMutated?: boolean;
  isLegacy?: boolean;
  isVariant?: boolean;
  affix?: AffixSlot;
  affixName?: string;
  tags?: string[];
  isUnscalable?: boolean;
  projectedFrom?: number;
  unscaledValues?: number[];
  statId: string | null;
  statLabel: string | null;
  optionId?: number | string;
  statVariants?: ModStatVariant[];
  values: number[];
  rollValue: number | null;
  mergedCount?: number;
  mergedChildren?: ParsedMod[];
  splitGroupId?: string;
  mergedOrigin?: ParsedMod;
  tier?: number;
  enabled: boolean;
  min: string;
  max: string;
}

export interface DefenseCalcDetail {
  base: number;
  flatLocal: number;
  flatRune?: number;
  pctLocal: number;
  pctRune: number;
  quality: number;
  displayed: number;
  total: number;
  q20Total?: number;
  noRuneTotal?: number;
  noRuneQ20Total?: number;
}

export interface CalculatedDefenses {
  armour?: DefenseCalcDetail;
  evasion?: DefenseCalcDetail;
  energyShield?: DefenseCalcDetail;
}

export interface RustParsedModEntry {
  rawText: string;
  cleanText: string;
  modType: string;
  isFractured: boolean;
  affix?: string;
  affixName?: string;
  tier?: number;
}

export interface RustItemAnalysis {
  modifiers: {
    implicit: RustParsedModEntry[];
    fractured: RustParsedModEntry[];
    prefix: RustParsedModEntry[];
    suffix: RustParsedModEntry[];
    other: RustParsedModEntry[];
  };
  hasFractured: boolean;
  quality: number;
  defenses: CalculatedDefenses;
}

export interface ItemDefenses {
  armour?: number;
  evasion?: number;
  energyShield?: number;
  runicWard?: number;
  q20RunicWard?: number;
  block?: number;
  spirit?: number;
  q20Spirit?: number;
  calculated?: CalculatedDefenses;
}

export interface WeaponStats {
  pDps: number;
  eDps: number;
  cDps: number;
  totalDps: number;
  avgHit: number;
  pHit?: number;
  eHit?: number;
  cHit?: number;
  q20AvgHit?: number;
  localApsPct?: number;
  noAsDps?: number;
  aps?: number;
  crit?: number;
  q20PDps?: number;
  q20TotalDps?: number;
}

export interface ParsedItem {
  rawText: string;
  itemClass: string;
  rarity: ItemRarity;
  name: string;
  baseType: string;
  itemLevel?: number;
  quality?: number;
  qualityType?: string;
  gemLevel?: number;
  sockets?: number;
  stackSize?: number;
  corrupted: boolean;
  unidentified: boolean;
  mirrored: boolean;
  sanctified?: boolean;
  hasFractured: boolean;
  isRuneforged?: boolean;
  isDesecrated?: boolean;
  isMageblood?: boolean;
  duplicateLegacyCount?: number;
  defenses: ItemDefenses;
  weapon?: WeaponStats;
  mods: ParsedMod[];
}

export interface TradeLeague {
  id: string;
  realm: string;
  text: string;
}

export interface TradeStatOption {
  id: number | string;
  text: string;
}

export interface TradeStatEntry {
  id: string;
  text: string;
  type: string;
  option?: {
    options: TradeStatOption[];
  };
}

export interface TradeStatGroup {
  id: string;
  label: string;
  entries: TradeStatEntry[];
}

export interface TradeStaticEntry {
  id: string;
  text: string;
  image?: string;
}

export interface TradeMetadata {
  leagues: TradeLeague[];
  statGroups: TradeStatGroup[];
  currencyMap: Record<string, TradeStaticEntry>;
  itemIconMap?: Record<string, string>;
  baseTypes?: string[];
  loadedAt: number;
}

export type OnlineStatusOption =
  | "available"
  | "securable"
  | "onlineleague"
  | "online"
  | "any";

export type IndexedTimeOption = "any" | "1day" | "3days" | "1week" | "2weeks";

export interface SearchFilterToggles {
  useBaseType: boolean;
  useRarity: boolean;
  useItemLevel: boolean;
  minItemLevel: string;
  useGemLevel: boolean;
  minGemLevel: string;
  useQuality: boolean;
  minQuality: string;
  useSockets: boolean;
  minSockets: string;
  corrupted: "any" | "yes" | "no";
  fractured: "any" | "yes" | "no";
  sanctified: "any" | "yes" | "no";
  useArmour: boolean;
  minArmour: string;
  useEvasion: boolean;
  minEvasion: string;
  useEnergyShield: boolean;
  minEnergyShield: string;
  useTotalDps: boolean;
  minTotalDps: string;
  usePDps: boolean;
  minPDps: string;
  useEDps: boolean;
  minEDps: string;
  onlineStatus: OnlineStatusOption;
  currencyFilter: "any" | "exalted" | "divine" | "chaos";
  indexedFilter: IndexedTimeOption;
  collapseListings?: boolean;
}

export interface ListingModLine {
  text: string;
  kind:
    | "implicit"
    | "enchant"
    | "rune"
    | "fractured"
    | "explicit"
    | "desecrated"
    | "crafted"
    | "mutated"
    | "sanctified";
  statId?: string;
  affix?: AffixSlot;
  tier?: string;
  name?: string;
}

export interface ListingSocketSlot {
  type: string;
  itemKind?: string;
  socketedName?: string;
}

export interface TradeListingItem {
  id: string;
  priceAmount: number;
  priceCurrency: string;
  priceType: string;
  accountName: string;
  characterName: string;
  isOnline: boolean;
  indexedAt: string;
  itemLevel?: number;
  quality?: number;
  qualityType?: string;
  dps?: number;
  pdps?: number;
  edps?: number;
  noAsDps?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  noRuneArmour?: number;
  noRuneEvasion?: number;
  noRuneEnergyShield?: number;
  block?: number;
  spirit?: number;
  corrupted: boolean;
  itemName: string;
  baseType: string;
  frameType?: number;
  icon?: string;
  itemWidth?: number;
  itemHeight?: number;
  sockets?: ListingSocketSlot[];
  implicitMods: string[];
  explicitMods: string[];
  runeMods: string[];
  enchantMods: string[];
  fracturedMods: string[];
  desecratedMods: string[];
  craftedMods?: string[];
  mutatedMods?: string[];
  sanctifiedMods?: string[];
  topDetailedMods?: ListingModLine[];
  detailedMods?: ListingModLine[];
}

export interface BulkExchangeListing {
  id: string;
  exchangeCurrency: string;
  exchangeAmount: number;
  itemAmount: number;
  unitPrice: number;
  stock: number;
  accountName: string;
  characterName: string;
  isOnline: boolean;
  indexedAt: string;
}

export interface TradeSearchResult {
  queryId: string;
  total: number;
  allIds: string[];
  fetchedCount: number;
  listings: TradeListingItem[];
  tradeUrl: string;
  fromCache?: boolean;
  mode?: "trade" | "bulk";
  bulkWantTag?: string;
  bulkListings?: BulkExchangeListing[];
}

export interface NinjaPriceEntry {
  id: string;
  name: string;
  category: string;
  divineValue: number;
  exaltedValue: number;
  chaosValue?: number;
  changePct?: number;
  volume?: number;
  detailsId?: string;
}

export interface NinjaPriceSnapshot {
  league: string;
  loadedAt: number;
  divineToExalted: number | null;
  divineToChaos: number | null;
  byName: Record<string, NinjaPriceEntry>;
  byId: Record<string, NinjaPriceEntry>;
}

export interface RateLimitPolicyStatus {
  policy: string;
  waitMs: number;
  usedHits: number;
  maxHits: number;
}

export interface ChatCommandConfig {
  id: string;
  text: string;
  hotkey: string;
  pressEnter: boolean;
}

export interface PriceCheckItemSettings {
  autoSearch: boolean;
  defaultRollPercent: number;
  defaultOnlineStatus: OnlineStatusOption;
  defaultCurrency: "any" | "exalted" | "divine" | "chaos";
  autoUseBaseOnRare: boolean;
  restoreClipboard: boolean;
}

export interface PriceCheckGemSettings {
  includeGemLevel: boolean;
  includeQuality: boolean;
}

export interface RarityFlags {
  normal: boolean;
  magic: boolean;
  rare: boolean;
}

export interface MapCheckConfig {
  rarity: RarityFlags;
  minTier: string;
  maxTier: string;
  minRevives: string;
  maxRevives: string;
  itemRarity: string;
  packSize: string;
  monsterRarity: string;
  monsterEffectiveness: string;
  waystoneDropChance: string;
  corrupted: "any" | "no" | "yes";
  delirious: boolean;
  wantedMatchType: "any" | "all";
  avoidModIds: string[];
  wantedModIds: string[];
  customRegex: string;
}

export interface SavedMapProfile {
  id: string;
  name: string;
  config: MapCheckConfig;
}

export type TabletKind =
  | "irradiated"
  | "ritual"
  | "delirium"
  | "breach"
  | "abyss"
  | "temple"
  | "overseer"
  | "expedition";

export interface TabletCheckConfig {
  rarity: RarityFlags;
  tabletTypes: TabletKind[];
  minUses: string;
  matchType: "any" | "all";
  wantedModIds: string[];
  customQuery: string;
}

export interface SavedTabletProfile {
  id: string;
  name: string;
  config: TabletCheckConfig;
}

export interface MetadataSummary {
  leagues: TradeLeague[];
  statCount: number;
  loadedAt?: number;
  loading: boolean;
  patchPackVersion?: string;
  patchPackUpdatedAt?: string;
  patchPackSource?: "bundled" | "cache" | "remote";
}

export interface AppSettings {
  league: string;
  hotkey: string;
  toggleOverlayHotkey: string;
  toggleMapTabletHotkey: string;
  chatCommands: ChatCommandConfig[];
  fontSize: number;
  lockToGame: boolean;
  autoHideOnBlur: boolean;
  onlyInGame: boolean;
  priceCheck: {
    item: PriceCheckItemSettings;
    gem: PriceCheckGemSettings;
  };
  mapCheck: MapCheckConfig;
  mapProfiles: SavedMapProfile[];
  tabletCheck: TabletCheckConfig;
  tabletProfiles: SavedTabletProfile[];
}
