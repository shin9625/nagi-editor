import {
  autocompletion,
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import type { LanguageId, UserSnippet } from "./types";

export const SNIPPETS_STORAGE_KEY = "nagi_user_snippets_v1";

export const DEFAULT_SNIPPETS: UserSnippet[] = [
  // Markdown
  {
    id: "builtin-md-table",
    trigger: "table",
    label: "Markdown テーブル",
    language: "markdown",
    body: "| ${1:項目} | ${2:内容} |\n| --- | --- |\n| ${3:値1} | ${4:値2} |",
  },
  {
    id: "builtin-md-callout",
    trigger: "callout",
    label: "Markdown 引用コールアウト",
    language: "markdown",
    body: "> **${1:NOTE}**: ${2:補足内容}",
  },
  {
    id: "builtin-md-code",
    trigger: "code",
    label: "Markdown コードブロック",
    language: "markdown",
    body: "```${1:ts}\n${2:// code}\n```",
  },
  {
    id: "builtin-md-task",
    trigger: "task",
    label: "Markdown タスクリスト",
    language: "markdown",
    body: "- [ ] ${1:タスク内容}",
  },
  {
    id: "builtin-md-link",
    trigger: "link",
    label: "Markdown リンク",
    language: "markdown",
    body: "[${1:リンク名}](${2:https://example.com})",
  },

  // 汎用・日本語実務
  {
    id: "builtin-all-date",
    trigger: "date",
    label: "今日の日付 (YYYY-MM-DD)",
    language: "all",
    body: "{{TODAY}}",
  },
  {
    id: "builtin-all-nippo",
    trigger: "nippo",
    label: "日報テンプレート",
    language: "all",
    body: "# 日報 ({{TODAY}})\n\n## 本日の実施事項\n- ${1:実施内容}\n\n## 所感・課題\n- ${2:課題や気づき}\n\n## 明日の予定\n- ${3:予定}",
  },
  {
    id: "builtin-all-mail",
    trigger: "mail",
    label: "ビジネスメール挨拶",
    language: "all",
    body: "いつも大変お世話になっております。\n${1:株式会社〇〇}の${2:氏名}です。\n\n${3:本文}\n\n引き続きよろしくお願いいたします。",
  },

  // コード汎用
  {
    id: "builtin-code-fn",
    trigger: "fn",
    label: "関数定義",
    language: "all",
    body: "function ${1:name}(${2:params}) {\n  ${3}\n}",
  },
  {
    id: "builtin-code-if",
    trigger: "if",
    label: "if 条件分岐",
    language: "all",
    body: "if (${1:condition}) {\n  ${2}\n}",
  },
  {
    id: "builtin-code-log",
    trigger: "log",
    label: "コンソール出力",
    language: "all",
    body: "console.log(${1:value});",
  },
];

function formatToday(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function resolveBodyVariables(body: string): string {
  return body.replace(/\{\{TODAY\}\}/g, formatToday());
}

export function loadUserSnippets(): UserSnippet[] {
  try {
    const raw = localStorage.getItem(SNIPPETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is UserSnippet =>
        Boolean(item) &&
        typeof item.id === "string" &&
        typeof item.trigger === "string" &&
        typeof item.label === "string" &&
        typeof item.body === "string"
    );
  } catch {
    return [];
  }
}

export function saveUserSnippets(list: UserSnippet[]): void {
  try {
    localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function addUserSnippet(input: Omit<UserSnippet, "id"> & { id?: string }): UserSnippet {
  const current = loadUserSnippets();
  const item: UserSnippet = {
    id: input.id ?? `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    trigger: input.trigger.trim(),
    label: input.label.trim() || input.trigger.trim(),
    body: input.body,
    language: input.language ?? "all",
  };
  saveUserSnippets([...current, item]);
  return item;
}

export function deleteUserSnippet(id: string): UserSnippet[] {
  const next = loadUserSnippets().filter((s) => s.id !== id);
  saveUserSnippets(next);
  return next;
}

/**
 * 指定言語とプレフィックスに一致するスニペット一覧を返す（ユーザー定義を優先）
 */
export function collectMatchingSnippets(
  prefix: string,
  lang: LanguageId,
  userSnippets: UserSnippet[] = loadUserSnippets()
): UserSnippet[] {
  const q = prefix.toLowerCase();
  const merged = [...userSnippets, ...DEFAULT_SNIPPETS];
  const seenTriggers = new Set<string>();
  const results: UserSnippet[] = [];

  for (const s of merged) {
    const targetLang = s.language ?? "all";
    if (targetLang !== "all" && targetLang !== lang) continue;
    const triggerLower = s.trigger.toLowerCase();
    if (q && !triggerLower.startsWith(q)) continue;
    if (seenTriggers.has(triggerLower)) continue;
    seenTriggers.add(triggerLower);
    results.push(s);
  }
  return results;
}

export function buildSnippetCompletionSource(getLanguage: () => LanguageId) {
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[\w-]+/);
    if (!word && !context.explicit) return null;

    const prefix = word ? word.text : "";
    const matched = collectMatchingSnippets(prefix, getLanguage());
    if (matched.length === 0) return null;

    const options: Completion[] = matched.map((s) =>
      snippetCompletion(resolveBodyVariables(s.body), {
        label: s.trigger,
        detail: s.label,
        type: "snippet",
      })
    );

    return {
      from: word ? word.from : context.pos,
      options,
      validFor: /^[\w-]*$/,
    };
  };
}

export function createSnippetExtension(getLanguage: () => LanguageId): Extension {
  return autocompletion({
    override: [buildSnippetCompletionSource(getLanguage)],
    activateOnTyping: true,
    icons: true,
  });
}
