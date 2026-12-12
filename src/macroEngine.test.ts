import { describe, it, expect, vi } from "vitest";
import { MacroEngine } from "./macroEngine";

describe("MacroEngine", () => {
  it("記録の開始・停止・連続文字入力の結合・クリアが正しく動作する", () => {
    const engine = new MacroEngine();
    const listener = vi.fn();
    const unsub = engine.subscribe(listener);

    expect(engine.isRecording()).toBe(false);
    engine.record({ type: "insert", text: "ignored" });
    expect(engine.getSteps()).toHaveLength(0);

    engine.startRecording();
    expect(engine.isRecording()).toBe(true);
    engine.record({ type: "insert", text: "あ" });
    engine.record({ type: "insert", text: "い" });
    engine.record({ type: "transform", op: "toUpperCase" });
    engine.record({ type: "insert", text: "u" });
    engine.stopRecording();

    expect(engine.isRecording()).toBe(false);
    expect(engine.getSteps()).toEqual([
      { type: "insert", text: "あい" },
      { type: "transform", op: "toUpperCase" },
      { type: "insert", text: "u" },
    ]);
    expect(listener).toHaveBeenCalled();

    engine.clear();
    expect(engine.getSteps()).toHaveLength(0);
    unsub();
  });

  it("exportJson / importJson のラウンドトリップと不正 JSON のエラー検証", () => {
    const engine = new MacroEngine();
    engine.startRecording();
    engine.record({
      type: "replaceAll",
      query: "^",
      replacement: "> ",
      isRegex: true,
      caseSensitive: false,
    });
    engine.stopRecording();

    const json = engine.exportJson();
    const restored = new MacroEngine();
    const count = restored.importJson(json);
    expect(count).toBe(1);
    expect(restored.getSteps()[0]).toEqual({
      type: "replaceAll",
      query: "^",
      replacement: "> ",
      isRegex: true,
      caseSensitive: false,
    });

    expect(() => restored.importJson('{"not":"array"}')).toThrow();
  });
});
