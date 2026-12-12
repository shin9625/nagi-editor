use chardetng::EncodingDetector;
use encoding_rs::{Encoding, EUC_JP, ISO_2022_JP, SHIFT_JIS, UTF_16BE, UTF_16LE, UTF_8};
use serde::{Deserialize, Serialize};

/// サポートする文字エンコーディング
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TextEncoding {
    #[serde(rename = "UTF-8")]
    Utf8,
    #[serde(rename = "UTF-8-BOM")]
    Utf8Bom,
    #[serde(rename = "Shift_JIS")]
    ShiftJis,
    #[serde(rename = "EUC-JP")]
    EucJp,
    #[serde(rename = "UTF-16LE")]
    Utf16Le,
    #[serde(rename = "UTF-16BE")]
    Utf16Be,
    #[serde(rename = "ISO-2022-JP")]
    Iso2022Jp,
}

impl TextEncoding {
    pub fn as_str(&self) -> &'static str {
        match self {
            TextEncoding::Utf8 => "UTF-8",
            TextEncoding::Utf8Bom => "UTF-8-BOM",
            TextEncoding::ShiftJis => "Shift_JIS",
            TextEncoding::EucJp => "EUC-JP",
            TextEncoding::Utf16Le => "UTF-16LE",
            TextEncoding::Utf16Be => "UTF-16BE",
            TextEncoding::Iso2022Jp => "ISO-2022-JP",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.to_ascii_uppercase().as_str() {
            "UTF-8" | "UTF8" => Some(TextEncoding::Utf8),
            "UTF-8-BOM" | "UTF-8 (BOM)" | "UTF8-BOM" => Some(TextEncoding::Utf8Bom),
            "SHIFT_JIS" | "SHIFT-JIS" | "SJIS" | "CP932" => Some(TextEncoding::ShiftJis),
            "EUC-JP" | "EUCJP" => Some(TextEncoding::EucJp),
            "UTF-16LE" | "UTF16LE" => Some(TextEncoding::Utf16Le),
            "UTF-16BE" | "UTF16BE" => Some(TextEncoding::Utf16Be),
            "ISO-2022-JP" | "JIS" => Some(TextEncoding::Iso2022Jp),
            _ => None,
        }
    }

    pub fn to_encoding_rs(&self) -> &'static Encoding {
        match self {
            TextEncoding::Utf8 | TextEncoding::Utf8Bom => UTF_8,
            TextEncoding::ShiftJis => SHIFT_JIS,
            TextEncoding::EucJp => EUC_JP,
            TextEncoding::Utf16Le => UTF_16LE,
            TextEncoding::Utf16Be => UTF_16BE,
            TextEncoding::Iso2022Jp => ISO_2022_JP,
        }
    }

    pub fn bom_bytes(&self) -> &'static [u8] {
        match self {
            TextEncoding::Utf8Bom => &[0xEF, 0xBB, 0xBF],
            TextEncoding::Utf16Le => &[0xFF, 0xFE],
            TextEncoding::Utf16Be => &[0xFE, 0xFF],
            _ => &[],
        }
    }
}

/// BOM を付与せずに単一テキストをエンコード（ストリーミング保存用）
pub fn encode_fragment_no_bom(text: &str, encoding: TextEncoding) -> Vec<u8> {
    match encoding {
        TextEncoding::Utf8 | TextEncoding::Utf8Bom => text.as_bytes().to_vec(),
        TextEncoding::Utf16Le => {
            let mut out = Vec::with_capacity(text.len() * 2);
            for u in text.encode_utf16() {
                out.extend_from_slice(&u.to_le_bytes());
            }
            out
        }
        TextEncoding::Utf16Be => {
            let mut out = Vec::with_capacity(text.len() * 2);
            for u in text.encode_utf16() {
                out.extend_from_slice(&u.to_be_bytes());
            }
            out
        }
        _ => {
            let enc = encoding.to_encoding_rs();
            let (cow, _, _) = enc.encode(text);
            cow.into_owned()
        }
    }
}

/// 改行コード種別
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum LineEnding {
    #[serde(rename = "CRLF")]
    Crlf,
    #[serde(rename = "LF")]
    Lf,
    #[serde(rename = "CR")]
    Cr,
    #[serde(rename = "MIXED")]
    Mixed,
}

