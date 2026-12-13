use crate::buffer::{BufferManager, BufferSearchResult, BufferStats, OpenFileResult, TailUpdateResult};
use crate::diff::{compute_diff, DiffResult};
use crate::encoding::{
    decode_bytes, detect_encoding, to_internal_lf, LineEnding, TextEncoding,
};
use crate::fs_tree::{
    list_directory_entries, list_workspace_files as collect_workspace_files, DirEntryItem,
    WorkspaceFileItem,
};
use crate::grep::{
    run_parallel_grep, run_parallel_grep_replace, run_parallel_grep_replace_preview,
    GrepReplacePreviewResponse, GrepReplaceRequest, GrepReplaceResponse, GrepRequest, GrepResponse,
};
use crate::hex::{read_file_hex_dump, text_to_hex_dump, HexDumpResult};
use crate::outline::{parse_outline, OutlineItem};
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::UNIX_EPOCH;
use tauri::State;

pub struct LaunchArgs(pub Vec<String>);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMetaStamp {
    pub exists: bool,
    pub modified_ms: u128,
    pub size_bytes: u64,
}

#[tauri::command]
pub fn open_file(
    state: State<'_, BufferManager>,
    path: String,
    encoding: Option<String>,
) -> Result<OpenFileResult, String> {
    let forced = encoding
        .as_deref()
        .and_then(TextEncoding::from_name);
    state.open_file(&path, forced)
}

#[tauri::command]
pub fn create_empty_buffer(state: State<'_, BufferManager>) -> Result<String, String> {
    state.create_empty_buffer()
}

#[tauri::command]
pub fn close_buffer(state: State<'_, BufferManager>, buffer_id: String) -> Result<(), String> {
    state.close_buffer(&buffer_id)
}

#[tauri::command]
pub fn get_lines(
    state: State<'_, BufferManager>,
    buffer_id: String,
    start_line: usize,
    count: usize,
) -> Result<Vec<String>, String> {
    state.get_lines(&buffer_id, start_line, count)
}

#[tauri::command]
pub fn update_line(
    state: State<'_, BufferManager>,
    buffer_id: String,
    line_idx: usize,
    new_text: String,
) -> Result<BufferStats, String> {
    state.update_line(&buffer_id, line_idx, &new_text)
}

#[tauri::command]
pub fn sync_content(
    state: State<'_, BufferManager>,
    buffer_id: String,
    content: String,
) -> Result<BufferStats, String> {
    state.sync_content(&buffer_id, &content)
}

#[tauri::command]
pub fn save_file(
    state: State<'_, BufferManager>,
    buffer_id: String,
    path: String,
    content: Option<String>,
    encoding: String,
    line_ending: String,
) -> Result<u64, String> {
    let enc = TextEncoding::from_name(&encoding)
        .ok_or_else(|| format!("未対応の文字コードです: {encoding}"))?;
    let eol = match line_ending.to_ascii_uppercase().as_str() {
        "CRLF" => LineEnding::Crlf,
        "LF" => LineEnding::Lf,
        "CR" => LineEnding::Cr,
        _ => LineEnding::Lf,
    };
    state.save_file(&buffer_id, &path, content.as_deref(), enc, eol)
}

#[tauri::command]
pub fn search_in_buffer(
    state: State<'_, BufferManager>,
    buffer_id: String,
    query: String,
    is_regex: bool,
    case_sensitive: bool,
    max_results: Option<usize>,
) -> Result<BufferSearchResult, String> {
    state.search_in_buffer(
        &buffer_id,
        &query,
        is_regex,
        case_sensitive,
        max_results.unwrap_or(2000),
    )
}

#[tauri::command]
pub async fn grep_folder(request: GrepRequest) -> Result<GrepResponse, String> {
    tauri::async_runtime::spawn_blocking(move || run_parallel_grep(&request))
        .await
        .map_err(|e| format!("並列Grepの実行に失敗しました: {e}"))?
}

