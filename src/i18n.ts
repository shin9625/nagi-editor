import type { UiLocale } from "./types";

export type ResolvedLocale = "ja" | "en";

export function resolveLocale(pref: UiLocale | undefined): ResolvedLocale {
  if (pref === "ja" || pref === "en") return pref;
  if (typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("ja")) {
    return "ja";
  }
  return "en";
}

export function getWelcomeDoc(locale: ResolvedLocale): { title: string; content: string } {
  if (locale === "ja") {
    return {
      title: "ようこそ.md",
      content: `# Nagi Editor

Rust + Tauri v2 で構築された、静謐で超軽量・超高速の日本語テキストエディタです。

## 主な特徴
- **GB 級ゼロコピー mmap 仮想エンジン**
  - 通常ファイルは CodeMirror 6 で日本語 IME・矩形選択（\`Alt + ドラッグ\`）・マルチカーソル（\`Ctrl + D\`）・11言語シンタックスハイライトを快適に動作。
  - 2 MB を超える大容量ファイル（5 GB〜数十 GB 級）は Rust の **ゼロコピー \`mmap\` + スパース行索引 + 並列検索エンジン**へ自動切替し、極小メモリのまま滑らかに閲覧・検索・編集保存できます。
- **日本語エンコーディングと制御文字の完全対応**
  - \`UTF-8\` / \`UTF-8-BOM\` / \`Shift_JIS (CP932)\` / \`EUC-JP\` / \`UTF-16LE\` / \`UTF-16BE\` / \`ISO-2022-JP\` の自動判別・変換保存・再読込。
  - 改行コード（\`CRLF\` / \`LF\` / \`CR\` / 混在）の検出と変換。
  - 不可視文字の可視化：全角スペース「　　」・半角スペース「   」・タブ「	」・改行記号・\`[EOF]\`。
- **マルチコア並列 Grep・ブックマーク・CSV 縦列揃え・16進ダンプ・Markdown プレビュー**
  - ツールバー中央のコマンド検索（\`Ctrl + Shift + P\`）、右上のツールメニュー、右下の言語ボタン（\`JA / EN\`）からいつでも表示言語や機能へアクセスできます。

## 基本ショートカット
| ショートカット | 機能 |
| :--- | :--- |
| \`Ctrl + Shift + P\` | コマンドパレット |
| \`Ctrl + N / O / S\` | 新規作成 / 開く / 保存 |
| \`Ctrl + F / R\` | 検索 / 置換（全件ハイライト対応） |
| \`Ctrl + Shift + F\` | フォルダ並列 Grep |
| \`Ctrl + F2 / F2\` | ブックマーク設定 / 移動 |
| \`Ctrl + Shift + D\` | Diff 差分比較 |
| \`Alt + Z\` | 折り返し切替（窓幅 / 指定桁 / なし） |
| \`F11\` | 集中（フォーカス）モード |
`,
    };
  }

  return {
    title: "Welcome.md",
    content: `# Nagi Editor

A calm, ultra-lightweight, high-performance text editor built with Rust, Tauri v2, and CodeMirror 6.

## Highlights
- **Multi-GB Zero-Copy \`mmap\` Engine**
  - Regular files run smoothly on CodeMirror 6 with full IME support, rectangular selection (\`Alt + Drag\`), multi-cursor (\`Ctrl + D\`), and syntax highlighting across 11 languages.
  - Files over 2 MB (up to **5 GB+ / multi-GB logs**) automatically switch to the Rust **zero-copy \`mmap\` + sparse line-index + multi-core search engine**, keeping RAM usage minimal.
- **Full Encoding, Line-Ending & Whitespace Control**
  - Auto-detect and convert between \`UTF-8\`, \`UTF-8-BOM\`, \`Shift_JIS (CP932)\`, \`EUC-JP\`, \`UTF-16LE\`, \`UTF-16BE\`, and \`ISO-2022-JP\`, plus \`CRLF\` / \`LF\` / \`CR\` line endings.
  - Real-time invisible character rendering (full-width space, spaces, tabs, line breaks, and \`[EOF]\`).
- **Built-in Power Tools**
  - Multi-core parallel folder Grep & replace, line bookmarks, sortable CSV/TSV table view & column alignment, Hex viewer, live Markdown preview, JSON format/validate, Diff view, Tail mode, and Keyboard macros.
  - Switch UI language anytime from the status bar (\`EN / JA\`) or \`Ctrl + Shift + P\`.

## Essential Shortcuts
| Shortcut | Action |
| :--- | :--- |
| \`Ctrl + Shift + P\` | Command Palette |
| \`Ctrl + N / O / S\` | New / Open / Save |
| \`Ctrl + F / R\` | Find / Replace (all matches highlighted) |
| \`Ctrl + Shift + F\` | Parallel Folder Grep |
| \`Ctrl + F2 / F2\` | Toggle / Next Bookmark |
| \`Ctrl + Shift + D\` | Diff Comparison |
| \`Alt + Z\` | Toggle Word Wrap (Window / Column / Off) |
| \`F11\` | Focus Mode |
`,
  };
}

