use crate::encoding::{
    decode_bytes, detect_encoding, detect_line_ending, encode_fragment_no_bom, encode_text,
    to_internal_lf, LineEnding, TextEncoding,
};
use memmap2::Mmap;
use rayon::prelude::*;
use regex::RegexBuilder;
use ropey::Rope;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

/// ゼロコピー mmap 仮想モードへ自動切替する閾値（2MB）
pub const LARGE_FILE_THRESHOLD_BYTES: u64 = 2 * 1024 * 1024;
/// スパース行索引のストライド（1,024行ごとに行頭オフセットを記録）
const SPARSE_STRIDE: usize = 1024;
/// 並列スキャン・検索時のチャンクバイトサイズ（16MB）
const SCAN_CHUNK_BYTES: usize = 16 * 1024 * 1024;
/// 全文一括取得（Diff等）を許可する安全上限（32MB）
const MAX_FULL_TEXT_BYTES: usize = 32 * 1024 * 1024;

static NEXT_BUFFER_ID: AtomicU64 = AtomicU64::new(1);

/// 5GB〜数十GB 級の超巨大ファイルをメモリ消費最小で扱うゼロコピー mmap バッファ
pub struct MappedBuffer {
    pub mmap: Mmap,
    pub bom_offset: usize,
    pub is_utf16_le: bool,
    pub is_utf16_be: bool,
    pub is_cr_only: bool,
    /// SPARSE_STRIDE 行ごとの行頭バイトオフセット（絶対位置、index 0 = bom_offset）
    pub line_index: Vec<u64>,
    pub total_lines: usize,
    pub total_chars_est: usize,
    /// 0-based 行番号 -> 編集後の行テキスト（改行なし）
    pub overrides: HashMap<usize, String>,
}

impl MappedBuffer {
    /// 指定バイト列に対して Mmap ベースのスパース行索引を並列構築
    pub fn from_mmap(
        mmap: Mmap,
        encoding: TextEncoding,
        line_ending: LineEnding,
    ) -> Self {
        let len = mmap.len();
        let bom_offset = match encoding {
            TextEncoding::Utf8Bom if mmap.starts_with(&[0xEF, 0xBB, 0xBF]) => 3,
            TextEncoding::Utf16Le if mmap.starts_with(&[0xFF, 0xFE]) => 2,
            TextEncoding::Utf16Be if mmap.starts_with(&[0xFE, 0xFF]) => 2,
            _ => 0,
        };
        let is_utf16_le = encoding == TextEncoding::Utf16Le;
        let is_utf16_be = encoding == TextEncoding::Utf16Be;
        let is_cr_only = line_ending == LineEnding::Cr;

        let (line_index, total_lines) = build_sparse_line_index(
            &mmap,
            bom_offset,
            is_utf16_le,
            is_utf16_be,
            is_cr_only,
        );

        let payload_len = len.saturating_sub(bom_offset);
        let total_chars_est = if is_utf16_le || is_utf16_be {
            payload_len / 2
        } else {
            payload_len
        };

        Self {
            mmap,
            bom_offset,
            is_utf16_le,
            is_utf16_be,
            is_cr_only,
            line_index,
            total_lines,
            total_chars_est,
            overrides: HashMap::new(),
        }
    }

    /// 1行分の終端位置と次行開始オフセットを算出（BOM・エンコード考慮）
    /// 戻り値: (現在行の改行直前バイト位置, 次の行の開始バイト位置)
    fn scan_line_bounds(&self, mut pos: usize) -> (usize, usize) {
        let data = &self.mmap[..];
        let len = data.len();

        if self.is_utf16_le {
            while pos + 1 < len {
                let lo = data[pos];
                let hi = data[pos + 1];
                if hi == 0 {
                    if !self.is_cr_only && lo == b'\n' {
                        let content_end = if pos >= self.bom_offset + 2
                            && data[pos - 2] == b'\r'
                            && data[pos - 1] == 0
                        {
                            pos - 2
                        } else {
                            pos
                        };
                        return (content_end, pos + 2);
                    }
                    if self.is_cr_only && lo == b'\r' {
                        return (pos, pos + 2);
                    }
                }
                pos += 2;
            }
            return (len, len);
        }

        if self.is_utf16_be {
            while pos + 1 < len {
                let hi = data[pos];
                let lo = data[pos + 1];
                if hi == 0 {
                    if !self.is_cr_only && lo == b'\n' {
                        let content_end = if pos >= self.bom_offset + 2
                            && data[pos - 2] == 0
                            && data[pos - 1] == b'\r'
                        {
                            pos - 2
                        } else {
                            pos
                        };
                        return (content_end, pos + 2);
                    }
                    if self.is_cr_only && lo == b'\r' {
                        return (pos, pos + 2);
                    }
                }
                pos += 2;
            }
            return (len, len);
        }

        // 1バイト単位（UTF-8 / Shift_JIS / EUC-JP / ISO-2022-JP）
        let target = if self.is_cr_only { b'\r' } else { b'\n' };
        if let Some(rel) = find_byte(&data[pos..], target) {
            let nl_pos = pos + rel;
            let content_end = if !self.is_cr_only
                && nl_pos > self.bom_offset
                && data[nl_pos - 1] == b'\r'
            {
                nl_pos - 1
            } else {
                nl_pos
            };
            (content_end, nl_pos + 1)
        } else {
            (len, len)
        }
    }

    /// 0-based 行番号 start_line に対応するバイト位置をスパース索引からシーク
    fn seek_line_offset(&self, target_line: usize) -> usize {
        if target_line >= self.total_lines || self.line_index.is_empty() {
            return self.mmap.len();
        }
        let cp_idx = (target_line / SPARSE_STRIDE).min(self.line_index.len() - 1);
        let mut cur_line = cp_idx * SPARSE_STRIDE;
        let mut pos = self.line_index[cp_idx] as usize;
        while cur_line < target_line && pos < self.mmap.len() {
            let (_, next_pos) = self.scan_line_bounds(pos);
            pos = next_pos;
            cur_line += 1;
        }
        pos
    }

    /// 1行を文字列として取得（オーバーライド優先、なければゼロコピー範囲をデコード）
    fn decode_single_line(&self, line_idx: usize, pos: usize, encoding: TextEncoding) -> (String, usize) {
        let (content_end, next_pos) = self.scan_line_bounds(pos);
        if let Some(overridden) = self.overrides.get(&line_idx) {
            return (overridden.clone(), next_pos);
        }
        let slice = &self.mmap[pos..content_end];
        let (decoded, _) = decode_bytes_without_bom_assumption(slice, encoding);
        (decoded, next_pos)
    }

