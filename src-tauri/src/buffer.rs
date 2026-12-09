use crate::encoding::{
    decode_bytes, detect_encoding, detect_line_ending, encode_text, to_internal_lf, LineEnding,
    TextEncoding,
};
use memmap2::Mmap;
use regex::RegexBuilder;
use ropey::Rope;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

/// 巨大ファイルモードへ自動切替する閾値（2MB）
/// これを超えるファイルは Rope 仮想ビューポート経由で描画し、フロントエンドのメモリ消費を極小化する
pub const LARGE_FILE_THRESHOLD_BYTES: u64 = 2 * 1024 * 1024;
/// 単一ファイル読み込みの安全上限（1GB・メモリ枯渇防御）
pub const MAX_OPEN_FILE_BYTES: u64 = 1024 * 1024 * 1024;

static NEXT_BUFFER_ID: AtomicU64 = AtomicU64::new(1);

/// メモリ上で管理される1ドキュメントバッファ
#[allow(dead_code)]
pub struct DocumentBuffer {
    pub id: String,
    pub path: Option<PathBuf>,
    pub rope: Rope,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    pub original_size_bytes: u64,
    pub is_large_file: bool,
    pub had_decode_errors: bool,
}

/// フロントエンドへ返すファイルオープン結果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileResult {
    pub buffer_id: String,
    pub path: String,
    pub file_name: String,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    pub total_lines: usize,
    pub total_chars: usize,
    pub size_bytes: u64,
    pub is_large_file: bool,
    pub had_decode_errors: bool,
    /// 通常ファイルの場合のみ全文を返す。巨大ファイルの場合は None（get_lines で仮想取得）
    pub content: Option<String>,
    /// 巨大ファイルの場合に初回表示する先頭行
    pub initial_lines: Option<Vec<String>>,
}

/// バッファ内検索のヒット結果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferSearchMatch {
    pub line: usize, // 1-based
    pub col: usize,  // 1-based char index
    pub length: usize,
    pub line_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferSearchResult {
    pub matches: Vec<BufferSearchMatch>,
    pub total_matches: usize,
    pub truncated: bool,
    pub elapsed_ms: u128,
}

/// バッファ統計情報
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferStats {
    pub total_lines: usize,
    pub total_chars: usize,
    pub total_bytes: usize,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    pub is_large_file: bool,
}

pub struct BufferManager {
    buffers: Mutex<HashMap<String, DocumentBuffer>>,
}

impl Default for BufferManager {
    fn default() -> Self {
        Self {
            buffers: Mutex::new(HashMap::new()),
        }
    }
}

impl BufferManager {
    pub fn open_file(
        &self,
        path_str: &str,
        forced_encoding: Option<TextEncoding>,
    ) -> Result<OpenFileResult, String> {
        let path = PathBuf::from(path_str);
        let metadata =
            fs::metadata(&path).map_err(|e| format!("ファイル情報の取得に失敗しました: {e}"))?;
        let size_bytes = metadata.len();
        if size_bytes > MAX_OPEN_FILE_BYTES {
            return Err(format!(
                "ファイルサイズが上限（1GB）を超えています（{} MB）",
                size_bytes / (1024 * 1024)
            ));
        }

        // 大容量ファイルは mmap で高速読み込み、小容量ファイルは通常読み込み
        let raw_bytes: Vec<u8> = if size_bytes > LARGE_FILE_THRESHOLD_BYTES {
            let file = File::open(&path)
                .map_err(|e| format!("ファイルを開けませんでした: {e}"))?;
            // SAFETY: 読み込み専用マッピング。読み込み直後にデコードして完了させる。
            let mmap = unsafe {
                Mmap::map(&file)
                    .map_err(|e| format!("メモリマップの生成に失敗しました: {e}"))?
            };
            mmap.to_vec()
        } else {
            fs::read(&path).map_err(|e| format!("ファイルの読み込みに失敗しました: {e}"))?
        };

        let encoding = forced_encoding.unwrap_or_else(|| detect_encoding(&raw_bytes));
        let (decoded, had_decode_errors) = decode_bytes(&raw_bytes, encoding);
        let line_ending = detect_line_ending(&decoded);
        let internal_text = to_internal_lf(&decoded);

        let rope = Rope::from_str(&internal_text);
        let total_lines = rope.len_lines().max(1);
        let total_chars = rope.len_chars();
        let is_large_file = size_bytes > LARGE_FILE_THRESHOLD_BYTES;

        let id = format!("buf-{}", NEXT_BUFFER_ID.fetch_add(1, Ordering::Relaxed));
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path_str.to_string());

