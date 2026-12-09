# Windows コード署名（SignPath Foundation / Azure / PFX）導入ガイド

## 1. SignPath Foundation（OSS 無料プラン・おすすめ）の申請・連携手順

本リポジトリは SignPath Foundation の審査要件をすべて満たすように整備済みです：
- Public リポジトリ & OSI 承認ライセンス（[MIT License](../LICENSE)）
- コード署名ポリシー＆プライバシーポリシー（[CODE_SIGNING_POLICY.md](../CODE_SIGNING_POLICY.md)）
- GitHub-hosted runner 上での再現可能な自動ビルド（`.github/workflows/release.yml`）
- すでにリリース済み（GitHub Releases にインストーラ＆ポータブル版を公開済み）

### 申請から自動署名有効化までの流れ
1. **GitHub アカウントの二要素認証（2FA / MFA）** が有効であることを確認します。
2. [SignPath Open Source Application](https://signpath.org/open-source) ページから無料 OSS プランを申請します。
   - Repository URL: `https://github.com/shin9625/nagi-editor`
   - Code Signing Policy URL: `https://github.com/shin9625/nagi-editor/blob/main/CODE_SIGNING_POLICY.md`
   - License: `MIT`
3. SignPath チームによる審査・承認後、SignPath ダッシュボード上で：
   - **SignPath GitHub App** を `shin9625/nagi-editor` にインストール
   - プロジェクトスラッグ（例: `nagi-editor`）と署名ポリシー（例: `release-signing`）を作成
   - CI 用 API トークンを発行
4. GitHub リポジトリの `Settings > Secrets and variables > Actions` に以下を登録します：
   - **Repository Secret**: `SIGNPATH_API_TOKEN`
   - **Repository Variable**: `SIGNPATH_ORGANIZATION_ID`
   - **Repository Variable（任意・既定 `nagi-editor`）**: `SIGNPATH_PROJECT_SLUG`
   - **Repository Variable（任意・既定 `release-signing`）**: `SIGNPATH_POLICY_SLUG`
5. 以降、`v*` タグをプッシュすると `.github/workflows/release.yml` が自動的に SignPath へ署名リクエストを送信し、署名済みバイナリを GitHub Releases へ公開します。

---

## 2. Microsoft Azure Trusted Signing を使う場合
GitHub Secrets に以下の 6 個を登録するだけで自動署名されます：
- `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`

## 3. 市販の PFX 証明書（`.pfx`）を使う場合
```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes(".\my-cert.pfx")) | Set-Clipboard
```
GitHub Secrets に `WINDOWS_CERTIFICATE`（Base64）と `WINDOWS_CERTIFICATE_PASSWORD` を登録すると自動署名されます。

## 4. ローカル検証用スクリプト
自分の PC 上だけで署名フローをテストしたい場合は `scripts/sign-local.ps1` を使用できます。
```powershell
.\scripts\sign-local.ps1 -CreateTestCert
```
