export type PatternType = "gradient" | "bicolor" | "marble" | "spots";

export interface GraphColorRule {
  id: string;
  name: string;
  query: string;
  color: string;
  enabled: boolean;
}

export interface GroupShare {
  id: string;
  name: string;
  color: string;
  count: number;
  ratio: number;
  query: string;
  isFallback: boolean;
}

export interface VaultStatistics {
  analyzedAt: string;
  noteCount: number;
  linkCount: number;
  linkDensity: number;
  isolatedNoteCount: number;
  isolatedRatio: number;
  groups: GroupShare[];
}

export interface FishAppearance {
  bodyColor: string;
  finColor: string;
  patternColor: string;
  accentColors: string[];
  patternAmount: number;
  patternType: PatternType;
  boundarySoftness: number;
  fragmentation: number;
  structureDetail: number;
  /**
   * 上位2グループのうち第1グループが占める比率（0..1）。
   * 模様の境目をどこへ置くかに使う。1に近いほど胴体色の面積が広い。
   */
  primaryShare: number;
  /**
   * 「元気さ」（0..1）。リンクの豊かさと、孤立していないノートの割合から決まる。
   * ヒレを振る速さと振れ幅に使う。
   */
  vitality: number;
}

export interface GrowthRecord {
  id: string;
  recordedAt: string;
  kind: "installed" | "monthly";
  appearance: FishAppearance;
  statistics: VaultStatistics;
}

export interface VaultAquariumSettings {
  fishName: string;
  showFish: boolean;
  fishSize: number;
  swimSpeed: number;
  opacity: number;
  rules: GraphColorRule[];
}

export interface VaultAquariumData {
  dataVersion: number;
  settings: VaultAquariumSettings;
  installedAt: string;
  currentAppearance: FishAppearance;
  targetAppearance: FishAppearance;
  appearanceUpdatedAt: string;
  latestStatistics: VaultStatistics | null;
  growthRecords: GrowthRecord[];
}
