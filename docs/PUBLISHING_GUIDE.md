# DeepGit: Public VS Code Marketplace & Open VSX Publishing Guide

This guide walks through publishing **DeepGit** publicly so anyone can install it from the **Visual Studio Code Marketplace** and **Open VSX Registry** (used by VSCodium, Cursor, Windsurf, and Gitpod), including cross-platform Rust binaries.

---

## 1. Pre-Publish Metadata Checklist

Before publishing publicly, review `package.json`:

1. **`publisher`:** Update `"publisher": "deepgit"` to your registered VS Code Marketplace Publisher ID.
2. **`repository`, `homepage`, `bugs`:** Add your public GitHub repository URLs:
   ```json
   "repository": {
     "type": "git",
     "url": "https://github.com/<your-org>/deepgit.git"
   },
   "bugs": {
     "url": "https://github.com/<your-org>/deepgit/issues"
   },
   "homepage": "https://github.com/<your-org>/deepgit#readme"
   ```
3. **`icon`:** Add a 128×128 (or 256×256) PNG icon (e.g., `"icon": "resources/icon.png"` — SVG icons are rejected by `vsce`).
4. **`LICENSE` & `README.md`:** Verify both exist at the repo root and are not excluded by `.vscodeignore`.
5. **`.vscodeignore`:** Confirm `rust/target/**` and `src/**` are excluded while `!dist/**` and `!bin/**` are included so `.vsix` packages stay small (~3–6 MB).

---

## 2. Create Publisher & Personal Access Token (PAT)

### A. Visual Studio Code Marketplace
1. Sign in to the [Visual Studio Marketplace Publisher Portal](https://marketplace.visualstudio.com/manage) with a Microsoft account and **Create publisher** (note the Publisher ID, e.g., `your-handle`).
2. Go to **Azure DevOps** (`https://dev.azure.com`) -> **User Settings** -> **Personal access tokens** -> **New Token**:
   * **Organization:** **All accessible organizations** (required by `vsce`).
   * **Scopes:** Custom defined -> **Marketplace** -> check **Manage**.
3. Copy the PAT securely (you only see it once).

### B. Open VSX Registry (Optional, Recommended for Free FOSS Reach)
1. Sign in to [open-vsx.org](https://open-vsx.org) with GitHub, accept the Publisher Agreement, and create a namespace matching your `"publisher"` ID.
2. Generate an Access Token under your Open VSX profile settings.

---

## 3. Platform-Specific Packaging (Why & How)

Because **DeepGit** ships a native compiled Rust binary (`bin/deepgit-core` / `bin/deepgit-core.exe`), you should publish **platform-specific `.vsix` packages** (just like `rust-analyzer` and `ruff`) so users never need `cargo` installed and Windows/macOS/Linux users automatically download only their OS binary:

Supported VS Code Marketplace targets:
* `win32-x64` (`bin/deepgit-core.exe`)
* `win32-arm64` (`bin/deepgit-core.exe`)
* `linux-x64` (`bin/deepgit-core`)
* `linux-arm64` (`bin/deepgit-core`)
* `darwin-x64` (`bin/deepgit-core`)
* `darwin-arm64` (`bin/deepgit-core`)

### Manual Local Package & Publish (Single Platform)

```powershell
# Login once (stores PAT in OS credential manager)
npx @vscode/vsce login <your-publisher-id>

# Build release JS + Rust binary for current OS and package
npm run vscode:prepublish
npx @vscode/vsce package --target win32-x64

# Publish to VS Code Marketplace
npx @vscode/vsce publish --target win32-x64

# (Optional) Publish to Open VSX
npx ovsx publish deepgit-0.2.0-win32-x64.vsix -p <OVSX_TOKEN>
```

---

## 4. Automated Multi-Platform Release via GitHub Actions

Store `VSCE_PAT` (and optionally `OVSX_TOKEN`) in your GitHub repository **Settings -> Secrets and variables -> Actions**, then use a release workflow like `.github/workflows/release.yml`:

```yaml
name: Release DeepGit

on:
  push:
    tags:
      - 'v*'

jobs:
  publish:
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: windows-latest
            target: win32-x64
            rust_target: x86_64-pc-windows-msvc
          - os: ubuntu-latest
            target: linux-x64
            rust_target: x86_64-unknown-linux-gnu
          - os: macos-latest
            target: darwin-arm64
            rust_target: aarch64-apple-darwin
          - os: macos-15-intel
            target: darwin-x64
            rust_target: x86_64-apple-darwin

    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - uses: dtolnay/rust-toolchain@stable
        with:
          targets: ${{ matrix.rust_target }}

      - run: npm ci
      - run: npm run typecheck
      - run: npm run build
      - run: cargo build --release --manifest-path rust/Cargo.toml --target ${{ matrix.rust_target }}
      - name: Stage platform binary
        shell: bash
        run: |
          mkdir -p bin
          if [ "${{ runner.os }}" = "Windows" ]; then
            cp rust/target/${{ matrix.rust_target }}/release/deepgit-core.exe bin/deepgit-core.exe
          else
            cp rust/target/${{ matrix.rust_target }}/release/deepgit-core bin/deepgit-core
            chmod +x bin/deepgit-core
          fi

      - name: Package & Publish to VS Code Marketplace
        env:
          VSCE_PAT: ${{ secrets.VSCE_PAT }}
        run: npx @vscode/vsce publish --target ${{ matrix.target }} --packagePath deepgit-${{ matrix.target }}.vsix

      - name: Publish to Open VSX
        if: env.OVSX_TOKEN != ''
        env:
          OVSX_TOKEN: ${{ secrets.OVSX_TOKEN }}
        run: npx ovsx publish deepgit-${{ matrix.target }}.vsix
```

---

## 5. Versioning & Pre-Release Channels

* Use `npx @vscode/vsce publish --pre-release --target <target>` for odd minor versions (e.g. `0.3.x`) to test with early adopters before promoting to stable (`0.4.x`).
* Verify every `.vsix` before publishing by running `npx @vscode/vsce ls` to inspect exact packaged files and confirm `bin/deepgit-core(.exe)` and `dist/` are present without `rust/target/` bloat.
