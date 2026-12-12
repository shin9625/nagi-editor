/**
 * CSV / TSV 解析・東アジア文字幅対応 縦列揃え整形ユーティリティ
 */

export function detectDelimiter(text: string): "," | "\t" {
  const sample = text.split("\n").slice(0, 20).join("\n");
  const tabs = (sample.match(/\t/g) ?? []).length;
  const commas = (sample.match(/,/g) ?? []).length;
  return tabs > commas ? "\t" : ",";
}

/** RFC 4180 準拠の軽量 CSV/TSV パーサ */
export function parseDelimitedText(text: string, delimiter: "," | "\t"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** 全角=2・半角=1 として表示幅を算出 */
export function displayWidth(str: string): number {
  let w = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6)
    ) {
      w += 2;
    } else {
      w += 1;
    }
  }
  return w;
}

function padEndDisplay(str: string, targetWidth: number): string {
  const diff = Math.max(0, targetWidth - displayWidth(str));
  return str + " ".repeat(diff);
}

/** CSV / TSV の各列を全角・半角幅を考慮して綺麗に縦列揃えする */
export function alignDelimitedColumns(text: string, delimiter: "," | "\t"): string {
  const rows = parseDelimitedText(text, delimiter);
  if (rows.length === 0) return text;
  let colCount = 0;
  for (const r of rows) {
    if (r.length > colCount) colCount = r.length;
  }
  const widths = new Array<number>(colCount).fill(0);

  for (const row of rows) {
    for (let c = 0; c < row.length; c++) {
      widths[c] = Math.max(widths[c], displayWidth(row[c].trim()));
    }
  }

  const sep = delimiter === "\t" ? "  |  " : ", ";
  return rows
    .map((row) =>
      row
        .map((cell, idx) => {
          const trimmed = cell.trim();
          return idx === row.length - 1 ? trimmed : padEndDisplay(trimmed, widths[idx]);
        })
        .join(sep)
    )
    .join("\n");
}
