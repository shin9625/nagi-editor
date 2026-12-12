import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import type { LineEnding } from "./types";

class EolWidget extends WidgetType {
  constructor(private readonly symbol: string, private readonly label: string) {
    super();
  }
  eq(other: EolWidget) {
    return other.symbol === this.symbol;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "yz-eol-mark";
    span.textContent = this.symbol;
    span.title = `EOL: ${this.label}`;
    return span;
  }
}

class EofWidget extends WidgetType {
  toDOM() {
    const span = document.createElement("span");
    span.className = "yz-eof-mark";
    span.textContent = "[EOF]";
    return span;
  }
}

const halfSpaceMark = Decoration.mark({ class: "yz-inv-space" });
const fullSpaceMark = Decoration.mark({ class: "yz-inv-fullspace" });
const tabMark = Decoration.mark({ class: "yz-inv-tab" });

/**
 * 不可視文字（全角スペース□・半角スペース·・タブ→・改行↵・[EOF]）の
 * 超軽量ビューポート限定レンダリング拡張（画面内の可視行のみ処理するため高速）
 */
export function invisibleCharsExtension(enabled: boolean, lineEnding: LineEnding): Extension {
  if (!enabled) return [];

  const eolSymbol = lineEnding === "CRLF" ? "↵" : lineEnding === "CR" ? "←" : "↓";

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.build(update.view);
        }
      }
      build(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        const doc = view.state.doc;
        const lastLineNum = doc.lines;
        let lastProcessedLine = 0;

        for (const { from, to } of view.visibleRanges) {
          const startLine = Math.max(doc.lineAt(from).number, lastProcessedLine + 1);
          const endLine = doc.lineAt(to).number;
          for (let lineNo = startLine; lineNo <= endLine; lineNo++) {
            const line = doc.line(lineNo);
            const text = line.text;
            for (let i = 0; i < text.length; i++) {
              const ch = text.charCodeAt(i);
              const abs = line.from + i;
              if (ch === 0x20) {
                builder.add(abs, abs + 1, halfSpaceMark);
              } else if (ch === 0x3000) {
                builder.add(abs, abs + 1, fullSpaceMark);
              } else if (ch === 0x09) {
                builder.add(abs, abs + 1, tabMark);
              }
            }

            if (line.number < lastLineNum) {
              builder.add(
                line.to,
                line.to,
                Decoration.widget({ widget: new EolWidget(eolSymbol, lineEnding), side: 1 })
              );
            } else {
              builder.add(
                line.to,
                line.to,
                Decoration.widget({ widget: new EofWidget(), side: 1 })
              );
            }

            lastProcessedLine = lineNo;
          }
        }

        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}
