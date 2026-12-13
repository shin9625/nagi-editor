use ignore::WalkBuilder;
use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryItem {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileItem {
    pub path: String,
    pub rel_path: String,
    pub file_name: String,
    pub size_bytes: u64,
}

/// 指定ディレクトリ直下のファイル・フォルダ一覧を高速取得（フォルダ優先・名前順）
pub fn list_directory_entries(dir_path: &str) -> Result<Vec<DirEntryItem>, String> {
    let path = Path::new(dir_path);
    if !path.exists() || !path.is_dir() {
        return Err(format!("ディレクトリが存在しません: {dir_path}"));
    }

    let read_dir =
        fs::read_dir(path).map_err(|e| format!("ディレクトリの読み取りに失敗しました: {e}"))?;

    let mut items = Vec::new();
    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".git" || name == "node_modules" || name == "target" {
            continue;
        }
        let meta = entry.metadata().ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size_bytes = if is_dir {
            0
        } else {
            meta.as_ref().map(|m| m.len()).unwrap_or(0)
        };
        items.push(DirEntryItem {
            name,
            path: entry.path().to_string_lossy().into_owned(),
            is_dir,
            size_bytes,
        });
    }

    items.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(items)
}

/// クイックオープン用：ワークスペース配下のファイル一覧を再帰的に高速収集
pub fn list_workspace_files(
    root_dir: &str,
    max_files: usize,
) -> Result<Vec<WorkspaceFileItem>, String> {
    let root = Path::new(root_dir);
    if !root.exists() || !root.is_dir() {
        return Err(format!("ディレクトリが存在しません: {root_dir}"));
    }

    let limit = max_files.min(5000);
    if limit == 0 {
        return Ok(Vec::new());
    }

    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .filter_entry(|entry| {
            !entry
                .file_name()
                .to_str()
                .is_some_and(|n| n == ".git" || n == "node_modules" || n == "target")
        });

    let mut items = Vec::new();
    for entry in builder.build().flatten() {
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        let rel_path = path
            .strip_prefix(root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        let file_name = entry.file_name().to_string_lossy().into_owned();
        let size_bytes = entry.metadata().ok().map(|m| m.len()).unwrap_or(0);

        items.push(WorkspaceFileItem {
            path: path.to_string_lossy().into_owned(),
            rel_path,
            file_name,
            size_bytes,
        });

        if items.len() >= limit {
            break;
        }
    }

    items.sort_by(|a, b| a.rel_path.to_lowercase().cmp(&b.rel_path.to_lowercase()));
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_workspace_files_excludes_ignored_dirs_and_respects_limit() {
        let test_dir =
            std::env::temp_dir().join(format!("nagi_ws_files_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&test_dir);
        fs::create_dir_all(test_dir.join("src")).unwrap();
        fs::create_dir_all(test_dir.join(".git")).unwrap();
        fs::create_dir_all(test_dir.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(test_dir.join("target/debug")).unwrap();

        fs::write(test_dir.join("README.md"), "# hello").unwrap();
        fs::write(test_dir.join("src/main.rs"), "fn main() {}").unwrap();
        fs::write(test_dir.join(".git/config"), "[core]").unwrap();
        fs::write(test_dir.join("node_modules/pkg/index.js"), "module.exports = {}").unwrap();
        fs::write(test_dir.join("target/debug/app.exe"), "bin").unwrap();

        let files = list_workspace_files(&test_dir.to_string_lossy(), 100).unwrap();
        let rels: Vec<&str> = files.iter().map(|f| f.rel_path.as_str()).collect();
        assert_eq!(rels, vec!["README.md", "src/main.rs"]);
        assert_eq!(files[0].file_name, "README.md");
        assert_eq!(files[0].size_bytes, 7);

        let limited = list_workspace_files(&test_dir.to_string_lossy(), 1).unwrap();
        assert_eq!(limited.len(), 1);

        let _ = fs::remove_dir_all(&test_dir);
    }
}
