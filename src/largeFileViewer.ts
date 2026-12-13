import { backend } from "./backend";
import { t, type ResolvedLocale } from "./i18n";
import { icons } from "./icons";
import type { BufferSearchMatch, LineEnding } from "./types";

const OVERSCAN = 15;
// ブラウザの CSS 最大要素高さ制限（約 3,355万px）を超えて 5GB〜数億行でも壊れない仮想高さ上限
const MAX_SCROLL_HEIGHT = 10_000_000;

export interface LargeFileViewerOptions {
  bufferId: string;
  totalLines: number;
  showInvisibles: boolean;
  lineEnding: LineEnding;
  locale: ResolvedLocale;
  fontSize?: number;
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
  private matchCounterEl: HTMLElement;
  private filterToggleBtn: HTMLButtonElement;
  private bannerInfoEl: HTMLElement;

  private bufferId: string;
  private totalLines: number;
  private showInvisibles: boolean;
  private lineEnding: LineEnding;
  private locale: ResolvedLocale;
  private fontSize: number;
  private rowHeight: number;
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

  // 検索ハイライト・前後ジャンプ・一致行フィルタ状態
  private searchQuery = "";
  private searchIsRegex = false;
  private searchCaseSensitive = false;
  private searchMatches: BufferSearchMatch[] = [];
  private currentMatchIndex = -1;
  private filterMatchedOnly = false;
  private filteredLineIndices: number[] = [];