    /// 指定行範囲 (0-based) を抽出
    pub fn extract_lines(&self, start_line: usize, count: usize, encoding: TextEncoding) -> Vec<String> {
        if start_line >= self.total_lines || count == 0 {
            return Vec::new();
        }
        let end_line = (start_line.saturating_add(count)).min(self.total_lines);
        let mut pos = self.seek_line_offset(start_line);
        let mut lines = Vec::with_capacity(end_line - start_line);
        for line_idx in start_line..end_line {
            let (line_text, next_pos) = self.decode_single_line(line_idx, pos, encoding);
            lines.push(line_text);
            pos = next_pos;
        }
        lines
    }

    /// 増分 Tail 用：追記されたバイト領域だけをスキャンして既存のスパース行索引を拡張する
    pub fn apply_appended_mmap(&mut self, new_mmap: Mmap, prev_len: usize) {
        let data = &new_mmap[..];
        let new_len = data.len();
        if new_len > prev_len {
            let mut line_no = self.total_lines.saturating_sub(1);
            if self.is_utf16_le || self.is_utf16_be {
                let mut pos = prev_len.max(self.bom_offset);
                if (pos - self.bom_offset) % 2 != 0 {
                    pos = pos.saturating_sub(1);
                }
                let target_lo = if self.is_cr_only { b'\r' } else { b'\n' };
                while pos + 1 < new_len {
                    let is_nl = if self.is_utf16_le {
                        data[pos + 1] == 0 && data[pos] == target_lo
                    } else {
                        data[pos] == 0 && data[pos + 1] == target_lo
                    };
                    if is_nl {
                        line_no += 1;
                        if line_no % SPARSE_STRIDE == 0 {
                            self.line_index.push((pos + 2) as u64);
                        }
                    }
                    pos += 2;
                }
            } else {
                let target = if self.is_cr_only { b'\r' } else { b'\n' };
                let start = prev_len.max(self.bom_offset);
                for (rel_idx, &b) in data[start..].iter().enumerate() {
                    if b == target {
                        line_no += 1;
                        if line_no % SPARSE_STRIDE == 0 {
                            self.line_index.push((start + rel_idx + 1) as u64);
                        }
                    }
                }
            }
            self.total_lines = line_no + 1;
        }
        let payload_len = new_len.saturating_sub(self.bom_offset);
        self.total_chars_est = if self.is_utf16_le || self.is_utf16_be {
            payload_len / 2
        } else {
            payload_len
        };
        self.mmap = new_mmap;
    }
}

pub enum BufferStorage {
    Rope(Rope),
    Mapped(MappedBuffer),
}

/// メモリ上で管理される1ドキュメントバッファ
#[allow(dead_code)]
pub struct DocumentBuffer {
    pub id: String,
    pub path: Option<PathBuf>,
    pub storage: BufferStorage,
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

/// 増分 Tail モードのポーリング結果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TailUpdateResult {
    pub updated: bool,
    pub rotated: bool,
    pub total_lines: usize,
    pub total_chars: usize,
    pub size_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub appended_text: Option<String>,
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
        let is_large_file = size_bytes > LARGE_FILE_THRESHOLD_BYTES;

