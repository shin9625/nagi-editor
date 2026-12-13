use crate::encoding::{decode_bytes, detect_encoding, encode_text, detect_line_ending, is_likely_binary, to_internal_lf};
use ignore::WalkBuilder;
use rayon::prelude::*;
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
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
    #[serde(default)]
    pub exclude_paths: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepReplaceResponse {
    pub modified_files: usize,
    pub total_replacements: usize,
    pub elapsed_ms: u128,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepReplacePreviewLine {
    pub line: usize,
    pub before: String,
    pub after: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepReplacePreviewFile {
    pub path: String,
    pub file_name: String,
    pub encoding: String,
    pub replacement_count: usize,
    pub samples: Vec<GrepReplacePreviewLine>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepReplacePreviewResponse {
    pub files: Vec<GrepReplacePreviewFile>,
    pub total_files: usize,
    pub total_replacements: usize,
    pub truncated: bool,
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
    let (re, files) = prepare_replace_context(req)?;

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
        let replaced = replace_text_with_regex(&re, &internal, &req.replacement, req.is_regex);
        let encoded = encode_text(&replaced, enc, eol);
        if crate::buffer::write_bytes_safely(path, &encoded).is_ok() {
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

/// フォルダ横断一括置換の事前ドライランプレビュー（ファイル書き込みは一切行わない）
pub fn run_parallel_grep_replace_preview(
    req: &GrepReplaceRequest,
) -> Result<GrepReplacePreviewResponse, String> {
    const MAX_PREVIEW_FILES: usize = 300;
    const MAX_SAMPLES_PER_FILE: usize = 5;
    const MAX_SAMPLE_CHARS: usize = 240;

    let start = Instant::now();
    let (re, files) = prepare_replace_context(req)?;

    let mut preview_files: Vec<GrepReplacePreviewFile> = files
        .par_iter()
        .filter_map(|path| {
            let raw = fs::read(path).ok()?;
            if is_likely_binary(&raw) {
                return None;
            }
            let enc = detect_encoding(&raw);
            let (text, _) = decode_bytes(&raw, enc);
            let internal = to_internal_lf(&text);
            let replacement_count = re.find_iter(&internal).count();
            if replacement_count == 0 {
                return None;
            }

            let mut samples = Vec::new();
            for (idx, line) in internal.lines().enumerate() {
                if samples.len() >= MAX_SAMPLES_PER_FILE {
                    break;
                }
                if re.find(line).is_some() {
                    let after_line =
                        replace_text_with_regex(&re, line, &req.replacement, req.is_regex);
                    samples.push(GrepReplacePreviewLine {
                        line: idx + 1,
                        before: truncate_preview_line(line, MAX_SAMPLE_CHARS),
                        after: truncate_preview_line(&after_line, MAX_SAMPLE_CHARS),
                    });
                }
            }

            // 改行を跨ぐ正規表現マッチ等で1行単位の走査に引っかからなかった場合のフォールバック
            if samples.is_empty() {
                for m in re.find_iter(&internal).take(MAX_SAMPLES_PER_FILE) {
                    let start_line = internal[..m.start()]
                        .bytes()
                        .filter(|&b| b == b'\n')
                        .count()
                        + 1;
                    let matched_slice = m.as_str();
                    let replaced_slice = replace_text_with_regex(
                        &re,
                        matched_slice,
                        &req.replacement,
                        req.is_regex,
                    );
                    samples.push(GrepReplacePreviewLine {
                        line: start_line,
                        before: truncate_preview_line(
                            &matched_slice.replace('\n', " ↵ "),
                            MAX_SAMPLE_CHARS,
                        ),
                        after: truncate_preview_line(
                            &replaced_slice.replace('\n', " ↵ "),
                            MAX_SAMPLE_CHARS,
                        ),
                    });
                }
            }

            let path_str = path.to_string_lossy().into_owned();
            let file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| path_str.clone());

            Some(GrepReplacePreviewFile {
                path: path_str,
                file_name,
                encoding: enc.as_str().to_string(),
                replacement_count,
                samples,
            })
        })
        .collect();

    preview_files.sort_by(|a, b| a.path.cmp(&b.path));
    let total_files = preview_files.len();
    let total_replacements = preview_files.iter().map(|f| f.replacement_count).sum();
    let truncated = preview_files.len() > MAX_PREVIEW_FILES;
    if truncated {
        preview_files.truncate(MAX_PREVIEW_FILES);
    }

    Ok(GrepReplacePreviewResponse {
        files: preview_files,
        total_files,
        total_replacements,
        truncated,
        elapsed_ms: start.elapsed().as_millis(),
    })
}

fn prepare_replace_context(
    req: &GrepReplaceRequest,
) -> Result<(regex::Regex, Vec<PathBuf>), String> {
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
    let mut files = collect_target_files(root, &exts, req.respect_gitignore);

    if let Some(excludes) = req.exclude_paths.as_ref() {
        if !excludes.is_empty() {
            let exclude_set: HashSet<String> = excludes
                .iter()
                .map(|p| normalize_path_for_compare(Path::new(p)))
                .collect();
            files.retain(|path| !exclude_set.contains(&normalize_path_for_compare(path)));
        }
    }

    Ok((re, files))
}

fn replace_text_with_regex(
    re: &regex::Regex,
    text: &str,
    replacement: &str,
    is_regex: bool,
) -> String {
    if is_regex {
        re.replace_all(text, replacement).into_owned()
    } else {
        re.replace_all(text, regex::NoExpand(replacement))
            .into_owned()
    }
}

fn truncate_preview_line(line: &str, max_chars: usize) -> String {
    if line.chars().count() > max_chars {
        let take_len = max_chars.saturating_sub(1);
        format!("{}…", line.chars().take(take_len).collect::<String>())
    } else {
        line.to_string()
    }
}

fn normalize_path_for_compare(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = resolved.to_string_lossy().into_owned();
    #[cfg(target_os = "windows")]
    let cleaned = if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        raw
    };
    #[cfg(not(target_os = "windows"))]
    let cleaned = raw;

    let unified = cleaned.replace('\\', "/");
    #[cfg(target_os = "windows")]
    {
        unified.to_ascii_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        unified
    }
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

    #[test]
    fn grep_replace_preview_does_not_modify_files_and_respects_exclude_paths() {
        let test_dir =
            std::env::temp_dir().join(format!("nagi_grep_preview_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&test_dir);
        fs::create_dir_all(&test_dir).unwrap();

        let a_path = test_dir.join("a.txt");
        let long_prefix = "x".repeat(250);
        let a_content = format!(
            "line1 foo\nline2 foo\nline3 foo\nline4 foo\nline5 foo\nline6 {long_prefix} foo\n"
        );
        fs::write(&a_path, &a_content).unwrap();

        let b_path = test_dir.join("b.txt");
        let b_content = "keep foo untouched\n";
        fs::write(&b_path, b_content).unwrap();

        let c_path = test_dir.join("c.txt");
        fs::write(&c_path, "no match here\n").unwrap();

        let req = GrepReplaceRequest {
            root_dir: test_dir.to_string_lossy().into_owned(),
            pattern: "foo".to_string(),
            replacement: "bar".to_string(),
            is_regex: false,
            case_sensitive: true,
            include_extensions: Some("txt".to_string()),
            respect_gitignore: false,
            exclude_paths: Some(vec![b_path.to_string_lossy().replace('\\', "/")]),
        };

        let preview = run_parallel_grep_replace_preview(&req).unwrap();
        assert_eq!(preview.total_files, 1);
        assert_eq!(preview.total_replacements, 6);
        assert!(!preview.truncated);
        assert_eq!(preview.files.len(), 1);
        assert_eq!(preview.files[0].file_name, "a.txt");
        assert_eq!(preview.files[0].replacement_count, 6);
        // サンプルは最大5件まで
        assert_eq!(preview.files[0].samples.len(), 5);
        assert_eq!(preview.files[0].samples[0].line, 1);
        assert_eq!(preview.files[0].samples[0].before, "line1 foo");
        assert_eq!(preview.files[0].samples[0].after, "line1 bar");

        // プレビューはファイルを一切変更しないこと
        assert_eq!(fs::read_to_string(&a_path).unwrap(), a_content);
        assert_eq!(fs::read_to_string(&b_path).unwrap(), b_content);

        // 240文字切り詰め確認（6行目が対象になるケース）
        let long_req = GrepReplaceRequest {
            pattern: format!("{long_prefix} foo"),
            replacement: "bar".to_string(),
            ..req.clone()
        };
        let long_preview = run_parallel_grep_replace_preview(&long_req).unwrap();
        assert_eq!(long_preview.files[0].samples.len(), 1);
        assert!(long_preview.files[0].samples[0].before.chars().count() <= 240);

        // 実置換でも exclude_paths のファイルはスキップされること
        let replace_res = run_parallel_grep_replace(&req).unwrap();
        assert_eq!(replace_res.modified_files, 1);
        assert_eq!(replace_res.total_replacements, 6);
        assert_eq!(
            fs::read_to_string(&a_path).unwrap(),
            a_content.replace("foo", "bar")
        );
        assert_eq!(fs::read_to_string(&b_path).unwrap(), b_content);

        let _ = fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn grep_replace_preview_supports_multiline_regex_samples() {
        let test_dir = std::env::temp_dir()
            .join(format!("nagi_grep_multiline_preview_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&test_dir);
        fs::create_dir_all(&test_dir).unwrap();

        let target = test_dir.join("multi.txt");
        let original = "header\nfoo\nbar\nfooter\n";
        fs::write(&target, original).unwrap();

        let req = GrepReplaceRequest {
            root_dir: test_dir.to_string_lossy().into_owned(),
            pattern: r"foo\nbar".to_string(),
            replacement: "baz_qux".to_string(),
            is_regex: true,
            case_sensitive: true,
            include_extensions: Some("txt".to_string()),
            respect_gitignore: false,
            exclude_paths: None,
        };

        let preview = run_parallel_grep_replace_preview(&req).unwrap();
        assert_eq!(preview.total_files, 1);
        assert_eq!(preview.total_replacements, 1);
        assert_eq!(preview.files[0].samples.len(), 1);
        assert_eq!(preview.files[0].samples[0].line, 2);
        assert!(preview.files[0].samples[0].before.contains("foo"));
        assert!(preview.files[0].samples[0].before.contains("bar"));
        assert_eq!(preview.files[0].samples[0].after, "baz_qux");

        // 実置換も安全に完了し、一時ファイル・バックアップが残らないこと
        let replaced = run_parallel_grep_replace(&req).unwrap();
        assert_eq!(replaced.modified_files, 1);
        assert_eq!(fs::read_to_string(&target).unwrap(), "header\nbaz_qux\nfooter\n");

        let leftovers: Vec<String> = fs::read_dir(&test_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(leftovers, vec!["multi.txt".to_string()]);

        let _ = fs::remove_dir_all(&test_dir);
    }
}
