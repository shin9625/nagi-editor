import { describe, it, expect, beforeEach } from "vitest";
import {
  DEFAULT_SNIPPETS,
  addUserSnippet,
  collectMatchingSnippets,
  deleteUserSnippet,
  loadUserSnippets,
  saveUserSnippets,
} from "./snippets";

describe("snippets", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("DEFAULT_SNIPPETS に Markdown・日本語実務・コードスニペットが含まれている", () => {
    const triggers = DEFAULT_SNIPPETS.map((s) => s.trigger);
    expect(triggers).toContain("table");
    expect(triggers).toContain("callout");
    expect(triggers).toContain("date");
    expect(triggers).toContain("nippo");
    expect(triggers).toContain("mail");
    expect(triggers).toContain("fn");
  });

  it("addUserSnippet / loadUserSnippets / saveUserSnippets / deleteUserSnippet が永続化を含めて動作する", () => {
    expect(loadUserSnippets()).toEqual([]);

    const added = addUserSnippet({
      trigger: "todo",
      label: "TODO コメント",
      body: "// TODO: ${1:内容}",
      language: "typescript",
    });
    expect(added.id).toBeTruthy();

    const loaded = loadUserSnippets();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].trigger).toBe("todo");

    const remaining = deleteUserSnippet(added.id);
    expect(remaining).toHaveLength(0);
    expect(loadUserSnippets()).toEqual([]);

    saveUserSnippets([{ id: "custom-1", trigger: "sig", label: "署名", body: "-- Nagi", language: "all" }]);
    expect(loadUserSnippets()).toHaveLength(1);
  });

  it("collectMatchingSnippets が言語フィルタ・プレフィックス一致・ユーザー優先を行う", () => {
    const mdMatches = collectMatchingSnippets("ta", "markdown", []);
    expect(mdMatches.map((s) => s.trigger)).toEqual(["table", "task"]);

    // plaintext では markdown 専用スニペットは出ない
    const plainMatches = collectMatchingSnippets("ta", "plaintext", []);
    expect(plainMatches).toHaveLength(0);

    // 同一トリガーがあればユーザー定義を優先
    const userOverride = [
      { id: "u1", trigger: "date", label: "カスタム日付", body: "2026/12/13", language: "all" as const },
    ];
    const dateMatches = collectMatchingSnippets("da", "plaintext", userOverride);
    expect(dateMatches).toHaveLength(1);
    expect(dateMatches[0].id).toBe("u1");
  });
});
