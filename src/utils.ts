import type { FishAppearance } from "./types";

export const clamp = (value: number, min = 0, max = 1): number =>
  Math.min(max, Math.max(min, value));

const normalizeHex = (hex: string): string => {
  const value = hex.replace("#", "");
  if (/^[0-9a-f]{3}$/i.test(value)) {
    return value
      .split("")
      .map((character) => character + character)
      .join("");
  }
  return /^[0-9a-f]{6}$/i.test(value) ? value : "808080";
};

export function lerpColor(from: string, to: string, amount: number): string {
  const start = normalizeHex(from);
  const end = normalizeHex(to);
  const channels = [0, 2, 4].map((index) => {
    const a = Number.parseInt(start.slice(index, index + 2), 16);
    const b = Number.parseInt(end.slice(index, index + 2), 16);
    return Math.round(a + (b - a) * amount)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

export function colorDistance(a: string, b: string): number {
  const left = normalizeHex(a);
  const right = normalizeHex(b);
  return Math.sqrt(
    [0, 2, 4]
      .map((index) => {
        const difference =
          Number.parseInt(left.slice(index, index + 2), 16) -
          Number.parseInt(right.slice(index, index + 2), 16);
        return difference * difference;
      })
      .reduce((sum, value) => sum + value, 0),
  );
}

export function lerpAppearance(
  current: FishAppearance,
  target: FishAppearance,
  amount: number,
): FishAppearance {
  const accentCount = Math.max(
    1,
    current.accentColors.length,
    target.accentColors.length,
  );
  const currentAccents = current.accentColors.length
    ? current.accentColors
    : [current.patternColor];
  const targetAccents = target.accentColors.length
    ? target.accentColors
    : [target.patternColor];

  const result: FishAppearance = {
    bodyColor: lerpColor(current.bodyColor, target.bodyColor, amount),
    finColor: lerpColor(current.finColor, target.finColor, amount),
    patternColor: lerpColor(current.patternColor, target.patternColor, amount),
    accentColors: Array.from({ length: accentCount }, (_, index) =>
      lerpColor(
        currentAccents[index % currentAccents.length],
        targetAccents[index % targetAccents.length],
        amount,
      ),
    ),
    patternAmount:
      current.patternAmount +
      (target.patternAmount - current.patternAmount) * amount,
    patternType: current.patternType,
    boundarySoftness:
      current.boundarySoftness +
      (target.boundarySoftness - current.boundarySoftness) * amount,
    fragmentation:
      current.fragmentation +
      (target.fragmentation - current.fragmentation) * amount,
    structureDetail:
      current.structureDetail +
      (target.structureDetail - current.structureDetail) * amount,
    primaryShare:
      current.primaryShare +
      (target.primaryShare - current.primaryShare) * amount,
    vitality:
      current.vitality + (target.vitality - current.vitality) * amount,
  };

  const closeEnough =
    colorDistance(result.bodyColor, target.bodyColor) < 4 &&
    colorDistance(result.finColor, target.finColor) < 4 &&
    Math.abs(result.patternAmount - target.patternAmount) < 0.02;
  result.patternType = closeEnough ? target.patternType : current.patternType;
  return result;
}

/**
 * 保存する価値があるだけ外観が動いたか。
 *
 * 色は6時間の時定数でじわじわ動くため、浮動小数点の微差では毎回差分が出てしまう。
 * 実際に描画へ出るのは 1/255 刻みの整数色なので、そこに届かない変化は「変わっていない」と扱う。
 * 書かなかった場合も appearanceUpdatedAt が古いまま残るため、次回起動時の
 * 経過時間ぶんの補間で正しい位置へ追いつく。取りこぼしにはならない。
 */
export function hasVisibleAppearanceChange(
  before: FishAppearance,
  after: FishAppearance,
): boolean {
  if (before.patternType !== after.patternType) return true;
  if (before.accentColors.length !== after.accentColors.length) return true;
  const colorMoved = (a: string, b: string): boolean => colorDistance(a, b) >= 1;
  if (colorMoved(before.bodyColor, after.bodyColor)) return true;
  if (colorMoved(before.finColor, after.finColor)) return true;
  if (colorMoved(before.patternColor, after.patternColor)) return true;
  for (let index = 0; index < before.accentColors.length; index += 1) {
    if (colorMoved(before.accentColors[index], after.accentColors[index])) {
      return true;
    }
  }
  const numberMoved = (a: number, b: number): boolean => Math.abs(a - b) >= 0.005;
  return (
    numberMoved(before.patternAmount, after.patternAmount) ||
    numberMoved(before.boundarySoftness, after.boundarySoftness) ||
    numberMoved(before.fragmentation, after.fragmentation) ||
    numberMoved(before.structureDetail, after.structureDetail) ||
    numberMoved(before.primaryShare, after.primaryShare) ||
    numberMoved(before.vitality, after.vitality)
  );
}

export function copyAppearance(appearance: FishAppearance): FishAppearance {
  return {
    ...appearance,
    accentColors: [...appearance.accentColors],
  };
}

/**
 * Obsidian検索のサブセットをトークンへ分解する。
 * `path:` などのキー付き、引用符つき、先頭 `-` の否定に対応する。
 */
export function tokenizeQuery(query: string): string[] {
  return (
    query.match(
      /-?(?:(?:path|tag|file|extension):(?:"[^"]*"|'[^']*'|[^\s]+)|"[^"]*"|'[^']*'|[^\s]+)/gi,
    ) ?? []
  );
}

/**
 * クエリから人が読めるグループ名を作る。
 *
 * 旧実装は `^(?:path|tag|...):(?:"..."|'...'|(.+))$` の `(.+)` が2つ目以降の
 * トークンまで飲み込み、`path:アイデア path:企画書` から
 * 「アイデア path:企画書」という名前を作っていた。
 */
export function groupNameFromQuery(query: string): string {
  const compact = query.trim().replace(/\s+/g, " ");
  if (!compact) return "グループ";
  const labels = tokenizeQuery(compact)
    .filter((token) => !token.startsWith("-") && !/^or$/i.test(token))
    .map((token) => {
      const separator = token.indexOf(":");
      const value = separator >= 0 ? token.slice(separator + 1) : token;
      return value
        .replace(/^["']|["']$/g, "")
        .replace(/^#/, "")
        .trim();
    })
    .filter((value) => value.length > 0);
  const unique = [...new Set(labels)];
  if (unique.length === 0) return compact;
  const head = unique.slice(0, 3).join(" / ");
  return unique.length > 3 ? `${head} ほか` : head;
}

/** 名前がクエリ断片を含んでしまっている（旧 nameFromQuery の壊れた出力）か。 */
export function isBrokenGroupName(name: string): boolean {
  return /(?:^|\s)(?:path|tag|file|extension):/i.test(name);
}

export function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function formatJapaneseDate(iso: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function createId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 9);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}
