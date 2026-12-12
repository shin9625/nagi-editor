import { describe, it, expect } from "vitest";
import { alignDelimitedColumns, detectDelimiter, displayWidth, parseDelimitedText } from "./csvUtils";

describe("csvUtils", () => {
  it("detectDelimiter が CSV と TSV を自動判別する", () => {
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
  });

  it("parseDelimitedText が RFC 4180 の引用符やエスケープを正しくパースする", () => {
    const rows = parseDelimitedText('"東京, 日本","a""b",100\r\n大阪,c,200', ",");
    expect(rows).toEqual([
      ["東京, 日本", 'a"b', "100"],
      ["大阪", "c", "200"],
    ]);
  });

  it("displayWidth と alignDelimitedColumns が全角=2・半角=1で縦列揃えする", () => {
    expect(displayWidth("abc")).toBe(3);
    expect(displayWidth("あいう")).toBe(6);
    expect(displayWidth("Aあ")).toBe(3);

    const aligned = alignDelimitedColumns("名前,年齢\n田中,25\nAlice,9", ",");
    const lines = aligned.split("\n");
    expect(lines[0]).toBe("名前 , 年齢");
    expect(lines[1]).toBe("田中 , 25");
    expect(lines[2]).toBe("Alice, 9");
  });

  it("70,000 行以上の大規模 CSV でもスタックオーバーフローせず縦列揃えできる", () => {
    const rows: string[] = [];
    for (let i = 0; i < 70_000; i++) {
      rows.push(`id_${i},テスト_${i},${i}`);
    }
    const result = alignDelimitedColumns(rows.join("\n"), ",");
    const outLines = result.split("\n");
    expect(outLines.length).toBe(70_000);
    expect(outLines[0]).toContain("id_0");
    expect(outLines[69_999]).toContain("id_69999");
  });
});
