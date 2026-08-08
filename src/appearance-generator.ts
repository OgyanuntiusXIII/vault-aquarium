import type {
  FishAppearance,
  GroupShare,
  PatternType,
  VaultStatistics,
} from "./types";
import { clamp } from "./utils";

const FALLBACK_BODY = "#4f8fd8";

/**
 * 1ノートあたりのリンク数が、この値で「振り切った」扱いになる。
 *
 * 旧実装は `clamp(linkCount / (noteCount * 2))` で、**平均2リンク/ノートで1.0に達していた**。
 * 実測（MyBrain: 2,123ノート / 9,361リンク＝4.4リンク/ノート）では完全に飽和し、
 * 現実的なヴォルトのほとんどが上限へ張り付いて、見た目がまったく動かなかった。
 * 対数にして、小さなヴォルトから大きなヴォルトまで同じ幅で効くようにする。
 */
const LINKS_PER_NOTE_AT_FULL = 20;

/**
 * ノート数が、この値で「振り切った」扱いになる。
 * 旧実装 `1 - exp(-noteCount / 180)` は**約830ノートで頭打ち**だった。
 */
const NOTE_COUNT_AT_FULL = 100000;

export class AppearanceGenerator {
  generate(statistics: VaultStatistics): FishAppearance {
    const groups = this.visualGroups(statistics.groups);
    const first = groups[0];
    const second = groups[1];
    const patternGroups = groups.slice(1);
    const entropy = this.normalizedEntropy(groups);
    const minorityRatio = patternGroups.reduce(
      (sum, group) => sum + group.ratio,
      0,
    );
    const perNote = statistics.linkCount / Math.max(1, statistics.noteCount);
    const linkRichness = clamp(
      Math.log10(1 + perNote) / Math.log10(1 + LINKS_PER_NOTE_AT_FULL),
    );
    const scale = clamp(
      Math.log10(1 + statistics.noteCount) /
        Math.log10(1 + NOTE_COUNT_AT_FULL),
    );

    const bodyColor = first?.color ?? FALLBACK_BODY;
    return {
      bodyColor,
      // 元素材で白い領域はすべて胴体色。第2グループ以降は模様専用。
      finColor: bodyColor,
      patternColor: second?.color ?? bodyColor,
      accentColors: this.accentColors(patternGroups, bodyColor),
      patternAmount: clamp(
        0.08 + minorityRatio * 0.9 + statistics.isolatedRatio * 0.12,
        0.08,
        0.78,
      ),
      patternType: this.patternType(groups, entropy),
      boundarySoftness: clamp(0.15 + linkRichness * 0.85),
      fragmentation: clamp(
        statistics.isolatedRatio * 0.8 + Math.max(0, groups.length - 3) * 0.06,
      ),
      structureDetail: scale,
      primaryShare: clamp(first?.ratio ?? 1),
      // リンクが豊かで、孤立ノートが少ないほど、ヒレをよく振る。
      vitality: clamp(
        0.15 + linkRichness * 0.55 + (1 - statistics.isolatedRatio) * 0.3,
      ),
    };
  }

  /**
   * 「その他」は未分類数の表示専用。魚の色は登録ルール間の一致数だけで決める。
   * まだ1件も一致しない場合は、優先順位1位の登録色を穏やかな初期色として使う。
   */
  private visualGroups(groups: GroupShare[]): GroupShare[] {
    const configured = groups.filter(
      (group) =>
        !group.isFallback && group.id !== "vault-aquarium-other",
    );
    const matched = configured.filter((group) => group.count > 0);
    if (matched.length === 0) {
      return configured[0] ? [{ ...configured[0], ratio: 1 }] : [];
    }
    const topTwo = matched.sort((a, b) => b.count - a.count).slice(0, 2);
    const selectedTotal = topTwo.reduce((sum, group) => sum + group.count, 0);
    return topTwo.map((group) => ({
        ...group,
        ratio: group.count / selectedTotal,
      }));
  }

  private accentColors(
    patternGroups: GroupShare[],
    fallbackColor: string,
  ): string[] {
    const colors = patternGroups.map((group) => group.color);
    if (colors.length === 0) colors.push(fallbackColor);
    return colors.slice(0, 6);
  }

  private patternType(groups: GroupShare[], entropy: number): PatternType {
    const first = groups[0]?.ratio ?? 1;
    const second = groups[1]?.ratio ?? 0;
    if (first >= 0.65 || groups.length <= 1) return "gradient";
    if (groups.length === 2 && Math.abs(first - second) <= 0.15) {
      return "bicolor";
    }
    if (groups.length >= 4 && entropy < 0.84) return "spots";
    if (groups.length >= 3 && entropy >= 0.72) return "marble";
    return groups.length >= 4 ? "spots" : "bicolor";
  }

  private normalizedEntropy(groups: GroupShare[]): number {
    if (groups.length <= 1) return 0;
    const entropy = groups.reduce(
      (sum, group) =>
        group.ratio > 0 ? sum - group.ratio * Math.log(group.ratio) : sum,
      0,
    );
    return entropy / Math.log(groups.length);
  }
}
