use serde::Serialize;
use similar::{ChangeTag, TextDiff};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InlineDiffSpan {
    pub tag: String, // "equal" | "insert" | "delete"
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub tag: String, // "equal" | "insert" | "delete"
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inline_changes: Option<Vec<InlineDiffSpan>>,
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
            inline_changes: None,
        });
    }

    annotate_inline_changes(&mut lines);

    DiffResult {
        lines,
        insertions,
        deletions,
        unchanged,
    }
}

/// 連続する delete / insert が同じ行数で並ぶ箇所に文字単位のインライン変更を付与
fn annotate_inline_changes(lines: &mut [DiffLine]) {
    const MAX_INLINE_CHARS: usize = 2000;
    let len = lines.len();
    let mut i = 0;

    while i < len {
        if lines[i].tag != "delete" {
            i += 1;
            continue;
        }
        let del_start = i;
        while i < len && lines[i].tag == "delete" {
            i += 1;
        }
        let del_end = i;

        let ins_start = i;
        while i < len && lines[i].tag == "insert" {
            i += 1;
        }
        let ins_end = i;

        let del_count = del_end - del_start;
        let ins_count = ins_end - ins_start;
        if del_count > 0 && del_count == ins_count {
            for k in 0..del_count {
                let old_text = &lines[del_start + k].content;
                let new_text = &lines[ins_start + k].content;
                if old_text.chars().count() <= MAX_INLINE_CHARS
                    && new_text.chars().count() <= MAX_INLINE_CHARS
                {
                    let (del_spans, ins_spans) = compute_char_diff_spans(old_text, new_text);
                    lines[del_start + k].inline_changes = Some(del_spans);
                    lines[ins_start + k].inline_changes = Some(ins_spans);
                }
            }
        }
    }
}

fn compute_char_diff_spans(
    old_text: &str,
    new_text: &str,
) -> (Vec<InlineDiffSpan>, Vec<InlineDiffSpan>) {
    let char_diff = TextDiff::from_chars(old_text, new_text);
    let mut del_spans = Vec::new();
    let mut ins_spans = Vec::new();

    for change in char_diff.iter_all_changes() {
        let val = change.value();
        match change.tag() {
            ChangeTag::Equal => {
                push_merged_span(&mut del_spans, "equal", val);
                push_merged_span(&mut ins_spans, "equal", val);
            }
            ChangeTag::Delete => {
                push_merged_span(&mut del_spans, "delete", val);
            }
            ChangeTag::Insert => {
                push_merged_span(&mut ins_spans, "insert", val);
            }
        }
    }

    (del_spans, ins_spans)
}

fn push_merged_span(spans: &mut Vec<InlineDiffSpan>, tag: &str, text: &str) {
    if let Some(last) = spans.last_mut() {
        if last.tag == tag {
            last.text.push_str(text);
            return;
        }
    }
    spans.push(InlineDiffSpan {
        tag: tag.to_string(),
        text: text.to_string(),
    });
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

    #[test]
    fn diff_computes_inline_char_changes_for_paired_lines() {
        let old = "const timeout = 1000;\nkeep\n";
        let new = "const timeout = 2500;\nkeep\n";
        let res = compute_diff(old, new);

        let del_line = res.lines.iter().find(|l| l.tag == "delete").unwrap();
        let ins_line = res.lines.iter().find(|l| l.tag == "insert").unwrap();

        let del_spans = del_line.inline_changes.as_ref().expect("delete inline spans");
        let ins_spans = ins_line.inline_changes.as_ref().expect("insert inline spans");

        assert!(del_spans
            .iter()
            .any(|s| s.tag == "delete" && s.text.contains('1')));
        assert!(ins_spans
            .iter()
            .any(|s| s.tag == "insert" && s.text.contains("25")));

        // 2,000 文字超の長大行は計算爆発防止のため inline_changes を付与しない
        let long_old = format!("{}_A\n", "x".repeat(2005));
        let long_new = format!("{}_B\n", "x".repeat(2005));
        let long_res = compute_diff(&long_old, &long_new);
        assert!(long_res.lines.iter().all(|l| l.inline_changes.is_none()));
    }
}
