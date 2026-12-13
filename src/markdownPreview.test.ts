import { describe, it, expect } from "vitest";
import {
  buildStandaloneMarkdownHtml,
  renderMarkdownHtml,
  validateAndFormatJson,
} from "./markdownPreview";

describe("markdownPreview", () => {
  it("見出し記号とスペースのみの入力（# や ## ）で無限ループせず正常終了する", () => {
    const html1 = renderMarkdownHtml("# ");
    expect(html1).toContain("<h1>");

    const html2 = renderMarkdownHtml("## \n本文テキスト\n###   ");
    expect(html2).toContain("<h2>");
    expect(html2).toContain("本文テキスト");
    expect(html2).toContain("<h3>");
  });

  it("見出し・装飾・コードブロック・引用・テーブル・タスクリストを変換する", () => {
    const md = [
      "# タイトル",
      "",
      "**太字** と *斜体* と ~~取消~~ と `code`",
      "",
      "> 引用行",
      "",
      "- [x] 完了タスク",
      "- [ ] 未完了タスク",
      "",
      "| 列A | 列B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "```ts",
      "const x = 1 < 2;",
      "```",
    ].join("\n");

    const html = renderMarkdownHtml(md);
    expect(html).toContain("<h1>タイトル</h1>");
    expect(html).toContain("<strong>太字</strong>");
    expect(html).toContain("<em>斜体</em>");
    expect(html).toContain("<del>取消</del>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<blockquote>引用行</blockquote>");
    expect(html).toContain('type="checkbox" disabled checked');
    expect(html).toContain('type="checkbox" disabled ');
    expect(html).toContain('<table class="yz-md-table">');
    expect(html).toContain('<pre class="yz-md-pre"><code data-lang="ts">const x = 1 &lt; 2;</code></pre>');
  });

  it("段落直後に空行なしで --- を書いても水平線 <hr /> として分離される", () => {
    const html = renderMarkdownHtml("前の段落\n---\n次の段落");
    expect(html).toContain("<p>前の段落</p>");
    expect(html).toContain("<hr />");
    expect(html).toContain("<p>次の段落</p>");
  });

  it("XSS を含む HTML タグや危険なスキームをエスケープ・無害化する", () => {
    const html = renderMarkdownHtml('<script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.com)');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('<a href="https://example.com"');
  });

  it("validateAndFormatJson が整形・圧縮・構文エラー位置を返す", () => {
    const ok = validateAndFormatJson('{"b":2,"a":1}', 2);
    expect(ok.ok).toBe(true);
    expect(ok.minified).toBe('{"b":2,"a":1}');
    expect(ok.formatted).toContain("\n");

    const bad = validateAndFormatJson('{\n  "a": \n}');
    expect(bad.ok).toBe(false);
    expect(bad.errorMessage).toBeTruthy();
  });

  it("buildStandaloneMarkdownHtml が単一 HTML を生成しタイトルの XSS をエスケープする", () => {
    const html = buildStandaloneMarkdownHtml('<script>x</script>設計書', "# 見出し\n\n本文です。");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<title>&lt;script&gt;x&lt;/script&gt;設計書</title>");
    expect(html).toContain("<h1>見出し</h1>");
    expect(html).toContain("<p>本文です。</p>");
    expect(html).toContain("@media print");
  });
});
