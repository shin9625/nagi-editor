import { Compartment, EditorSelection, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { highlightSelectionMatches, selectNextOccurrence } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";

import { rust } from "@codemirror/lang-rust";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { markdown } from "@codemirror/lang-markdown";
import { json } from "@codemirror/lang-json";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { cpp } from "@codemirror/lang-cpp";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";

import { invisibleCharsExtension } from "./invisibleChars";
import { bookmarkExtension, extractBookmarkLines, setBookmarksEffect } from "./bookmarks";
import { searchHighlightExtension, setSearchHighlightEffect, type SearchHighlightQuery } from "./searchHighlight";
import { alignDelimitedColumns, detectDelimiter } from "./csvUtils";
import { icons } from "./icons";
import { createSnippetExtension } from "./snippets";
import type { EditorSettings, LanguageId, LineEnding, TextTransformOp } from "./types";

export interface EditorCallbacks {
  onDocChange: (newContent: string, insertedText: string | null) => void;
  onCursorChange: (info: {
    line: number;
    col: number;
    selectionChars: number;
    selectionLines: number;
    totalLines: number;
    totalChars: number;
  }) => void;
  onToggleBookmark?: (lineNumber: number) => void;
  onBookmarksSync?: (lines: number[]) => void;
  onScroll?: (ratio: number) => void;
}

const nagiHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword], color: "var(--syn-keyword)", fontWeight: "600" },
  { tag: [t.name, t.deleted, t.character, t.macroName], color: "var(--syn-ident)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: "var(--syn-func)" },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: "var(--syn-const)" },
  { tag: [t.definition(t.name), t.separator], color: "var(--syn-ident)" },
  { tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.modifier, t.self, t.namespace], color: "var(--syn-type)" },
  { tag: [t.operator, t.url, t.escape, t.regexp, t.link, t.special(t.string)], color: "var(--syn-operator)" },
  { tag: [t.meta, t.comment], color: "var(--syn-comment)" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.heading, fontWeight: "bold", color: "var(--syn-heading)" },
  { tag: [t.atom, t.bool, t.special(t.variableName)], color: "var(--syn-number)" },
  { tag: [t.processingInstruction, t.string, t.inserted], color: "var(--syn-string)" },
  { tag: t.tagName, color: "var(--syn-keyword)" },
  { tag: t.attributeName, color: "var(--syn-type)" },
  { tag: t.invalid, color: "var(--danger)", textDecoration: "underline wavy" },
]);

const yamlLang = StreamLanguage.define({
  token(stream) {
    if (stream.sol()) {
      if (stream.match(/^(?:---|\.\.\.)(?:\s|$)/)) return "meta";
    }
    if (stream.eatSpace()) return null;
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"/) || stream.match(/^'(?:[^']|'')*'/)) {
      return "string";
    }
    if (stream.match(/^-\s+/)) return "operator";
    if (stream.match(/^[A-Za-z0-9_.-]+(?=\s*:)/)) {
      return "keyword";
    }
    if (stream.match(/^[:[\]{},&*!|>?]/)) return "operator";
    if (stream.match(/^(?:true|false|null|~|yes|no)\b/i)) return "atom";
    if (stream.match(/^-?\d+(?:\.\d+)?\b/)) return "number";
    stream.next();
    return null;
  },
});

const SHELL_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "case", "esac", "for", "select",
  "while", "until", "do", "done", "in", "function", "return", "exit",
  "export", "local", "readonly", "declare", "typeset", "unset", "echo",
  "printf", "source", "alias", "shift", "trap", "break", "continue",
]);

const shellLang = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"/) || stream.match(/^'[^']*'/)) {
      return "string";
    }
    if (stream.match(/^\$\{[^}]+\}/) || stream.match(/^\$[A-Za-z0-9_@*#?$!-]+/)) {
      return "variableName";
    }
    if (stream.match(/^-?\d+(?:\.\d+)?\b/)) return "number";
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_-]*/)) {
      const word = stream.current();
      return SHELL_KEYWORDS.has(word) ? "keyword" : null;
    }
    if (stream.match(/^(?:&&|\|\||>>|<<|[|&;<>()=])/)) return "operator";
    stream.next();
    return null;
  },
});

