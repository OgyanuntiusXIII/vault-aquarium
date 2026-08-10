export type PatternType = "gradient" | "bicolor" | "marble" | "spots";

export interface GraphColorRule {
  id: string;
  name: string;
  query: string;
  color: string;
  enabled: boolean;
  /**
   * 魚の母集団から外す。グラフビューの色分けはそのまま残し、
   * 魚の統計・色・比率の計算からだけ対象外にする。
   *
   * グラフでは「大量にあるものを沈めるための色」が、魚では逆に
   * 上位2グループを占領してしまうため、そこを切り離すための設定。
   */
  excludedFromFish?: boolean;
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
  /** 母集団のノート数。除外ルールに一致したノートは含まない。 */
  noteCount: number;
  linkCount: number;
  linkDensity: number;
  isolatedNoteCount: number;
  isolatedRatio: number;
  groups: GroupShare[];
  /** 母集団から外したノート数。過去の記録には無いので任意。 */
  excludedNoteCount?: number;
  /** 除外したルールの内訳。設定画面での確認用で、色決定には使わない。 */
  excludedGroups?: GroupShare[];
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
