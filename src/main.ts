import "./styles.css";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { backend, isTauriRuntime } from "./backend";
import { NagiCodeEditor } from "./editorCore";
import { LargeFileViewer } from "./largeFileViewer";
import { MacroEngine } from "./macroEngine";
import { detectDelimiter, parseDelimitedText } from "./csvUtils";
import { KeymapManager, eventToShortcut } from "./keybindings";
import { renderMarkdownHtml, validateAndFormatJson } from "./markdownPreview";
import { icons } from "./icons";
import { getWelcomeDoc, resolveLocale, t, type ResolvedLocale } from "./i18n";
import {
  ALL_ENCODINGS,
  ALL_LINE_ENDINGS,
  LANGUAGE_LABELS,
  detectLanguageFromFileName,
  formatBytes,
  type DirEntryItem,
  type DocumentTab,
  type EditorSettings,
  type EditorTheme,
  type KeymapPreset,
  type LanguageId,
  type LineEnding,
  type TextEncoding,
  type TextTransformOp,
  type UiLocale,
  type WrapMode,
} from "./types";

type SidebarMode = "none" | "files" | "grep" | "outline" | "bookmarks" | "macro" | "tools";

const SETTINGS_KEY = "nagi_editor_settings_v1";
const SESSION_KEY = "nagi_editor_session_v1";
const RECENT_FILES_KEY = "nagi_recent_files_v1";

interface SavedSessionTab {
  path: string | null;
  title: string;
  content?: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  language: LanguageId;
  cursorLine: number;
  bookmarks: number[];
}

interface SavedSession {
  activeIdx: number;
  workspaceRootDir: string;
  tabs: SavedSessionTab[];
}

const FONT_PRESETS: { label: string; value: string }[] = [
  { label: "標準 (Cascadia Code / BIZ UDGothic)", value: '"Cascadia Code", "BIZ UDGothic", "MeiryoKe_Console", "Consolas", monospace' },
  { label: "BIZ UDGothic（日本語最優先・高視認性）", value: '"BIZ UDGothic", "Consolas", monospace' },
  { label: "Cascadia Code（モダン等幅）", value: '"Cascadia Code", "Yu Gothic UI", monospace' },
  { label: "HackGen Console（定番プログラミング）", value: '"HackGen Console NF", "HackGen Console", "HackGen", "Consolas", monospace' },
  { label: "MeiryoKe_Console（日本語クラシック等幅）", value: '"MeiryoKe_Console", "Meiryo", "Consolas", monospace' },
  { label: "MS ゴシック（クラシック完全等幅）", value: '"MS Gothic", "Consolas", monospace' },
  { label: "Consolas（Windows 標準等幅）", value: '"Consolas", "BIZ UDGothic", monospace' },
];