const MESSAGES = {
  ja: {
    focusExit: "集中モードを終了",
    focusExitTitle: "集中モードを終了 (F11)",
    toggleSidebarTitle: "サイドバーを表示 / 非表示",
    newFileTitle: "新規ファイル (Ctrl+N)",
    openFileTitle: "ファイルを開く (Ctrl+O)",
    saveFileTitle: "保存 (Ctrl+S)",
    cmdPaletteTitle: "クリックでコマンドパレットを開く (Ctrl+Shift+P)",
    findTitle: "ファイル内検索 (Ctrl+F)",
    wrapTitle: "折り返し切替 (Alt+Z)",
    invisiblesTitle: "不可視文字（全角スペース・改行）の表示切替",
    splitTitle: "2ペイン画面分割",
    mdPreviewTitle: "Markdown ライブプレビュー",
    themeTitle: "テーマ切替（Midnight / Porcelain / Obsidian）",
    toolsMenuTitle: "ツールと設定（Diff / Hex / CSV / Tail / マクロ / 言語 / フォント / キー設定）",
    newTabTitle: "新しいタブ (Ctrl+N)",
    sideFilesTitle: "ファイルツリー",
    sideGrepTitle: "並列 Grep / 一括置換",
    sideOutlineTitle: "アウトライン",
    sideBookmarksTitle: "ブックマーク (Ctrl+F2 / F2)",
    sideMacroTitle: "キーボードマクロ",
    sideToolsTitle: "テキスト整形・ツール",
    closeSidebarTitle: "サイドバーを閉じる",
    extModifiedMsg: "このファイルは外部プログラムによって変更されました。",
    reloadBtn: "再読み込み",
    ignoreBtn: "無視",
    findPlaceholder: "検索...",
    findRegexTitle: "正規表現",
    findCaseTitle: "大文字/小文字を区別",
    findPrevTitle: "前へ (Shift+Enter)",
    findNextTitle: "次へ (Enter)",
    findToggleReplaceTitle: "置換欄を開閉",
    closeTitle: "閉じる",
    closeEscTitle: "閉じる (Esc)",
    replacePlaceholder: "置換後の文字列...",
    replaceOneBtn: "置換",
    replaceAllBtn: "すべて",
    extractBtn: "抽出",
    extractTitle: "一致行を新タブへ抽出",
    clearHlBtn: "解除",
    clearHlTitle: "ハイライト解除",
    splitPaneDefault: "分割ペイン",
    resizeSidebarTitle: "ドラッグして幅を調整",

    // Sidebar titles
    sbTitleFiles: "ファイル",
    sbTitleGrep: "並列 Grep / 一括置換",
    sbTitleOutline: "アウトライン",
    sbTitleBookmarks: "ブックマーク",
    sbTitleMacro: "キーボードマクロ",
    sbTitleTools: "整形・ツール",

    // Large File Viewer
    lfBadge: "Mmap ゼロコピー",
    lfInfo: "総行数: <strong>{lines} 行</strong> — ゼロコピー仮想エンジン（ダブルクリックで行編集）",
    lfQueryPlaceholder: "全行高速正規表現検索 (Enter)...",
    lfRegex: "正規表現",
    lfSearchBtn: "検索",
    lfSearching: "Rust 並列エンジンで全行検索中...",
    lfResultsMeta: "検索結果: {total} 件 ({ms} ms)",
    lfTruncated: " ※先頭 1,000 件を表示",
    lfNoMatch: "一致する行が見つかりませんでした。",

    // Grep panel
    grepDirLabel: "対象フォルダ",
    grepDirPlaceholder: "例: C:\\Projects\\my-app",
    grepBrowse: "参照",
    grepPatternLabel: "検索文字列 / 正規表現",
    grepPatternPlaceholder: "検索パターン...",
    grepReplaceLabel: "置換文字列（一括置換時のみ）",
    grepReplacePlaceholder: "置換後テキスト...",
    grepExtsLabel: "対象拡張子（カンマ区切り・空欄で全ファイル）",
    grepExtsPlaceholder: "例: rs,ts,md,txt,csv",
    grepRegex: "正規表現",
    grepCase: "大/小文字",
    grepGitignore: ".gitignore 考慮",
    grepRun: "並列 Grep 実行",
    grepReplaceBtn: "一括置換",
    grepReplaceTitle: "対象フォルダを一括置換（元の文字コード維持）",
    grepRunning: "Rust + Rayon で並列検索中...",
    grepMeta: "{hits} 件ヒット / {matched} ファイル（走査: {scanned} 件 / {ms} ms）",
    grepNoMatch: "一致する行は見つかりませんでした。",

    // Outline
    outlineLargeDisabled: "超巨大ファイルモードでは負荷軽減のためアウトライン自動解析を停止しています。",
    outlineFilterPlaceholder: "見出し・関数を絞り込み...",
    outlineEmpty: "アウトライン項目がありません。<br/>見出し（# / ■ / 【）や関数定義を記述すると自動表示されます。",

    // Macro
    macroStop: "記録停止",
    macroStart: "記録開始",
    macroClear: "クリア",
    macroTimes: "回",
    macroPlay: "再生",
    macroStepsCount: "記録済みステップ（{count} 件）",
    macroEmpty: "「記録開始」を押してテキスト入力・変換・置換を行うと操作が自動記録されます。",

    // Files
    filesRootPlaceholder: "フォルダパスを入力...",
    filesOpenBtn: "開く",
    filesFilterPlaceholder: "ファイル名で絞り込み...",
    filesParentTitle: "親フォルダへ",
    filesPickHint: "「開く」からプロジェクトフォルダを選択するとツリー表示されます。",
    filesEmpty: "表示できるファイルがありません。",

    // Bookmarks
    bmToggleCur: "現在行を設定 / 解除",
    bmPrev: "前 (Shift+F2)",
    bmNext: "次 (F2)",
    bmExtract: "栞行を新タブ抽出",
    bmDelete: "栞行を削除",
    bmCount: "登録済み（{count} 件）",
    bmEmpty: "ガターをクリックするか Ctrl+F2 を押すと、その行にブックマークを付けられます。",

    // Tools sidebar
    toolsTransformTitle: "テキスト変換（選択 / 全文）",
    toolsUtilitiesTitle: "矩形・連番・データ整形",
    toolsRectPaste: "矩形（ボックス）ペースト",
    toolsRectPasteSub: "縦貼り付け",
    toolsSeqNum: "連番を一括挿入...",
    toolsSeqNumSub: "0埋め対応",
    toolsPrefixSuffix: "行頭・行末へ一括挿入...",
    toolsPrefixSuffixSub: "接頭/接尾",
    toolsCsvAlign: "CSV / TSV 縦列揃え",
    toolsCsvAlignSub: "全角幅対応",
    toolsJsonFmt: "JSON 整形 (Pretty)",
    toolsJsonFmtSub: "インデント",
    toolsJsonMin: "JSON 圧縮 (Minify)",
    toolsJsonMinSub: "1行化",
    toolsJsonVal: "JSON 構文チェック",
    toolsJsonValSub: "エラー位置",
    toolsBenchTitle: "Mmap 仮想エンジン体験",
    toolsBenchDesc: "50万行の日本語ログを生成し、仮想スクロールと高速全行検索の速度を体験できます。",
    toolsBenchBtn: "50万行ログを生成して開く",

    // Status bar
    stGotoTitle: "クリックで行ジャンプ",
    stCursor: "行 {line}, 列 {col}",
    stSel: "（選択: {chars} 文字 / {lines} 行）",
    stTotal: "全 {lines} 行 / {chars} 文字",
    stBookmarksTitle: "ブックマーク一覧を開く",
    stTailTitle: "Tail 自動追従中（クリックで切替）",
    stEngineTitle: "現在の描画エンジン",
    stEngineLarge: "Mmap 仮想モード",
    stEngineStd: "Standard",
    stWrapTitle: "折り返しモード・桁数設定",
    stWrapWindow: "折返: 窓幅",
    stWrapCol: "折返: {col}桁",
    stWrapNone: "折返: なし",
    stIndentTitle: "インデント幅の切替",
    stSpaces: "スペース: {n}",
    stTabs: "タブ: {n}",
    stEncodingTitle: "文字コード変換・再読込",
    stEolTitle: "改行コード変換",
    stLangModeTitle: "言語モード切替",
    stUiLangTitle: "表示言語の切替 (日本語 / English)",

    // Popover & Modals
    menuSaveAs: "名前を付けて保存...",
    menuRecent: "最近開いたファイル...",
    menuFindReplace: "検索と置換",
    menuGoto: "指定行へジャンプ...",
    menuDiff: "Diff 差分比較",
    menuHex: "16進バイナリダンプ",
    menuCsv: "CSV / TSV テーブルビュー",
    menuTailOn: "Tail ログ自動追従: ON",
    menuTailOff: "Tail ログ自動追従",
    menuMacroStop: "マクロ記録を停止",
    menuMacroStart: "マクロ記録を開始",
    menuFont: "フォント設定 ({size}px)...",
    menuKeymap: "キーバインド ({preset})...",
    menuKeymapClassic: "クラシック",
    menuKeymapStd: "標準",
    menuWrap: "折り返し詳細設定...",
    menuUiLang: "表示言語 / Language ({lang})...",
    menuFocusExit: "集中モードを終了",
    menuFocusEnter: "集中（フォーカス）モード",

    uiLangModalTitle: "表示言語 / UI Language",
    uiLangModalDesc: "Nagi Editor のメニュー・ボタン・ダイアログの表示言語を選択します。",
    uiLangAuto: "OS 言語に合わせる（Auto）",
    uiLangJa: "日本語 (Japanese)",
    uiLangEn: "English (英語)",
    uiLangCurrent: "✓ 現在",
    uiLangSwitchedToast: "表示言語を日本語に切り替えました",
    cmdPaletteTitleText: "コマンドパレット",
    cmdPalettePlaceholder: "コマンド名を入力して絞り込み...",
    untitledPrefix: "無題",
  },
  en: {
    focusExit: "Exit Focus Mode",
    focusExitTitle: "Exit Focus Mode (F11)",
    toggleSidebarTitle: "Toggle Sidebar",
    newFileTitle: "New File (Ctrl+N)",
    openFileTitle: "Open File (Ctrl+O)",
    saveFileTitle: "Save (Ctrl+S)",
    cmdPaletteTitle: "Open Command Palette (Ctrl+Shift+P)",
    findTitle: "Find in File (Ctrl+F)",
    wrapTitle: "Toggle Word Wrap (Alt+Z)",
    invisiblesTitle: "Toggle Invisible Characters",
    splitTitle: "Toggle Split Pane",
    mdPreviewTitle: "Markdown Live Preview",
    themeTitle: "Cycle Theme (Midnight / Porcelain / Obsidian)",
    toolsMenuTitle: "Tools & Settings (Diff / Hex / CSV / Tail / Macro / Language / Font / Keys)",
    newTabTitle: "New Tab (Ctrl+N)",
    sideFilesTitle: "Explorer",
    sideGrepTitle: "Parallel Grep & Replace",
    sideOutlineTitle: "Outline",
    sideBookmarksTitle: "Bookmarks (Ctrl+F2 / F2)",
    sideMacroTitle: "Keyboard Macros",
    sideToolsTitle: "Text Transform & Tools",
    closeSidebarTitle: "Close Sidebar",
    extModifiedMsg: "This file was modified outside Nagi Editor.",
    reloadBtn: "Reload",
    ignoreBtn: "Ignore",
    findPlaceholder: "Find...",
    findRegexTitle: "Regular Expression",
    findCaseTitle: "Match Case",
    findPrevTitle: "Previous Match (Shift+Enter)",
    findNextTitle: "Next Match (Enter)",
    findToggleReplaceTitle: "Toggle Replace",
    closeTitle: "Close",
    closeEscTitle: "Close (Esc)",
    replacePlaceholder: "Replace with...",
    replaceOneBtn: "Replace",
    replaceAllBtn: "All",
    extractBtn: "Extract",
    extractTitle: "Extract matching lines to new tab",
    clearHlBtn: "Clear",
    clearHlTitle: "Clear highlights",
    splitPaneDefault: "Split Pane",
    resizeSidebarTitle: "Drag to resize sidebar",

    // Sidebar titles
    sbTitleFiles: "Explorer",
    sbTitleGrep: "Parallel Grep & Replace",
    sbTitleOutline: "Outline",
    sbTitleBookmarks: "Bookmarks",
    sbTitleMacro: "Keyboard Macros",
    sbTitleTools: "Transform & Tools",

    // Large File Viewer
    lfBadge: "Mmap Zero-Copy",
    lfInfo: "Total: <strong>{lines} lines</strong> — Zero-copy virtual engine (double-click line to edit)",
    lfQueryPlaceholder: "Search all lines (Enter)...",
    lfRegex: "Regex",
    lfSearchBtn: "Search",
    lfSearching: "Searching with Rust parallel engine...",
    lfResultsMeta: "Matches: {total} ({ms} ms)",
    lfTruncated: " (showing first 1,000)",
    lfNoMatch: "No matching lines found.",

    // Grep panel
    grepDirLabel: "Target Folder",
    grepDirPlaceholder: "e.g. C:\\Projects\\my-app",
    grepBrowse: "Browse",
    grepPatternLabel: "Search Pattern / Regex",
    grepPatternPlaceholder: "Search pattern...",
    grepReplaceLabel: "Replace With (batch replace only)",
    grepReplacePlaceholder: "Replacement text...",
    grepExtsLabel: "File Extensions (comma-separated, blank for all)",
    grepExtsPlaceholder: "e.g. rs,ts,md,txt,csv",
    grepRegex: "Regex",
    grepCase: "Match Case",
    grepGitignore: "Use .gitignore",
    grepRun: "Run Grep",
    grepReplaceBtn: "Replace All",
    grepReplaceTitle: "Batch replace folder (preserves file encoding)",
    grepRunning: "Searching in parallel with Rust + Rayon...",
    grepMeta: "{hits} hits in {matched} files (scanned {scanned} / {ms} ms)",
    grepNoMatch: "No matching lines found.",

    // Outline
    outlineLargeDisabled: "Auto-outline is disabled in large-file mode for performance.",
    outlineFilterPlaceholder: "Filter headings & symbols...",
    outlineEmpty: "No outline items found.<br/>Add headings (#) or functions to see them here.",

    // Macro
    macroStop: "Stop Rec",
    macroStart: "Record",
    macroClear: "Clear",
    macroTimes: "times",
    macroPlay: "Play",
    macroStepsCount: "Recorded steps ({count})",
    macroEmpty: "Click Record and perform edits, transforms, or replacements to record steps.",

    // Files
    filesRootPlaceholder: "Folder path...",
    filesOpenBtn: "Open",
    filesFilterPlaceholder: "Filter files...",
    filesParentTitle: "Parent folder",
    filesPickHint: "Click Open to choose a project folder.",
    filesEmpty: "No files to display.",

    // Bookmarks
    bmToggleCur: "Toggle Current Line",
    bmPrev: "Prev (Shift+F2)",
    bmNext: "Next (F2)",
    bmExtract: "Extract Lines",
    bmDelete: "Delete Lines",
    bmCount: "Bookmarks ({count})",
    bmEmpty: "Click the gutter or press Ctrl+F2 to bookmark a line.",

    // Tools sidebar
    toolsTransformTitle: "Text Transform (Selection / All)",
    toolsUtilitiesTitle: "Column, Sequence & Data Tools",
    toolsRectPaste: "Rectangular Paste",
    toolsRectPasteSub: "Box paste",
    toolsSeqNum: "Insert Sequence Numbers...",
    toolsSeqNumSub: "Zero-pad",
    toolsPrefixSuffix: "Add Prefix / Suffix...",
    toolsPrefixSuffixSub: "Batch",
    toolsCsvAlign: "Align CSV / TSV Columns",
    toolsCsvAlignSub: "CJK-aware",
    toolsJsonFmt: "Format JSON (Pretty)",
    toolsJsonFmtSub: "Indent",
    toolsJsonMin: "Minify JSON",
    toolsJsonMinSub: "One line",
    toolsJsonVal: "Validate JSON",
    toolsJsonValSub: "Check syntax",
    toolsBenchTitle: "Mmap Engine Demo",
    toolsBenchDesc: "Generate a 500,000-line log to experience virtual scrolling and instant parallel search.",
    toolsBenchBtn: "Generate 500K-Line Log",

    // Status bar
    stGotoTitle: "Click to go to line",
    stCursor: "Ln {line}, Col {col}",
    stSel: " ({chars} chars / {lines} lines)",
    stTotal: "{lines} lines / {chars} chars",
    stBookmarksTitle: "Open Bookmarks",
    stTailTitle: "Tail auto-follow ON (click to toggle)",
    stEngineTitle: "Current buffer engine",
    stEngineLarge: "Mmap Virtual",
    stEngineStd: "Standard",
    stWrapTitle: "Word Wrap Settings",
    stWrapWindow: "Wrap: Window",
    stWrapCol: "Wrap: {col} cols",
    stWrapNone: "Wrap: Off",
    stIndentTitle: "Toggle indent width",
    stSpaces: "Spaces: {n}",
    stTabs: "Tab: {n}",
    stEncodingTitle: "Change / Reload Encoding",
    stEolTitle: "Convert Line Ending",
    stLangModeTitle: "Change Syntax Mode",
    stUiLangTitle: "Switch UI Language (English / 日本語)",

    // Popover & Modals
    menuSaveAs: "Save As...",
    menuRecent: "Recent Files...",
    menuFindReplace: "Find & Replace",
    menuGoto: "Go to Line...",
    menuDiff: "Diff Comparison",
    menuHex: "Hex Binary Viewer",
    menuCsv: "CSV / TSV Table View",
    menuTailOn: "Tail Auto-Follow: ON",
    menuTailOff: "Tail Auto-Follow",
    menuMacroStop: "Stop Macro Recording",
    menuMacroStart: "Start Macro Recording",
    menuFont: "Font Settings ({size}px)...",
    menuKeymap: "Keybindings ({preset})...",
    menuKeymapClassic: "Classic",
    menuKeymapStd: "Standard",
    menuWrap: "Word Wrap Settings...",
    menuUiLang: "Language / 表示言語 ({lang})...",
    menuFocusExit: "Exit Focus Mode",
    menuFocusEnter: "Focus Mode",

    uiLangModalTitle: "Language / 表示言語",
    uiLangModalDesc: "Choose the display language for menus, buttons, and dialogs.",
    uiLangAuto: "Follow OS Language (Auto)",
    uiLangJa: "日本語 (Japanese)",
    uiLangEn: "English",
    uiLangCurrent: "✓ Active",
    uiLangSwitchedToast: "UI language switched to English",
    cmdPaletteTitleText: "Command Palette",
    cmdPalettePlaceholder: "Type a command to filter...",
    untitledPrefix: "Untitled",
  },
} as const;

export type I18nKey = keyof typeof MESSAGES.ja;

export function t(
  locale: ResolvedLocale,
  key: I18nKey,
  params?: Record<string, string | number>
): string {
  let msg: string = MESSAGES[locale][key] ?? MESSAGES.en[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      msg = msg.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    }
  }
  return msg;
}
