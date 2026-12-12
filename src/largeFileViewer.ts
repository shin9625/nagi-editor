import { backend } from "./backend";
import { t, type ResolvedLocale } from "./i18n";
import { icons } from "./icons";
import type { BufferSearchMatch, LineEnding } from "./types";

const ROW_HEIGHT = 24;
const OVERSCAN = 15;
// ブラウザの CSS 最大要素高さ制限（約 3,355万px）を超えて 5GB〜数億行でも壊れない仮想高さ上限
const MAX_SCROLL_HEIGHT = 10_000_000;

export interface LargeFileViewerOptions {
  bufferId: string;
  totalLines: number;
  showInvisibles: boolean;
  lineEnding: LineEnding;
  locale: ResolvedLocale;
  onLineEdited: (lineIdx: number, newTotalChars: number) => void;
  onCursorMove: (line: number) => void;
  onCopyNotice?: (lineCount: number) => void;
}

/**
 * 2MB超〜5GB・数十GB級の巨大ファイル専用 仮想スクロールエディタ
 * Rust のゼロコピー Mmap + スパース行索引から画面内の数十行だけをリアルタイム取得して描画し、
 * 数億行規模でも CSS 高さ上限に引っかからず滑らかにスクロールできる。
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
  private locale: ResolvedLocale;
  private activeLine = 0; // 0-based
  private lastRenderStart = -1;
  private lastRenderCount = -1;
  private lastScrollTop = -1;
  private cache = new Map<number, string>();
  private rafPending = false;
  private renderSeq = 0;
  private editingLine: number | null = null;
  private selectionAnchor: number | null = null;
  private selectionStart = -1;
  private selectionEnd = -1;

  constructor(private container: HTMLElement, private opts: LargeFileViewerOptions) {
    this.bufferId = opts.bufferId;
    this.totalLines = opts.totalLines;
    this.showInvisibles = opts.showInvisibles;
    this.lineEnding = opts.lineEnding;
    this.locale = opts.locale;

    this.root = document.createElement("div");
    this.root.className = "yz-large-root";
    this.root.tabIndex = 0;

    this.banner = document.createElement("div");
    this.banner.className = "yz-large-banner";
    this.banner.innerHTML = `
      <span class="yz-large-badge">${icons.zap(12)} ${t(this.locale, "lfBadge")}</span>
      <span class="yz-large-info">${t(this.locale, "lfInfo", {
        lines: this.totalLines.toLocaleString(),
      })}</span>
      <div class="yz-large-search-inline">
        <input type="text" class="yz-input yz-large-query" placeholder="${t(this.locale, "lfQueryPlaceholder")}" />
        <label class="yz-check-label" title="${t(this.locale, "findCaseTitle")}"><input type="checkbox" class="yz-large-case" /> Aa</label>
        <label class="yz-check-label"><input type="checkbox" class="yz-large-regex" /> ${t(this.locale, "lfRegex")}</label>
        <button class="yz-btn yz-btn-sm yz-large-search-btn">${t(this.locale, "lfSearchBtn")}</button>
      </div>
    `;

    this.scroller = document.createElement("div");
    this.scroller.className = "yz-large-scroller";

    const rawHeight = Math.max(1, this.totalLines) * ROW_HEIGHT;
    const virtualHeight = Math.min(rawHeight, MAX_SCROLL_HEIGHT);

    this.spacer = document.createElement("div");
    this.spacer.className = "yz-large-spacer";
    this.spacer.style.height = `${virtualHeight}px`;

    this.viewport = document.createElement("div");
    this.viewport.className = "yz-large-viewport";
    this.spacer.appendChild(this.viewport);
    this.scroller.appendChild(this.spacer);

    this.searchPanel = document.createElement("div");
    this.searchPanel.className = "yz-large-results hidden";
    this.searchPanel.innerHTML = `
      <div class="yz-large-results-header">
        <span class="yz-large-results-meta"></span>
        <button class="yz-icon-btn yz-large-close-res" style="width:22px;height:22px;" title="${t(this.locale, "closeTitle")}">${icons.x(12)}</button>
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
    const caseCheck = this.banner.querySelector(".yz-large-case") as HTMLInputElement;
    const regexCheck = this.banner.querySelector(".yz-large-regex") as HTMLInputElement;
    const searchBtn = this.banner.querySelector(".yz-large-search-btn") as HTMLButtonElement;

    const doSearch = async () => {
      const q = queryInput.value.trim();
      if (!q) return;
      this.searchPanel.classList.remove("hidden");
      this.searchMetaEl.textContent = t(this.locale, "lfSearching");
      this.searchResultsEl.innerHTML = "";
      try {
        const res = await backend.searchInBuffer(this.bufferId, q, regexCheck.checked, caseCheck.checked, 1000);
        this.searchMetaEl.textContent =
          t(this.locale, "lfResultsMeta", {
            total: res.totalMatches.toLocaleString(),
            ms: res.elapsedMs,
          }) + (res.truncated ? t(this.locale, "lfTruncated") : "");
        this.renderSearchHits(res.matches);
      } catch (err) {
        this.searchMetaEl.textContent = `Error: ${String(err)}`;
      }
    };

    searchBtn.addEventListener("click", doSearch);
    queryInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSearch();
    });

    // 複数行選択した行を Ctrl+C / Cmd+C でコピー（上限 50,000 行）
    this.root.addEventListener("keydown", async (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c") return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      const nativeSel = window.getSelection()?.toString() ?? "";
      if (nativeSel.length > 0) return;

      const start = this.selectionStart >= 0 ? this.selectionStart : this.activeLine;
      const end = this.selectionEnd >= start ? this.selectionEnd : start;
      const count = Math.min(50_000, end - start + 1);
      if (count <= 0) return;

      e.preventDefault();
      try {
        const lines = await backend.getLines(this.bufferId, start, count);
        await navigator.clipboard.writeText(lines.join("\n"));
        this.opts.onCopyNotice?.(lines.length);
      } catch {
        // ignore clipboard permission errors
      }
    });
  }

  private renderSearchHits(matches: BufferSearchMatch[]): void {
    const frag = document.createDocumentFragment();
    if (matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "yz-empty-hint";
      empty.textContent = t(this.locale, "lfNoMatch");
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

  /** ファイル保存後などに既存キャッシュを破棄して再読込描画する */
  invalidateCache(): void {
    this.cache.clear();
    this.lastRenderStart = -1;
    this.scheduleRender(true);
  }

  goToLine(lineNumber: number): void {
    const idx = Math.max(0, Math.min(this.totalLines - 1, lineNumber - 1));
    this.activeLine = idx;
    this.opts.onCursorMove(idx + 1);

    const rawHeight = Math.max(1, this.totalLines) * ROW_HEIGHT;
    const height = this.scroller.clientHeight || 600;
    if (rawHeight <= MAX_SCROLL_HEIGHT) {
      const targetTop = Math.max(0, idx * ROW_HEIGHT - height / 2);
      this.scroller.scrollTop = targetTop;
    } else {
      const visibleCount = Math.ceil(height / ROW_HEIGHT);
      const maxStartLine = Math.max(1, this.totalLines - visibleCount);
      const maxScrollTop = Math.max(1, MAX_SCROLL_HEIGHT - height);
      const targetStart = Math.max(0, Math.min(maxStartLine, idx - Math.floor(visibleCount / 2)));
      this.scroller.scrollTop = (targetStart / maxStartLine) * maxScrollTop;
    }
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
    const rawHeight = Math.max(1, this.totalLines) * ROW_HEIGHT;
    const isScaled = rawHeight > MAX_SCROLL_HEIGHT;

    let startLine: number;
    let count: number;
    let viewportOffsetPx: number;

    if (!isScaled) {
      startLine = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
      const visibleCount = Math.ceil(height / ROW_HEIGHT) + OVERSCAN * 2;
      count = Math.min(visibleCount, Math.max(0, this.totalLines - startLine));
      viewportOffsetPx = startLine * ROW_HEIGHT;
    } else {
      const visibleCount = Math.ceil(height / ROW_HEIGHT) + 4;
      const maxScrollTop = Math.max(1, MAX_SCROLL_HEIGHT - height);
      const ratio = Math.min(1, Math.max(0, scrollTop / maxScrollTop));
      const maxStartLine = Math.max(0, this.totalLines - visibleCount);
      startLine = Math.floor(ratio * maxStartLine);
      count = Math.min(visibleCount, Math.max(0, this.totalLines - startLine));
      viewportOffsetPx = scrollTop;
    }

    if (
      !force &&
      startLine === this.lastRenderStart &&
      count === this.lastRenderCount &&
      (!isScaled || Math.abs(scrollTop - this.lastScrollTop) < 1)
    ) {
      return;
    }
    this.lastRenderStart = startLine;
    this.lastRenderCount = count;
    this.lastScrollTop = scrollTop;
    const seq = ++this.renderSeq;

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
      if (seq !== this.renderSeq) return;
      if (this.cache.size > 4000) this.cache.clear();
      for (let i = 0; i < fetched.length; i++) {
        this.cache.set(startLine + i, fetched[i]);
      }
    }

    this.viewport.style.transform = `translateY(${viewportOffsetPx}px)`;
    const frag = document.createDocumentFragment();
    const eolSym = this.lineEnding === "CRLF" ? "↵" : this.lineEnding === "CR" ? "←" : "↓";

    for (let i = startLine; i < startLine + count; i++) {
      const text = this.cache.get(i) ?? "";
      const isSelected = i >= this.selectionStart && i <= this.selectionEnd;
      const row = document.createElement("div");
      row.className =
        "yz-large-row" +
        (i === this.activeLine ? " active" : "") +
        (isSelected ? " selected" : "");

      const num = document.createElement("span");
      num.className = "yz-large-gutter";
      num.textContent = String(i + 1);
      row.appendChild(num);

      if (this.editingLine === i) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "yz-large-inline-input";
        input.value = text;
        let finished = false;
        const commit = async () => {
          if (finished) return;
          finished = true;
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
            e.preventDefault();
            if (finished) return;
            finished = true;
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
        row.addEventListener("click", (e) => {
          if (e.shiftKey && this.selectionAnchor !== null) {
            this.selectionStart = Math.min(this.selectionAnchor, i);
            this.selectionEnd = Math.max(this.selectionAnchor, i);
          } else {
            this.selectionAnchor = i;
            this.selectionStart = i;
            this.selectionEnd = i;
          }
          this.activeLine = i;
          this.opts.onCursorMove(i + 1);
          this.root.focus({ preventScroll: true });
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
