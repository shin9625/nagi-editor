import "./styles.css";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { backend, isTauriRuntime } from "./backend";
import { NagiCodeEditor } from "./editorCore";
import { LargeFileViewer } from "./largeFileViewer";
import { MacroEngine } from "./macroEngine";
import { detectDelimiter, parseDelimitedText } from "./csvUtils";
import { KeymapManager, eventToShortcut } from "./keybindings";
import { buildStandaloneMarkdownHtml, renderMarkdownHtml, validateAndFormatJson } from "./markdownPreview";
import { icons } from "./icons";
import { getWelcomeDoc, resolveLocale, t, type ResolvedLocale } from "./i18n";
import { computeTextStats, fuzzyScore } from "./textStats";
import { addUserSnippet, deleteUserSnippet, loadUserSnippets } from "./snippets";
import {
  ALL_ENCODINGS,
  ALL_LINE_ENDINGS,
  getLanguageLabel,
  detectLanguageFromFileName,
  formatBytes,
  type DirEntryItem,
  type DocumentTab,
  type EditorSettings,
  type EditorTheme,
  type GrepHit,
  type GrepReplacePreviewResponse,
  type GrepReplaceRequest,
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
  pinned?: boolean;
}

interface ClosedTabRecord {
  path: string | null;
  title: string;
  content: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  language: LanguageId;
  cursorLine: number;
  bookmarks: number[];
  isLargeFile: boolean;
}

interface SavedSession {
  activeIdx: number;
  workspaceRootDir: string;
  tabs: SavedSessionTab[];
}

