# Nagi Editor

[日本語](README.md) | **English**

[![CI](https://github.com/shin9625/nagi-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/shin9625/nagi-editor/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/shin9625/nagi-editor?color=0071e3&label=Download)](https://github.com/shin9625/nagi-editor/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6.svg)](https://github.com/shin9625/nagi-editor/releases/latest)

**Only ~5 MB. Open 500,000-line logs instantly and search them in 79 ms.**  
**Nagi Editor** is a calm, ultra-lightweight, high-performance text editor for Windows built with **Rust + Tauri v2 + Vanilla TypeScript + CodeMirror 6**.

![Nagi Editor — Midnight Dark Theme (Outline, Invisible Characters, Floating Regex Find & Replace)](docs/images/screenshot-midnight.png)

---

## 5 Key Highlights

### 1. ~5 MB Footprint & Instant Startup
Built with a native Rust backend, Windows WebView2, and a framework-less TypeScript UI (no heavy Electron runtime). The standalone executable is **~5.2 MB** and starts almost instantaneously.

### 2. Effortless Large-File Handling (500K+ Lines / Multi-MB to GB)
Files larger than 2 MB automatically switch to a Rust **`ropey::Rope` + `memmap2` virtual viewport engine**. Only visible lines are rendered, keeping memory usage minimal while searching **500,000 lines (66.45 MB) in just 79 ms**.

![Nagi Editor — 500,000 lines (66.45 MB) in Rope Virtual Engine with 79 ms search](docs/images/screenshot-largefile.png)

### 3. Clean Modern UI & Comfortable Writing Experience
A distraction-free, refined interface with 3 built-in themes (**Midnight Dark / Porcelain Light / Obsidian**), **live 2-pane Markdown preview**, **real-time viewport word wrap**, **floating Find & Replace card (`Ctrl+F` / `Ctrl+R`)**, and **Focus Mode (`F11`)**.

![Nagi Editor — Porcelain Light Theme & 2-Pane Live Markdown Preview](docs/images/screenshot-porcelain.png)

### 4. Built for Real-World Multilingual & Japanese Text Processing
- **Auto Encoding Detection & Conversion**: `UTF-8`, `UTF-8-BOM`, `Shift_JIS (CP932)`, `EUC-JP`, `UTF-16LE`, `UTF-16BE`, `ISO-2022-JP`, plus `CRLF` / `LF` / `CR` / mixed line ending detection and conversion.
- **Invisible Character Rendering**: Visualize full-width spaces (`□`), half-width spaces, tabs, line breaks, and `[EOF]` in real time.
- **Multi-Core Parallel Folder Grep & Batch Replace**: Powered by Rust `ignore` + `rayon`. Automatically detects mixed encodings across folders and replaces text while preserving each file's original encoding and line endings.
- **Developer & Data Utilities**: CSV/TSV sortable table view & full-width-aware column alignment, line bookmarks (`Ctrl+F2` / `F2`) with bookmarked-line extraction, rectangular selection & multi-cursor, Hex viewer, JSON formatter/validator, Diff comparison, Tail mode (auto-reload logs), Outline panel, Folder tree, and Keyboard macros.

### 5. Offline-First & Strict Security Design
- **Zero Telemetry / Zero Network Calls**: Your files, edits, and preferences never leave your machine.
- **Strict CSP & Minimal Permissions**: Enforces an offline Content Security Policy in WebView and minimal Tauri capabilities.

---

## Download & Install (Windows 10 / 11 x64)

**[▶ Download Latest Release from GitHub Releases](https://github.com/shin9625/nagi-editor/releases/latest)**

| Package | File Name | Description |
| :--- | :--- | :--- |
| **Installer (Recommended)** | `nagi-editor-v*-windows-x64-setup.exe` | No administrator privileges required. Installs and registers Start Menu shortcuts automatically. |
| **Portable ZIP** | `nagi-editor-v*-windows-x64-portable.zip` | No installation needed. Extract and double-click `nagi-editor.exe`. |

---

## ⚠️ Windows SmartScreen Warning on First Launch (Important)

> [!IMPORTANT]
> **Windows Defender SmartScreen will display "Windows protected your PC" on first launch.**
>
> Nagi Editor is an independent, free open-source project and is **currently distributed without a paid commercial code signing certificate**. Windows shows this warning for all unsigned executables (it is not a virus detection).

### How to Launch (First Time Only)
1. Click **"More info"** on the "Windows protected your PC" dialog.
2. Verify the file name (`nagi-editor-...`).
3. Click **"Run anyway"** (subsequent launches will open normally without the warning).

### How to Verify Binary Integrity
Every official binary is built automatically on GitHub Actions from this public repository and can be independently verified:

1. **GitHub SLSA Build Provenance Attestation**:
   ```powershell
   gh attestation verify .\nagi-editor-v0.4.0-windows-x64-portable.zip --repo shin9625/nagi-editor
   ```
2. **SHA-256 Checksum** (compare with `SHA256SUMS.txt` in the release assets):
   ```powershell
   Get-FileHash .\nagi-editor-v0.4.0-windows-x64-portable.zip -Algorithm SHA256
   ```
3. **Build from Source**: Follow the build steps below to compile `.exe` directly on your own machine.

---

## Build from Source

```powershell
# 1. Install & build frontend
npm install
npm run build

# 2. Run Rust unit tests
cd src-tauri
cargo test --lib

# 3. Build standalone executable
cargo build --release --features custom-protocol
# Output: src-tauri/target/release/nagi-editor.exe
```

---

## Security, Privacy & License
- **Privacy**: Completely offline. Never collects or transmits user data.
- **Security Policy**: [SECURITY.md](SECURITY.md)
- **License**: [MIT License](LICENSE)
