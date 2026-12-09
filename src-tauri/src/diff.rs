use serde::Serialize;
use similar::{ChangeTag, TextDiff};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub tag: String, // "equal" | "insert" | "delete"
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffResult {
    pub lines: Vec<DiffLine>,
    pub insertions: usize,
    pub deletions: usize,
    pub unchanged: usize,
}

/// 2つのテキストの行単位 Diff を高速計算
pub fn compute_diff(old_text: &str, new_text: &str) -> DiffResult {
    let diff = TextDiff::from_lines(old_text, new_text);
    let mut lines = Vec::new();
    let mut insertions = 0usize;
    let mut deletions = 0usize;
    let mut unchanged = 0usize;

    for change in diff.iter_all_changes() {
        let tag = match change.tag() {
            ChangeTag::Equal => {
                unchanged += 1;
                "equal"
            }
            ChangeTag::Insert => {
                insertions += 1;
                "insert"
            }
            ChangeTag::Delete => {
                deletions += 1;
                "delete"
            }
        };

        lines.push(DiffLine {
            tag: tag.to_string(),
            old_line: change.old_index().map(|i| i + 1),
            new_line: change.new_index().map(|i| i + 1),
            content: change.value().trim_end_matches(['\r', '\n']).to_string(),
        });
    }

    DiffResult {
        lines,
        insertions,
        deletions,
        unchanged,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_counts_changes_accurately() {
        let old = "line1\nline2\nline3\n";
        let new = "line1\nline2_mod\nline3\nline4\n";
        let res = compute_diff(old, new);
        assert_eq!(res.unchanged, 2);
        assert_eq!(res.deletions, 1);
        assert_eq!(res.insertions, 2);
    }
}
