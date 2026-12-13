import type { KeymapPreset } from "./types";

export interface KeybindingEntry {
  command: string;
  label: string;
  labelEn: string;
  shortcut: string; // 例: "Ctrl+Shift+P", "F2", "Ctrl+F2"
}

const KEYMAP_STORAGE_KEY = "nagi_keybindings_v1";

export const STANDARD_PRESET: KeybindingEntry[] = [
  { command: "openCommandPalette", label: "コマンドパレット", labelEn: "Command Palette", shortcut: "Ctrl+Shift+P" },
  { command: "quickOpen", label: "クイックオープン", labelEn: "Quick Open", shortcut: "Ctrl+P" },
  { command: "newTab", label: "新規ファイル", labelEn: "New File", shortcut: "Ctrl+N" },
  { command: "openFile", label: "ファイルを開く", labelEn: "Open File", shortcut: "Ctrl+O" },
  { command: "saveFile", label: "保存", labelEn: "Save File", shortcut: "Ctrl+S" },
  { command: "saveAs", label: "名前を付けて保存", labelEn: "Save As", shortcut: "Ctrl+Shift+S" },
  { command: "closeTab", label: "タブを閉じる", labelEn: "Close Tab", shortcut: "Ctrl+W" },
  { command: "reopenClosedTab", label: "閉じたタブを復元", labelEn: "Reopen Closed Tab", shortcut: "Alt+Shift+T" },
  { command: "openSettings", label: "統合設定", labelEn: "Settings", shortcut: "Ctrl+," },
  { command: "toggleFind", label: "ファイル内検索", labelEn: "Find in File", shortcut: "Ctrl+F" },
  { command: "toggleReplace", label: "ファイル内置換", labelEn: "Find & Replace", shortcut: "Ctrl+R" },
  { command: "openGrep", label: "並列 Grep パネル", labelEn: "Parallel Grep Panel", shortcut: "Ctrl+Shift+F" },
  { command: "gotoLine", label: "指定行へジャンプ", labelEn: "Go to Line", shortcut: "Ctrl+G" },
  { command: "openDiff", label: "Diff 差分比較", labelEn: "Diff Comparison", shortcut: "Ctrl+Shift+D" },
  { command: "openHex", label: "16進バイナリダンプ", labelEn: "Hex Binary Viewer", shortcut: "Ctrl+Shift+X" },
  { command: "openCsvView", label: "CSV/TSV テーブルビュー", labelEn: "CSV/TSV Table View", shortcut: "Ctrl+Shift+T" },
  { command: "toggleBookmark", label: "ブックマーク（栞）設定/解除", labelEn: "Toggle Bookmark", shortcut: "Ctrl+F2" },
  { command: "nextBookmark", label: "次のブックマークへ移動", labelEn: "Next Bookmark", shortcut: "F2" },
  { command: "prevBookmark", label: "前のブックマークへ移動", labelEn: "Previous Bookmark", shortcut: "Shift+F2" },
  { command: "toggleWrap", label: "行の折り返し切替", labelEn: "Toggle Word Wrap", shortcut: "Alt+Z" },
  { command: "toggleFocusMode", label: "集中（フォーカス）モード", labelEn: "Toggle Focus Mode", shortcut: "F11" },
];

