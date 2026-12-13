import { describe, it, expect, beforeEach, vi } from "vitest";
import { LargeFileViewer } from "./largeFileViewer";
import { backend } from "./backend";

vi.mock("./backend", () => ({
  backend: {
    getLines: vi.fn(),
    searchInBuffer: vi.fn(),
    updateLine: vi.fn(),
  },
}));

const mockedBackend = vi.mocked(backend);

async function flushRender(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 25));
}

describe("LargeFileViewer 回帰テスト", () => {
  let container: HTMLElement;
  let writeTextSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextSpy },
      configurable: true,
    });
  });

  it("100,000 文字の単一行に対して幅 0 正規表現 (a*) でハイライト描画してもフリーズしない", async () => {
    const hugeLine = "a".repeat(100_000);
    mockedBackend.getLines.mockResolvedValue([hugeLine]);
    mockedBackend.searchInBuffer.mockResolvedValue({
      matches: [{ line: 1, col: 1, length: 0, lineText: hugeLine.slice(0, 240) }],
      totalMatches: 1,
      truncated: false,
      elapsedMs: 1,
    });

    const viewer = new LargeFileViewer(container, {
      bufferId: "buf-huge",
      totalLines: 1,
      showInvisibles: false,
      lineEnding: "LF",
      locale: "ja",
      onLineEdited: vi.fn(),
      onCursorMove: vi.fn(),
    });
    await flushRender();

    const queryInput = container.querySelector(".yz-large-query") as HTMLInputElement;
    const regexCheck = container.querySelector(".yz-large-regex") as HTMLInputElement;
    const searchBtn = container.querySelector(".yz-large-search-btn") as HTMLButtonElement;

    queryInput.value = "a*";
    regexCheck.checked = true;

    const start = performance.now();
    searchBtn.click();
    await flushRender();
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(1000);
    expect(container.querySelectorAll(".yz-large-row")).toHaveLength(1);

    viewer.destroy();
    container.remove();
  });

  it("フィルタモード中に離れた 2 行を Shift+クリック範囲選択して Ctrl+C しても非一致行が混入しない", async () => {
    mockedBackend.getLines.mockImplementation(async (_id, startLine, count) => {
      const out: string[] = [];
      for (let i = 0; i < count; i++) {
        out.push(`line-${startLine + i}`);
      }
      return out;
    });
    mockedBackend.searchInBuffer.mockResolvedValue({
      matches: [
        { line: 10, col: 1, length: 4, lineText: "line-9" },
        { line: 500, col: 1, length: 4, lineText: "line-499" },
      ],
      totalMatches: 2,
      truncated: false,
      elapsedMs: 2,
    });

    const onCopyNotice = vi.fn();
    const viewer = new LargeFileViewer(container, {
      bufferId: "buf-filter",
      totalLines: 600,
      showInvisibles: false,
      lineEnding: "LF",
      locale: "ja",
      onLineEdited: vi.fn(),
      onCursorMove: vi.fn(),
      onCopyNotice,
    });
    await flushRender();

    const queryInput = container.querySelector(".yz-large-query") as HTMLInputElement;
    const searchBtn = container.querySelector(".yz-large-search-btn") as HTMLButtonElement;
    const filterBtn = container.querySelector(".yz-large-filter-btn") as HTMLButtonElement;

    queryInput.value = "line";
    searchBtn.click();
    await flushRender();

    filterBtn.click();
    await flushRender();

    const rows = Array.from(container.querySelectorAll<HTMLElement>(".yz-large-row"));
    expect(rows).toHaveLength(2);

    rows[0].click();
    await flushRender();
    const updatedRows = Array.from(container.querySelectorAll<HTMLElement>(".yz-large-row"));
    updatedRows[1].dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    await flushRender();

    const root = container.querySelector(".yz-large-root") as HTMLElement;
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }));
    await flushRender();

    expect(writeTextSpy).toHaveBeenCalledTimes(1);
    expect(writeTextSpy).toHaveBeenCalledWith("line-9\nline-499");
    expect(onCopyNotice).toHaveBeenCalledWith(2);

    viewer.destroy();
    container.remove();
  });

  it("フィルタモード中に非一致行へ goToLine するとフィルタが自動解除され目的行がアクティブになる", async () => {
    mockedBackend.getLines.mockImplementation(async (_id, startLine, count) => {
      const out: string[] = [];
      for (let i = 0; i < count; i++) {
        out.push(`line-${startLine + i}`);
      }
      return out;
    });
    mockedBackend.searchInBuffer.mockResolvedValue({
      matches: [{ line: 5, col: 1, length: 4, lineText: "line-4" }],
      totalMatches: 1,
      truncated: false,
      elapsedMs: 1,
    });

    const onCursorMove = vi.fn();
    const viewer = new LargeFileViewer(container, {
      bufferId: "buf-goto",
      totalLines: 100,
      showInvisibles: false,
      lineEnding: "LF",
      locale: "ja",
      onLineEdited: vi.fn(),
      onCursorMove,
    });
    await flushRender();

    const queryInput = container.querySelector(".yz-large-query") as HTMLInputElement;
    const searchBtn = container.querySelector(".yz-large-search-btn") as HTMLButtonElement;
    const filterBtn = container.querySelector(".yz-large-filter-btn") as HTMLButtonElement;

    queryInput.value = "line-4";
    searchBtn.click();
    await flushRender();

    filterBtn.click();
    await flushRender();
    expect(filterBtn.classList.contains("yz-large-filter-active")).toBe(true);

    // 一致行 (5) に含まれない 42 行目へジャンプ
    viewer.goToLine(42);
    await flushRender();

    expect(filterBtn.classList.contains("yz-large-filter-active")).toBe(false);
    expect(onCursorMove).toHaveBeenLastCalledWith(42);
    const activeGutter = container.querySelector(".yz-large-row.active .yz-large-gutter");
    expect(activeGutter?.textContent).toBe("42");

    viewer.destroy();
    container.remove();
  });
});
