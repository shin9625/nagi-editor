use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineItem {
    pub kind: String,  // "heading" | "function" | "class" | "struct" | "section" | "key"
    pub label: String,
    pub line: usize,   // 1-based
    pub level: usize,  // インデント・階層レベル (1..6)
}

/// 言語・拡張子に応じて高速にアウトライン項目を抽出
pub fn parse_outline(text: &str, language: &str) -> Vec<OutlineItem> {
    match language.to_ascii_lowercase().as_str() {
        "markdown" | "md" => parse_markdown(text),
        "rust" | "rs" => parse_rust(text),
        "typescript" | "ts" | "tsx" | "javascript" | "js" | "jsx" => parse_js_ts(text),
        "python" | "py" => parse_python(text),
        "json" => parse_json(text),
        "toml" | "ini" => parse_ini_toml(text),
        "css" | "scss" => parse_css(text),
        "html" | "xml" => parse_html(text),
        "sql" => parse_sql(text),
        _ => parse_generic(text),
    }
}

fn parse_markdown(text: &str) -> Vec<OutlineItem> {
    let mut items = Vec::new();
    let mut in_code_fence = false;
    for (idx, line) in text.lines().enumerate() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_code_fence = !in_code_fence;
            continue;
        }
        if in_code_fence {
            continue;
        }
        if trimmed.starts_with('#') {
            let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
            if hashes >= 1 && hashes <= 6 {
                let rest = trimmed[hashes..].trim();
                if !rest.is_empty() {
                    items.push(OutlineItem {
                        kind: "heading".into(),
                        label: rest.to_string(),
                        line: idx + 1,
                        level: hashes,
                    });
                }
            }
        }
    }
    items
}

fn parse_rust(text: &str) -> Vec<OutlineItem> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(fn|struct|enum|trait|impl|mod)\s+([A-Za-z0-9_<>:]+)")
            .unwrap()
    });
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if let Some(caps) = re.captures(line) {
            let kw = &caps[1];
            let name = &caps[2];
            let indent = line.len() - line.trim_start().len();
            let kind = match kw {
                "fn" => "function",
                "struct" | "enum" => "struct",
                "trait" | "impl" => "class",
                _ => "section",
            };
            items.push(OutlineItem {
                kind: kind.into(),
                label: format!("{kw} {name}"),
                line: idx + 1,
                level: if indent >= 4 { 2 } else { 1 },
            });
        }
    }
    items
}

fn parse_js_ts(text: &str) -> Vec<OutlineItem> {
    static RE_DECL: OnceLock<Regex> = OnceLock::new();
    static RE_ARROW: OnceLock<Regex> = OnceLock::new();
    let re_decl = RE_DECL.get_or_init(|| {
        Regex::new(r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(function|class|interface|type|enum)\s+([A-Za-z0-9_$]+)")
            .unwrap()
    });
    let re_arrow = RE_ARROW.get_or_init(|| {
        Regex::new(r"^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>")
            .unwrap()
    });

    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if let Some(caps) = re_decl.captures(line) {
            let kw = &caps[1];
            let name = &caps[2];
            let kind = match kw {
                "function" => "function",
                "class" => "class",
                "interface" | "type" | "enum" => "struct",
                _ => "section",
            };
            items.push(OutlineItem {
                kind: kind.into(),
                label: format!("{kw} {name}"),
                line: idx + 1,
                level: 1,
            });
        } else if let Some(caps) = re_arrow.captures(line) {
            items.push(OutlineItem {
                kind: "function".into(),
                label: format!("fn {}", &caps[1]),
                line: idx + 1,
                level: 1,
            });
        }
    }
    items
}

fn parse_python(text: &str) -> Vec<OutlineItem> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z0-9_]+)").unwrap()
    });
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if let Some(caps) = re.captures(line) {
            let indent = caps[1].len();
            let kw = &caps[2];
            let name = &caps[3];
            items.push(OutlineItem {
                kind: if kw == "class" { "class" } else { "function" }.into(),
                label: format!("{kw} {name}"),
                line: idx + 1,
                level: (indent / 4) + 1,
            });
        }
    }
    items
}

