import { describe, it, expect } from "vitest";
import { computeTextStats, fuzzyScore } from "./textStats";

describe("textStats", () => {
  it("空文字に対してすべて 0 を返す", () => {
    expect(computeTextStats("")).toEqual({
      totalChars: 0,
      charsNoWhitespace: 0,
      fullWidthChars: 0,
      halfWidthChars: 0,
      lines: 0,
      paragraphs: 0,
      manuscriptPages: 0,
      readingMinutes: 0,
    });
  });

  it("空白のみのテキストでは原稿用紙換算と読了時間が 0 になる", () => {
    const stats = computeTextStats("   \n　\t\n");
    expect(stats.charsNoWhitespace).toBe(0);
    expect(stats.manuscriptPages).toBe(0);
    expect(stats.readingMinutes).toBe(0);
    expect(stats.paragraphs).toBe(0);
    expect(stats.lines).toBe(3);
  });

  it("日本語・英語混在テキストの全角/半角・段落・原稿用紙・読了時間を正確に計算する", () => {
    const text = "吾輩は猫である。\r\nHello World!\r\n\r\n名前はまだ無い。";
    const stats = computeTextStats(text);

    // 改行を \n に正規化: "吾輩は猫である。\nHello World!\n\n名前はまだ無い。"
    expect(stats.lines).toBe(4);
    expect(stats.paragraphs).toBe(2);
    expect(stats.fullWidthChars).toBe(16); // 「吾輩は猫である。」(8) + 「名前はまだ無い。」(8)
    expect(stats.halfWidthChars).toBe(12); // "Hello World!" (12)
    expect(stats.charsNoWhitespace).toBe(27); // 16 + 11 (半角スペース除く)
    expect(stats.manuscriptPages).toBe(1);
    expect(stats.readingMinutes).toBe(1);
  });

  it("400字詰め原稿用紙と読了時間（500字/分）の境界値を正しく計算する", () => {
    expect(computeTextStats("あ".repeat(400)).manuscriptPages).toBe(1);
    expect(computeTextStats("あ".repeat(401)).manuscriptPages).toBe(2);

    expect(computeTextStats("あ".repeat(500)).readingMinutes).toBe(1);
    expect(computeTextStats("あ".repeat(501)).readingMinutes).toBe(2);
  });

  it("サロゲートペア文字を 1 文字としてカウントする", () => {
    const stats = computeTextStats("𠮷野家🍣");
    expect(stats.totalChars).toBe(4);
    expect(stats.charsNoWhitespace).toBe(4);
    expect(stats.fullWidthChars).toBe(4);
  });
});

describe("fuzzyScore", () => {
  it("空クエリには 0、不一致には -1 を返す", () => {
    expect(fuzzyScore("", "src/main.ts")).toBe(0);
    expect(fuzzyScore("   ", "src/main.ts")).toBe(0);
    expect(fuzzyScore("xyz", "src/main.ts")).toBe(-1);
    expect(fuzzyScore("tsm", "main.ts")).toBe(-1);
  });

  it("連続一致・先頭一致・区切り直後一致がより高いスコアになる", () => {
    const exactPrefix = fuzzyScore("main", "main.ts");
    const boundaryMatch = fuzzyScore("main", "src/main.ts");
    const scatteredMatch = fuzzyScore("main", "m_a_i_n.ts");

    expect(exactPrefix).toBeGreaterThan(boundaryMatch);
    expect(boundaryMatch).toBeGreaterThan(scatteredMatch);
    expect(scatteredMatch).toBeGreaterThan(0);
  });

  it("大文字・小文字を区別せずにマッチし、キャメルケース境界を評価する", () => {
    const camel = fuzzyScore("lfv", "largeFileViewer.ts");
    const plain = fuzzyScore("lfv", "lxxfxxv.ts");
    expect(camel).toBeGreaterThan(plain);
  });
});