        let id = format!("buf-{}", NEXT_BUFFER_ID.fetch_add(1, Ordering::Relaxed));
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path_str.to_string());

        if is_large_file {
            // 2MB 超は 5GB〜数十GB でもメモリ枯渇しないゼロコピー mmap エンジンで開く
            let file = File::open(&path)
                .map_err(|e| format!("ファイルを開けませんでした: {e}"))?;
            // SAFETY: 読み込み専用マッピング。上書き保存時は先に drop してからリネームする。
            let mmap = unsafe {
                Mmap::map(&file)
                    .map_err(|e| format!("メモリマップの生成に失敗しました: {e}"))?
            };

            let sample_enc_end = mmap.len().min(131_072);
            let encoding =
                forced_encoding.unwrap_or_else(|| detect_encoding(&mmap[..sample_enc_end]));

            let bom_offset = match encoding {
                TextEncoding::Utf8Bom if mmap.starts_with(&[0xEF, 0xBB, 0xBF]) => 3,
                TextEncoding::Utf16Le if mmap.starts_with(&[0xFF, 0xFE]) => 2,
                TextEncoding::Utf16Be if mmap.starts_with(&[0xFE, 0xFF]) => 2,
                _ => 0,
            };
            let sample_eol_end = mmap.len().min(bom_offset + 262_144);
            let (sample_text, had_decode_errors) =
                decode_bytes_without_bom_assumption(&mmap[bom_offset..sample_eol_end], encoding);
            let line_ending = detect_line_ending(&sample_text);

            let mapped = MappedBuffer::from_mmap(mmap, encoding, line_ending);
            let total_lines = mapped.total_lines;
            let total_chars = mapped.total_chars_est;
            let initial_lines = mapped.extract_lines(0, 120, encoding);

            let buffer = DocumentBuffer {
                id: id.clone(),
                path: Some(path),
                storage: BufferStorage::Mapped(mapped),
                encoding,
                line_ending,
                original_size_bytes: size_bytes,
                is_large_file: true,
                had_decode_errors,
            };

            self.buffers
                .lock()
                .map_err(|_| "バッファロックの取得に失敗しました".to_string())?
                .insert(id.clone(), buffer);

            return Ok(OpenFileResult {
                buffer_id: id,
                path: path_str.to_string(),
                file_name,
                encoding,
                line_ending,
                total_lines,
                total_chars,
                size_bytes,
                is_large_file: true,
                had_decode_errors,
                content: None,
                initial_lines: Some(initial_lines),
            });
        }

        // 通常ファイル（2MB以下）
        let raw_bytes =
            fs::read(&path).map_err(|e| format!("ファイルの読み込みに失敗しました: {e}"))?;
        let encoding = forced_encoding.unwrap_or_else(|| detect_encoding(&raw_bytes));
        let (decoded, had_decode_errors) = decode_bytes(&raw_bytes, encoding);
        let line_ending = detect_line_ending(&decoded);
        let internal_text = to_internal_lf(&decoded);

        let rope = Rope::from_str(&internal_text);
        let total_lines = rope.len_lines().max(1);
        let total_chars = rope.len_chars();

        let buffer = DocumentBuffer {
            id: id.clone(),
            path: Some(path),
            storage: BufferStorage::Rope(rope),
            encoding,
            line_ending,
            original_size_bytes: size_bytes,
            is_large_file: false,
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
            is_large_file: false,
            had_decode_errors,
            content: Some(internal_text),
            initial_lines: None,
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
            storage: BufferStorage::Rope(Rope::new()),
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
        match &buf.storage {
            BufferStorage::Rope(rope) => Ok(extract_rope_lines(rope, start_line, count)),
            BufferStorage::Mapped(mapped) => {
                Ok(mapped.extract_lines(start_line, count, buf.encoding))
            }
        }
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

        match &mut buf.storage {
            BufferStorage::Rope(rope) => {
                let total_lines = rope.len_lines();
                if line_idx >= total_lines {
                    return Err(format!("行番号が範囲外です: {line_idx}"));
                }
                let start_char = rope.line_to_char(line_idx);
                let line_slice = rope.line(line_idx);
                let has_newline = line_slice.len_chars() > 0
                    && line_slice.char(line_slice.len_chars() - 1) == '\n';
                let end_char =
                    start_char + line_slice.len_chars() - if has_newline { 1 } else { 0 };

                rope.remove(start_char..end_char);
                rope.insert(start_char, new_text);

                Ok(BufferStats {
                    total_lines: rope.len_lines().max(1),
                    total_chars: rope.len_chars(),
                    total_bytes: rope.len_bytes(),
                    encoding: buf.encoding,
                    line_ending: buf.line_ending,
                    is_large_file: buf.is_large_file,
                })
            }
            BufferStorage::Mapped(mapped) => {
                if line_idx >= mapped.total_lines {
                    return Err(format!("行番号が範囲外です: {line_idx}"));
                }
                let sanitized = new_text.replace(['\r', '\n'], "");
                mapped.overrides.insert(line_idx, sanitized);

                Ok(BufferStats {
                    total_lines: mapped.total_lines,
                    total_chars: mapped.total_chars_est,
                    total_bytes: mapped.mmap.len(),
                    encoding: buf.encoding,
                    line_ending: buf.line_ending,
                    is_large_file: buf.is_large_file,
                })
            }
        }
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
        let rope = Rope::from_str(&internal);
        let stats = BufferStats {
            total_lines: rope.len_lines().max(1),
            total_chars: rope.len_chars(),
            total_bytes: rope.len_bytes(),
            encoding: buf.encoding,
            line_ending: buf.line_ending,
            is_large_file: false,
        };
        buf.storage = BufferStorage::Rope(rope);
        buf.is_large_file = false;
        Ok(stats)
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

        let target_path = PathBuf::from(path_str);
        if let Some(parent) = target_path.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("保存先ディレクトリの作成に失敗しました: {e}"))?;
            }
        }

        if let Some(content) = content_override {
            let internal = to_internal_lf(content);
            buf.storage = BufferStorage::Rope(Rope::from_str(&internal));
            buf.is_large_file = false;
        }

        match &buf.storage {
            BufferStorage::Rope(rope) => {
                let full_text = rope.to_string();
                let encoded_bytes = encode_text(&full_text, encoding, line_ending);

                let tmp_path = build_temp_path(&target_path);
                let write_res = (|| -> Result<(), String> {
                    let mut file = File::create(&tmp_path)
                        .map_err(|e| format!("一時ファイルの作成に失敗しました: {e}"))?;
                    file.write_all(&encoded_bytes)
                        .map_err(|e| format!("ファイルの書き込みに失敗しました: {e}"))?;
                    file.sync_all()
                        .map_err(|e| format!("ファイルのフラッシュに失敗しました: {e}"))?;
                    Ok(())
                })();
                if let Err(err) = write_res {
                    let _ = fs::remove_file(&tmp_path);
                    return Err(err);
                }
                if let Err(err) = replace_file_with_temp(&tmp_path, &target_path) {
                    let _ = fs::remove_file(&tmp_path);
                    return Err(err);
                }

                let written = encoded_bytes.len() as u64;
                buf.path = Some(target_path);
                buf.encoding = encoding;
                buf.line_ending = line_ending;
                buf.original_size_bytes = written;
                Ok(written)
            }
            BufferStorage::Mapped(mapped) => {
                // ストリーミング書き出しで一時ファイルを作成し、Mmap を drop してから安全に置換
                let tmp_path = build_temp_path(&target_path);
                let written = stream_write_mapped_to_temp(
                    mapped,
                    buf.encoding,
                    encoding,
                    line_ending,
                    &tmp_path,
                )?;

                // Windows では Mmap が対象ファイルをロックするため、リネーム前に必ず drop する
                let same_file = buf
                    .path
                    .as_ref()
                    .map(|p| paths_equal(p, &target_path))
                    .unwrap_or(false);
                if same_file {
                    buf.storage = BufferStorage::Rope(Rope::new());
                }

                if let Err(err) = replace_file_with_temp(&tmp_path, &target_path) {
                    // 万一失敗した場合、元のファイルが読める状態なら Mmap を復旧
                    if same_file {
                        if let Ok(f) = File::open(&target_path) {
                            if let Ok(m) = unsafe { Mmap::map(&f) } {
                                buf.storage = BufferStorage::Mapped(MappedBuffer::from_mmap(
                                    m,
                                    buf.encoding,
                                    buf.line_ending,
                                ));
                            }
                        }
                    }
                    let _ = fs::remove_file(&tmp_path);
                    return Err(err);
                }

                // 保存後のファイルを新しく Mmap で開き直す
                let file = File::open(&target_path)
                    .map_err(|e| format!("保存後の再マップに失敗しました: {e}"))?;
                let new_mmap = unsafe {
                    Mmap::map(&file)
                        .map_err(|e| format!("保存後のメモリマップ生成に失敗しました: {e}"))?
                };
                buf.storage =
                    BufferStorage::Mapped(MappedBuffer::from_mmap(new_mmap, encoding, line_ending));
                buf.path = Some(target_path);
                buf.encoding = encoding;
                buf.line_ending = line_ending;
                buf.original_size_bytes = written;
                Ok(written)
            }
        }
    }

    /// 巨大ファイルも含め、バッファ全体を高速検索する（Mapped 時はマルチコア並列ストリーミング）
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

        match &buf.storage {
            BufferStorage::Rope(rope) => {
                let mut matches = Vec::new();
                let mut total_matches = 0usize;
                let mut truncated = false;

                for (idx, line) in rope.lines().enumerate() {
                    let line_str = line.to_string();
                    let trimmed = line_str.trim_end_matches('\n');
                    for m in re.find_iter(trimmed) {
                        total_matches += 1;
                        if matches.len() < max_results {
                            let col = trimmed[..m.start()].chars().count() + 1;
                            let length = m.as_str().chars().count();
                            let preview = truncate_preview(trimmed);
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
            BufferStorage::Mapped(mapped) => {
                // 4ストライド（4,096行）単位で並列ストリーミング検索
                const STRIDES_PER_TASK: usize = 4;
                let num_checkpoints = mapped.line_index.len();
                let total_counter = AtomicUsize::new(0);
                let encoding = buf.encoding;

                let chunk_ranges: Vec<(usize, usize)> = (0..num_checkpoints)
                    .step_by(STRIDES_PER_TASK)
                    .map(|cp| {
                        let start_line = cp * SPARSE_STRIDE;
                        let end_cp = (cp + STRIDES_PER_TASK).min(num_checkpoints);
                        let end_line = if end_cp >= num_checkpoints {
                            mapped.total_lines
                        } else {
                            end_cp * SPARSE_STRIDE
                        };
                        (start_line, end_line)
                    })
                    .collect();

                let mut chunk_hits: Vec<Vec<BufferSearchMatch>> = chunk_ranges
                    .par_iter()
                    .map(|&(start_line, end_line)| {
                        let mut local_hits = Vec::new();
                        if start_line >= end_line {
                            return local_hits;
                        }
                        let mut pos = mapped.seek_line_offset(start_line);
                        for line_idx in start_line..end_line {
                            let (line_text, next_pos) =
                                mapped.decode_single_line(line_idx, pos, encoding);
                            pos = next_pos;
                            for m in re.find_iter(&line_text) {
                                total_counter.fetch_add(1, Ordering::Relaxed);
                                if local_hits.len() < max_results {
                                    let col = line_text[..m.start()].chars().count() + 1;
                                    let length = m.as_str().chars().count();
                                    local_hits.push(BufferSearchMatch {
                                        line: line_idx + 1,
                                        col,
                                        length,
                                        line_text: truncate_preview(&line_text),
                                    });
                                }
                            }
                        }
                        local_hits
                    })
                    .collect();

                let mut matches: Vec<BufferSearchMatch> =
                    chunk_hits.drain(..).flatten().collect();
                matches.sort_by(|a, b| a.line.cmp(&b.line).then(a.col.cmp(&b.col)));
                let total_matches = total_counter.load(Ordering::Relaxed);
                let truncated = total_matches > max_results;
                if matches.len() > max_results {
                    matches.truncate(max_results);
                }

                Ok(BufferSearchResult {
                    matches,
                    total_matches,
                    truncated,
                    elapsed_ms: start.elapsed().as_millis(),
                })
            }
        }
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
        let meta = fs::metadata(path)
            .map_err(|e| format!("ディスク上のファイル情報取得に失敗: {e}"))?;
        if meta.len() > MAX_FULL_TEXT_BYTES as u64 {
            return Err("超巨大ファイル（32MB超）では全文 Diff 比較を実行できません".to_string());
        }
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
        match &buf.storage {
            BufferStorage::Rope(rope) => Ok(rope.to_string()),
            BufferStorage::Mapped(mapped) => {
                if mapped.mmap.len() > MAX_FULL_TEXT_BYTES {
                    return Err(
                        "超巨大ファイル（32MB超）では全文一括取得を実行できません".to_string()
                    );
                }
                Ok(mapped
                    .extract_lines(0, mapped.total_lines, buf.encoding)
                    .join("\n"))
            }
        }
    }

    /// 増分 Tail モード：ファイルサイズ変化を検知し、巨大ファイル時は追記分のみ O(増分) スキャン
    pub fn poll_tail_update(&self, buffer_id: &str) -> Result<TailUpdateResult, String> {
        let mut guard = self
            .buffers
            .lock()
            .map_err(|_| "バッファロックの取得に失敗しました".to_string())?;
        let buf = guard
            .get_mut(buffer_id)
            .ok_or_else(|| format!("バッファが見つかりません: {buffer_id}"))?;

        let path = buf
            .path
            .as_ref()
            .ok_or_else(|| "このタブはまだファイルに保存されていません".to_string())?
            .clone();

        let meta = fs::metadata(&path)
            .map_err(|e| format!("ファイル情報の取得に失敗しました: {e}"))?;
        let new_len = meta.len();
        let old_len = buf.original_size_bytes;

        if new_len == old_len {
            let (total_lines, total_chars) = match &buf.storage {
                BufferStorage::Rope(rope) => (rope.len_lines(), rope.len_chars()),
                BufferStorage::Mapped(mapped) => (mapped.total_lines, mapped.total_chars_est),
            };
            return Ok(TailUpdateResult {
                updated: false,
                rotated: false,
                total_lines,
                total_chars,
                size_bytes: new_len,
                appended_text: None,
            });
        }

        let encoding = buf.encoding;
        let line_ending = buf.line_ending;

        match &mut buf.storage {
            BufferStorage::Mapped(mapped) => {
                if new_len == 0 {
                    buf.storage = BufferStorage::Rope(Rope::new());
                    buf.is_large_file = false;
                    buf.original_size_bytes = 0;
                    return Ok(TailUpdateResult {
                        updated: true,
                        rotated: true,
                        total_lines: 1,
                        total_chars: 0,
                        size_bytes: 0,
                        appended_text: None,
                    });
                }
                let file = File::open(&path)
                    .map_err(|e| format!("ファイルを開けませんでした: {e}"))?;
                let new_mmap = unsafe {
                    Mmap::map(&file)
                        .map_err(|e| format!("メモリマップの作成に失敗しました: {e}"))?
                };
                let actual_len = new_mmap.len() as u64;
                if actual_len > old_len {
                    mapped.apply_appended_mmap(new_mmap, old_len as usize);
                    buf.original_size_bytes = actual_len;
                    Ok(TailUpdateResult {
                        updated: true,
                        rotated: false,
                        total_lines: mapped.total_lines,
                        total_chars: mapped.total_chars_est,
                        size_bytes: actual_len,
                        appended_text: None,
                    })
                } else {
                    let rebuilt = MappedBuffer::from_mmap(new_mmap, encoding, line_ending);
                    let total_lines = rebuilt.total_lines;
                    let total_chars = rebuilt.total_chars_est;
                    *mapped = rebuilt;
                    buf.original_size_bytes = actual_len;
                    Ok(TailUpdateResult {
                        updated: true,
                        rotated: true,
                        total_lines,
                        total_chars,
                        size_bytes: actual_len,
                        appended_text: None,
                    })
                }
            }
            BufferStorage::Rope(rope) => {
                if new_len > LARGE_FILE_THRESHOLD_BYTES {
                    return Ok(TailUpdateResult {
                        updated: true,
                        rotated: true,
                        total_lines: rope.len_lines(),
                        total_chars: rope.len_chars(),
                        size_bytes: new_len,
                        appended_text: None,
                    });
                }
                let raw = fs::read(&path)
                    .map_err(|e| format!("ファイルの読み込みに失敗しました: {e}"))?;
                let (decoded, had_errors) = decode_bytes(&raw, encoding);
                let internal = to_internal_lf(&decoded);
                *rope = Rope::from_str(&internal);
                buf.original_size_bytes = raw.len() as u64;
                buf.had_decode_errors = had_errors;
                let rotated = (raw.len() as u64) < old_len;
                Ok(TailUpdateResult {
                    updated: true,
                    rotated,
                    total_lines: rope.len_lines(),
                    total_chars: rope.len_chars(),
                    size_bytes: buf.original_size_bytes,
                    appended_text: Some(internal),
                })
            }
        }
    }
}

fn truncate_preview(line: &str) -> String {
    if line.chars().count() > 240 {
        line.chars().take(240).collect::<String>() + "…"
    } else {
        line.to_string()
    }
}

fn extract_rope_lines(rope: &Rope, start_line: usize, count: usize) -> Vec<String> {
    let total = rope.len_lines();
    if start_line >= total {
        return Vec::new();
    }
    let end = (start_line.saturating_add(count)).min(total);
    let mut lines = Vec::with_capacity(end - start_line);
    for i in start_line..end {
        let s = rope.line(i).to_string();
        lines.push(s.trim_end_matches('\n').to_string());
    }
    lines
}

/// 既に BOM オフセット除去済みスライスから 1 行をデコード（先頭が偶発的に BOM バイトでも欠落させない）
fn decode_bytes_without_bom_assumption(slice: &[u8], encoding: TextEncoding) -> (String, bool) {
    let enc = encoding.to_encoding_rs();
    let (cow, had_errors) = enc.decode_without_bom_handling(slice);
    (cow.into_owned(), had_errors)
}

#[inline]
fn find_byte(haystack: &[u8], needle: u8) -> Option<usize> {
    haystack.iter().position(|&b| b == needle)
}

/// 16MB チャンクの並列スキャンにより SPARSE_STRIDE 行ごとのバイトオフセットを構築
fn build_sparse_line_index(
    data: &[u8],
    bom_offset: usize,
    is_utf16_le: bool,
    is_utf16_be: bool,
    is_cr_only: bool,
) -> (Vec<u64>, usize) {
    let len = data.len();
    if bom_offset >= len {
        return (vec![bom_offset as u64], 1);
    }

    let unit = if is_utf16_le || is_utf16_be { 2 } else { 1 };
    let aligned_chunk = (SCAN_CHUNK_BYTES / unit) * unit;
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    let mut pos = bom_offset;
    while pos < len {
        let end = (pos + aligned_chunk).min(len);
        // UTF-16 で末尾が奇数バイト端数の場合でも安全に処理
        let aligned_end = if unit == 2 && end < len && (end - bom_offset) % 2 != 0 {
            end - 1
        } else {
            end
        };
        ranges.push((pos, aligned_end));
        pos = aligned_end;
    }

    // パス1: 各16MBチャンク内の改行数だけを並列カウント（メモリ消費ほぼ0）
    let chunk_newline_counts: Vec<usize> = ranges
        .par_iter()
        .map(|&(start, end)| {
            let slice = &data[start..end];
            if is_utf16_le {
                let target_lo = if is_cr_only { b'\r' } else { b'\n' };
                let mut count = 0usize;
                let mut i = 0;
                while i + 1 < slice.len() {
                    if slice[i + 1] == 0 && slice[i] == target_lo {
                        count += 1;
                    }
                    i += 2;
                }
                count
            } else if is_utf16_be {
                let target_lo = if is_cr_only { b'\r' } else { b'\n' };
                let mut count = 0usize;
                let mut i = 0;
                while i + 1 < slice.len() {
                    if slice[i] == 0 && slice[i + 1] == target_lo {
                        count += 1;
                    }
                    i += 2;
                }
                count
            } else {
                let target = if is_cr_only { b'\r' } else { b'\n' };
                slice.iter().filter(|&&b| b == target).count()
            }
        })
        .collect();

    let mut chunk_start_newlines = Vec::with_capacity(ranges.len());
    let mut total_newlines = 0usize;
    for count in chunk_newline_counts {
        chunk_start_newlines.push(total_newlines);
        total_newlines += count;
    }

    // パス2: スパース索引のチェックポイントに該当するオフセットだけを並列収集
    let chunk_checkpoints: Vec<Vec<u64>> = ranges
        .par_iter()
        .zip(chunk_start_newlines.par_iter())
        .map(|(&(start, end), &start_nl)| {
            let mut cps = Vec::new();
            let mut line_no = start_nl;
            let slice = &data[start..end];
            if is_utf16_le {
                let target_lo = if is_cr_only { b'\r' } else { b'\n' };
                let mut i = 0;
                while i + 1 < slice.len() {
                    if slice[i + 1] == 0 && slice[i] == target_lo {
                        line_no += 1;
                        if line_no % SPARSE_STRIDE == 0 {
                            cps.push((start + i + 2) as u64);
                        }
                    }
                    i += 2;
                }
            } else if is_utf16_be {
                let target_lo = if is_cr_only { b'\r' } else { b'\n' };
                let mut i = 0;
                while i + 1 < slice.len() {
                    if slice[i] == 0 && slice[i + 1] == target_lo {
                        line_no += 1;
                        if line_no % SPARSE_STRIDE == 0 {
                            cps.push((start + i + 2) as u64);
                        }
                    }
                    i += 2;
                }
            } else {
                let target = if is_cr_only { b'\r' } else { b'\n' };
                for (i, &b) in slice.iter().enumerate() {
                    if b == target {
                        line_no += 1;
                        if line_no % SPARSE_STRIDE == 0 {
                            cps.push((start + i + 1) as u64);
                        }
                    }
                }
            }
            cps
        })
        .collect();

    let total_lines = total_newlines + 1;
    let mut line_index = Vec::with_capacity(total_lines / SPARSE_STRIDE + 1);
    line_index.push(bom_offset as u64);
    for cps in chunk_checkpoints {
        line_index.extend(cps);
    }

    (line_index, total_lines)
}

fn stream_write_mapped_to_temp(
    mapped: &MappedBuffer,
    src_encoding: TextEncoding,
    dst_encoding: TextEncoding,
    dst_eol: LineEnding,
    tmp_path: &Path,
) -> Result<u64, String> {
    let file =
        File::create(tmp_path).map_err(|e| format!("一時ファイルの作成に失敗しました: {e}"))?;
    let mut writer = BufWriter::with_capacity(1024 * 1024, file);
    let mut written = 0u64;

    let bom = dst_encoding.bom_bytes();
    if !bom.is_empty() {
        writer
            .write_all(bom)
            .map_err(|e| format!("BOM の書き込みに失敗しました: {e}"))?;
        written += bom.len() as u64;
    }

    let eol_str = dst_eol.sequence();
    let eol_bytes = encode_fragment_no_bom(eol_str, dst_encoding);

    let mut pos = mapped.bom_offset;
    for line_idx in 0..mapped.total_lines {
        let (content_end, next_pos) = mapped.scan_line_bounds(pos);
        if let Some(overridden) = mapped.overrides.get(&line_idx) {
            let enc = encode_fragment_no_bom(overridden, dst_encoding);
            writer
                .write_all(&enc)
                .map_err(|e| format!("書き込みエラー: {e}"))?;
            written += enc.len() as u64;
        } else if src_encoding == dst_encoding {
            // エンコーディング同一時は元バイト列をそのままコピーして爆速化
            let raw_slice = &mapped.mmap[pos..content_end];
            writer
                .write_all(raw_slice)
                .map_err(|e| format!("書き込みエラー: {e}"))?;
            written += raw_slice.len() as u64;
        } else {
            let (decoded, _) =
                decode_bytes_without_bom_assumption(&mapped.mmap[pos..content_end], src_encoding);
            let enc = encode_fragment_no_bom(&decoded, dst_encoding);
            writer
                .write_all(&enc)
                .map_err(|e| format!("書き込みエラー: {e}"))?;
            written += enc.len() as u64;
        }

        if line_idx + 1 < mapped.total_lines {
            writer
                .write_all(&eol_bytes)
                .map_err(|e| format!("改行書き込みエラー: {e}"))?;
            written += eol_bytes.len() as u64;
        }
        pos = next_pos;
    }

    writer
        .flush()
        .map_err(|e| format!("バッファのフラッシュに失敗しました: {e}"))?;
    let inner = writer
        .into_inner()
        .map_err(|e| format!("ファイルの確定に失敗しました: {e}"))?;
    inner
        .sync_all()
        .map_err(|e| format!("ディスク同期に失敗しました: {e}"))?;

    Ok(written)
}

fn build_temp_path(target: &Path) -> PathBuf {
    let pid = std::process::id();
    let seq = NEXT_BUFFER_ID.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "nagi_save".to_string());
    target.with_file_name(format!("{file_name}.nagi_tmp_{pid}_{seq}"))
}

fn build_backup_path(target: &Path) -> PathBuf {
    let pid = std::process::id();
    let seq = NEXT_BUFFER_ID.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "nagi_save".to_string());
    target.with_file_name(format!("{file_name}.nagi_bak_{pid}_{seq}"))
}

