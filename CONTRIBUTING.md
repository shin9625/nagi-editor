# Nagi Editor へのコントリビュートガイド

バグ報告・機能提案・Pull Request を歓迎します。

## 開発環境のセットアップ

必要なツール:
- Node.js 20 以上
- Rust（stable）

```powershell
# 1. リポジトリをクローン
git clone https://github.com/shin9625/nagi-editor.git
cd nagi-editor

# 2. フロントエンド依存インストール
npm install

# 3. ビルドおよびテスト確認
npm run build
cd src-tauri
cargo test --lib
```

## 開発時のルール
- **軽量さの維持**: 不要な重いフレームワークや依存クレートを安易に追加しないでください。
- **日本語対応の品質**: Shift_JIS / EUC-JP / UTF-8 / UTF-16、全角スペース、IME 入力を壊さないよう注意してください。
- **テストの追加**: Rust コアエンジン（文字コード・Grep・Diff・アウトライン・Hex 等）を変更した場合はユニットテストを追加してください。