const DEFAULT_SETTINGS: EditorSettings = {
  locale: "auto",
  theme: "midnight",
  fontSize: 14,
  fontFamily: FONT_PRESETS[0].value,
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

class NagiApp {
  private settings: EditorSettings = this.loadSettings();
  private tabs: DocumentTab[] = [];
  private activeTabId = "";
  private secondaryTabId: string | null = null;
  private splitEnabled = false;
  private mdPreviewEnabled = false;
  private focusMode = false;
  private sidebarMode: SidebarMode = "outline";
  private lastSidebarMode: Exclude<SidebarMode, "none"> = "outline";
  private tabSeq = 1;
  private findRegexOn = false;
  private findCaseOn = false;
  private recentFiles: string[] = [];
  private sessionTimer: number | null = null;
  private watchTimer: number | null = null;
  private ctxMenuEl: HTMLElement | null = null;
  private resizingSidebar = false;
  private globalUiEventsBound = false;

  private mainEditor: NagiCodeEditor | null = null;
  private largeViewer: LargeFileViewer | null = null;
  private splitEditor: NagiCodeEditor | null = null;
  private macroEngine = new MacroEngine();
  private keymap = new KeymapManager();
  private workspaceRootDir = "";
  private expandedDirs = new Set<string>();
  private dirCache = new Map<string, DirEntryItem[]>();

  private outlineTimer: number | null = null;
  private findVisible = false;
  private replaceVisible = false;

  // DOM 参照
  private rootEl!: HTMLElement;
  private tabsListEl!: HTMLElement;
  private sidebarEl!: HTMLElement;
  private sidebarResizerEl!: HTMLElement;
  private sidebarTitleEl!: HTMLElement;
  private sidebarBodyEl!: HTMLElement;
  private extBannerEl!: HTMLElement;
  private findbarEl!: HTMLElement;
  private primaryMountEl!: HTMLElement;
  private secondaryPaneEl!: HTMLElement;
  private secondaryMountEl!: HTMLElement;
  private secondaryTitleEl!: HTMLElement;
  private rulerEl!: HTMLElement;
  private statusLeftEl!: HTMLElement;
  private statusRightEl!: HTMLElement;
  private modalHostEl!: HTMLElement;
  private toastWrapEl!: HTMLElement;
  private hiddenFileInput!: HTMLInputElement;

  async init(): Promise<void> {
    this.applyTheme(this.settings.theme);
    if (this.settings.fontFamily) {
      document.documentElement.style.setProperty("--font-mono", this.settings.fontFamily);
    }
    this.recentFiles = this.loadRecentFiles();
    this.renderShell();
    this.applySidebarWidth();
    this.bindGlobalShortcuts();
    this.bindDragAndDrop();
    this.bindCloseProtection();
    this.startExternalWatchLoop();

    // 1. 前回セッションの復元を試行
    const restored = await this.restoreSession();

    // 2. OS 起動引数（関連付け / 「プログラムから開く」等）で渡されたファイルを開く
    const launchArgs = await backend.getLaunchArgs();
    for (const filePath of launchArgs) {
      await this.openNativePath(filePath);
    }

    // 3. 1つもタブがなければウェルカムタブを生成（OS言語に応じた日英切替）
    if (this.tabs.length === 0) {
      const bufId = await backend.createEmptyBuffer();
      const welcome = getWelcomeDoc(this.getLocale());
      const welcomeTab: DocumentTab = {
        id: `tab-${this.tabSeq++}`,
        bufferId: bufId,
        title: welcome.title,
        path: null,
        content: welcome.content,
        savedContent: welcome.content,
        encoding: "UTF-8",
        lineEnding: "CRLF",
        language: "markdown",
        dirty: false,
        isLargeFile: false,
        totalLines: welcome.content.split("\n").length,
        totalChars: welcome.content.length,
        sizeBytes: new TextEncoder().encode(welcome.content).length,
        hadDecodeErrors: false,
        cursorLine: 1,
        cursorCol: 1,
        selectionChars: 0,
        selectionLines: 0,
        scrollTop: 0,
        bookmarks: [5, 19],
        fileMtimeMs: 0,
        externalModified: false,
        tailEnabled: false,
      };
      this.tabs.push(welcomeTab);
      this.activeTabId = welcomeTab.id;
    } else if (!restored && !this.activeTabId) {
      this.activeTabId = this.tabs[0].id;
    }

    this.mountActiveTab();
    this.renderTabs();
    this.renderSidebar();
    this.renderStatusBar();
    this.updateToolbarStates();
    this.updateExternalBanner();

    this.macroEngine.subscribe(() => {
      this.updateToolbarStates();
      if (this.sidebarMode === "macro") {
        this.renderSidebar();
      }
    });
  }

  private loadSettings(): EditorSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<EditorSettings>;
        // 旧設定からの移行時はデフォルトで「ウィンドウ幅で折り返し」を有効にする
        const wrapMode: WrapMode =
          parsed.wrapMode === "window" || parsed.wrapMode === "column" || parsed.wrapMode === "none"
            ? parsed.wrapMode
            : "window";
        const locale: UiLocale =
          parsed.locale === "ja" || parsed.locale === "en" || parsed.locale === "auto"
            ? parsed.locale
            : "auto";
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          locale,
          wrapMode,
          wordWrap: wrapMode !== "none",
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS };
  }

  private getLocale(): ResolvedLocale {
    return resolveLocale(this.settings.locale);
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  private applyTheme(theme: EditorTheme): void {
    document.documentElement.setAttribute("data-theme", theme);
  }

  private getActiveTab(): DocumentTab | undefined {
    return this.tabs.find((t) => t.id === this.activeTabId);
  }

  private renderShell(): void {
    const loc = this.getLocale();
    const app = document.getElementById("app")!;
    app.innerHTML = `
      <div class="yz-shell" id="yz-shell">
        <button class="yz-focus-exit hidden" id="btn-focus-exit" data-cmd="toggleFocusMode" title="${t(loc, "focusExitTitle")}">
          ${icons.x(12)} ${t(loc, "focusExit")}
        </button>
        <header class="yz-toolbar">
          <div class="yz-toolbar-left">
            <button class="yz-icon-btn" id="btn-toggle-sidebar" title="${t(loc, "toggleSidebarTitle")}">${icons.sidebar(16)}</button>
            <div class="yz-brand" title="Nagi Editor">
              ${icons.brandNagi(17)}
              <span>Nagi</span>
            </div>
            <span class="yz-sep"></span>
            <button class="yz-icon-btn" data-cmd="newTab" title="${t(loc, "newFileTitle")}">${icons.filePlus(16)}</button>
            <button class="yz-icon-btn" data-cmd="openFile" title="${t(loc, "openFileTitle")}">${icons.folderOpen(16)}</button>
            <button class="yz-icon-btn" data-cmd="saveFile" title="${t(loc, "saveFileTitle")}">${icons.save(16)}</button>
          </div>

          <div class="yz-toolbar-center">
            <button class="yz-spotlight-pill" data-cmd="openCommandPalette" title="${t(loc, "cmdPaletteTitle")}">
              <span class="yz-spotlight-label">
                ${icons.search(13)}
                <span id="spotlight-title">Nagi</span>
              </span>
              <span class="yz-kbd">Ctrl+Shift+P</span>
            </button>
          </div>

          <div class="yz-toolbar-right">
            <div class="yz-segment" role="group" aria-label="View Controls">
              <button class="yz-seg-btn" id="btn-find" data-cmd="toggleFind" title="${t(loc, "findTitle")}">${icons.search(14)}</button>
              <button class="yz-seg-btn" id="btn-wrap" data-cmd="toggleWrap" title="${t(loc, "wrapTitle")}">${icons.wrap(14)}</button>
              <button class="yz-seg-btn" id="btn-invisibles" data-cmd="toggleInvisibles" title="${t(loc, "invisiblesTitle")}">${icons.pilcrow(14)}</button>
              <button class="yz-seg-btn" id="btn-split" data-cmd="toggleSplit" title="${t(loc, "splitTitle")}">${icons.split(14)}</button>
              <button class="yz-seg-btn" id="btn-md-preview" data-cmd="toggleMdPreview" title="${t(loc, "mdPreviewTitle")}">${icons.eye(14)}</button>
            </div>
            <button class="yz-icon-btn" id="btn-theme" data-cmd="cycleTheme" title="${t(loc, "themeTitle")}">${icons.moon(15)}</button>
            <button class="yz-icon-btn" id="btn-tools-menu" title="${t(loc, "toolsMenuTitle")}">${icons.more(16)}</button>
          </div>
        </header>

        <nav class="yz-tabbar">
          <div class="yz-tabs-list" id="tabs-list"></div>
          <button class="yz-tab-add" data-cmd="newTab" title="${t(loc, "newTabTitle")}">${icons.plus(14)}</button>
        </nav>

        <main class="yz-workspace">
          <aside class="yz-sidebar" id="sidebar">
            <div class="yz-sidebar-nav" role="tablist" aria-label="Navigation">
              <button class="yz-side-tab" data-side="files" title="${t(loc, "sideFilesTitle")}">${icons.folder(15)}</button>
              <button class="yz-side-tab" data-side="grep" title="${t(loc, "sideGrepTitle")}">${icons.search(15)}</button>
              <button class="yz-side-tab" data-side="outline" title="${t(loc, "sideOutlineTitle")}">${icons.outline(15)}</button>
              <button class="yz-side-tab" data-side="bookmarks" title="${t(loc, "sideBookmarksTitle")}">${icons.bookmark(15)}</button>
              <button class="yz-side-tab" data-side="macro" title="${t(loc, "sideMacroTitle")}">${icons.record(15)}</button>
              <button class="yz-side-tab" data-side="tools" title="${t(loc, "sideToolsTitle")}">${icons.sliders(15)}</button>
            </div>
            <div class="yz-sidebar-header">
              <span id="sidebar-title">${t(loc, "sbTitleOutline")}</span>
              <button class="yz-icon-btn" id="sidebar-close" style="width:22px;height:22px;" title="${t(loc, "closeSidebarTitle")}">${icons.x(12)}</button>
            </div>
            <div class="yz-sidebar-body" id="sidebar-body"></div>
          </aside>
          <div class="yz-sidebar-resizer" id="sidebar-resizer" title="${t(loc, "resizeSidebarTitle")}"></div>

          <section class="yz-editor-area">
            <div class="yz-ext-banner hidden" id="ext-banner">
              <span>${t(loc, "extModifiedMsg")}</span>
              <div class="yz-row">
                <button class="yz-btn yz-btn-sm yz-btn-accent" id="ext-reload-btn">${t(loc, "reloadBtn")}</button>
                <button class="yz-btn yz-btn-sm" id="ext-ignore-btn">${t(loc, "ignoreBtn")}</button>
              </div>
            </div>

            <div class="yz-findbar hidden" id="findbar" role="search">
              <div class="yz-find-row">
                <input type="text" class="yz-input" id="find-query" placeholder="${t(loc, "findPlaceholder")}" />
                <button class="yz-find-toggle" id="find-regex-btn" title="${t(loc, "findRegexTitle")}">.*</button>
                <button class="yz-find-toggle" id="find-case-btn" title="${t(loc, "findCaseTitle")}">Aa</button>
                <span class="yz-findbar-count" id="find-count"></span>
                <button class="yz-icon-btn" id="find-prev" style="width:26px;height:26px;" title="${t(loc, "findPrevTitle")}">${icons.arrowUp(13)}</button>
                <button class="yz-icon-btn" id="find-next" style="width:26px;height:26px;" title="${t(loc, "findNextTitle")}">${icons.arrowDown(13)}</button>
                <button class="yz-icon-btn" id="find-toggle-replace" style="width:26px;height:26px;" title="${t(loc, "findToggleReplaceTitle")}">${icons.replace(13)}</button>
                <button class="yz-icon-btn" id="find-close" style="width:26px;height:26px;" title="${t(loc, "closeEscTitle")}">${icons.x(13)}</button>
              </div>
              <div class="yz-find-row hidden" id="replace-row">
                <input type="text" class="yz-input" id="replace-input" placeholder="${t(loc, "replacePlaceholder")}" />
                <button class="yz-btn yz-btn-sm" id="replace-one">${t(loc, "replaceOneBtn")}</button>
                <button class="yz-btn yz-btn-sm yz-btn-accent" id="replace-all">${t(loc, "replaceAllBtn")}</button>
                <button class="yz-btn yz-btn-sm" id="find-extract" title="${t(loc, "extractTitle")}">${t(loc, "extractBtn")}</button>
                <button class="yz-btn yz-btn-sm yz-btn-ghost" id="find-clear-hl" title="${t(loc, "clearHlTitle")}">${t(loc, "clearHlBtn")}</button>
              </div>
            </div>

            <div class="yz-panes">
              <div class="yz-pane">
                <div class="yz-ruler-line" id="ruler-line"></div>
                <div class="yz-editor-mount" id="primary-mount"></div>
              </div>
              <div class="yz-pane yz-pane-split hidden" id="secondary-pane">
                <div class="yz-pane-header">
                  <span id="secondary-title">${t(loc, "splitPaneDefault")}</span>
                  <div class="yz-row">
                    <select class="yz-select" id="secondary-tab-select" style="height:22px;font-size:11px;"></select>
                    <button class="yz-icon-btn" data-cmd="toggleSplit" style="width:22px;height:22px;" title="${t(loc, "closeTitle")}">${icons.x(12)}</button>
                  </div>
                </div>
                <div class="yz-editor-mount" id="secondary-mount"></div>
              </div>
            </div>
          </section>
        </main>

        <footer class="yz-statusbar">
          <div class="yz-status-group" id="status-left"></div>
          <div class="yz-status-group" id="status-right"></div>
        </footer>
      </div>

      <div id="modal-host"></div>
      <div class="yz-toast-wrap" id="toast-wrap"></div>
      <input type="file" id="hidden-file-input" class="hidden" multiple />
    `;

    this.rootEl = app;
    this.tabsListEl = document.getElementById("tabs-list")!;
    this.sidebarEl = document.getElementById("sidebar")!;
    this.sidebarResizerEl = document.getElementById("sidebar-resizer")!;
    this.sidebarTitleEl = document.getElementById("sidebar-title")!;
    this.sidebarBodyEl = document.getElementById("sidebar-body")!;
    this.extBannerEl = document.getElementById("ext-banner")!;
    this.findbarEl = document.getElementById("findbar")!;
    this.primaryMountEl = document.getElementById("primary-mount")!;
    this.secondaryPaneEl = document.getElementById("secondary-pane")!;
    this.secondaryMountEl = document.getElementById("secondary-mount")!;
    this.secondaryTitleEl = document.getElementById("secondary-title")!;
    this.rulerEl = document.getElementById("ruler-line")!;
    this.statusLeftEl = document.getElementById("status-left")!;
    this.statusRightEl = document.getElementById("status-right")!;
    this.modalHostEl = document.getElementById("modal-host")!;
    this.toastWrapEl = document.getElementById("toast-wrap")!;
    this.hiddenFileInput = document.getElementById("hidden-file-input") as HTMLInputElement;

    this.bindUiEvents();
    document.getElementById("yz-shell")?.classList.toggle("focus-mode", this.focusMode);
    document.getElementById("btn-focus-exit")?.classList.toggle("hidden", !this.focusMode);
  }

  private bindUiEvents(): void {
    if (!this.globalUiEventsBound) {
      this.globalUiEventsBound = true;
      this.rootEl.addEventListener("click", (e) => {
        const target = (e.target as HTMLElement).closest<HTMLElement>("[data-cmd]");
        if (target) {
          const cmd = target.dataset.cmd!;
          void this.executeCommand(cmd);
          return;
        }
        const sideBtn = (e.target as HTMLElement).closest<HTMLElement>("[data-side]");
        if (sideBtn) {
          const mode = sideBtn.dataset.side as Exclude<SidebarMode, "none">;
          this.sidebarMode = mode;
          this.lastSidebarMode = mode;
          this.renderSidebar();
          this.updateToolbarStates();
        }
      });

      window.addEventListener("mousemove", (e) => {
        if (!this.resizingSidebar) return;
        const nextWidth = Math.max(210, Math.min(560, e.clientX));
        this.settings.sidebarWidth = nextWidth;
        this.applySidebarWidth();
      });
      window.addEventListener("mouseup", () => {
        if (!this.resizingSidebar) return;
        this.resizingSidebar = false;
        this.sidebarResizerEl.classList.remove("dragging");
        document.body.style.cursor = "";
        this.saveSettings();
      });

      // 右クリックメニュー外クリックで閉じる
      window.addEventListener("click", () => this.closeContextMenu());
    }

    document.getElementById("btn-toggle-sidebar")!.addEventListener("click", () => {
      if (this.sidebarMode === "none") {
        this.sidebarMode = this.lastSidebarMode;
      } else {
        this.sidebarMode = "none";
      }
      this.renderSidebar();
      this.updateToolbarStates();
    });

    document.getElementById("btn-tools-menu")!.addEventListener("click", (e) => {
      e.stopPropagation();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      this.showToolsPopover(rect.right, rect.bottom + 6);
    });

    document.getElementById("sidebar-close")!.addEventListener("click", () => {
      this.sidebarMode = "none";
      this.renderSidebar();
      this.updateToolbarStates();
    });

    // サイドバー幅のドラッグリサイズ
    this.sidebarResizerEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.resizingSidebar = true;
      this.sidebarResizerEl.classList.add("dragging");
      document.body.style.cursor = "col-resize";
    });

    // 外部変更通知バナー
    document.getElementById("ext-reload-btn")!.addEventListener("click", () => {
      const tab = this.getActiveTab();
      if (tab) void this.reloadTabFromDisk(tab, false);
    });
    document.getElementById("ext-ignore-btn")!.addEventListener("click", () => {
      const tab = this.getActiveTab();
      if (tab) {
        tab.externalModified = false;
        this.updateExternalBanner();
      }
    });

    // フローティング検索・置換カード
    const findQuery = document.getElementById("find-query") as HTMLInputElement;
    const findRegexBtn = document.getElementById("find-regex-btn")!;
    const findCaseBtn = document.getElementById("find-case-btn")!;
    const replaceInput = document.getElementById("replace-input") as HTMLInputElement;
    const findCount = document.getElementById("find-count")!;

    const syncHighlight = () => {
      if (!this.mainEditor) return;
      if (findQuery.value) {
        this.mainEditor.setSearchHighlight({
          query: findQuery.value,
          isRegex: this.findRegexOn,
          caseSensitive: this.findCaseOn,
        });
      } else {
        this.mainEditor.setSearchHighlight(null);
        findCount.textContent = "";
      }
    };

    const runFind = (direction: "next" | "prev") => {
      if (!this.mainEditor) return;
      syncHighlight();
      const res = this.mainEditor.findMatch(findQuery.value, {
        isRegex: this.findRegexOn,
        caseSensitive: this.findCaseOn,
        direction,
      });
      findCount.textContent = findQuery.value ? `${res.current} / ${res.total}` : "";
      findCount.classList.toggle("no-matches", Boolean(findQuery.value) && res.total === 0);
    };

    findQuery.addEventListener("input", syncHighlight);
    findRegexBtn.addEventListener("click", () => {
      this.findRegexOn = !this.findRegexOn;
      findRegexBtn.classList.toggle("active", this.findRegexOn);
      syncHighlight();
    });
    findCaseBtn.addEventListener("click", () => {
      this.findCaseOn = !this.findCaseOn;
      findCaseBtn.classList.toggle("active", this.findCaseOn);
      syncHighlight();
    });
    document.getElementById("find-toggle-replace")!.addEventListener("click", () => {
      this.openFindBar(!this.replaceVisible);
    });

    findQuery.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runFind(e.shiftKey ? "prev" : "next");
      } else if (e.key === "Escape") {
        this.closeFindBar();
      }
    });
    document.getElementById("find-next")!.addEventListener("click", () => runFind("next"));
    document.getElementById("find-prev")!.addEventListener("click", () => runFind("prev"));
    document.getElementById("find-clear-hl")!.addEventListener("click", () => {
      findQuery.value = "";
      findCount.textContent = "";
      this.mainEditor?.setSearchHighlight(null);
      this.toast("検索ハイライトを解除しました");
    });
    document.getElementById("find-extract")!.addEventListener("click", async () => {
      if (!this.mainEditor || !findQuery.value) return;
      const matched = this.mainEditor.extractMatchingLines(findQuery.value, {
        isRegex: this.findRegexOn,
        caseSensitive: this.findCaseOn,
      });
      if (matched.length === 0) {
        this.toast("一致する行がありませんでした");
        return;
      }
      await this.createTabWithText(`検索抽出_${this.getActiveTab()?.title ?? "result.txt"}`, matched.join("\n"));
      this.toast(`一致した ${matched.length.toLocaleString()} 行を新タブへ抽出しました`);
    });
    document.getElementById("find-close")!.addEventListener("click", () => this.closeFindBar());

    document.getElementById("replace-one")!.addEventListener("click", () => {
      if (!this.mainEditor) return;
      this.mainEditor.replaceCurrent(findQuery.value, replaceInput.value, {
        isRegex: this.findRegexOn,
        caseSensitive: this.findCaseOn,
      });
    });

    document.getElementById("replace-all")!.addEventListener("click", () => {
      if (!this.mainEditor) return;
      const count = this.mainEditor.replaceAll(findQuery.value, replaceInput.value, {
        isRegex: this.findRegexOn,
        caseSensitive: this.findCaseOn,
      });
      if (count > 0) {
        this.macroEngine.record({
          type: "replaceAll",
          query: findQuery.value,
          replacement: replaceInput.value,
          isRegex: this.findRegexOn,
          caseSensitive: this.findCaseOn,
        });
      }
      this.toast(`${count.toLocaleString()} 件を置換しました`);
    });

    // 分割ペインのタブ切替
    document.getElementById("secondary-tab-select")!.addEventListener("change", (e) => {
      this.secondaryTabId = (e.target as HTMLSelectElement).value;
      this.mountSecondaryPane();
    });

    // ブラウザ用ファイル選択フォールバック
    this.hiddenFileInput.addEventListener("change", async () => {
      const files = this.hiddenFileInput.files;
      if (!files) return;
      for (const file of Array.from(files)) {
        await this.openBrowserFile(file);
      }
      this.hiddenFileInput.value = "";
    });
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener("keydown", (e) => {
      // キーバインド設定モーダルでキー入力待ちのときは横取りしない
      if (document.body.dataset.capturingKey === "1") return;

      if (e.key === "Escape") {
        if (this.modalHostEl.innerHTML) {
          this.closeModal();
        } else if (this.findVisible) {
          this.closeFindBar();
        } else if (this.focusMode) {
          this.toggleFocusMode();
        }
        return;
      }

      // WebView2 のうっかりページリロード暴発（F5 / Ctrl+R）を確実にブロック
      if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r")) {
        e.preventDefault();
      }

      const matchedCmd = this.keymap.matchEvent(e);
      if (matchedCmd) {
        e.preventDefault();
        void this.executeCommand(matchedCmd);
      }
    });
  }

  private bindDragAndDrop(): void {
    // Tauri v2 ネイティブ D&D（実パス取得で Shift_JIS 自動判別・上書き保存・巨大ファイル Rope モードに完全対応）
    if (isTauriRuntime()) {
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          if (event.payload.type === "drop") {
            for (const filePath of event.payload.paths) {
              void this.openNativePath(filePath);
            }
          }
        })
        .catch(() => {
          // フォールバックへ委譲
        });
    }

    window.addEventListener("dragover", (e) => {
      e.preventDefault();
    });
    window.addEventListener("drop", async (e) => {
      e.preventDefault();
      // Tauri 環境ではネイティブ D&D が処理するためブラウザ D&D は非 Tauri 時のみ
      if (isTauriRuntime()) return;
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      for (const file of Array.from(files)) {
        await this.openBrowserFile(file);
      }
    });
  }

  private bindCloseProtection(): void {
    const hasDirty = () => this.tabs.some((t) => t.dirty);

    if (isTauriRuntime()) {
      void getCurrentWindow()
        .onCloseRequested((event) => {
          this.saveSessionNow();
          if (hasDirty()) {
            const ok = confirm("未保存の変更があるタブが残っています。保存せずに終了しますか？");
            if (!ok) {
              event.preventDefault();
            }
          }
        })
        .catch(() => {});
    }

    window.addEventListener("beforeunload", (e) => {
      this.saveSessionNow();
      if (hasDirty()) {
        e.preventDefault();
      }
    });
  }

  private async executeCommand(cmd: string): Promise<void> {
    switch (cmd) {
      case "newTab":
        await this.createNewTab();
        break;
      case "openFile":
        await this.openFileFlow();
        break;
      case "openRecentFiles":
        this.openRecentFilesModal();
        break;
      case "toggleMdPreview":
        this.toggleMdPreview();
        break;
      case "toggleTail":
        this.toggleTailMode();
        break;
      case "openFontModal":
        this.openFontModal();
        break;
      case "jsonFormat":
        this.runJsonTool("format");
        break;
      case "jsonMinify":
        this.runJsonTool("minify");
        break;
      case "jsonValidate":
        this.runJsonTool("validate");
        break;
      case "saveFile":
        await this.saveActiveTab(false);
        break;
      case "saveAs":
        await this.saveActiveTab(true);
        break;
      case "closeTab":
        if (this.activeTabId) await this.closeTab(this.activeTabId);
        break;
      case "toggleFind":
        this.openFindBar(false);
        break;
      case "toggleReplace":
        this.openFindBar(true);
        break;
      case "openGrep":
        this.sidebarMode = "grep";
        this.renderSidebar();
        break;
      case "openDiff":
        await this.openDiffModal();
        break;
      case "openHex":
        await this.openHexModal();
        break;
      case "openCsvView":
        this.openCsvModal();
        break;
      case "openKeybindings":
        this.openKeybindingsModal();
        break;
      case "toggleBookmark": {
        const tab = this.getActiveTab();
        if (tab) this.toggleBookmarkAtLine(tab.cursorLine);
        break;
      }
      case "nextBookmark":
        this.jumpBookmark("next");
        break;
      case "prevBookmark":
        this.jumpBookmark("prev");
        break;
      case "pasteRectangular":
        await this.pasteRectangularFromClipboard();
        break;
      case "alignCsv":
        if (this.mainEditor) {
          this.mainEditor.alignCsvInEditor();
          this.toast("CSV / TSV を全角幅対応で縦列揃えしました");
        }
        break;
      case "gotoLine":
        this.openGotoLineModal();
        break;
      case "toggleInvisibles":
        this.settings.showInvisibles = !this.settings.showInvisibles;
        this.saveSettings();
        this.applyEditorSettingsToAll();
        this.updateToolbarStates();
        this.toast(this.settings.showInvisibles ? "不可視文字を表示しました" : "不可視文字を非表示にしました");
        break;
      case "toggleWrap":
        this.toggleWrap();
        break;
      case "toggleFocusMode":
        this.toggleFocusMode();
        break;
      case "toggleSplit":
        this.toggleSplitPane();
        break;
      case "toggleMacroRec": {
        const rec = this.macroEngine.toggleRecording();
        this.toast(rec ? "マクロ記録を開始しました" : `マクロ記録を停止しました（${this.macroEngine.getSteps().length} ステップ）`);
        break;
      }
      case "fontInc":
        this.settings.fontSize = Math.min(28, this.settings.fontSize + 1);
        this.saveSettings();
        this.applyEditorSettingsToAll();
        break;
      case "fontDec":
        this.settings.fontSize = Math.max(10, this.settings.fontSize - 1);
        this.saveSettings();
        this.applyEditorSettingsToAll();
        break;
      case "cycleTheme": {
        const order: EditorTheme[] = ["midnight", "porcelain", "obsidian"];
        const next = order[(order.indexOf(this.settings.theme) + 1) % order.length];
        this.settings.theme = next;
        this.saveSettings();
        this.applyTheme(next);
        this.updateToolbarStates();
        const names: Record<EditorTheme, string> = {
          midnight: "Midnight Dark",
          porcelain: "Porcelain Light",
          obsidian: "Obsidian High Contrast",
        };
        this.toast(`テーマを「${names[next]}」に切り替えました`);
        break;
      }
      case "openCommandPalette":
        this.openCommandPalette();
        break;
      case "openUiLanguage":
        this.openLanguageUiModal();
        break;
    }
  }

  private toggleWrap(): void {
    const order: WrapMode[] = ["window", "column", "none"];
    const next = order[(order.indexOf(this.settings.wrapMode) + 1) % order.length];
    this.setWrapMode(next);
  }

  private setWrapMode(mode: WrapMode): void {
    this.settings.wrapMode = mode;
    this.settings.wordWrap = mode !== "none";
    this.saveSettings();
    this.applyEditorSettingsToAll();
    this.updateToolbarStates();
    this.renderStatusBar();
    const label =
      mode === "window"
        ? "ウィンドウ幅に合わせて折り返し"
        : mode === "column"
        ? `指定桁数（${this.settings.rulerColumn} 桁）で折り返し`
        : "折り返しなし（横スクロール）";
    this.toast(`折り返し設定: ${label}`);
  }

  private updateToolbarStates(): void {
    document.getElementById("btn-toggle-sidebar")?.classList.toggle("active", this.sidebarMode !== "none");
    document.getElementById("btn-find")?.classList.toggle("active", this.findVisible);
    document.getElementById("btn-invisibles")?.classList.toggle("active", this.settings.showInvisibles);

    const loc = this.getLocale();
    const wrapBtn = document.getElementById("btn-wrap");
    if (wrapBtn) {
      wrapBtn.classList.toggle("active", this.settings.wrapMode !== "none");
      wrapBtn.title =
        loc === "ja"
          ? this.settings.wrapMode === "window"
            ? "折り返し: ウィンドウ幅 (クリックで切替)"
            : this.settings.wrapMode === "column"
            ? `折り返し: ${this.settings.rulerColumn}桁 (クリックで切替)`
            : "折り返し: なし (クリックで切替)"
          : this.settings.wrapMode === "window"
          ? "Word Wrap: Window (Click to cycle)"
          : this.settings.wrapMode === "column"
          ? `Word Wrap: ${this.settings.rulerColumn} cols (Click to cycle)`
          : "Word Wrap: Off (Click to cycle)";
    }

    document.getElementById("btn-split")?.classList.toggle("active", this.splitEnabled && !this.mdPreviewEnabled);
    document.getElementById("btn-md-preview")?.classList.toggle("active", this.mdPreviewEnabled);

    const themeBtn = document.getElementById("btn-theme");
    if (themeBtn) {
      themeBtn.innerHTML =
        this.settings.theme === "porcelain"
          ? icons.sun(15)
          : this.settings.theme === "obsidian"
          ? icons.contrast(15)
          : icons.moon(15);
      const names: Record<EditorTheme, string> = {
        midnight: "Midnight Dark",
        porcelain: "Porcelain Light",
        obsidian: "Obsidian High Contrast",
      };
      themeBtn.title =
        loc === "ja"
          ? `テーマ: ${names[this.settings.theme]}（クリックで切替）`
          : `Theme: ${names[this.settings.theme]} (Click to cycle)`;
    }

    const activeTab = this.getActiveTab();
    const spotlightTitle = document.getElementById("spotlight-title");
    if (spotlightTitle) {
      spotlightTitle.textContent = activeTab
        ? `${activeTab.dirty ? "● " : ""}${activeTab.title}`
        : "Nagi";
    }
    this.syncWindowTitle();

    const toolsBtn = document.getElementById("btn-tools-menu");
    if (toolsBtn) {
      toolsBtn.classList.toggle("active", this.macroEngine.isRecording() || Boolean(activeTab?.tailEnabled));
    }

    this.updateRulerPosition();
  }

  private syncWindowTitle(): void {
    const tab = this.getActiveTab();
    const title = tab ? `${tab.dirty ? "● " : ""}${tab.title} — Nagi Editor` : "Nagi Editor";
    document.title = title;
    if (isTauriRuntime()) {
      void getCurrentWindow().setTitle(title).catch(() => {});
    }
  }

  private toggleFocusMode(): void {
    this.focusMode = !this.focusMode;
    document.getElementById("yz-shell")?.classList.toggle("focus-mode", this.focusMode);
    document.getElementById("btn-focus-exit")?.classList.toggle("hidden", !this.focusMode);
    const loc = this.getLocale();
    this.toast(
      loc === "ja"
        ? this.focusMode
          ? "集中モードを ON にしました（Esc / F11 で終了）"
          : "集中モードを終了しました"
        : this.focusMode
        ? "Focus Mode ON (Press Esc or F11 to exit)"
        : "Exited Focus Mode"
    );
  }

  private updateRulerPosition(): void {
    const tab = this.getActiveTab();
    if (!this.settings.showRuler || this.settings.wrapMode === "window" || tab?.isLargeFile) {
      this.rulerEl.classList.add("hidden");
      return;
    }
    this.rulerEl.classList.remove("hidden");
    // ブックマーク＋行番号ガター幅およそ 76px + 等幅フォント幅の概算
    const charWidth = this.settings.fontSize * 0.6;
    this.rulerEl.style.left = `${Math.round(76 + this.settings.rulerColumn * charWidth)}px`;
  }

  // ==================== タブ管理 & マウント ====================

  private async createNewTab(): Promise<void> {
    const loc = this.getLocale();
    const bufId = await backend.createEmptyBuffer();
    const num = this.tabSeq++;
    const tab: DocumentTab = {
      id: `tab-${num}`,
      bufferId: bufId,
      title: `${t(loc, "untitledPrefix")}-${num}.txt`,
      path: null,
      content: "",
      savedContent: "",
      encoding: "UTF-8",
      lineEnding: "CRLF",
      language: "plaintext",
      dirty: false,
      isLargeFile: false,
      totalLines: 1,
      totalChars: 0,
      sizeBytes: 0,
      hadDecodeErrors: false,
      cursorLine: 1,
      cursorCol: 1,
      selectionChars: 0,
      selectionLines: 0,
      scrollTop: 0,
      bookmarks: [],
      fileMtimeMs: 0,
      externalModified: false,
      tailEnabled: false,
    };
    this.tabs.push(tab);
    this.switchTab(tab.id);
    this.scheduleSessionSave();
  }

  private switchTab(tabId: string): void {
    const prev = this.getActiveTab();
    if (prev && this.mainEditor && !prev.isLargeFile) {
      prev.content = this.mainEditor.getContent();
      prev.scrollTop = this.mainEditor.getScrollTop();
    }
    this.activeTabId = tabId;
    this.mountActiveTab();
    this.renderTabs();
    this.renderStatusBar();
    this.updateToolbarStates();
    this.updateExternalBanner();
    if (this.mdPreviewEnabled) this.refreshMdPreview();
    if (this.sidebarMode === "outline") {
      void this.refreshOutline();
    } else if (this.sidebarMode === "bookmarks") {
      this.renderBookmarksSidebar();
    }
    this.scheduleSessionSave();
  }

  private async closeTab(tabId: string): Promise<void> {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const tab = this.tabs[idx];
    if (tab.dirty && !confirm(`「${tab.title}」は未保存の変更があります。閉じますか？`)) {
      return;
    }
    await backend.closeBuffer(tab.bufferId);
    this.tabs.splice(idx, 1);

    if (this.secondaryTabId === tabId) {
      this.secondaryTabId = this.tabs[0]?.id ?? null;
      if (this.splitEnabled) this.mountSecondaryPane();
    }

    if (this.tabs.length === 0) {
      await this.createNewTab();
      return;
    }

    if (this.activeTabId === tabId) {
      const next = this.tabs[Math.max(0, idx - 1)];
      this.activeTabId = next.id;
      this.mountActiveTab();
    }
    this.renderTabs();
    this.renderStatusBar();
  }

  private mountActiveTab(): void {
    const tab = this.getActiveTab();
    if (!tab) return;

    if (this.largeViewer) {
      this.largeViewer.destroy();
      this.largeViewer = null;
    }

    if (tab.isLargeFile) {
      if (this.mainEditor) {
        this.mainEditor.destroy();
        this.mainEditor = null;
      }
      this.largeViewer = new LargeFileViewer(this.primaryMountEl, {
        bufferId: tab.bufferId,
        totalLines: tab.totalLines,
        showInvisibles: this.settings.showInvisibles,
        lineEnding: tab.lineEnding,
        locale: this.getLocale(),
        onLineEdited: (_lineIdx, newTotalChars) => {
          tab.dirty = true;
          tab.totalChars = newTotalChars;
          this.renderTabs();
          this.renderStatusBar();
        },
        onCursorMove: (line) => {
          tab.cursorLine = line;
          tab.cursorCol = 1;
          this.renderStatusBar();
        },
      });
      return;
    }

    if (!this.mainEditor) {
      this.primaryMountEl.innerHTML = "";
      this.mainEditor = new NagiCodeEditor(
        this.primaryMountEl,
        tab.content,
        tab.language,
        tab.lineEnding,
        this.settings,
        {
          onDocChange: (newContent, inserted) => {
            const cur = this.getActiveTab();
            if (!cur || cur.isLargeFile) return;
            cur.content = newContent;
            cur.dirty = cur.content !== cur.savedContent;
            cur.sizeBytes = new TextEncoder().encode(newContent).length;
            if (inserted) {
              this.macroEngine.record({ type: "insert", text: inserted });
            }
            this.renderTabs();
            this.updateToolbarStates();
            this.scheduleOutlineRefresh();
            if (this.mdPreviewEnabled) this.refreshMdPreview();
            this.scheduleSessionSave();
          },
          onCursorChange: (info) => {
            const cur = this.getActiveTab();
            if (!cur || cur.isLargeFile) return;
            cur.cursorLine = info.line;
            cur.cursorCol = info.col;
            cur.selectionChars = info.selectionChars;
            cur.selectionLines = info.selectionLines;
            cur.totalLines = info.totalLines;
            cur.totalChars = info.totalChars;
            this.renderStatusBar();
          },
          onToggleBookmark: (lineNum) => {
            this.toggleBookmarkAtLine(lineNum);
          },
        }
      );
      this.mainEditor.setBookmarks(tab.bookmarks);
    } else {
      this.mainEditor.setDocument(tab.content, tab.language, tab.lineEnding, this.settings, tab.bookmarks);
      this.mainEditor.setScrollTop(tab.scrollTop);
    }
    this.mainEditor.focus();
  }

  private applyEditorSettingsToAll(): void {
    const tab = this.getActiveTab();
    if (tab && this.mainEditor && !tab.isLargeFile) {
      this.mainEditor.applySettings(this.settings, tab.language, tab.lineEnding);
    }
    if (tab && this.largeViewer && tab.isLargeFile) {
      this.largeViewer.setShowInvisibles(this.settings.showInvisibles, tab.lineEnding);
    }
    if (this.splitEnabled && this.splitEditor && this.secondaryTabId) {
      const sec = this.tabs.find((t) => t.id === this.secondaryTabId);
      if (sec) this.splitEditor.applySettings(this.settings, sec.language, sec.lineEnding);
    }
    this.updateRulerPosition();
  }

  private renderTabs(): void {
    const frag = document.createDocumentFragment();
    for (const tab of this.tabs) {
      const el = document.createElement("div");
      el.className = "yz-tab" + (tab.id === this.activeTabId ? " active" : "");
      el.draggable = true;
      el.title = tab.path ?? tab.title;

      const titleSpan = document.createElement("span");
      titleSpan.className = "yz-tab-title";
      titleSpan.textContent = tab.title;
      el.appendChild(titleSpan);

      if (tab.isLargeFile) {
        const badge = document.createElement("span");
        badge.className = "yz-tab-badge";
        badge.textContent = "MMAP";
        el.appendChild(badge);
      }

      if (tab.dirty) {
        const dot = document.createElement("span");
        dot.className = "yz-tab-dirty";
        dot.title = this.getLocale() === "ja" ? "未保存の変更あり" : "Unsaved changes";
        el.appendChild(dot);
      }

      const closeBtn = document.createElement("button");
      closeBtn.className = "yz-tab-close";
      closeBtn.innerHTML = icons.x(11);
      closeBtn.title = this.getLocale() === "ja" ? "タブを閉じる (Ctrl+W)" : "Close Tab (Ctrl+W)";
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.closeTab(tab.id);
      });
      el.appendChild(closeBtn);

      el.addEventListener("click", () => {
        if (tab.id !== this.activeTabId) this.switchTab(tab.id);
      });

      // タブ右クリックでネイティブ調コンテキストメニューを表示
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        this.showTabContextMenu(tab, e.clientX, e.clientY);
      });

      // ドラッグ＆ドロップでタブ順序の並べ替え
      el.addEventListener("dragstart", (e) => {
        e.dataTransfer?.setData("text/plain", tab.id);
      });
      el.addEventListener("dragover", (e) => e.preventDefault());
      el.addEventListener("drop", (e) => {
        e.preventDefault();
        const draggedId = e.dataTransfer?.getData("text/plain");
        if (!draggedId || draggedId === tab.id) return;
        const fromIdx = this.tabs.findIndex((t) => t.id === draggedId);
        const toIdx = this.tabs.findIndex((t) => t.id === tab.id);
        if (fromIdx === -1 || toIdx === -1) return;
        const [moved] = this.tabs.splice(fromIdx, 1);
        this.tabs.splice(toIdx, 0, moved);
        this.renderTabs();
      });

      frag.appendChild(el);
    }
    this.tabsListEl.innerHTML = "";
    this.tabsListEl.appendChild(frag);
    this.refreshSecondaryTabSelect();
  }

  // ==================== 2ペイン画面分割 ====================

  private toggleSplitPane(): void {
    if (this.mdPreviewEnabled) {
      this.mdPreviewEnabled = false;
      this.splitEnabled = false;
    }
    this.splitEnabled = !this.splitEnabled;
    this.secondaryPaneEl.classList.toggle("hidden", !this.splitEnabled);
    const sel = document.getElementById("secondary-tab-select");
    sel?.classList.remove("hidden");
    if (this.splitEnabled) {
      if (!this.secondaryTabId || !this.tabs.some((t) => t.id === this.secondaryTabId)) {
        const other = this.tabs.find((t) => t.id !== this.activeTabId) ?? this.tabs[0];
        this.secondaryTabId = other?.id ?? null;
      }
      this.refreshSecondaryTabSelect();
      this.mountSecondaryPane();
    } else if (this.splitEditor) {
      this.splitEditor.destroy();
      this.splitEditor = null;
    }
    this.updateToolbarStates();
  }

  private refreshSecondaryTabSelect(): void {
    const sel = document.getElementById("secondary-tab-select") as HTMLSelectElement | null;
    if (!sel) return;
    sel.innerHTML = this.tabs
      .filter((t) => !t.isLargeFile)
      .map(
        (t) =>
          `<option value="${escapeHtml(t.id)}" ${t.id === this.secondaryTabId ? "selected" : ""}>${escapeHtml(t.title)}</option>`
      )
      .join("");
  }

  private mountSecondaryPane(): void {
    const secTab = this.tabs.find((t) => t.id === this.secondaryTabId);
    if (!secTab || secTab.isLargeFile) return;
    this.secondaryTitleEl.textContent = `分割表示: ${secTab.title}`;

    if (!this.splitEditor) {
      this.secondaryMountEl.innerHTML = "";
      this.splitEditor = new NagiCodeEditor(
        this.secondaryMountEl,
        secTab.content,
        secTab.language,
        secTab.lineEnding,
        this.settings,
        {
          onDocChange: (newContent) => {
            secTab.content = newContent;
            secTab.dirty = secTab.content !== secTab.savedContent;
            this.renderTabs();
          },
          onCursorChange: () => {},
        }
      );
    } else {
      this.splitEditor.setDocument(secTab.content, secTab.language, secTab.lineEnding, this.settings);
    }
  }

  // ==================== ファイル入出力 ====================

  private async openFileFlow(): Promise<void> {
    if (isTauriRuntime()) {
      const path = await backend.pickOpenFilePath();
      if (!path) return;
      await this.openNativePath(path);
    } else {
      this.hiddenFileInput.click();
    }
  }

  private async openNativePath(path: string, forcedEncoding?: TextEncoding, jumpLine?: number): Promise<void> {
    try {
      const existing = !forcedEncoding ? this.tabs.find((t) => t.path === path) : undefined;
      if (existing) {
        this.switchTab(existing.id);
        if (jumpLine) this.jumpToLine(jumpLine);
        return;
      }

      const t0 = performance.now();
      const res = await backend.openFile(path, forcedEncoding);
      const stamp = await backend.getFileStamp(path);
      const elapsed = Math.round(performance.now() - t0);

      const tab: DocumentTab = {
        id: `tab-${this.tabSeq++}`,
        bufferId: res.bufferId,
        title: res.fileName,
        path: res.path,
        content: res.content ?? "",
        savedContent: res.content ?? "",
        encoding: res.encoding,
        lineEnding: res.lineEnding,
        language: detectLanguageFromFileName(res.fileName),
        dirty: false,
        isLargeFile: res.isLargeFile,
        totalLines: res.totalLines,
        totalChars: res.totalChars,
        sizeBytes: res.sizeBytes,
        hadDecodeErrors: res.hadDecodeErrors,
        cursorLine: 1,
        cursorCol: 1,
        selectionChars: 0,
        selectionLines: 0,
        scrollTop: 0,
        bookmarks: [],
        fileMtimeMs: stamp.modifiedMs,
        externalModified: false,
        tailEnabled: false,
      };
      this.tabs.push(tab);
      this.recordRecentFile(res.path);
      this.switchTab(tab.id);
      if (jumpLine) this.jumpToLine(jumpLine);

      this.toast(
        `${res.fileName} を開きました (${res.encoding} / ${res.lineEnding} / ${formatBytes(res.sizeBytes)} / ${elapsed}ms)`
      );
    } catch (err) {
      this.toast(`ファイルを開けませんでした: ${String(err)}`);
    }
  }

  private async openBrowserFile(file: File): Promise<void> {
    const raw = await file.text();
    const bufId = await backend.createEmptyBuffer();
    const eol: LineEnding = raw.includes("\r\n") ? "CRLF" : raw.includes("\r") ? "CR" : "LF";
    const normalized = raw.replace(/\r\n|\r/g, "\n");
    const tab: DocumentTab = {
      id: `tab-${this.tabSeq++}`,
      bufferId: bufId,
      title: file.name,
      path: null,
      content: normalized,
      savedContent: normalized,
      encoding: "UTF-8",
      lineEnding: eol,
      language: detectLanguageFromFileName(file.name),
      dirty: false,
      isLargeFile: false,
      totalLines: normalized.split("\n").length,
      totalChars: normalized.length,
      sizeBytes: file.size,
      hadDecodeErrors: false,
      cursorLine: 1,
      cursorCol: 1,
      selectionChars: 0,
      selectionLines: 0,
      scrollTop: 0,
      bookmarks: [],
      fileMtimeMs: 0,
      externalModified: false,
      tailEnabled: false,
    };
    this.tabs.push(tab);
    this.switchTab(tab.id);
    this.toast(`${file.name} を読み込みました (${formatBytes(file.size)})`);
  }

  private async saveActiveTab(saveAs: boolean): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) return;

    let targetPath = tab.path;
    if (saveAs || !targetPath) {
      if (isTauriRuntime()) {
        const picked = await backend.pickSaveFilePath(tab.title);
        if (!picked) return;
        targetPath = picked;
      } else {
        targetPath = tab.title;
      }
    }

    try {
      const contentToSend = tab.isLargeFile ? null : tab.content;
      const written = await backend.saveFile(
        tab.bufferId,
        targetPath,
        contentToSend,
        tab.encoding,
        tab.lineEnding
      );
      tab.path = isTauriRuntime() ? targetPath : tab.path;
      tab.title = targetPath.split(/[\\/]/).pop() || tab.title;
      tab.language = detectLanguageFromFileName(tab.title);
      tab.savedContent = tab.content;
      tab.dirty = false;
      tab.sizeBytes = written;
      tab.externalModified = false;
      if (tab.path) {
        const stamp = await backend.getFileStamp(tab.path);
        tab.fileMtimeMs = stamp.modifiedMs;
        this.recordRecentFile(tab.path);
      }
      this.updateExternalBanner();
      this.renderTabs();
      this.renderStatusBar();
      this.scheduleSessionSave();
      this.toast(`保存しました: ${tab.title} (${tab.encoding} / ${tab.lineEnding} / ${formatBytes(written)})`);
    } catch (err) {
      this.toast(`保存エラー: ${String(err)}`);
    }
  }

  // ==================== 検索・置換バー ====================

  private openFindBar(withReplace: boolean): void {
    this.findVisible = true;
    this.replaceVisible = withReplace;
    this.findbarEl.classList.remove("hidden");
    document.getElementById("replace-row")?.classList.toggle("hidden", !withReplace);
    document.getElementById("find-toggle-replace")?.classList.toggle("active", withReplace);
    this.updateToolbarStates();
    const findInput = document.getElementById("find-query") as HTMLInputElement;
    const replaceInput = document.getElementById("replace-input") as HTMLInputElement;
    if (withReplace && findInput.value) {
      replaceInput.focus();
      replaceInput.select();
    } else {
      findInput.focus();
      findInput.select();
    }
  }

  private closeFindBar(): void {
    this.findVisible = false;
    this.findbarEl.classList.add("hidden");
    this.updateToolbarStates();
    this.mainEditor?.focus();
  }

  // ==================== サイドバー（Grep / アウトライン / マクロ / 整形） ====================

  private renderSidebar(): void {
    const loc = this.getLocale();
    document.querySelectorAll<HTMLElement>(".yz-side-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.side === this.sidebarMode);
    });

    if (this.sidebarMode === "none") {
      this.sidebarEl.classList.add("hidden");
      this.sidebarResizerEl.classList.add("hidden");
      return;
    }
    this.lastSidebarMode = this.sidebarMode;
    this.sidebarEl.classList.remove("hidden");
    this.sidebarResizerEl.classList.remove("hidden");

    switch (this.sidebarMode) {
      case "files":
        this.sidebarTitleEl.textContent = t(loc, "sbTitleFiles");
        void this.renderFilesSidebar();
        break;
      case "grep":
        this.sidebarTitleEl.textContent = t(loc, "sbTitleGrep");
        this.renderGrepSidebar();
        break;
      case "outline":
        this.sidebarTitleEl.textContent = t(loc, "sbTitleOutline");
        void this.refreshOutline();
        break;
      case "bookmarks":
        this.sidebarTitleEl.textContent = t(loc, "sbTitleBookmarks");
        this.renderBookmarksSidebar();
        break;
      case "macro":
        this.sidebarTitleEl.textContent = t(loc, "sbTitleMacro");
        this.renderMacroSidebar();
        break;
      case "tools":
        this.sidebarTitleEl.textContent = t(loc, "sbTitleTools");
        this.renderToolsSidebar();
        break;
    }
  }

  private renderGrepSidebar(): void {
    const loc = this.getLocale();
    this.sidebarBodyEl.innerHTML = `
      <div class="yz-field">
        <label>${t(loc, "grepDirLabel")}</label>
        <div class="yz-row">
          <input type="text" class="yz-input" id="grep-dir" placeholder="${t(loc, "grepDirPlaceholder")}" />
          <button class="yz-btn yz-btn-sm" id="grep-pick-dir">${t(loc, "grepBrowse")}</button>
        </div>
      </div>
      <div class="yz-field">
        <label>${t(loc, "grepPatternLabel")}</label>
        <input type="text" class="yz-input" id="grep-pattern" placeholder="${t(loc, "grepPatternPlaceholder")}" />
      </div>
      <div class="yz-field">
        <label>${t(loc, "grepReplaceLabel")}</label>
        <input type="text" class="yz-input" id="grep-replace" placeholder="${t(loc, "grepReplacePlaceholder")}" />
      </div>
      <div class="yz-field">
        <label>${t(loc, "grepExtsLabel")}</label>
        <input type="text" class="yz-input" id="grep-exts" placeholder="${t(loc, "grepExtsPlaceholder")}" />
      </div>
      <div class="yz-row" style="flex-wrap:wrap;gap:10px;">
        <label class="yz-check-label"><input type="checkbox" id="grep-regex" /> ${t(loc, "grepRegex")}</label>
        <label class="yz-check-label"><input type="checkbox" id="grep-case" /> ${t(loc, "grepCase")}</label>
        <label class="yz-check-label"><input type="checkbox" id="grep-gitignore" checked /> ${t(loc, "grepGitignore")}</label>
      </div>
      <div class="yz-row">
        <button class="yz-btn yz-btn-accent" id="grep-run" style="flex:1;">${icons.search(13)} ${t(loc, "grepRun")}</button>
        <button class="yz-btn yz-btn-danger" id="grep-run-replace" title="${t(loc, "grepReplaceTitle")}">${t(loc, "grepReplaceBtn")}</button>
      </div>
      <div id="grep-meta" style="font-size:11.5px;color:var(--text-secondary);"></div>
      <div id="grep-results" style="display:flex;flex-direction:column;gap:2px;"></div>
    `;

    const dirInput = document.getElementById("grep-dir") as HTMLInputElement;
    const patInput = document.getElementById("grep-pattern") as HTMLInputElement;
    const repInput = document.getElementById("grep-replace") as HTMLInputElement;
    const extInput = document.getElementById("grep-exts") as HTMLInputElement;
    const regexCheck = document.getElementById("grep-regex") as HTMLInputElement;
    const caseCheck = document.getElementById("grep-case") as HTMLInputElement;
    const gitCheck = document.getElementById("grep-gitignore") as HTMLInputElement;
    const metaEl = document.getElementById("grep-meta")!;
    const resEl = document.getElementById("grep-results")!;

    // 現在開いているファイルのディレクトリを初期入力
    const curPath = this.getActiveTab()?.path;
    if (curPath) {
      const dir = curPath.replace(/[\\/][^\\/]+$/, "");
      dirInput.value = dir;
    }

    document.getElementById("grep-pick-dir")!.addEventListener("click", async () => {
      const picked = await backend.pickFolderPath();
      if (picked) dirInput.value = picked;
      else if (!isTauriRuntime()) {
        this.toast("フォルダ選択ダイアログは Tauri デスクトップ実行時に利用できます");
      }
    });

    const runGrep = async () => {
      metaEl.textContent = t(loc, "grepRunning");
      resEl.innerHTML = "";
      try {
        const res = await backend.grepFolder({
          rootDir: dirInput.value.trim(),
          pattern: patInput.value,
          isRegex: regexCheck.checked,
          caseSensitive: caseCheck.checked,
          includeExtensions: extInput.value.trim() || null,
          respectGitignore: gitCheck.checked,
          maxResults: 3000,
        });
        metaEl.textContent = t(loc, "grepMeta", {
          hits: res.hits.length.toLocaleString(),
          matched: res.matchedFiles,
          scanned: res.scannedFiles,
          ms: res.elapsedMs,
        });
        if (res.hits.length === 0) {
          resEl.innerHTML = `<div class="yz-empty-hint">${t(loc, "grepNoMatch")}</div>`;
          return;
        }
        const frag = document.createDocumentFragment();
        for (const hit of res.hits) {
          const btn = document.createElement("button");
          btn.className = "yz-hit-row";
          btn.title = `${hit.path} (${hit.encoding})`;
          btn.innerHTML = `
            <span class="yz-hit-file">${escapeHtml(hit.fileName)}</span>
            <span class="yz-hit-loc">L${hit.line}</span>
            <span class="yz-hit-text">${escapeHtml(hit.lineText)}</span>
          `;
          btn.addEventListener("click", () => {
            void this.openNativePath(hit.path, undefined, hit.line);
          });
          frag.appendChild(btn);
        }
        resEl.appendChild(frag);
      } catch (err) {
        metaEl.textContent = "";
        resEl.innerHTML = `<div class="yz-empty-hint">${escapeHtml(String(err))}</div>`;
      }
    };

    document.getElementById("grep-run")!.addEventListener("click", () => void runGrep());
    patInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void runGrep();
    });

    document.getElementById("grep-run-replace")!.addEventListener("click", async () => {
      if (!patInput.value) return;
      if (
        !confirm(
          `フォルダ「${dirInput.value}」内の "${patInput.value}" を "${repInput.value}" に一括置換しますか？\n（各ファイルの元の文字コード・改行コードを維持して上書きします）`
        )
      ) {
        return;
      }
      try {
        const res = await backend.grepReplaceFolder({
          rootDir: dirInput.value.trim(),
          pattern: patInput.value,
          replacement: repInput.value,
          isRegex: regexCheck.checked,
          caseSensitive: caseCheck.checked,
          includeExtensions: extInput.value.trim() || null,
          respectGitignore: gitCheck.checked,
        });
        this.toast(
          `${res.modifiedFiles} ファイルで計 ${res.totalReplacements} 件を置換しました (${res.elapsedMs} ms)`
        );
      } catch (err) {
        this.toast(`一括置換エラー: ${String(err)}`);
      }
    });
  }

  private scheduleOutlineRefresh(): void {
    if (this.sidebarMode !== "outline") return;
    if (this.outlineTimer) window.clearTimeout(this.outlineTimer);
    this.outlineTimer = window.setTimeout(() => {
      void this.refreshOutline();
    }, 220);
  }

  private async refreshOutline(): Promise<void> {
    if (this.sidebarMode !== "outline") return;
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();

    if (tab.isLargeFile) {
      this.sidebarBodyEl.innerHTML = `<div class="yz-empty-hint">${t(loc, "outlineLargeDisabled")}</div>`;
      return;
    }

    const items = await backend.getOutline(tab.content, tab.language);
    this.sidebarBodyEl.innerHTML = `
      <input type="text" class="yz-input" id="outline-filter" placeholder="${t(loc, "outlineFilterPlaceholder")}" />
      <div id="outline-list" style="display:flex;flex-direction:column;gap:2px;"></div>
    `;
    const listEl = document.getElementById("outline-list")!;
    const filterInput = document.getElementById("outline-filter") as HTMLInputElement;

    const draw = (q: string) => {
      const lower = q.trim().toLowerCase();
      const filtered = lower
        ? items.filter((it) => it.label.toLowerCase().includes(lower))
        : items;

      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="yz-empty-hint">${t(loc, "outlineEmpty")}</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      for (const item of filtered) {
        const btn = document.createElement("button");
        btn.className = "yz-outline-item";
        btn.style.paddingLeft = `${8 + (item.level - 1) * 12}px`;
        btn.innerHTML = `
          <span class="yz-outline-kind">${item.kind.slice(0, 3)}</span>
          <span class="yz-outline-label">${escapeHtml(item.label)}</span>
          <span class="yz-outline-line">L${item.line}</span>
        `;
        btn.addEventListener("click", () => this.jumpToLine(item.line));
        frag.appendChild(btn);
      }
      listEl.innerHTML = "";
      listEl.appendChild(frag);
    };

    filterInput.addEventListener("input", () => draw(filterInput.value));
    draw("");
  }

  private renderMacroSidebar(): void {
    const loc = this.getLocale();
    const recording = this.macroEngine.isRecording();
    const steps = this.macroEngine.getSteps();

    this.sidebarBodyEl.innerHTML = `
      <div class="yz-row">
        <button class="yz-btn ${recording ? "yz-btn-rec" : "yz-btn-accent"}" id="macro-toggle" style="flex:1;">
          ${recording ? `${icons.stop(13)} ${t(loc, "macroStop")}` : `${icons.record(13)} ${t(loc, "macroStart")}`}
        </button>
        <button class="yz-btn" id="macro-clear">${t(loc, "macroClear")}</button>
      </div>
      <div class="yz-row">
        <input type="number" class="yz-input" id="macro-repeat" value="1" min="1" max="1000" style="width:72px;" />
        <span style="font-size:11.5px;color:var(--text-secondary);">${t(loc, "macroTimes")}</span>
        <button class="yz-btn" id="macro-play" style="flex:1;" ${steps.length === 0 ? "disabled" : ""}>
          ${icons.play(12)} ${t(loc, "macroPlay")}
        </button>
      </div>
      <div class="yz-row">
        <button class="yz-btn yz-btn-sm" id="macro-export" style="flex:1;justify-content:center;">JSON Copy</button>
        <button class="yz-btn yz-btn-sm" id="macro-import" style="flex:1;justify-content:center;">JSON Import</button>
      </div>
      <div style="font-size:11px;color:var(--text-secondary);margin-top:4px;">${t(loc, "macroStepsCount", { count: steps.length })}</div>
      <div id="macro-steps" style="display:flex;flex-direction:column;gap:4px;"></div>
    `;

    const stepsEl = document.getElementById("macro-steps")!;
    if (steps.length === 0) {
      stepsEl.innerHTML = `<div class="yz-empty-hint">${t(loc, "macroEmpty")}</div>`;
    } else {
      stepsEl.innerHTML = steps
        .map((st, idx) => {
          const desc =
            st.type === "insert"
              ? `入力: "${st.text.replace(/\n/g, "\\n")}"`
              : st.type === "transform"
              ? `整形: ${st.op}`
              : `置換: "${st.query}" → "${st.replacement}"`;
          return `<div class="yz-macro-step">${idx + 1}. ${escapeHtml(desc)}</div>`;
        })
        .join("");
    }

    document.getElementById("macro-toggle")!.addEventListener("click", () => {
      void this.executeCommand("toggleMacroRec");
    });
    document.getElementById("macro-clear")!.addEventListener("click", () => {
      this.macroEngine.clear();
    });
    document.getElementById("macro-play")!.addEventListener("click", () => {
      const count = Math.max(1, Math.min(1000, Number((document.getElementById("macro-repeat") as HTMLInputElement).value) || 1));
      this.playMacro(count);
    });
    document.getElementById("macro-export")!.addEventListener("click", async () => {
      await navigator.clipboard.writeText(this.macroEngine.exportJson());
      this.toast("マクロ JSON をクリップボードにコピーしました");
    });
    document.getElementById("macro-import")!.addEventListener("click", () => {
      const raw = prompt("読み込むマクロ JSON を貼り付けてください:");
      if (!raw) return;
      try {
        const n = this.macroEngine.importJson(raw);
        this.toast(`${n} ステップのマクロを読み込みました`);
      } catch (err) {
        this.toast(`読込エラー: ${String(err)}`);
      }
    });
  }

  private playMacro(times: number): void {
    if (!this.mainEditor) {
      this.toast("巨大ファイルモードではマクロ再生は未対応です");
      return;
    }
    const steps = this.macroEngine.getSteps();
    if (steps.length === 0) return;

    const wasRec = this.macroEngine.isRecording();
    if (wasRec) this.macroEngine.stopRecording();

    for (let i = 0; i < times; i++) {
      for (const st of steps) {
        if (st.type === "insert") {
          this.mainEditor.insertTextAtCursor(st.text);
        } else if (st.type === "transform") {
          this.mainEditor.applyTextTransform(st.op, this.settings.tabSize);
        } else if (st.type === "replaceAll") {
          this.mainEditor.replaceAll(st.query, st.replacement, {
            isRegex: st.isRegex,
            caseSensitive: st.caseSensitive,
          });
        }
      }
    }
    this.toast(`マクロを ${times} 回実行しました`);
  }

  private renderToolsSidebar(): void {
    const loc = this.getLocale();
    const ops: { op: TextTransformOp; label: string }[] = loc === "ja"
      ? [
          { op: "toHalfWidth", label: "全角 → 半角" },
          { op: "toFullWidth", label: "半角 → 全角" },
          { op: "toUpperCase", label: "大文字化 (ABC)" },
          { op: "toLowerCase", label: "小文字化 (abc)" },
          { op: "sortAsc", label: "行ソート (昇順)" },
          { op: "sortDesc", label: "行ソート (降順)" },
          { op: "dedupeLines", label: "重複行を削除" },
          { op: "removeEmptyLines", label: "空行を削除" },
          { op: "trimTrailing", label: "行末空白を除去" },
          { op: "addLineNumbers", label: "行番号を付与" },
          { op: "tabsToSpaces", label: "Tab → Space" },
          { op: "spacesToTabs", label: "Space → Tab" },
        ]
      : [
          { op: "toHalfWidth", label: "Full → Half width" },
          { op: "toFullWidth", label: "Half → Full width" },
          { op: "toUpperCase", label: "UPPERCASE" },
          { op: "toLowerCase", label: "lowercase" },
          { op: "sortAsc", label: "Sort Lines (A→Z)" },
          { op: "sortDesc", label: "Sort Lines (Z→A)" },
          { op: "dedupeLines", label: "Dedupe Lines" },
          { op: "removeEmptyLines", label: "Remove Empty Lines" },
          { op: "trimTrailing", label: "Trim Trailing Space" },
          { op: "addLineNumbers", label: "Add Line Numbers" },
          { op: "tabsToSpaces", label: "Tab → Space" },
          { op: "spacesToTabs", label: "Space → Tab" },
        ];

    this.sidebarBodyEl.innerHTML = `
      <div class="yz-section-title" style="padding:2px 2px 0;">${t(loc, "toolsTransformTitle")}</div>
      <div class="yz-transform-grid" id="transform-grid">
        ${ops.map((o) => `<button class="yz-btn yz-btn-sm" data-op="${o.op}">${o.label}</button>`).join("")}
      </div>

      <div class="yz-section-title" style="padding:6px 2px 0;">${t(loc, "toolsUtilitiesTitle")}</div>
      <div class="yz-list-card">
        <button class="yz-list-row" id="tool-rect-paste"><span>${t(loc, "toolsRectPaste")}</span><span class="yz-list-row-sub">${t(loc, "toolsRectPasteSub")}</span></button>
        <button class="yz-list-row" id="tool-seq-num"><span>${t(loc, "toolsSeqNum")}</span><span class="yz-list-row-sub">${t(loc, "toolsSeqNumSub")}</span></button>
        <button class="yz-list-row" id="tool-prefix-suffix"><span>${t(loc, "toolsPrefixSuffix")}</span><span class="yz-list-row-sub">${t(loc, "toolsPrefixSuffixSub")}</span></button>
        <button class="yz-list-row" id="tool-csv-align"><span>${t(loc, "toolsCsvAlign")}</span><span class="yz-list-row-sub">${t(loc, "toolsCsvAlignSub")}</span></button>
        <button class="yz-list-row" id="tool-json-fmt"><span>${t(loc, "toolsJsonFmt")}</span><span class="yz-list-row-sub">${t(loc, "toolsJsonFmtSub")}</span></button>
        <button class="yz-list-row" id="tool-json-min"><span>${t(loc, "toolsJsonMin")}</span><span class="yz-list-row-sub">${t(loc, "toolsJsonMinSub")}</span></button>
        <button class="yz-list-row" id="tool-json-val"><span>${t(loc, "toolsJsonVal")}</span><span class="yz-list-row-sub">${t(loc, "toolsJsonValSub")}</span></button>
      </div>

      <div class="yz-section-card" style="margin-top:4px;">
        <div class="yz-section-title">${icons.zap(12)} ${t(loc, "toolsBenchTitle")}</div>
        <div style="font-size:11.5px;color:var(--text-secondary);line-height:1.55;">
          ${t(loc, "toolsBenchDesc")}
        </div>
        <button class="yz-btn yz-btn-accent" id="btn-gen-large" style="width:100%;">
          ${t(loc, "toolsBenchBtn")}
        </button>
      </div>
    `;

    this.sidebarBodyEl.querySelectorAll<HTMLElement>("[data-op]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const op = btn.dataset.op as TextTransformOp;
        if (!this.mainEditor) return;
        this.mainEditor.applyTextTransform(op, this.settings.tabSize);
        this.macroEngine.record({ type: "transform", op });
        this.toast(`テキスト変換「${btn.textContent}」を実行しました`);
      });
    });

    document.getElementById("tool-rect-paste")!.addEventListener("click", () => {
      void this.pasteRectangularFromClipboard();
    });
    document.getElementById("tool-csv-align")!.addEventListener("click", () => {
      void this.executeCommand("alignCsv");
    });
    document.getElementById("tool-seq-num")!.addEventListener("click", () => {
      this.openSequenceModal();
    });
    document.getElementById("tool-prefix-suffix")!.addEventListener("click", () => {
      this.openPrefixSuffixModal();
    });
    document.getElementById("tool-json-fmt")!.addEventListener("click", () => this.runJsonTool("format"));
    document.getElementById("tool-json-min")!.addEventListener("click", () => this.runJsonTool("minify"));
    document.getElementById("tool-json-val")!.addEventListener("click", () => this.runJsonTool("validate"));

    document.getElementById("btn-gen-large")!.addEventListener("click", () => {
      const t0 = performance.now();
      const res = backend.createSyntheticLargeBuffer(500_000);
      const elapsed = Math.round(performance.now() - t0);
      const tab: DocumentTab = {
        id: `tab-${this.tabSeq++}`,
        bufferId: res.bufferId,
        title: res.fileName,
        path: null,
        content: "",
        savedContent: "",
        encoding: res.encoding,
        lineEnding: res.lineEnding,
        language: "plaintext",
        dirty: false,
        isLargeFile: true,
        totalLines: res.totalLines,
        totalChars: res.totalChars,
        sizeBytes: res.sizeBytes,
        hadDecodeErrors: false,
        cursorLine: 1,
        cursorCol: 1,
        selectionChars: 0,
        selectionLines: 0,
        scrollTop: 0,
        bookmarks: [],
        fileMtimeMs: 0,
        externalModified: false,
        tailEnabled: false,
      };
      this.tabs.push(tab);
      this.switchTab(tab.id);
      this.toast(`500,000 行 (${formatBytes(res.sizeBytes)}) の巨大ログを ${elapsed} ms で開きました！`);
    });
  }

  // ==================== ステータスバー ====================

  private renderStatusBar(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();

    const selText =
      tab.selectionChars > 0
        ? t(loc, "stSel", {
            chars: tab.selectionChars.toLocaleString(),
            lines: tab.selectionLines,
          })
        : "";

    this.statusLeftEl.innerHTML = `
      <button class="yz-status-item" id="st-goto" title="${t(loc, "stGotoTitle")}">
        ${t(loc, "stCursor", {
          line: tab.cursorLine.toLocaleString(),
          col: tab.cursorCol.toLocaleString(),
        })}${selText}
      </button>
      <span class="yz-status-item">${t(loc, "stTotal", {
        lines: tab.totalLines.toLocaleString(),
        chars: tab.totalChars.toLocaleString(),
      })}</span>
      <span class="yz-status-item">${formatBytes(tab.sizeBytes)}</span>
      ${
        tab.bookmarks.length > 0
          ? `<button class="yz-status-item yz-status-highlight" id="st-bookmarks" title="${t(loc, "stBookmarksTitle")}">${icons.bookmarkSolid(10)} ${tab.bookmarks.length}</button>`
          : ""
      }
      ${
        tab.tailEnabled
          ? `<button class="yz-status-item yz-status-highlight" id="st-tail" title="${t(loc, "stTailTitle")}">${icons.radio(11)} Tail</button>`
          : ""
      }
    `;

    this.statusRightEl.innerHTML = `
      <span class="yz-status-item ${tab.isLargeFile ? "yz-status-highlight" : ""}" title="${t(loc, "stEngineTitle")}">
        ${tab.isLargeFile ? t(loc, "stEngineLarge") : t(loc, "stEngineStd")}
      </span>
      <button class="yz-status-item" id="st-wrap" title="${t(loc, "stWrapTitle")}">
        ${
          this.settings.wrapMode === "window"
            ? t(loc, "stWrapWindow")
            : this.settings.wrapMode === "column"
            ? t(loc, "stWrapCol", { col: this.settings.rulerColumn })
            : t(loc, "stWrapNone")
        }
      </button>
      <button class="yz-status-item" id="st-indent" title="${t(loc, "stIndentTitle")}">
        ${
          this.settings.insertSpaces
            ? t(loc, "stSpaces", { n: this.settings.tabSize })
            : t(loc, "stTabs", { n: this.settings.tabSize })
        }
      </button>
      <button class="yz-status-item" id="st-encoding" title="${t(loc, "stEncodingTitle")}">${tab.encoding}</button>
      <button class="yz-status-item" id="st-eol" title="${t(loc, "stEolTitle")}">${tab.lineEnding}</button>
      <button class="yz-status-item" id="st-lang" title="${t(loc, "stLangModeTitle")}">${LANGUAGE_LABELS[tab.language]}</button>
      <button class="yz-status-item" id="st-ui-lang" title="${t(loc, "stUiLangTitle")}">${loc.toUpperCase()}</button>
    `;

    document.getElementById("st-goto")?.addEventListener("click", () => this.openGotoLineModal());
    document.getElementById("st-bookmarks")?.addEventListener("click", () => {
      this.sidebarMode = "bookmarks";
      this.renderSidebar();
      this.updateToolbarStates();
    });
    document.getElementById("st-tail")?.addEventListener("click", () => this.toggleTailMode());
    document.getElementById("st-wrap")?.addEventListener("click", () => this.openWrapSettingsModal());
    document.getElementById("st-encoding")?.addEventListener("click", () => this.openEncodingModal());
    document.getElementById("st-eol")?.addEventListener("click", () => this.openLineEndingModal());
    document.getElementById("st-lang")?.addEventListener("click", () => this.openLanguageModal());
    document.getElementById("st-ui-lang")?.addEventListener("click", () => this.openLanguageUiModal());
    document.getElementById("st-indent")?.addEventListener("click", () => {
      this.settings.tabSize = this.settings.tabSize === 4 ? 2 : 4;
      this.saveSettings();
      this.applyEditorSettingsToAll();
      this.renderStatusBar();
    });
  }

  // ==================== モーダル各種 ====================

  private jumpToLine(line: number): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    if (tab.isLargeFile && this.largeViewer) {
      this.largeViewer.goToLine(line);
    } else if (this.mainEditor) {
      this.mainEditor.goToLine(line);
    }
  }

  private openGotoLineModal(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    this.showModal(
      "指定行へジャンプ",
      `
      <div class="yz-row">
        <input type="number" class="yz-input" id="goto-input" min="1" max="${tab.totalLines}" value="${tab.cursorLine}" placeholder="行番号 (1〜${tab.totalLines})" />
        <button class="yz-btn yz-btn-accent" id="goto-ok">移動</button>
      </div>
      <div style="font-size:11.5px;color:var(--text-muted);margin-top:8px;">範囲: 1 〜 ${tab.totalLines.toLocaleString()} 行</div>
    `
    );
    const input = document.getElementById("goto-input") as HTMLInputElement;
    input.focus();
    input.select();
    const go = () => {
      const n = parseInt(input.value, 10);
      if (!Number.isNaN(n)) {
        this.closeModal();
        this.jumpToLine(n);
      }
    };
    document.getElementById("goto-ok")!.addEventListener("click", go);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") go();
    });
  }

  private openEncodingModal(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    this.showModal(
      `文字コードの選択（現在: ${tab.encoding}）`,
      `
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
        保存時の文字コードを変更、またはローカルファイルを別の文字コードで再読込できます。
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;">
        ${ALL_ENCODINGS.map(
          (enc) => `
          <div class="yz-row" style="justify-content:space-between;padding:4px 6px;border-radius:6px;background:var(--bg-elevated);">
            <span style="font-weight:${enc === tab.encoding ? "700" : "400"};color:${
              enc === tab.encoding ? "var(--accent)" : "var(--text-primary)"
            };">${enc}</span>
            <div class="yz-row">
              <button class="yz-btn yz-btn-sm" data-enc-save="${enc}">この文字コードで保存設定</button>
              ${
                tab.path
                  ? `<button class="yz-btn yz-btn-sm" data-enc-reopen="${enc}">再読込</button>`
                  : ""
              }
            </div>
          </div>
        `
        ).join("")}
      </div>
    `
    );

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-enc-save]").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.encoding = btn.dataset.encSave as TextEncoding;
        tab.dirty = true;
        this.closeModal();
        this.renderTabs();
        this.renderStatusBar();
        this.toast(`保存時の文字コードを ${tab.encoding} に設定しました`);
      });
    });

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-enc-reopen]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const enc = btn.dataset.encReopen as TextEncoding;
        const path = tab.path!;
        this.closeModal();
        await this.closeTab(tab.id);
        await this.openNativePath(path, enc);
      });
    });
  }

  private openLineEndingModal(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    this.showModal(
      `改行コードの変換（現在: ${tab.lineEnding}）`,
      `<div style="display:flex;flex-direction:column;gap:6px;">
        ${ALL_LINE_ENDINGS.map(
          (eol) => `
          <button class="yz-cmd-item" data-eol="${eol}">
            <span>${eol} ${eol === "CRLF" ? "(Windows 標準 \\r\\n)" : eol === "LF" ? "(Unix / macOS 標準 \\n)" : "(旧 Mac \\r)"}</span>
            <span>${eol === tab.lineEnding ? "✓ 現在" : ""}</span>
          </button>
        `
        ).join("")}
      </div>`
    );
    this.modalHostEl.querySelectorAll<HTMLElement>("[data-eol]").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.lineEnding = btn.dataset.eol as LineEnding;
        tab.dirty = true;
        this.closeModal();
        this.applyEditorSettingsToAll();
        this.renderTabs();
        this.renderStatusBar();
        this.toast(`改行コードを ${tab.lineEnding} に変換しました`);
      });
    });
  }

  private openLanguageModal(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const entries = Object.entries(LANGUAGE_LABELS) as [LanguageId, string][];
    this.showModal(
      "言語モード（シンタックスハイライト）",
      `<div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
        ${entries
          .map(
            ([id, label]) => `
          <button class="yz-cmd-item ${id === tab.language ? "selected" : ""}" data-lang="${id}">
            <span>${label}</span>
          </button>
        `
          )
          .join("")}
      </div>`
    );
    this.modalHostEl.querySelectorAll<HTMLElement>("[data-lang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.language = btn.dataset.lang as LanguageId;
        this.closeModal();
        this.applyEditorSettingsToAll();
        this.renderStatusBar();
        if (this.sidebarMode === "outline") void this.refreshOutline();
      });
    });
  }

  private async openDiffModal(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) return;
    if (tab.isLargeFile) {
      this.toast("超巨大ファイルモードでは Diff 比較は制限されています");
      return;
    }

    const otherTabs = this.tabs.filter((t) => t.id !== tab.id && !t.isLargeFile);
    const renderDiff = async (baseText: string, baseLabel: string) => {
      const diff = await backend.diffTexts(baseText, tab.content);
      const rowsHtml = diff.lines
        .map((line) => {
          const sign = line.tag === "insert" ? "+" : line.tag === "delete" ? "-" : " ";
          return `
            <div class="yz-diff-row ${line.tag}">
              <span class="yz-diff-ln">${line.oldLine ?? ""}</span>
              <span class="yz-diff-ln">${line.newLine ?? ""}</span>
              <span class="yz-diff-sign">${sign}</span>
              <span class="yz-diff-code">${escapeHtml(line.content)}</span>
            </div>
          `;
        })
        .join("");

      const container = document.getElementById("diff-output");
      if (container) {
        container.innerHTML = `
          <div class="yz-diff-summary">
            <span>比較元: <strong>${escapeHtml(baseLabel)}</strong> → 現在: <strong>${escapeHtml(tab.title)}</strong></span>
            <span style="color:var(--success);">+${diff.insertions} 追加</span>
            <span style="color:var(--danger);">-${diff.deletions} 削除</span>
            <span style="color:var(--text-muted);">変更なし: ${diff.unchanged} 行</span>
          </div>
          <div class="yz-diff-table">${rowsHtml}</div>
        `;
      }
    };

    this.showModal(
      "Diff 差分比較",
      `
      <div class="yz-row" style="margin-bottom:10px;">
        <label style="font-size:12px;color:var(--text-secondary);">比較対象:</label>
        <select class="yz-select" id="diff-target-select">
          <option value="__saved__">このタブの保存済み状態（変更前）</option>
          ${otherTabs.map((t) => `<option value="${escapeHtml(t.id)}">別タブ: ${escapeHtml(t.title)}</option>`).join("")}
        </select>
      </div>
      <div id="diff-output">計算中...</div>
      `,
      true
    );

    const sel = document.getElementById("diff-target-select") as HTMLSelectElement;
    const run = async () => {
      if (sel.value === "__saved__") {
        await renderDiff(tab.savedContent, `${tab.title}（保存済み）`);
      } else {
        const target = this.tabs.find((t) => t.id === sel.value);
        if (target) await renderDiff(target.content, target.title);
      }
    };
    sel.addEventListener("change", () => void run());
    await run();
  }

  private openCommandPalette(): void {
    const loc = this.getLocale();
    const k = (cmd: string) => this.keymap.getShortcut(cmd) || undefined;
    const commands: { label: string; kbd?: string; run: () => void }[] =
      loc === "ja"
        ? [
            { label: "新規ファイルを作成", kbd: k("newTab"), run: () => void this.createNewTab() },
            { label: "ファイルを開く", kbd: k("openFile"), run: () => void this.openFileFlow() },
            { label: "最近開いたファイル履歴を開く", run: () => this.openRecentFilesModal() },
            { label: "ファイルを保存", kbd: k("saveFile"), run: () => void this.saveActiveTab(false) },
            { label: "名前を付けて保存", kbd: k("saveAs"), run: () => void this.saveActiveTab(true) },
            { label: "ファイル内検索", kbd: k("toggleFind"), run: () => this.openFindBar(false) },
            { label: "ファイル内置換", kbd: k("toggleReplace"), run: () => this.openFindBar(true) },
            { label: "フォルダエクスプローラを開く", run: () => { this.sidebarMode = "files"; this.renderSidebar(); } },
            { label: "並列 Grep パネルを開く", kbd: k("openGrep"), run: () => { this.sidebarMode = "grep"; this.renderSidebar(); } },
            { label: "アウトラインパネルを開く", run: () => { this.sidebarMode = "outline"; this.renderSidebar(); } },
            { label: "ブックマーク（栞）パネルを開く", run: () => { this.sidebarMode = "bookmarks"; this.renderSidebar(); } },
            { label: "ブックマーク（栞）を設定 / 解除", kbd: k("toggleBookmark"), run: () => void this.executeCommand("toggleBookmark") },
            { label: "次のブックマークへ移動", kbd: k("nextBookmark"), run: () => this.jumpBookmark("next") },
            { label: "前のブックマークへ移動", kbd: k("prevBookmark"), run: () => this.jumpBookmark("prev") },
            { label: "ブックマーク行だけを新規タブへ抽出", run: () => void this.extractBookmarkedLines() },
            { label: "キーボードマクロパネルを開く", run: () => { this.sidebarMode = "macro"; this.renderSidebar(); } },
            { label: "テキスト整形・連番・ベンチマークパネルを開く", run: () => { this.sidebarMode = "tools"; this.renderSidebar(); } },
            { label: "矩形（ボックス）ペーストを実行", run: () => void this.pasteRectangularFromClipboard() },
            { label: "連番を挿入...", run: () => this.openSequenceModal() },
            { label: "行頭・行末へ文字列を一括挿入...", run: () => this.openPrefixSuffixModal() },
            { label: "CSV / TSV を縦列揃え整形", run: () => void this.executeCommand("alignCsv") },
            { label: "CSV / TSV テーブルビューを開く", kbd: k("openCsvView"), run: () => this.openCsvModal() },
            { label: "Markdown リアルタイムプレビュー切替", run: () => this.toggleMdPreview() },
            { label: "ログ自動追従（Tail モード）切替", run: () => this.toggleTailMode() },
            { label: "JSON 整形 (Pretty Print)", run: () => this.runJsonTool("format") },
            { label: "JSON 圧縮 (Minify)", run: () => this.runJsonTool("minify") },
            { label: "JSON 構文チェック", run: () => this.runJsonTool("validate") },
            { label: "エディタフォントを変更...", run: () => this.openFontModal() },
            { label: "16進バイナリダンプ (Hex Viewer) を開く", kbd: k("openHex"), run: () => void this.openHexModal() },
            { label: "Diff 差分比較を開く", kbd: k("openDiff"), run: () => void this.openDiffModal() },
            { label: "指定行へジャンプ", kbd: k("gotoLine"), run: () => this.openGotoLineModal() },
            { label: "キーバインド設定 / プリセット切替", run: () => this.openKeybindingsModal() },
            { label: "不可視文字（全角スペース・改行等）の表示切替", run: () => void this.executeCommand("toggleInvisibles") },
            { label: "行の折り返し切替（窓幅 / 指定桁 / なし）", kbd: k("toggleWrap"), run: () => this.toggleWrap() },
            { label: "折り返しモード・指定桁数の詳細設定...", run: () => this.openWrapSettingsModal() },
            { label: "集中（フォーカス）モード切替", kbd: k("toggleFocusMode"), run: () => this.toggleFocusMode() },
            { label: "2ペイン画面分割の切替", run: () => this.toggleSplitPane() },
            { label: "文字コードの変更・再読込", run: () => this.openEncodingModal() },
            { label: "改行コードの変換 (CRLF / LF / CR)", run: () => this.openLineEndingModal() },
            { label: "言語モード（シンタックスハイライト）の変更", run: () => this.openLanguageModal() },
            { label: "テーマ切替（Midnight / Porcelain / Obsidian）", run: () => void this.executeCommand("cycleTheme") },
            { label: "表示言語を変更 / Switch UI Language (JA / EN)...", run: () => this.openLanguageUiModal() },
            { label: "マクロ記録の開始 / 停止", run: () => void this.executeCommand("toggleMacroRec") },
          ]
        : [
            { label: "New File", kbd: k("newTab"), run: () => void this.createNewTab() },
            { label: "Open File...", kbd: k("openFile"), run: () => void this.openFileFlow() },
            { label: "Recent Files...", run: () => this.openRecentFilesModal() },
            { label: "Save File", kbd: k("saveFile"), run: () => void this.saveActiveTab(false) },
            { label: "Save As...", kbd: k("saveAs"), run: () => void this.saveActiveTab(true) },
            { label: "Find in File", kbd: k("toggleFind"), run: () => this.openFindBar(false) },
            { label: "Find & Replace", kbd: k("toggleReplace"), run: () => this.openFindBar(true) },
            { label: "Open File Explorer", run: () => { this.sidebarMode = "files"; this.renderSidebar(); } },
            { label: "Open Parallel Grep & Replace", kbd: k("openGrep"), run: () => { this.sidebarMode = "grep"; this.renderSidebar(); } },
            { label: "Open Outline Panel", run: () => { this.sidebarMode = "outline"; this.renderSidebar(); } },
            { label: "Open Bookmarks Panel", run: () => { this.sidebarMode = "bookmarks"; this.renderSidebar(); } },
            { label: "Toggle Bookmark", kbd: k("toggleBookmark"), run: () => void this.executeCommand("toggleBookmark") },
            { label: "Next Bookmark", kbd: k("nextBookmark"), run: () => this.jumpBookmark("next") },
            { label: "Previous Bookmark", kbd: k("prevBookmark"), run: () => this.jumpBookmark("prev") },
            { label: "Extract Bookmarked Lines", run: () => void this.extractBookmarkedLines() },
            { label: "Open Keyboard Macros Panel", run: () => { this.sidebarMode = "macro"; this.renderSidebar(); } },
            { label: "Open Transform & Benchmark Tools", run: () => { this.sidebarMode = "tools"; this.renderSidebar(); } },
            { label: "Rectangular (Box) Paste", run: () => void this.pasteRectangularFromClipboard() },
            { label: "Insert Sequence Numbers...", run: () => this.openSequenceModal() },
            { label: "Add Line Prefix / Suffix...", run: () => this.openPrefixSuffixModal() },
            { label: "Align CSV / TSV Columns", run: () => void this.executeCommand("alignCsv") },
            { label: "Open CSV / TSV Table View", kbd: k("openCsvView"), run: () => this.openCsvModal() },
            { label: "Toggle Markdown Live Preview", run: () => this.toggleMdPreview() },
            { label: "Toggle Tail Mode (Auto-Reload)", run: () => this.toggleTailMode() },
            { label: "Format JSON (Pretty Print)", run: () => this.runJsonTool("format") },
            { label: "Minify JSON", run: () => this.runJsonTool("minify") },
            { label: "Validate JSON Syntax", run: () => this.runJsonTool("validate") },
            { label: "Change Font & Size...", run: () => this.openFontModal() },
            { label: "Open Hex Binary Viewer", kbd: k("openHex"), run: () => void this.openHexModal() },
            { label: "Diff Comparison", kbd: k("openDiff"), run: () => void this.openDiffModal() },
            { label: "Go to Line...", kbd: k("gotoLine"), run: () => this.openGotoLineModal() },
            { label: "Keybindings & Presets...", run: () => this.openKeybindingsModal() },
            { label: "Toggle Invisible Characters", run: () => void this.executeCommand("toggleInvisibles") },
            { label: "Cycle Word Wrap (Window / Column / Off)", kbd: k("toggleWrap"), run: () => this.toggleWrap() },
            { label: "Word Wrap Settings...", run: () => this.openWrapSettingsModal() },
            { label: "Toggle Focus Mode", kbd: k("toggleFocusMode"), run: () => this.toggleFocusMode() },
            { label: "Toggle Split Pane", run: () => this.toggleSplitPane() },
            { label: "Change / Reload Encoding...", run: () => this.openEncodingModal() },
            { label: "Convert Line Ending (CRLF / LF / CR)", run: () => this.openLineEndingModal() },
            { label: "Change Syntax Mode...", run: () => this.openLanguageModal() },
            { label: "Cycle Theme (Midnight / Porcelain / Obsidian)", run: () => void this.executeCommand("cycleTheme") },
            { label: "Switch UI Language / 表示言語 (English / 日本語)...", run: () => this.openLanguageUiModal() },
            { label: "Start / Stop Macro Recording", run: () => void this.executeCommand("toggleMacroRec") },
          ];

    this.showModal(
      t(loc, "cmdPaletteTitleText"),
      `
      <input type="text" class="yz-spotlight-input" id="cmd-filter" placeholder="${t(loc, "cmdPalettePlaceholder")}" />
      <div id="cmd-list" style="display:flex;flex-direction:column;gap:2px;"></div>
    `
    );

    const input = document.getElementById("cmd-filter") as HTMLInputElement;
    const listEl = document.getElementById("cmd-list")!;
    let selectedIdx = 0;
    let filtered = commands;

    const render = () => {
      const q = input.value.trim().toLowerCase();
      filtered = q ? commands.filter((c) => c.label.toLowerCase().includes(q)) : commands;
      selectedIdx = Math.min(selectedIdx, Math.max(0, filtered.length - 1));
      listEl.innerHTML = filtered
        .map(
          (c, i) => `
          <button class="yz-cmd-item ${i === selectedIdx ? "selected" : ""}" data-cmd-idx="${i}">
            <span>${escapeHtml(c.label)}</span>
            ${c.kbd ? `<span class="yz-kbd">${escapeHtml(c.kbd)}</span>` : ""}
          </button>
        `
        )
        .join("");

      listEl.querySelectorAll<HTMLElement>("[data-cmd-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.cmdIdx);
          this.closeModal();
          filtered[idx]?.run();
        });
      });
    };

    input.addEventListener("input", () => {
      selectedIdx = 0;
      render();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        selectedIdx = (selectedIdx + 1) % Math.max(1, filtered.length);
        render();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        selectedIdx = (selectedIdx - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length);
        render();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const target = filtered[selectedIdx];
        this.closeModal();
        target?.run();
      }
    });

    render();
    input.focus();
  }

  // ==================== フォルダエクスプローラ ====================

  private async renderFilesSidebar(): Promise<void> {
    const loc = this.getLocale();
    if (!this.workspaceRootDir) {
      const curPath = this.getActiveTab()?.path;
      if (curPath) {
        this.workspaceRootDir = curPath.replace(/[\\/][^\\/]+$/, "");
      }
    }

    this.sidebarBodyEl.innerHTML = `
      <div class="yz-row">
        <input type="text" class="yz-input" id="files-root-input" value="${escapeHtml(this.workspaceRootDir)}" placeholder="${t(loc, "filesRootPlaceholder")}" />
        <button class="yz-btn yz-btn-sm" id="files-pick-btn">${t(loc, "filesOpenBtn")}</button>
      </div>
      <div class="yz-row">
        <input type="text" class="yz-input" id="files-filter" placeholder="${t(loc, "filesFilterPlaceholder")}" />
        <button class="yz-btn yz-btn-sm" id="files-up-btn" title="${t(loc, "filesParentTitle")}">↑</button>
      </div>
      <div id="files-tree-list" style="display:flex;flex-direction:column;gap:2px;"></div>
    `;

    const rootInput = document.getElementById("files-root-input") as HTMLInputElement;
    const filterInput = document.getElementById("files-filter") as HTMLInputElement;
    const treeEl = document.getElementById("files-tree-list")!;

    const loadRoot = async (dir: string) => {
      if (!dir) {
        treeEl.innerHTML = `<div class="yz-empty-hint">${t(loc, "filesPickHint")}</div>`;
        return;
      }
      this.workspaceRootDir = dir;
      rootInput.value = dir;
      try {
        const entries = await backend.listDirectory(dir);
        this.dirCache.set(dir, entries);
        renderNodes();
      } catch (err) {
        treeEl.innerHTML = `<div class="yz-empty-hint">${escapeHtml(String(err))}</div>`;
      }
    };

    const renderNodes = () => {
      const q = filterInput.value.trim().toLowerCase();
      const frag = document.createDocumentFragment();

      const appendDir = (dir: string, depth: number) => {
        const entries = this.dirCache.get(dir) ?? [];
        for (const item of entries) {
          if (q && !item.isDir && !item.name.toLowerCase().includes(q)) continue;
          const btn = document.createElement("button");
          btn.className = "yz-tree-item";
          btn.style.paddingLeft = `${8 + depth * 14}px`;
          const expanded = item.isDir && this.expandedDirs.has(item.path);
          const iconHtml = item.isDir
            ? `<span class="yz-tree-ico dir">${expanded ? icons.chevronDown(12) : icons.chevronRight(12)}${icons.folder(13)}</span>`
            : `<span class="yz-tree-ico">${icons.file(13)}</span>`;
          btn.innerHTML = `
            ${iconHtml}
            <span class="yz-tree-name">${escapeHtml(item.name)}</span>
            ${item.isDir ? "" : `<span class="yz-tree-size">${formatBytes(item.sizeBytes)}</span>`}
          `;
          btn.addEventListener("click", async () => {
            if (item.isDir) {
              if (this.expandedDirs.has(item.path)) {
                this.expandedDirs.delete(item.path);
                renderNodes();
              } else {
                this.expandedDirs.add(item.path);
                if (!this.dirCache.has(item.path)) {
                  try {
                    const sub = await backend.listDirectory(item.path);
                    this.dirCache.set(item.path, sub);
                  } catch {
                    this.dirCache.set(item.path, []);
                  }
                }
                renderNodes();
              }
            } else {
              await this.openNativePath(item.path);
            }
          });
          frag.appendChild(btn);
          if (expanded) appendDir(item.path, depth + 1);
        }
      };

      appendDir(this.workspaceRootDir, 0);
      treeEl.innerHTML = "";
      if (frag.childNodes.length === 0) {
        treeEl.innerHTML = `<div class="yz-empty-hint">${t(loc, "filesEmpty")}</div>`;
      } else {
        treeEl.appendChild(frag);
      }
    };

    document.getElementById("files-pick-btn")!.addEventListener("click", async () => {
      const picked = await backend.pickFolderPath();
      if (picked) {
        this.expandedDirs.clear();
        await loadRoot(picked);
      } else if (rootInput.value.trim()) {
        await loadRoot(rootInput.value.trim());
      }
    });
    rootInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void loadRoot(rootInput.value.trim());
    });
    document.getElementById("files-up-btn")!.addEventListener("click", () => {
      if (!this.workspaceRootDir) return;
      const parent = this.workspaceRootDir.replace(/[\\/][^\\/]+[\\/]?$/, "");
      if (parent && parent !== this.workspaceRootDir) {
        void loadRoot(parent);
      }
    });
    filterInput.addEventListener("input", renderNodes);

    await loadRoot(this.workspaceRootDir);
  }

  // ==================== ブックマーク（栞）機能 ====================

  private toggleBookmarkAtLine(lineNumber: number): void {
    const tab = this.getActiveTab();
    if (!tab || tab.isLargeFile) return;
    const idx = tab.bookmarks.indexOf(lineNumber);
    if (idx >= 0) {
      tab.bookmarks.splice(idx, 1);
      this.toast(`行 ${lineNumber} のブックマークを解除しました`);
    } else {
      tab.bookmarks.push(lineNumber);
      tab.bookmarks.sort((a, b) => a - b);
      this.toast(`行 ${lineNumber} にブックマークを設定しました`);
    }
    this.mainEditor?.setBookmarks(tab.bookmarks);
    this.renderStatusBar();
    if (this.sidebarMode === "bookmarks") {
      this.renderBookmarksSidebar();
    }
  }

  private jumpBookmark(direction: "next" | "prev"): void {
    const tab = this.getActiveTab();
    if (!tab || tab.bookmarks.length === 0) {
      this.toast("ブックマークが設定されていません（Ctrl+F2 で設定）");
      return;
    }
    const sorted = [...tab.bookmarks].sort((a, b) => a - b);
    let target: number;
    if (direction === "next") {
      target = sorted.find((ln) => ln > tab.cursorLine) ?? sorted[0];
    } else {
      const rev = [...sorted].reverse();
      target = rev.find((ln) => ln < tab.cursorLine) ?? sorted[sorted.length - 1];
    }
    this.jumpToLine(target);
  }

  private renderBookmarksSidebar(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();
    const lines = tab.content.split("\n");
    const sorted = [...tab.bookmarks].filter((n) => n >= 1 && n <= lines.length).sort((a, b) => a - b);

    this.sidebarBodyEl.innerHTML = `
      <div class="yz-row">
        <button class="yz-btn yz-btn-sm yz-btn-accent" id="bm-toggle-cur" style="flex:1;">${icons.bookmark(13)} ${t(loc, "bmToggleCur")}</button>
      </div>
      <div class="yz-row">
        <button class="yz-btn yz-btn-sm" id="bm-prev" style="flex:1;">${icons.arrowUp(12)} ${t(loc, "bmPrev")}</button>
        <button class="yz-btn yz-btn-sm" id="bm-next" style="flex:1;">${icons.arrowDown(12)} ${t(loc, "bmNext")}</button>
      </div>
      <div class="yz-row">
        <button class="yz-btn yz-btn-sm" id="bm-extract" style="flex:1;" ${sorted.length === 0 ? "disabled" : ""}>${t(loc, "bmExtract")}</button>
        <button class="yz-btn yz-btn-sm yz-btn-danger" id="bm-delete" ${sorted.length === 0 ? "disabled" : ""}>${t(loc, "bmDelete")}</button>
      </div>
      <div style="font-size:11px;color:var(--text-secondary);margin-top:4px;">${t(loc, "bmCount", { count: sorted.length })}</div>
      <div id="bm-list" style="display:flex;flex-direction:column;gap:2px;"></div>
    `;

    const listEl = document.getElementById("bm-list")!;
    if (sorted.length === 0) {
      listEl.innerHTML = `<div class="yz-empty-hint">${t(loc, "bmEmpty")}</div>`;
    } else {
      const frag = document.createDocumentFragment();
      for (const ln of sorted) {
        const btn = document.createElement("button");
        btn.className = "yz-hit-row";
        btn.innerHTML = `<span class="yz-hit-loc">L${ln}</span><span class="yz-hit-text">${escapeHtml(lines[ln - 1] ?? "")}</span>`;
        btn.addEventListener("click", () => this.jumpToLine(ln));
        frag.appendChild(btn);
      }
      listEl.appendChild(frag);
    }

    document.getElementById("bm-toggle-cur")!.addEventListener("click", () => this.toggleBookmarkAtLine(tab.cursorLine));
    document.getElementById("bm-prev")!.addEventListener("click", () => this.jumpBookmark("prev"));
    document.getElementById("bm-next")!.addEventListener("click", () => this.jumpBookmark("next"));
    document.getElementById("bm-extract")!.addEventListener("click", () => void this.extractBookmarkedLines());
    document.getElementById("bm-delete")!.addEventListener("click", () => this.deleteBookmarkedLines());
  }

  private async extractBookmarkedLines(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || tab.bookmarks.length === 0) return;
    const lines = tab.content.split("\n");
    const extracted = [...tab.bookmarks]
      .sort((a, b) => a - b)
      .map((ln) => lines[ln - 1])
      .filter((s) => s !== undefined)
      .join("\n");

    const bufId = await backend.createEmptyBuffer();
    const newTab: DocumentTab = {
      id: `tab-${this.tabSeq++}`,
      bufferId: bufId,
      title: `抽出_${tab.title}`,
      path: null,
      content: extracted,
      savedContent: extracted,
      encoding: tab.encoding,
      lineEnding: tab.lineEnding,
      language: tab.language,
      dirty: true,
      isLargeFile: false,
      totalLines: extracted.split("\n").length,
      totalChars: extracted.length,
      sizeBytes: new TextEncoder().encode(extracted).length,
      hadDecodeErrors: false,
      cursorLine: 1,
      cursorCol: 1,
      selectionChars: 0,
      selectionLines: 0,
      scrollTop: 0,
      bookmarks: [],
      fileMtimeMs: 0,
      externalModified: false,
      tailEnabled: false,
    };
    this.tabs.push(newTab);
    this.switchTab(newTab.id);
    this.toast(`ブックマーク行 ${tab.bookmarks.length} 件を新しいタブに抽出しました`);
  }

  private deleteBookmarkedLines(): void {
    const tab = this.getActiveTab();
    if (!tab || !this.mainEditor || tab.bookmarks.length === 0) return;
    const bmSet = new Set(tab.bookmarks);
    const kept = tab.content
      .split("\n")
      .filter((_line, idx) => !bmSet.has(idx + 1))
      .join("\n");
    const removed = tab.bookmarks.length;
    tab.bookmarks = [];
    this.mainEditor.setDocument(kept, tab.language, tab.lineEnding, this.settings, []);
    tab.content = kept;
    tab.dirty = true;
    this.renderTabs();
    this.renderStatusBar();
    this.renderBookmarksSidebar();
    this.toast(`ブックマーク行 ${removed} 件を削除しました`);
  }

  // ==================== 矩形ペースト・連番挿入・行頭/行末一括 ====================

  private async pasteRectangularFromClipboard(): Promise<void> {
    if (!this.mainEditor) return;
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) {
        this.toast("クリップボードにテキストがありません");
        return;
      }
      const n = this.mainEditor.pasteRectangular(clip);
      this.toast(`矩形ペーストで ${n} 行へ縦貼り付けしました`);
    } catch {
      const manual = prompt("矩形ペーストする複数行テキストを貼り付けてください:");
      if (manual) {
        const n = this.mainEditor.pasteRectangular(manual);
        this.toast(`矩形ペーストで ${n} 行へ縦貼り付けしました`);
      }
    }
  }

  private openSequenceModal(): void {
    if (!this.mainEditor) return;
    this.showModal(
      "連番の一括挿入",
      `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
        <div class="yz-field"><label>開始番号</label><input type="number" class="yz-input" id="seq-start" value="1" /></div>
        <div class="yz-field"><label>増分 (ステップ)</label><input type="number" class="yz-input" id="seq-step" value="1" /></div>
        <div class="yz-field"><label>0埋め桁数 (0で無効)</label><input type="number" class="yz-input" id="seq-pad" value="3" min="0" max="12" /></div>
        <div class="yz-field"><label>未選択時の生成行数</label><input type="number" class="yz-input" id="seq-count" value="10" min="1" max="10000" /></div>
        <div class="yz-field"><label>接頭辞 (例: ID_)</label><input type="text" class="yz-input" id="seq-prefix" value="" /></div>
        <div class="yz-field"><label>接尾辞 (例: : )</label><input type="text" class="yz-input" id="seq-suffix" value=". " /></div>
      </div>
      <div class="yz-row" style="justify-content:flex-end;">
        <button class="yz-btn yz-btn-accent" id="seq-apply">連番を挿入</button>
      </div>
    `
    );
    document.getElementById("seq-apply")!.addEventListener("click", () => {
      const n = this.mainEditor!.insertSequenceNumbers({
        start: Number((document.getElementById("seq-start") as HTMLInputElement).value) || 1,
        step: Number((document.getElementById("seq-step") as HTMLInputElement).value) || 1,
        padWidth: Math.max(0, Number((document.getElementById("seq-pad") as HTMLInputElement).value) || 0),
        countIfNoSelection: Math.max(1, Number((document.getElementById("seq-count") as HTMLInputElement).value) || 10),
        prefix: (document.getElementById("seq-prefix") as HTMLInputElement).value,
        suffix: (document.getElementById("seq-suffix") as HTMLInputElement).value,
      });
      this.closeModal();
      this.toast(`${n} 行に連番を挿入しました`);
    });
  }

  private openPrefixSuffixModal(): void {
    if (!this.mainEditor) return;
    this.showModal(
      "行頭・行末へ文字列を一括挿入",
      `
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
        選択範囲の各行（未選択時は全行）の行頭・行末へ指定文字列を一括追記します。
      </div>
      <div class="yz-field" style="margin-bottom:8px;">
        <label>行頭へ挿入する文字列（例: - , &gt; , "）</label>
        <input type="text" class="yz-input" id="ps-prefix" placeholder="例: - " />
      </div>
      <div class="yz-field" style="margin-bottom:10px;">
        <label>行末へ挿入する文字列（例: , , ; , "）</label>
        <input type="text" class="yz-input" id="ps-suffix" placeholder="例: ," />
      </div>
      <div class="yz-row" style="justify-content:flex-end;">
        <button class="yz-btn yz-btn-accent" id="ps-apply">一括挿入を実行</button>
      </div>
    `
    );
    (document.getElementById("ps-prefix") as HTMLInputElement).focus();
    document.getElementById("ps-apply")!.addEventListener("click", () => {
      const prefix = (document.getElementById("ps-prefix") as HTMLInputElement).value;
      const suffix = (document.getElementById("ps-suffix") as HTMLInputElement).value;
      const n = this.mainEditor!.insertPrefixSuffix(prefix, suffix);
      this.closeModal();
      this.toast(`${n} 行に行頭・行末文字列を挿入しました`);
    });
  }

  // ==================== 16進バイナリダンプ（Hex Viewer） ====================

  private async openHexModal(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) return;

    let currentOffset = 0;
    const pageSize = 4096;

    const loadAndRender = async () => {
      const out = document.getElementById("hex-output");
      const meta = document.getElementById("hex-meta");
      if (!out || !meta) return;
      try {
        const useDisk = tab.isLargeFile && tab.path && isTauriRuntime();
        const res = useDisk
          ? await backend.getFileHexDump(tab.path!, currentOffset, pageSize)
          : await backend.getTextHexDump(tab.content, tab.encoding, tab.lineEnding, 16384);

        meta.textContent = `表示: ${res.offset.toLocaleString()} 〜 ${(res.offset + res.length).toLocaleString()} / 全 ${res.totalBytes.toLocaleString()} バイト（${tab.encoding} / ${tab.lineEnding}）`;

        const rowsHtml = res.rows
          .map((row) => {
            const left = row.hexBytes.slice(0, 8).join(" ").padEnd(23, " ");
            const right = row.hexBytes.slice(8).join(" ").padEnd(23, " ");
            return `
              <div class="yz-hex-row">
                <span class="yz-hex-offset">${row.offset}</span>
                <span class="yz-hex-bytes">${left}  ${right}</span>
                <span class="yz-hex-ascii">${escapeHtml(row.ascii)}</span>
              </div>
            `;
          })
          .join("");

        out.innerHTML = `
          <div class="yz-hex-table">
            <div class="yz-hex-row header">
              <span>OFFSET</span>
              <span>00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</span>
              <span>ASCII</span>
            </div>
            ${rowsHtml || `<div class="yz-empty-hint">データが空です</div>`}
          </div>
        `;
      } catch (err) {
        out.innerHTML = `<div class="yz-empty-hint">${escapeHtml(String(err))}</div>`;
      }
    };

    this.showModal(
      `16進バイナリダンプ — ${tab.title}`,
      `
      <div class="yz-row" style="justify-content:space-between;margin-bottom:8px;">
        <span id="hex-meta" style="font-size:12px;color:var(--text-secondary);">読込中...</span>
        ${
          tab.isLargeFile && tab.path
            ? `<div class="yz-row">
                <button class="yz-btn yz-btn-sm" id="hex-prev">◀ 前 4KB</button>
                <button class="yz-btn yz-btn-sm" id="hex-next">次 4KB ▶</button>
              </div>`
            : ""
        }
      </div>
      <div id="hex-output"></div>
      `,
      true
    );

    document.getElementById("hex-prev")?.addEventListener("click", () => {
      currentOffset = Math.max(0, currentOffset - pageSize);
      void loadAndRender();
    });
    document.getElementById("hex-next")?.addEventListener("click", () => {
      currentOffset += pageSize;
      void loadAndRender();
    });

    await loadAndRender();
  }

  // ==================== CSV / TSV テーブルビュー ====================

  private openCsvModal(): void {
    const tab = this.getActiveTab();
    if (!tab || tab.isLargeFile) {
      this.toast("通常モードの CSV / TSV タブで利用できます");
      return;
    }

    let delimiter: "," | "\t" = detectDelimiter(tab.content);
    let sortCol = -1;
    let sortAsc = true;

    this.showModal(
      `CSV / TSV テーブルビュー — ${tab.title}`,
      `
      <div class="yz-row" style="margin-bottom:8px;flex-wrap:wrap;">
        <select class="yz-select" id="csv-delim">
          <option value="," ${delimiter === "," ? "selected" : ""}>区切り: カンマ (CSV)</option>
          <option value="\t" ${delimiter === "\t" ? "selected" : ""}>区切り: タブ (TSV)</option>
        </select>
        <input type="text" class="yz-input" id="csv-filter" placeholder="行データを検索フィルタ..." style="flex:1;" />
        <button class="yz-btn yz-btn-sm yz-btn-accent" id="csv-align-btn">本文を縦列揃え整形</button>
      </div>
      <div id="csv-meta" style="font-size:11.5px;color:var(--text-secondary);margin-bottom:6px;"></div>
      <div class="yz-csv-wrap" id="csv-table-host"></div>
      `,
      true
    );

    const delimSel = document.getElementById("csv-delim") as HTMLSelectElement;
    const filterInput = document.getElementById("csv-filter") as HTMLInputElement;
    const metaEl = document.getElementById("csv-meta")!;
    const hostEl = document.getElementById("csv-table-host")!;

    const renderTable = () => {
      const rows = parseDelimitedText(tab.content, delimiter);
      if (rows.length === 0) {
        hostEl.innerHTML = `<div class="yz-empty-hint">データがありません</div>`;
        return;
      }
      const header = rows[0];
      let body = rows.slice(1);
      const q = filterInput.value.trim().toLowerCase();
      if (q) {
        body = body.filter((r) => r.some((cell) => cell.toLowerCase().includes(q)));
      }
      if (sortCol >= 0) {
        body = [...body].sort((a, b) => {
          const va = a[sortCol] ?? "";
          const vb = b[sortCol] ?? "";
          const na = Number(va);
          const nb = Number(vb);
          const cmp =
            !Number.isNaN(na) && !Number.isNaN(nb) && va !== "" && vb !== ""
              ? na - nb
              : va.localeCompare(vb, "ja");
          return sortAsc ? cmp : -cmp;
        });
      }

      const displayBody = body.slice(0, 2000);
      metaEl.textContent = `${header.length} 列 × ${body.length.toLocaleString()} 行（ヘッダクリックで昇順/降順ソート${
        body.length > 2000 ? " ※先頭 2,000 行を表示" : ""
      }）`;

      hostEl.innerHTML = `
        <table class="yz-csv-table">
          <thead>
            <tr>
              <th>#</th>
              ${header
                .map(
                  (h, i) =>
                    `<th data-col="${i}">${escapeHtml(h || `Col ${i + 1}`)} ${
                      sortCol === i ? (sortAsc ? "▲" : "▼") : ""
                    }</th>`
                )
                .join("")}
            </tr>
          </thead>
          <tbody>
            ${displayBody
              .map(
                (r, rIdx) => `
              <tr>
                <td style="color:var(--text-muted);">${rIdx + 2}</td>
                ${header.map((_h, cIdx) => `<td>${escapeHtml(r[cIdx] ?? "")}</td>`).join("")}
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      `;

      hostEl.querySelectorAll<HTMLElement>("th[data-col]").forEach((th) => {
        th.addEventListener("click", () => {
          const col = Number(th.dataset.col);
          if (sortCol === col) sortAsc = !sortAsc;
          else {
            sortCol = col;
            sortAsc = true;
          }
          renderTable();
        });
      });
    };

    delimSel.addEventListener("change", () => {
      delimiter = delimSel.value === "\t" ? "\t" : ",";
      sortCol = -1;
      renderTable();
    });
    filterInput.addEventListener("input", renderTable);
    document.getElementById("csv-align-btn")!.addEventListener("click", () => {
      this.mainEditor?.alignCsvInEditor(delimiter);
      this.closeModal();
      this.toast("本文を全角幅対応の縦列揃えに整形しました");
    });

    renderTable();
  }

  // ==================== キーバインド編集 & プリセット切替 ====================

  private openKeybindingsModal(): void {
    const renderBody = () => {
      const preset = this.keymap.getPreset();
      const bindings = this.keymap.getBindings();
      this.showModal(
        "キーバインド設定",
        `
        <div class="yz-row" style="margin-bottom:10px;">
          <button class="yz-btn ${preset === "standard" ? "yz-btn-accent" : ""}" id="km-standard" style="flex:1;">
            標準プリセット (Ctrl+R 置換 / Ctrl+G 行移動)
          </button>
          <button class="yz-btn ${preset === "classic" ? "yz-btn-accent" : ""}" id="km-classic" style="flex:1;">
            クラシック Windows プリセット (Ctrl+G Grep / Ctrl+J 行移動)
          </button>
        </div>
        <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:8px;">
          各行のショートカットボタンを押してから新しいキーを押すと、リアルタイムに再割り当てできます。
        </div>
        <div id="km-list" style="display:flex;flex-direction:column;">
          ${bindings
            .map(
              (b) => `
            <div class="yz-keymap-row">
              <span>${escapeHtml(b.label)}</span>
              <button class="yz-btn yz-btn-sm" data-rebind="${b.command}">${escapeHtml(b.shortcut || "未設定")}</button>
            </div>
          `
            )
            .join("")}
        </div>
      `
      );

      const switchPreset = (p: KeymapPreset) => {
        this.keymap.applyPreset(p);
        this.updateToolbarStates();
        renderBody();
        this.toast(
          p === "classic"
            ? "クラシック Windows キーバインドに切り替えました"
            : "標準キーバインドに切り替えました"
        );
      };

      document.getElementById("km-standard")!.addEventListener("click", () => switchPreset("standard"));
      document.getElementById("km-classic")!.addEventListener("click", () => switchPreset("classic"));

      this.modalHostEl.querySelectorAll<HTMLButtonElement>("[data-rebind]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cmd = btn.dataset.rebind!;
          btn.textContent = "キーを入力...";
          btn.classList.add("yz-btn-accent");
          document.body.dataset.capturingKey = "1";

          const onKey = (ev: KeyboardEvent) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.key === "Escape") {
              cleanup();
              renderBody();
              return;
            }
            const combo = eventToShortcut(ev);
            if (!combo) return;
            this.keymap.updateShortcut(cmd, combo);
            cleanup();
            renderBody();
            this.toast(`ショートカットを ${combo} に変更しました`);
          };
          const cleanup = () => {
            delete document.body.dataset.capturingKey;
            window.removeEventListener("keydown", onKey, true);
          };
          window.addEventListener("keydown", onKey, true);
        });
      });
    };

    renderBody();
  }

  private openWrapSettingsModal(): void {
    const cur = this.settings.wrapMode;
    this.showModal(
      "折り返し設定",
      `
      <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px;">
        <button class="yz-cmd-item ${cur === "window" ? "selected" : ""}" data-wrap-mode="window">
          <span>ウィンドウ右端に合わせて折り返す（リアルタイム追従）</span>
          <span>${cur === "window" ? "✓ 現在" : ""}</span>
        </button>
        <button class="yz-cmd-item ${cur === "column" ? "selected" : ""}" data-wrap-mode="column">
          <span>指定桁数で折り返す（固定桁モード）</span>
          <span>${cur === "column" ? "✓ 現在" : ""}</span>
        </button>
        <button class="yz-cmd-item ${cur === "none" ? "selected" : ""}" data-wrap-mode="none">
          <span>折り返さない（横スクロール表示）</span>
          <span>${cur === "none" ? "✓ 現在" : ""}</span>
        </button>
      </div>
      <div class="yz-row" style="border-top:1px solid var(--border);padding-top:10px;">
        <label style="font-size:12px;color:var(--text-secondary);">指定折り返し桁数:</label>
        <input type="number" class="yz-input" id="wrap-col-input" value="${this.settings.rulerColumn}" min="40" max="400" style="width:90px;" />
        <button class="yz-btn yz-btn-accent" id="wrap-col-apply">この桁数で折り返す</button>
      </div>
    `
    );

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-wrap-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.wrapMode as WrapMode;
        this.closeModal();
        this.setWrapMode(mode);
      });
    });

    document.getElementById("wrap-col-apply")!.addEventListener("click", () => {
      const col = Math.max(40, Math.min(400, Number((document.getElementById("wrap-col-input") as HTMLInputElement).value) || 100));
      this.settings.rulerColumn = col;
      this.closeModal();
      this.setWrapMode("column");
    });
  }

  // ==================== サイドバー幅・セッション復元・最近開いたファイル ====================

  private applySidebarWidth(): void {
    const w = Math.max(180, Math.min(640, this.settings.sidebarWidth || 300));
    this.sidebarEl.style.width = `${w}px`;
  }

  private scheduleSessionSave(): void {
    if (this.sessionTimer) window.clearTimeout(this.sessionTimer);
    this.sessionTimer = window.setTimeout(() => this.saveSessionNow(), 600);
  }

  private saveSessionNow(): void {
    try {
      const savedTabs: SavedSessionTab[] = this.tabs
        .filter((t) => !t.isLargeFile || Boolean(t.path))
        .slice(0, 30)
        .map((t) => ({
          path: t.path,
          title: t.title,
          // 未保存または無題タブは 256KB まで内容を自動バックアップ保存
          content: (!t.path || t.dirty) && t.content.length <= 262_144 ? t.content : undefined,
          encoding: t.encoding,
          lineEnding: t.lineEnding,
          language: t.language,
          cursorLine: t.cursorLine,
          bookmarks: t.bookmarks,
        }));
      const activeIdx = Math.max(
        0,
        this.tabs.findIndex((t) => t.id === this.activeTabId)
      );
      const payload: SavedSession = {
        activeIdx,
        workspaceRootDir: this.workspaceRootDir,
        tabs: savedTabs,
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
  }

  private async restoreSession(): Promise<boolean> {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return false;
      const session = JSON.parse(raw) as SavedSession;
      if (!session || !Array.isArray(session.tabs) || session.tabs.length === 0) return false;
      if (session.workspaceRootDir) this.workspaceRootDir = session.workspaceRootDir;

      for (const st of session.tabs) {
        if (st.path && isTauriRuntime()) {
          try {
            const res = await backend.openFile(st.path, st.encoding);
            const stamp = await backend.getFileStamp(st.path);
            const useDraft = typeof st.content === "string" && !res.isLargeFile && st.content !== (res.content ?? "");
            const content = useDraft ? st.content! : res.content ?? "";
            this.tabs.push({
              id: `tab-${this.tabSeq++}`,
              bufferId: res.bufferId,
              title: res.fileName,
              path: res.path,
              content,
              savedContent: res.content ?? "",
              encoding: res.encoding,
              lineEnding: st.lineEnding ?? res.lineEnding,
              language: st.language ?? detectLanguageFromFileName(res.fileName),
              dirty: useDraft,
              isLargeFile: res.isLargeFile,
              totalLines: res.totalLines,
              totalChars: content.length,
              sizeBytes: res.sizeBytes,
              hadDecodeErrors: res.hadDecodeErrors,
              cursorLine: st.cursorLine || 1,
              cursorCol: 1,
              selectionChars: 0,
              selectionLines: 0,
              scrollTop: 0,
              bookmarks: Array.isArray(st.bookmarks) ? st.bookmarks : [],
              fileMtimeMs: stamp.modifiedMs,
              externalModified: false,
              tailEnabled: false,
            });
          } catch {
            // 移動・削除済みファイルは静かにスキップ
          }
        } else if (typeof st.content === "string") {
          const bufId = await backend.createEmptyBuffer();
          this.tabs.push({
            id: `tab-${this.tabSeq++}`,
            bufferId: bufId,
            title: st.title || "無題.txt",
            path: null,
            content: st.content,
            savedContent: st.content,
            encoding: st.encoding || "UTF-8",
            lineEnding: st.lineEnding || "CRLF",
            language: st.language || "plaintext",
            dirty: false,
            isLargeFile: false,
            totalLines: st.content.split("\n").length,
            totalChars: st.content.length,
            sizeBytes: new TextEncoder().encode(st.content).length,
            hadDecodeErrors: false,
            cursorLine: st.cursorLine || 1,
            cursorCol: 1,
            selectionChars: 0,
            selectionLines: 0,
            scrollTop: 0,
            bookmarks: Array.isArray(st.bookmarks) ? st.bookmarks : [],
            fileMtimeMs: 0,
            externalModified: false,
            tailEnabled: false,
          });
        }
      }

      if (this.tabs.length === 0) return false;
      const targetIdx = Math.min(session.activeIdx ?? 0, this.tabs.length - 1);
      this.activeTabId = this.tabs[targetIdx].id;
      return true;
    } catch {
      return false;
    }
  }

  private loadRecentFiles(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_FILES_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr.filter((x): x is string => typeof x === "string");
      }
    } catch {
      // ignore
    }
    return [];
  }

  private recordRecentFile(filePath: string): void {
    this.recentFiles = [filePath, ...this.recentFiles.filter((p) => p !== filePath)].slice(0, 20);
    try {
      localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(this.recentFiles));
    } catch {
      // ignore
    }
  }

  private openRecentFilesModal(): void {
    this.showModal(
      "最近開いたファイル",
      this.recentFiles.length === 0
        ? `<div class="yz-empty-hint">まだ最近開いたローカルファイルの履歴がありません。</div>`
        : `<div style="display:flex;flex-direction:column;gap:4px;">
            ${this.recentFiles
              .map(
                (p, idx) => `
              <button class="yz-cmd-item" data-recent-idx="${idx}">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p)}</span>
              </button>
            `
              )
              .join("")}
            <div class="yz-row" style="justify-content:flex-end;margin-top:8px;">
              <button class="yz-btn yz-btn-sm yz-btn-danger" id="recent-clear-btn">履歴をクリア</button>
            </div>
          </div>`
    );

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-recent-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = this.recentFiles[Number(btn.dataset.recentIdx)];
        this.closeModal();
        if (p) void this.openNativePath(p);
      });
    });
    document.getElementById("recent-clear-btn")?.addEventListener("click", () => {
      this.recentFiles = [];
      localStorage.removeItem(RECENT_FILES_KEY);
      this.closeModal();
      this.toast("最近開いたファイル履歴をクリアしました");
    });
  }

  private async createTabWithText(title: string, text: string, language: LanguageId = "plaintext"): Promise<void> {
    const bufId = await backend.createEmptyBuffer();
    const tab: DocumentTab = {
      id: `tab-${this.tabSeq++}`,
      bufferId: bufId,
      title,
      path: null,
      content: text,
      savedContent: text,
      encoding: "UTF-8",
      lineEnding: "CRLF",
      language,
      dirty: true,
      isLargeFile: false,
      totalLines: text.split("\n").length,
      totalChars: text.length,
      sizeBytes: new TextEncoder().encode(text).length,
      hadDecodeErrors: false,
      cursorLine: 1,
      cursorCol: 1,
      selectionChars: 0,
      selectionLines: 0,
      scrollTop: 0,
      bookmarks: [],
      fileMtimeMs: 0,
      externalModified: false,
      tailEnabled: false,
    };
    this.tabs.push(tab);
    this.switchTab(tab.id);
  }

  // ==================== 外部変更の自動検知 ＆ Tail 自動追従モード ====================

  private startExternalWatchLoop(): void {
    if (!isTauriRuntime()) return;
    if (this.watchTimer) window.clearInterval(this.watchTimer);
    this.watchTimer = window.setInterval(() => {
      void this.pollExternalChanges();
    }, 1500);
  }

  private async pollExternalChanges(): Promise<void> {
    const active = this.getActiveTab();
    const targets = this.tabs.filter((t) => Boolean(t.path) && (t.id === active?.id || t.tailEnabled));
    for (const tab of targets) {
      if (!tab.path) continue;
      const stamp = await backend.getFileStamp(tab.path);
      if (!stamp.exists || stamp.modifiedMs === 0) continue;
      if (tab.fileMtimeMs === 0) {
        tab.fileMtimeMs = stamp.modifiedMs;
        continue;
      }
      if (stamp.modifiedMs !== tab.fileMtimeMs) {
        tab.fileMtimeMs = stamp.modifiedMs;
        if (tab.tailEnabled) {
          await this.reloadTabFromDisk(tab, true);
        } else {
          tab.externalModified = true;
          if (tab.id === this.activeTabId) this.updateExternalBanner();
        }
      }
    }
  }

  private updateExternalBanner(): void {
    const tab = this.getActiveTab();
    const show = Boolean(tab?.externalModified);
    this.extBannerEl.classList.toggle("hidden", !show);
  }

  private async reloadTabFromDisk(tab: DocumentTab, scrollBottom: boolean): Promise<void> {
    if (!tab.path) return;
    try {
      const prevBufferId = tab.bufferId;
      const res = await backend.openFile(tab.path, tab.encoding);
      await backend.closeBuffer(prevBufferId);

      tab.bufferId = res.bufferId;
      tab.content = res.content ?? "";
      tab.savedContent = res.content ?? "";
      tab.isLargeFile = res.isLargeFile;
      tab.totalLines = res.totalLines;
      tab.totalChars = res.totalChars;
      tab.sizeBytes = res.sizeBytes;
      tab.dirty = false;
      tab.externalModified = false;

      if (tab.id === this.activeTabId) {
        if (tab.isLargeFile) {
          this.mountActiveTab();
          if (scrollBottom) this.largeViewer?.goToLine(tab.totalLines);
        } else if (this.mainEditor) {
          const prevScroll = this.mainEditor.getScrollTop();
          this.mainEditor.setDocument(tab.content, tab.language, tab.lineEnding, this.settings, tab.bookmarks);
          if (scrollBottom) {
            this.mainEditor.scrollToBottom();
          } else {
            this.mainEditor.setScrollTop(prevScroll);
          }
        }
        this.updateExternalBanner();
        this.renderTabs();
        this.renderStatusBar();
        if (this.mdPreviewEnabled) this.refreshMdPreview();
      }
      if (!scrollBottom) {
        this.toast(`ディスクから再読み込みしました: ${tab.title}`);
      }
    } catch (err) {
      this.toast(`再読み込みエラー: ${String(err)}`);
    }
  }

  private toggleTailMode(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    if (!tab.path) {
      this.toast("Tail モードは保存済みのローカルファイルで利用できます");
      return;
    }
    tab.tailEnabled = !tab.tailEnabled;
    this.updateToolbarStates();
    if (tab.tailEnabled) {
      this.toast(`Tail 自動追従モードを ON にしました（${tab.title}）`);
      if (tab.isLargeFile) this.largeViewer?.goToLine(tab.totalLines);
      else this.mainEditor?.scrollToBottom();
    } else {
      this.toast("Tail 自動追従モードを OFF にしました");
    }
    this.renderStatusBar();
  }

  // ==================== Markdown ライブプレビュー ＆ JSON ツール ====================

  private toggleMdPreview(): void {
    this.mdPreviewEnabled = !this.mdPreviewEnabled;
    if (this.mdPreviewEnabled) {
      if (this.splitEditor) {
        this.splitEditor.destroy();
        this.splitEditor = null;
      }
      this.splitEnabled = true;
      this.secondaryPaneEl.classList.remove("hidden");
      document.getElementById("secondary-tab-select")?.classList.add("hidden");
      this.refreshMdPreview();
    } else {
      this.splitEnabled = false;
      this.secondaryPaneEl.classList.add("hidden");
      document.getElementById("secondary-tab-select")?.classList.remove("hidden");
    }
    this.updateToolbarStates();
  }

  private refreshMdPreview(): void {
    if (!this.mdPreviewEnabled) return;
    const tab = this.getActiveTab();
    if (!tab) return;
    this.secondaryTitleEl.textContent = `Markdown プレビュー — ${tab.title}`;
    this.secondaryMountEl.innerHTML = `<article class="yz-md-preview">${renderMarkdownHtml(tab.content)}</article>`;
  }

  private runJsonTool(mode: "format" | "minify" | "validate"): void {
    const tab = this.getActiveTab();
    if (!tab || !this.mainEditor || tab.isLargeFile) return;

    const res = validateAndFormatJson(tab.content, this.settings.tabSize);
    if (!res.ok) {
      const loc = res.errorLine ? ` (行 ${res.errorLine}, 列 ${res.errorCol ?? 1})` : "";
      this.toast(`JSON 構文エラー${loc}: ${res.errorMessage}`);
      if (res.errorLine) {
        this.mainEditor.goToLine(res.errorLine, res.errorCol ?? 1);
      }
      return;
    }

    if (mode === "validate") {
      this.toast("JSON 構文は正常です");
      return;
    }
    const next = mode === "format" ? res.formatted! : res.minified!;
    this.mainEditor.setDocument(next, "json", tab.lineEnding, this.settings, tab.bookmarks);
    tab.content = next;
    tab.language = "json";
    tab.dirty = true;
    this.renderTabs();
    this.renderStatusBar();
    this.toast(mode === "format" ? "JSON を綺麗に整形しました" : "JSON を 1 行に圧縮しました");
  }

  // ==================== タブ右クリック コンテキストメニュー ====================

  private closeContextMenu(): void {
    if (this.ctxMenuEl) {
      this.ctxMenuEl.remove();
      this.ctxMenuEl = null;
    }
  }

  /** 右上ツール＆設定のフロストガラス・プルダウンメニュー */
  private showToolsPopover(rightX: number, topY: number): void {
    this.closeContextMenu();
    const tab = this.getActiveTab();
    const loc = this.getLocale();
    const menu = document.createElement("div");
    menu.className = "yz-ctx-menu";
    menu.style.minWidth = "256px";
    menu.style.left = `${Math.max(10, Math.min(rightX - 256, window.innerWidth - 268))}px`;
    menu.style.top = `${topY}px`;

    const addItem = (iconHtml: string, label: string, shortcut: string, onClick: () => void, active = false) => {
      const btn = document.createElement("button");
      btn.className = "yz-ctx-item";
      if (active) btn.style.color = "var(--accent)";
      btn.innerHTML = `
        <span class="yz-ctx-item-left">${iconHtml}<span>${escapeHtml(label)}</span></span>
        ${shortcut ? `<span class="yz-kbd">${escapeHtml(shortcut)}</span>` : ""}
      `;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.closeContextMenu();
        onClick();
      });
      menu.appendChild(btn);
    };
    const addSep = () => {
      const s = document.createElement("div");
      s.className = "yz-ctx-sep";
      menu.appendChild(s);
    };

    addItem(icons.save(14), t(loc, "menuSaveAs"), this.keymap.getShortcut("saveAs"), () => void this.saveActiveTab(true));
    addItem(icons.history(14), t(loc, "menuRecent"), "", () => this.openRecentFilesModal());
    addSep();
    addItem(icons.replace(14), t(loc, "menuFindReplace"), this.keymap.getShortcut("toggleReplace"), () => this.openFindBar(true));
    addItem(icons.goto(14), t(loc, "menuGoto"), this.keymap.getShortcut("gotoLine"), () => this.openGotoLineModal());
    addItem(icons.diff(14), t(loc, "menuDiff"), this.keymap.getShortcut("openDiff"), () => void this.openDiffModal());
    addItem(icons.hex(14), t(loc, "menuHex"), this.keymap.getShortcut("openHex"), () => void this.openHexModal());
    addItem(icons.table(14), t(loc, "menuCsv"), this.keymap.getShortcut("openCsvView"), () => this.openCsvModal());
    addSep();
    addItem(
      icons.radio(14),
      tab?.tailEnabled ? t(loc, "menuTailOn") : t(loc, "menuTailOff"),
      "",
      () => this.toggleTailMode(),
      Boolean(tab?.tailEnabled)
    );
    addItem(
      this.macroEngine.isRecording() ? icons.stop(14) : icons.record(14),
      this.macroEngine.isRecording() ? t(loc, "menuMacroStop") : t(loc, "menuMacroStart"),
      "",
      () => void this.executeCommand("toggleMacroRec"),
      this.macroEngine.isRecording()
    );
    addSep();
    addItem(icons.type(14), t(loc, "menuFont", { size: this.settings.fontSize }), "", () => this.openFontModal());
    addItem(
      icons.keyboard(14),
      t(loc, "menuKeymap", {
        preset: this.keymap.getPreset() === "classic" ? t(loc, "menuKeymapClassic") : t(loc, "menuKeymapStd"),
      }),
      "",
      () => this.openKeybindingsModal()
    );
    addItem(icons.wrap(14), t(loc, "menuWrap"), "", () => this.openWrapSettingsModal());
    addItem(
      icons.sliders(14),
      t(loc, "menuUiLang", { lang: loc === "ja" ? "日本語" : "English" }),
      "",
      () => this.openLanguageUiModal()
    );
    addItem(
      icons.eye(14),
      this.focusMode ? t(loc, "menuFocusExit") : t(loc, "menuFocusEnter"),
      this.keymap.getShortcut("toggleFocusMode"),
      () => this.toggleFocusMode(),
      this.focusMode
    );

    document.body.appendChild(menu);
    this.ctxMenuEl = menu;
  }

  private openLanguageUiModal(): void {
    const loc = this.getLocale();
    const cur = this.settings.locale;
    this.showModal(
      t(loc, "uiLangModalTitle"),
      `
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
        ${t(loc, "uiLangModalDesc")}
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        <button class="yz-cmd-item ${cur === "auto" ? "selected" : ""}" data-ui-locale="auto">
          <span>${t(loc, "uiLangAuto")}</span>
          <span>${cur === "auto" ? t(loc, "uiLangCurrent") : ""}</span>
        </button>
        <button class="yz-cmd-item ${cur === "ja" ? "selected" : ""}" data-ui-locale="ja">
          <span>${t(loc, "uiLangJa")}</span>
          <span>${cur === "ja" ? t(loc, "uiLangCurrent") : ""}</span>
        </button>
        <button class="yz-cmd-item ${cur === "en" ? "selected" : ""}" data-ui-locale="en">
          <span>${t(loc, "uiLangEn")}</span>
          <span>${cur === "en" ? t(loc, "uiLangCurrent") : ""}</span>
        </button>
      </div>
    `
    );

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-ui-locale]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.dataset.uiLocale as UiLocale;
        this.settings.locale = chosen;
        this.saveSettings();
        this.closeModal();

        const nextLoc = this.getLocale();
        // 未編集のウェルカムタブも新言語へ追従
        const active = this.getActiveTab();
        if (
          active &&
          !active.path &&
          !active.dirty &&
          (active.title === "ようこそ.md" || active.title === "Welcome.md")
        ) {
          const w = getWelcomeDoc(nextLoc);
          active.title = w.title;
          active.content = w.content;
          active.savedContent = w.content;
          active.totalLines = w.content.split("\n").length;
          active.totalChars = w.content.length;
        }

        // UI をリロードなしで全面再描画
        this.mainEditor?.destroy();
        this.mainEditor = null;
        this.largeViewer?.destroy();
        this.largeViewer = null;
        this.splitEditor?.destroy();
        this.splitEditor = null;

        this.renderShell();
        this.applySidebarWidth();
        this.mountActiveTab();
        if (this.mdPreviewEnabled) {
          this.secondaryPaneEl.classList.remove("hidden");
          document.getElementById("secondary-tab-select")?.classList.add("hidden");
          this.refreshMdPreview();
        } else if (this.splitEnabled) {
          this.secondaryPaneEl.classList.remove("hidden");
          this.mountSecondaryPane();
        }
        this.renderTabs();
        this.renderSidebar();
        this.renderStatusBar();
        this.updateToolbarStates();
        this.updateExternalBanner();
        this.toast(t(nextLoc, "uiLangSwitchedToast"));
      });
    });
  }

  private showTabContextMenu(tab: DocumentTab, x: number, y: number): void {
    this.closeContextMenu();
    const menu = document.createElement("div");
    menu.className = "yz-ctx-menu";
    menu.style.left = `${Math.min(x, window.innerWidth - 220)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - 260)}px`;

    const addItem = (label: string, onClick: () => void, disabled = false) => {
      const btn = document.createElement("button");
      btn.className = "yz-ctx-item";
      btn.textContent = label;
      btn.disabled = disabled;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.closeContextMenu();
        onClick();
      });
      menu.appendChild(btn);
    };
    const addSep = () => {
      const s = document.createElement("div");
      s.className = "yz-ctx-sep";
      menu.appendChild(s);
    };

    addItem("このタブを閉じる", () => void this.closeTab(tab.id));
    addItem(
      "他のタブをすべて閉じる",
      () => void this.closeOtherTabs(tab.id),
      this.tabs.length <= 1
    );
    addItem(
      "右側のタブをすべて閉じる",
      () => void this.closeTabsToRight(tab.id),
      this.tabs.findIndex((t) => t.id === tab.id) === this.tabs.length - 1
    );
    addSep();
    addItem(
      "フルパスをコピー",
      async () => {
        if (!tab.path) return;
        await navigator.clipboard.writeText(tab.path);
        this.toast("ファイルパスをコピーしました");
      },
      !tab.path
    );
    addItem(
      "エクスプローラで表示",
      async () => {
        if (!tab.path) return;
        try {
          await backend.revealInExplorer(tab.path);
        } catch (err) {
          this.toast(String(err));
        }
      },
      !tab.path || !isTauriRuntime()
    );
    addSep();
    addItem("文字コードを変更 / 再読込...", () => {
      this.switchTab(tab.id);
      this.openEncodingModal();
    });
    addItem(
      "分割ペインで開く",
      () => {
        this.secondaryTabId = tab.id;
        if (!this.splitEnabled || this.mdPreviewEnabled) {
          this.mdPreviewEnabled = false;
          this.splitEnabled = false;
          this.toggleSplitPane();
        } else {
          this.mountSecondaryPane();
        }
      },
      tab.isLargeFile
    );

    document.body.appendChild(menu);
    this.ctxMenuEl = menu;
  }

  private async closeOtherTabs(keepId: string): Promise<void> {
    const others = this.tabs.filter((t) => t.id !== keepId).map((t) => t.id);
    for (const id of others) {
      await this.closeTab(id);
    }
  }

  private async closeTabsToRight(tabId: string): Promise<void> {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const targets = this.tabs.slice(idx + 1).map((t) => t.id);
    for (const id of targets) {
      await this.closeTab(id);
    }
  }

  // ==================== フォント選択モーダル ====================

  private openFontModal(): void {
    const cur = this.settings.fontFamily || FONT_PRESETS[0].value;
    this.showModal(
      "エディタフォント・文字サイズ",
      `
      <div class="yz-row" style="justify-content:space-between;margin-bottom:12px;padding:8px 10px;border-radius:8px;background:var(--bg-segment);">
        <span style="font-size:12.5px;color:var(--text-secondary);">文字サイズ: <strong id="font-size-disp" style="color:var(--text-primary);">${this.settings.fontSize} px</strong></span>
        <div class="yz-row">
          <button class="yz-btn yz-btn-sm" id="font-modal-dec">小さく</button>
          <button class="yz-btn yz-btn-sm" id="font-modal-inc">大きく</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;margin-bottom:12px;">
        ${FONT_PRESETS.map(
          (f, i) => `
          <button class="yz-cmd-item ${cur === f.value ? "selected" : ""}" data-font-idx="${i}">
            <span style="font-family:${escapeHtml(f.value)};">${escapeHtml(f.label)}</span>
            <span>${cur === f.value ? "✓ 現在" : ""}</span>
          </button>
        `
        ).join("")}
      </div>
      <div class="yz-field">
        <label>カスタム font-family 指定</label>
        <div class="yz-row">
          <input type="text" class="yz-input" id="custom-font-input" value="${escapeHtml(cur)}" />
          <button class="yz-btn yz-btn-accent" id="custom-font-apply">適用</button>
        </div>
      </div>
    `
    );

    const updateSize = (delta: number) => {
      this.settings.fontSize = Math.max(10, Math.min(28, this.settings.fontSize + delta));
      this.saveSettings();
      this.applyEditorSettingsToAll();
      const disp = document.getElementById("font-size-disp");
      if (disp) disp.textContent = `${this.settings.fontSize} px`;
    };
    document.getElementById("font-modal-dec")!.addEventListener("click", () => updateSize(-1));
    document.getElementById("font-modal-inc")!.addEventListener("click", () => updateSize(1));

    const applyFont = (ff: string) => {
      this.settings.fontFamily = ff;
      document.documentElement.style.setProperty("--font-mono", ff);
      this.saveSettings();
      this.applyEditorSettingsToAll();
      this.closeModal();
      this.toast("エディタフォントを変更しました");
    };

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-font-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = FONT_PRESETS[Number(btn.dataset.fontIdx)];
        if (f) applyFont(f.value);
      });
    });
    document.getElementById("custom-font-apply")!.addEventListener("click", () => {
      const val = (document.getElementById("custom-font-input") as HTMLInputElement).value.trim();
      if (val) applyFont(val);
    });
  }

  private showModal(title: string, bodyHtml: string, wide = false): void {
    this.modalHostEl.innerHTML = `
      <div class="yz-modal-backdrop" id="modal-backdrop">
        <div class="yz-modal ${wide ? "yz-modal-wide" : ""}">
          <div class="yz-modal-header">
            <span>${escapeHtml(title)}</span>
            <button class="yz-icon-btn" id="modal-close-btn" style="width:24px;height:24px;" title="閉じる">${icons.x(13)}</button>
          </div>
          <div class="yz-modal-body">${bodyHtml}</div>
        </div>
      </div>
    `;
    document.getElementById("modal-close-btn")!.addEventListener("click", () => this.closeModal());
    document.getElementById("modal-backdrop")!.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) this.closeModal();
    });
  }

  private closeModal(): void {
    this.modalHostEl.innerHTML = "";
    this.mainEditor?.focus();
  }

  private toast(message: string): void {
    const el = document.createElement("div");
    el.className = "yz-toast";
    el.textContent = message;
    this.toastWrapEl.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 3200);
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const app = new NagiApp();
void app.init();
