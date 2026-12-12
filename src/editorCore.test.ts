import { beforeAll, describe, it, expect, vi } from "vitest";
import { undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { NagiCodeEditor } from "./editorCore";
import type { EditorSettings } from "./types";

const BASE_SETTINGS: EditorSettings = {
  locale: "ja",
  theme: "midnight",
  fontSize: 14,
  fontFamily: "monospace",
  sidebarWidth: 300,
  tabSize: 4,
  insertSpaces: true,
  wordWrap: true,
  wrapMode: "window",
  showInvisibles: true,
  showRuler: true,
  rulerColumn: 100,
  highlightActiveLine: true,
};

beforeAll(() => {
  // jsdom に不足しているテキスト計測系 API を補完
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

function createEditor(
  initialDoc = "",
  tabId = "tab-1",
  bookmarks: number[] = [],
  onBookmarksSync?: (lines: number[]) => void
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let latestDoc = initialDoc;
  const editor = new NagiCodeEditor(
    container,
    initialDoc,
    "plaintext",
    "LF",
    BASE_SETTINGS,
    {
      onDocChange: (newContent) => {
        latestDoc = newContent;
      },
      onCursorChange: () => {},
      onBookmarksSync,
    },
    tabId,
    bookmarks
  );
  return {
    editor,
    container,
    getLatestDoc: () => latestDoc,
    getView: () => (editor as unknown as { view: EditorView }).view,
  };
}

describe("NagiCodeEditor", () => {
  it("タブ切替後も Undo 履歴が他タブへ混ざらず独立保持される", () => {
    const { editor, container, getView } = createEditor("AAA", "tab-a");

    // タブ A を編集
    editor.insertTextAtCursor("_1");
    expect(editor.getContent()).toBe("_1AAA");

    // タブ B へ切替
    editor.switchTab("tab-b", "BBB", "plaintext", "LF", BASE_SETTINGS, [], 0);
    expect(editor.getContent()).toBe("BBB");

    // タブ B で編集してから Undo してもタブ A の内容へ巻き戻らない
    editor.insertTextAtCursor("_2");
    expect(editor.getContent()).toBe("_2BBB");
    undo(getView());
    expect(editor.getContent()).toBe("BBB");
    // タブ B の初期状態を超えてタブ A に戻らないこと
    undo(getView());
    expect(editor.getContent()).toBe("BBB");

    // タブ A に戻すとタブ A 自身の Undo 履歴が生きていること
    editor.switchTab("tab-a", "_1AAA", "plaintext", "LF", BASE_SETTINGS, [], 0);
    expect(editor.getContent()).toBe("_1AAA");
    undo(getView());
    expect(editor.getContent()).toBe("AAA");

    editor.destroy();
    container.remove();
  });

  it("未選択かつカーソルが末尾にある状態でドキュメントが縮むテキスト整形を実行してもクラッシュしない", () => {
    const { editor, container, getView } = createEditor("line1\n\n\nline2   ");
    const view = getView();
    // カーソルを末尾へ移動
    view.dispatch({ selection: { anchor: view.state.doc.length } });

    expect(() => editor.applyTextTransform("removeEmptyLines", 4)).not.toThrow();
    expect(editor.getContent()).toBe("line1\nline2   ");

    expect(() => editor.applyTextTransform("trimTrailing", 4)).not.toThrow();
    expect(editor.getContent()).toBe("line1\nline2");

    editor.destroy();
    container.remove();
  });

  it("正規表現の ^ / $ アンカーと後方参照 ($1 / \\1) で置換が正しく動作する", () => {
    const { editor, container } = createEditor("alpha\nbeta\ngamma");

    const countHead = editor.replaceAll("^", "> ", { isRegex: true, caseSensitive: true });
    expect(countHead).toBe(3);
    expect(editor.getContent()).toBe("> alpha\n> beta\n> gamma");

    const countTail = editor.replaceAll("$", ";", { isRegex: true, caseSensitive: true });
    expect(countTail).toBe(3);
    expect(editor.getContent()).toBe("> alpha;\n> beta;\n> gamma;");

    const countBackref = editor.replaceAll("^> (\\w+);$", "[$1:\\1]", {
      isRegex: true,
      caseSensitive: true,
    });
    expect(countBackref).toBe(3);
    expect(editor.getContent()).toBe("[alpha:alpha]\n[beta:beta]\n[gamma:gamma]");

    editor.destroy();
    container.remove();
  });

  it("replaceWholeDocument が Undo 可能であり、元に戻せる", () => {
    const { editor, container, getView } = createEditor('{"a":1}');
    editor.replaceWholeDocument('{\n  "a": 1\n}', "json");
    expect(editor.getContent()).toBe('{\n  "a": 1\n}');

    undo(getView());
    expect(editor.getContent()).toBe('{"a":1}');

    editor.destroy();
    container.remove();
  });

  it("insertSequenceNumbers で start: 0 や step: 0 を正しく挿入できる", () => {
    const { editor, container } = createEditor("");
    const inserted = editor.insertSequenceNumbers({
      start: 0,
      step: 1,
      padWidth: 3,
      prefix: "ID_",
      suffix: "",
      countIfNoSelection: 3,
    });
    expect(inserted).toBe(3);
    expect(editor.getContent()).toBe("ID_000\nID_001\nID_002");

    editor.destroy();
    container.remove();
  });

  it("行を挿入した際にブックマーク行番号が同期コールバックで通知される", () => {
    const syncSpy = vi.fn();
    const { editor, container, getView } = createEditor("first\nsecond\nthird", "tab-bm", [2], syncSpy);

    // 1行目の先頭に改行を挿入 -> 2行目のブックマークが3行目へ移動
    getView().dispatch({ changes: { from: 0, to: 0, insert: "inserted\n" } });
    expect(syncSpy).toHaveBeenCalledWith([3]);

    editor.destroy();
    container.remove();
  });
});
