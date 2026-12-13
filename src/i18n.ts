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

export const MESSAGES = {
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
    themeTitle: "テーマ切替（Midnight / Porcelain / Kinari / Obsidian）",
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
    lfInfo: "総行数: <strong>{lines} 行</strong> — Shift+クリックで範囲選択 / Ctrl+C でコピー / ダブルクリックで編集",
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
    closeModalTitle: "閉じる",
    currentBadge: "✓ 現在",

    // Confirm / Prompt / Toasts
    confirmExitDirty: "未保存の変更があるタブが残っています。保存せずに終了しますか？",
    confirmCloseDirty: "「{title}」は未保存の変更があります。閉じますか？",
    confirmGrepReplace: "フォルダ「{dir}」内の \"{pat}\" を \"{rep}\" に一括置換しますか？\n（各ファイルの元の文字コード・改行コードを維持して上書きします）",
    promptMacroJson: "読み込むマクロ JSON を貼り付けてください:",
    promptRectPaste: "矩形ペーストする複数行テキストを貼り付けてください:",

    toastClearHl: "検索ハイライトを解除しました",
    toastNoMatchExtract: "一致する行がありませんでした",
    toastExtracted: "一致した {count} 行を新タブへ抽出しました",
    toastReplacedCount: "{count} 件を置換しました",
    toastCsvAligned: "CSV / TSV を全角幅対応で縦列揃えしました",
    toastInvOn: "不可視文字を表示しました",
    toastInvOff: "不可視文字を非表示にしました",
    toastMacroRecOn: "マクロ記録を開始しました",
    toastMacroRecOff: "マクロ記録を停止しました（{steps} ステップ）",
    toastThemeSwitched: "テーマを「{name}」に切り替えました",
    toastWrapSwitched: "折り返し設定: {label}",
    toastOpenedFile: "{name} を開きました ({enc} / {eol} / {size} / {ms}ms)",
    toastOpenError: "ファイルを開けませんでした: {err}",
    toastLoadedFile: "{name} を読み込みました ({size})",
    toastSavedFile: "保存しました: {name} ({enc} / {eol} / {size})",
    toastSaveError: "保存エラー: {err}",
    toastTauriFolderOnly: "フォルダ選択ダイアログはデスクトップアプリ実行時に利用できます",
    toastGrepReplaced: "{files} ファイルで計 {count} 件を置換しました ({ms} ms)",
    toastGrepReplaceError: "一括置換エラー: {err}",
    toastMacroCopied: "マクロ JSON をクリップボードにコピーしました",
    toastMacroImported: "{count} ステップのマクロを読み込みました",
    toastLoadError: "読込エラー: {err}",
    toastMacroLargeUnsupported: "巨大ファイルモードではマクロ再生は未対応です",
    toastMacroPlayed: "マクロを {times} 回実行しました",
    toastTransformDone: "テキスト変換「{label}」を実行しました",
    toastLargeDemoOpened: "500,000 行 ({size}) の巨大ログを {ms} ms で開きました！",
    toastLargeCopiedLines: "{count} 行をクリップボードにコピーしました",
    toastFontSize: "文字サイズ: {size} px",
    toastEncodingSet: "保存時の文字コードを {enc} に設定しました",
    toastEolConverted: "改行コードを {eol} に変換しました",
    toastDiffLargeUnsupported: "超巨大ファイルモードでは Diff 比較は制限されています",
    toastBmRemoved: "行 {line} のブックマークを解除しました",
    toastBmAdded: "行 {line} にブックマークを設定しました",
    toastBmEmpty: "ブックマークが設定されていません（Ctrl+F2 で設定）",
    toastBmExtracted: "ブックマーク行 {count} 件を新しいタブに抽出しました",
    toastBmDeleted: "ブックマーク行 {count} 件を削除しました",
    toastClipboardEmpty: "クリップボードにテキストがありません",
    toastRectPasted: "矩形ペーストで {count} 行へ縦貼り付けしました",
    toastSeqInserted: "{count} 行に連番を挿入しました",
    toastPrefixSuffixInserted: "{count} 行に行頭・行末文字列を挿入しました",
    toastCsvNormalOnly: "通常モードの CSV / TSV タブで利用できます",
    toastCsvAlignedModal: "本文を全角幅対応の縦列揃えに整形しました",
    toastKeymapClassic: "クラシック Windows キーバインドに切り替えました",
    toastKeymapStandard: "標準キーバインドに切り替えました",
    toastShortcutChanged: "ショートカットを {combo} に変更しました",
    toastRecentCleared: "最近開いたファイル履歴をクリアしました",
    toastReloadedDisk: "ディスクから再読み込みしました: {title}",
    toastReloadError: "再読み込みエラー: {err}",
    toastTailSavedOnly: "Tail モードは保存済みのローカルファイルで利用できます",
    toastTailOn: "Tail 自動追従モードを ON にしました（{title}）",
    toastTailOff: "Tail 自動追従モードを OFF にしました",
    toastJsonErr: "JSON 構文エラー{loc}: {msg}",
    toastJsonOk: "JSON 構文は正常です",
    toastJsonFormatted: "JSON を綺麗に整形しました",
    toastJsonMinified: "JSON を 1 行に圧縮しました",
    toastPathCopied: "ファイルパスをコピーしました",
    toastFontChanged: "エディタフォントを変更しました",

    // v0.6.0: クイックオープン / 統合設定 / ポータブルJSON / 統計 / ピン留め / 復元 / Grepプレビュー / 空状態 / Kinari
    themeNameMidnight: "Midnight（ダーク）",
    themeNamePorcelain: "Porcelain（ライト）",
    themeNameKinari: "生成り / Kinari（低グレア和紙）",
    themeNameObsidian: "Obsidian（漆黒 OLED）",

    quickOpenTitle: "クイックオープン",
    quickOpenPlaceholder: "開くファイル名・パスを入力（ファジー検索）...",
    quickOpenNoRoot: "ワークスペースフォルダが未設定です。サイドバーの「ファイル」からフォルダを開いてください。",
    quickOpenEmpty: "一致するファイルが見つかりませんでした。",
    quickOpenFilesCount: "{count} 件のファイル",

    menuSettings: "統合設定 (Ctrl+,)...",
    menuTextStats: "文字数・原稿用紙統計...",
    menuQuickOpen: "クイックオープン (Ctrl+P)...",
    menuReopenClosedTab: "閉じたタブを復元 (Alt+Shift+T)",
    tabPin: "タブをピン留め",
    tabUnpin: "ピン留めを解除",
    tabClose: "タブを閉じる",
    tabCloseOthers: "他のタブを閉じる",
    toastTabPinned: "タブをピン留めしました",
    toastTabUnpinned: "タブのピン留めを解除しました",
    toastTabReopened: "閉じたタブを復元しました: {title}",
    toastNoClosedTab: "復元できる閉じたタブがありません",

    settingsTitle: "統合設定",
    settingsThemeLabel: "テーマ",
    settingsThemeDesc: "エディタとUIの配色テーマを選択します",
    settingsLocaleLabel: "表示言語 / Language",
    settingsLocaleDesc: "メニューやダイアログの表示言語を切り替えます",
    settingsFontSizeLabel: "フォントサイズ",
    settingsFontSizeDesc: "通常エディタと大容量ビューア共通の文字サイズ (px)",
    settingsFontFamilyLabel: "フォントファミリー",
    settingsFontFamilyDesc: "等幅フォントの指定",
    settingsTabSizeLabel: "インデント幅",
    settingsTabSizeDesc: "タブ・スペースの桁数",
    settingsInsertSpacesLabel: "スペースでインデント",
    settingsInsertSpacesDesc: "Tab キー入力時に半角スペースを挿入します",
    settingsWrapLabel: "行の折り返し",
    settingsWrapDesc: "長文の折り返し方式を選択します",
    settingsRulerColLabel: "折り返し / ルーラー桁数",
    settingsRulerColDesc: "指定桁折り返しおよびルーラー表示の基準桁",
    settingsInvisiblesLabel: "不可視文字を表示",
    settingsInvisiblesDesc: "半角・全角スペース、タブ、改行記号を可視化します",
    settingsActiveLineLabel: "現在行をハイライト",
    settingsActiveLineDesc: "カーソル行と行番号ガターを強調表示します",
    settingsPortableTitle: "ポータブル設定 (JSON)",
    settingsExportBtn: "設定を JSON 出力",
    settingsImportBtn: "JSON から読込",
    toastSettingsExported: "設定 JSON をクリップボードにコピーしました",
    toastSettingsImported: "設定 JSON を読み込みました",
    toastSettingsImportError: "設定 JSON の読込に失敗しました: {err}",
    promptSettingsJson: "読み込む設定 JSON を貼り付けてください:",

    statsTitle: "文字数・原稿用紙統計",
    statsTotalChars: "総文字数（空白含む）",
    statsCharsNoWs: "文字数（空白・改行除く）",
    statsFullWidth: "全角文字数",
    statsHalfWidth: "半角文字数",
    statsLines: "行数",
    statsParagraphs: "段落数",
    statsManuscript: "400字詰め原稿用紙",
    statsManuscriptUnit: "{pages} 枚",
    statsReadingTime: "読了目安（500字/分）",
    statsReadingMinutes: "約 {min} 分",

    grepPreviewBtn: "置換プレビュー",
    grepPreviewTitle: "一括置換ドライランプレビュー",
    grepPreviewMeta: "{files} ファイル / 計 {count} 件の置換予定 ({ms} ms)",
    grepPreviewTruncated: " ※一部のみ表示",
    grepPreviewEmpty: "置換対象となる一致箇所はありませんでした。",
    grepPreviewExcludeFile: "このファイルを除外",
    grepPreviewApplyBtn: "選択した {files} ファイルへ一括置換を実行",

    emptySubtitle: "静謐・超軽量・5GB+ ゼロコピー対応テキストエディタ",
    emptyActionOpen: "ファイルを開く",
    emptyActionNew: "新規ファイル",
    emptyActionFolder: "フォルダを開く",
    emptyRecentTitle: "最近開いたファイル",
    emptyRecentNone: "最近開いたファイルはありません",
    emptyShortcutsTitle: "主要ショートカット",

    // v0.7.0: ウィンドウ操作 / Diff 2ファイル / 印刷 / HTML出力 / スニペット / MMAP検索強化 / Grepグループ
    winMinimizeTitle: "最小化",
    winMaximizeTitle: "最大化 / 元に戻す",
    winCloseTitle: "閉じる",

    lfPrevMatchTitle: "前の一致へ (Shift+F3)",
    lfNextMatchTitle: "次の一致へ (F3)",
    lfFilterOnlyBtn: "一致行のみ",
    lfFilterOnlyTitle: "一致した行だけを抽出表示",

    menuPrint: "印刷...",
    menuExportMdHtml: "Markdown を HTML 出力...",
    menuDiffFiles: "ディスク上の 2 ファイルを Diff 比較...",
    menuSnippets: "スニペット管理...",
    toastMdHtmlExported: "Markdown を HTML として保存しました: {name}",

    diffFilesTitle: "ディスク上の 2 ファイルを比較",
    diffFilesPickA: "比較元ファイル (Old) を選択...",
    diffFilesPickB: "比較先ファイル (New) を選択...",
    diffFilesRun: "差分を比較",
    diffFilesNoSelection: "2つのファイルを選択してください",

    snippetsTitle: "スニペット管理",
    snippetsAddTitle: "新規スニペットを追加",
    snippetsTriggerLabel: "トリガー (例: nippo)",
    snippetsLabelLabel: "説明ラベル",
    snippetsLangLabel: "対象言語",
    snippetsBodyLabel: "展開テキスト（${1:プレースホルダ} / {{TODAY}} 対応）",
    snippetsAddBtn: "追加",
    snippetsDeleteBtn: "削除",
    snippetsBuiltInTitle: "ビルトインスニペット",
    snippetsUserTitle: "ユーザースニペット",
    snippetsEmptyUser: "登録済みのユーザースニペットはありません。",
    toastSnippetAdded: "スニペット「{trigger}」を追加しました",
    toastSnippetDeleted: "スニペットを削除しました",

    grepGroupExpandAll: "すべて展開",
    grepGroupCollapseAll: "すべて折りたたむ",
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
    themeTitle: "Cycle Theme (Midnight / Porcelain / Kinari / Obsidian)",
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
    lfInfo: "Total: <strong>{lines} lines</strong> — Shift+Click to select range / Ctrl+C to copy / Double-click to edit",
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
    closeModalTitle: "Close",
    currentBadge: "✓ Active",

    // Confirm / Prompt / Toasts
    confirmExitDirty: "You have tabs with unsaved changes. Quit without saving?",
    confirmCloseDirty: "\"{title}\" has unsaved changes. Close anyway?",
    confirmGrepReplace: "Replace all \"{pat}\" with \"{rep}\" in \"{dir}\"?\n(Each file's original encoding and line endings will be preserved.)",
    promptMacroJson: "Paste Macro JSON to import:",
    promptRectPaste: "Paste multi-line text for rectangular (box) paste:",

    toastClearHl: "Cleared search highlights",
    toastNoMatchExtract: "No matching lines found",
    toastExtracted: "Extracted {count} matching lines to a new tab",
    toastReplacedCount: "Replaced {count} occurrences",
    toastCsvAligned: "Aligned CSV / TSV columns (full-width aware)",
    toastInvOn: "Invisible characters shown",
    toastInvOff: "Invisible characters hidden",
    toastMacroRecOn: "Macro recording started",
    toastMacroRecOff: "Macro recording stopped ({steps} steps)",
    toastThemeSwitched: "Theme switched to {name}",
    toastWrapSwitched: "Word Wrap: {label}",
    toastOpenedFile: "Opened {name} ({enc} / {eol} / {size} / {ms}ms)",
    toastOpenError: "Failed to open file: {err}",
    toastLoadedFile: "Loaded {name} ({size})",
    toastSavedFile: "Saved {name} ({enc} / {eol} / {size})",
    toastSaveError: "Save error: {err}",
    toastTauriFolderOnly: "Folder picker is available in the desktop application",
    toastGrepReplaced: "Replaced {count} occurrences across {files} files ({ms} ms)",
    toastGrepReplaceError: "Batch replace error: {err}",
    toastMacroCopied: "Copied macro JSON to clipboard",
    toastMacroImported: "Imported macro ({count} steps)",
    toastLoadError: "Load error: {err}",
    toastMacroLargeUnsupported: "Macro playback is not supported in large-file mode",
    toastMacroPlayed: "Played macro {times} time(s)",
    toastTransformDone: "Applied \"{label}\"",
    toastLargeDemoOpened: "Opened 500,000-line log ({size}) in {ms} ms",
    toastLargeCopiedLines: "Copied {count} lines to clipboard",
    toastFontSize: "Font Size: {size} px",
    toastEncodingSet: "Save encoding set to {enc}",
    toastEolConverted: "Line endings converted to {eol}",
    toastDiffLargeUnsupported: "Diff comparison is disabled in large-file mode",
    toastBmRemoved: "Removed bookmark on line {line}",
    toastBmAdded: "Bookmarked line {line}",
    toastBmEmpty: "No bookmarks set (press Ctrl+F2 to add)",
    toastBmExtracted: "Extracted {count} bookmarked lines to a new tab",
    toastBmDeleted: "Deleted {count} bookmarked lines",
    toastClipboardEmpty: "Clipboard is empty",
    toastRectPasted: "Rectangular paste applied to {count} lines",
    toastSeqInserted: "Inserted sequence numbers across {count} lines",
    toastPrefixSuffixInserted: "Added prefix/suffix to {count} lines",
    toastCsvNormalOnly: "CSV / TSV Table View is available in standard mode tabs",
    toastCsvAlignedModal: "Aligned columns in editor (full-width aware)",
    toastKeymapClassic: "Switched to Classic Windows keybindings",
    toastKeymapStandard: "Switched to Standard keybindings",
    toastShortcutChanged: "Shortcut changed to {combo}",
    toastRecentCleared: "Cleared recent files history",
    toastReloadedDisk: "Reloaded from disk: {title}",
    toastReloadError: "Reload error: {err}",
    toastTailSavedOnly: "Tail mode requires a saved local file",
    toastTailOn: "Tail auto-follow ON ({title})",
    toastTailOff: "Tail auto-follow OFF",
    toastJsonErr: "JSON syntax error{loc}: {msg}",
    toastJsonOk: "Valid JSON syntax",
    toastJsonFormatted: "Formatted JSON",
    toastJsonMinified: "Minified JSON",
    toastPathCopied: "Copied file path to clipboard",
    toastFontChanged: "Updated editor font",

    // v0.6.0: Quick Open / Settings / Portable JSON / Stats / Pin / Reopen / Grep Preview / Empty State / Kinari
    themeNameMidnight: "Midnight (Dark)",
    themeNamePorcelain: "Porcelain (Light)",
    themeNameKinari: "Kinari (Warm Low-Glare Paper)",
    themeNameObsidian: "Obsidian (OLED Black)",

    quickOpenTitle: "Quick Open",
    quickOpenPlaceholder: "Type file name or path to open (fuzzy search)...",
    quickOpenNoRoot: "No workspace folder open. Open a folder from the Explorer sidebar first.",
    quickOpenEmpty: "No matching files found.",
    quickOpenFilesCount: "{count} files",

    menuSettings: "Settings (Ctrl+,)...",
    menuTextStats: "Character & Manuscript Stats...",
    menuQuickOpen: "Quick Open (Ctrl+P)...",
    menuReopenClosedTab: "Reopen Closed Tab (Alt+Shift+T)",
    tabPin: "Pin Tab",
    tabUnpin: "Unpin Tab",
    tabClose: "Close Tab",
    tabCloseOthers: "Close Other Tabs",
    toastTabPinned: "Pinned tab",
    toastTabUnpinned: "Unpinned tab",
    toastTabReopened: "Reopened closed tab: {title}",
    toastNoClosedTab: "No closed tab to reopen",

    settingsTitle: "Settings",
    settingsThemeLabel: "Theme",
    settingsThemeDesc: "Select the color theme for the editor and UI",
    settingsLocaleLabel: "UI Language / 表示言語",
    settingsLocaleDesc: "Switch display language for menus and dialogs",
    settingsFontSizeLabel: "Font Size",
    settingsFontSizeDesc: "Shared font size for standard editor and large-file viewer (px)",
    settingsFontFamilyLabel: "Font Family",
    settingsFontFamilyDesc: "Monospace font family for editing",
    settingsTabSizeLabel: "Indent Size",
    settingsTabSizeDesc: "Number of spaces per indent level",
    settingsInsertSpacesLabel: "Insert Spaces",
    settingsInsertSpacesDesc: "Insert spaces when pressing the Tab key",
    settingsWrapLabel: "Word Wrap",
    settingsWrapDesc: "Choose how long lines wrap",
    settingsRulerColLabel: "Wrap / Ruler Column",
    settingsRulerColDesc: "Column width for column wrap and vertical ruler",
    settingsInvisiblesLabel: "Show Invisible Characters",
    settingsInvisiblesDesc: "Render spaces, full-width spaces, tabs, and line endings",
    settingsActiveLineLabel: "Highlight Active Line",
    settingsActiveLineDesc: "Highlight the current cursor line and gutter",
    settingsPortableTitle: "Portable Settings (JSON)",
    settingsExportBtn: "Export JSON",
    settingsImportBtn: "Import JSON",
    toastSettingsExported: "Copied settings JSON to clipboard",
    toastSettingsImported: "Imported settings JSON",
    toastSettingsImportError: "Failed to import settings JSON: {err}",
    promptSettingsJson: "Paste settings JSON to import:",

    statsTitle: "Character & Manuscript Statistics",
    statsTotalChars: "Total Characters (incl. whitespace)",
    statsCharsNoWs: "Characters (excl. whitespace)",
    statsFullWidth: "Full-width Characters",
    statsHalfWidth: "Half-width Characters",
    statsLines: "Lines",
    statsParagraphs: "Paragraphs",
    statsManuscript: "400-char Manuscript Pages",
    statsManuscriptUnit: "{pages} pages",
    statsReadingTime: "Est. Reading Time (500 chars/min)",
    statsReadingMinutes: "~{min} min",

    grepPreviewBtn: "Preview Replace",
    grepPreviewTitle: "Batch Replace Dry-Run Preview",
    grepPreviewMeta: "{count} replacements across {files} files ({ms} ms)",
    grepPreviewTruncated: " (partial preview)",
    grepPreviewEmpty: "No replacements matched.",
    grepPreviewExcludeFile: "Exclude this file",
    grepPreviewApplyBtn: "Apply Replace to {files} Selected Files",

    emptySubtitle: "Calm, ultra-lightweight editor with 5GB+ zero-copy mmap engine",
    emptyActionOpen: "Open File",
    emptyActionNew: "New File",
    emptyActionFolder: "Open Folder",
    emptyRecentTitle: "Recent Files",
    emptyRecentNone: "No recent files",
    emptyShortcutsTitle: "Essential Shortcuts",

    // v0.7.0: Window Controls / Diff 2 Files / Print / HTML Export / Snippets / MMAP Search / Grep Groups
    winMinimizeTitle: "Minimize",
    winMaximizeTitle: "Maximize / Restore",
    winCloseTitle: "Close",

    lfPrevMatchTitle: "Previous Match (Shift+F3)",
    lfNextMatchTitle: "Next Match (F3)",
    lfFilterOnlyBtn: "Matches Only",
    lfFilterOnlyTitle: "Show only lines matching the search query",

    menuPrint: "Print...",
    menuExportMdHtml: "Export Markdown as HTML...",
    menuDiffFiles: "Compare Two Files on Disk...",
    menuSnippets: "Manage Snippets...",
    toastMdHtmlExported: "Exported Markdown as HTML: {name}",

    diffFilesTitle: "Compare Two Files on Disk",
    diffFilesPickA: "Select Base File (Old)...",
    diffFilesPickB: "Select Target File (New)...",
    diffFilesRun: "Compare Diff",
    diffFilesNoSelection: "Please select both files to compare",

    snippetsTitle: "Snippet Manager",
    snippetsAddTitle: "Add New Snippet",
    snippetsTriggerLabel: "Trigger (e.g. nippo)",
    snippetsLabelLabel: "Description",
    snippetsLangLabel: "Language",
    snippetsBodyLabel: "Body (${1:placeholder} / {{TODAY}} supported)",
    snippetsAddBtn: "Add",
    snippetsDeleteBtn: "Delete",
    snippetsBuiltInTitle: "Built-in Snippets",
    snippetsUserTitle: "User Snippets",
    snippetsEmptyUser: "No custom user snippets yet.",
    toastSnippetAdded: "Added snippet \"{trigger}\"",
    toastSnippetDeleted: "Deleted snippet",

    grepGroupExpandAll: "Expand All",
    grepGroupCollapseAll: "Collapse All",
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
