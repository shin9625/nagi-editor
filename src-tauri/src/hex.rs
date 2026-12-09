use crate::encoding::{encode_text, LineEnding, TextEncoding};
use serde::Serialize;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HexRow {
    pub offset: String,
    pub hex_bytes: Vec<String>,
    pub ascii: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HexDumpResult {
    pub rows: Vec<HexRow>,
    pub total_bytes: u64,
    pub offset: u64,
    pub length: usize,
}

/// バイト列から 16 バイトごとの 16進ダンプ行を生成
pub fn build_hex_rows(bytes: &[u8], base_offset: u64) -> Vec<HexRow> {
    let mut rows = Vec::with_capacity((bytes.len() + 15) / 16);
    for (idx, chunk) in bytes.chunks(16).enumerate() {
        let offset = format!("{:08X}", base_offset + (idx as u64) * 16);
        let hex_bytes = chunk.iter().map(|b| format!("{b:02X}")).collect();
        let ascii: String = chunk
            .iter()
            .map(|&b| {
                if (0x20..=0x7E).contains(&b) {
                    b as char
                } else {
                    '.'
                }
            })
            .collect();
        rows.push(HexRow {
            offset,
            hex_bytes,
            ascii,
        });
    }
    rows
}

/// ローカルファイルの指定オフセットから 16進ダンプを取得（巨大ファイルでも高速）
pub fn read_file_hex_dump(path: &str, offset: u64, length: usize) -> Result<HexDumpResult, String> {
    let mut file = File::open(path).map_err(|e| format!("ファイルを開けませんでした: {e}"))?;
    let total_bytes = file
        .metadata()
        .map_err(|e| format!("メタデータ取得失敗: {e}"))?
        .len();

    let safe_len = length.min(65536);
    if offset >= total_bytes {
        return Ok(HexDumpResult {
            rows: Vec::new(),
            total_bytes,
            offset,
            length: 0,
        });
    }

    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("シークに失敗しました: {e}"))?;
    let mut buf = vec![0u8; safe_len];
    let n = file
        .read(&mut buf)
        .map_err(|e| format!("読み取りに失敗しました: {e}"))?;
    buf.truncate(n);

    Ok(HexDumpResult {
        rows: build_hex_rows(&buf, offset),
        total_bytes,
        offset,
        length: n,
    })
}

/// 編集中テキストを指定文字コード・改行コードでエンコードした実バイト列を 16進ダンプ化
/// （Shift_JIS / UTF-16LE / EUC-JP 等のバイト表現確認に最適）
pub fn text_to_hex_dump(
    text: &str,
    encoding: TextEncoding,
    line_ending: LineEnding,
    max_bytes: usize,
) -> HexDumpResult {
    let bytes = encode_text(text, encoding, line_ending);
    let total_bytes = bytes.len() as u64;
    let slice_len = bytes.len().min(max_bytes.min(65536));
    HexDumpResult {
        rows: build_hex_rows(&bytes[..slice_len], 0),
        total_bytes,
        offset: 0,
        length: slice_len,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_dump_encodes_shift_jis_correctly() {
        // 「あ」は Shift_JIS で 0x82 0xA0
        let res = text_to_hex_dump("あ", TextEncoding::ShiftJis, LineEnding::Lf, 64);
        assert_eq!(res.total_bytes, 2);
        assert_eq!(res.rows.len(), 1);
        assert_eq!(res.rows[0].hex_bytes, vec!["82", "A0"]);
    }

    #[test]
    fn hex_dump_encodes_utf8_bom_correctly() {
        let res = text_to_hex_dump("A", TextEncoding::Utf8Bom, LineEnding::Lf, 64);
        assert_eq!(res.rows[0].hex_bytes, vec!["EF", "BB", "BF", "41"]);
        assert_eq!(res.rows[0].ascii, "...A");
    }
}
