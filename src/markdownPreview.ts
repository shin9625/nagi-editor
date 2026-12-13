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

/**
 * 印刷・共有用の単一スタンドアロン HTML ドキュメントを生成する（タイトル・本文ともに XSS 安全）
 */
export function buildStandaloneMarkdownHtml(title: string, md: string): string {
  const safeTitle = esc(title || "Document");
  const bodyHtml = renderMarkdownHtml(md);
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 36px 24px 64px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", sans-serif;
      font-size: 15px;
      line-height: 1.78;
      color: #1f2328;
      background: #ffffff;
    }
    main {
      max-width: 820px;
      margin: 0 auto;
    }
    h1, h2, h3, h4 {
      font-weight: 650;
      line-height: 1.3;
      margin: 1.4em 0 0.55em;
    }
    h1 { font-size: 1.85em; border-bottom: 1px solid #d8dee4; padding-bottom: 0.3em; }
    h2 { font-size: 1.4em; border-bottom: 1px solid #eaeef2; padding-bottom: 0.25em; }
    p { margin: 0.8em 0; }
    ul, ol { margin: 0.8em 0 0.8em 1.5em; }
    li { margin: 0.3em 0; }
    li.yz-md-task { list-style: none; margin-left: -1.1em; }
    code {
      font-family: "Cascadia Code", "BIZ UDGothic", Consolas, monospace;
      font-size: 0.88em;
      padding: 0.15em 0.4em;
      border-radius: 5px;
      background: #f3f4f6;
      border: 1px solid #e5e7eb;
    }
    pre.yz-md-pre {
      margin: 1em 0;
      padding: 14px 16px;
      border-radius: 8px;
      background: #f6f8fa;
      border: 1px solid #d8dee4;
      overflow-x: auto;
    }
    pre.yz-md-pre code { padding: 0; border: none; background: transparent; }
    blockquote {
      margin: 1em 0;
      padding: 8px 14px;
      border-left: 3px solid #3b6ea5;
      background: #f3f7fb;
      color: #4b5563;
      border-radius: 0 6px 6px 0;
    }
    hr { border: none; border-top: 1px solid #d8dee4; margin: 1.5em 0; }
    a { color: #0969da; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .yz-md-table {
      width: 100%;
      border-collapse: collapse;
      margin: 1em 0;
      font-size: 0.92em;
    }
    .yz-md-table th, .yz-md-table td {
      border: 1px solid #d8dee4;
      padding: 7px 11px;
      text-align: left;
    }
    .yz-md-table th { background: #f6f8fa; font-weight: 600; }
    @media print {
      body { padding: 0; color: #000; background: #fff; }
      main { max-width: none; }
      pre.yz-md-pre, blockquote { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main>
${bodyHtml}
  </main>
</body>
</html>`;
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
