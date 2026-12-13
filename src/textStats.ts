/**
 * テキスト統計（文字数・原稿用紙換算・読了時間）および軽量ファジー検索スコア計算モジュール
 */

export interface TextStats {
  totalChars: number;
  charsNoWhitespace: number;
  fullWidthChars: number;
  halfWidthChars: number;
  lines: number;
  paragraphs: number;
  manuscriptPages: number;
  readingMinutes: number;
}

/**
 * テキストの詳細統計（文字数、全角/半角、行数、段落数、400字詰め原稿用紙換算、読了目安分）を算出する
 */
export function computeTextStats(text: string): TextStats {
  if (!text) {
    return {
      totalChars: 0,
      charsNoWhitespace: 0,
      fullWidthChars: 0,
      halfWidthChars: 0,
      lines: 0,
      paragraphs: 0,
      manuscriptPages: 0,
      readingMinutes: 0,
    };
  }

  const normalized = text.replace(/\r\n|\r/g, "\n");
  let totalChars = 0;
  let charsNoWhitespace = 0;
  let fullWidthChars = 0;
  let halfWidthChars = 0;

  for (const ch of normalized) {
    totalChars += 1;
    if (!/\s/.test(ch)) {
      charsNoWhitespace += 1;
    }
    if (ch !== "\n") {
      const code = ch.codePointAt(0) ?? 0;
      const isHalfWidth = code <= 0x007f || (code >= 0xff61 && code <= 0xff9f);
      if (isHalfWidth) {
        halfWidthChars += 1;
      } else {
        fullWidthChars += 1;
      }
    }
  }

  const lines = normalized.split("\n").length;
  const paragraphs = normalized
    .split(/\n\s*\n/)
    .filter((block) => block.trim().length > 0).length;

  const manuscriptPages = charsNoWhitespace === 0 ? 0 : Math.ceil(charsNoWhitespace / 400);
  const readingMinutes = charsNoWhitespace === 0 ? 0 : Math.max(1, Math.ceil(charsNoWhitespace / 500));

  return {
    totalChars,
    charsNoWhitespace,
    fullWidthChars,
    halfWidthChars,
    lines,
    paragraphs,
    manuscriptPages,
    readingMinutes,
  };
}

const BOUNDARY_CHARS = new Set(["/", "\\", "_", "-", ".", " "]);

/**
 * 軽量ファジー検索スコアを算出する（不一致時は -1）
 * 連続一致・先頭一致・区切り直後一致・キャメルケース境界に加点する
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  if (!target) return -1;

  const tLower = target.toLowerCase();
  let score = 0;
  let qIdx = 0;
  let prevMatchIdx = -1;
  let consecutive = 0;

  for (let tIdx = 0; tIdx < tLower.length && qIdx < q.length; tIdx++) {
    if (tLower[tIdx] !== q[qIdx]) continue;

    score += 10;

    // 先頭一致ボーナス
    if (tIdx === 0) {
      score += 25;
    }

    // 連続一致ボーナス
    if (prevMatchIdx !== -1 && tIdx === prevMatchIdx + 1) {
      consecutive += 1;
      score += 18 + Math.min(consecutive * 4, 24);
    } else {
      consecutive = 0;
    }

    // 区切り文字直後またはキャメルケース境界ボーナス
    if (tIdx > 0) {
      const prevChar = target[tIdx - 1];
      const currChar = target[tIdx];
      if (BOUNDARY_CHARS.has(prevChar)) {
        score += 15;
      } else if (
        prevChar >= "a" &&
        prevChar <= "z" &&
        currChar >= "A" &&
        currChar <= "Z"
      ) {
        score += 12;
      }
    }

    // 大文字小文字まで完全一致した場合の微加点
    if (target[tIdx] === query[qIdx]) {
      score += 2;
    }

    prevMatchIdx = tIdx;
    qIdx += 1;
  }

  if (qIdx < q.length) {
    return -1;
  }

  // 文字列が短い・密な一致ほど優遇
  score -= Math.min(20, Math.floor((target.length - q.length) / 4));
  return Math.max(1, score);
}
