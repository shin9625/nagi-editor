/**
 * ゼロ依存・XSSセーフ・超軽量 Markdown ライブプレビュー ＆ JSON 整形/構文チェック
 */

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(raw: string): string {
  // まずインラインコードをプレースホルダ退避
  const codes: string[] = [];
  let text = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codes.push(`<code>${esc(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  text = esc(text);
  // リンク [label](url)（安全なスキームのみ許可・属性境界文字を除外）
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)"'<>]+|#[^\s)"'<>]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  // 太字・斜体・打ち消し
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  text = text.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");

  // 退避したインラインコードを復元
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, i: string) => codes[Number(i)] ?? "");
  return text;
}

export function renderMarkdownHtml(md: string): string {
  const lines = md.replace(/\r\n|\r/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // コードブロック ```
    const fence = line.match(/^```(\S*)/);
    if (fence) {
      const lang = esc(fence[1] || "");
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      out.push(`<pre class="yz-md-pre"><code data-lang="${lang}">${esc(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // 空行
    if (line.trim() === "") {
      i++;
      continue;
    }

    // 水平線
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // 見出し
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const lv = heading[1].length;
      const body = heading[2].trim();
      out.push(`<h${lv}>${body ? renderInline(body) : "&nbsp;"}</h${lv}>`);
      i++;
      continue;
    }

    // 引用
    if (line.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${quoteLines.map((q) => renderInline(q)).join("<br/>")}</blockquote>`);
      continue;
    }

    // テーブル
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        bodyRows.push(parseRow(lines[i]));
        i++;
      }
      out.push(
        `<table class="yz-md-table"><thead><tr>${headers
          .map((h) => `<th>${renderInline(h)}</th>`)
          .join("")}</tr></thead><tbody>${bodyRows
          .map((r) => `<tr>${headers.map((_h, c) => `<td>${renderInline(r[c] ?? "")}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`
      );
      continue;
    }

    // 箇条書きリスト / チェックリスト
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*[-*+]\s+/, "");
        const check = body.match(/^\[( |x|X)\]\s+(.*)$/);
        if (check) {
          const checked = check[1].toLowerCase() === "x";
          items.push(
            `<li class="yz-md-task"><input type="checkbox" disabled ${checked ? "checked" : ""} /> ${renderInline(
              check[2]
            )}</li>`
          );
        } else {
          items.push(`<li>${renderInline(body)}</li>`);
        }
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // 番号付きリスト
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // 段落
    const startI = i;
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,6}\s|```|>|\s*[-*+]\s|\s*\d+\.\s|\s*(?:---+|___+|\*\*\*+)\s*$)/.test(lines[i])
    ) {
      para.push(renderInline(lines[i]));
      i++;
    }
    if (i === startI) {
      // 未対応行でループが停止しないためのフェイルセーフ（1行必ず消費）
      out.push(`<p>${renderInline(lines[i])}</p>`);
      i++;
    } else {
      out.push(`<p>${para.join("<br/>")}</p>`);
    }
  }

  return out.join("\n");
}

export interface JsonCheckResult {
  ok: boolean;
  formatted?: string;
  minified?: string;
  errorMessage?: string;
  errorLine?: number;
  errorCol?: number;
}

/** JSON 構文チェック + 整形 + 圧縮（エラー位置を行・列へ変換） */
export function validateAndFormatJson(text: string, indent = 2): JsonCheckResult {
  try {
    const parsed = JSON.parse(text);
    return {
      ok: true,
      formatted: JSON.stringify(parsed, null, indent),
      minified: JSON.stringify(parsed),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    let errorLine: number | undefined;
    let errorCol: number | undefined;

    // V8 / Edge WebView2 の "at position N" または "line L column C" を解析
    const posMatch = msg.match(/position\s+(\d+)/i);
    const lcMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (lcMatch) {
      errorLine = Number(lcMatch[1]);
      errorCol = Number(lcMatch[2]);
    } else if (posMatch) {
      const pos = Math.min(Number(posMatch[1]), text.length);
      const before = text.slice(0, pos);
      const split = before.split("\n");
      errorLine = split.length;
      errorCol = split[split.length - 1].length + 1;
    }
    return { ok: false, errorMessage: msg, errorLine, errorCol };
  }
}
