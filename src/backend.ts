import { invoke } from "@tauri-apps/api/core";
import { ask, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type {
  BufferSearchResult,
  BufferStats,
  DiffLine,
  DiffResult,
  DirEntryItem,
  FileMetaStamp,
  GrepReplacePreviewResponse,
  GrepReplaceRequest,
  GrepReplaceResponse,
  GrepRequest,
  GrepResponse,
  HexDumpResult,
  HexRow,
  LineEnding,
  OpenFileResult,
  OutlineItem,
  TailUpdateResult,
  TextEncoding,
  WorkspaceFileItem,
} from "./types";

/** Tauri デスクトップ環境で動作しているか判定 */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// ブラウザ単体プレビュー用のインメモリ模擬バッファ（巨大ファイル体験も含む）
const webBuffers = new Map<
  string,
  { lines: string[]; encoding: TextEncoding; lineEnding: LineEnding; isLarge: boolean }
>();
let webBufSeq = 1;

export const backend = {
  async confirmDialog(message: string, title = "Nagi Editor"): Promise<boolean> {
    if (isTauriRuntime()) {
      return ask(message, { title, kind: "warning" });
    }
    return window.confirm(message);
  },

  async pickOpenFilePath(title = "Nagi Editor"): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const selected = await openDialog({
      multiple: false,
      directory: false,
      title,
    });
    return typeof selected === "string" ? selected : null;
  },

  async pickFolderPath(title = "Nagi Editor"): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const selected = await openDialog({
      multiple: false,
      directory: true,
      title,
    });
    return typeof selected === "string" ? selected : null;
  },

  async pickSaveFilePath(defaultName?: string, title = "Nagi Editor"): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const selected = await saveDialog({
      title,
      defaultPath: defaultName,
    });
    return typeof selected === "string" ? selected : null;
  },

  async createEmptyBuffer(): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("create_empty_buffer");
    }
    const id = `web-buf-${webBufSeq++}`;
    webBuffers.set(id, { lines: [""], encoding: "UTF-8", lineEnding: "CRLF", isLarge: false });
    return id;
  },

  async openFile(path: string, encoding?: TextEncoding): Promise<OpenFileResult> {
    if (isTauriRuntime()) {
      return invoke<OpenFileResult>("open_file", { path, encoding: encoding ?? null });
    }
    throw new Error("ブラウザ単体モードではローカルパス直接読込の代わりにファイルドロップまたはファイル選択を使用してください。");
  },

  /** ブラウザ上で仮想的に超巨大ファイル（100万行など）を生成して Rope 仮想ビューポートを体験する用 */
  createSyntheticLargeBuffer(lineCount: number): OpenFileResult {
    const id = `web-large-${webBufSeq++}`;
    const levels = ["INFO ", "WARN ", "ERROR", "DEBUG"];
    const modules = ["rope::engine", "grep::rayon", "encoding::sjis", "ui::viewport", "io::mmap"];
    const lines = new Array<string>(lineCount);
    let totalChars = 0;
    for (let i = 0; i < lineCount; i++) {
      const lv = levels[i % levels.length];
      const mod = modules[i % modules.length];
      const line = `2026-12-09 00:${String(Math.floor(i / 3600) % 60).padStart(2, "0")}:${String(
        Math.floor(i / 60) % 60
      ).padStart(2, "0")}.${String(i % 1000).padStart(3, "0")} [${lv}] (${mod}) 行#${
        i + 1
      } 日本語ログ検証メッセージ　全角スペース含む payload=0x${(i * 2654435761 >>> 0).toString(16)}`;
      lines[i] = line;
      totalChars += line.length + 1;
    }
    webBuffers.set(id, { lines, encoding: "UTF-8", lineEnding: "LF", isLarge: true });
    return {
      bufferId: id,
      path: `benchmark_${lineCount}_lines.log`,
      fileName: `benchmark_${lineCount}_lines.log`,
      encoding: "UTF-8",
      lineEnding: "LF",
      totalLines: lineCount,
      totalChars,
      sizeBytes: Math.round(totalChars * 1.45),
      isLargeFile: true,
      hadDecodeErrors: false,
      content: null,
      initialLines: lines.slice(0, 120),
    };
  },

  async closeBuffer(bufferId: string): Promise<void> {
    if (isTauriRuntime() && !bufferId.startsWith("web-")) {
      return invoke("close_buffer", { bufferId });
    }
    webBuffers.delete(bufferId);
  },

  async getLines(bufferId: string, startLine: number, count: number): Promise<string[]> {
    if (isTauriRuntime() && !bufferId.startsWith("web-")) {
      return invoke<string[]>("get_lines", { bufferId, startLine, count });
    }
    const buf = webBuffers.get(bufferId);
    if (!buf) return [];
    return buf.lines.slice(startLine, startLine + count);
  },

  async updateLine(bufferId: string, lineIdx: number, newText: string): Promise<BufferStats> {
    if (isTauriRuntime() && !bufferId.startsWith("web-")) {
      return invoke<BufferStats>("update_line", { bufferId, lineIdx, newText });
    }
    const buf = webBuffers.get(bufferId);
    if (!buf) throw new Error("バッファが見つかりません");
    buf.lines[lineIdx] = newText;
    const totalChars = buf.lines.reduce((acc, l) => acc + l.length + 1, 0);
    return {
      totalLines: buf.lines.length,
      totalChars,
      totalBytes: totalChars,
      encoding: buf.encoding,
      lineEnding: buf.lineEnding,
      isLargeFile: buf.isLarge,
    };
  },

  async saveFile(
    bufferId: string,
    path: string,
    content: string | null,
    encoding: TextEncoding,
    lineEnding: LineEnding
  ): Promise<number> {
    if (isTauriRuntime() && !bufferId.startsWith("web-")) {
      return invoke<number>("save_file", {
        bufferId,
        path,
        content,
        encoding,
        lineEnding,
      });
    }
    // ブラウザモードではダウンロードとして保存
    const text = content ?? webBuffers.get(bufferId)?.lines.join("\n") ?? "";
    const eol = lineEnding === "CRLF" ? "\r\n" : lineEnding === "CR" ? "\r" : "\n";
    const normalized = text.replace(/\r\n|\r|\n/g, eol);
    const blob = new Blob([normalized], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = path.split(/[\\/]/).pop() || "untitled.txt";
    a.click();
    URL.revokeObjectURL(url);
    return blob.size;
  },

  async searchInBuffer(
    bufferId: string,
    query: string,
    isRegex: boolean,
    caseSensitive: boolean,
    maxResults = 2000
  ): Promise<BufferSearchResult> {
    if (isTauriRuntime() && !bufferId.startsWith("web-")) {
      return invoke<BufferSearchResult>("search_in_buffer", {
        bufferId,
        query,
        isRegex,
        caseSensitive,
        maxResults,
      });
    }
    const start = performance.now();
    const buf = webBuffers.get(bufferId);
    if (!buf || !query) {
      return { matches: [], totalMatches: 0, truncated: false, elapsedMs: 0 };
    }
    const flags = caseSensitive ? "g" : "gi";
    const re = new RegExp(isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
    const matches = [];
    let totalMatches = 0;
    let truncated = false;
    for (let i = 0; i < buf.lines.length; i++) {
      const line = buf.lines[i];
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        totalMatches++;
        if (matches.length < maxResults) {
          matches.push({
            line: i + 1,
            col: m.index + 1,
            length: m[0].length,
            lineText: line.slice(0, 240),
          });
        } else {
          truncated = true;
        }
        if (m[0].length === 0) re.lastIndex++;
      }
    }
    return {
      matches,
      totalMatches,
      truncated,
      elapsedMs: Math.round(performance.now() - start),
    };
  },

  async grepFolder(request: GrepRequest): Promise<GrepResponse> {
    if (isTauriRuntime()) {
      return invoke<GrepResponse>("grep_folder", { request });
    }
    throw new Error("フォルダ横断の並列 Grep は Tauri デスクトップ実行時に利用できます。");
  },

  async grepReplaceFolder(request: GrepReplaceRequest): Promise<GrepReplaceResponse> {
    if (isTauriRuntime()) {
      return invoke<GrepReplaceResponse>("grep_replace_folder", { request });
    }
    throw new Error("フォルダ横断の一括置換は Tauri デスクトップ実行時に利用できます。");
  },

  async grepReplacePreview(request: GrepReplaceRequest): Promise<GrepReplacePreviewResponse> {
    if (isTauriRuntime()) {
      return invoke<GrepReplacePreviewResponse>("grep_replace_preview", { request });
    }
    throw new Error("フォルダ横断の置換プレビューは Tauri デスクトップ実行時に利用できます。");
  },

  async listWorkspaceFiles(rootDir: string, maxFiles?: number): Promise<WorkspaceFileItem[]> {
    if (isTauriRuntime()) {
      return invoke<WorkspaceFileItem[]>("list_workspace_files", {
        rootDir,
        maxFiles: maxFiles ?? null,
      });
    }
    return [];
  },

  async readJsonFile(path: string): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("read_json_file", { path });
    }
    // 非 Tauri ブラウザ時は File 選択による簡易フォールバック
    return new Promise<string>((resolve, reject) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,application/json";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          reject(new Error("ファイルが選択されませんでした。"));
          return;
        }
        try {
          resolve(await file.text());
        } catch (err) {
          reject(err);
        }
      };
      input.click();
    });
  },

  async writeJsonFile(path: string, content: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("write_json_file", { path, content });
    }
    // 非 Tauri ブラウザ時はダウンロードとして保存
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = path.split(/[\\/]/).pop() || "nagi-settings.json";
    a.click();
    URL.revokeObjectURL(url);
  },

  async getOutline(text: string, language: string): Promise<OutlineItem[]> {
    if (isTauriRuntime()) {
      return invoke<OutlineItem[]>("get_outline", { text, language });
    }
    return fallbackOutline(text, language);
  },

  async diffTexts(oldText: string, newText: string): Promise<DiffResult> {
    if (isTauriRuntime()) {
      return invoke<DiffResult>("diff_texts", { oldText, newText });
    }
    return fallbackDiff(oldText, newText);
  },

  async diffAgainstDisk(bufferId: string, currentText: string | null): Promise<DiffResult> {
    if (isTauriRuntime() && !bufferId.startsWith("web-")) {
      return invoke<DiffResult>("diff_against_disk", { bufferId, currentText });
    }
    throw new Error("ディスクとの直接 Diff は Tauri デスクトップ実行時に利用できます。");
  },

  async diffTwoFiles(pathA: string, pathB: string): Promise<DiffResult> {
    if (isTauriRuntime()) {
      return invoke<DiffResult>("diff_two_files", { pathA, pathB });
    }
    throw new Error("ディスク上の2ファイル比較は Tauri デスクトップ実行時に利用できます。");
  },

  async pollTailUpdate(bufferId: string): Promise<TailUpdateResult> {
    if (isTauriRuntime() && !bufferId.startsWith("web-")) {
      return invoke<TailUpdateResult>("poll_tail_update", { bufferId });
    }
    return { updated: false, rotated: false, totalLines: 0, totalChars: 0, sizeBytes: 0 };
  },

  async listDirectory(dirPath: string): Promise<DirEntryItem[]> {
    if (isTauriRuntime()) {
      return invoke<DirEntryItem[]>("list_directory", { dirPath });
    }
    throw new Error("フォルダツリーの読み込みは Tauri デスクトップ実行時に利用できます。");
  },

  async getFileHexDump(path: string, offset: number, length = 8192): Promise<HexDumpResult> {
    if (isTauriRuntime()) {
      return invoke<HexDumpResult>("get_file_hex_dump", { path, offset, length });
    }
    throw new Error("ローカルファイルの直接 Hex ダンプは Tauri デスクトップ実行時に利用できます。");
  },

  async getTextHexDump(
    text: string,
    encoding: TextEncoding,
    lineEnding: LineEnding,
    maxBytes = 8192
  ): Promise<HexDumpResult> {
    if (isTauriRuntime()) {
      return invoke<HexDumpResult>("get_text_hex_dump", {
        text,
        encoding,
        lineEnding,
        maxBytes,
      });
    }
    const eol = lineEnding === "CRLF" ? "\r\n" : lineEnding === "CR" ? "\r" : "\n";
    const normalized = text.replace(/\r\n|\r|\n/g, eol);
    const bytes = new TextEncoder().encode(normalized);
    const slice = bytes.slice(0, maxBytes);
    const rows: HexRow[] = [];
    for (let i = 0; i < slice.length; i += 16) {
      const chunk = slice.slice(i, i + 16);
      const hexBytes: string[] = [];
      let ascii = "";
      for (const b of chunk) {
        hexBytes.push(b.toString(16).toUpperCase().padStart(2, "0"));
        ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".";
      }
      rows.push({
        offset: i.toString(16).toUpperCase().padStart(8, "0"),
        hexBytes,
        ascii,
      });
    }
    return {
      rows,
      totalBytes: bytes.length,
      offset: 0,
      length: slice.length,
    };
  },

  async getLaunchArgs(): Promise<string[]> {
    if (isTauriRuntime()) {
      return invoke<string[]>("get_launch_args");
    }
    return [];
  },

  async getFileStamp(path: string): Promise<FileMetaStamp> {
    if (isTauriRuntime()) {
      return invoke<FileMetaStamp>("get_file_stamp", { path });
    }
    return { exists: false, modifiedMs: 0, sizeBytes: 0 };
  },

  async revealInExplorer(path: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke("reveal_in_explorer", { path });
    }
    throw new Error("エクスプローラ表示は Tauri デスクトップ実行時に利用できます。");
  },
};

