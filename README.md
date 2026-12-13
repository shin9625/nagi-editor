# Nagi Editor（凪エディタ）

**日本語** | [English](README.en.md)

[![CI](https://github.com/shin9625/nagi-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/shin9625/nagi-editor/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/shin9625/nagi-editor?color=0071e3&label=Download)](https://github.com/shin9625/nagi-editor/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6.svg)](https://github.com/shin9625/nagi-editor/releases/latest)

**わずか約 5 MB。50 万行の巨大ログも一瞬で開き、79 ms で検索。**  
**Nagi Editor** は、**Rust + Tauri v2 + Vanilla TypeScript + CodeMirror 6** で開発した、静謐で超軽量・超高速の日本語テキストエディタです。

![Nagi Editor — Midnight ダークテーマ（アウトライン・不可視文字・正規表現フローティング置換）](docs/images/screenshot-midnight.png)

---

## Nagi Editor の 5 つの強み

### 1. 約 5 MB の超軽量設計 ＆ 爆速起動
重い Electron ランタイムを使わず、Rust ネイティブバックエンド + OS 標準 WebView2 + フレームワークレス UI で構築。単一実行ファイルは **約 5.2 MB** で、ダブルクリックから瞬時に立ち上がります。

### 2. 5 GB〜数十 GB の超巨大ファイルもゼロコピーで瞬時に開く
2 MB を超えるファイルを開くと、自動で Rust 製 **ゼロコピー `mmap` + スパース行索引エンジン** へ切替。ファイル全体をメモリへ読み込まず可視行だけをリアルタイムデコードして描画するため、**5 GB〜数十 GB 級の巨大なログや CSV でも極小メモリのまま瞬時に開き**、マルチコア並列検索（50 万行で 79 ms）やインライン編集・ストリーミング保存までこなします。

![Nagi Editor — 50 万行（66.45 MB）を Rope 仮想エンジンで表示＆79 ms 高速検索](docs/images/screenshot-largefile.png)

### 3. 洗練されたモダン UI ＆ 快適な執筆体験
カスタムタイトルバー統合により、ノイズを削ぎ落とした静かで美しいデザインを実現。**Midnight（ダーク） / Porcelain（ライト） / Kinari（和紙調・低グレア） / Obsidian（漆黒）** の 4 テーマをワンクリックで切り替えられ、**クイックオープン（`Ctrl+P` / `@` シンボル移動）**・**統合設定（`Ctrl+,`）**・**文字数詳細／400 字原稿用紙統計**・**スニペット Tab 展開**・**Markdown リアルタイムプレビュー（2 ペイン）＆ 単一 HTML 出力**・**印刷 / PDF 出力**・**集中モード（`F11`）** を備えています。

![Nagi Editor — Porcelain ライトテーマ ＆ Markdown リアルタイムプレビュー 2 ペイン](docs/images/screenshot-porcelain.png)

### 4. 日本語実務 ＆ グローバル（日英バイリンガル UI）両対応
- **インストーラ ＆ アプリの完全日英対応**: インストーラ起動時に言語（English / 日本語）を選択でき、アプリ初回起動時は OS 言語を自動判定。ステータスバー右下の `JA / EN` ボタンやコマンドパレットからいつでもワンクリックで切り替えられます。
- **文字コード自動判別・変換**: `UTF-8` / `UTF-8-BOM` / `Shift_JIS (CP932)` / `EUC-JP` / `UTF-16LE` / `UTF-16BE` / `ISO-2022-JP`、改行コード（`CRLF` / `LF` / `CR` / 混在）に完全対応。
- **不可視文字の可視化**: 全角スペース（`□`）・半角スペース・タブ・改行記号・`[EOF]` をリアルタイム表示。
- **マルチコア並列 Grep ＆ 一括置換**: `ignore` + `rayon` によるフォルダ横断の高速検索＆文字コード維持一括置換。
- **データ・開発支援**: CSV/TSV テーブルビュー（検索・ソート）＆全角幅対応の縦列揃え、ブックマーク（栞）管理＆栞行抽出、矩形選択・マルチカーソル、16 進バイナリダンプ、JSON 整形・検証、Diff 差分比較、ログ自動追従（Tail モード）、アウトライン、キーボードマクロ。

### 5. 完全オフライン ＆ 厳格なセキュリティ設計
- **外部通信・テレメトリ完全ゼロ**: 編集内容や設定が外部へ送信されることは一切ありません。
- **厳格な CSP ＆ 最小権限**: WebView 側で外部通信・任意スクリプト実行を遮断し、Tauri 権限も最小限に限定しています。

---

## ダウンロード・インストール（Windows 10 / 11 x64）

**[▶ 最新版を GitHub Releases からダウンロード](https://github.com/shin9625/nagi-editor/releases/latest)**

| 形式 | ファイル名 | 特徴 |
| :--- | :--- | :--- |
| **インストーラ版（おすすめ）** | `nagi-editor-v*-windows-x64-setup.exe` | 管理者権限不要。ウィザード形式でインストール・スタートメニュー登録まで自動完了します。 |
| **ポータブル版** | `nagi-editor-v*-windows-x64-portable.zip` | インストール不要。展開して `nagi-editor.exe` をダブルクリックするだけですぐに使えます。 |

---

## ⚠️ 初回起動時の Windows 警告（SmartScreen）について（必読）

> [!IMPORTANT]
> **初回起動時に「Windows によって PC が保護されました」という青い警告画面が表示されます。**
>
> 本ソフトウェアは個人開発の無料オープンソースソフトウェアであり、**現時点では有料のデジタル署名（コード署名証明書）を付与していません**。Windows Defender SmartScreen は、デジタル署名がない新しい実行ファイルに対して一律で警告画面を表示する仕様となっています（ウイルス検知ではありません）。

### 起動手順（初回のみ）
1. 「Windows によって PC が保護されました」という画面が表示されたら、左側の **「詳細情報」** をクリックします。
2. アプリ名が `nagi-editor-...` であることを確認します。
3. 下部に現れる **「実行」** ボタンをクリックします（2 回目以降は警告なしで起動します）。

### 安全性を確認していただくための 4 つの仕組み
デジタル署名がない状態でも安心してご利用いただけるよう、以下を公開・提供しています：

1. **100% 公開ソースコード ＆ GitHub Actions 自動ビルド**  
   配布バイナリは開発者の手元ではなく、GitHub 公式サーバー上の公開ワークフロー（`.github/workflows/release.yml`）で本リポジトリのコードから自動ビルドされています。
2. **GitHub 公式ビルド来歴証明（SLSA Attestation）での検証**  
   ダウンロードしたファイルが改ざんされていない正規の GitHub Actions ビルドであることを、以下のコマンドで暗号学的に検証できます：
   ```powershell
   gh attestation verify .\nagi-editor-v0.7.0-windows-x64-portable.zip --repo shin9625/nagi-editor
   ```
3. **SHA-256 チェックサム検証**  
   リリースページの `SHA256SUMS.txt` とハッシュ値が一致することを確認できます：
   ```powershell
   Get-FileHash .\nagi-editor-v0.7.0-windows-x64-portable.zip -Algorithm SHA256
   ```
4. **ご自身でソースコードからビルド可能**  
   配布バイナリを使わず、下のビルド手順でローカル環境から直接 `.exe` を生成して利用することもできます。

---

## 主な機能一覧

| カテゴリ | 機能 |
| :--- | :--- |
| **超軽量・高速設計** | Tauri v2 + フレームワークレス UI（単体約 5.2 MB）。LTO + strip 最適化済み。 |
| **大容量ファイル対応** | **2 MB 超〜5 GB / 数十 GB 級** のファイルは Rust ゼロコピー `mmap` + スパース行索引 + 仮想スクロールへ自動切替。極小メモリのまま並列検索・編集保存が可能。 |
| **バイリンガル UI** | 日本語 / English 自動判定 ＆ ワンクリック切替（NSIS インストーラも言語選択ダイアログ対応）。 |
| **日本語文字コード** | `UTF-8` / `UTF-8-BOM` / `Shift_JIS (CP932)` / `EUC-JP` / `UTF-16LE` / `UTF-16BE` / `ISO-2022-JP` 自動判別・変換保存・再読込。改行コード（`CRLF`/`LF`/`CR`/混在）変換。 |
| **不可視文字の可視化** | 全角スペース・半角スペース・タブ・改行記号・`[EOF]` をリアルタイム表示。 |
| **正規表現検索・置換** | `Ctrl+F` / `Ctrl+R` のフローティング検索カード。全件ハイライト、マルチライン `^` / `$`、`\n` / `\t` / `$1` 後方参照、一致行の新タブ抽出。 |
| **並列 Grep ＆ 置換プレビュー** | `ignore` + `rayon` によるマルチコア並列フォルダ検索（ファイル単位ツリー表示・一致語強調）。一括置換前のドライランプレビュー＆ファイル除外指定、文字コード・改行コード維持置換に対応。 |
| **高度編集・執筆支援** | 矩形選択（`Alt+ドラッグ`）・マルチカーソル（`Ctrl+D`）・スニペット `Tab` 展開（カスタム登録可）・日本語文字数詳細＆400字原稿用紙換算・矩形ペースト・連番挿入・行頭/行末一括挿入・全角⇔半角・昇順/降順ソート・重複行/空行削除。 |
| **ブックマーク（栞）** | `Ctrl+F2`（またはガタークリック）で栞設定、`F2`/`Shift+F2` 移動、栞行だけ新タブ抽出・一括削除。 |
| **CSV / TSV 対応** | 検索・ソート可能なテーブルビュー（`Ctrl+Shift+T`）＋ 全角/半角幅を考慮した縦列揃え整形。 |
| **開発・運用支援** | 16 進バイナリダンプ（Hex Viewer）・Markdown ライブプレビュー＆単一 HTML 出力・印刷/PDF 最適化・JSON 整形/圧縮/検証・増分 Tail モード・文字単位インライン Diff（2 ファイル直接比較対応）・YAML/Shell/PowerShell ハイライト・アウトライン・フォルダツリー・キーボードマクロ。 |
| **快適な UX** | カスタムタイトルバー統合、タブピン留め・閉じたタブ復元（`Alt+Shift+T`）、空状態ウェルカム画面、クイックオープン（`Ctrl+P`）、統合設定モーダル（`Ctrl+,`）＆ポータブル JSON 入出力、4 テーマ（Midnight / Porcelain / Kinari / Obsidian）。 |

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

## セキュリティ・プライバシー・ライセンス
- **プライバシー**: 本ソフトウェアは完全オフライン動作です。編集内容・設定・利用状況などのデータを外部へ送信することは一切ありません。
- **セキュリティ詳細**: [SECURITY.md](SECURITY.md)
- **ライセンス**: [MIT License](LICENSE)
