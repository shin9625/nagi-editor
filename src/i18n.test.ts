import { describe, it, expect } from "vitest";
import { MESSAGES, getWelcomeDoc, t, type I18nKey } from "./i18n";

describe("i18n", () => {
  it("日本語 (ja) と英語 (en) の辞書キーが完全に一致している", () => {
    const jaKeys = Object.keys(MESSAGES.ja).sort();
    const enKeys = Object.keys(MESSAGES.en).sort();
    expect(jaKeys).toEqual(enKeys);
  });

  it("すべての辞書エントリが空文字でない", () => {
    for (const key of Object.keys(MESSAGES.ja) as I18nKey[]) {
      expect(MESSAGES.ja[key].length).toBeGreaterThan(0);
      expect(MESSAGES.en[key].length).toBeGreaterThan(0);
    }
  });

  it("t() がプレースホルダパラメータを正しく置換する", () => {
    expect(t("ja", "toastReplacedCount", { count: 42 })).toContain("42");
    expect(t("en", "toastReplacedCount", { count: 42 })).toContain("42");
    expect(t("en", "toastShortcutChanged", { combo: "Ctrl+K" })).toBe("Shortcut changed to Ctrl+K");
  });

  it("getWelcomeDoc が言語別のタイトル・本文を返す", () => {
    expect(getWelcomeDoc("ja").title).toBe("ようこそ.md");
    expect(getWelcomeDoc("en").title).toBe("Welcome.md");
  });
});