impl LineEnding {
    #[allow(dead_code)]
    pub fn sequence(&self) -> &'static str {
        match self {
            LineEnding::Crlf => "\r\n",
            LineEnding::Lf | LineEnding::Mixed => "\n",
            LineEnding::Cr => "\r",
        }
    }
}

/// バイト列から文字エンコーディングを自動判別する（日本語に特化して高精度）
pub fn detect_encoding(bytes: &[u8]) -> TextEncoding {
    // 1. BOM 判定
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return TextEncoding::Utf8Bom;
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return TextEncoding::Utf16Le;
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return TextEncoding::Utf16Be;
    }

    // 空ファイルは UTF-8
    if bytes.is_empty() {
        return TextEncoding::Utf8;
    }

    // 2. 厳密な UTF-8 検証（先頭最大 128KB をチェック・境界でのマルチバイト分断を許容）
    let sample_len = bytes.len().min(131_072);
    let sample = &bytes[..sample_len];
    let valid_utf8_len = match std::str::from_utf8(sample) {
        Ok(s) => Some(s.len()),
        Err(e) if e.error_len().is_none() => Some(e.valid_up_to()),
        Err(_) => None,
    };
    if let Some(valid_len) = valid_utf8_len {
        let valid_sample = &sample[..valid_len];
        // ISO-2022-JP のエスケープシーケンスが含まれるか軽く確認
        if valid_sample
            .windows(3)
            .any(|w| w == [0x1B, b'$', b'B'] || w == [0x1B, b'$', b'@'])
        {
            return TextEncoding::Iso2022Jp;
        }
        return TextEncoding::Utf8;
    }

    // 3. chardetng による自動判別（.jp ドメインヒント付きで Shift_JIS / EUC-JP を高精度認識）
    let mut detector = EncodingDetector::new();
    detector.feed(sample, sample_len == bytes.len());
    let detected = detector.guess(Some(b"jp"), true);

    if detected == SHIFT_JIS {
        TextEncoding::ShiftJis
    } else if detected == EUC_JP {
        TextEncoding::EucJp
    } else if detected == UTF_16LE {
        TextEncoding::Utf16Le
    } else if detected == UTF_16BE {
        TextEncoding::Utf16Be
    } else if detected == ISO_2022_JP {
        TextEncoding::Iso2022Jp
    } else {
        TextEncoding::Utf8
    }
}

/// 指定エンコーディングでバイト列を UTF-8 文字列へデコード
pub fn decode_bytes(bytes: &[u8], encoding: TextEncoding) -> (String, bool) {
    let payload = match encoding {
        TextEncoding::Utf8Bom if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) => &bytes[3..],
        TextEncoding::Utf16Le if bytes.starts_with(&[0xFF, 0xFE]) => &bytes[2..],
        TextEncoding::Utf16Be if bytes.starts_with(&[0xFE, 0xFF]) => &bytes[2..],
        _ => bytes,
    };

    let enc = encoding.to_encoding_rs();
    let (cow, had_errors) = enc.decode_without_bom_handling(payload);
    (cow.into_owned(), had_errors)
}

