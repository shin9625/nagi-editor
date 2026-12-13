export type TextEncoding =
  | "UTF-8"
  | "UTF-8-BOM"
  | "Shift_JIS"
  | "EUC-JP"
  | "UTF-16LE"
  | "UTF-16BE"
  | "ISO-2022-JP";

export type LineEnding = "CRLF" | "LF" | "CR" | "MIXED";

export type EditorTheme = "midnight" | "porcelain" | "kinari" | "obsidian";

export type LanguageId =
  | "plaintext"
  | "rust"
  | "typescript"
  | "javascript"
  | "python"
  | "markdown"
  | "json"
  | "html"
  | "css"
  | "cpp"
  | "sql"
  | "xml"
  | "toml"
  | "yaml"
  | "shell"
  | "powershell";

export interface OpenFileResult {
  bufferId: string;
  path: string;
  fileName: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  totalLines: number;
  totalChars: number;
  sizeBytes: number;
  isLargeFile: boolean;
  hadDecodeErrors: boolean;
  content?: string | null;
  initialLines?: string[] | null;
}

export interface BufferSearchMatch {
  line: number;
  col: number;
  length: number;
  lineText: string;
}

export interface BufferSearchResult {
  matches: BufferSearchMatch[];
  totalMatches: number;
  truncated: boolean;
  elapsedMs: number;
}

export interface BufferStats {
  totalLines: number;
  totalChars: number;
  totalBytes: number;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  isLargeFile: boolean;
}

export interface GrepRequest {
  rootDir: string;
  pattern: string;
  isRegex: boolean;
  caseSensitive: boolean;
  includeExtensions?: string | null;
  respectGitignore: boolean;
  maxResults?: number;
}

export interface GrepHit {
  path: string;
  fileName: string;
  line: number;
  col: number;
  matchLen: number;
  lineText: string;
  encoding: string;
}

export interface GrepResponse {
  hits: GrepHit[];
  scannedFiles: number;
  matchedFiles: number;
  truncated: boolean;
  elapsedMs: number;
}

export interface GrepReplaceRequest {
  rootDir: string;
  pattern: string;
  replacement: string;
  isRegex: boolean;
  caseSensitive: boolean;
  includeExtensions?: string | null;
  respectGitignore: boolean;
  excludePaths?: string[] | null;
}

export interface GrepReplaceResponse {
  modifiedFiles: number;
  totalReplacements: number;
  elapsedMs: number;
}

export interface GrepReplacePreviewLine {
  line: number;
  before: string;
  after: string;
}

export interface GrepReplacePreviewFile {
  path: string;
  fileName: string;
  replacementCount: number;
  encoding: string;
  samples: GrepReplacePreviewLine[];
}

export interface GrepReplacePreviewResponse {
  files: GrepReplacePreviewFile[];
  totalFiles: number;
  totalReplacements: number;
  truncated: boolean;
  elapsedMs: number;
}

export interface WorkspaceFileItem {
  path: string;
  relPath: string;
  fileName: string;
  sizeBytes: number;
}

export interface OutlineItem {
  kind: "heading" | "function" | "class" | "struct" | "section" | "key";
  label: string;
  line: number;
  level: number;
}

export interface InlineDiffSpan {
  tag: "equal" | "insert" | "delete";
  text: string;
}

export interface DiffLine {
  tag: "equal" | "insert" | "delete";
  oldLine: number | null;
  newLine: number | null;
  content: string;
  inlineChanges?: InlineDiffSpan[];
}

export interface TailUpdateResult {
  updated: boolean;
  rotated: boolean;
  totalLines: number;
  totalChars: number;
  sizeBytes: number;
  appendedText?: string | null;
}

export interface UserSnippet {
  id: string;
  trigger: string;
  label: string;
  body: string;
  language?: LanguageId | "all";
}

export interface DiffResult {
  lines: DiffLine[];
  insertions: number;
  deletions: number;
  unchanged: number;
}

export interface DirEntryItem {
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes: number;
}

export interface HexRow {
  offset: string;
  hexBytes: string[];
  ascii: string;
}

