import { App, getAllTags, TFile } from "obsidian";
import type {
  GraphColorRule,
  GroupShare,
  VaultStatistics,
} from "./types";
import { clamp, tokenizeQuery } from "./utils";

const OTHER_GROUP_ID = "vault-aquarium-other";

interface NoteContext {
  /** ヴォルト上の実パス。resolvedLinks と突き合わせるのは必ずこちら。 */
  rawPath: string;
  /** 判定用に小文字化したパス。表示やリンク照合には使わない。 */
  path: string;
  basename: string;
  tags: Set<string>;
}

export interface VaultStructureAnalyzer {
  analyze(rules: GraphColorRule[]): VaultStatistics;
}

/**
 * 公開APIだけでヴォルトを解析するMVP実装。
 * 将来グラフ設定の公開APIが追加された場合は、このクラスを差し替えられる。
 */
export class RuleBasedVaultAnalyzer implements VaultStructureAnalyzer {
  constructor(private readonly app: App) {}

  analyze(rules: GraphColorRule[]): VaultStatistics {
    const files = this.app.vault.getMarkdownFiles();
    const allContexts = files.map((file) => this.createContext(file));
    const enabledRules = rules.filter((rule) => rule.enabled);
    // 除外ルールも含めて、従来どおり「上から見て最初に一致した1つ」へ所属させる。
    // 所属先が除外ルールだったノートだけを母集団から抜く。
    const includedRules = enabledRules.filter((rule) => !rule.excludedFromFish);
    const excludedRules = enabledRules.filter((rule) => rule.excludedFromFish);
    const counts = new Map<string, number>();
    const contexts: NoteContext[] = [];
    let excludedNoteCount = 0;

    for (const context of allContexts) {
      const matchedRule = enabledRules.find((rule) =>
        this.matches(context, rule.query),
      );
      if (matchedRule?.excludedFromFish) {
        excludedNoteCount += 1;
        counts.set(matchedRule.id, (counts.get(matchedRule.id) ?? 0) + 1);
        continue;
      }
      contexts.push(context);
      const id = matchedRule?.id ?? OTHER_GROUP_ID;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }

    const noteCount = contexts.length;
    const toGroup = (rule: GraphColorRule): GroupShare => ({
      id: rule.id,
      name: rule.name,
      color: rule.color,
      count: counts.get(rule.id) ?? 0,
      ratio: noteCount ? (counts.get(rule.id) ?? 0) / noteCount : 0,
      query: rule.query,
      isFallback: false,
    });
    const groups: GroupShare[] = includedRules.map(toGroup);
    const excludedGroups: GroupShare[] = excludedRules.map((rule) => ({
      ...toGroup(rule),
      // 除外グループの比率は母集団に対してではなく、除外した中での割合で持つ。
      ratio: excludedNoteCount
        ? (counts.get(rule.id) ?? 0) / excludedNoteCount
        : 0,
    }));

    const otherCount = counts.get(OTHER_GROUP_ID) ?? 0;
    if (otherCount > 0 || groups.length === 0) {
      groups.push({
        id: OTHER_GROUP_ID,
        name: "その他",
        color: "#7aa2a8",
        count: otherCount,
        ratio: noteCount ? otherCount / noteCount : 0,
        query: "どのルールにも一致しないノート",
        isFallback: true,
      });
    }

    groups.sort((a, b) => b.count - a.count);
    excludedGroups.sort((a, b) => b.count - a.count);

    // 母集団のパス集合。除外したノートを行き先にも出発点にも数えないため、実パスで持つ。
    const population = new Set(contexts.map((context) => context.rawPath));
    const resolvedLinks = this.app.metadataCache.resolvedLinks;
    let linkCount = 0;
    const connectedPaths = new Set<string>();
    for (const [source, targets] of Object.entries(resolvedLinks)) {
      if (!population.has(source)) continue;
      for (const [target, count] of Object.entries(targets)) {
        if (!population.has(target)) continue;
        linkCount += count;
        connectedPaths.add(source);
        connectedPaths.add(target);
      }
    }

    // resolvedLinks のキーはヴォルト上の実パス。
    // 以前はここで小文字化したパスと突き合わせていたため、
    // 大文字を含むパス（Clippings/ など）が丸ごと「孤立」に数えられていた。
    const isolatedNoteCount = contexts.filter(
      ({ rawPath }) => !connectedPaths.has(rawPath),
    ).length;

    return {
      analyzedAt: new Date().toISOString(),
      noteCount,
      linkCount,
      // 1ノートあたり2リンクで十分に滑らかになる、見た目用の正規化値。
      linkDensity: clamp(linkCount / Math.max(1, noteCount * 2)),
      isolatedNoteCount,
      isolatedRatio: noteCount ? isolatedNoteCount / noteCount : 0,
      groups,
      excludedNoteCount,
      excludedGroups,
    };
  }

  private createContext(file: TFile): NoteContext {
    const cache = this.app.metadataCache.getFileCache(file);
    return {
      rawPath: file.path,
      path: file.path.toLocaleLowerCase("ja-JP"),
      basename: file.basename.toLocaleLowerCase("ja-JP"),
      tags: new Set(
        (cache ? getAllTags(cache) ?? [] : []).map((tag) =>
          tag.toLocaleLowerCase("ja-JP"),
        ),
      ),
    };
  }

  private matches(context: NoteContext, query: string): boolean {
    const tokens = this.tokenize(query);
    if (tokens.length === 0) return false;

    // Obsidianの検索と同じく、空白区切りはAND、`OR` で区切ったブロックはOR。
    // OR が無ければ従来どおり全トークンのANDになる。
    const orBlocks: string[][] = [[]];
    for (const token of tokens) {
      if (/^or$/i.test(token)) {
        orBlocks.push([]);
        continue;
      }
      orBlocks[orBlocks.length - 1].push(token);
    }
    const blocks = orBlocks.filter((block) => block.length > 0);
    if (blocks.length === 0) return false;

    return blocks.some((block) =>
      block.every((rawToken) => {
        const negated = rawToken.startsWith("-");
        const token = negated ? rawToken.slice(1) : rawToken;
        const matched = this.matchesToken(context, token);
        return negated ? !matched : matched;
      }),
    );
  }

  private matchesToken(context: NoteContext, token: string): boolean {
    const separator = token.indexOf(":");
    const key = separator >= 0 ? token.slice(0, separator).toLowerCase() : "";
    const rawValue = separator >= 0 ? token.slice(separator + 1) : token;
    const value = rawValue.replace(/^['\"]|['\"]$/g, "").toLocaleLowerCase("ja-JP");

    if (!value) return false;
    if (key === "path") return context.path.includes(value);
    if (key === "file") {
      return context.basename.includes(value) || context.path.includes(value);
    }
    if (key === "tag") {
      const tag = value.startsWith("#") ? value : `#${value}`;
      return [...context.tags].some(
        (candidate) => candidate === tag || candidate.startsWith(`${tag}/`),
      );
    }
    if (key === "extension") return value === "md" || value === ".md";

    const tagValue = value.startsWith("#") ? value : `#${value}`;
    return (
      context.path.includes(value) ||
      [...context.tags].some(
        (candidate) =>
          candidate === tagValue || candidate.startsWith(`${tagValue}/`),
      )
    );
  }

  private tokenize(query: string): string[] {
    return tokenizeQuery(query);
  }
}
