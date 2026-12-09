import { backend } from "./backend";
import { icons } from "./icons";
import type { BufferSearchMatch, LineEnding } from "./types";

const ROW_HEIGHT = 24;
const OVERSCAN = 15;

export interface LargeFileViewerOptions {
  bufferId: string;
  totalLines: number;
  showInvisibles: boolean;
  lineEnding: LineEnding;
  onLineEdited: (lineIdx: number, newTotalChars: number) => void;
  onCursorMove: (line: number) => void;
}

/**
 * 2MB超〜数GB級の巨大ファイル専用 仮想スクロールエディタ
 * Rust の ropey::Rope から画面内の約60〜80行だけをリアルタイム取得して描画するため、
 * 数百万行でもメモリ増加ほぼゼロ＆60fpsの爆速スクロールを実現する。
 */
export class LargeFileViewer {
  private root: HTMLElement;
  private banner: HTMLElement;
  private scroller: HTMLElement;
  private spacer: HTMLElement;
  private viewport: HTMLElement;
  private searchPanel: HTMLElement;
  private searchResultsEl: HTMLElement;
  private searchMetaEl: HTMLElement;

  private bufferId: string;
  private totalLines: number;
  private showInvisibles: boolean;
  private lineEnding: LineEnding;
  private activeLine = 0; // 0-based
  private lastRenderStart = -1;
  private lastRenderCount = -1;
  private cache = new Map<number, string>();
  private rafPending = false;
  private editingLine: number | null = null;

  constructor(private container: HTMLElement, private opts: LargeFileViewerOptions) {
    this.bufferId = opts.bufferId;
    this.totalLines = opts.totalLines;
    this.showInvisibles = opts.showInvisibles;
    this.lineEnding = opts.lineEnding;

    this.root = document.createElement("div");
    this.root.className = "yz-large-root";

    this.banner = document.createElement("div");
    this.banner.className = "yz-large-banner";
    this.banner.innerHTML = `
      <span class="yz-large-badge">${icons.zap(12)} Rope 仮想エンジン</span>
      <span class="yz-large-info">総行数: <strong>${this.totalLines.toLocaleString()} 行</strong> — 可視行のみ描画中（ダブルクリックでインライン編集）</span>
      <div class="yz-large-search-inline">
        <input type="text" class="yz-input yz-large-query" placeholder="全行高速正規表現検索 (Enter)..." />
        <label class="yz-check-label"><input type="checkbox" class="yz-large-regex" /> 正規表現</label>
        <button class="yz-btn yz-btn-sm yz-large-search-btn">検索</button>
      </div>
    `;

    this.scroller = document.createElement("div");
    this.scroller.className = "yz-large-scroller";

    this.spacer = document.createElement("div");
    this.spacer.className = "yz-large-spacer";
    this.spacer.style.height = `${Math.max(1, this.totalLines) * ROW_HEIGHT}px`;

    this.viewport = document.createElement("div");
    this.viewport.className = "yz-large-viewport";
    this.spacer.appendChild(this.viewport);
    this.scroller.appendChild(this.spacer);

    this.searchPanel = document.createElement("div");
    this.searchPanel.className = "yz-large-results hidden";
    this.searchPanel.innerHTML = `
      <div class="yz-large-results-header">
        <span class="yz-large-results-meta"></span>
        <button class="yz-icon-btn yz-large-close-res" style="width:22px;height:22px;" title="閉じる">${icons.x(12)}</button>
      </div>
      <div class="yz-large-results-list"></div>
    `;
    this.searchMetaEl = this.searchPanel.querySelector(".yz-large-results-meta")!;
    this.searchResultsEl = this.searchPanel.querySelector(".yz-large-results-list")!;
    this.searchPanel.querySelector(".yz-large-close-res")!.addEventListener("click", () => {
      this.searchPanel.classList.add("hidden");
    });

    this.root.appendChild(this.banner);
    this.root.appendChild(this.scroller);
    this.root.appendChild(this.searchPanel);
    this.container.innerHTML = "";
    this.container.appendChild(this.root);

    this.bindEvents();
    this.scheduleRender(true);
  }