const PS_KEYWORDS = new Set([
  "function", "filter", "param", "begin", "process", "end", "if", "elseif",
  "else", "switch", "foreach", "for", "while", "do", "until", "break",
  "continue", "return", "throw", "try", "catch", "finally", "trap",
  "class", "enum", "using", "in", "exit",
]);

const powershellLang = StreamLanguage.define<{ inBlockComment: boolean }>({
  startState() {
    return { inBlockComment: false };
  },
  token(stream, state) {
    if (state.inBlockComment) {
      while (!stream.eol()) {
        if (stream.match("#>")) {
          state.inBlockComment = false;
          break;
        }
        stream.next();
      }
      return "comment";
    }
    if (stream.eatSpace()) return null;
    if (stream.match("<#")) {
      state.inBlockComment = true;
      return "comment";
    }
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^"(?:[^"`]|`.)*"/) || stream.match(/^'(?:[^']|'')*'/)) {
      return "string";
    }
    if (stream.match(/^\$(?:true|false|null)\b/i)) return "atom";
    if (stream.match(/^\$(?:[A-Za-z_][A-Za-z0-9_:]*|\{[^}]+\}|_)/)) {
      return "variableName";
    }
    if (stream.match(/^-(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|in|notin|and|or|not|replace|split|join)\b/i)) {
      return "operator";
    }
    if (stream.match(/^-?\d+(?:\.\d+)?\b/)) return "number";
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_-]*/)) {
      const word = stream.current();
      if (PS_KEYWORDS.has(word.toLowerCase())) return "keyword";
      if (/^[A-Z][a-z]+-[A-Za-z0-9]+$/.test(word)) return "function";
      return null;
    }
    if (stream.match(/^[|&;=<>!+\-*/%()[\]{}]/)) return "operator";
    stream.next();
    return null;
  },
});

function getLanguageExtension(lang: LanguageId): Extension {
  switch (lang) {
    case "rust":
      return rust();
    case "typescript":
      return javascript({ typescript: true, jsx: true });
    case "javascript":
      return javascript({ typescript: false, jsx: true });
    case "python":
      return python();
    case "markdown":
      return markdown();
    case "json":
      return json();
    case "html":
      return html();
    case "css":
      return css();
    case "cpp":
      return cpp();
    case "sql":
      return sql();
    case "xml":
      return xml();
    case "yaml":
      return yamlLang;
    case "shell":
      return shellLang;
    case "powershell":
      return powershellLang;
    default:
      return [];
  }
}

function getWrapExtension(settings: EditorSettings): Extension {
  if (settings.wrapMode === "none") {
    return [];
  }
  if (settings.wrapMode === "column") {
    return [
      EditorView.lineWrapping,
      EditorView.theme({
        ".cm-content": {
          maxWidth: `calc(${settings.rulerColumn}ch + 24px)`,
          overflowWrap: "anywhere",
          wordBreak: "break-word",
        },
      }),
    ];
  }
  // "window": ウィンドウ（ペイン）幅にぴったり合わせてリアルタイム折り返し
  return [
    EditorView.lineWrapping,
    EditorView.theme({
      ".cm-scroller": {
        overflowX: "hidden",
      },
      ".cm-content": {
        width: "100%",
        maxWidth: "100%",
        flexShrink: "1",
        minWidth: "0",
        overflowWrap: "anywhere",
        wordBreak: "break-word",
      },
      ".cm-line": {
        overflowWrap: "anywhere",
        wordBreak: "break-word",
      },
    }),
  ];
}