fn parse_json(text: &str) -> Vec<OutlineItem> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r#"^(\s*)"([^"]+)"\s*:\s*[\{\[]"#).unwrap());
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if let Some(caps) = re.captures(line) {
            let level = (caps[1].len() / 2).clamp(1, 5);
            items.push(OutlineItem {
                kind: "key".into(),
                label: caps[2].to_string(),
                line: idx + 1,
                level,
            });
        }
    }
    items
}

fn parse_ini_toml(text: &str) -> Vec<OutlineItem> {
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        let t = line.trim();
        if t.starts_with('[') && t.ends_with(']') && t.len() > 2 {
            let level = if t.starts_with("[[") { 2 } else { 1 };
            items.push(OutlineItem {
                kind: "section".into(),
                label: t.to_string(),
                line: idx + 1,
                level,
            });
        }
    }
    items
}

fn parse_css(text: &str) -> Vec<OutlineItem> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^\s*([.#@][A-Za-z0-9_\-:.\s()]+)\{").unwrap());
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if let Some(caps) = re.captures(line) {
            let label = caps[1].trim();
            if !label.is_empty() {
                items.push(OutlineItem {
                    kind: "section".into(),
                    label: label.to_string(),
                    line: idx + 1,
                    level: if label.starts_with('@') { 1 } else { 2 },
                });
            }
        }
    }
    items
}

fn parse_html(text: &str) -> Vec<OutlineItem> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)<(h[1-6]|header|nav|main|section|article|footer)\b[^>]*>([^<]*)").unwrap()
    });
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if let Some(caps) = re.captures(line) {
            let tag = caps[1].to_ascii_lowercase();
            let text_content = caps[2].trim();
            let label = if text_content.is_empty() {
                format!("<{tag}>")
            } else {
                format!("<{tag}> {text_content}")
            };
            let level = if tag.starts_with('h') {
                tag[1..].parse::<usize>().unwrap_or(1)
            } else {
                1
            };
            items.push(OutlineItem {
                kind: "heading".into(),
                label,
                line: idx + 1,
                level,
            });
        }
    }
    items
}

fn parse_sql(text: &str) -> Vec<OutlineItem> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r#"(?i)^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(TABLE|VIEW|INDEX|FUNCTION|PROCEDURE)\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_."`]+)"#)
            .unwrap()
    });
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if let Some(caps) = re.captures(line) {
            items.push(OutlineItem {
                kind: "struct".into(),
                label: format!("{} {}", caps[1].to_ascii_uppercase(), &caps[2]),
                line: idx + 1,
                level: 1,
            });
        }
    }
    items
}

fn parse_generic(text: &str) -> Vec<OutlineItem> {
    let mut items = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        let t = line.trim();
        if t.starts_with("■")
            || t.starts_with("●")
            || t.starts_with("◆")
            || t.starts_with("【")
            || t.starts_with('#')
            || (t.starts_with('[') && t.ends_with(']') && t.len() <= 60)
        {
            items.push(OutlineItem {
                kind: "heading".into(),
                label: t.chars().take(80).collect(),
                line: idx + 1,
                level: 1,
            });
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outline_extracts_markdown_and_rust_and_sql() {
        let md = "# タイトル\n本文\n## セクション\n```md\n# コード内は無視\n```\n";
        let md_items = parse_outline(md, "markdown");
        assert_eq!(md_items.len(), 2);
        assert_eq!(md_items[0].label, "タイトル");
        assert_eq!(md_items[1].level, 2);

        let rs = "pub struct Editor {}\npub fn open_file() {}\n";
        let rs_items = parse_outline(rs, "rust");
        assert_eq!(rs_items.len(), 2);

        let sql = "CREATE TABLE IF NOT EXISTS users (id INT);\n";
        let sql_items = parse_outline(sql, "sql");
        assert_eq!(sql_items.len(), 1);
        assert!(sql_items[0].label.contains("users"));
    }
}
