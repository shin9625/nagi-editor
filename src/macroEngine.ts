import type { MacroAction } from "./types";

/**
 * キーボードマクロ記録・再生エンジン
 */
export class MacroEngine {
  private recording = false;
  private steps: MacroAction[] = [];
  private listeners = new Set<() => void>();

  isRecording(): boolean {
    return this.recording;
  }

  getSteps(): MacroAction[] {
    return [...this.steps];
  }

  startRecording(): void {
    this.steps = [];
    this.recording = true;
    this.notify();
  }

  stopRecording(): void {
    this.recording = false;
    this.notify();
  }

  toggleRecording(): boolean {
    if (this.recording) {
      this.stopRecording();
    } else {
      this.startRecording();
    }
    return this.recording;
  }

  record(action: MacroAction): void {
    if (!this.recording) return;
    // 連続する文字入力は1つの insert ステップに結合して見やすく保つ
    const prev = this.steps[this.steps.length - 1];
    if (action.type === "insert" && prev && prev.type === "insert") {
      prev.text += action.text;
    } else {
      this.steps.push(action);
    }
    this.notify();
  }

  clear(): void {
    this.steps = [];
    this.notify();
  }

  exportJson(): string {
    return JSON.stringify(this.steps, null, 2);
  }

  importJson(raw: string): number {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error("マクロJSONの形式が不正です");
    }
    this.steps = parsed as MacroAction[];
    this.notify();
    return this.steps.length;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }
}