export class NagiCodeEditor {
  private view: EditorView;
  private states = new Map<string, EditorState>();
  private currentTabId: string;
  private currentLanguage: LanguageId;
  private languageComp = new Compartment();
  private wrapComp = new Compartment();
  private invisibleComp = new Compartment();
  private tabSizeComp = new Compartment();
  private fontSizeComp = new Compartment();
  private activeLineComp = new Compartment();
  private suppressChange = false;
  private scrollRafPending = false;
  private scrollListener: () => void;

  constructor(
    container: HTMLElement,
    initialDoc: string,
    language: LanguageId,
    lineEnding: LineEnding,
    settings: EditorSettings,
    private callbacks: EditorCallbacks,
    initialTabId = "default",
    initialBookmarks: number[] = []
  ) {
    this.currentTabId = initialTabId;
    this.currentLanguage = language;
    const state = this.createEditorState(initialDoc, language, lineEnding, settings);

    this.view = new EditorView({
      state,
      parent: container,
    });
    if (initialBookmarks.length > 0) {
      this.setBookmarks(initialBookmarks);
    }
    this.states.set(this.currentTabId, this.view.state);
    this.emitCursorInfo(this.view.state);

    this.scrollListener = () => {
      if (!this.callbacks.onScroll || this.scrollRafPending) return;
      this.scrollRafPending = true;
      requestAnimationFrame(() => {
        this.scrollRafPending = false;
        const dom = this.view.scrollDOM;
        const maxScroll = dom.scrollHeight - dom.clientHeight;
        if (maxScroll > 0) {
          this.callbacks.onScroll?.(Math.min(1, Math.max(0, dom.scrollTop / maxScroll)));
        } else {
          this.callbacks.onScroll?.(0);
        }
      });
    };
    this.view.scrollDOM.addEventListener("scroll", this.scrollListener, { passive: true });
  }

