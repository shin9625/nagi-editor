import { describe, it, expect, beforeEach } from "vitest";
import { KeymapManager, eventToShortcut } from "./keybindings";

describe("keybindings", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("eventToShortcut が修飾キー単体を無視し、組み合わせを正規化する", () => {
    expect(eventToShortcut(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }))).toBe("");
    expect(eventToShortcut(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }))).toBe("");

    expect(
      eventToShortcut(new KeyboardEvent("keydown", { key: "r", ctrlKey: true }))
    ).toBe("Ctrl+R");
    expect(
      eventToShortcut(new KeyboardEvent("keydown", { key: "p", ctrlKey: true, shiftKey: true }))
    ).toBe("Ctrl+Shift+P");
    expect(
      eventToShortcut(new KeyboardEvent("keydown", { key: "F2", ctrlKey: true }))
    ).toBe("Ctrl+F2");
  });

  it("KeymapManager のプリセット切替・カスタマイズ永続化・matchEvent が動作する", () => {
    const km = new KeymapManager();
    expect(km.getPreset()).toBe("standard");
    expect(km.getShortcut("toggleReplace")).toBe("Ctrl+R");
    expect(km.getShortcut("gotoLine")).toBe("Ctrl+G");

    km.applyPreset("classic");
    expect(km.getShortcut("openGrep")).toBe("Ctrl+G");
    expect(km.getShortcut("gotoLine")).toBe("Ctrl+J");

    km.updateShortcut("toggleReplace", "ctrl+alt+h");
    expect(km.getShortcut("toggleReplace")).toBe("Ctrl+Alt+H");

    // 永続化後に新インスタンスでも復元される
    const km2 = new KeymapManager();
    expect(km2.getPreset()).toBe("classic");
    expect(km2.getShortcut("toggleReplace")).toBe("Ctrl+Alt+H");
    expect(
      km2.matchEvent(new KeyboardEvent("keydown", { key: "h", ctrlKey: true, altKey: true }))
    ).toBe("toggleReplace");
  });
});