#[tauri::command]
pub async fn grep_replace_folder(
    request: GrepReplaceRequest,
) -> Result<GrepReplaceResponse, String> {
    tauri::async_runtime::spawn_blocking(move || run_parallel_grep_replace(&request))
        .await
        .map_err(|e| format!("並列Grep置換の実行に失敗しました: {e}"))?
}

#[tauri::command]
pub async fn grep_replace_preview(
    request: GrepReplaceRequest,
) -> Result<GrepReplacePreviewResponse, String> {
    tauri::async_runtime::spawn_blocking(move || run_parallel_grep_replace_preview(&request))
        .await
        .map_err(|e| format!("並列Grep置換プレビューの実行に失敗しました: {e}"))?
}

#[tauri::command]
pub fn get_outline(text: String, language: String) -> Vec<OutlineItem> {
    parse_outline(&text, &language)
}

#[tauri::command]
pub fn diff_texts(old_text: String, new_text: String) -> DiffResult {
    compute_diff(&old_text, &new_text)
}

#[tauri::command]
pub fn diff_against_disk(
    state: State<'_, BufferManager>,
    buffer_id: String,
    current_text: Option<String>,
) -> Result<DiffResult, String> {
    let disk_text = state.read_disk_text(&buffer_id)?;
    let target_text = match current_text {
        Some(t) => t,
        None => state.get_full_text(&buffer_id)?,
    };
    Ok(compute_diff(&disk_text, &target_text))
}

fn read_text_for_diff(path_str: &str) -> Result<String, String> {
    const MAX_DIFF_FILE_BYTES: u64 = 32 * 1024 * 1024;
    let p = Path::new(path_str);
    if !p.exists() || !p.is_file() {
        return Err(format!("比較対象ファイルが存在しません: {path_str}"));
    }
    let meta = fs::metadata(p)
        .map_err(|e| format!("ファイル情報の取得に失敗しました ({path_str}): {e}"))?;
    if meta.len() > MAX_DIFF_FILE_BYTES {
        return Err(format!(
            "比較対象ファイルサイズが上限(32MB)を超えています: {path_str}"
        ));
    }
    let raw = fs::read(p)
        .map_err(|e| format!("ファイルの読み込みに失敗しました ({path_str}): {e}"))?;
    if crate::encoding::is_likely_binary(&raw) {
        return Err(format!("バイナリファイルはテキスト差分比較できません: {path_str}"));
    }
    let enc = detect_encoding(&raw);
    let (decoded, _) = decode_bytes(&raw, enc);
    Ok(to_internal_lf(&decoded))
}

#[tauri::command]
pub async fn diff_two_files(path_a: String, path_b: String) -> Result<DiffResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let text_a = read_text_for_diff(&path_a)?;
        let text_b = read_text_for_diff(&path_b)?;
        Ok(compute_diff(&text_a, &text_b))
    })
    .await
    .map_err(|e| format!("2ファイルDiff比較の実行に失敗しました: {e}"))?
}

#[tauri::command]
pub fn poll_tail_update(
    state: State<'_, BufferManager>,
    buffer_id: String,
) -> Result<TailUpdateResult, String> {
    state.poll_tail_update(&buffer_id)
}

#[tauri::command]
pub fn list_directory(dir_path: String) -> Result<Vec<DirEntryItem>, String> {
    list_directory_entries(&dir_path)
}

#[tauri::command]
pub async fn list_workspace_files(
    root_dir: String,
    max_files: Option<usize>,
) -> Result<Vec<WorkspaceFileItem>, String> {
    let limit = max_files.unwrap_or(5000);
    tauri::async_runtime::spawn_blocking(move || collect_workspace_files(&root_dir, limit))
        .await
        .map_err(|e| format!("ワークスペースファイル一覧の取得に失敗しました: {e}"))?
}