fn paths_equal(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => a == b,
    }
}

/// 一時ファイルへ書き込み・sync_all後にバックアップ退避＆置換する安全なファイル上書き
pub(crate) fn write_bytes_safely(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp_path = build_temp_path(target);
    let write_res = (|| -> Result<(), String> {
        let mut file = File::create(&tmp_path)
            .map_err(|e| format!("一時ファイルの作成に失敗しました: {e}"))?;
        file.write_all(bytes)
            .map_err(|e| format!("ファイルの書き込みに失敗しました: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("ファイルのフラッシュに失敗しました: {e}"))?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }
    if let Err(err) = replace_file_with_temp(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }
    Ok(())
}

fn replace_file_with_temp(tmp: &Path, target: &Path) -> Result<(), String> {
    if !target.exists() {
        return fs::rename(tmp, target)
            .map_err(|e| format!("一時ファイルからの保存確定に失敗しました: {e}"));
    }

    // 元ファイルを即削除せず一時バックアップへ退避してから置換（失敗時は自動ロールバック）
    let bak = build_backup_path(target);
    fs::rename(target, &bak)
        .map_err(|e| format!("既存ファイルのバックアップ退避に失敗しました: {e}"))?;

    match fs::rename(tmp, target) {
        Ok(()) => {
            let _ = fs::remove_file(&bak);
            Ok(())
        }
        Err(e) => {
            let _ = fs::rename(&bak, target);
            Err(format!("一時ファイルからの保存確定に失敗しました: {e}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("nagi_test_{}_{}", std::process::id(), name))
    }

    #[test]
    fn mapped_buffer_sparse_index_and_get_lines() {
        // 3,500行で SPARSE_STRIDE(1024) 境界を跨ぐテスト
        let mut content = String::new();
        for i in 0..3500 {
            content.push_str(&format!("line-{i:04}: 日本語テストデータ_{i}\r\n"));
        }
        content.push_str("last-line-without-eol");

        let path = temp_test_path("sparse_utf8.txt");
        fs::write(&path, content.as_bytes()).unwrap();
        let file = File::open(&path).unwrap();
        let mmap = unsafe { Mmap::map(&file).unwrap() };
        let mapped = MappedBuffer::from_mmap(mmap, TextEncoding::Utf8, LineEnding::Crlf);

        assert_eq!(mapped.total_lines, 3501);
        assert_eq!(mapped.line_index.len(), 4); // 0, 1024, 2048, 3072

        let head = mapped.extract_lines(0, 3, TextEncoding::Utf8);
        assert_eq!(head[0], "line-0000: 日本語テストデータ_0");
        assert_eq!(head[2], "line-0002: 日本語テストデータ_2");

        let stride_boundary = mapped.extract_lines(1023, 4, TextEncoding::Utf8);
        assert_eq!(stride_boundary[0], "line-1023: 日本語テストデータ_1023");
        assert_eq!(stride_boundary[1], "line-1024: 日本語テストデータ_1024");
        assert_eq!(stride_boundary[2], "line-1025: 日本語テストデータ_1025");
        assert_eq!(stride_boundary[3], "line-1026: 日本語テストデータ_1026");

        let tail = mapped.extract_lines(3499, 5, TextEncoding::Utf8);
        assert_eq!(tail.len(), 2);
        assert_eq!(tail[0], "line-3499: 日本語テストデータ_3499");
        assert_eq!(tail[1], "last-line-without-eol");

        drop(mapped);
        drop(file);
        let _ = fs::remove_file(&path);

        // Shift_JIS (LF) テスト
        let mut sjis_text = String::new();
        for i in 0..2200 {
            sjis_text.push_str(&format!("sjis-{i}: 凪エディタテスト\n"));
        }
        let sjis_bytes = encode_text(&sjis_text, TextEncoding::ShiftJis, LineEnding::Lf);
        let sjis_path = temp_test_path("sparse_sjis.txt");
        fs::write(&sjis_path, &sjis_bytes).unwrap();
        let f2 = File::open(&sjis_path).unwrap();
        let m2 = unsafe { Mmap::map(&f2).unwrap() };
        let mb2 = MappedBuffer::from_mmap(m2, TextEncoding::ShiftJis, LineEnding::Lf);
        assert_eq!(mb2.total_lines, 2201);
        let sjis_slice = mb2.extract_lines(2047, 3, TextEncoding::ShiftJis);
        assert_eq!(sjis_slice[0], "sjis-2047: 凪エディタテスト");
        assert_eq!(sjis_slice[1], "sjis-2048: 凪エディタテスト");
        assert_eq!(sjis_slice[2], "sjis-2049: 凪エディタテスト");

        drop(mb2);
        drop(f2);
        let _ = fs::remove_file(&sjis_path);
    }

    #[test]
    fn mapped_buffer_override_search_and_streaming_save() {
        let mut text = String::new();
        for i in 0..5000 {
            text.push_str(&format!("row-{i:04}: NORMAL payload\n"));
        }
        let path = temp_test_path("override_save.log");
        fs::write(&path, text.as_bytes()).unwrap();

        let mgr = BufferManager::default();
        // 手動で Mapped 状態のバッファとして登録し、サイズに関わらず Mapped 経路を検証
        let file = File::open(&path).unwrap();
        let mmap = unsafe { Mmap::map(&file).unwrap() };
        drop(file);
        let mapped = MappedBuffer::from_mmap(mmap, TextEncoding::Utf8, LineEnding::Lf);
        let buf_id = "test-mapped-1".to_string();
        {
            let mut g = mgr.buffers.lock().unwrap();
            g.insert(
                buf_id.clone(),
                DocumentBuffer {
                    id: buf_id.clone(),
                    path: Some(path.clone()),
                    storage: BufferStorage::Mapped(mapped),
                    encoding: TextEncoding::Utf8,
                    line_ending: LineEnding::Lf,
                    original_size_bytes: text.len() as u64,
                    is_large_file: true,
                    had_decode_errors: false,
                },
            );
        }

        // 2500行目を更新し並列検索にヒットすることを確認
        mgr.update_line(&buf_id, 2500, "row-2500: CRITICAL_EDITED_EVENT")
            .unwrap();
        let search_res = mgr
            .search_in_buffer(&buf_id, "CRITICAL_EDITED_EVENT", false, true, 100)
            .unwrap();
        assert_eq!(search_res.total_matches, 1);
        assert_eq!(search_res.matches[0].line, 2501);

        // 同一パスへ UTF-8 + CRLF でストリーミング上書き保存
        let path_str = path.to_string_lossy().into_owned();
        let written = mgr
            .save_file(&buf_id, &path_str, None, TextEncoding::Utf8, LineEnding::Crlf)
            .unwrap();
        assert!(written > text.len() as u64);

        let lines_after = mgr.get_lines(&buf_id, 2499, 3).unwrap();
        assert_eq!(lines_after[0], "row-2499: NORMAL payload");
        assert_eq!(lines_after[1], "row-2500: CRITICAL_EDITED_EVENT");
        assert_eq!(lines_after[2], "row-2501: NORMAL payload");

        mgr.close_buffer(&buf_id).unwrap();
        let saved_raw = fs::read_to_string(&path).unwrap();
        assert!(saved_raw.contains("row-2500: CRITICAL_EDITED_EVENT\r\n"));
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn sparse_index_exact_stride_and_empty_and_utf16() {
        // 1. 空ファイルは total_lines = 1
        let empty_path = temp_test_path("empty_file.txt");
        fs::write(&empty_path, b"").unwrap();
        let f_empty = File::open(&empty_path).unwrap();
        // 空ファイルは Mmap を作らず open_file 経由の Rope 動作と整合するか確認
        drop(f_empty);
        let mgr = BufferManager::default();
        let empty_res = mgr
            .open_file(&empty_path.to_string_lossy(), None)
            .unwrap();
        assert_eq!(empty_res.total_lines, 1);
        mgr.close_buffer(&empty_res.buffer_id).unwrap();
        let _ = fs::remove_file(&empty_path);

        // 2. ちょうど 1024 行（SPARSE_STRIDE 境界）と UTF-16LE
        let mut u16_src = String::new();
        for i in 0..1024 {
            u16_src.push_str(&format!("u16-row-{i:04}: 凪テスト\n"));
        }
        let u16_bytes = encode_text(&u16_src, TextEncoding::Utf16Le, LineEnding::Lf);
        let u16_path = temp_test_path("exact_1024_u16le.txt");
        fs::write(&u16_path, &u16_bytes).unwrap();
        let f_u16 = File::open(&u16_path).unwrap();
        let mmap_u16 = unsafe { Mmap::map(&f_u16).unwrap() };
        let mb_u16 = MappedBuffer::from_mmap(mmap_u16, TextEncoding::Utf16Le, LineEnding::Lf);
        assert_eq!(mb_u16.total_lines, 1025);
        assert_eq!(mb_u16.line_index.len(), 2); // 0 と 1024
        let slice = mb_u16.extract_lines(1023, 2, TextEncoding::Utf16Le);
        assert_eq!(slice[0], "u16-row-1023: 凪テスト");
        assert_eq!(slice[1], "");
        drop(mb_u16);
        drop(f_u16);
        let _ = fs::remove_file(&u16_path);
    }

    #[test]
    fn rope_save_file_uses_safe_temp_replacement() {
        let test_dir = std::env::temp_dir().join(format!("nagi_rope_save_{}", std::process::id()));
        let _ = fs::remove_dir_all(&test_dir);
        fs::create_dir_all(&test_dir).unwrap();
        let target = test_dir.join("notes.txt");
        let target_str = target.to_string_lossy().into_owned();

        let mgr = BufferManager::default();
        let buf_id = mgr.create_empty_buffer().unwrap();
        mgr.sync_content(&buf_id, "初期テキスト\n2行目").unwrap();
        mgr.save_file(&buf_id, &target_str, None, TextEncoding::Utf8, LineEnding::Crlf)
            .unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "初期テキスト\r\n2行目");

        // 同一ファイルへの上書き保存後も一時ファイル・バックアップが残らないこと
        mgr.save_file(
            &buf_id,
            &target_str,
            Some("更新テキスト\n最終行"),
            TextEncoding::Utf8,
            LineEnding::Lf,
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "更新テキスト\n最終行");

        let leftovers: Vec<String> = fs::read_dir(&test_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(leftovers, vec!["notes.txt".to_string()]);

        mgr.close_buffer(&buf_id).unwrap();
        let _ = fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn mapped_buffer_incremental_tail_append_and_rotation() {
        let test_dir =
            std::env::temp_dir().join(format!("nagi_tail_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&test_dir);
        fs::create_dir_all(&test_dir).unwrap();
        let path = test_dir.join("server.log");
        let path_str = path.to_string_lossy().into_owned();

        // 2MB 超の初期ログ（1025行以上にしてスパース索引チェックポイントが作られるようにする）
        let mut initial = String::with_capacity(2_200_000);
        let pad = "X".repeat(1500);
        for i in 0..1500 {
            initial.push_str(&format!("log-{i:04}: {pad}\n"));
        }
        fs::write(&path, initial.as_bytes()).unwrap();

        let mgr = BufferManager::default();
        let opened = mgr.open_file(&path_str, Some(TextEncoding::Utf8)).unwrap();
        assert!(opened.is_large_file);
        assert_eq!(opened.total_lines, 1501);

        // 変化なし時は updated: false
        let no_change = mgr.poll_tail_update(&opened.buffer_id).unwrap();
        assert!(!no_change.updated);
        assert!(!no_change.rotated);

        // 末尾へ 600 行追記（SPARSE_STRIDE=1024 の2つ目のチェックポイント 2048 行目を跨ぐ）
        {
            use std::io::Write;
            let mut f = fs::OpenOptions::new().append(true).open(&path).unwrap();
            for i in 1500..2100 {
                writeln!(f, "log-{i:04}: appended_payload").unwrap();
            }
        }

        let appended = mgr.poll_tail_update(&opened.buffer_id).unwrap();
        assert!(appended.updated);
        assert!(!appended.rotated);
        assert_eq!(appended.total_lines, 2101);

        // 既存行も新規追記行も正確に読めること
        let check_old = mgr.get_lines(&opened.buffer_id, 1024, 1).unwrap();
        assert!(check_old[0].starts_with("log-1024:"));
        let check_new = mgr.get_lines(&opened.buffer_id, 2099, 1).unwrap();
        assert_eq!(check_new[0], "log-2099: appended_payload");

        // ファイルサイズ縮小（ローテーション：Windows では mmap 中の truncate が不可のためリネーム＋新規作成を模擬）
        let rotated_archive = test_dir.join("server.log.1");
        fs::rename(&path, &rotated_archive).unwrap();
        fs::write(&path, "rotated-line-0\nrotated-line-1\n").unwrap();
        let rotated = mgr.poll_tail_update(&opened.buffer_id).unwrap();
        assert!(rotated.updated);
        assert!(rotated.rotated);
        assert_eq!(rotated.total_lines, 3);
        let check_rot = mgr.get_lines(&opened.buffer_id, 0, 2).unwrap();
        assert_eq!(check_rot, vec!["rotated-line-0", "rotated-line-1"]);

        mgr.close_buffer(&opened.buffer_id).unwrap();
        let _ = fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn mapped_buffer_tail_handles_zero_byte_truncation() {
        let test_dir =
            std::env::temp_dir().join(format!("nagi_tail_zero_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&test_dir);
        fs::create_dir_all(&test_dir).unwrap();
        let path = test_dir.join("app.log");
        let path_str = path.to_string_lossy().into_owned();

        let mut initial = String::with_capacity(2_200_000);
        let pad = "Y".repeat(1500);
        for i in 0..1500 {
            initial.push_str(&format!("entry-{i:04}: {pad}\n"));
        }
        fs::write(&path, initial.as_bytes()).unwrap();

        let mgr = BufferManager::default();
        let opened = mgr.open_file(&path_str, Some(TextEncoding::Utf8)).unwrap();
        assert!(opened.is_large_file);

        // 0 バイトファイルへのローテーション（Windowsではリネーム＋空ファイル作成で模擬）
        let archive = test_dir.join("app.log.1");
        fs::rename(&path, &archive).unwrap();
        fs::write(&path, b"").unwrap();

        let res = mgr.poll_tail_update(&opened.buffer_id).unwrap();
        assert!(res.updated);
        assert!(res.rotated);
        assert_eq!(res.total_lines, 1);
        assert_eq!(res.total_chars, 0);
        assert_eq!(res.size_bytes, 0);

        // その後 0 バイトから追記されても正常に追従できること
        fs::write(&path, "new-entry\n").unwrap();
        let res2 = mgr.poll_tail_update(&opened.buffer_id).unwrap();
        assert!(res2.updated);
        assert_eq!(res2.total_lines, 2);

        mgr.close_buffer(&opened.buffer_id).unwrap();
        let _ = fs::remove_dir_all(&test_dir);
    }
}
