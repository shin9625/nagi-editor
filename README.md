# Nagi Editor（凪エディタ）

[![CI](https://github.com/shin9625/nagi-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/shin9625/nagi-editor/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/shin9625/nagi-editor?color=0071e3&label=Download)](https://github.com/shin9625/nagi-editor/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6.svg)](https://github.com/shin9625/nagi-editor/releases/latest)

**Nagi Editor** は、**Rust + Tauri v2 + Vanilla TypeScript + CodeMirror 6** で開発した、静謐で超軽量・超高速の日本語テキストエディタです。

単一実行ファイルは **約 5 MB**。静かで洗練されたモダン UI の中に、Rust 製 Rope 巨大ファイルエンジン・日本語文字コード自動判別・不可視文字表示・マルチコア並列 Grep・ブックマーク・CSV 縦列揃え・16進バイナリダンプ・Markdown ライブプレビューを標準搭載しています。

---

## ダウンロード・インストール（Windows 10 / 11）

**[▶ 最新版を GitHub Releases からダウンロード](https://github.com/shin9625/nagi-editor/releases/latest)**

| 形式 | ファイル名 | 特徴 |
| :--- | :--- | :--- |
| **インストーラ版（おすすめ）** | `nagi-editor-v*-windows-x64-setup.exe` | 管理者権限不要。ウィザード形式でインストール・スタートメニュー登録まで完了します。 |
| **ポータブル版** | `nagi-editor-v*-windows-x64-portable.zip` | 展開して `nagi-editor.exe` を起動するだけですぐに使えます。 |

### 初回起動時の Windows SmartScreen について
コード署名証明書の審査・適用前や新規リリース直後のバイナリを起動した際、Windows Defender SmartScreen の確認画面が表示される場合があります。

1. 確認画面の **「詳細情報」** をクリック
2. 表示された **「実行」** をクリック

本ソフトウェアは完全オープンソースであり、すべての公式バイナリは GitHub Actions 上で公開ソースコードから自動ビルドされています。改ざんがないことは以下のコマンドで検証できます（詳細は [SECURITY.md](SECURITY.md) / [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md) を参照）。

```powershell
# SHA-256 ハッシュ検証（リリースページの SHA256SUMS.txt と照合）
Get-FileHash .\nagi-editor-v0.4.0-windows-x64-portable.zip -Algorithm SHA256

# GitHub 公式 SLSA ビルド来歴証明の検証
gh attestation verify .\nagi-editor-v0.4.0-windows-x64-portable.zip --repo shin9625/nagi-editor
```

---

## 主な機能

| カテゴリ | 機能 |
| :--- | :--- |
| **超軽量・高速設計** | Tauri v2 + フレームワークレス UI（バイナリ約 5 MB）。LTO + strip 最適化済み。 |
| **大容量ファイル対応** | **2MB 超〜GB 級** のファイルは Rust `ropey::Rope` + `memmap2` 仮想ビューポートへ自動切替。数百万行も快適スクロール＆正規表現検索。 |
| **日本語文字コード** | `UTF-8` / `UTF-8-BOM` / `Shift_JIS (CP932)` / `EUC-JP` / `UTF-16LE` / `UTF-16BE` / `ISO-2022-JP` を自動判別・変換保存・再読込。改行コード（`CRLF`/`LF`/`CR`/混在）変換対応。 |
| **不可視文字の可視化** | 全角スペース・半角スペース・タブ・改行記号・`[EOF]` をリアルタイム表示。 |
| **正規表現検索・置換** | `Ctrl+F` / `Ctrl+R` のフローティング検索カード。全件常時ハイライト、マルチライン `^` / `$`、`\n` / `\t` / `$1` 後方参照、一致行の新タブ抽出に対応。 |
| **並列 Grep & 一括置換** | `ignore` + `rayon` によるマルチコア並列フォルダ検索。Shift_JIS / UTF-8 混在フォルダも自動判別し、元の文字コード・改行コードを維持して一括置換。 |
| **高度編集・整形** | 矩形選択（`Alt+ドラッグ`）・マルチカーソル（`Ctrl+D`）・矩形ペースト・連番挿入・行頭/行末一括挿入・全角⇔半角・昇順/降順ソート・重複行/空行削除。 |
| **ブックマーク（栞）** | `Ctrl+F2`（またはガタークリック）で栞設定、`F2`/`Shift+F2` 移動、栞行だけ新タブ抽出・一括削除。 |
| **CSV / TSV 対応** | 検索・ソート可能なテーブルビュー（`Ctrl+Shift+T`）＋ 全角/半角幅を考慮した縦列揃え整形。 |
| **開発・運用支援** | 16進バイナリダンプ（Hex Viewer）・Markdown ライブプレビュー・JSON 整形/圧縮/構文チェック・外部変更検知＆ログ自動追従（Tail モード）・Diff 比較・アウトライン・フォルダツリー・キーボードマクロ。 |
| **快適な UX** | ウィンドウ幅リアルタイム折り返し / 固定桁折り返し / 折り返しなし、集中モード（`F11`）、セッション自動復元、最近開いたファイル履歴、タブ右クリックメニュー、フォント選択、キーバインドカスタマイズ、3 テーマ（Midnight / Porcelain / Obsidian）。 |

---

## ソースからビルドする（開発者向け）

```powershell
# 1. フロントエンドのインストール & ビルド
npm install
npm run build

# 2. Rust コアエンジンのユニットテスト
cd src-tauri
cargo test --lib

# 3. スタンドアロン実行ファイルのビルド
cargo build --release --features custom-protocol
# 生成先: src-tauri/target/release/nagi-editor.exe
```

---

## セキュリティ・プライバシー・コード署名
- **プライバシー**: 本ソフトウェアは、ユーザーが明示的に要求しない限り、外部ネットワークへ一切の情報を送信しません。
- **コード署名ポリシー**: [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md) / [docs/CODE_SIGNING.md](docs/CODE_SIGNING.md)
- **ライセンス**: [MIT License](LICENSE)

## Code signing policy
Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- **Code Signing Policy & Team Roles**: See [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md)
- **Privacy Policy**: This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.