/** ブラウザプレビュー用の軽量アウトラインフォールバック */
function fallbackOutline(text: string, language: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  const lines = text.split("\n");
  const lang = language.toLowerCase();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (lang === "markdown" && /^#{1,6}\s+/.test(trimmed)) {
      const m = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (m) items.push({ kind: "heading", label: m[2], line: i + 1, level: m[1].length });
    } else if (lang === "rust") {
      const m = line.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|impl|mod)\s+([A-Za-z0-9_<>:]+)/);
      if (m) {
        items.push({
          kind: m[1] === "fn" ? "function" : m[1] === "struct" || m[1] === "enum" ? "struct" : "class",
          label: `${m[1]} ${m[2]}`,
          line: i + 1,
          level: line.startsWith("    ") ? 2 : 1,
        });
      }
    } else if (lang === "typescript" || lang === "javascript") {
      const m = line.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(function|class|interface|type)\s+([A-Za-z0-9_$]+)/);
      if (m) {
        items.push({
          kind: m[1] === "function" ? "function" : m[1] === "class" ? "class" : "struct",
          label: `${m[1]} ${m[2]}`,
          line: i + 1,
          level: 1,
        });
      }
    } else if (lang === "python") {
      const m = line.match(/^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z0-9_]+)/);
      if (m) {
        items.push({
          kind: m[2] === "class" ? "class" : "function",
          label: `${m[2]} ${m[3]}`,
          line: i + 1,
          level: Math.floor(m[1].length / 4) + 1,
        });
      }
    } else if (/^[■●◆【#]/.test(trimmed) || (/^\[.+\]$/.test(trimmed) && trimmed.length <= 60)) {
      items.push({ kind: "heading", label: trimmed.slice(0, 80), line: i + 1, level: 1 });
    }
  }
  return items;
}

/** ブラウザプレビュー用の簡易 LCS 行 Diff フォールバック */
function fallbackDiff(oldText: string, newText: string): DiffResult {
  const a = oldText.split("\n");
  const b = newText.split("\n");
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let insertions = 0;
  let deletions = 0;
  let unchanged = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ tag: "equal", oldLine: i + 1, newLine: j + 1, content: a[i] });
      unchanged++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ tag: "delete", oldLine: i + 1, newLine: null, content: a[i] });
      deletions++;
      i++;
    } else {
      lines.push({ tag: "insert", oldLine: null, newLine: j + 1, content: b[j] });
      insertions++;
      j++;
    }
  }
  while (i < n) {
    lines.push({ tag: "delete", oldLine: i + 1, newLine: null, content: a[i] });
    deletions++;
    i++;
  }
  while (j < m) {
    lines.push({ tag: "insert", oldLine: null, newLine: j + 1, content: b[j] });
    insertions++;
    j++;
  }
  return { lines, insertions, deletions, unchanged };
}