  private bindEvents(): void {
    this.scroller.addEventListener("scroll", () => {
      this.scheduleRender(false);
    });

    const queryInput = this.banner.querySelector(".yz-large-query") as HTMLInputElement;
    const regexCheck = this.banner.querySelector(".yz-large-regex") as HTMLInputElement;
    const searchBtn = this.banner.querySelector(".yz-large-search-btn") as HTMLButtonElement;

    const doSearch = async () => {
      const q = queryInput.value.trim();
      if (!q) return;
      this.searchPanel.classList.remove("hidden");
      this.searchMetaEl.textContent = "Rust エンジンで全行検索中...";
      this.searchResultsEl.innerHTML = "";
      try {
        const res = await backend.searchInBuffer(this.bufferId, q, regexCheck.checked, false, 1000);
        this.searchMetaEl.textContent = `検索結果: ${res.totalMatches.toLocaleString()} 件 (${res.elapsedMs} ms)${
          res.truncated ? " ※先頭 1,000 件を表示" : ""
        }`;
        this.renderSearchHits(res.matches);
      } catch (err) {
        this.searchMetaEl.textContent = `エラー: ${String(err)}`;
      }
    };

    searchBtn.addEventListener("click", doSearch);
    queryInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSearch();
    });
  }

  private renderSearchHits(matches: BufferSearchMatch[]): void {
    const frag = document.createDocumentFragment();
    if (matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "yz-empty-hint";
      empty.textContent = "一致する行が見つかりませんでした。";
      frag.appendChild(empty);
    } else {
      for (const m of matches) {
        const row = document.createElement("button");
        row.className = "yz-hit-row";
        row.innerHTML = `<span class="yz-hit-loc">L${m.line}:${m.col}</span><span class="yz-hit-text"></span>`;
        row.querySelector(".yz-hit-text")!.textContent = m.lineText;
        row.addEventListener("click", () => this.goToLine(m.line));
        frag.appendChild(row);
      }
    }
    this.searchResultsEl.innerHTML = "";
    this.searchResultsEl.appendChild(frag);
  }

  setShowInvisibles(show: boolean, lineEnding: LineEnding): void {
    this.showInvisibles = show;
    this.lineEnding = lineEnding;
    this.scheduleRender(true);
  }

  goToLine(lineNumber: number): void {
    const idx = Math.max(0, Math.min(this.totalLines - 1, lineNumber - 1));
    this.activeLine = idx;
    this.opts.onCursorMove(idx + 1);
    const targetTop = Math.max(0, idx * ROW_HEIGHT - this.scroller.clientHeight / 2);
    this.scroller.scrollTop = targetTop;
    this.scheduleRender(true);
  }

  private scheduleRender(force: boolean): void {
    if (this.rafPending && !force) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      void this.renderViewport(force);
    });
  }

  private async renderViewport(force: boolean): Promise<void> {
    const scrollTop = this.scroller.scrollTop;
    const height = this.scroller.clientHeight || 600;
    const startLine = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(height / ROW_HEIGHT) + OVERSCAN * 2;
    const count = Math.min(visibleCount, Math.max(0, this.totalLines - startLine));

    if (!force && startLine === this.lastRenderStart && count === this.lastRenderCount) {
      return;
    }
    this.lastRenderStart = startLine;
    this.lastRenderCount = count;

    // キャッシュ未取得行がある場合のみ Rust バックエンドから取得
    let needFetch = false;
    for (let i = startLine; i < startLine + count; i++) {
      if (!this.cache.has(i)) {
        needFetch = true;
        break;
      }
    }
    if (needFetch) {
      const fetched = await backend.getLines(this.bufferId, startLine, count);
      // メモリ肥大防止: キャッシュ上限 4000 行
      if (this.cache.size > 4000) this.cache.clear();
      for (let i = 0; i < fetched.length; i++) {
        this.cache.set(startLine + i, fetched[i]);
      }
    }

    this.viewport.style.transform = `translateY(${startLine * ROW_HEIGHT}px)`;
    const frag = document.createDocumentFragment();
    const eolSym = this.lineEnding === "CRLF" ? "↵" : this.lineEnding === "CR" ? "←" : "↓";

    for (let i = startLine; i < startLine + count; i++) {
      const text = this.cache.get(i) ?? "";
      const row = document.createElement("div");
      row.className = "yz-large-row" + (i === this.activeLine ? " active" : "");

      const num = document.createElement("span");
      num.className = "yz-large-gutter";
      num.textContent = String(i + 1);
      row.appendChild(num);

      if (this.editingLine === i) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "yz-large-inline-input";
        input.value = text;
        const commit = async () => {
          const val = input.value;
          this.editingLine = null;
          if (val !== text) {
            this.cache.set(i, val);
            const stats = await backend.updateLine(this.bufferId, i, val);
            this.opts.onLineEdited(i, stats.totalChars);
          }
          this.scheduleRender(true);
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          } else if (e.key === "Escape") {
            this.editingLine = null;
            this.scheduleRender(true);
          }
        });
        input.addEventListener("blur", () => void commit());
        row.appendChild(input);
        setTimeout(() => input.focus(), 0);
      } else {
        const content = document.createElement("span");
        content.className = "yz-large-text";
        if (this.showInvisibles) {
          content.textContent = text
            .replace(/\u3000/g, "□")
            .replace(/\t/g, "→   ")
            .replace(/ /g, "·");
          const eol = document.createElement("span");
          eol.className = "yz-eol-mark";
          eol.textContent = i === this.totalLines - 1 ? "[EOF]" : eolSym;
          content.appendChild(eol);
        } else {
          content.textContent = text;
        }
        row.appendChild(content);
        row.addEventListener("click", () => {
          this.activeLine = i;
          this.opts.onCursorMove(i + 1);
          this.scheduleRender(true);
        });
        row.addEventListener("dblclick", () => {
          this.activeLine = i;
          this.editingLine = i;
          this.scheduleRender(true);
        });
      }

      frag.appendChild(row);
    }

    this.viewport.innerHTML = "";
    this.viewport.appendChild(frag);
  }

  destroy(): void {
    this.cache.clear();
    this.container.innerHTML = "";
  }
}