/** クラシック Windows テキストエディタ風のショートカットプリセット */
export const CLASSIC_PRESET: KeybindingEntry[] = [
  { command: "openCommandPalette", label: "コマンドパレット", labelEn: "Command Palette", shortcut: "Ctrl+Shift+P" },
  { command: "quickOpen", label: "クイックオープン", labelEn: "Quick Open", shortcut: "Ctrl+P" },
  { command: "newTab", label: "新規ファイル", labelEn: "New File", shortcut: "Ctrl+N" },
  { command: "openFile", label: "ファイルを開く", labelEn: "Open File", shortcut: "Ctrl+O" },
  { command: "saveFile", label: "保存", labelEn: "Save File", shortcut: "Ctrl+S" },
  { command: "saveAs", label: "名前を付けて保存", labelEn: "Save As", shortcut: "Ctrl+Shift+S" },
  { command: "closeTab", label: "タブを閉じる", labelEn: "Close Tab", shortcut: "Ctrl+W" },
  { command: "reopenClosedTab", label: "閉じたタブを復元", labelEn: "Reopen Closed Tab", shortcut: "Alt+Shift+T" },
  { command: "openSettings", label: "統合設定", labelEn: "Settings", shortcut: "Ctrl+," },
  { command: "toggleFind", label: "ファイル内検索", labelEn: "Find in File", shortcut: "Ctrl+F" },
  { command: "toggleReplace", label: "ファイル内置換", labelEn: "Find & Replace", shortcut: "Ctrl+R" },
  { command: "openGrep", label: "並列 Grep (クラシック)", labelEn: "Parallel Grep (Classic)", shortcut: "Ctrl+G" },
  { command: "gotoLine", label: "指定行へジャンプ (クラシック)", labelEn: "Go to Line (Classic)", shortcut: "Ctrl+J" },
  { command: "openDiff", label: "Diff 差分比較", labelEn: "Diff Comparison", shortcut: "Ctrl+Shift+D" },
  { command: "openHex", label: "16進バイナリダンプ", labelEn: "Hex Binary Viewer", shortcut: "Ctrl+Shift+X" },
  { command: "openCsvView", label: "CSV/TSV テーブルビュー", labelEn: "CSV/TSV Table View", shortcut: "Ctrl+Shift+T" },
  { command: "toggleBookmark", label: "ブックマーク（栞）設定/解除", labelEn: "Toggle Bookmark", shortcut: "Ctrl+F2" },
  { command: "nextBookmark", label: "次のブックマークへ移動", labelEn: "Next Bookmark", shortcut: "F2" },
  { command: "prevBookmark", label: "前のブックマークへ移動", labelEn: "Previous Bookmark", shortcut: "Shift+F2" },
  { command: "toggleWrap", label: "行の折り返し切替", labelEn: "Toggle Word Wrap", shortcut: "Alt+Z" },
  { command: "toggleFocusMode", label: "集中（フォーカス）モード", labelEn: "Toggle Focus Mode", shortcut: "F11" },
];

export class KeymapManager {
  private preset: KeymapPreset = "standard";
  private bindings: KeybindingEntry[] = STANDARD_PRESET.map((b) => ({ ...b }));

  constructor() {
    this.load();
  }

  getPreset(): KeymapPreset {
    return this.preset;
  }

  getBindings(): KeybindingEntry[] {
    return this.bindings.map((b) => ({ ...b }));
  }

  getShortcut(command: string): string {
    return this.bindings.find((b) => b.command === command)?.shortcut ?? "";
  }

  applyPreset(preset: KeymapPreset): void {
    this.preset = preset;
    const base = preset === "classic" ? CLASSIC_PRESET : STANDARD_PRESET;
    this.bindings = base.map((b) => ({ ...b }));
    this.save();
  }

  updateShortcut(command: string, newShortcut: string): void {
    const item = this.bindings.find((b) => b.command === command);
    if (item) {
      item.shortcut = normalizeShortcutString(newShortcut);
      this.save();
    }
  }

  matchEvent(e: KeyboardEvent): string | null {
    const combo = eventToShortcut(e);
    if (!combo) return null;
    const found = this.bindings.find(
      (b) => normalizeShortcutString(b.shortcut) === combo
    );
    return found?.command ?? null;
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(KEYMAP_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { preset?: KeymapPreset; bindings?: KeybindingEntry[] };
      if (parsed.preset === "standard" || parsed.preset === "classic") {
        this.preset = parsed.preset;
      }
      if (Array.isArray(parsed.bindings) && parsed.bindings.length > 0) {
        const base = this.preset === "classic" ? CLASSIC_PRESET : STANDARD_PRESET;
        this.bindings = base.map((def) => {
          const custom = parsed.bindings!.find((b) => b.command === def.command);
          return custom ? { ...def, shortcut: custom.shortcut } : { ...def };
        });
      }
    } catch {
      // ignore
    }
  }

  private save(): void {
    try {
      localStorage.setItem(
        KEYMAP_STORAGE_KEY,
        JSON.stringify({ preset: this.preset, bindings: this.bindings })
      );
    } catch {
      // ignore
    }
  }
}

export function eventToShortcut(e: KeyboardEvent): string {
  const key = e.key;
  if (key === "Control" || key === "Shift" || key === "Alt" || key === "Meta") {
    return "";
  }
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.shiftKey) parts.push("Shift");
  if (e.altKey) parts.push("Alt");

  const normalizedKey =
    key.length === 1 ? key.toUpperCase() : key.startsWith("F") && key.length <= 3 ? key.toUpperCase() : key;
  parts.push(normalizedKey);
  return parts.join("+");
}

function normalizeShortcutString(s: string): string {
  return s
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const lower = p.toLowerCase();
      if (lower === "ctrl" || lower === "cmd" || lower === "mod") return "Ctrl";
      if (lower === "shift") return "Shift";
      if (lower === "alt") return "Alt";
      return p.toUpperCase();
    })
    .join("+");
}