        let (content, initial_lines) = if is_large_file {
            let lines = extract_lines(&rope, 0, 120);
            (None, Some(lines))
        } else {
            (Some(internal_text), None)
        };

        let buffer = DocumentBuffer {
            id: id.clone(),
            path: Some(path),
            rope,
            encoding,
            line_ending,
            original_size_bytes: size_bytes,
            is_large_file,
            had_decode_errors,
        };

        self.buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?
            .insert(id.clone(), buffer);

        Ok(OpenFileResult {
            buffer_id: id,
            path: path_str.to_string(),
            file_name,
            encoding,
            line_ending,
            total_lines,
            total_chars,
            size_bytes,
            is_large_file,
            had_decode_errors,
            content,
            initial_lines,
        })
    }

    pub fn create_empty_buffer(&self) -> Result<String, String> {
        let id = format!("buf-{}", NEXT_BUFFER_ID.fetch_add(1, Ordering::Relaxed));
        #[cfg(target_os = "windows")]
        let default_eol = LineEnding::Crlf;
        #[cfg(not(target_os = "windows"))]
        let default_eol = LineEnding::Lf;

        let buffer = DocumentBuffer {
            id: id.clone(),
            path: None,
            rope: Rope::new(),
            encoding: TextEncoding::Utf8,
            line_ending: default_eol,
            original_size_bytes: 0,
            is_large_file: false,
            had_decode_errors: false,
        };

        self.buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?
            .insert(id.clone(), buffer);
        Ok(id)
    }

    pub fn close_buffer(&self, buffer_id: &str) -> Result<(), String> {
        self.buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?
            .remove(buffer_id);
        Ok(())
    }

    /// 巨大ファイル仮想ビューポート用: 指定行範囲 (0-based) を高速取得
    pub fn get_lines(
        &self,
        buffer_id: &str,
        start_line: usize,
        count: usize,
    ) -> Result<Vec<String>, String> {
        let guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;
        Ok(extract_lines(&buf.rope, start_line, count))
    }

    /// 巨大ファイルモードで1行を編集
    pub fn update_line(
        &self,
        buffer_id: &str,
        line_idx: usize,
        new_text: &str,
    ) -> Result<BufferStats, String> {
        let mut guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get_mut(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;

        let total_lines = buf.rope.len_lines();
        if line_idx >= total_lines {
            return Err(format!("行番号が範囲外です: {line_idx}"));
        }

        let start_char = buf.rope.line_to_char(line_idx);
        let line_slice = buf.rope.line(line_idx);
        let has_newline = line_slice.len_chars() > 0
            && line_slice.char(line_slice.len_chars() - 1) == '\n';
        let end_char = start_char + line_slice.len_chars() - if has_newline { 1 } else { 0 };

        buf.rope.remove(start_char..end_char);
        buf.rope.insert(start_char, new_text);

        Ok(BufferStats {
            total_lines: buf.rope.len_lines().max(1),
            total_chars: buf.rope.len_chars(),
            total_bytes: buf.rope.len_bytes(),
            encoding: buf.encoding,
            line_ending: buf.line_ending,
            is_large_file: buf.is_large_file,
        })
    }

    /// 通常ファイル用: フロントエンドの編集内容を Rust Rope へ同期
    pub fn sync_content(&self, buffer_id: &str, content: &str) -> Result<BufferStats, String> {
        let mut guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get_mut(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;

        let internal = to_internal_lf(content);
        buf.rope = Rope::from_str(&internal);

        Ok(BufferStats {
            total_lines: buf.rope.len_lines().max(1),
            total_chars: buf.rope.len_chars(),
            total_bytes: buf.rope.len_bytes(),
            encoding: buf.encoding,
            line_ending: buf.line_ending,
            is_large_file: buf.is_large_file,
        })
    }

    /// ファイルを指定エンコーディング・改行コードで保存
    pub fn save_file(
        &self,
        buffer_id: &str,
        path_str: &str,
        content_override: Option<&str>,
        encoding: TextEncoding,
        line_ending: LineEnding,
    ) -> Result<u64, String> {
        let mut guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get_mut(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;

        if let Some(content) = content_override {
            let internal = to_internal_lf(content);
            buf.rope = Rope::from_str(&internal);
        }

        let full_text = buf.rope.to_string();
        let encoded_bytes = encode_text(&full_text, encoding, line_ending);

        let path = PathBuf::from(path_str);
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("保存先ディレクトリの作成に失敗しました: {e}"))?;
            }
        }

        let mut file =
            File::create(&path).map_err(|e| format!("保存用ファイルの作成に失敗しました: {e}"))?;
        file.write_all(&encoded_bytes)
            .map_err(|e| format!("ファイルの書き込みに失敗しました: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("ファイルのフラッシュに失敗しました: {e}"))?;

        let written = encoded_bytes.len() as u64;
        buf.path = Some(path);
        buf.encoding = encoding;
        buf.line_ending = line_ending;
        buf.original_size_bytes = written;

        Ok(written)
    }

    /// 巨大ファイルも含め、バッファ全体を高速検索する
    pub fn search_in_buffer(
        &self,
        buffer_id: &str,
        query: &str,
        is_regex: bool,
        case_sensitive: bool,
        max_results: usize,
    ) -> Result<BufferSearchResult, String> {
        let start = std::time::Instant::now();
        if query.is_empty() {
            return Ok(BufferSearchResult {
                matches: Vec::new(),
                total_matches: 0,
                truncated: false,
                elapsed_ms: 0,
            });
        }

        let pattern = if is_regex {
            query.to_string()
        } else {
            regex::escape(query)
        };
        let re = RegexBuilder::new(&pattern)
            .case_insensitive(!case_sensitive)
            .multi_line(true)
            .size_limit(10 * 1024 * 1024)
            .dfa_size_limit(10 * 1024 * 1024)
            .build()
            .map_err(|e| format!("正規表現エラー: {e}"))?;

        let guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;

        let mut matches = Vec::new();
        let mut total_matches = 0usize;
        let mut truncated = false;

        for (idx, line) in buf.rope.lines().enumerate() {
            let line_str = line.to_string();
            let trimmed = line_str.trim_end_matches('\n');
            for m in re.find_iter(trimmed) {
                total_matches += 1;
                if matches.len() < max_results {
                    let col = trimmed[..m.start()].chars().count() + 1;
                    let length = m.as_str().chars().count();
                    let preview = if trimmed.chars().count() > 240 {
                        trimmed.chars().take(240).collect::<String>() + "…"
                    } else {
                        trimmed.to_string()
                    };
                    matches.push(BufferSearchMatch {
                        line: idx + 1,
                        col,
                        length,
                        line_text: preview,
                    });
                } else {
                    truncated = true;
                }
            }
        }

        Ok(BufferSearchResult {
            matches,
            total_matches,
            truncated,
            elapsed_ms: start.elapsed().as_millis(),
        })
    }

    /// ディスク上の元ファイル内容を取得（未保存変更との Diff 比較用）
    pub fn read_disk_text(&self, buffer_id: &str) -> Result<String, String> {
        let guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;

        let path = buf
            .path
            .as_ref()
            .ok_or_else(|| "このタブはまだファイルに保存されていません".to_string())?;
        let raw = fs::read(path).map_err(|e| format!("ディスク上のファイル読込に失敗: {e}"))?;
        let (decoded, _) = decode_bytes(&raw, buf.encoding);
        Ok(to_internal_lf(&decoded))
    }

    /// バッファの全文を取得（Diff やアウトライン解析用）
    pub fn get_full_text(&self, buffer_id: &str) -> Result<String, String> {
        let guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;
        Ok(buf.rope.to_string())
    }
}

fn extract_lines(rope: &Rope, start_line: usize, count: usize) -> Vec<String> {
    let total = rope.len_lines();
    if start_line >= total {
        return Vec::new();
    }
    let end = (start_line + count).min(total);
    let mut lines = Vec::with_capacity(end - start_line);
    for i in start_line..end {
        let s = rope.line(i).to_string();
        lines.push(s.trim_end_matches('\n').to_string());
    }
    lines
}