  private createEditorState(
    doc: string,
    language: LanguageId,
    lineEnding: LineEnding,
    settings: EditorSettings
  ): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        bookmarkExtension((lineNum) => this.callbacks.onToggleBookmark?.(lineNum)),
        lineNumbers(),
        foldGutter({
          markerDOM(open) {
            const span = document.createElement("span");
            span.className = "yz-fold-marker";
            span.innerHTML = open ? icons.chevronDown(12) : icons.chevronRight(12);
            return span;
          },
        }),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        rectangularSelection(),
        crosshairCursor(),
        highlightSelectionMatches(),
        searchHighlightExtension(),
        createSnippetExtension(() => this.currentLanguage),
        syntaxHighlighting(nagiHighlightStyle),
        this.activeLineComp.of(
          settings.highlightActiveLine ? [highlightActiveLine(), highlightActiveLineGutter()] : []
        ),
        this.languageComp.of(getLanguageExtension(language)),
        this.wrapComp.of(getWrapExtension(settings)),
        this.invisibleComp.of(invisibleCharsExtension(settings.showInvisibles, lineEnding)),
        this.tabSizeComp.of([
          EditorState.tabSize.of(settings.tabSize),
          indentUnit.of(settings.insertSpaces ? " ".repeat(settings.tabSize) : "\t"),
        ]),
        this.fontSizeComp.of(
          EditorView.theme({
            "&": { fontSize: `${settings.fontSize}px` },
            ".cm-scroller": { fontFamily: settings.fontFamily || "var(--font-mono)" },
          })
        ),
        keymap.of([
          { key: "Mod-d", run: selectNextOccurrence, preventDefault: true },
          ...completionKeymap,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !this.suppressChange) {
            let inserted: string | null = null;
            update.changes.iterChanges((_fA, _tA, _fB, _tB, ins) => {
              if (ins.length > 0 && ins.length <= 256) {
                inserted = (inserted ?? "") + ins.toString();
              }
            });
            this.callbacks.onDocChange(update.state.doc.toString(), inserted);

            if (this.callbacks.onBookmarksSync) {
              const prevBm = extractBookmarkLines(update.startState);
              const nextBm = extractBookmarkLines(update.state);
              if (
                prevBm.length !== nextBm.length ||
                prevBm.some((v, idx) => v !== nextBm[idx])
              ) {
                this.callbacks.onBookmarksSync(nextBm);
              }
            }
          }
          if (update.selectionSet || update.docChanged) {
            this.emitCursorInfo(update.state);
          }
        }),
      ],
    });
  }

  private emitCursorInfo(state: EditorState): void {
    const main = state.selection.main;
    const headLine = state.doc.lineAt(main.head);
    const col = main.head - headLine.from + 1;
    let selectionChars = 0;
    let selectionLines = 0;
    for (const r of state.selection.ranges) {
      if (!r.empty) {
        selectionChars += r.to - r.from;
        const fromL = state.doc.lineAt(r.from).number;
        const toL = state.doc.lineAt(r.to).number;
        selectionLines += toL - fromL + 1;
      }
    }
    this.callbacks.onCursorChange({
      line: headLine.number,
      col,
      selectionChars,
      selectionLines,
      totalLines: state.doc.lines,
      totalChars: state.doc.length,
    });
  }

  /** タブごとの EditorState（Undo履歴・カーソル・折りたたみ）を独立保持して切替 */
  switchTab(
    tabId: string,
    content: string,
    language: LanguageId,
    lineEnding: LineEnding,
    settings: EditorSettings,
    bookmarks: number[] = [],
    scrollTop = 0
  ): void {
    if (this.currentTabId && this.currentTabId !== tabId) {
      this.states.set(this.currentTabId, this.view.state);
    }
    this.currentTabId = tabId;
    this.currentLanguage = language;

    let targetState = this.states.get(tabId);
    const needsRebuild = !targetState || targetState.doc.toString() !== content;
    if (needsRebuild) {
      targetState = this.createEditorState(content, language, lineEnding, settings);
    }

    this.suppressChange = true;
    try {
      this.view.setState(targetState!);
      if (!needsRebuild) {
        this.applySettings(settings, language, lineEnding);
      }
      this.setBookmarks(bookmarks);
      this.states.set(tabId, this.view.state);
      this.view.scrollDOM.scrollTop = scrollTop;
      this.emitCursorInfo(this.view.state);
    } finally {
      this.suppressChange = false;
    }
  }

  /** 閉じたタブのキャッシュ済み EditorState を破棄 */
  disposeTab(tabId: string): void {
    this.states.delete(tabId);
  }

  /** Undo 可能な通常トランザクションでドキュメント全体を置換（JSON整形・ブックマーク行削除用） */
  replaceWholeDocument(newContent: string, language?: LanguageId): void {
    if (language) this.currentLanguage = language;
    const effects = language ? [this.languageComp.reconfigure(getLanguageExtension(language))] : undefined;
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: newContent },
      effects,
    });
    if (this.currentTabId) {
      this.states.set(this.currentTabId, this.view.state);
    }
    this.view.focus();
  }

  /** 外部リロードや分割ペイン反映などで内容・履歴をリセット適用 */
  setDocument(
    content: string,
    language: LanguageId,
    lineEnding: LineEnding,
    settings: EditorSettings,
    bookmarks: number[] = [],
    preserveScroll = false
  ): void {
    this.currentLanguage = language;
    const prevScroll = preserveScroll ? this.view.scrollDOM.scrollTop : 0;
    const fresh = this.createEditorState(content, language, lineEnding, settings);
    this.suppressChange = true;
    try {
      this.view.setState(fresh);
      if (bookmarks.length > 0) {
        this.setBookmarks(bookmarks);
      }
      if (this.currentTabId) {
        this.states.set(this.currentTabId, this.view.state);
      }
      this.view.scrollDOM.scrollTop = prevScroll;
      this.emitCursorInfo(this.view.state);
    } finally {
      this.suppressChange = false;
    }
  }

  setBookmarks(bookmarks: number[]): void {
    this.view.dispatch({
      effects: setBookmarksEffect.of(bookmarks),
    });
  }

  /** 検索キーワードの全件常時ハイライトを設定 / 解除 */
  setSearchHighlight(query: SearchHighlightQuery | null): void {
    this.view.dispatch({
      effects: setSearchHighlightEffect.of(query),
    });
  }

  /** 検索クエリに一致した行だけを配列で抽出 */
  extractMatchingLines(query: string, options: { isRegex: boolean; caseSensitive: boolean }): string[] {
    if (!query) return [];
    const re = buildSafeRegex(query, options.isRegex, options.caseSensitive);
    if (!re) return [];
    const matched: string[] = [];
    const doc = this.view.state.doc;
    for (let i = 1; i <= doc.lines; i++) {
      const text = doc.line(i).text;
      re.lastIndex = 0;
      if (re.test(text)) matched.push(text);
    }
    return matched;
  }

  /** 最下行へスクロール（Tail 自動追従モード用） */
  scrollToBottom(): void {
    const last = this.view.state.doc.lines;
    const line = this.view.state.doc.line(last);
    this.view.dispatch({
      effects: EditorView.scrollIntoView(line.to, { y: "end" }),
    });
  }

  /** 矩形（ボックス）ペースト: 現在のカーソル列位置から各行へ縦に貼り付ける */
  pasteRectangular(clipText: string): number {
    const pasteLines = clipText.replace(/\r\n|\r/g, "\n").split("\n");
    if (pasteLines.length === 0) return 0;

    const doc = this.view.state.doc;
    const head = this.view.state.selection.main.head;
    const startLine = doc.lineAt(head);
    const col = head - startLine.from;

    const changes: { from: number; to: number; insert: string }[] = [];
    for (let i = 0; i < pasteLines.length; i++) {
      const targetLineNum = startLine.number + i;
      if (targetLineNum <= doc.lines) {
        const line = doc.line(targetLineNum);
        const pad = Math.max(0, col - line.length);
        const insertPos = line.from + Math.min(col, line.length);
        changes.push({
          from: insertPos,
          to: insertPos,
          insert: " ".repeat(pad) + pasteLines[i],
        });
      } else {
        // 最終行を超える分は新規行を追加して列位置へ挿入
        changes.push({
          from: doc.length,
          to: doc.length,
          insert: "\n" + " ".repeat(col) + pasteLines[i],
        });
      }
    }

    this.view.dispatch({ changes });
    this.view.focus();
    return pasteLines.length;
  }

  /** 選択範囲（または現在行以降 N 行）へ連番を挿入 */
  insertSequenceNumbers(opts: {
    start: number;
    step: number;
    padWidth: number;
    prefix: string;
    suffix: string;
    countIfNoSelection: number;
  }): number {
    const state = this.view.state;
    const sel = state.selection.main;
    const doc = state.doc;

    if (!sel.empty) {
      const fromLine = doc.lineAt(sel.from).number;
      const toLine = doc.lineAt(sel.to).number;
      const changes: { from: number; to: number; insert: string }[] = [];
      let val = opts.start;
      for (let ln = fromLine; ln <= toLine; ln++) {
        const line = doc.line(ln);
        const numStr = String(val).padStart(opts.padWidth, "0");
        changes.push({ from: line.from, to: line.from, insert: `${opts.prefix}${numStr}${opts.suffix}` });
        val += opts.step;
      }
      this.view.dispatch({ changes });
      this.view.focus();
      return toLine - fromLine + 1;
    }

    // 選択がない場合は現在位置から指定行数分を縦挿入
    const lines: string[] = [];
    let val = opts.start;
    for (let i = 0; i < opts.countIfNoSelection; i++) {
      lines.push(`${opts.prefix}${String(val).padStart(opts.padWidth, "0")}${opts.suffix}`);
      val += opts.step;
    }
    this.view.dispatch({
      changes: { from: sel.head, to: sel.head, insert: lines.join("\n") },
    });
    this.view.focus();
    return lines.length;
  }

  /** 選択範囲（未選択時は全行）の各行頭・行末へ一括挿入 */
  insertPrefixSuffix(prefix: string, suffix: string): number {
    const state = this.view.state;
    const sel = state.selection.main;
    const doc = state.doc;
    const fromLine = sel.empty ? 1 : doc.lineAt(sel.from).number;
    const toLine = sel.empty ? doc.lines : doc.lineAt(sel.to).number;

    const changes: { from: number; to: number; insert: string }[] = [];
    for (let ln = fromLine; ln <= toLine; ln++) {
      const line = doc.line(ln);
      if (prefix) changes.push({ from: line.from, to: line.from, insert: prefix });
      if (suffix) changes.push({ from: line.to, to: line.to, insert: suffix });
    }
    if (changes.length > 0) this.view.dispatch({ changes });
    this.view.focus();
    return toLine - fromLine + 1;
  }

  /** CSV / TSV の各列を全角・半角幅を考慮して綺麗に縦列揃え */
  alignCsvInEditor(delimiter?: "," | "\t"): void {
    const state = this.view.state;
    const sel = state.selection.main;
    const from = sel.empty ? 0 : sel.from;
    const to = sel.empty ? state.doc.length : sel.to;
    const src = state.doc.sliceString(from, to);
    const delim = delimiter ?? detectDelimiter(src);
    const aligned = alignDelimitedColumns(src, delim);
    if (aligned !== src) {
      this.view.dispatch({ changes: { from, to, insert: aligned } });
    }
    this.view.focus();
  }

  getContent(): string {
    return this.view.state.doc.toString();
  }

  getScrollTop(): number {
    return this.view.scrollDOM.scrollTop;
  }

  setScrollTop(top: number): void {
    this.view.scrollDOM.scrollTop = top;
  }

  applySettings(settings: EditorSettings, language: LanguageId, lineEnding: LineEnding): void {
    this.currentLanguage = language;
    this.view.dispatch({
      effects: [
        this.languageComp.reconfigure(getLanguageExtension(language)),
        this.wrapComp.reconfigure(getWrapExtension(settings)),
        this.invisibleComp.reconfigure(invisibleCharsExtension(settings.showInvisibles, lineEnding)),
        this.tabSizeComp.reconfigure([
          EditorState.tabSize.of(settings.tabSize),
          indentUnit.of(settings.insertSpaces ? " ".repeat(settings.tabSize) : "\t"),
        ]),
        this.fontSizeComp.reconfigure(
          EditorView.theme({
            "&": { fontSize: `${settings.fontSize}px` },
            ".cm-scroller": { fontFamily: settings.fontFamily || "var(--font-mono)" },
          })
        ),
        this.activeLineComp.reconfigure(
          settings.highlightActiveLine ? [highlightActiveLine(), highlightActiveLineGutter()] : []
        ),
      ],
    });
  }

  focus(): void {
    this.view.focus();
  }

  goToLine(lineNumber: number, col = 1): void {
    const doc = this.view.state.doc;
    const clampedLine = Math.max(1, Math.min(lineNumber, doc.lines));
    const line = doc.line(clampedLine);
    const targetPos = Math.min(line.from + Math.max(0, col - 1), line.to);
    this.view.dispatch({
      selection: EditorSelection.cursor(targetPos),
      effects: EditorView.scrollIntoView(targetPos, { y: "center" }),
    });
    this.view.focus();
  }

  insertTextAtCursor(text: string): void {
    const range = this.view.state.selection.main;
    this.view.dispatch({
      changes: { from: range.from, to: range.to, insert: text },
      selection: EditorSelection.cursor(range.from + text.length),
    });
    this.view.focus();
  }

  /** インクリメンタル検索・次/前ヒットへジャンプ（^ / $ など幅0マッチも正しく進行） */
  findMatch(
    query: string,
    options: { isRegex: boolean; caseSensitive: boolean; direction: "next" | "prev" }
  ): { total: number; current: number } {
    if (!query) return { total: 0, current: 0 };
    const text = this.view.state.doc.toString();
    const re = buildSafeRegex(query, options.isRegex, options.caseSensitive);
    if (!re) return { total: 0, current: 0 };

    const matches = collectAllMatches(text, re, 50000);
    if (matches.length === 0) return { total: 0, current: 0 };

    const sel = this.view.state.selection.main;
    let idx = 0;
    if (options.direction === "next") {
      // 幅0マッチ（^ / $）で現在位置に留まらないよう、選択が空なら厳密に > sel.to で次へ進む
      idx = matches.findIndex((item) =>
        sel.empty
          ? item.from > sel.to || (item.from === sel.to && item.to > sel.to)
          : item.from >= sel.to
      );
      if (idx === -1) idx = 0;
    } else {
      for (let i = matches.length - 1; i >= 0; i--) {
        if (matches[i].from < sel.from) {
          idx = i;
          break;
        }
        if (i === 0) idx = matches.length - 1;
      }
    }

    const hit = matches[idx];
    this.view.dispatch({
      selection: EditorSelection.range(hit.from, hit.to),
      effects: EditorView.scrollIntoView(hit.from, { y: "center" }),
    });
    return { total: matches.length, current: idx + 1 };
  }

  /** 選択中のマッチ（^ / $ の位置マッチ含む）を1件置換して次へ進む */
  replaceCurrent(
    query: string,
    replacement: string,
    options: { isRegex: boolean; caseSensitive: boolean }
  ): boolean {
    if (!query) return false;
    const text = this.view.state.doc.toString();
    const re = buildSafeRegex(query, options.isRegex, options.caseSensitive);
    if (!re) return false;

    const sel = this.view.state.selection.main;
    const matches = collectAllMatches(text, re, 50000);
    const currentHit = matches.find((item) => item.from === sel.from && item.to === sel.to);

    if (currentHit) {
      const nextText = options.isRegex
        ? expandRegexReplacement(replacement, currentHit.match)
        : replacement;
      this.view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: nextText },
        selection: EditorSelection.cursor(sel.from + nextText.length),
      });
      this.findMatch(query, { ...options, direction: "next" });
      return true;
    }
    this.findMatch(query, { ...options, direction: "next" });
    return false;
  }

  /** ドキュメント内の全件一括置換（^ / $ / \n / \t / $1 / \1 後方参照対応） */
  replaceAll(
    query: string,
    replacement: string,
    options: { isRegex: boolean; caseSensitive: boolean }
  ): number {
    if (!query) return 0;
    const text = this.view.state.doc.toString();
    const re = buildSafeRegex(query, options.isRegex, options.caseSensitive);
    if (!re) return 0;

    const matches = collectAllMatches(text, re, 500000);
    if (matches.length === 0) return 0;

    const changes = matches.map((item) => ({
      from: item.from,
      to: item.to,
      insert: options.isRegex ? expandRegexReplacement(replacement, item.match) : replacement,
    }));

    this.view.dispatch({ changes });
    return matches.length;
  }

  /** テキスト整形・変換コマンド */
  applyTextTransform(op: TextTransformOp, tabSize: number): void {
    const state = this.view.state;
    const sel = state.selection.main;
    const hasSelection = !sel.empty;
    const from = hasSelection ? sel.from : 0;
    const to = hasSelection ? sel.to : state.doc.length;
    const source = state.doc.sliceString(from, to);

    let result = source;
    switch (op) {
      case "toUpperCase":
        result = source.toUpperCase();
        break;
      case "toLowerCase":
        result = source.toLowerCase();
        break;
      case "toHalfWidth":
        result = source
          .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
          .replace(/\u3000/g, " ");
        break;
      case "toFullWidth":
        result = source
          .replace(/[!-~]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0))
          .replace(/ /g, "\u3000");
        break;
      case "sortAsc":
        result = source.split("\n").sort((a, b) => a.localeCompare(b, "ja")).join("\n");
        break;
      case "sortDesc":
        result = source.split("\n").sort((a, b) => b.localeCompare(a, "ja")).join("\n");
        break;
      case "dedupeLines": {
        const seen = new Set<string>();
        result = source
          .split("\n")
          .filter((l) => {
            if (seen.has(l)) return false;
            seen.add(l);
            return true;
          })
          .join("\n");
        break;
      }
      case "removeEmptyLines":
        result = source
          .split("\n")
          .filter((l) => l.trim().length > 0)
          .join("\n");
        break;
      case "trimTrailing":
        result = source
          .split("\n")
          .map((l) => l.replace(/[ \t\u3000]+$/, ""))
          .join("\n");
        break;
      case "addLineNumbers": {
        const lines = source.split("\n");
        const pad = String(lines.length).length;
        result = lines.map((l, i) => `${String(i + 1).padStart(pad, "0")}: ${l}`).join("\n");
        break;
      }
      case "tabsToSpaces":
        result = source.replace(/\t/g, " ".repeat(Math.max(1, tabSize)));
        break;
      case "spacesToTabs":
        result = source.replace(new RegExp(" ".repeat(Math.max(1, tabSize)), "g"), "\t");
        break;
    }

    if (result !== source) {
      const clampedHead = Math.min(state.selection.main.head, result.length);
      this.view.dispatch({
        changes: { from, to, insert: result },
        selection: hasSelection
          ? EditorSelection.range(from, from + result.length)
          : EditorSelection.cursor(clampedHead),
      });
    }
    this.view.focus();
  }

  destroy(): void {
    this.states.clear();
    this.view.scrollDOM.removeEventListener("scroll", this.scrollListener);
    this.view.destroy();
  }
}