/// 文字列を指定エンコーディングと改行コードへ変換してバイト列を生成
pub fn encode_text(text: &str, encoding: TextEncoding, line_ending: LineEnding) -> Vec<u8> {
    let normalized = normalize_line_endings(text, line_ending);

    match encoding {
        TextEncoding::Utf8 => normalized.into_bytes(),
        TextEncoding::Utf8Bom => {
            let mut out = Vec::with_capacity(normalized.len() + 3);
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(normalized.as_bytes());
            out
        }
        TextEncoding::Utf16Le => {
            let mut out = Vec::with_capacity(normalized.len() * 2 + 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for u in normalized.encode_utf16() {
                out.extend_from_slice(&u.to_le_bytes());
            }
            out
        }
        TextEncoding::Utf16Be => {
            let mut out = Vec::with_capacity(normalized.len() * 2 + 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for u in normalized.encode_utf16() {
                out.extend_from_slice(&u.to_be_bytes());
            }
            out
        }
        _ => {
            let enc = encoding.to_encoding_rs();
            let (cow, _, _) = enc.encode(&normalized);
            cow.into_owned()
        }
    }
}

/// テキスト内の改行コードを解析（先頭 256KB をサンプリングして高速判定）
pub fn detect_line_ending(text: &str) -> LineEnding {
    let bytes = text.as_bytes();
    let limit = bytes.len().min(262_144);
    let mut crlf = 0usize;
    let mut lf = 0usize;
    let mut cr = 0usize;

    let mut i = 0;
    while i < limit {
        match bytes[i] {
            b'\r' => {
                if i + 1 < limit && bytes[i + 1] == b'\n' {
                    crlf += 1;
                    i += 2;
                    continue;
                } else {
                    cr += 1;
                }
            }
            b'\n' => {
                lf += 1;
            }
            _ => {}
        }
        i += 1;
    }

    let kinds = (crlf > 0) as u8 + (lf > 0) as u8 + (cr > 0) as u8;
    if kinds == 0 {
        // 新規や1行のみのファイルは Windows 環境向け既定として CRLF
        #[cfg(target_os = "windows")]
        return LineEnding::Crlf;
        #[cfg(not(target_os = "windows"))]
        return LineEnding::Lf;
    }
    if kinds > 1 {
        return LineEnding::Mixed;
    }
    if crlf > 0 {
        LineEnding::Crlf
    } else if lf > 0 {
        LineEnding::Lf
    } else {
        LineEnding::Cr
    }
}

/// 内部表現を統一改行コード (\n) に変換（エディタ内部バッファ用）
pub fn to_internal_lf(text: &str) -> String {
    if !text.contains('\r') {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            out.push('\n');
        } else {
            out.push(c);
        }
    }
    out
}

/// 指定した改行コードへ変換
pub fn normalize_line_endings(text: &str, target: LineEnding) -> String {
    let lf = to_internal_lf(text);
    match target {
        LineEnding::Lf | LineEnding::Mixed => lf,
        LineEnding::Crlf => lf.replace('\n', "\r\n"),
        LineEnding::Cr => lf.replace('\n', "\r"),
    }
}

/// バイト列がバイナリファイルか簡易判定（NULバイトの出現をチェック）
pub fn is_likely_binary(bytes: &[u8]) -> bool {
    let check_len = bytes.len().min(8192);
    // UTF-16 BOM がある場合はテキストとみなす
    if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
        return false;
    }
    bytes[..check_len].contains(&0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_shift_jis_and_detect() {
        let sample = "Nagi Editor の日本語エンコーディング自動判別テストです。\r\n二行目のテスト文字列。";
        let bytes = encode_text(sample, TextEncoding::ShiftJis, LineEnding::Crlf);
        assert_eq!(detect_encoding(&bytes), TextEncoding::ShiftJis);
        let (decoded, had_err) = decode_bytes(&bytes, TextEncoding::ShiftJis);
        assert!(!had_err);
        assert_eq!(detect_line_ending(&decoded), LineEnding::Crlf);
        assert_eq!(decoded, sample);
    }

    #[test]
    fn roundtrip_euc_jp_and_utf16le() {
        let sample = "Nagi Editor：EUC-JP と UTF-16LE の変換検証\n次の行";
        let euc_bytes = encode_text(sample, TextEncoding::EucJp, LineEnding::Lf);
        let (euc_dec, err1) = decode_bytes(&euc_bytes, TextEncoding::EucJp);
        assert!(!err1);
        assert_eq!(euc_dec, sample);

        let u16_bytes = encode_text(sample, TextEncoding::Utf16Le, LineEnding::Lf);
        assert_eq!(detect_encoding(&u16_bytes), TextEncoding::Utf16Le);
        assert!(!is_likely_binary(&u16_bytes));
        let (u16_dec, err2) = decode_bytes(&u16_bytes, TextEncoding::Utf16Le);
        assert!(!err2);
        assert_eq!(u16_dec, sample);
    }

    #[test]
    fn detect_mixed_line_endings() {
        assert_eq!(detect_line_ending("a\r\nb\nc"), LineEnding::Mixed);
        assert_eq!(detect_line_ending("a\nb\nc"), LineEnding::Lf);
        assert_eq!(detect_line_ending("a\rb\rc"), LineEnding::Cr);
    }

    #[test]
    fn detect_utf8_split_at_128kb_boundary() {
        let mut bytes = vec![b'a'; 131_071];
        bytes.extend_from_slice("あ".as_bytes()); // 128KB境界(131,072)を跨ぐ3バイトUTF-8文字
        assert_eq!(detect_encoding(&bytes), TextEncoding::Utf8);
    }
}
