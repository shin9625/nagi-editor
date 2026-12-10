# セキュリティポリシー (Security Policy)

## 1. 配布バイナリの安全性と Windows SmartScreen 警告について

**Nagi Editor** の公式リリースバイナリは、すべて本リポジトリの公開ソースコードから **GitHub Actions 上で自動ビルド** されています。

### 初回起動時の Windows SmartScreen の警告画面について
本ソフトウェアは個人開発の無料オープンソースソフトウェアであり、**現時点では有料のコード署名証明書を付与していません**。
そのため、ダウンロード後の初回起動時に Windows Defender SmartScreen により **「Windows によって PC が保護されました」** という確認・警告画面が表示されます。

これはウイルス検知ではなく、デジタル署名がない新しい実行ファイルに対して Windows が一律で表示する保護メッセージです。安全性を確認したい場合は、以下の方法で正規ビルドであることを検証できます。

#### 方法 A: SHA-256 チェックサムの照合
リリースの `SHA256SUMS.txt` に記載された値と一致することを確認します。
```powershell
Get-FileHash .\nagi-editor-v0.4.0-windows-x64-portable.zip -Algorithm SHA256
```

#### 方法 B: GitHub 公式ビルド来歴証明（SLSA Attestation）の検証
GitHub Actions の公式ランナーが本リポジトリの公開ソースコードから直接生成したバイナリであることを暗号学的に検証します。
```powershell
gh attestation verify .\nagi-editor-v0.4.0-windows-x64-portable.zip --repo shin9625/nagi-editor
```

#### 方法 C: ソースコードからのローカルビルド
配布バイナリを使用せず、公開ソースコードをご自身の環境で直接ビルドして実行することも可能です（手順は [README.md](README.md) を参照）。

---

## 2. ネットワーク通信とセキュリティ設計

- **完全オフライン動作**: Nagi Editor はローカルテキストエディタです。ユーザーの編集内容・ファイル内容・設定・利用状況（テレメトリ等）を外部サーバーへ送信することは一切ありません。
- **厳格な Content Security Policy (CSP)**: WebView 側で外部通信・任意スクリプト実行・外部フレーム埋め込みを遮断しています。
- **最小権限構成**: Tauri の権限設定（`src-tauri/capabilities/default.json`）はファイルダイアログとウィンドウ制御のみに限定しています。

---

## 3. 脆弱性の報告

セキュリティ上の問題を発見された場合は、公開 Issue には詳細を書かず、GitHub の [Security Advisories](https://github.com/shin9625/nagi-editor/security/advisories/new) から非公開でご報告ください。