export interface HexDumpResult {
  rows: HexRow[];
  totalBytes: number;
  offset: number;
  length: number;
}

export interface FileMetaStamp {
  exists: boolean;
  modifiedMs: number;
  sizeBytes: number;
}

export type KeymapPreset = "standard" | "classic";

export type WrapMode = "window" | "column" | "none";

export type UiLocale = "auto" | "ja" | "en";

export interface DocumentTab {
  id: string;
  bufferId: string;
  title: string;
  path: string | null;
  content: string;
  savedContent: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  language: LanguageId;
  dirty: boolean;
  isLargeFile: boolean;
  totalLines: number;
  totalChars: number;
  sizeBytes: number;
  hadDecodeErrors: boolean;
  cursorLine: number;
  cursorCol: number;
  selectionChars: number;
  selectionLines: number;
  scrollTop: number;
  bookmarks: number[]; // 1-based 行番号
  fileMtimeMs: number;
  externalModified: boolean;
  tailEnabled: boolean;
  pinned?: boolean;
}

export interface EditorSettings {
  locale: UiLocale;
  theme: EditorTheme;
  fontSize: number;
  fontFamily: string;
  sidebarWidth: number;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: boolean;
  wrapMode: WrapMode;
  showInvisibles: boolean;
  showRuler: boolean;
  rulerColumn: number;
  highlightActiveLine: boolean;
}

export type MacroAction =
  | { type: "insert"; text: string }
  | { type: "transform"; op: TextTransformOp }
  | { type: "replaceAll"; query: string; replacement: string; isRegex: boolean; caseSensitive: boolean };

export type TextTransformOp =
  | "toUpperCase"
  | "toLowerCase"
  | "toHalfWidth"
  | "toFullWidth"
  | "sortAsc"
  | "sortDesc"
  | "dedupeLines"
  | "removeEmptyLines"
  | "trimTrailing"
  | "addLineNumbers"
  | "tabsToSpaces"
  | "spacesToTabs";

export const ALL_ENCODINGS: TextEncoding[] = [
  "UTF-8",
  "UTF-8-BOM",
  "Shift_JIS",
  "EUC-JP",
  "UTF-16LE",
  "UTF-16BE",
  "ISO-2022-JP",
];

export const ALL_LINE_ENDINGS: LineEnding[] = ["CRLF", "LF", "CR"];

export const LANGUAGE_LABELS: Record<LanguageId, string> = {
  plaintext: "プレーンテキスト",
  rust: "Rust",
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  markdown: "Markdown",
  json: "JSON",
  html: "HTML",
  css: "CSS",
  cpp: "C / C++",
  sql: "SQL",
  xml: "XML",
  toml: "TOML / INI",
  yaml: "YAML",
  shell: "Shell / Bash",
  powershell: "PowerShell",
};

export function getLanguageLabel(lang: LanguageId, locale: "ja" | "en"): string {
  if (lang === "plaintext" && locale === "en") {
    return "Plain Text";
  }
  return LANGUAGE_LABELS[lang];
}

export function detectLanguageFromFileName(fileName: string): LanguageId {
  const lower = fileName.toLowerCase();
  const ext = lower.includes(".") ? lower.split(".").pop() ?? "" : "";
  switch (ext) {
    case "rs":
      return "rust";
    case "ts":
    case "tsx":
    case "mts":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "py":
    case "pyw":
      return "python";
    case "md":
    case "markdown":
      return "markdown";
    case "json":
    case "jsonc":
      return "json";
    case "html":
    case "htm":
      return "html";
    case "css":
    case "scss":
    case "less":
      return "css";
    case "c":
    case "cc":
    case "cpp":
    case "cxx":
    case "h":
    case "hpp":
      return "cpp";
    case "sql":
      return "sql";
    case "xml":
    case "svg":
    case "xaml":
      return "xml";
    case "toml":
    case "ini":
    case "cfg":
    case "conf":
      return "toml";
    case "yml":
    case "yaml":
      return "yaml";
    case "sh":
    case "bash":
    case "zsh":
      return "shell";
    case "ps1":
    case "psm1":
    case "psd1":
      return "powershell";
    default:
      return "plaintext";
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