/// ポータブル設定 JSON 読込（安全のため上限 4MB）
#[tauri::command]
pub fn read_json_file(path: String) -> Result<String, String> {
    const MAX_JSON_BYTES: u64 = 4 * 1024 * 1024;
    let p = Path::new(&path);
    if !p.exists() || !p.is_file() {
        return Err(format!("JSONファイルが存在しません: {path}"));
    }
    let meta = fs::metadata(p)
        .map_err(|e| format!("ファイル情報の取得に失敗しました: {e}"))?;
    if meta.len() > MAX_JSON_BYTES {
        return Err(format!(
            "JSONファイルサイズが上限(4MB)を超えています: {} bytes",
            meta.len()
        ));
    }
    let bytes = fs::read(p).map_err(|e| format!("JSONファイルの読み込みに失敗しました: {e}"))?;
    if bytes.len() as u64 > MAX_JSON_BYTES {
        return Err("JSONファイルサイズが上限(4MB)を超えています".to_string());
    }
    String::from_utf8(bytes)
        .map_err(|e| format!("JSONファイルをUTF-8として解釈できませんでした: {e}"))
}

/// ポータブル設定 JSON 書込（親ディレクトリ自動作成・UTF-8）
#[tauri::command]
pub fn write_json_file(path: String, content: String) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("親ディレクトリの作成に失敗しました: {e}"))?;
        }
    }
    fs::write(p, content.as_bytes())
        .map_err(|e| format!("JSONファイルの書き込みに失敗しました: {e}"))
}

#[tauri::command]
pub fn get_file_hex_dump(
    path: String,
    offset: u64,
    length: usize,
) -> Result<HexDumpResult, String> {
    read_file_hex_dump(&path, offset, length)
}

#[tauri::command]
pub fn get_text_hex_dump(
    text: String,
    encoding: String,
    line_ending: String,
    max_bytes: Option<usize>,
) -> Result<HexDumpResult, String> {
    let enc = TextEncoding::from_name(&encoding)
        .ok_or_else(|| format!("未対応の文字コードです: {encoding}"))?;
    let eol = match line_ending.to_ascii_uppercase().as_str() {
        "CRLF" => LineEnding::Crlf,
        "CR" => LineEnding::Cr,
        _ => LineEnding::Lf,
    };
    Ok(text_to_hex_dump(
        &text,
        enc,
        eol,
        max_bytes.unwrap_or(16384),
    ))
}

/// 起動時のコマンドライン引数（エクスプローラの「プログラムから開く」やファイル関連付け経由）を取得
#[tauri::command]
pub fn get_launch_args(args: State<'_, LaunchArgs>) -> Vec<String> {
    args.0.clone()
}

/// ファイルの更新時刻（ms）とサイズを高速取得（外部変更検知 & Tail モード用）
#[tauri::command]
pub fn get_file_stamp(path: String) -> FileMetaStamp {
    match fs::metadata(&path) {
        Ok(meta) => {
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis())
                .unwrap_or(0);
            FileMetaStamp {
                exists: true,
                modified_ms,
                size_bytes: meta.len(),
            }
        }
        Err(_) => FileMetaStamp {
            exists: false,
            modified_ms: 0,
            size_bytes: 0,
        },
    }
}

/// 指定ファイルを OS のファイルマネージャ（Windows エクスプローラ等）で選択表示
#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("ファイルが存在しません: {path}"));
    }
    let canonical = fs::canonicalize(p)
        .map_err(|e| format!("パスの正規化に失敗しました: {e}"))?;
    let safe_path = {
        let s = canonical.to_string_lossy().into_owned();
        #[cfg(target_os = "windows")]
        {
            // explorer.exe は \\?\ 拡張パスプレフィックスを解釈できないため除去する
            if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
                format!(r"\\{unc}")
            } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
                stripped.to_string()
            } else {
                s
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            s
        }
    };
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{safe_path}"))
            .spawn()
            .map_err(|e| format!("エクスプローラの起動に失敗しました: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", &safe_path])
            .spawn()
            .map_err(|e| format!("Finder の起動に失敗しました: {e}"))?;
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let dir = canonical.parent().unwrap_or(&canonical);
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("ファイルマネージャの起動に失敗しました: {e}"))?;
    }
    Ok(())
}
