import { RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

export interface SearchHighlightQuery {
  query: string;
  isRegex: boolean;
  caseSensitive: boolean;
}

export const setSearchHighlightEffect = StateEffect.define<SearchHighlightQuery | null>();

const searchQueryField = StateField.define<SearchHighlightQuery | null>({
  create: () => null,
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setSearchHighlightEffect)) {
        return eff.value;
      }
    }
    return value;
  },
});

const highlightMark = Decoration.mark({ class: "yz-search-highlight" });

/**
 * 検索キーワード全件常時ハイライト拡張
 * 可視ビューポート内のみマッチングするため長大なファイルでも軽量動作
 */
export function searchHighlightExtension(): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(update: ViewUpdate) {
        const queryChanged = update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(setSearchHighlightEffect))
        );
        if (update.docChanged || update.viewportChanged || queryChanged) {
          this.decorations = this.build(update.view);
        }
      }
      build(view: EditorView): DecorationSet {
        const q = view.state.field(searchQueryField);
        if (!q || !q.query) return Decoration.none;

        let re: RegExp;
        try {
          const pat = q.isRegex ? q.query : q.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          re = new RegExp(pat, q.caseSensitive ? "gm" : "gim");
        } catch {
          return Decoration.none;
        }

        const builder = new RangeSetBuilder<Decoration>();
        const doc = view.state.doc;
        let lastProcessedLine = 0;

        for (const { from, to } of view.visibleRanges) {
          // 行境界に揃えつつ、折りたたみ等で複数レンジが同一行を共有してもソート順違反を防ぐ
          const startLine = Math.max(doc.lineAt(from).number, lastProcessedLine + 1);
          const endLine = doc.lineAt(to).number;
          if (startLine > endLine) continue;

          const rangeFrom = doc.line(startLine).from;
          const rangeTo = doc.line(endLine).to;
          const slice = doc.sliceString(rangeFrom, rangeTo);
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          let guard = 0;
          while ((m = re.exec(slice)) !== null && guard < 4000) {
            if (m[0].length > 0) {
              builder.add(rangeFrom + m.index, rangeFrom + m.index + m[0].length, highlightMark);
              guard++;
            } else {
              if (re.lastIndex >= slice.length) break;
              re.lastIndex++;
            }
          }
          lastProcessedLine = endLine;
        }
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations }
  );

  return [searchQueryField, plugin];
}
