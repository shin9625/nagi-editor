# Distribution & Verification Policy — Nagi Editor

## 1. Current Signing Status
**Nagi Editor** (`https://github.com/shin9625/nagi-editor`) is an independent, free open-source text editor released under the MIT License.

- **Current releases are unsigned**: Because this is an independent open-source project without a commercial code signing certificate, Windows Defender SmartScreen displays a warning dialog on first launch.
- **Reproducible CI builds & verification**: Every official release binary is built automatically on GitHub-hosted runners via `.github/workflows/release.yml` and published with **SHA-256 checksums (`SHA256SUMS.txt`)** and **GitHub SLSA Build Provenance Attestations**.
- **Future code signing**: If the project grows in adoption and meets community criteria for open-source code signing programs in the future, Authenticode signing will be enabled using the existing CI signing workflow.

## 2. Build Integrity Process
1. Source code is hosted publicly at `https://github.com/shin9625/nagi-editor`.
2. Automated CI (`.github/workflows/ci.yml`) runs TypeScript checks, Vite production builds, and Rust unit tests on every push and pull request.
3. Official releases are triggered exclusively by version tags (`v*`) via `.github/workflows/release.yml` on GitHub-hosted `windows-latest` runners.
4. Published release files include `SHA256SUMS.txt` and GitHub SLSA Build Provenance Attestations (`actions/attest-build-provenance`).

## 3. Privacy Policy
**This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.**

- Nagi Editor operates completely offline as a local desktop text editor.
- It does not collect telemetry, analytics, crash reports, or user file contents.
- All editor preferences and session backups are stored strictly locally on the user's device.
- No third-party tracking SDKs or advertising components are included.

---

# 配布・検証・プライバシーポリシー（日本語要約）

- **現在の署名状況**: 個人開発の無料オープンソースソフトウェアであるため、現時点ではコード署名証明書を付与していません（初回起動時に Windows SmartScreen の警告画面が表示されます）。
- **ビルドの透明性と検証**: 公式リリースバイナリはすべて本公開リポジトリから GitHub Actions（GitHub ホストランナー）上で自動ビルドされ、`SHA256SUMS.txt` および GitHub SLSA ビルド来歴証明（Attestation）を付与しています。
- **プライバシー**: 本ソフトウェアは完全オフライン動作です。編集内容・設定・利用状況の収集や外部送信は一切行いません。
