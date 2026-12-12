import { RangeSet, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutter, type DecorationSet } from "@codemirror/view";
import { icons } from "./icons";

export const setBookmarksEffect = StateEffect.define<number[]>();

class BookmarkMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement("span");
    el.className = "yz-bookmark-dot";
    el.innerHTML = icons.bookmarkSolid(11);
    el.title = "Bookmark (Ctrl+F2)";
    return el;
  }
}

const bookmarkMarker = new BookmarkMarker();
const bookmarkLineDeco = Decoration.line({ class: "yz-bookmarked-line" });

function buildBookmarkLineDecos(docLines: number, lineNums: number[], doc: EditorView["state"]["doc"]): DecorationSet {
  const valid = [...new Set(lineNums)]
    .filter((n) => n >= 1 && n <= docLines)
    .sort((a, b) => a - b);
  return RangeSet.of(valid.map((n) => bookmarkLineDeco.range(doc.line(n).from)));
}

function buildBookmarkMarkers(docLines: number, lineNums: number[], doc: EditorView["state"]["doc"]): RangeSet<GutterMarker> {
  const valid = [...new Set(lineNums)]
    .filter((n) => n >= 1 && n <= docLines)
    .sort((a, b) => a - b);
  return RangeSet.of(valid.map((n) => bookmarkMarker.range(doc.line(n).from)));
}

const bookmarkLinesField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setBookmarksEffect)) {
        return buildBookmarkLineDecos(tr.state.doc.lines, eff.value, tr.state.doc);
      }
    }
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

const bookmarkGutterField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setBookmarksEffect)) {
        return buildBookmarkMarkers(tr.state.doc.lines, eff.value, tr.state.doc);
      }
    }
    return value.map(tr.changes);
  },
});

/** 現在の EditorState からブックマークされている 1-based 行番号一覧を重複なし昇順で取得 */
export function extractBookmarkLines(state: EditorState): number[] {
  const field = state.field(bookmarkLinesField, false);
  if (!field) return [];
  const lines: number[] = [];
  const iter = field.iter();
  let lastLine = -1;
  while (iter.value) {
    const lineNum = state.doc.lineAt(iter.from).number;
    if (lineNum !== lastLine) {
      lines.push(lineNum);
      lastLine = lineNum;
    }
    iter.next();
  }
  return lines;
}

/**
 * ブックマーク（栞）ガター拡張
 * ガターをクリックするとその行の栞をワンクリックで切り替え可能
 */
export function bookmarkExtension(onToggleLine: (lineNumber: number) => void): Extension {
  return [
    bookmarkLinesField,
    bookmarkGutterField,
    gutter({
      class: "yz-bookmark-gutter",
      markers: (view) => view.state.field(bookmarkGutterField),
      initialSpacer: () => bookmarkMarker,
      domEventHandlers: {
        mousedown(view, line) {
          const lineNum = view.state.doc.lineAt(line.from).number;
          onToggleLine(lineNum);
          return true;
        },
      },
    }),
  ];
}