const FONT_PRESETS: { label: string; labelEn: string; value: string }[] = [
  { label: "標準 (Cascadia Code / BIZ UDGothic)", labelEn: "Default (Cascadia Code / BIZ UDGothic)", value: '"Cascadia Code", "BIZ UDGothic", "MeiryoKe_Console", "Consolas", monospace' },
  { label: "BIZ UDGothic（日本語最優先・高視認性）", labelEn: "BIZ UDGothic (CJK High Legibility)", value: '"BIZ UDGothic", "Consolas", monospace' },
  { label: "Cascadia Code（モダン等幅）", labelEn: "Cascadia Code (Modern Monospace)", value: '"Cascadia Code", "Yu Gothic UI", monospace' },
  { label: "HackGen Console（定番プログラミング）", labelEn: "HackGen Console (Developer Monospace)", value: '"HackGen Console NF", "HackGen Console", "HackGen", "Consolas", monospace' },
  { label: "MeiryoKe_Console（日本語クラシック等幅）", labelEn: "MeiryoKe_Console (Classic CJK Monospace)", value: '"MeiryoKe_Console", "Meiryo", "Consolas", monospace' },
  { label: "MS ゴシック（クラシック完全等幅）", labelEn: "MS Gothic (Classic Fixed-Pitch)", value: '"MS Gothic", "Consolas", monospace' },
  { label: "Consolas（Windows 標準等幅）", labelEn: "Consolas (Windows Standard Monospace)", value: '"Consolas", "BIZ UDGothic", monospace' },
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
  private closedTabs: ClosedTabRecord[] = [];
  private recentCommands: string[] = [];
  private sessionTimer: number | null = null;
  private watchTimer: number | null = null;
  private ctxMenuEl: HTMLElement | null = null;
  private zoomToastEl: HTMLElement | null = null;
  private zoomToastTimer: number | null = null;
  private resizingSidebar = false;
  private globalUiEventsBound = false;
  private forceClosing = false;
  private syncingSplit = false;
  private pollingExternal = false;
  private mdPreviewTimer: number | null = null;
  private promptResolver: ((value: string | null) => void) | null = null;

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
      const welcomeTab = this.createTabObject({
        bufferId: bufId,
        title: welcome.title,
        content: welcome.content,
        savedContent: welcome.content,
        language: "markdown",
        totalLines: welcome.content.split("\n").length,
        totalChars: welcome.content.length,
        sizeBytes: new TextEncoder().encode(welcome.content).length,
        bookmarks: [5, 19],
      });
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

  private createTabObject(
    init: Partial<DocumentTab> & { bufferId: string; title: string }
  ): DocumentTab {
    const content = init.content ?? "";
    return {
      id: init.id ?? `tab-${this.tabSeq++}`,
      bufferId: init.bufferId,
      title: init.title,
      path: init.path ?? null,
      content,
      savedContent: init.savedContent ?? content,
      encoding: init.encoding ?? "UTF-8",
      lineEnding: init.lineEnding ?? "CRLF",
      language: init.language ?? "plaintext",
      dirty: init.dirty ?? false,
      isLargeFile: init.isLargeFile ?? false,
      totalLines: init.totalLines ?? Math.max(1, content.split("\n").length),
      totalChars: init.totalChars ?? content.length,
      sizeBytes: init.sizeBytes ?? new TextEncoder().encode(content).length,
      hadDecodeErrors: init.hadDecodeErrors ?? false,
      cursorLine: init.cursorLine ?? 1,
      cursorCol: init.cursorCol ?? 1,
      selectionChars: init.selectionChars ?? 0,
      selectionLines: init.selectionLines ?? 0,
      scrollTop: init.scrollTop ?? 0,
      bookmarks: init.bookmarks ?? [],
      fileMtimeMs: init.fileMtimeMs ?? 0,
      externalModified: init.externalModified ?? false,
      tailEnabled: init.tailEnabled ?? false,
      pinned: init.pinned ?? false,
    };
  }

  private renderShell(): void {
    const loc = this.getLocale();
    const app = document.getElementById("app")!;
    app.innerHTML = `
      <div class="yz-shell" id="yz-shell">
        <button class="yz-focus-exit hidden" id="btn-focus-exit" data-cmd="toggleFocusMode" title="${t(loc, "focusExitTitle")}">
          ${icons.x(12)} ${t(loc, "focusExit")}
        </button>
        <header class="yz-toolbar" data-tauri-drag-region>
          <div class="yz-toolbar-left" data-tauri-drag-region>
            <button class="yz-icon-btn" id="btn-toggle-sidebar" title="${t(loc, "toggleSidebarTitle")}">${icons.sidebar(16)}</button>
            <div class="yz-brand" data-tauri-drag-region title="Nagi Editor">
              ${icons.brandNagi(17)}
              <span>Nagi</span>
            </div>
            <span class="yz-sep"></span>
            <button class="yz-icon-btn" data-cmd="newTab" title="${t(loc, "newFileTitle")}">${icons.filePlus(16)}</button>
            <button class="yz-icon-btn" data-cmd="openFile" title="${t(loc, "openFileTitle")}">${icons.folderOpen(16)}</button>
            <button class="yz-icon-btn" data-cmd="saveFile" title="${t(loc, "saveFileTitle")}">${icons.save(16)}</button>
          </div>

          <div class="yz-toolbar-center" data-tauri-drag-region>
            <button class="yz-spotlight-pill" data-cmd="openCommandPalette" title="${t(loc, "cmdPaletteTitle")}">
              <span class="yz-spotlight-label">
                ${icons.search(13)}
                <span id="spotlight-title">Nagi</span>
              </span>
              <span class="yz-kbd">Ctrl+Shift+P</span>
            </button>
          </div>

          <div class="yz-toolbar-right" data-tauri-drag-region>
            <div class="yz-segment" role="group" aria-label="View Controls">
              <button class="yz-seg-btn" id="btn-find" data-cmd="toggleFind" title="${t(loc, "findTitle")}">${icons.search(14)}</button>
              <button class="yz-seg-btn" id="btn-wrap" data-cmd="toggleWrap" title="${t(loc, "wrapTitle")}">${icons.wrap(14)}</button>
              <button class="yz-seg-btn" id="btn-invisibles" data-cmd="toggleInvisibles" title="${t(loc, "invisiblesTitle")}">${icons.pilcrow(14)}</button>
              <button class="yz-seg-btn" id="btn-split" data-cmd="toggleSplit" title="${t(loc, "splitTitle")}">${icons.split(14)}</button>
              <button class="yz-seg-btn" id="btn-md-preview" data-cmd="toggleMdPreview" title="${t(loc, "mdPreviewTitle")}">${icons.eye(14)}</button>
            </div>
            <button class="yz-icon-btn" id="btn-theme" data-cmd="cycleTheme" title="${t(loc, "themeTitle")}">${icons.moon(15)}</button>
            <button class="yz-icon-btn" id="btn-tools-menu" title="${t(loc, "toolsMenuTitle")}">${icons.more(16)}</button>
            ${
              isTauriRuntime()
                ? `
              <div class="yz-win-controls">
                <button class="yz-win-btn" id="win-minimize" title="${t(loc, "winMinimizeTitle")}">${icons.winMinimize(12)}</button>
                <button class="yz-win-btn" id="win-maximize" title="${t(loc, "winMaximizeTitle")}">${icons.winMaximize(12)}</button>
                <button class="yz-win-btn yz-win-btn-close" id="win-close" title="${t(loc, "winCloseTitle")}">${icons.winClose(12)}</button>
              </div>
            `
                : ""
            }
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
              <button class="yz-icon-btn yz-icon-btn-xs" id="sidebar-close" title="${t(loc, "closeSidebarTitle")}">${icons.x(12)}</button>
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
                <button class="yz-icon-btn yz-icon-btn-sm" id="find-prev" title="${t(loc, "findPrevTitle")}">${icons.arrowUp(13)}</button>
                <button class="yz-icon-btn yz-icon-btn-sm" id="find-next" title="${t(loc, "findNextTitle")}">${icons.arrowDown(13)}</button>
                <button class="yz-icon-btn yz-icon-btn-sm" id="find-toggle-replace" title="${t(loc, "findToggleReplaceTitle")}">${icons.replace(13)}</button>
                <button class="yz-icon-btn yz-icon-btn-sm" id="find-close" title="${t(loc, "closeEscTitle")}">${icons.x(13)}</button>
              </div>
              <div class="yz-find-row hidden" id="replace-row">
                <input type="text" class="yz-input" id="replace-input" placeholder="${t(loc, "replacePlaceholder")}" />
                <button class="yz-btn yz-btn-sm" id="replace-one">${t(loc, "replaceOneBtn")}</button>
                <button class="yz-btn yz-btn-sm yz-btn-accent" id="replace-all">${t(loc, "replaceAllBtn")}</button>
                <button class="yz-icon-btn yz-icon-btn-sm" id="find-extract" title="${t(loc, "extractTitle")}">${icons.filter(13)}</button>
                <button class="yz-icon-btn yz-icon-btn-sm" id="find-clear-hl" title="${t(loc, "clearHlTitle")}">${icons.eraser(13)}</button>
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
                    <select class="yz-select yz-select-xs" id="secondary-tab-select"></select>
                    <button class="yz-icon-btn yz-icon-btn-xs" data-cmd="closeSecondaryPane" title="${t(loc, "closeTitle")}">${icons.x(12)}</button>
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

      // Ctrl + マウスホイールで直感的なフォントサイズ拡縮
      this.rootEl.addEventListener(
        "wheel",
        (e: WheelEvent) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          const delta = e.deltaY < 0 ? 1 : -1;
          const next = Math.max(10, Math.min(28, this.settings.fontSize + delta));
          if (next === this.settings.fontSize) return;
          this.settings.fontSize = next;
          this.saveSettings();
          this.applyEditorSettingsToAll();
          this.showZoomToast(next);
        },
        { passive: false }
      );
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

    if (isTauriRuntime()) {
      const win = getCurrentWindow();
      const maxBtn = document.getElementById("win-maximize");
      const syncMaxIcon = async () => {
        if (!maxBtn) return;
        try {
          const isMax = await win.isMaximized();
          maxBtn.innerHTML = isMax ? icons.winRestore(12) : icons.winMaximize(12);
        } catch {
          // ignore
        }
      };
      document.getElementById("win-minimize")?.addEventListener("click", () => {
        void win.minimize();
      });
      maxBtn?.addEventListener("click", async () => {
        await win.toggleMaximize();
        await syncMaxIcon();
      });
      document.getElementById("win-close")?.addEventListener("click", () => {
        void win.close();
      });
      document.querySelector(".yz-toolbar")?.addEventListener("dblclick", async (e) => {
        const tEl = e.target as HTMLElement;
        if (tEl.closest("button, input, select, .yz-spotlight-pill, .yz-segment, .yz-win-controls")) return;
        await win.toggleMaximize();
        await syncMaxIcon();
      });
      void syncMaxIcon();
    }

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

    const syncHighlight = () => this.syncFindHighlightAndCount();

    const runFind = (direction: "next" | "prev") => {
      if (!this.mainEditor) return;
      this.syncFindHighlightAndCount();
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
      this.toast(t(this.getLocale(), "toastClearHl"));
    });
    document.getElementById("find-extract")!.addEventListener("click", async () => {
      if (!this.mainEditor || !findQuery.value) return;
      const loc = this.getLocale();
      const matched = this.mainEditor.extractMatchingLines(findQuery.value, {
        isRegex: this.findRegexOn,
        caseSensitive: this.findCaseOn,
      });
      if (matched.length === 0) {
        this.toast(t(loc, "toastNoMatchExtract"));
        return;
      }
      const prefix = loc === "ja" ? "検索抽出" : "Matched";
      await this.createTabWithText(`${prefix}_${this.getActiveTab()?.title ?? "result.txt"}`, matched.join("\n"));
      this.toast(t(loc, "toastExtracted", { count: matched.length.toLocaleString() }));
    });
    document.getElementById("find-close")!.addEventListener("click", () => this.closeFindBar());

    document.getElementById("replace-one")!.addEventListener("click", () => {
      if (!this.mainEditor) return;
      this.mainEditor.replaceCurrent(findQuery.value, replaceInput.value, {
        isRegex: this.findRegexOn,
        caseSensitive: this.findCaseOn,
      });
      this.syncFindHighlightAndCount();
    });

    document.getElementById("replace-all")!.addEventListener("click", () => {
      if (!this.mainEditor) return;
      const count = this.mainEditor.replaceAll(findQuery.value, replaceInput.value, {
        isRegex: this.findRegexOn,
        caseSensitive: this.findCaseOn,
      });
      this.syncFindHighlightAndCount();
      if (count > 0) {
        this.macroEngine.record({
          type: "replaceAll",
          query: findQuery.value,
          replacement: replaceInput.value,
          isRegex: this.findRegexOn,
          caseSensitive: this.findCaseOn,
        });
      }
      this.toast(t(this.getLocale(), "toastReplacedCount", { count: count.toLocaleString() }));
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
      // IME 日本語変換中およびキーバインド再設定待ち中はグローバルショートカットを抑止
      if (e.isComposing || e.keyCode === 229) return;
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
        .onCloseRequested(async (event) => {
          if (this.forceClosing) return;
          this.saveSessionNow();
          if (hasDirty()) {
            event.preventDefault();
            const ok = await backend.confirmDialog(
              t(this.getLocale(), "confirmExitDirty"),
              "Nagi Editor"
            );
            if (ok) {
              this.forceClosing = true;
              await getCurrentWindow().close();
            }
          }
        })
        .catch(() => {});
    }

    window.addEventListener("beforeunload", (e) => {
      this.saveSessionNow();
      if (hasDirty() && !this.forceClosing) {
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
      case "quickOpen":
        await this.openQuickOpenModal();
        break;
      case "reopenClosedTab":
        await this.reopenClosedTab();
        break;
      case "openSettings":
        this.openSettingsModal();
        break;
      case "openTextStats":
        this.openTextStatsModal();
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
      case "diffTwoFiles":
        await this.openDiffModal(true);
        break;
      case "printDocument":
        this.printDocument();
        break;
      case "exportMarkdownHtml":
        await this.exportMarkdownHtml();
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
          this.toast(t(this.getLocale(), "toastCsvAligned"));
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
        this.toast(t(this.getLocale(), this.settings.showInvisibles ? "toastInvOn" : "toastInvOff"));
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
      case "closeSecondaryPane":
        if (this.mdPreviewEnabled) this.toggleMdPreview();
        else if (this.splitEnabled) this.toggleSplitPane();
        break;
      case "toggleMacroRec": {
        const rec = this.macroEngine.toggleRecording();
        this.toast(
          rec
            ? t(this.getLocale(), "toastMacroRecOn")
            : t(this.getLocale(), "toastMacroRecOff", { steps: this.macroEngine.getSteps().length })
        );
        break;
      }
      case "fontInc":
        this.settings.fontSize = Math.min(28, this.settings.fontSize + 1);
        this.saveSettings();
        this.applyEditorSettingsToAll();
        this.showZoomToast(this.settings.fontSize);
        break;
      case "fontDec":
        this.settings.fontSize = Math.max(10, this.settings.fontSize - 1);
        this.saveSettings();
        this.applyEditorSettingsToAll();
        this.showZoomToast(this.settings.fontSize);
        break;
      case "cycleTheme": {
        const order: EditorTheme[] = ["midnight", "porcelain", "kinari", "obsidian"];
        const next = order[(order.indexOf(this.settings.theme) + 1) % order.length];
        this.settings.theme = next;
        this.saveSettings();
        this.applyTheme(next);
        this.updateToolbarStates();
        const loc = this.getLocale();
        const names: Record<EditorTheme, string> = {
          midnight: t(loc, "themeNameMidnight"),
          porcelain: t(loc, "themeNamePorcelain"),
          kinari: t(loc, "themeNameKinari"),
          obsidian: t(loc, "themeNameObsidian"),
        };
        this.toast(t(loc, "toastThemeSwitched", { name: names[next] }));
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
    const loc = this.getLocale();
    const label =
      loc === "ja"
        ? mode === "window"
          ? "ウィンドウ幅に合わせて折り返し"
          : mode === "column"
          ? `指定桁数（${this.settings.rulerColumn} 桁）で折り返し`
          : "折り返しなし（横スクロール）"
        : mode === "window"
        ? "Window Width"
        : mode === "column"
        ? `${this.settings.rulerColumn} Columns`
        : "Off";
    this.toast(t(loc, "toastWrapSwitched", { label }));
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
        this.settings.theme === "porcelain" || this.settings.theme === "kinari"
          ? icons.sun(15)
          : this.settings.theme === "obsidian"
          ? icons.contrast(15)
          : icons.moon(15);
      const names: Record<EditorTheme, string> = {
        midnight: t(loc, "themeNameMidnight"),
        porcelain: t(loc, "themeNamePorcelain"),
        kinari: t(loc, "themeNameKinari"),
        obsidian: t(loc, "themeNameObsidian"),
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
    const tab = this.createTabObject({
      id: `tab-${num}`,
      bufferId: bufId,
      title: `${t(loc, "untitledPrefix")}-${num}.txt`,
    });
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
    const nextTab = this.getActiveTab();
    if (nextTab?.isLargeFile) {
      if (this.findVisible) this.closeFindBar();
    } else if (this.findVisible) {
      this.syncFindHighlightAndCount();
    }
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

  private async closeTab(tabId: string, allowPinned = false): Promise<void> {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const tab = this.tabs[idx];
    if (tab.pinned && !allowPinned) {
      return;
    }
    if (
      tab.dirty &&
      !(await backend.confirmDialog(t(this.getLocale(), "confirmCloseDirty", { title: tab.title }), "Nagi Editor"))
    ) {
      return;
    }

    // 閉じたタブ履歴スタックへ保存（最大 20 件）
    if (!tab.isLargeFile || tab.path) {
      const content =
        tab.isLargeFile
          ? ""
          : tab.id === this.activeTabId && this.mainEditor
          ? this.mainEditor.getContent()
          : tab.content;
      this.closedTabs.unshift({
        path: tab.path,
        title: tab.title,
        content,
        encoding: tab.encoding,
        lineEnding: tab.lineEnding,
        language: tab.language,
        cursorLine: tab.cursorLine,
        bookmarks: [...tab.bookmarks],
        isLargeFile: tab.isLargeFile,
      });
      if (this.closedTabs.length > 20) {
        this.closedTabs.length = 20;
      }
    }

    await backend.closeBuffer(tab.bufferId);
    this.mainEditor?.disposeTab(tabId);
    this.splitEditor?.disposeTab(tabId);
    this.tabs.splice(idx, 1);

    if (this.secondaryTabId === tabId) {
      this.secondaryTabId = this.tabs[0]?.id ?? null;
      if (this.splitEnabled) this.mountSecondaryPane();
    }

    if (this.tabs.length === 0) {
      this.activeTabId = "";
      if (this.mainEditor) {
        this.mainEditor.destroy();
        this.mainEditor = null;
      }
      if (this.largeViewer) {
        this.largeViewer.destroy();
        this.largeViewer = null;
      }
      if (this.findVisible) this.closeFindBar();
      this.splitEnabled = false;
      this.mdPreviewEnabled = false;
      this.secondaryTabId = null;
      this.splitEditor?.destroy();
      this.splitEditor = null;
      this.secondaryMountEl.innerHTML = "";
      this.secondaryPaneEl.classList.add("hidden");
      document.getElementById("secondary-tab-select")?.classList.remove("hidden");
      this.extBannerEl.classList.add("hidden");
      this.renderEmptyState();
      this.renderTabs();
      this.renderStatusBar();
      this.updateToolbarStates();
      this.scheduleSessionSave();
      return;
    }

    if (this.activeTabId === tabId) {
      const next = this.tabs[Math.max(0, idx - 1)];
      this.activeTabId = next.id;
      this.mountActiveTab();
      if (next.isLargeFile) {
        if (this.findVisible) this.closeFindBar();
      } else if (this.findVisible) {
        this.syncFindHighlightAndCount();
      }
    }
    this.renderTabs();
    this.renderStatusBar();
    this.updateToolbarStates();
    this.scheduleSessionSave();
  }

  private async reopenClosedTab(): Promise<void> {
    const loc = this.getLocale();
    const rec = this.closedTabs.shift();
    if (!rec) {
      this.toast(t(loc, "toastNoClosedTab"));
      return;
    }
    if (rec.path && isTauriRuntime()) {
      await this.openNativePath(rec.path, rec.encoding, rec.cursorLine);
      this.toast(t(loc, "toastTabReopened", { title: rec.title }));
      return;
    }
    const bufId = await backend.createEmptyBuffer();
    const tab = this.createTabObject({
      bufferId: bufId,
      title: rec.title,
      path: rec.path,
      content: rec.content,
      savedContent: rec.content,
      encoding: rec.encoding,
      lineEnding: rec.lineEnding,
      language: rec.language,
      cursorLine: rec.cursorLine,
      bookmarks: rec.bookmarks,
    });
    this.tabs.push(tab);
    this.sortTabsByPin();
    this.switchTab(tab.id);
    this.toast(t(loc, "toastTabReopened", { title: rec.title }));
  }

  private sortTabsByPin(): void {
    const pinned = this.tabs.filter((t) => t.pinned);
    const normal = this.tabs.filter((t) => !t.pinned);
    this.tabs = [...pinned, ...normal];
  }

  private togglePinTab(tabId: string): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.pinned = !tab.pinned;
    this.sortTabsByPin();
    this.renderTabs();
    this.scheduleSessionSave();
    this.toast(t(this.getLocale(), tab.pinned ? "toastTabPinned" : "toastTabUnpinned"));
  }

  private renderEmptyState(): void {
    const loc = this.getLocale();
    const recent = this.recentFiles.slice(0, 5);
    const k = (cmd: string, fallback: string) => this.keymap.getShortcut(cmd) || fallback;
    const shortcuts: [string, string][] = [
      [t(loc, "menuQuickOpen").replace(/\s*\(.*?\)/, ""), k("quickOpen", "Ctrl+P")],
      [t(loc, "cmdPaletteTitleText"), k("openCommandPalette", "Ctrl+Shift+P")],
      [t(loc, "menuSettings").replace(/\s*\(.*?\)/, ""), k("openSettings", "Ctrl+,")],
      [t(loc, "menuReopenClosedTab").replace(/\s*\(.*?\)/, ""), k("reopenClosedTab", "Alt+Shift+T")],
      [t(loc, "sideGrepTitle"), k("openGrep", "Ctrl+Shift+F")],
      [t(loc, "findTitle"), k("toggleFind", "Ctrl+F")],
    ];

    this.primaryMountEl.innerHTML = `
      <div class="yz-empty-state" id="empty-state">
        <div class="yz-empty-card">
          <div class="yz-empty-brand">
            ${icons.brandNagi(38)}
            <div>
              <div class="yz-empty-title">Nagi Editor</div>
              <div class="yz-empty-subtitle">${escapeHtml(t(loc, "emptySubtitle"))}</div>
            </div>
          </div>

          <div class="yz-empty-actions">
            <button class="yz-btn yz-btn-accent" id="empty-btn-new">${icons.filePlus(14)} ${escapeHtml(t(loc, "emptyActionNew"))}</button>
            <button class="yz-btn" id="empty-btn-open">${icons.folderOpen(14)} ${escapeHtml(t(loc, "emptyActionOpen"))}</button>
            <button class="yz-btn" id="empty-btn-folder">${icons.folder(14)} ${escapeHtml(t(loc, "emptyActionFolder"))}</button>
          </div>

          <div>
            <div class="yz-empty-section-title">${escapeHtml(t(loc, "emptyRecentTitle"))}</div>
            <div class="yz-empty-recent">
              ${
                recent.length > 0
                  ? recent
                      .map((p, i) => {
                        const name = p.split(/[\\/]/).pop() || p;
                        return `
                          <button class="yz-empty-recent-item" data-empty-recent="${i}" title="${escapeHtml(p)}">
                            <span>${escapeHtml(name)}</span>
                            <span class="yz-empty-recent-path">${escapeHtml(p)}</span>
                          </button>
                        `;
                      })
                      .join("")
                  : `<div class="yz-empty-hint">${escapeHtml(t(loc, "emptyRecentNone"))}</div>`
              }
            </div>
          </div>

          <div class="yz-empty-shortcuts">
            ${shortcuts
              .map(
                ([label, sc]) => `
                <div class="yz-empty-shortcut-row">
                  <span>${escapeHtml(label)}</span>
                  <span class="yz-kbd">${escapeHtml(sc)}</span>
                </div>
              `
              )
              .join("")}
          </div>
        </div>
      </div>
    `;

    document.getElementById("empty-btn-new")?.addEventListener("click", () => void this.createNewTab());
    document.getElementById("empty-btn-open")?.addEventListener("click", () => void this.openFileFlow());
    document.getElementById("empty-btn-folder")?.addEventListener("click", async () => {
      if (!isTauriRuntime()) {
        this.toast(t(loc, "toastTauriFolderOnly"));
        return;
      }
      const dir = await backend.pickFolderPath(loc === "ja" ? "フォルダを開く" : "Open Folder");
      if (dir) {
        this.workspaceRootDir = dir;
        this.sidebarMode = "files";
        this.renderSidebar();
        this.updateToolbarStates();
      }
    });
    this.primaryMountEl.querySelectorAll<HTMLElement>("[data-empty-recent]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = recent[Number(btn.dataset.emptyRecent)];
        if (p) void this.openNativePath(p);
      });
    });
  }

  private mountActiveTab(): void {
    const tab = this.getActiveTab();
    if (!tab) {
      this.renderEmptyState();
      return;
    }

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
        fontSize: this.settings.fontSize,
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
        onCopyNotice: (lineCount) => {
          this.toast(t(this.getLocale(), "toastLargeCopiedLines", { count: lineCount.toLocaleString() }));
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
            cur.totalLines = Math.max(1, newContent.split("\n").length);
            cur.totalChars = newContent.length;
            if (inserted) {
              this.macroEngine.record({ type: "insert", text: inserted });
            }
            if (!this.syncingSplit && this.splitEnabled && this.splitEditor && this.secondaryTabId === cur.id) {
              this.syncingSplit = true;
              try {
                this.splitEditor.setDocument(cur.content, cur.language, cur.lineEnding, this.settings, [], true);
              } finally {
                this.syncingSplit = false;
              }
            }
            this.renderTabs();
            this.updateToolbarStates();
            this.scheduleOutlineRefresh();
            if (this.mdPreviewEnabled) this.scheduleMdPreviewRefresh();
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
          onBookmarksSync: (lines) => {
            const cur = this.getActiveTab();
            if (!cur || cur.isLargeFile) return;
            cur.bookmarks = lines;
            this.renderStatusBar();
            if (this.sidebarMode === "bookmarks") {
              this.renderBookmarksSidebar();
            }
          },
          onScroll: (ratio) => {
            if (!this.mdPreviewEnabled) return;
            const preview = this.secondaryMountEl.querySelector<HTMLElement>(".yz-md-preview");
            if (preview) {
              const maxScroll = Math.max(0, preview.scrollHeight - preview.clientHeight);
              preview.scrollTop = Math.round(ratio * maxScroll);
            }
          },
        },
        tab.id,
        tab.bookmarks
      );
      this.mainEditor.setScrollTop(tab.scrollTop);
    } else {
      this.mainEditor.switchTab(
        tab.id,
        tab.content,
        tab.language,
        tab.lineEnding,
        this.settings,
        tab.bookmarks,
        tab.scrollTop
      );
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
      this.largeViewer.setFontSize(this.settings.fontSize);
    }
    if (this.splitEnabled && this.splitEditor && this.secondaryTabId) {
      const sec = this.tabs.find((t) => t.id === this.secondaryTabId);
      if (sec) this.splitEditor.applySettings(this.settings, sec.language, sec.lineEnding);
    }
    this.updateRulerPosition();
  }

  private renderTabs(): void {
    const loc = this.getLocale();
    const frag = document.createDocumentFragment();
    for (const tab of this.tabs) {
      const el = document.createElement("div");
      el.className =
        "yz-tab" +
        (tab.id === this.activeTabId ? " active" : "") +
        (tab.dirty ? " dirty" : "") +
        (tab.pinned ? " pinned" : "");
      el.draggable = true;
      el.title = tab.path ?? tab.title;

      if (tab.pinned) {
        const pinIcon = document.createElement("span");
        pinIcon.className = "yz-tab-pin";
        pinIcon.innerHTML = icons.pin(11);
        pinIcon.title = t(loc, "tabPin");
        el.appendChild(pinIcon);
      }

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

      const slot = document.createElement("span");
      slot.className = "yz-tab-action-slot";

      if (tab.dirty) {
        const dot = document.createElement("span");
        dot.className = "yz-tab-dirty";
        dot.title = loc === "ja" ? "未保存の変更あり" : "Unsaved changes";
        slot.appendChild(dot);
      }

      if (!tab.pinned) {
        const closeBtn = document.createElement("button");
        closeBtn.className = "yz-tab-close";
        closeBtn.innerHTML = icons.x(11);
        closeBtn.title = loc === "ja" ? "タブを閉じる (Ctrl+W)" : "Close Tab (Ctrl+W)";
        closeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          void this.closeTab(tab.id);
        });
        slot.appendChild(closeBtn);
      }

      el.appendChild(slot);

      el.addEventListener("click", () => {
        if (tab.id !== this.activeTabId) this.switchTab(tab.id);
      });

      // タブ右クリックでネイティブ調コンテキストメニューを表示
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        this.showTabContextMenu(tab, e.clientX, e.clientY);
      });

      // ドラッグ＆ドロップでタブ順序の並べ替え（ピン留めタブは常に先頭グループ）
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
        this.sortTabsByPin();
        this.renderTabs();
        this.scheduleSessionSave();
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
    const prefix = this.getLocale() === "ja" ? "分割表示" : "Split";
    this.secondaryTitleEl.textContent = `${prefix}: ${secTab.title}`;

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
            const sec = this.tabs.find((t) => t.id === this.secondaryTabId);
            if (!sec || sec.isLargeFile) return;
            sec.content = newContent;
            sec.dirty = sec.content !== sec.savedContent;
            sec.sizeBytes = new TextEncoder().encode(newContent).length;
            sec.totalLines = Math.max(1, newContent.split("\n").length);
            sec.totalChars = newContent.length;
            if (!this.syncingSplit && sec.id === this.activeTabId && this.mainEditor) {
              this.syncingSplit = true;
              try {
                this.mainEditor.setDocument(
                  sec.content,
                  sec.language,
                  sec.lineEnding,
                  this.settings,
                  sec.bookmarks,
                  true
                );
              } finally {
                this.syncingSplit = false;
              }
              this.renderStatusBar();
              if (this.mdPreviewEnabled) this.scheduleMdPreviewRefresh();
            }
            this.renderTabs();
            this.scheduleSessionSave();
          },
          onCursorChange: () => {},
        },
        secTab.id,
        []
      );
    } else {
      this.splitEditor.switchTab(
        secTab.id,
        secTab.content,
        secTab.language,
        secTab.lineEnding,
        this.settings,
        [],
        0
      );
    }
  }

  // ==================== ファイル入出力 ====================

  private async openFileFlow(): Promise<void> {
    if (isTauriRuntime()) {
      const path = await backend.pickOpenFilePath(t(this.getLocale(), "openFileTitle"));
      if (!path) return;
      await this.openNativePath(path);
    } else {
      this.hiddenFileInput.click();
    }
  }

  private async openNativePath(path: string, forcedEncoding?: TextEncoding, jumpLine?: number): Promise<void> {
    try {
      const targetKey = normalizePathKey(path);
      const existing = !forcedEncoding
        ? this.tabs.find((t) => t.path && normalizePathKey(t.path) === targetKey)
        : undefined;
      if (existing) {
        this.switchTab(existing.id);
        if (jumpLine) this.jumpToLine(jumpLine);
        return;
      }

      const t0 = performance.now();
      const res = await backend.openFile(path, forcedEncoding);
      const stamp = await backend.getFileStamp(path);
      const elapsed = Math.round(performance.now() - t0);

      const tab = this.createTabObject({
        bufferId: res.bufferId,
        title: res.fileName,
        path: res.path,
        content: res.content ?? "",
        savedContent: res.content ?? "",
        encoding: res.encoding,
        lineEnding: res.lineEnding,
        language: detectLanguageFromFileName(res.fileName),
        isLargeFile: res.isLargeFile,
        totalLines: res.totalLines,
        totalChars: res.totalChars,
        sizeBytes: res.sizeBytes,
        hadDecodeErrors: res.hadDecodeErrors,
        fileMtimeMs: stamp.modifiedMs,
      });
      this.tabs.push(tab);
      this.recordRecentFile(res.path);
      this.switchTab(tab.id);
      if (jumpLine) this.jumpToLine(jumpLine);

      this.toast(
        t(this.getLocale(), "toastOpenedFile", {
          name: res.fileName,
          enc: res.encoding,
          eol: res.lineEnding,
          size: formatBytes(res.sizeBytes),
          ms: elapsed,
        })
      );
    } catch (err) {
      this.toast(t(this.getLocale(), "toastOpenError", { err: String(err) }));
    }
  }

  private async openBrowserFile(file: File): Promise<void> {
    const raw = await file.text();
    const bufId = await backend.createEmptyBuffer();
    const eol: LineEnding = raw.includes("\r\n") ? "CRLF" : raw.includes("\r") ? "CR" : "LF";
    const normalized = raw.replace(/\r\n|\r/g, "\n");
    const tab = this.createTabObject({
      bufferId: bufId,
      title: file.name,
      content: normalized,
      savedContent: normalized,
      lineEnding: eol,
      language: detectLanguageFromFileName(file.name),
      sizeBytes: file.size,
    });
    this.tabs.push(tab);
    this.switchTab(tab.id);
    this.toast(
      t(this.getLocale(), "toastLoadedFile", {
        name: file.name,
        size: formatBytes(file.size),
      })
    );
  }

  private async saveActiveTab(saveAs: boolean): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) return;

    let targetPath = tab.path;
    if (saveAs || !targetPath) {
      if (isTauriRuntime()) {
        const picked = await backend.pickSaveFilePath(tab.title, t(this.getLocale(), "saveFileTitle"));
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
      this.applyEditorSettingsToAll();
      if (tab.isLargeFile && this.largeViewer) {
        this.largeViewer.invalidateCache();
      }
      this.updateExternalBanner();
      this.renderTabs();
      this.renderStatusBar();
      this.scheduleSessionSave();
      this.toast(
        t(this.getLocale(), "toastSavedFile", {
          name: tab.title,
          enc: tab.encoding,
          eol: tab.lineEnding,
          size: formatBytes(written),
        })
      );
    } catch (err) {
      this.toast(t(this.getLocale(), "toastSaveError", { err: String(err) }));
    }
  }

  // ==================== 検索・置換バー ====================

  private syncFindHighlightAndCount(): void {
    const findQuery = document.getElementById("find-query") as HTMLInputElement | null;
    const findCount = document.getElementById("find-count");
    if (!this.mainEditor || !findQuery || !findCount) return;

    const query = findQuery.value;
    if (!query) {
      this.mainEditor.setSearchHighlight(null);
      findCount.textContent = "";
      findCount.classList.remove("no-matches");
      return;
    }

    this.mainEditor.setSearchHighlight({
      query,
      isRegex: this.findRegexOn,
      caseSensitive: this.findCaseOn,
    });

    try {
      const pat = this.findRegexOn ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(pat, this.findCaseOn ? "gm" : "gim");
      const text = this.mainEditor.getContent();
      let total = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        total++;
        if (m[0].length === 0) {
          if (re.lastIndex >= text.length) break;
          re.lastIndex++;
        }
        if (total >= 50000) break;
      }
      findCount.textContent = total > 0 ? `${total.toLocaleString()}` : "0 / 0";
      findCount.classList.toggle("no-matches", total === 0);
    } catch {
      findCount.textContent = "ERR";
      findCount.classList.add("no-matches");
    }
  }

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
      const picked = await backend.pickFolderPath(t(loc, "sbTitleGrep"));
      if (picked) dirInput.value = picked;
      else if (!isTauriRuntime()) {
        this.toast(t(loc, "toastTauriFolderOnly"));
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
        const groups = new Map<string, GrepHit[]>();
        for (const hit of res.hits) {
          const list = groups.get(hit.path);
          if (list) list.push(hit);
          else groups.set(hit.path, [hit]);
        }

        const frag = document.createDocumentFragment();
        for (const [filePath, hits] of groups.entries()) {
          const groupEl = document.createElement("div");
          groupEl.className = "yz-grep-group";

          const headerBtn = document.createElement("button");
          headerBtn.className = "yz-grep-group-header";
          headerBtn.title = filePath;
          const fileName = hits[0].fileName || filePath.split(/[\\/]/).pop() || filePath;
          headerBtn.innerHTML = `
            <span class="yz-row" style="min-width:0;gap:5px;">
              <span class="yz-grep-chevron">${icons.chevronDown(12)}</span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(fileName)}</span>
            </span>
            <span class="yz-grep-group-count">${hits.length}</span>
          `;

          const itemsEl = document.createElement("div");
          itemsEl.className = "yz-grep-group-items";

          let expanded = true;
          headerBtn.addEventListener("click", () => {
            expanded = !expanded;
            itemsEl.classList.toggle("hidden", !expanded);
            const chev = headerBtn.querySelector(".yz-grep-chevron");
            if (chev) chev.innerHTML = expanded ? icons.chevronDown(12) : icons.chevronRight(12);
          });

          for (const hit of hits) {
            const btn = document.createElement("button");
            btn.className = "yz-hit-row";
            btn.title = `${hit.path} (${hit.encoding})`;

            const start = Math.max(0, hit.col - 1);
            const end = Math.min(hit.lineText.length, start + Math.max(0, hit.matchLen));
            const lineHtml =
              hit.matchLen > 0 && start < hit.lineText.length
                ? `${escapeHtml(hit.lineText.slice(0, start))}<mark class="yz-grep-hit-hl">${escapeHtml(
                    hit.lineText.slice(start, end)
                  )}</mark>${escapeHtml(hit.lineText.slice(end))}`
                : escapeHtml(hit.lineText);

            btn.innerHTML = `
              <span class="yz-hit-loc">L${hit.line}</span>
              <span class="yz-hit-text">${lineHtml}</span>
            `;
            btn.addEventListener("click", () => {
              void this.openNativePath(hit.path, undefined, hit.line);
            });
            itemsEl.appendChild(btn);
          }

          groupEl.appendChild(headerBtn);
          groupEl.appendChild(itemsEl);
          frag.appendChild(groupEl);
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
      const req: GrepReplaceRequest = {
        rootDir: dirInput.value.trim(),
        pattern: patInput.value,
        replacement: repInput.value,
        isRegex: regexCheck.checked,
        caseSensitive: caseCheck.checked,
        includeExtensions: extInput.value.trim() || null,
        respectGitignore: gitCheck.checked,
      };
      try {
        const preview = await backend.grepReplacePreview(req);
        this.openGrepReplacePreviewModal(req, preview);
      } catch (err) {
        this.toast(t(loc, "toastGrepReplaceError", { err: String(err) }));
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
            loc === "ja"
              ? st.type === "insert"
                ? `入力: "${st.text.replace(/\n/g, "\\n")}"`
                : st.type === "transform"
                ? `整形: ${st.op}`
                : `置換: "${st.query}" → "${st.replacement}"`
              : st.type === "insert"
              ? `Insert: "${st.text.replace(/\n/g, "\\n")}"`
              : st.type === "transform"
              ? `Transform: ${st.op}`
              : `Replace: "${st.query}" → "${st.replacement}"`;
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
      this.toast(t(loc, "toastMacroCopied"));
    });
    document.getElementById("macro-import")!.addEventListener("click", async () => {
      const raw = await this.showTextInputModal(
        "Macro JSON Import",
        t(loc, "promptMacroJson"),
        '[{"type":"insert","text":"..."}]',
        "Import"
      );
      if (!raw) return;
      try {
        const n = this.macroEngine.importJson(raw);
        this.toast(t(loc, "toastMacroImported", { count: n }));
      } catch (err) {
        this.toast(t(loc, "toastLoadError", { err: String(err) }));
      }
    });
  }

  private playMacro(times: number): void {
    const loc = this.getLocale();
    if (!this.mainEditor) {
      this.toast(t(loc, "toastMacroLargeUnsupported"));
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
    this.toast(t(loc, "toastMacroPlayed", { times }));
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
        this.toast(t(loc, "toastTransformDone", { label: btn.textContent ?? "" }));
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
      const tab = this.createTabObject({
        bufferId: res.bufferId,
        title: res.fileName,
        encoding: res.encoding,
        lineEnding: res.lineEnding,
        isLargeFile: true,
        totalLines: res.totalLines,
        totalChars: res.totalChars,
        sizeBytes: res.sizeBytes,
      });
      this.tabs.push(tab);
      this.switchTab(tab.id);
      this.toast(
        t(loc, "toastLargeDemoOpened", {
          size: formatBytes(res.sizeBytes),
          ms: elapsed,
        })
      );
    });
  }

  // ==================== ステータスバー ====================

  private renderStatusBar(): void {
    const loc = this.getLocale();
    const tab = this.getActiveTab();
    if (!tab) {
      this.statusLeftEl.innerHTML = "";
      this.statusRightEl.innerHTML = `
        <button class="yz-status-item" id="st-ui-lang" title="${t(loc, "stUiLangTitle")}">${loc.toUpperCase()}</button>
      `;
      document.getElementById("st-ui-lang")?.addEventListener("click", () => this.openLanguageUiModal());
      return;
    }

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
      <button class="yz-status-item" id="st-total" title="${t(loc, "statsTitle")}">${t(loc, "stTotal", {
        lines: tab.totalLines.toLocaleString(),
        chars: tab.totalChars.toLocaleString(),
      })}</button>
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
      <button class="yz-status-item" id="st-lang" title="${t(loc, "stLangModeTitle")}">${getLanguageLabel(tab.language, loc)}</button>
      <button class="yz-status-item" id="st-ui-lang" title="${t(loc, "stUiLangTitle")}">${loc.toUpperCase()}</button>
    `;

    document.getElementById("st-goto")?.addEventListener("click", () => this.openGotoLineModal());
    document.getElementById("st-total")?.addEventListener("click", () => this.openTextStatsModal());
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
    const loc = this.getLocale();
    this.showModal(
      loc === "ja" ? "指定行へジャンプ" : "Go to Line",
      `
      <div class="yz-row">
        <input type="number" class="yz-input" id="goto-input" min="1" max="${tab.totalLines}" value="${tab.cursorLine}" placeholder="${
        loc === "ja" ? `行番号 (1〜${tab.totalLines})` : `Line number (1 - ${tab.totalLines})`
      }" />
        <button class="yz-btn yz-btn-accent" id="goto-ok">${loc === "ja" ? "移動" : "Go"}</button>
      </div>
      <div style="font-size:11.5px;color:var(--text-muted);margin-top:8px;">${
        loc === "ja"
          ? `範囲: 1 〜 ${tab.totalLines.toLocaleString()} 行`
          : `Range: 1 - ${tab.totalLines.toLocaleString()} lines`
      }</div>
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
    const loc = this.getLocale();
    this.showModal(
      loc === "ja" ? `文字コードの選択（現在: ${tab.encoding}）` : `Select Encoding (Current: ${tab.encoding})`,
      `
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
        ${
          loc === "ja"
            ? "保存時の文字コードを変更、またはローカルファイルを別の文字コードで再読込できます。"
            : "Choose encoding for saving, or reopen local files with a different encoding."
        }
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;">
        ${ALL_ENCODINGS.map(
          (enc) => `
          <div class="yz-row" style="justify-content:space-between;padding:4px 6px;border-radius:6px;background:var(--bg-elevated);">
            <span style="font-weight:${enc === tab.encoding ? "700" : "400"};color:${
              enc === tab.encoding ? "var(--accent)" : "var(--text-primary)"
            };">${enc}</span>
            <div class="yz-row">
              <button class="yz-btn yz-btn-sm" data-enc-save="${enc}">${
                loc === "ja" ? "この文字コードで保存設定" : "Set Save Encoding"
              }</button>
              ${
                tab.path
                  ? `<button class="yz-btn yz-btn-sm" data-enc-reopen="${enc}">${
                      loc === "ja" ? "再読込" : "Reopen"
                    }</button>`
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
        this.toast(t(this.getLocale(), "toastEncodingSet", { enc: tab.encoding }));
      });
    });

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-enc-reopen]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const enc = btn.dataset.encReopen as TextEncoding;
        this.closeModal();
        if (tab.dirty) {
          const ok = await backend.confirmDialog(
            t(this.getLocale(), "confirmCloseDirty", { title: tab.title }),
            "Nagi Editor"
          );
          if (!ok) return;
        }
        await this.reloadTabFromDisk(tab, false, enc);
      });
    });
  }

  private openLineEndingModal(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();
    const curMark = t(loc, "currentBadge");
    this.showModal(
      loc === "ja" ? `改行コードの変換（現在: ${tab.lineEnding}）` : `Convert Line Endings (Current: ${tab.lineEnding})`,
      `<div style="display:flex;flex-direction:column;gap:6px;">
        ${ALL_LINE_ENDINGS.map(
          (eol) => `
          <button class="yz-cmd-item" data-eol="${eol}">
            <span>${eol} ${
              loc === "ja"
                ? eol === "CRLF"
                  ? "(Windows 標準 \\r\\n)"
                  : eol === "LF"
                  ? "(Unix / macOS 標準 \\n)"
                  : "(旧 Mac \\r)"
                : eol === "CRLF"
                ? "(Windows Default \\r\\n)"
                : eol === "LF"
                ? "(Unix / macOS \\n)"
                : "(Classic Mac \\r)"
            }</span>
            <span>${eol === tab.lineEnding ? curMark : ""}</span>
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
        this.toast(t(this.getLocale(), "toastEolConverted", { eol: tab.lineEnding }));
      });
    });
  }

  private openLanguageModal(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();
    const allLangs: LanguageId[] = [
      "plaintext",
      "rust",
      "typescript",
      "javascript",
      "python",
      "markdown",
      "json",
      "yaml",
      "shell",
      "powershell",
      "html",
      "css",
      "cpp",
      "sql",
      "xml",
      "toml",
    ];
    this.showModal(
      loc === "ja" ? "言語モード（シンタックスハイライト）" : "Syntax Mode",
      `<div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
        ${allLangs
          .map(
            (id) => `
          <button class="yz-cmd-item ${id === tab.language ? "selected" : ""}" data-lang="${id}">
            <span>${escapeHtml(getLanguageLabel(id, loc))}</span>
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

  private async openDiffModal(startWithTwoFiles = false): Promise<void> {
    const tab = this.getActiveTab();
    const loc = this.getLocale();
    if (!tab && !startWithTwoFiles) {
      startWithTwoFiles = true;
    }
    if (tab?.isLargeFile && !startWithTwoFiles) {
      this.toast(t(loc, "toastDiffLargeUnsupported"));
      return;
    }

    const otherTabs = tab ? this.tabs.filter((t) => t.id !== tab.id && !t.isLargeFile) : [];
    const renderDiffResult = (diff: Awaited<ReturnType<typeof backend.diffTexts>>, baseLabel: string, targetLabel: string) => {
      const rowsHtml = diff.lines
        .map((line) => {
          const sign = line.tag === "insert" ? "+" : line.tag === "delete" ? "-" : " ";
          const codeHtml =
            line.inlineChanges && line.inlineChanges.length > 0
              ? line.inlineChanges
                  .map((sp) => {
                    const txt = escapeHtml(sp.text);
                    if (sp.tag === "insert") return `<span class="yz-diff-inline-ins">${txt}</span>`;
                    if (sp.tag === "delete") return `<span class="yz-diff-inline-del">${txt}</span>`;
                    return txt;
                  })
                  .join("")
              : escapeHtml(line.content);
          return `
            <div class="yz-diff-row ${line.tag}">
              <span class="yz-diff-ln">${line.oldLine ?? ""}</span>
              <span class="yz-diff-ln">${line.newLine ?? ""}</span>
              <span class="yz-diff-sign">${sign}</span>
              <span class="yz-diff-code">${codeHtml}</span>
            </div>
          `;
        })
        .join("");

      const container = document.getElementById("diff-output");
      if (container) {
        container.innerHTML = `
          <div class="yz-diff-summary">
            <span>${loc === "ja" ? "比較元" : "Base"}: <strong>${escapeHtml(baseLabel)}</strong> → ${
          loc === "ja" ? "比較先" : "Target"
        }: <strong>${escapeHtml(targetLabel)}</strong></span>
            <span style="color:var(--success);">+${diff.insertions} ${loc === "ja" ? "追加" : "added"}</span>
            <span style="color:var(--danger);">-${diff.deletions} ${loc === "ja" ? "削除" : "removed"}</span>
            <span style="color:var(--text-muted);">${loc === "ja" ? `変更なし: ${diff.unchanged} 行` : `${diff.unchanged} unchanged`}</span>
          </div>
          <div class="yz-diff-table">${rowsHtml}</div>
        `;
      }
    };

    const renderDiff = async (baseText: string, baseLabel: string) => {
      if (!tab) return;
      const diff = await backend.diffTexts(baseText, tab.content);
      renderDiffResult(diff, baseLabel, tab.title);
    };

    const runTwoFilesDiff = async () => {
      if (!isTauriRuntime()) {
        this.toast(t(loc, "toastTauriFolderOnly"));
        return;
      }
      const pathA = await backend.pickOpenFilePath(t(loc, "diffFilesPickA"));
      if (!pathA) return;
      const pathB = await backend.pickOpenFilePath(t(loc, "diffFilesPickB"));
      if (!pathB) return;
      const container = document.getElementById("diff-output");
      if (container) container.textContent = loc === "ja" ? "計算中..." : "Computing diff...";
      try {
        const diff = await backend.diffTwoFiles(pathA, pathB);
        const nameA = pathA.split(/[\\/]/).pop() || pathA;
        const nameB = pathB.split(/[\\/]/).pop() || pathB;
        renderDiffResult(diff, nameA, nameB);
      } catch (err) {
        if (container) container.innerHTML = `<div class="yz-empty-hint">${escapeHtml(String(err))}</div>`;
      }
    };

    this.showModal(
      loc === "ja" ? "Diff 差分比較" : "Diff Comparison",
      `
      <div class="yz-row" style="margin-bottom:10px;justify-content:space-between;flex-wrap:wrap;">
        <div class="yz-row">
          ${
            tab && !tab.isLargeFile
              ? `
            <label style="font-size:12px;color:var(--text-secondary);">${loc === "ja" ? "比較対象:" : "Compare with:"}</label>
            <select class="yz-select" id="diff-target-select">
              <option value="__saved__">${loc === "ja" ? "このタブの保存済み状態（変更前）" : "Saved state of this tab"}</option>
              ${otherTabs
                .map((t) => `<option value="${escapeHtml(t.id)}">${loc === "ja" ? "別タブ" : "Tab"}: ${escapeHtml(t.title)}</option>`)
                .join("")}
            </select>
          `
              : ""
          }
        </div>
        <button class="yz-btn yz-btn-sm" id="diff-two-files-btn">${icons.diff(13)} ${escapeHtml(t(loc, "diffFilesRun"))}</button>
      </div>
      <div id="diff-output">${escapeHtml(tab && !startWithTwoFiles ? (loc === "ja" ? "計算中..." : "Computing diff...") : t(loc, "diffFilesNoSelection"))}</div>
      `,
      true
    );

    document.getElementById("diff-two-files-btn")?.addEventListener("click", () => void runTwoFilesDiff());

    const sel = document.getElementById("diff-target-select") as HTMLSelectElement | null;
    if (sel && tab && !startWithTwoFiles) {
      const run = async () => {
        if (sel.value === "__saved__") {
          await renderDiff(tab.savedContent, `${tab.title} (${loc === "ja" ? "保存済み" : "Saved"})`);
        } else {
          const target = this.tabs.find((t) => t.id === sel.value);
          if (target) await renderDiff(target.content, target.title);
        }
      };
      sel.addEventListener("change", () => void run());
      await run();
    } else if (startWithTwoFiles) {
      await runTwoFilesDiff();
    }
  }

  private async openQuickOpenModal(): Promise<void> {
    const loc = this.getLocale();
    interface QuickOpenItem {
      kind: "tab" | "recent" | "workspace";
      title: string;
      sub: string;
      searchTarget: string;
      tabId?: string;
      path?: string;
    }

    const items: QuickOpenItem[] = [];
    const seenPaths = new Set<string>();
    const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();

    for (const tab of this.tabs) {
      if (tab.path) seenPaths.add(norm(tab.path));
      items.push({
        kind: "tab",
        title: tab.title,
        sub: tab.path ?? (loc === "ja" ? "開いているタブ" : "Open Tab"),
        searchTarget: tab.path ? `${tab.title} ${tab.path}` : tab.title,
        tabId: tab.id,
        path: tab.path ?? undefined,
      });
    }

    for (const p of this.recentFiles) {
      if (seenPaths.has(norm(p))) continue;
      seenPaths.add(norm(p));
      const name = p.split(/[\\/]/).pop() || p;
      items.push({
        kind: "recent",
        title: name,
        sub: p,
        searchTarget: `${name} ${p}`,
        path: p,
      });
    }

    this.showModal(
      t(loc, "quickOpenTitle"),
      `
      <input type="text" class="yz-spotlight-input" id="qo-input" placeholder="${escapeHtml(t(loc, "quickOpenPlaceholder"))} (@symbol)" />
      <div class="yz-muted" id="qo-meta" style="margin-bottom:6px;"></div>
      <div id="qo-list" style="display:flex;flex-direction:column;gap:2px;max-height:360px;overflow-y:auto;"></div>
      `
    );

    const input = document.getElementById("qo-input") as HTMLInputElement;
    const metaEl = document.getElementById("qo-meta")!;
    const listEl = document.getElementById("qo-list")!;
    let selectedIdx = 0;
    let currentActions: (() => void)[] = [];
    let outlineCache: { label: string; kind: string; line: number }[] | null = null;
    let workspaceLoaded = false;

    const renderList = async () => {
      if (!input.isConnected) return;
      const raw = input.value.trim();

      // 先頭 @ は現在タブのアウトラインシンボルジャンプ
      if (raw.startsWith("@")) {
        const tab = this.getActiveTab();
        if (!tab || tab.isLargeFile) {
          metaEl.textContent = "";
          listEl.innerHTML = `<div class="yz-empty-hint">${escapeHtml(t(loc, "quickOpenEmpty"))}</div>`;
          currentActions = [];
          return;
        }
        if (!outlineCache) {
          outlineCache = await backend.getOutline(tab.content, tab.language);
          if (!input.isConnected) return;
        }
        const symQuery = raw.slice(1).trim();
        const scored = outlineCache
          .map((o) => ({ o, score: symQuery ? fuzzyScore(symQuery, o.label) : 1 }))
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 80);

        metaEl.textContent = `${tab.title} — ${scored.length} symbols`;
        if (scored.length === 0) {
          listEl.innerHTML = `<div class="yz-empty-hint">${escapeHtml(t(loc, "quickOpenEmpty"))}</div>`;
          currentActions = [];
          return;
        }
        selectedIdx = Math.min(selectedIdx, scored.length - 1);
        currentActions = scored.map(({ o }) => () => this.jumpToLine(o.line));
        listEl.innerHTML = scored
          .map(
            ({ o }, i) => `
            <button class="yz-cmd-item ${i === selectedIdx ? "selected" : ""}" data-qo-idx="${i}">
              <span><span class="yz-muted" style="margin-right:6px;">${escapeHtml(o.kind)}</span>${escapeHtml(o.label)}</span>
              <span class="yz-kbd">L${o.line}</span>
            </button>
          `
          )
          .join("");
      } else {
        const scored = items
          .map((item) => ({ item, score: raw ? fuzzyScore(raw, item.searchTarget) : 1 }))
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 80);

        const rootInfo = this.workspaceRootDir
          ? t(loc, "quickOpenFilesCount", { count: items.length })
          : workspaceLoaded
          ? t(loc, "quickOpenNoRoot")
          : t(loc, "quickOpenFilesCount", { count: items.length });
        metaEl.textContent = rootInfo;

        if (scored.length === 0) {
          listEl.innerHTML = `<div class="yz-empty-hint">${escapeHtml(t(loc, "quickOpenEmpty"))}</div>`;
          currentActions = [];
          return;
        }
        selectedIdx = Math.min(selectedIdx, scored.length - 1);
        currentActions = scored.map(({ item }) => () => {
          if (item.tabId) {
            this.switchTab(item.tabId);
          } else if (item.path) {
            void this.openNativePath(item.path);
          }
        });

        listEl.innerHTML = scored
          .map(({ item }, i) => {
            const badge =
              item.kind === "tab"
                ? loc === "ja"
                  ? "開いているタブ"
                  : "Open"
                : item.kind === "recent"
                ? loc === "ja"
                  ? "履歴"
                  : "Recent"
                : loc === "ja"
                ? "WS"
                : "WS";
            return `
              <button class="yz-cmd-item ${i === selectedIdx ? "selected" : ""}" data-qo-idx="${i}" title="${escapeHtml(item.sub)}">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  <strong>${escapeHtml(item.title)}</strong>
                  <span class="yz-muted" style="margin-left:8px;font-size:11px;">${escapeHtml(item.sub)}</span>
                </span>
                <span class="yz-kbd">${badge}</span>
              </button>
            `;
          })
          .join("");
      }

      listEl.querySelectorAll<HTMLElement>("[data-qo-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.qoIdx);
          this.closeModal();
          currentActions[idx]?.();
        });
      });
    };

    input.addEventListener("input", () => {
      selectedIdx = 0;
      void renderList();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        selectedIdx = (selectedIdx + 1) % Math.max(1, currentActions.length);
        void renderList();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        selectedIdx = (selectedIdx - 1 + Math.max(1, currentActions.length)) % Math.max(1, currentActions.length);
        void renderList();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const act = currentActions[selectedIdx];
        this.closeModal();
        act?.();
      }
    });

    await renderList();
    input.focus();

    // ワークスペース内ファイルをバックグラウンドで読み込み、合流させる
    if (this.workspaceRootDir && isTauriRuntime()) {
      try {
        const wsFiles = await backend.listWorkspaceFiles(this.workspaceRootDir, 3000);
        for (const f of wsFiles) {
          if (seenPaths.has(norm(f.path))) continue;
          seenPaths.add(norm(f.path));
          items.push({
            kind: "workspace",
            title: f.fileName,
            sub: f.relPath,
            searchTarget: `${f.fileName} ${f.relPath}`,
            path: f.path,
          });
        }
        workspaceLoaded = true;
        if (input.isConnected && !input.value.trim().startsWith("@")) {
          await renderList();
        }
      } catch {
        workspaceLoaded = true;
      }
    } else {
      workspaceLoaded = true;
    }
  }

  private openCommandPalette(): void {
    const loc = this.getLocale();
    const k = (cmd: string) => this.keymap.getShortcut(cmd) || undefined;
    const commands: { id: string; label: string; kbd?: string; run: () => void }[] =
      loc === "ja"
        ? [
            { id: "quickOpen", label: "クイックオープン（ファイル / @シンボル移動）", kbd: k("quickOpen"), run: () => void this.openQuickOpenModal() },
            { id: "openSettings", label: "統合設定を開く", kbd: k("openSettings"), run: () => this.openSettingsModal() },
            { id: "openTextStats", label: "文字数詳細・400字原稿用紙換算を表示", run: () => this.openTextStatsModal() },
            { id: "reopenClosedTab", label: "閉じたタブを復元", kbd: k("reopenClosedTab"), run: () => void this.reopenClosedTab() },
            { id: "newTab", label: "新規ファイルを作成", kbd: k("newTab"), run: () => void this.createNewTab() },
            { id: "openFile", label: "ファイルを開く", kbd: k("openFile"), run: () => void this.openFileFlow() },
            { id: "openRecentFiles", label: "最近開いたファイル履歴を開く", run: () => this.openRecentFilesModal() },
            { id: "saveFile", label: "ファイルを保存", kbd: k("saveFile"), run: () => void this.saveActiveTab(false) },
            { id: "saveAs", label: "名前を付けて保存", kbd: k("saveAs"), run: () => void this.saveActiveTab(true) },
            { id: "toggleFind", label: "ファイル内検索", kbd: k("toggleFind"), run: () => this.openFindBar(false) },
            { id: "toggleReplace", label: "ファイル内置換", kbd: k("toggleReplace"), run: () => this.openFindBar(true) },
            { id: "sideFiles", label: "フォルダエクスプローラを開く", run: () => { this.sidebarMode = "files"; this.renderSidebar(); } },
            { id: "openGrep", label: "並列 Grep パネルを開く", kbd: k("openGrep"), run: () => { this.sidebarMode = "grep"; this.renderSidebar(); } },
            { id: "sideOutline", label: "アウトラインパネルを開く", run: () => { this.sidebarMode = "outline"; this.renderSidebar(); } },
            { id: "sideBookmarks", label: "ブックマーク（栞）パネルを開く", run: () => { this.sidebarMode = "bookmarks"; this.renderSidebar(); } },
            { id: "toggleBookmark", label: "ブックマーク（栞）を設定 / 解除", kbd: k("toggleBookmark"), run: () => void this.executeCommand("toggleBookmark") },
            { id: "nextBookmark", label: "次のブックマークへ移動", kbd: k("nextBookmark"), run: () => this.jumpBookmark("next") },
            { id: "prevBookmark", label: "前のブックマークへ移動", kbd: k("prevBookmark"), run: () => this.jumpBookmark("prev") },
            { id: "extractBookmarks", label: "ブックマーク行だけを新規タブへ抽出", run: () => void this.extractBookmarkedLines() },
            { id: "sideMacro", label: "キーボードマクロパネルを開く", run: () => { this.sidebarMode = "macro"; this.renderSidebar(); } },
            { id: "sideTools", label: "テキスト整形・連番・ベンチマークパネルを開く", run: () => { this.sidebarMode = "tools"; this.renderSidebar(); } },
            { id: "pasteRectangular", label: "矩形（ボックス）ペーストを実行", run: () => void this.pasteRectangularFromClipboard() },
            { id: "insertSeq", label: "連番を挿入...", run: () => this.openSequenceModal() },
            { id: "prefixSuffix", label: "行頭・行末へ文字列を一括挿入...", run: () => this.openPrefixSuffixModal() },
            { id: "alignCsv", label: "CSV / TSV を縦列揃え整形", run: () => void this.executeCommand("alignCsv") },
            { id: "openCsvView", label: "CSV / TSV テーブルビューを開く", kbd: k("openCsvView"), run: () => this.openCsvModal() },
            { id: "toggleMdPreview", label: "Markdown リアルタイムプレビュー切替", run: () => this.toggleMdPreview() },
            { id: "toggleTail", label: "ログ自動追従（Tail モード）切替", run: () => this.toggleTailMode() },
            { id: "jsonFormat", label: "JSON 整形 (Pretty Print)", run: () => this.runJsonTool("format") },
            { id: "jsonMinify", label: "JSON 圧縮 (Minify)", run: () => this.runJsonTool("minify") },
            { id: "jsonValidate", label: "JSON 構文チェック", run: () => this.runJsonTool("validate") },
            { id: "openFontModal", label: "エディタフォントを変更...", run: () => this.openFontModal() },
            { id: "openHex", label: "16進バイナリダンプ (Hex Viewer) を開く", kbd: k("openHex"), run: () => void this.openHexModal() },
            { id: "openDiff", label: "Diff 差分比較を開く", kbd: k("openDiff"), run: () => void this.openDiffModal() },
            { id: "diffTwoFiles", label: "ディスク上の2ファイルを直接 Diff 比較...", run: () => void this.openDiffModal(true) },
            { id: "printDocument", label: "印刷 / PDF として保存...", run: () => this.printDocument() },
            { id: "exportMarkdownHtml", label: "Markdown を単一 HTML としてエクスポート...", run: () => void this.exportMarkdownHtml() },
            { id: "gotoLine", label: "指定行へジャンプ", kbd: k("gotoLine"), run: () => this.openGotoLineModal() },
            { id: "openKeybindings", label: "キーバインド設定 / プリセット切替", run: () => this.openKeybindingsModal() },
            { id: "toggleInvisibles", label: "不可視文字（全角スペース・改行等）の表示切替", run: () => void this.executeCommand("toggleInvisibles") },
            { id: "toggleWrap", label: "行の折り返し切替（窓幅 / 指定桁 / なし）", kbd: k("toggleWrap"), run: () => this.toggleWrap() },
            { id: "openWrapSettings", label: "折り返しモード・指定桁数の詳細設定...", run: () => this.openWrapSettingsModal() },
            { id: "toggleFocusMode", label: "集中（フォーカス）モード切替", kbd: k("toggleFocusMode"), run: () => this.toggleFocusMode() },
            { id: "toggleSplit", label: "2ペイン画面分割の切替", run: () => this.toggleSplitPane() },
            { id: "openEncoding", label: "文字コードの変更・再読込", run: () => this.openEncodingModal() },
            { id: "openLineEnding", label: "改行コードの変換 (CRLF / LF / CR)", run: () => this.openLineEndingModal() },
            { id: "openLanguage", label: "言語モード（シンタックスハイライト）の変更", run: () => this.openLanguageModal() },
            { id: "cycleTheme", label: "テーマ切替（Midnight / Porcelain / Kinari / Obsidian）", run: () => void this.executeCommand("cycleTheme") },
            { id: "openUiLanguage", label: "表示言語を変更 / Switch UI Language (JA / EN)...", run: () => this.openLanguageUiModal() },
            { id: "toggleMacroRec", label: "マクロ記録の開始 / 停止", run: () => void this.executeCommand("toggleMacroRec") },
          ]
        : [
            { id: "quickOpen", label: "Quick Open (Files / @Symbols)", kbd: k("quickOpen"), run: () => void this.openQuickOpenModal() },
            { id: "openSettings", label: "Open Settings...", kbd: k("openSettings"), run: () => this.openSettingsModal() },
            { id: "openTextStats", label: "Character & Manuscript Statistics...", run: () => this.openTextStatsModal() },
            { id: "reopenClosedTab", label: "Reopen Closed Tab", kbd: k("reopenClosedTab"), run: () => void this.reopenClosedTab() },
            { id: "newTab", label: "New File", kbd: k("newTab"), run: () => void this.createNewTab() },
            { id: "openFile", label: "Open File...", kbd: k("openFile"), run: () => void this.openFileFlow() },
            { id: "openRecentFiles", label: "Recent Files...", run: () => this.openRecentFilesModal() },
            { id: "saveFile", label: "Save File", kbd: k("saveFile"), run: () => void this.saveActiveTab(false) },
            { id: "saveAs", label: "Save As...", kbd: k("saveAs"), run: () => void this.saveActiveTab(true) },
            { id: "toggleFind", label: "Find in File", kbd: k("toggleFind"), run: () => this.openFindBar(false) },
            { id: "toggleReplace", label: "Find & Replace", kbd: k("toggleReplace"), run: () => this.openFindBar(true) },
            { id: "sideFiles", label: "Open File Explorer", run: () => { this.sidebarMode = "files"; this.renderSidebar(); } },
            { id: "openGrep", label: "Open Parallel Grep & Replace", kbd: k("openGrep"), run: () => { this.sidebarMode = "grep"; this.renderSidebar(); } },
            { id: "sideOutline", label: "Open Outline Panel", run: () => { this.sidebarMode = "outline"; this.renderSidebar(); } },
            { id: "sideBookmarks", label: "Open Bookmarks Panel", run: () => { this.sidebarMode = "bookmarks"; this.renderSidebar(); } },
            { id: "toggleBookmark", label: "Toggle Bookmark", kbd: k("toggleBookmark"), run: () => void this.executeCommand("toggleBookmark") },
            { id: "nextBookmark", label: "Next Bookmark", kbd: k("nextBookmark"), run: () => this.jumpBookmark("next") },
            { id: "prevBookmark", label: "Previous Bookmark", kbd: k("prevBookmark"), run: () => this.jumpBookmark("prev") },
            { id: "extractBookmarks", label: "Extract Bookmarked Lines", run: () => void this.extractBookmarkedLines() },
            { id: "sideMacro", label: "Open Keyboard Macros Panel", run: () => { this.sidebarMode = "macro"; this.renderSidebar(); } },
            { id: "sideTools", label: "Open Transform & Benchmark Tools", run: () => { this.sidebarMode = "tools"; this.renderSidebar(); } },
            { id: "pasteRectangular", label: "Rectangular (Box) Paste", run: () => void this.pasteRectangularFromClipboard() },
            { id: "insertSeq", label: "Insert Sequence Numbers...", run: () => this.openSequenceModal() },
            { id: "prefixSuffix", label: "Add Line Prefix / Suffix...", run: () => this.openPrefixSuffixModal() },
            { id: "alignCsv", label: "Align CSV / TSV Columns", run: () => void this.executeCommand("alignCsv") },
            { id: "openCsvView", label: "Open CSV / TSV Table View", kbd: k("openCsvView"), run: () => this.openCsvModal() },
            { id: "toggleMdPreview", label: "Toggle Markdown Live Preview", run: () => this.toggleMdPreview() },
            { id: "toggleTail", label: "Toggle Tail Mode (Auto-Reload)", run: () => this.toggleTailMode() },
            { id: "jsonFormat", label: "Format JSON (Pretty Print)", run: () => this.runJsonTool("format") },
            { id: "jsonMinify", label: "Minify JSON", run: () => this.runJsonTool("minify") },
            { id: "jsonValidate", label: "Validate JSON Syntax", run: () => this.runJsonTool("validate") },
            { id: "openFontModal", label: "Change Font & Size...", run: () => this.openFontModal() },
            { id: "openHex", label: "Open Hex Binary Viewer", kbd: k("openHex"), run: () => void this.openHexModal() },
            { id: "openDiff", label: "Diff Comparison", kbd: k("openDiff"), run: () => void this.openDiffModal() },
            { id: "diffTwoFiles", label: "Compare Two Files on Disk...", run: () => void this.openDiffModal(true) },
            { id: "printDocument", label: "Print / Save as PDF...", run: () => this.printDocument() },
            { id: "exportMarkdownHtml", label: "Export Markdown as Single HTML...", run: () => void this.exportMarkdownHtml() },
            { id: "gotoLine", label: "Go to Line...", kbd: k("gotoLine"), run: () => this.openGotoLineModal() },
            { id: "openKeybindings", label: "Keybindings & Presets...", run: () => this.openKeybindingsModal() },
            { id: "toggleInvisibles", label: "Toggle Invisible Characters", run: () => void this.executeCommand("toggleInvisibles") },
            { id: "toggleWrap", label: "Cycle Word Wrap (Window / Column / Off)", kbd: k("toggleWrap"), run: () => this.toggleWrap() },
            { id: "openWrapSettings", label: "Word Wrap Settings...", run: () => this.openWrapSettingsModal() },
            { id: "toggleFocusMode", label: "Toggle Focus Mode", kbd: k("toggleFocusMode"), run: () => this.toggleFocusMode() },
            { id: "toggleSplit", label: "Toggle Split Pane", run: () => this.toggleSplitPane() },
            { id: "openEncoding", label: "Change / Reload Encoding...", run: () => this.openEncodingModal() },
            { id: "openLineEnding", label: "Convert Line Ending (CRLF / LF / CR)", run: () => this.openLineEndingModal() },
            { id: "openLanguage", label: "Change Syntax Mode...", run: () => this.openLanguageModal() },
            { id: "cycleTheme", label: "Cycle Theme (Midnight / Porcelain / Kinari / Obsidian)", run: () => void this.executeCommand("cycleTheme") },
            { id: "openUiLanguage", label: "Switch UI Language / 表示言語 (English / 日本語)...", run: () => this.openLanguageUiModal() },
            { id: "toggleMacroRec", label: "Start / Stop Macro Recording", run: () => void this.executeCommand("toggleMacroRec") },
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

    const runCommandItem = (cmd: (typeof commands)[number]) => {
      this.recentCommands = [cmd.id, ...this.recentCommands.filter((id) => id !== cmd.id)].slice(0, 12);
      cmd.run();
    };

    const render = () => {
      const q = input.value.trim();
      if (q) {
        filtered = commands
          .map((c) => {
            const score = fuzzyScore(q, c.label);
            const recentIdx = this.recentCommands.indexOf(c.id);
            return { c, score, recentBonus: recentIdx === -1 ? 0 : 20 - recentIdx };
          })
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score || b.recentBonus - a.recentBonus)
          .map((x) => x.c);
      } else {
        const recentSet = new Map(this.recentCommands.map((id, i) => [id, i]));
        filtered = [...commands].sort((a, b) => {
          const ra = recentSet.get(a.id);
          const rb = recentSet.get(b.id);
          if (ra !== undefined && rb !== undefined) return ra - rb;
          if (ra !== undefined) return -1;
          if (rb !== undefined) return 1;
          return 0;
        });
      }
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
          const target = filtered[idx];
          this.closeModal();
          if (target) runCommandItem(target);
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
        if (target) runCommandItem(target);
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
      const picked = await backend.pickFolderPath(t(loc, "sbTitleFiles"));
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
    const loc = this.getLocale();
    if (idx >= 0) {
      tab.bookmarks.splice(idx, 1);
      this.toast(t(loc, "toastBmRemoved", { line: lineNumber }));
    } else {
      tab.bookmarks.push(lineNumber);
      tab.bookmarks.sort((a, b) => a - b);
      this.toast(t(loc, "toastBmAdded", { line: lineNumber }));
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
      this.toast(t(this.getLocale(), "toastBmEmpty"));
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
    const loc = this.getLocale();
    const lines = tab.content.split("\n");
    const extracted = [...tab.bookmarks]
      .sort((a, b) => a - b)
      .map((ln) => lines[ln - 1])
      .filter((s) => s !== undefined)
      .join("\n");

    const bufId = await backend.createEmptyBuffer();
    const prefix = loc === "ja" ? "抽出" : "Extracted";
    const newTab = this.createTabObject({
      bufferId: bufId,
      title: `${prefix}_${tab.title}`,
      content: extracted,
      savedContent: "",
      encoding: tab.encoding,
      lineEnding: tab.lineEnding,
      language: tab.language,
      dirty: true,
    });
    this.tabs.push(newTab);
    this.switchTab(newTab.id);
    this.toast(t(loc, "toastBmExtracted", { count: tab.bookmarks.length }));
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
    this.mainEditor.setBookmarks([]);
    this.mainEditor.replaceWholeDocument(kept);
    this.renderTabs();
    this.renderStatusBar();
    this.renderBookmarksSidebar();
    this.toast(t(this.getLocale(), "toastBmDeleted", { count: removed }));
  }

  // ==================== 矩形ペースト・連番挿入・行頭/行末一括 ====================

  private async pasteRectangularFromClipboard(): Promise<void> {
    if (!this.mainEditor) return;
    const loc = this.getLocale();
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) {
        this.toast(t(loc, "toastClipboardEmpty"));
        return;
      }
      const n = this.mainEditor.pasteRectangular(clip);
      this.toast(t(loc, "toastRectPasted", { count: n }));
    } catch {
      const manual = await this.showTextInputModal(
        t(loc, "toolsRectPaste"),
        t(loc, "promptRectPaste"),
        "",
        loc === "ja" ? "貼り付け" : "Paste"
      );
      if (manual) {
        const n = this.mainEditor.pasteRectangular(manual);
        this.toast(t(loc, "toastRectPasted", { count: n }));
      }
    }
  }

  private openSequenceModal(): void {
    if (!this.mainEditor) return;
    const loc = this.getLocale();
    this.showModal(
      loc === "ja" ? "連番の一括挿入" : "Insert Sequence Numbers",
      `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
        <div class="yz-field"><label>${loc === "ja" ? "開始番号" : "Start Number"}</label><input type="number" class="yz-input" id="seq-start" value="1" /></div>
        <div class="yz-field"><label>${loc === "ja" ? "増分 (ステップ)" : "Step Increment"}</label><input type="number" class="yz-input" id="seq-step" value="1" /></div>
        <div class="yz-field"><label>${loc === "ja" ? "0埋め桁数 (0で無効)" : "Zero-Pad Width (0 = off)"}</label><input type="number" class="yz-input" id="seq-pad" value="3" min="0" max="12" /></div>
        <div class="yz-field"><label>${loc === "ja" ? "未選択時の生成行数" : "Lines (if no selection)"}</label><input type="number" class="yz-input" id="seq-count" value="10" min="1" max="10000" /></div>
        <div class="yz-field"><label>${loc === "ja" ? "接頭辞 (例: ID_)" : "Prefix (e.g. ID_)"}</label><input type="text" class="yz-input" id="seq-prefix" value="" /></div>
        <div class="yz-field"><label>${loc === "ja" ? "接尾辞 (例: : )" : "Suffix (e.g. . )"}</label><input type="text" class="yz-input" id="seq-suffix" value=". " /></div>
      </div>
      <div class="yz-row" style="justify-content:flex-end;">
        <button class="yz-btn yz-btn-accent" id="seq-apply">${loc === "ja" ? "連番を挿入" : "Insert"}</button>
      </div>
    `
    );
    document.getElementById("seq-apply")!.addEventListener("click", () => {
      const startRaw = Number((document.getElementById("seq-start") as HTMLInputElement).value);
      const stepRaw = Number((document.getElementById("seq-step") as HTMLInputElement).value);
      const padRaw = Number((document.getElementById("seq-pad") as HTMLInputElement).value);
      const countRaw = Number((document.getElementById("seq-count") as HTMLInputElement).value);
      const n = this.mainEditor!.insertSequenceNumbers({
        start: Number.isNaN(startRaw) ? 1 : startRaw,
        step: Number.isNaN(stepRaw) ? 1 : stepRaw,
        padWidth: Number.isNaN(padRaw) ? 3 : Math.max(0, padRaw),
        countIfNoSelection: Number.isNaN(countRaw) ? 10 : Math.max(1, countRaw),
        prefix: (document.getElementById("seq-prefix") as HTMLInputElement).value,
        suffix: (document.getElementById("seq-suffix") as HTMLInputElement).value,
      });
      this.closeModal();
      this.toast(t(this.getLocale(), "toastSeqInserted", { count: n }));
    });
  }

  private openPrefixSuffixModal(): void {
    if (!this.mainEditor) return;
    const loc = this.getLocale();
    this.showModal(
      loc === "ja" ? "行頭・行末へ文字列を一括挿入" : "Batch Add Prefix / Suffix",
      `
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
        ${
          loc === "ja"
            ? "選択範囲の各行（未選択時は全行）の行頭・行末へ指定文字列を一括追記します。"
            : "Prepends and appends text to each selected line (or all lines when nothing is selected)."
        }
      </div>
      <div class="yz-field" style="margin-bottom:8px;">
        <label>${loc === "ja" ? '行頭へ挿入する文字列（例: - , &gt; , "）' : 'Prefix (e.g. - , &gt; , ")'}</label>
        <input type="text" class="yz-input" id="ps-prefix" placeholder="${loc === "ja" ? "例: - " : "e.g. - "}" />
      </div>
      <div class="yz-field" style="margin-bottom:10px;">
        <label>${loc === "ja" ? '行末へ挿入する文字列（例: , , ; , "）' : 'Suffix (e.g. , , ; , ")'}</label>
        <input type="text" class="yz-input" id="ps-suffix" placeholder="${loc === "ja" ? "例: ," : "e.g. ,"}" />
      </div>
      <div class="yz-row" style="justify-content:flex-end;">
        <button class="yz-btn yz-btn-accent" id="ps-apply">${loc === "ja" ? "一括挿入を実行" : "Apply"}</button>
      </div>
    `
    );
    (document.getElementById("ps-prefix") as HTMLInputElement).focus();
    document.getElementById("ps-apply")!.addEventListener("click", () => {
      const prefix = (document.getElementById("ps-prefix") as HTMLInputElement).value;
      const suffix = (document.getElementById("ps-suffix") as HTMLInputElement).value;
      const n = this.mainEditor!.insertPrefixSuffix(prefix, suffix);
      this.closeModal();
      this.toast(t(this.getLocale(), "toastPrefixSuffixInserted", { count: n }));
    });
  }

  // ==================== 16進バイナリダンプ（Hex Viewer） ====================

  private async openHexModal(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();

    let currentOffset = 0;
    let totalBytes = 0;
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
        totalBytes = res.totalBytes;

        const prevBtn = document.getElementById("hex-prev") as HTMLButtonElement | null;
        const nextBtn = document.getElementById("hex-next") as HTMLButtonElement | null;
        if (prevBtn) prevBtn.disabled = currentOffset <= 0;
        if (nextBtn) nextBtn.disabled = currentOffset + pageSize >= totalBytes;

        meta.textContent =
          loc === "ja"
            ? `表示: ${res.offset.toLocaleString()} 〜 ${(res.offset + res.length).toLocaleString()} / 全 ${res.totalBytes.toLocaleString()} バイト（${tab.encoding} / ${tab.lineEnding}）`
            : `Showing ${res.offset.toLocaleString()} – ${(res.offset + res.length).toLocaleString()} of ${res.totalBytes.toLocaleString()} bytes (${tab.encoding} / ${tab.lineEnding})`;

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
            ${rowsHtml || `<div class="yz-empty-hint">${loc === "ja" ? "データが空です" : "Empty data"}</div>`}
          </div>
        `;
      } catch (err) {
        out.innerHTML = `<div class="yz-empty-hint">${escapeHtml(String(err))}</div>`;
      }
    };

    this.showModal(
      loc === "ja" ? `16進バイナリダンプ — ${tab.title}` : `Hex Binary Viewer — ${tab.title}`,
      `
      <div class="yz-row" style="justify-content:space-between;margin-bottom:8px;">
        <span id="hex-meta" style="font-size:12px;color:var(--text-secondary);">${loc === "ja" ? "読込中..." : "Loading..."}</span>
        ${
          tab.isLargeFile && tab.path
            ? `<div class="yz-row">
                <button class="yz-btn yz-btn-sm" id="hex-prev">◀ ${loc === "ja" ? "前 4KB" : "Prev 4KB"}</button>
                <button class="yz-btn yz-btn-sm" id="hex-next">${loc === "ja" ? "次 4KB" : "Next 4KB"} ▶</button>
              </div>`
            : ""
        }
      </div>
      <div id="hex-output"></div>
      `,
      true
    );

    document.getElementById("hex-prev")?.addEventListener("click", () => {
      if (currentOffset <= 0) return;
      currentOffset = Math.max(0, currentOffset - pageSize);
      void loadAndRender();
    });
    document.getElementById("hex-next")?.addEventListener("click", () => {
      if (currentOffset + pageSize >= totalBytes) return;
      currentOffset += pageSize;
      void loadAndRender();
    });

    await loadAndRender();
  }

  // ==================== CSV / TSV テーブルビュー ====================

  private openCsvModal(): void {
    const tab = this.getActiveTab();
    const loc = this.getLocale();
    if (!tab || tab.isLargeFile) {
      this.toast(t(loc, "toastCsvNormalOnly"));
      return;
    }

    let delimiter: "," | "\t" = detectDelimiter(tab.content);
    let sortCol = -1;
    let sortAsc = true;

    this.showModal(
      loc === "ja" ? `CSV / TSV テーブルビュー — ${tab.title}` : `CSV / TSV Table View — ${tab.title}`,
      `
      <div class="yz-row" style="margin-bottom:8px;flex-wrap:wrap;">
        <select class="yz-select" id="csv-delim">
          <option value="," ${delimiter === "," ? "selected" : ""}>${loc === "ja" ? "区切り: カンマ (CSV)" : "Delimiter: Comma (CSV)"}</option>
          <option value="\t" ${delimiter === "\t" ? "selected" : ""}>${loc === "ja" ? "区切り: タブ (TSV)" : "Delimiter: Tab (TSV)"}</option>
        </select>
        <input type="text" class="yz-input" id="csv-filter" placeholder="${loc === "ja" ? "行データを検索フィルタ..." : "Filter rows..."}" style="flex:1;" />
        <button class="yz-btn yz-btn-sm yz-btn-accent" id="csv-align-btn">${loc === "ja" ? "本文を縦列揃え整形" : "Align Columns"}</button>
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
        hostEl.innerHTML = `<div class="yz-empty-hint">${loc === "ja" ? "データがありません" : "No data"}</div>`;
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
              : va.localeCompare(vb, loc === "ja" ? "ja" : "en");
          return sortAsc ? cmp : -cmp;
        });
      }

      const displayBody = body.slice(0, 2000);
      metaEl.textContent =
        loc === "ja"
          ? `${header.length} 列 × ${body.length.toLocaleString()} 行（ヘッダクリックで昇順/降順ソート${body.length > 2000 ? " ※先頭 2,000 行を表示" : ""}）`
          : `${header.length} cols × ${body.length.toLocaleString()} rows (click header to sort${body.length > 2000 ? "; showing first 2,000" : ""})`;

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
      this.toast(t(this.getLocale(), "toastCsvAlignedModal"));
    });

    renderTable();
  }

  // ==================== キーバインド編集 & プリセット切替 ====================

  private openKeybindingsModal(): void {
    const renderBody = () => {
      const loc = this.getLocale();
      const preset = this.keymap.getPreset();
      const bindings = this.keymap.getBindings();
      this.showModal(
        loc === "ja" ? "キーバインド設定" : "Keybindings & Presets",
        `
        <div class="yz-row" style="margin-bottom:10px;">
          <button class="yz-btn ${preset === "standard" ? "yz-btn-accent" : ""}" id="km-standard" style="flex:1;">
            ${loc === "ja" ? "標準プリセット (Ctrl+R 置換 / Ctrl+G 行移動)" : "Standard (Ctrl+R Replace / Ctrl+G Line)"}
          </button>
          <button class="yz-btn ${preset === "classic" ? "yz-btn-accent" : ""}" id="km-classic" style="flex:1;">
            ${loc === "ja" ? "クラシック Windows プリセット (Ctrl+G Grep / Ctrl+J 行移動)" : "Classic Windows (Ctrl+G Grep / Ctrl+J Line)"}
          </button>
        </div>
        <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:8px;">
          ${
            loc === "ja"
              ? "各行のショートカットボタンを押してから新しいキーを押すと、リアルタイムに再割り当てできます。"
              : "Click any shortcut button and press a new key combination to rebind in real time."
          }
        </div>
        <div id="km-list" style="display:flex;flex-direction:column;">
          ${bindings
            .map(
              (b) => `
            <div class="yz-keymap-row">
              <span>${escapeHtml(loc === "ja" ? b.label : b.labelEn)}</span>
              <button class="yz-btn yz-btn-sm" data-rebind="${b.command}">${escapeHtml(
                b.shortcut || (loc === "ja" ? "未設定" : "Unset")
              )}</button>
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
        this.toast(t(this.getLocale(), p === "classic" ? "toastKeymapClassic" : "toastKeymapStandard"));
      };

      document.getElementById("km-standard")!.addEventListener("click", () => switchPreset("standard"));
      document.getElementById("km-classic")!.addEventListener("click", () => switchPreset("classic"));

      this.modalHostEl.querySelectorAll<HTMLButtonElement>("[data-rebind]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cmd = btn.dataset.rebind!;
          btn.textContent = loc === "ja" ? "キーを入力..." : "Press key...";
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
            this.toast(t(this.getLocale(), "toastShortcutChanged", { combo }));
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
    const loc = this.getLocale();
    const curMark = t(loc, "currentBadge");
    this.showModal(
      loc === "ja" ? "折り返し設定" : "Word Wrap Settings",
      `
      <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px;">
        <button class="yz-cmd-item ${cur === "window" ? "selected" : ""}" data-wrap-mode="window">
          <span>${loc === "ja" ? "ウィンドウ右端に合わせて折り返す（リアルタイム追従）" : "Wrap at Window Edge (Real-time)"}</span>
          <span>${cur === "window" ? curMark : ""}</span>
        </button>
        <button class="yz-cmd-item ${cur === "column" ? "selected" : ""}" data-wrap-mode="column">
          <span>${loc === "ja" ? "指定桁数で折り返す（固定桁モード）" : "Wrap at Fixed Column"}</span>
          <span>${cur === "column" ? curMark : ""}</span>
        </button>
        <button class="yz-cmd-item ${cur === "none" ? "selected" : ""}" data-wrap-mode="none">
          <span>${loc === "ja" ? "折り返さない（横スクロール表示）" : "No Wrap (Horizontal Scroll)"}</span>
          <span>${cur === "none" ? curMark : ""}</span>
        </button>
      </div>
      <div class="yz-row" style="border-top:1px solid var(--border);padding-top:10px;">
        <label style="font-size:12px;color:var(--text-secondary);">${loc === "ja" ? "指定折り返し桁数:" : "Wrap Column:"}</label>
        <input type="number" class="yz-input" id="wrap-col-input" value="${this.settings.rulerColumn}" min="40" max="400" style="width:90px;" />
        <button class="yz-btn yz-btn-accent" id="wrap-col-apply">${loc === "ja" ? "この桁数で折り返す" : "Apply Column Wrap"}</button>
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
          pinned: t.pinned,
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
            this.tabs.push(
              this.createTabObject({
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
                totalChars: res.isLargeFile ? res.totalChars : content.length,
                sizeBytes: res.sizeBytes,
                hadDecodeErrors: res.hadDecodeErrors,
                cursorLine: st.cursorLine || 1,
                bookmarks: Array.isArray(st.bookmarks) ? st.bookmarks : [],
                fileMtimeMs: stamp.modifiedMs,
                pinned: Boolean(st.pinned),
              })
            );
          } catch {
            // 移動・削除済みファイルは静かにスキップ
          }
        } else if (typeof st.content === "string") {
          const bufId = await backend.createEmptyBuffer();
          this.tabs.push(
            this.createTabObject({
              bufferId: bufId,
              title: st.title || `${t(this.getLocale(), "untitledPrefix")}.txt`,
              content: st.content,
              savedContent: st.content,
              encoding: st.encoding || "UTF-8",
              lineEnding: st.lineEnding || "CRLF",
              language: st.language || "plaintext",
              cursorLine: st.cursorLine || 1,
              bookmarks: Array.isArray(st.bookmarks) ? st.bookmarks : [],
              pinned: Boolean(st.pinned),
            })
          );
        }
      }

      if (this.tabs.length === 0) return false;
      this.sortTabsByPin();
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
    const loc = this.getLocale();
    this.showModal(
      loc === "ja" ? "最近開いたファイル" : "Recent Files",
      this.recentFiles.length === 0
        ? `<div class="yz-empty-hint">${
            loc === "ja" ? "まだ最近開いたローカルファイルの履歴がありません。" : "No recent local files yet."
          }</div>`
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
              <button class="yz-btn yz-btn-sm yz-btn-danger" id="recent-clear-btn">${
                loc === "ja" ? "履歴をクリア" : "Clear History"
              }</button>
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
      this.toast(t(this.getLocale(), "toastRecentCleared"));
    });
  }

  private async createTabWithText(title: string, text: string, language: LanguageId = "plaintext"): Promise<void> {
    const bufId = await backend.createEmptyBuffer();
    const tab = this.createTabObject({
      bufferId: bufId,
      title,
      content: text,
      savedContent: "",
      language,
      dirty: true,
    });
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
    if (this.pollingExternal) return;
    this.pollingExternal = true;
    try {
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
        if (tab.tailEnabled) {
          const tailRes = await backend.pollTailUpdate(tab.bufferId);
          if (stamp.modifiedMs > 0) tab.fileMtimeMs = stamp.modifiedMs;
          if (tailRes.updated) {
            if (!tailRes.rotated && tab.isLargeFile) {
              tab.totalLines = tailRes.totalLines;
              tab.totalChars = tailRes.totalChars;
              tab.sizeBytes = tailRes.sizeBytes;
              if (tab.id === this.activeTabId) {
                this.largeViewer?.updateTotalLines(tab.totalLines, true);
                this.renderStatusBar();
              }
            } else if (!tailRes.rotated && !tab.isLargeFile && tailRes.appendedText != null) {
              tab.content = tailRes.appendedText;
              tab.savedContent = tailRes.appendedText;
              tab.totalLines = tailRes.totalLines;
              tab.totalChars = tailRes.totalChars;
              tab.sizeBytes = tailRes.sizeBytes;
              tab.dirty = false;
              if (tab.id === this.activeTabId && this.mainEditor) {
                this.mainEditor.setDocument(tab.content, tab.language, tab.lineEnding, this.settings, tab.bookmarks);
                this.mainEditor.scrollToBottom();
                this.renderTabs();
                this.renderStatusBar();
              }
            } else {
              await this.reloadTabFromDisk(tab, true);
            }
          }
        } else if (stamp.modifiedMs !== tab.fileMtimeMs) {
          tab.fileMtimeMs = stamp.modifiedMs;
          tab.externalModified = true;
          if (tab.id === this.activeTabId) this.updateExternalBanner();
        }
      }
    } finally {
      this.pollingExternal = false;
    }
  }

  private updateExternalBanner(): void {
    const tab = this.getActiveTab();
    const show = Boolean(tab?.externalModified);
    this.extBannerEl.classList.toggle("hidden", !show);
  }

  private async reloadTabFromDisk(
    tab: DocumentTab,
    scrollBottom: boolean,
    forcedEncoding?: TextEncoding
  ): Promise<void> {
    if (!tab.path) return;
    try {
      const prevBufferId = tab.bufferId;
      const res = await backend.openFile(tab.path, forcedEncoding ?? tab.encoding);
      await backend.closeBuffer(prevBufferId);

      tab.bufferId = res.bufferId;
      tab.content = res.content ?? "";
      tab.savedContent = res.content ?? "";
      tab.encoding = res.encoding;
      tab.lineEnding = res.lineEnding;
      tab.isLargeFile = res.isLargeFile;
      tab.totalLines = res.totalLines;
      tab.totalChars = res.totalChars;
      tab.sizeBytes = res.sizeBytes;
      tab.hadDecodeErrors = res.hadDecodeErrors;
      tab.dirty = false;
      tab.externalModified = false;

      if (tab.id === this.activeTabId) {
        if (tab.isLargeFile) {
          this.mountActiveTab();
          if (scrollBottom) this.largeViewer?.goToLine(tab.totalLines);
        } else if (this.mainEditor) {
          this.mainEditor.setDocument(
            tab.content,
            tab.language,
            tab.lineEnding,
            this.settings,
            tab.bookmarks,
            !scrollBottom
          );
          if (scrollBottom) {
            this.mainEditor.scrollToBottom();
          }
        }
        this.updateExternalBanner();
        this.renderTabs();
        this.renderStatusBar();
        if (this.mdPreviewEnabled) this.refreshMdPreview();
      } else {
        this.mainEditor?.disposeTab(tab.id);
      }
      if (!scrollBottom) {
        this.toast(t(this.getLocale(), "toastReloadedDisk", { title: tab.title }));
      }
    } catch (err) {
      this.toast(t(this.getLocale(), "toastReloadError", { err: String(err) }));
    }
  }

  private toggleTailMode(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();
    if (!tab.path) {
      this.toast(t(loc, "toastTailSavedOnly"));
      return;
    }
    tab.tailEnabled = !tab.tailEnabled;
    this.updateToolbarStates();
    if (tab.tailEnabled) {
      this.toast(t(loc, "toastTailOn", { title: tab.title }));
      if (tab.isLargeFile) this.largeViewer?.goToLine(tab.totalLines);
      else this.mainEditor?.scrollToBottom();
    } else {
      this.toast(t(loc, "toastTailOff"));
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

  private scheduleMdPreviewRefresh(): void {
    if (!this.mdPreviewEnabled) return;
    if (this.mdPreviewTimer) window.clearTimeout(this.mdPreviewTimer);
    this.mdPreviewTimer = window.setTimeout(() => {
      this.mdPreviewTimer = null;
      this.refreshMdPreview();
    }, 60);
  }

  private refreshMdPreview(): void {
    if (!this.mdPreviewEnabled) return;
    const tab = this.getActiveTab();
    if (!tab) return;
    const prefix = this.getLocale() === "ja" ? "Markdown プレビュー" : "Markdown Preview";
    this.secondaryTitleEl.textContent = `${prefix} — ${tab.title}`;
    const html = renderMarkdownHtml(tab.content);
    const existing = this.secondaryMountEl.querySelector<HTMLElement>(".yz-md-preview");
    if (existing) {
      const prevTop = existing.scrollTop;
      existing.innerHTML = html;
      existing.scrollTop = prevTop;
    } else {
      this.secondaryMountEl.innerHTML = `<article class="yz-md-preview">${html}</article>`;
    }
  }

  private runJsonTool(mode: "format" | "minify" | "validate"): void {
    const tab = this.getActiveTab();
    if (!tab || !this.mainEditor || tab.isLargeFile) return;
    const loc = this.getLocale();

    const res = validateAndFormatJson(tab.content, this.settings.tabSize);
    if (!res.ok) {
      const locInfo = res.errorLine
        ? loc === "ja"
          ? ` (行 ${res.errorLine}, 列 ${res.errorCol ?? 1})`
          : ` (Ln ${res.errorLine}, Col ${res.errorCol ?? 1})`
        : "";
      this.toast(t(loc, "toastJsonErr", { loc: locInfo, msg: res.errorMessage ?? "" }));
      if (res.errorLine) {
        this.mainEditor.goToLine(res.errorLine, res.errorCol ?? 1);
      }
      return;
    }

    if (mode === "validate") {
      this.toast(t(loc, "toastJsonOk"));
      return;
    }
    const next = mode === "format" ? res.formatted! : res.minified!;
    tab.language = "json";
    this.mainEditor.replaceWholeDocument(next, "json");
    this.renderTabs();
    this.renderStatusBar();
    this.toast(t(loc, mode === "format" ? "toastJsonFormatted" : "toastJsonMinified"));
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

    addItem(icons.search(14), t(loc, "menuQuickOpen"), this.keymap.getShortcut("quickOpen"), () => void this.openQuickOpenModal());
    addItem(icons.history(14), t(loc, "menuReopenClosedTab"), this.keymap.getShortcut("reopenClosedTab"), () => void this.reopenClosedTab());
    addItem(icons.stats(14), t(loc, "menuTextStats"), "", () => this.openTextStatsModal());
    addSep();
    addItem(icons.save(14), t(loc, "menuSaveAs"), this.keymap.getShortcut("saveAs"), () => void this.saveActiveTab(true));
    addItem(icons.history(14), t(loc, "menuRecent"), "", () => this.openRecentFilesModal());
    addSep();
    addItem(icons.replace(14), t(loc, "menuFindReplace"), this.keymap.getShortcut("toggleReplace"), () => this.openFindBar(true));
    addItem(icons.goto(14), t(loc, "menuGoto"), this.keymap.getShortcut("gotoLine"), () => this.openGotoLineModal());
    addItem(icons.diff(14), t(loc, "menuDiff"), this.keymap.getShortcut("openDiff"), () => void this.openDiffModal());
    addItem(icons.diff(14), t(loc, "menuDiffFiles"), "", () => void this.openDiffModal(true));
    addItem(icons.printer(14), t(loc, "menuPrint"), "", () => this.printDocument());
    addItem(icons.fileCode(14), t(loc, "menuExportMdHtml"), "", () => void this.exportMarkdownHtml());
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
    addItem(icons.settings(14), t(loc, "menuSettings"), this.keymap.getShortcut("openSettings"), () => this.openSettingsModal());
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
        this.findVisible = false;
        this.replaceVisible = false;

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
    const loc = this.getLocale();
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

    addItem(tab.pinned ? t(loc, "tabUnpin") : t(loc, "tabPin"), () => this.togglePinTab(tab.id));
    addSep();
    addItem(t(loc, "tabClose"), () => void this.closeTab(tab.id), Boolean(tab.pinned));
    addItem(
      t(loc, "tabCloseOthers"),
      () => void this.closeOtherTabs(tab.id),
      this.tabs.filter((t) => t.id !== tab.id && !t.pinned).length === 0
    );
    addItem(
      loc === "ja" ? "右側のタブをすべて閉じる" : "Close Tabs to the Right",
      () => void this.closeTabsToRight(tab.id),
      this.tabs.findIndex((t) => t.id === tab.id) === this.tabs.length - 1
    );
    addSep();
    addItem(
      loc === "ja" ? "フルパスをコピー" : "Copy Full Path",
      async () => {
        if (!tab.path) return;
        await navigator.clipboard.writeText(tab.path);
        this.toast(t(this.getLocale(), "toastPathCopied"));
      },
      !tab.path
    );
    addItem(
      loc === "ja" ? "エクスプローラで表示" : "Reveal in File Explorer",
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
    addItem(loc === "ja" ? "文字コードを変更 / 再読込..." : "Change / Reload Encoding...", () => {
      this.switchTab(tab.id);
      this.openEncodingModal();
    });
    addItem(
      loc === "ja" ? "分割ペインで開く" : "Open in Split Pane",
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
    const others = this.tabs.filter((t) => t.id !== keepId && !t.pinned).map((t) => t.id);
    for (const id of others) {
      await this.closeTab(id);
    }
  }

  private async closeTabsToRight(tabId: string): Promise<void> {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const targets = this.tabs
      .slice(idx + 1)
      .filter((t) => !t.pinned)
      .map((t) => t.id);
    for (const id of targets) {
      await this.closeTab(id);
    }
  }

  // ==================== 統合設定・文字数統計・Grep プレビュー ====================

  private openGrepReplacePreviewModal(req: GrepReplaceRequest, preview: GrepReplacePreviewResponse): void {
    const loc = this.getLocale();
    if (preview.files.length === 0) {
      this.showModal(
        t(loc, "grepPreviewTitle"),
        `<div class="yz-empty-hint">${escapeHtml(t(loc, "grepPreviewEmpty"))}</div>`
      );
      return;
    }

    const metaText =
      t(loc, "grepPreviewMeta", {
        count: preview.totalReplacements.toLocaleString(),
        files: preview.totalFiles.toLocaleString(),
        ms: preview.elapsedMs,
      }) + (preview.truncated ? t(loc, "grepPreviewTruncated") : "");

    const filesHtml = preview.files
      .map(
        (f, i) => `
        <div class="yz-grep-preview-file">
          <div class="yz-grep-preview-header">
            <label class="yz-row" style="cursor:pointer;min-width:0;flex:1;">
              <input type="checkbox" class="grep-preview-check" data-idx="${i}" checked />
              <strong style="white-space:nowrap;">${escapeHtml(f.fileName)}</strong>
              <span class="yz-muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>
            </label>
            <span class="yz-kbd">${f.replacementCount} (${escapeHtml(f.encoding)})</span>
          </div>
          <div class="yz-grep-preview-diff">
            ${f.samples
              .map(
                (s) => `
                <div class="yz-grep-preview-line">
                  <div class="yz-grep-preview-ln">${s.line}</div>
                  <div class="yz-grep-preview-changes">
                    <div class="yz-grep-preview-before">- ${escapeHtml(s.before)}</div>
                    <div class="yz-grep-preview-after">+ ${escapeHtml(s.after)}</div>
                  </div>
                </div>
              `
              )
              .join("")}
          </div>
        </div>
      `
      )
      .join("");

    this.showModal(
      t(loc, "grepPreviewTitle"),
      `
      <div class="yz-row" style="justify-content:space-between;margin-bottom:10px;">
        <span class="yz-muted">${escapeHtml(metaText)}</span>
        <button class="yz-btn yz-btn-danger" id="grep-preview-apply">${escapeHtml(t(loc, "grepPreviewApplyBtn", { files: preview.files.length }))}</button>
      </div>
      <div style="max-height:58vh;overflow-y:auto;">${filesHtml}</div>
      `,
      true
    );

    const applyBtn = document.getElementById("grep-preview-apply") as HTMLButtonElement;
    const checks = Array.from(this.modalHostEl.querySelectorAll<HTMLInputElement>(".grep-preview-check"));

    const updateCount = () => {
      const selected = checks.filter((c) => c.checked).length;
      applyBtn.disabled = selected === 0;
      applyBtn.textContent = t(loc, "grepPreviewApplyBtn", { files: selected });
    };

    checks.forEach((c) => c.addEventListener("change", updateCount));

    applyBtn.addEventListener("click", async () => {
      const excludePaths = checks
        .filter((c) => !c.checked)
        .map((c) => preview.files[Number(c.dataset.idx)].path);
      this.closeModal();
      try {
        const res = await backend.grepReplaceFolder({
          ...req,
          excludePaths: excludePaths.length > 0 ? excludePaths : null,
        });
        this.toast(
          t(loc, "toastGrepReplaced", {
            files: res.modifiedFiles,
            count: res.totalReplacements,
            ms: res.elapsedMs,
          })
        );
      } catch (err) {
        this.toast(t(loc, "toastGrepReplaceError", { err: String(err) }));
      }
    });
  }

  private openTextStatsModal(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();
    const content = !tab.isLargeFile && this.mainEditor ? this.mainEditor.getContent() : tab.content;
    const stats = tab.isLargeFile
      ? {
          totalChars: tab.totalChars,
          charsNoWhitespace: tab.totalChars,
          fullWidthChars: 0,
          halfWidthChars: tab.totalChars,
          lines: tab.totalLines,
          paragraphs: tab.totalLines,
          manuscriptPages: tab.totalChars > 0 ? Math.ceil(tab.totalChars / 400) : 0,
          readingMinutes: tab.totalChars > 0 ? Math.max(1, Math.round(tab.totalChars / 500)) : 0,
        }
      : computeTextStats(content);

    this.showModal(
      `${t(loc, "statsTitle")} — ${tab.title}`,
      `
      <div class="yz-stats-grid">
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsTotalChars"))}</span>
          <span class="yz-stat-value">${stats.totalChars.toLocaleString()}</span>
        </div>
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsCharsNoWs"))}</span>
          <span class="yz-stat-value">${stats.charsNoWhitespace.toLocaleString()}</span>
        </div>
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsManuscript"))}</span>
          <span class="yz-stat-value">${escapeHtml(t(loc, "statsManuscriptUnit", { pages: stats.manuscriptPages.toLocaleString() }))}</span>
          <span class="yz-stat-sub">400 × ${stats.manuscriptPages.toLocaleString()}</span>
        </div>
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsReadingTime"))}</span>
          <span class="yz-stat-value">${escapeHtml(t(loc, "statsReadingMinutes", { min: stats.readingMinutes }))}</span>
        </div>
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsFullWidth"))}</span>
          <span class="yz-stat-value">${stats.fullWidthChars.toLocaleString()}</span>
        </div>
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsHalfWidth"))}</span>
          <span class="yz-stat-value">${stats.halfWidthChars.toLocaleString()}</span>
        </div>
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsLines"))}</span>
          <span class="yz-stat-value">${stats.lines.toLocaleString()}</span>
        </div>
        <div class="yz-stat-card">
          <span class="yz-stat-label">${escapeHtml(t(loc, "statsParagraphs"))}</span>
          <span class="yz-stat-value">${stats.paragraphs.toLocaleString()}</span>
        </div>
      </div>
      `,
      true
    );
  }

  private printDocument(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    if (tab.isLargeFile) {
      this.toast(
        this.getLocale() === "ja"
          ? "大容量ファイルモードでは直接印刷に未対応です"
          : "Printing is not supported in large-file mode"
      );
      return;
    }
    const content = this.mainEditor ? this.mainEditor.getContent() : tab.content;
    const sheet = document.createElement(this.mdPreviewEnabled ? "article" : "pre");
    sheet.className = this.mdPreviewEnabled ? "yz-print-sheet yz-md-preview" : "yz-print-sheet";
    if (this.mdPreviewEnabled) {
      sheet.innerHTML = renderMarkdownHtml(content);
    } else {
      sheet.textContent = content;
    }
    document.body.appendChild(sheet);
    document.body.classList.add("yz-printing");
    const cleanup = () => {
      document.body.classList.remove("yz-printing");
      sheet.remove();
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    try {
      window.print();
    } finally {
      cleanup();
    }
  }

  private async exportMarkdownHtml(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) return;
    const loc = this.getLocale();
    const content = !tab.isLargeFile && this.mainEditor ? this.mainEditor.getContent() : tab.content;
    const html = buildStandaloneMarkdownHtml(tab.title, content);
    const defaultName = `${tab.title.replace(/\.[^.]+$/, "")}.html`;
    let savedName = defaultName;
    try {
      if (isTauriRuntime()) {
        const path = await backend.pickSaveFilePath(defaultName, t(loc, "menuExportMdHtml"));
        if (!path) return;
        await backend.writeJsonFile(path, html);
        savedName = path.split(/[\\/]/).pop() || defaultName;
      } else {
        const blob = new Blob([html], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = defaultName;
        a.click();
        URL.revokeObjectURL(url);
      }
      this.toast(t(loc, "toastMdHtmlExported", { name: savedName }));
    } catch (err) {
      this.toast(String(err));
    }
  }

  private openSettingsModal(): void {
    const loc = this.getLocale();
    const s = this.settings;
    const presetMatch = FONT_PRESETS.some((f) => f.value === s.fontFamily);
    const userSnippets = loadUserSnippets();

    this.showModal(
      t(loc, "settingsTitle"),
      `
      <div class="yz-settings-grid">
        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsThemeLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsThemeDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <select class="yz-select" id="set-theme">
              <option value="midnight" ${s.theme === "midnight" ? "selected" : ""}>${escapeHtml(t(loc, "themeNameMidnight"))}</option>
              <option value="porcelain" ${s.theme === "porcelain" ? "selected" : ""}>${escapeHtml(t(loc, "themeNamePorcelain"))}</option>
              <option value="kinari" ${s.theme === "kinari" ? "selected" : ""}>${escapeHtml(t(loc, "themeNameKinari"))}</option>
              <option value="obsidian" ${s.theme === "obsidian" ? "selected" : ""}>${escapeHtml(t(loc, "themeNameObsidian"))}</option>
            </select>
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsLocaleLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsLocaleDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <select class="yz-select" id="set-locale">
              <option value="auto" ${s.locale === "auto" ? "selected" : ""}>${escapeHtml(t(loc, "uiLangAuto"))}</option>
              <option value="ja" ${s.locale === "ja" ? "selected" : ""}>${escapeHtml(t(loc, "uiLangJa"))}</option>
              <option value="en" ${s.locale === "en" ? "selected" : ""}>${escapeHtml(t(loc, "uiLangEn"))}</option>
            </select>
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsFontFamilyLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsFontFamilyDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <select class="yz-select" id="set-font-family" style="max-width:240px;">
              ${FONT_PRESETS.map(
                (f) => `<option value="${escapeHtml(f.value)}" ${s.fontFamily === f.value ? "selected" : ""}>${escapeHtml(loc === "ja" ? f.label : f.labelEn)}</option>`
              ).join("")}
              ${!presetMatch ? `<option value="${escapeHtml(s.fontFamily)}" selected>Custom</option>` : ""}
            </select>
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsFontSizeLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsFontSizeDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <input type="number" class="yz-input" id="set-font-size" min="10" max="28" value="${s.fontSize}" style="width:76px;" />
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsWrapLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsWrapDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <select class="yz-select" id="set-wrap-mode">
              <option value="window" ${s.wrapMode === "window" ? "selected" : ""}>${escapeHtml(t(loc, "stWrapWindow"))}</option>
              <option value="column" ${s.wrapMode === "column" ? "selected" : ""}>${escapeHtml(t(loc, "stWrapCol", { col: s.rulerColumn }))}</option>
              <option value="none" ${s.wrapMode === "none" ? "selected" : ""}>${escapeHtml(t(loc, "stWrapNone"))}</option>
            </select>
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsRulerColLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsRulerColDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <label class="yz-check"><input type="checkbox" id="set-show-ruler" ${s.showRuler ? "checked" : ""} /> Ruler</label>
            <input type="number" class="yz-input" id="set-ruler-col" min="40" max="400" value="${s.rulerColumn}" style="width:76px;" />
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsTabSizeLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsTabSizeDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <select class="yz-select" id="set-tab-size">
              <option value="2" ${s.tabSize === 2 ? "selected" : ""}>2</option>
              <option value="4" ${s.tabSize === 4 ? "selected" : ""}>4</option>
              <option value="8" ${s.tabSize === 8 ? "selected" : ""}>8</option>
            </select>
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsInsertSpacesLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsInsertSpacesDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <input type="checkbox" id="set-insert-spaces" ${s.insertSpaces ? "checked" : ""} />
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsInvisiblesLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsInvisiblesDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <input type="checkbox" id="set-invisibles" ${s.showInvisibles ? "checked" : ""} />
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsActiveLineLabel"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "settingsActiveLineDesc"))}</span>
          </div>
          <div class="yz-settings-control">
            <input type="checkbox" id="set-active-line" ${s.highlightActiveLine ? "checked" : ""} />
          </div>
        </div>

        <div class="yz-settings-row">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${escapeHtml(t(loc, "settingsPortableTitle"))}</span>
            <span class="yz-settings-label-desc">settings.json (Settings + Keybindings + Macro)</span>
          </div>
          <div class="yz-settings-control">
            <button class="yz-btn yz-btn-sm" id="set-export-json">${icons.download(13)} ${escapeHtml(t(loc, "settingsExportBtn"))}</button>
            <button class="yz-btn yz-btn-sm" id="set-import-json">${icons.upload(13)} ${escapeHtml(t(loc, "settingsImportBtn"))}</button>
          </div>
        </div>

        <div class="yz-settings-row" style="flex-direction:column;align-items:stretch;">
          <div class="yz-settings-label">
            <span class="yz-settings-label-title">${icons.sparkles(13)} ${escapeHtml(t(loc, "snippetsTitle"))}</span>
            <span class="yz-settings-label-desc">${escapeHtml(t(loc, "snippetsUserTitle"))}</span>
          </div>
          <div id="set-snippets-list" style="display:flex;flex-direction:column;gap:4px;">
            ${
              userSnippets.length > 0
                ? userSnippets
                    .map(
                      (sn) => `
                  <div class="yz-row" style="justify-content:space-between;padding:4px 8px;border-radius:6px;background:var(--bg-editor);border:1px solid var(--border-subtle);">
                    <span style="font-size:12px;">
                      <span class="yz-kbd">${escapeHtml(sn.trigger)}</span>
                      <strong style="margin:0 6px;">${escapeHtml(sn.label)}</strong>
                      <span class="yz-muted">[${escapeHtml(sn.language ?? "all")}]</span>
                    </span>
                    <button class="yz-btn yz-btn-sm yz-btn-danger" data-del-snippet="${escapeHtml(sn.id)}">${escapeHtml(t(loc, "snippetsDeleteBtn"))}</button>
                  </div>
                `
                    )
                    .join("")
                : `<div class="yz-muted" style="font-size:11.5px;">${escapeHtml(t(loc, "snippetsEmptyUser"))}</div>`
            }
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 120px;gap:6px;margin-top:4px;">
            <input type="text" class="yz-input" id="snip-trigger" placeholder="${escapeHtml(t(loc, "snippetsTriggerLabel"))}" />
            <input type="text" class="yz-input" id="snip-label" placeholder="${escapeHtml(t(loc, "snippetsLabelLabel"))}" />
            <select class="yz-select" id="snip-lang">
              <option value="all">all</option>
              <option value="markdown">markdown</option>
              <option value="typescript">typescript</option>
              <option value="rust">rust</option>
              <option value="python">python</option>
              <option value="yaml">yaml</option>
              <option value="shell">shell</option>
              <option value="powershell">powershell</option>
            </select>
          </div>
          <div class="yz-row" style="margin-top:6px;">
            <textarea class="yz-input" id="snip-body" rows="2" style="width:100%;font-family:var(--font-mono);resize:vertical;" placeholder="${escapeHtml(t(loc, "snippetsBodyLabel"))}"></textarea>
            <button class="yz-btn yz-btn-sm yz-btn-accent" id="snip-add-btn">${escapeHtml(t(loc, "snippetsAddBtn"))}</button>
          </div>
        </div>
      </div>
      `,
      true
    );

    document.getElementById("set-theme")!.addEventListener("change", (e) => {
      const theme = (e.target as HTMLSelectElement).value as EditorTheme;
      this.settings.theme = theme;
      this.saveSettings();
      this.applyTheme(theme);
      this.updateToolbarStates();
    });

    document.getElementById("set-locale")!.addEventListener("change", (e) => {
      const nextLocale = (e.target as HTMLSelectElement).value as UiLocale;
      this.settings.locale = nextLocale;
      this.saveSettings();
      this.renderShell();
      this.applySidebarWidth();
      this.mountActiveTab();
      this.renderTabs();
      this.renderSidebar();
      this.renderStatusBar();
      this.updateToolbarStates();
      this.updateExternalBanner();
      this.openSettingsModal();
    });

    document.getElementById("set-font-family")!.addEventListener("change", (e) => {
      const ff = (e.target as HTMLSelectElement).value;
      this.settings.fontFamily = ff;
      document.documentElement.style.setProperty("--font-mono", ff);
      this.saveSettings();
      this.applyEditorSettingsToAll();
    });

    document.getElementById("set-font-size")!.addEventListener("change", (e) => {
      const sz = Math.max(10, Math.min(28, Number((e.target as HTMLInputElement).value) || 14));
      this.settings.fontSize = sz;
      this.saveSettings();
      this.applyEditorSettingsToAll();
    });

    document.getElementById("set-wrap-mode")!.addEventListener("change", (e) => {
      const mode = (e.target as HTMLSelectElement).value as WrapMode;
      this.setWrapMode(mode);
    });

    document.getElementById("set-show-ruler")!.addEventListener("change", (e) => {
      this.settings.showRuler = (e.target as HTMLInputElement).checked;
      this.saveSettings();
      this.applyEditorSettingsToAll();
    });

    document.getElementById("set-ruler-col")!.addEventListener("change", (e) => {
      const col = Math.max(40, Math.min(400, Number((e.target as HTMLInputElement).value) || 100));
      this.settings.rulerColumn = col;
      this.saveSettings();
      this.applyEditorSettingsToAll();
      this.renderStatusBar();
    });

    document.getElementById("set-tab-size")!.addEventListener("change", (e) => {
      this.settings.tabSize = Number((e.target as HTMLSelectElement).value) || 4;
      this.saveSettings();
      this.applyEditorSettingsToAll();
      this.renderStatusBar();
    });

    document.getElementById("set-insert-spaces")!.addEventListener("change", (e) => {
      this.settings.insertSpaces = (e.target as HTMLInputElement).checked;
      this.saveSettings();
      this.applyEditorSettingsToAll();
      this.renderStatusBar();
    });

    document.getElementById("set-invisibles")!.addEventListener("change", (e) => {
      this.settings.showInvisibles = (e.target as HTMLInputElement).checked;
      this.saveSettings();
      this.applyEditorSettingsToAll();
      this.updateToolbarStates();
    });

    document.getElementById("set-active-line")!.addEventListener("change", (e) => {
      this.settings.highlightActiveLine = (e.target as HTMLInputElement).checked;
      this.saveSettings();
      this.applyEditorSettingsToAll();
    });

    document.getElementById("set-export-json")!.addEventListener("click", async () => {
      const payload = JSON.stringify(
        {
          version: 1,
          settings: this.settings,
          keymap: {
            preset: this.keymap.getPreset(),
            bindings: this.keymap.getBindings(),
          },
          macroSteps: this.macroEngine.getSteps(),
        },
        null,
        2
      );
      try {
        if (isTauriRuntime()) {
          const path = await backend.pickSaveFilePath("nagi-settings.json", "Export Settings JSON");
          if (!path) return;
          await backend.writeJsonFile(path, payload);
        } else {
          await backend.writeJsonFile("nagi-settings.json", payload);
        }
        this.toast(t(loc, "toastSettingsExported"));
      } catch (err) {
        this.toast(String(err));
      }
    });

    document.getElementById("set-import-json")!.addEventListener("click", async () => {
      try {
        let raw = "";
        if (isTauriRuntime()) {
          const path = await backend.pickOpenFilePath("Import Settings JSON");
          if (!path) return;
          raw = await backend.readJsonFile(path);
        } else {
          raw = await backend.readJsonFile("");
        }
        const parsed = JSON.parse(raw) as {
          settings?: Partial<EditorSettings>;
          keymap?: { preset?: KeymapPreset; bindings?: { command: string; shortcut: string }[] };
          macroSteps?: unknown[];
        };
        if (parsed.settings && typeof parsed.settings === "object") {
          const ps = parsed.settings as Record<string, unknown>;
          const clampNum = (v: unknown, min: number, max: number, fallback: number): number =>
            typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(min, Math.min(max, v))) : fallback;
          const wrapMode: WrapMode =
            ps.wrapMode === "window" || ps.wrapMode === "column" || ps.wrapMode === "none"
              ? ps.wrapMode
              : this.settings.wrapMode;
          const theme: EditorTheme =
            ps.theme === "midnight" || ps.theme === "porcelain" || ps.theme === "kinari" || ps.theme === "obsidian"
              ? ps.theme
              : this.settings.theme;
          const locale: UiLocale =
            ps.locale === "ja" || ps.locale === "en" || ps.locale === "auto" ? ps.locale : this.settings.locale;
          this.settings = {
            locale,
            theme,
            fontSize: clampNum(ps.fontSize, 10, 28, this.settings.fontSize),
            fontFamily:
              typeof ps.fontFamily === "string" && ps.fontFamily.trim().length > 0 && ps.fontFamily.length <= 300
                ? ps.fontFamily
                : this.settings.fontFamily,
            sidebarWidth: clampNum(ps.sidebarWidth, 180, 640, this.settings.sidebarWidth),
            tabSize: clampNum(ps.tabSize, 2, 8, this.settings.tabSize),
            insertSpaces: typeof ps.insertSpaces === "boolean" ? ps.insertSpaces : this.settings.insertSpaces,
            wordWrap: wrapMode !== "none",
            wrapMode,
            showInvisibles: typeof ps.showInvisibles === "boolean" ? ps.showInvisibles : this.settings.showInvisibles,
            showRuler: typeof ps.showRuler === "boolean" ? ps.showRuler : this.settings.showRuler,
            rulerColumn: clampNum(ps.rulerColumn, 40, 400, this.settings.rulerColumn),
            highlightActiveLine:
              typeof ps.highlightActiveLine === "boolean"
                ? ps.highlightActiveLine
                : this.settings.highlightActiveLine,
          };
          this.saveSettings();
          this.applyTheme(this.settings.theme);
          if (this.settings.fontFamily) {
            document.documentElement.style.setProperty("--font-mono", this.settings.fontFamily);
          }
        }
        if (parsed.keymap) {
          if (parsed.keymap.preset === "standard" || parsed.keymap.preset === "classic") {
            this.keymap.applyPreset(parsed.keymap.preset);
          }
          if (Array.isArray(parsed.keymap.bindings)) {
            for (const b of parsed.keymap.bindings) {
              if (b && typeof b.command === "string" && typeof b.shortcut === "string") {
                this.keymap.updateShortcut(b.command, b.shortcut);
              }
            }
          }
        }
        if (Array.isArray(parsed.macroSteps)) {
          this.macroEngine.importJson(JSON.stringify(parsed.macroSteps));
        }
        this.renderShell();
        this.applySidebarWidth();
        this.mountActiveTab();
        this.renderTabs();
        this.renderSidebar();
        this.renderStatusBar();
        this.updateToolbarStates();
        this.updateExternalBanner();
        this.openSettingsModal();
        this.toast(t(this.getLocale(), "toastSettingsImported"));
      } catch (err) {
        this.toast(t(loc, "toastSettingsImportError", { err: String(err) }));
      }
    });

    this.modalHostEl.querySelectorAll<HTMLElement>("[data-del-snippet]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delSnippet;
        if (!id) return;
        deleteUserSnippet(id);
        this.openSettingsModal();
        this.toast(t(this.getLocale(), "toastSnippetDeleted"));
      });
    });

    document.getElementById("snip-add-btn")?.addEventListener("click", () => {
      const trigger = (document.getElementById("snip-trigger") as HTMLInputElement).value.trim();
      const label = (document.getElementById("snip-label") as HTMLInputElement).value.trim() || trigger;
      const language = (document.getElementById("snip-lang") as HTMLSelectElement).value as LanguageId | "all";
      const body = (document.getElementById("snip-body") as HTMLTextAreaElement).value;
      if (!trigger || !body) return;
      addUserSnippet({ trigger, label, language, body });
      this.openSettingsModal();
      this.toast(t(this.getLocale(), "toastSnippetAdded", { trigger }));
    });
  }

  // ==================== フォント選択モーダル ====================

  private openFontModal(): void {
    const loc = this.getLocale();
    const cur = this.settings.fontFamily || FONT_PRESETS[0].value;
    const curMark = t(loc, "currentBadge");
    this.showModal(
      loc === "ja" ? "エディタフォント・文字サイズ" : "Editor Font & Size",
      `
      <div class="yz-row" style="justify-content:space-between;margin-bottom:12px;padding:8px 10px;border-radius:8px;background:var(--bg-segment);">
        <span style="font-size:12.5px;color:var(--text-secondary);">${loc === "ja" ? "文字サイズ" : "Font Size"}: <strong id="font-size-disp" style="color:var(--text-primary);">${this.settings.fontSize} px</strong></span>
        <div class="yz-row">
          <button class="yz-btn yz-btn-sm" id="font-modal-dec">${loc === "ja" ? "小さく" : "Smaller"}</button>
          <button class="yz-btn yz-btn-sm" id="font-modal-inc">${loc === "ja" ? "大きく" : "Larger"}</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;margin-bottom:12px;">
        ${FONT_PRESETS.map(
          (f, i) => `
          <button class="yz-cmd-item ${cur === f.value ? "selected" : ""}" data-font-idx="${i}">
            <span style="font-family:${escapeHtml(f.value)};">${escapeHtml(loc === "ja" ? f.label : f.labelEn)}</span>
            <span>${cur === f.value ? curMark : ""}</span>
          </button>
        `
        ).join("")}
      </div>
      <div class="yz-field">
        <label>${loc === "ja" ? "カスタム font-family 指定" : "Custom font-family"}</label>
        <div class="yz-row">
          <input type="text" class="yz-input" id="custom-font-input" value="${escapeHtml(cur)}" />
          <button class="yz-btn yz-btn-accent" id="custom-font-apply">${loc === "ja" ? "適用" : "Apply"}</button>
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
      this.toast(t(this.getLocale(), "toastFontChanged"));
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
    const loc = this.getLocale();
    this.modalHostEl.innerHTML = `
      <div class="yz-modal-backdrop" id="modal-backdrop">
        <div class="yz-modal ${wide ? "yz-modal-wide" : ""}">
          <div class="yz-modal-header">
            <span>${escapeHtml(title)}</span>
            <button class="yz-icon-btn yz-icon-btn-xs" id="modal-close-btn" title="${t(loc, "closeModalTitle")}">${icons.x(13)}</button>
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
    if (this.promptResolver) {
      const resolve = this.promptResolver;
      this.promptResolver = null;
      resolve(null);
    }
    this.modalHostEl.innerHTML = "";
    this.mainEditor?.focus();
  }

  private showTextInputModal(
    title: string,
    label: string,
    placeholder: string,
    submitLabel: string
  ): Promise<string | null> {
    return new Promise((resolve) => {
      if (this.promptResolver) {
        this.promptResolver(null);
      }
      this.promptResolver = resolve;
      this.showModal(
        title,
        `
        <div class="yz-field" style="margin-bottom:10px;">
          <label>${escapeHtml(label)}</label>
          <textarea class="yz-input" id="prompt-modal-input" rows="5" placeholder="${escapeHtml(placeholder)}" style="width:100%;height:auto;resize:vertical;padding:8px 10px;"></textarea>
        </div>
        <div class="yz-row" style="justify-content:flex-end;">
          <button class="yz-btn yz-btn-ghost" id="prompt-modal-cancel">${this.getLocale() === "ja" ? "キャンセル" : "Cancel"}</button>
          <button class="yz-btn yz-btn-accent" id="prompt-modal-ok">${escapeHtml(submitLabel)}</button>
        </div>
      `
      );
      const input = document.getElementById("prompt-modal-input") as HTMLTextAreaElement;
      input.focus();
      document.getElementById("prompt-modal-cancel")!.addEventListener("click", () => this.closeModal());
      document.getElementById("prompt-modal-ok")!.addEventListener("click", () => {
        const val = input.value;
        const r = this.promptResolver;
        this.promptResolver = null;
        this.closeModal();
        r?.(val);
      });
    });
  }

  private showZoomToast(size: number): void {
    const msg = t(this.getLocale(), "toastFontSize", { size });
    if (!this.zoomToastEl || !this.zoomToastEl.isConnected) {
      this.zoomToastEl = document.createElement("div");
      this.zoomToastEl.className = "yz-toast";
      this.toastWrapEl.appendChild(this.zoomToastEl);
    }
    this.zoomToastEl.textContent = msg;
    if (this.zoomToastTimer) window.clearTimeout(this.zoomToastTimer);
    this.zoomToastTimer = window.setTimeout(() => {
      this.zoomToastEl?.remove();
      this.zoomToastEl = null;
      this.zoomToastTimer = null;
    }, 1600);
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

function normalizePathKey(p: string): string {
  return p.replace(/\//g, "\\").toLowerCase();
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
