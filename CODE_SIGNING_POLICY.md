# Code Signing Policy — Nagi Editor

> Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

## 1. Purpose and Scope
This document defines the code signing policy for **Nagi Editor** (`https://github.com/shin9625/nagi-editor`), an open-source, lightweight text editor built with Rust and Tauri v2 under the MIT License.

Only official release artifacts built directly from this public repository on GitHub-hosted runners via GitHub Actions are submitted for code signing.

## 2. Team Roles and Responsibilities
All project maintainers and signing approvers use Multi-Factor Authentication (MFA) on both GitHub and SignPath.

| Role | GitHub Account | Responsibility |
| :--- | :--- | :--- |
| **Author / Committer** | `@shin9625` | Develops features, fixes bugs, and submits code to the `main` branch. |
| **Reviewer** | `@shin9625` | Verifies CI test results (`npm run build` and `cargo test --lib`) before tagging a release. |
| **Approver** | `@shin9625` | Reviews and approves signing requests on SignPath for official release tags (`v*`). |

## 3. Build and Signing Process
1. Source code is hosted publicly at `https://github.com/shin9625/nagi-editor`.
2. Automated CI (`.github/workflows/ci.yml`) runs TypeScript checks, Vite production builds, and Rust unit tests on every push and pull request.
3. Official releases are triggered exclusively by version tags (`v*`) via `.github/workflows/release.yml` on GitHub-hosted `windows-latest` runners.
4. Unsigned build artifacts are uploaded via `actions/upload-artifact` and submitted to SignPath (`signpath/github-action-submit-signing-request`) for Authenticode signing.
5. Published release files include `SHA256SUMS.txt` and GitHub SLSA Build Provenance Attestations (`actions/attest-build-provenance`).

## 4. Privacy Policy
**This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.**

- Nagi Editor operates completely offline as a local desktop text editor.
- It does not collect telemetry, analytics, crash reports, or user file contents.
- All editor preferences and session backups are stored strictly locally on the user's device.
- No third-party tracking SDKs or advertising components are included.

---

# コード署名ポリシー（日本語要約）

- **署名提供**: [SignPath.io](https://signpath.io) による無償コード署名および [SignPath Foundation](https://signpath.org) 発行の証明書を利用する構成を採用しています。
- **ビルドの透明性**: 公式リリースバイナリはすべて本公開リポジトリのソースコードから GitHub Actions（GitHub ホストランナー）上で自動ビルドされます。
- **プライバシー**: 本ソフトウェアは、ユーザーまたはインストール・操作を行う者が明示的に要求しない限り、いかなる情報も外部ネットワークシステムへ送信しません。編集内容・設定・利用状況の収集や外部送信は一切行いません。
