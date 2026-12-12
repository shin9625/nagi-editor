use crate::encoding::{decode_bytes, detect_encoding, encode_text, detect_line_ending, is_likely_binary, to_internal_lf};
use ignore::WalkBuilder;
use rayon::prelude::*;
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepRequest {
    pub root_dir: String,
    pub pattern: String,
    pub is_regex: bool,
    pub case_sensitive: bool,
    pub include_extensions: Option<String>, // 例: "rs,ts,md"
    pub respect_gitignore: bool,
    pub max_results: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepHit {
    pub path: String,
    pub file_name: String,
    pub line: usize, // 1-based
    pub col: usize,  // 1-based
    pub match_len: usize,
    pub line_text: String,
    pub encoding: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepResponse {
    pub hits: Vec<GrepHit>,
    pub scanned_files: usize,
    pub matched_files: usize,
    pub truncated: bool,
    pub elapsed_ms: u128,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepReplaceRequest {
    pub root_dir: String,
    pub pattern: String,
    pub replacement: String,
    pub is_regex: bool,
    pub case_sensitive: bool,
    pub include_extensions: Option<String>,
    pub respect_gitignore: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepReplaceResponse {
    pub modified_files: usize,
    pub total_replacements: usize,
    pub elapsed_ms: u128,
}

/// ripgrep 級の超高速並列 Grep（Shift_JIS / EUC-JP / UTF-8 自動判別対応）
pub fn run_parallel_grep(req: &GrepRequest) -> Result<GrepResponse, String> {
    let start = Instant::now();
    if req.pattern.is_empty() {
        return Err("検索文字列を入力してください".to_string());
    }
    let root = Path::new(&req.root_dir);
    if !root.exists() || !root.is_dir() {
        return Err(format!("対象ディレクトリが存在しません: {}", req.root_dir));
    }

    let regex_pattern = if req.is_regex {
        req.pattern.clone()
    } else {
        regex::escape(&req.pattern)
    };
    let re = RegexBuilder::new(&regex_pattern)
        .case_insensitive(!req.case_sensitive)
        .multi_line(true)
        .size_limit(10 * 1024 * 1024)
        .dfa_size_limit(10 * 1024 * 1024)
        .build()
        .map_err(|e| format!("正規表現が不正です: {e}"))?;

    let exts = parse_extensions(req.include_extensions.as_deref());
    let files = collect_target_files(root, &exts, req.respect_gitignore);
    let scanned_files = files.len();
    let max_results = req.max_results.unwrap_or(5000);
    let hit_counter = AtomicUsize::new(0);
    let matched_files_counter = AtomicUsize::new(0);

    // rayon によるマルチコア並列検索
    let mut nested_hits: Vec<Vec<GrepHit>> = files
        .par_iter()
        .filter_map(|path| {
            if hit_counter.load(Ordering::Relaxed) >= max_results {
                return None;
            }
            let raw = fs::read(path).ok()?;
            if is_likely_binary(&raw) {
                return None;
            }
            let enc = detect_encoding(&raw);
            let (text, _) = decode_bytes(&raw, enc);
            let internal = to_internal_lf(&text);

            let path_str = path.to_string_lossy().into_owned();
            let file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| path_str.clone());

            let mut file_hits = Vec::new();
            for (idx, line) in internal.lines().enumerate() {
                if let Some(m) = re.find(line) {
                    let prev = hit_counter.fetch_add(1, Ordering::Relaxed);
                    if prev >= max_results {
                        break;
                    }
                    let col = line[..m.start()].chars().count() + 1;
                    let match_len = m.as_str().chars().count();
                    let preview = if line.chars().count() > 260 {
                        line.chars().take(260).collect::<String>() + "…"
                    } else {
                        line.to_string()
                    };
                    file_hits.push(GrepHit {
                        path: path_str.clone(),
                        file_name: file_name.clone(),
                        line: idx + 1,
                        col,
                        match_len,
                        line_text: preview,
                        encoding: enc.as_str().to_string(),
                    });
                }
            }

            if file_hits.is_empty() {
                None
            } else {
                matched_files_counter.fetch_add(1, Ordering::Relaxed);
                Some(file_hits)
            }
        })
        .collect();

    let mut hits: Vec<GrepHit> = nested_hits.drain(..).flatten().collect();
    hits.sort_by(|a, b| a.path.cmp(&b.path).then(a.line.cmp(&b.line)));
    let truncated = hits.len() >= max_results;
    if hits.len() > max_results {
        hits.truncate(max_results);
    }

    Ok(GrepResponse {
        hits,
        scanned_files,
        matched_files: matched_files_counter.load(Ordering::Relaxed),
        truncated,
        elapsed_ms: start.elapsed().as_millis(),
    })
}

/// フォルダ横断一括置換（元の文字コード・改行コードを保持したまま置換！）
pub fn run_parallel_grep_replace(req: &GrepReplaceRequest) -> Result<GrepReplaceResponse, String> {
    let start = Instant::now();
    if req.pattern.is_empty() {
        return Err("検索文字列を入力してください".to_string());
    }
    let root = Path::new(&req.root_dir);
    if !root.exists() || !root.is_dir() {
        return Err(format!("対象ディレクトリが存在しません: {}", req.root_dir));
    }

    let regex_pattern = if req.is_regex {
        req.pattern.clone()
    } else {
        regex::escape(&req.pattern)
    };
    let re = RegexBuilder::new(&regex_pattern)
        .case_insensitive(!req.case_sensitive)
        .multi_line(true)
        .size_limit(10 * 1024 * 1024)
        .dfa_size_limit(10 * 1024 * 1024)
        .build()
        .map_err(|e| format!("正規表現が不正です: {e}"))?;

    let exts = parse_extensions(req.include_extensions.as_deref());
    let files = collect_target_files(root, &exts, req.respect_gitignore);

    let modified_files = AtomicUsize::new(0);
    let total_replacements = AtomicUsize::new(0);

    files.par_iter().for_each(|path| {
        let Ok(raw) = fs::read(path) else { return };
        if is_likely_binary(&raw) {
            return;
        }
        let enc = detect_encoding(&raw);
        let (text, _) = decode_bytes(&raw, enc);
        let eol = detect_line_ending(&text);
        // CRLF 環境でも $ が \r の前（行末）に正しくマッチするよう LF 正規化してから置換
        let internal = to_internal_lf(&text);
        let count = re.find_iter(&internal).count();
        if count == 0 {
            return;
        }
        let replaced = if req.is_regex {
            re.replace_all(&internal, req.replacement.as_str()).into_owned()
        } else {
            re.replace_all(&internal, regex::NoExpand(&req.replacement))
                .into_owned()
        };
        let encoded = encode_text(&replaced, enc, eol);
        if fs::write(path, encoded).is_ok() {
            modified_files.fetch_add(1, Ordering::Relaxed);
            total_replacements.fetch_add(count, Ordering::Relaxed);
        }
    });

    Ok(GrepReplaceResponse {
        modified_files: modified_files.load(Ordering::Relaxed),
        total_replacements: total_replacements.load(Ordering::Relaxed),
        elapsed_ms: start.elapsed().as_millis(),
    })
}

fn parse_extensions(ext_str: Option<&str>) -> Vec<String> {
    match ext_str {
        Some(s) if !s.trim().is_empty() => s
            .split([',', ';', ' '])
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| !e.is_empty() && e != "*")
            .collect(),
        _ => Vec::new(),
    }
}

fn collect_target_files(root: &Path, exts: &[String], respect_gitignore: bool) -> Vec<PathBuf> {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(respect_gitignore)
        .git_global(respect_gitignore)
        .git_exclude(respect_gitignore)
        .max_filesize(Some(50 * 1024 * 1024)); // 50MB超の超巨大ファイルはGrep対象から保護

    builder
        .build()
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter(|entry| {
            // .git フォルダ自体は常に除外
            !entry
                .path()
                .components()
                .any(|c| c.as_os_str() == ".git" || c.as_os_str() == "node_modules")
        })
        .filter(|entry| {
            if exts.is_empty() {
                return true;
            }
            entry
                .path()
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| exts.iter().any(|allowed| allowed == &e.to_ascii_lowercase()))
                .unwrap_or(false)
        })
        .map(|entry| entry.into_path())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multiline_anchors_work_in_regex_replace() {
        let re = RegexBuilder::new("^")
            .multi_line(true)
            .build()
            .unwrap();
        let src = to_internal_lf("alpha\r\nbeta\r\ngamma");
        let out = re.replace_all(&src, "> ").into_owned();
        assert_eq!(out, "> alpha\n> beta\n> gamma");

        let re_end = RegexBuilder::new("$")
            .multi_line(true)
            .build()
            .unwrap();
        let out_end = re_end.replace_all(&src, ";").into_owned();
        assert_eq!(out_end, "alpha;\nbeta;\ngamma;");
    }

    #[test]
    fn parallel_grep_handles_cr_only_and_shift_jis_and_max_results() {
        let test_dir = std::env::temp_dir().join(format!("nagi_grep_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&test_dir);
        fs::create_dir_all(&test_dir).unwrap();

        // CR のみのファイルでも 1, 2, 3 行目として正確に検出されること
        let cr_path = test_dir.join("mac_cr.txt");
        fs::write(&cr_path, b"first hit\rsecond line\rthird hit").unwrap();

        // Shift_JIS ファイルが自動判別でヒットすること
        let sjis_path = test_dir.join("sjis_note.txt");
        let sjis_bytes = encode_text("テスト hit 日本語\n2行目 hit", crate::encoding::TextEncoding::ShiftJis, crate::encoding::LineEnding::Lf);
        fs::write(&sjis_path, sjis_bytes).unwrap();

        let res_cr = run_parallel_grep(&GrepRequest {
            root_dir: test_dir.to_string_lossy().into_owned(),
            pattern: "hit".to_string(),
            is_regex: false,
            case_sensitive: true,
            include_extensions: Some("txt".to_string()),
            respect_gitignore: false,
            max_results: Some(100),
        })
        .unwrap();

        let cr_hits: Vec<usize> = res_cr
            .hits
            .iter()
            .filter(|h| h.file_name == "mac_cr.txt")
            .map(|h| h.line)
            .collect();
        assert_eq!(cr_hits, vec![1, 3]);

        let sjis_hits: Vec<&GrepHit> = res_cr
            .hits
            .iter()
            .filter(|h| h.file_name == "sjis_note.txt")
            .collect();
        assert_eq!(sjis_hits.len(), 2);
        assert_eq!(sjis_hits[0].encoding, "Shift_JIS");

        // max_results 上限を超過しないこと
        let res_limited = run_parallel_grep(&GrepRequest {
            root_dir: test_dir.to_string_lossy().into_owned(),
            pattern: "hit".to_string(),
            is_regex: false,
            case_sensitive: true,
            include_extensions: None,
            respect_gitignore: false,
            max_results: Some(2),
        })
        .unwrap();
        assert_eq!(res_limited.hits.len(), 2);
        assert!(res_limited.truncated);

        let _ = fs::remove_dir_all(&test_dir);
    }
}