  constructor(private container: HTMLElement, private opts: LargeFileViewerOptions) {
    this.bufferId = opts.bufferId;
    this.totalLines = opts.totalLines;
    this.showInvisibles = opts.showInvisibles;
    this.lineEnding = opts.lineEnding;
    this.locale = opts.locale;
    this.fontSize = Math.max(10, Math.min(36, opts.fontSize ?? 14));
    this.rowHeight = Math.max(18, Math.round(this.fontSize * 1.72));

    this.root = document.createElement("div");
    this.root.className = "yz-large-root";
    this.root.tabIndex = 0;
    this.root.style.setProperty("--large-row-height", `${this.rowHeight}px`);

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
        <span class="yz-findbar-count yz-large-match-counter"></span>
        <button class="yz-icon-btn yz-icon-btn-sm yz-large-prev-btn" title="${t(this.locale, "lfPrevMatchTitle")}">${icons.arrowUp(12)}</button>
        <button class="yz-icon-btn yz-icon-btn-sm yz-large-next-btn" title="${t(this.locale, "lfNextMatchTitle")}">${icons.arrowDown(12)}</button>
        <button class="yz-btn yz-btn-sm yz-large-filter-btn" title="${t(this.locale, "lfFilterOnlyTitle")}" disabled>${icons.filter(12)} ${t(this.locale, "lfFilterOnlyBtn")}</button>
      </div>
    `;
    this.bannerInfoEl = this.banner.querySelector(".yz-large-info")!;
    this.matchCounterEl = this.banner.querySelector(".yz-large-match-counter")!;
    this.filterToggleBtn = this.banner.querySelector(".yz-large-filter-btn") as HTMLButtonElement;

    this.scroller = document.createElement("div");
    this.scroller.className = "yz-large-scroller";
    this.scroller.style.fontSize = `${this.fontSize}px`;

    const rawHeight = Math.max(1, this.totalLines) * this.rowHeight;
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
    const prevBtn = this.banner.querySelector(".yz-large-prev-btn") as HTMLButtonElement;
    const nextBtn = this.banner.querySelector(".yz-large-next-btn") as HTMLButtonElement;

    const doSearch = async () => {
      const q = queryInput.value.trim();
      if (!q) {
        this.clearSearch();
        return;
      }
      this.searchQuery = q;
      this.searchIsRegex = regexCheck.checked;
      this.searchCaseSensitive = caseCheck.checked;
      this.searchPanel.classList.remove("hidden");
      this.searchMetaEl.textContent = t(this.locale, "lfSearching");
      this.searchResultsEl.innerHTML = "";
      try {
        const res = await backend.searchInBuffer(this.bufferId, q, regexCheck.checked, caseCheck.checked, 1000);
        this.searchMatches = res.matches;
        this.currentMatchIndex = res.matches.length > 0 ? 0 : -1;

        const uniqueLines = new Set<number>();
        for (const m of res.matches) {
          uniqueLines.add(Math.max(0, m.line - 1));
        }
        this.filteredLineIndices = Array.from(uniqueLines).sort((a, b) => a - b);
        this.filterToggleBtn.disabled = this.filteredLineIndices.length === 0;
        if (this.filteredLineIndices.length === 0 && this.filterMatchedOnly) {
          this.setFilterMatchedOnly(false);
        }

        this.updateMatchCounter();
        this.searchMetaEl.textContent =
          t(this.locale, "lfResultsMeta", {
            total: res.totalMatches.toLocaleString(),
            ms: res.elapsedMs,
          }) + (res.truncated ? t(this.locale, "lfTruncated") : "");
        this.renderSearchHits(res.matches);
        if (res.matches.length > 0) {
          this.goToLine(res.matches[0].line);
        } else {
          this.scheduleRender(true);
        }
      } catch (err) {
        this.searchMetaEl.textContent = `Error: ${String(err)}`;
      }
    };

    searchBtn.addEventListener("click", doSearch);
    prevBtn.addEventListener("click", () => this.jumpMatch(-1));
    nextBtn.addEventListener("click", () => this.jumpMatch(1));
    this.filterToggleBtn.addEventListener("click", () => {
      this.setFilterMatchedOnly(!this.filterMatchedOnly);
    });
    queryInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSearch();
    });

    // F3 / Shift+F3 前後ジャンプ & 複数行選択コピー
    this.root.addEventListener("keydown", async (e) => {
      if (e.key === "F3") {
        e.preventDefault();
        this.jumpMatch(e.shiftKey ? -1 : 1);
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c") return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      const nativeSel = window.getSelection()?.toString() ?? "";
      if (nativeSel.length > 0) return;

      const start = this.selectionStart >= 0 ? this.selectionStart : this.activeLine;
      const end = this.selectionEnd >= start ? this.selectionEnd : start;
      if (start < 0 || end < start) return;

      e.preventDefault();
      try {
        let lines: string[];
        if (this.filterMatchedOnly && this.filteredLineIndices.length > 0) {
          const targetIndices = this.filteredLineIndices
            .filter((ln) => ln >= start && ln <= end)
            .slice(0, 50_000);
          if (targetIndices.length === 0) return;
          lines = await Promise.all(
            targetIndices.map(async (ln) => {
              const cached = this.cache.get(ln);
              if (cached !== undefined) return cached;
              const fetched = await backend.getLines(this.bufferId, ln, 1);
              return fetched[0] ?? "";
            })
          );
        } else {
          const count = Math.min(50_000, end - start + 1);
          if (count <= 0) return;
          lines = await backend.getLines(this.bufferId, start, count);
        }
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
      for (let idx = 0; idx < matches.length; idx++) {
        const m = matches[idx];
        const row = document.createElement("button");
        row.className = "yz-hit-row";
        row.innerHTML = `<span class="yz-hit-loc">L${m.line}:${m.col}</span><span class="yz-hit-text"></span>`;
        row.querySelector(".yz-hit-text")!.textContent = m.lineText;
        row.addEventListener("click", () => {
          this.currentMatchIndex = idx;
          this.updateMatchCounter();
          this.goToLine(m.line);
        });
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

  /** 通常エディタのフォントサイズ・行高と同期させる */
  setFontSize(fontSize: number): void {
    const next = Math.max(10, Math.min(36, fontSize));
    if (next === this.fontSize) return;
    this.fontSize = next;
    this.rowHeight = Math.max(18, Math.round(this.fontSize * 1.72));
    this.scroller.style.fontSize = `${this.fontSize}px`;
    this.root.style.setProperty("--large-row-height", `${this.rowHeight}px`);
    this.syncSpacerHeight();
    this.lastRenderStart = -1;
    this.scheduleRender(true);
  }

  /** 増分 Tail 時に総行数を更新し、必要なら最下行へ追従する */
  updateTotalLines(newTotalLines: number, scrollToBottom = false): void {
    const prevLines = this.totalLines;
    this.totalLines = Math.max(0, newTotalLines);
    if (prevLines > 0) {
      // 追記前の最終行は不完全だった可能性があるため無効化
      this.cache.delete(prevLines - 1);
    }
    this.bannerInfoEl.innerHTML = t(this.locale, "lfInfo", {
      lines: this.totalLines.toLocaleString(),
    });
    this.syncSpacerHeight();
    this.lastRenderStart = -1;
    if (scrollToBottom && this.totalLines > 0 && !this.filterMatchedOnly) {
      this.activeLine = this.totalLines - 1;
      const rawHeight = Math.max(1, this.totalLines) * this.rowHeight;
      const height = this.scroller.clientHeight || 600;
      this.scroller.scrollTop = Math.max(0, Math.min(rawHeight, MAX_SCROLL_HEIGHT) - height);
    }
    this.scheduleRender(true);
  }

  private clearSearch(): void {
    this.searchQuery = "";
    this.searchMatches = [];
    this.currentMatchIndex = -1;
    this.filteredLineIndices = [];
    this.filterToggleBtn.disabled = true;
    this.setFilterMatchedOnly(false);
    this.updateMatchCounter();
    this.searchPanel.classList.add("hidden");
    this.scheduleRender(true);
  }

  private setFilterMatchedOnly(enabled: boolean): void {
    this.filterMatchedOnly = enabled && this.filteredLineIndices.length > 0;
    this.filterToggleBtn.classList.toggle("yz-large-filter-active", this.filterMatchedOnly);
    this.syncSpacerHeight();
    this.scroller.scrollTop = 0;
    this.lastRenderStart = -1;
    this.scheduleRender(true);
  }

  private getEffectiveLineCount(): number {
    return this.filterMatchedOnly ? this.filteredLineIndices.length : this.totalLines;
  }

  private syncSpacerHeight(): void {
    const rawHeight = Math.max(1, this.getEffectiveLineCount()) * this.rowHeight;
    this.spacer.style.height = `${Math.min(rawHeight, MAX_SCROLL_HEIGHT)}px`;
  }

  private updateMatchCounter(): void {
    if (!this.searchQuery) {
      this.matchCounterEl.textContent = "";
      this.matchCounterEl.classList.remove("no-matches");
      return;
    }
    const total = this.searchMatches.length;
    const current = total > 0 && this.currentMatchIndex >= 0 ? this.currentMatchIndex + 1 : 0;
    this.matchCounterEl.textContent = `${current} / ${total}`;
    this.matchCounterEl.classList.toggle("no-matches", total === 0);
  }

  private jumpMatch(delta: 1 | -1): void {
    const total = this.searchMatches.length;
    if (total === 0) return;
    if (this.currentMatchIndex < 0) {
      this.currentMatchIndex = delta > 0 ? 0 : total - 1;
    } else {
      this.currentMatchIndex = (this.currentMatchIndex + delta + total) % total;
    }
    this.updateMatchCounter();
    this.goToLine(this.searchMatches[this.currentMatchIndex].line);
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

    let visualIdx = idx;
    if (this.filterMatchedOnly) {
      const found = this.filteredLineIndices.indexOf(idx);
      if (found === -1) {
        this.filterMatchedOnly = false;
        this.filterToggleBtn.classList.remove("yz-large-filter-active");
        this.syncSpacerHeight();
      } else {
        visualIdx = found;
      }
    }
    const lineCount = this.getEffectiveLineCount();
    const rawHeight = Math.max(1, lineCount) * this.rowHeight;
    const height = this.scroller.clientHeight || 600;
    if (rawHeight <= MAX_SCROLL_HEIGHT) {
      const targetTop = Math.max(0, visualIdx * this.rowHeight - height / 2);
      this.scroller.scrollTop = targetTop;
    } else {
      const visibleCount = Math.ceil(height / this.rowHeight);
      const maxStartLine = Math.max(1, lineCount - visibleCount);
      const maxScrollTop = Math.max(1, MAX_SCROLL_HEIGHT - height);
      const targetStart = Math.max(0, Math.min(maxStartLine, visualIdx - Math.floor(visibleCount / 2)));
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
    const lineCount = this.getEffectiveLineCount();
    const rawHeight = Math.max(1, lineCount) * this.rowHeight;
    const isScaled = rawHeight > MAX_SCROLL_HEIGHT;

    let startLine: number;
    let count: number;
    let viewportOffsetPx: number;

    if (!isScaled) {
      startLine = Math.max(0, Math.floor(scrollTop / this.rowHeight) - OVERSCAN);
      const visibleCount = Math.ceil(height / this.rowHeight) + OVERSCAN * 2;
      count = Math.min(visibleCount, Math.max(0, lineCount - startLine));
      viewportOffsetPx = startLine * this.rowHeight;
    } else {
      const visibleCount = Math.ceil(height / this.rowHeight) + 4;
      const maxScrollTop = Math.max(1, MAX_SCROLL_HEIGHT - height);
      const ratio = Math.min(1, Math.max(0, scrollTop / maxScrollTop));
      const maxStartLine = Math.max(0, lineCount - visibleCount);
      startLine = Math.floor(ratio * maxStartLine);
      count = Math.min(visibleCount, Math.max(0, lineCount - startLine));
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

    if (this.filterMatchedOnly) {
      const missing: number[] = [];
      for (let v = startLine; v < startLine + count; v++) {
        const actual = this.filteredLineIndices[v];
        if (actual !== undefined && !this.cache.has(actual)) {
          missing.push(actual);
        }
      }
      if (missing.length > 0) {
        const fetched = await Promise.all(
          missing.map(async (ln) => {
            const arr = await backend.getLines(this.bufferId, ln, 1);
            return { ln, text: arr[0] ?? "" };
          })
        );
        if (seq !== this.renderSeq) return;
        if (this.cache.size > 4000) this.cache.clear();
        for (const item of fetched) {
          this.cache.set(item.ln, item.text);
        }
      }
    } else {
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
    }

    this.viewport.style.transform = `translateY(${viewportOffsetPx}px)`;
    const frag = document.createDocumentFragment();
    const eolSym = this.lineEnding === "CRLF" ? "↵" : this.lineEnding === "CR" ? "←" : "↓";
    const highlightRegex = this.buildHighlightRegex();

    for (let v = startLine; v < startLine + count; v++) {
      const i = this.filterMatchedOnly ? this.filteredLineIndices[v] : v;
      if (i === undefined) continue;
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
        const displayText = this.showInvisibles
          ? text.replace(/\u3000/g, "□").replace(/\t/g, "→   ").replace(/ /g, "·")
          : text;
        if (highlightRegex && !this.showInvisibles) {
          this.appendHighlightedText(content, displayText, highlightRegex);
        } else {
          content.textContent = displayText;
        }
        if (this.showInvisibles) {
          const eol = document.createElement("span");
          eol.className = "yz-eol-mark";
          eol.textContent = i === this.totalLines - 1 ? "[EOF]" : eolSym;
          content.appendChild(eol);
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

  private buildHighlightRegex(): RegExp | null {
    if (!this.searchQuery) return null;
    try {
      const pattern = this.searchIsRegex
        ? this.searchQuery
        : this.searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(pattern, this.searchCaseSensitive ? "g" : "gi");
    } catch {
      return null;
    }
  }

  private appendHighlightedText(parent: HTMLElement, text: string, re: RegExp): void {
    re.lastIndex = 0;
    let lastIdx = 0;
    let matchCount = 0;
    let iterGuard = 0;
    while (matchCount < 200 && iterGuard < 400) {
      iterGuard += 1;
      const m = re.exec(text);
      if (!m) break;
      if (m[0].length === 0) {
        if (re.lastIndex >= text.length) break;
        re.lastIndex += 1;
        continue;
      }
      if (m.index > lastIdx) {
        parent.appendChild(document.createTextNode(text.slice(lastIdx, m.index)));
      }
      const mark = document.createElement("mark");
      mark.className = "yz-large-hit-hl";
      mark.textContent = m[0];
      parent.appendChild(mark);
      lastIdx = m.index + m[0].length;
      matchCount += 1;
    }
    if (lastIdx < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx)));
    }
  }

  destroy(): void {
    this.cache.clear();
    this.container.innerHTML = "";
  }
}
