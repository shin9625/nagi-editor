# セキュリティポリシー (Security Policy)

## 1. 配布バイナリの安全性と検証方法

**Nagi Editor** の公式リリースバイナリは、すべて本リポジトリの公開ソースコードから **GitHub Actions 上で自動ビルド** されています。

### Windows SmartScreen の確認画面について
コード署名証明書の審査・適用前や新規リリース直後のバイナリを実行した際、Windows Defender SmartScreen により確認画面が表示される場合があります。これはウイルス検知ではなく、新しい実行ファイルに発行元の評価がまだ蓄積されていないためです。

安全性を確認したい場合は、以下の 2 つの方法で正規ビルドであることを暗号学的に検証できます。

#### 方法 A: SHA-256 チェックサムの照合
リリースの `SHA256SUMS.txt` に記載された値と一致することを確認します。
```powershell
Get-FileHash .\nagi-editor-v0.4.0-windows-x64-portable.zip -Algorithm SHA256
```

#### 方法 B: GitHub 公式ビルド来歴証明（SLSA Attestation）の検証
```powershell
gh attestation verify .\nagi-editor-v0.4.0-windows-x64-portable.zip --repo shin9625/nagi-editor
```

### ネットワーク通信とセキュリティ設計について
Nagi Editor は完全オフライン動作のローカルテキストエディタです。ユーザーの編集内容・ファイル内容・設定・利用状況を外部サーバーへ送信することは一切ありません。また、WebView には厳格な Content Security Policy (CSP) を適用して外部通信や任意スクリプト実行を遮断し、Tauri の権限も最小権限（ファイルダイアログおよびウィンドウ制御のみ）に限定しています。詳細は [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md) をご覧ください。

---

## 2. 脆弱性の報告

セキュリティ上の問題を発見された場合は、公開 Issue には詳細を書かず、GitHub の [Security Advisories](https://github.com/shin9625/nagi-editor/security/advisories/new) から非公開でご報告ください。