function buildSafeRegex(query: string, isRegex: boolean, caseSensitive: boolean): RegExp | null {
  try {
    const pattern = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // m（マルチライン）フラグにより ^ と $ を各行の行頭・行末へマッチさせる
    return new RegExp(pattern, caseSensitive ? "gm" : "gim");
  } catch {
    return null;
  }
}

function collectAllMatches(
  text: string,
  re: RegExp,
  limit: number
): { from: number; to: number; match: RegExpExecArray }[] {
  const results: { from: number; to: number; match: RegExpExecArray }[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    results.push({ from: m.index, to: m.index + m[0].length, match: m });
    if (m[0].length === 0) {
      if (re.lastIndex >= text.length) break;
      re.lastIndex++;
    }
    if (results.length >= limit) break;
  }
  return results;
}

/**
 * 正規表現置換文字列のエスケープ＆後方参照展開
 * 対応: \n (改行), \t (タブ), \r, \\, $&, $1..$99, \1..\9, $$
 */
function expandRegexReplacement(template: string, match: RegExpExecArray): string {
  let out = "";
  for (let i = 0; i < template.length; i++) {
    const ch = template[i];
    if (ch === "\\" && i + 1 < template.length) {
      const next = template[i + 1];
      if (next === "n") {
        out += "\n";
        i++;
        continue;
      }
      if (next === "t") {
        out += "\t";
        i++;
        continue;
      }
      if (next === "r") {
        out += "\r";
        i++;
        continue;
      }
      if (next === "\\") {
        out += "\\";
        i++;
        continue;
      }
      if (next >= "1" && next <= "9") {
        out += match[Number(next)] ?? "";
        i++;
        continue;
      }
    }
    if (ch === "$" && i + 1 < template.length) {
      const next = template[i + 1];
      if (next === "$") {
        out += "$";
        i++;
        continue;
      }
      if (next === "&") {
        out += match[0] ?? "";
        i++;
        continue;
      }
      if (next >= "0" && next <= "9") {
        let numStr = next;
        if (i + 2 < template.length && template[i + 2] >= "0" && template[i + 2] <= "9") {
          const twoDigit = Number(numStr + template[i + 2]);
          if (twoDigit < match.length) {
            numStr += template[i + 2];
            i++;
          }
        }
        const idx = Number(numStr);
        out += idx < match.length ? (match[idx] ?? "") : `$${numStr}`;
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
}
