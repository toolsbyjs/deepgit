# DeepGit: Build & Deploy Guide (Other VS Code Sessions)

This guide covers building **DeepGit**, staging the native Rust sidecar binary (`deepgit-core`), troubleshooting `"Rust core unavailable"`, and deploying the extension into any local or remote VS Code session.

---

## 1. Prerequisites

* **Node.js** `>= 20` and `npm`
* **Rust toolchain** (`rustc` + `cargo` via `rustup`)
* **Git** `>= 2.38` (required for `git merge-tree --write-tree`)

---

## 2. Build & Stage Locally

From `C:\Users\tmpjs\.gemini\antigravity\scratch\deepgit`:

```powershell
# 1. Install JS/TS build dependencies
npm install

# 2. Typecheck + bundle extension host & webviews + compile Rust release binary + stage into bin/
npm run typecheck
npm run build:release
```

What `npm run build:release` produces:
* `dist/extension.js` — Extension host bundle
* `dist/webviews/commit-graph.js`, `interactive-rebase.js`, `file-history.js` — Webview bundles
* `bin/deepgit-core.exe` (or `bin/deepgit-core` on macOS/Linux) — Compiled Rust release binary staged automatically by `scripts/stage-binary.mjs`

*(For fast debug iteration while developing, `npm run build:all` builds the debug Rust binary and stages it into `bin/`.)*

---

## 3. Package as a `.vsix` & Install Into Other VS Code Sessions

You do **not** need F5 / Extension Development Host to use DeepGit in your daily VS Code windows, Insiders, Cursor, or Windsurf:

```powershell
# Package a clean .vsix (excludes rust/target/, src/, node_modules/ via .vscodeignore)
npm run package:vsix
# or directly:
npx @vscode/vsce package --allow-missing-repository
```

This creates `deepgit-0.2.0.vsix` containing only `package.json`, `LICENSE`, `README.md`, `dist/`, and `bin/deepgit-core.exe`.

### Install into other VS Code sessions:

* **Standard VS Code:**
  ```powershell
  code --install-extension deepgit-0.2.0.vsix --force
  ```
* **VS Code Insiders:**
  ```powershell
  code-insiders --install-extension deepgit-0.2.0.vsix --force
  ```
* **Cursor / Windsurf / Antigravity / VSCodium:**
  ```powershell
  cursor --install-extension deepgit-0.2.0.vsix --force
  # or via UI: Extensions view (Ctrl+Shift+X) -> "..." menu -> "Install from VSIX..."
  ```
* **Multiple Profiles:** In VS Code, switch to the target Profile first (Gear icon -> *Profiles*) or pass `--profile "<ProfileName>"`:
  ```powershell
  code --profile "Work" --install-extension deepgit-0.2.0.vsix --force
  ```
* **Remote SSH / WSL / Dev Containers:** Install the `.vsix` from the remote session's integrated terminal (or click *Install in SSH/WSL* in Extensions). Note: the binary inside `bin/` must match the **remote host OS/architecture** (e.g., build on Linux `x64` if deploying to a Linux SSH/WSL/container host, or use platform-specific `.vsix` targets).

After installing, run **Developer: Reload Window** (`Ctrl+Shift+P` -> `Reload Window`) in the target VS Code session, then open any Git repository folder.

---

## 4. Troubleshooting `"Rust core unavailable"`

If you see an error in the sidebar or Commit Graph after building and running:

1. **Check the active folder is a Git repository:**
   * Previously, opening a non-Git folder (including `scratch\deepgit` before `git init`) caused `git` to return `fatal: not a git repository`, which the sidebar displayed as `"Rust core unavailable"`. DeepGit now distinguishes non-Git folders (`"Current folder is not a Git repository"`) from missing binaries.
   * Run `git status` in the workspace you opened in the Extension Development Host, or open any existing Git repository folder via **File -> Open Folder**.
2. **Verify `bin/deepgit-core.exe` exists:**
   * Ensure `bin/deepgit-core.exe` (or `rust/target/release/deepgit-core.exe` / `rust/target/debug/deepgit-core.exe`) exists.
   * Run `npm run build:all` (or `npm run build:release`) to compile and stage it into `bin/`.
3. **Inspect the `DeepGit` Output Channel:**
   * Open **Output** (`Ctrl+Shift+U`) -> select **DeepGit** from the dropdown. It logs the exact binary path launched, any `stderr`, and the exact paths searched if the binary was not found.
4. **Custom binary override:**
   * If you want multiple VS Code profiles or custom builds to share one binary path, set `deepgit.rustCorePath` in VS Code Settings to the full path of `deepgit-core.exe`.
