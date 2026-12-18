# DeepGit

**Free, open-source, Rust-powered Git intelligence, 60 FPS Canvas Commit Graph, Visual File & Line History, Interactive Rebase, and Subscription + BYOK AI for Visual Studio Code.**

*Zero private-repo paywalls · Zero accounts · Zero telemetry · MIT Licensed*

**Documentation Website:** [https://toolsbyjs.github.io/deepgit/](https://toolsbyjs.github.io/deepgit/) · **Repository:** [https://github.com/toolsbyjs/deepgit](https://github.com/toolsbyjs/deepgit)

---

## Why DeepGit?

| Capability | DeepGit (`MIT`) | Legacy Paid / Fragmented Extensions |
| :--- | :---: | :--- |
| **Private Repositories** | **100% Free** | Paywalled Commit Graph, Worktrees & Visual History |
| **Privacy & Accounts** | **Zero Accounts, Zero Telemetry** | Account sign-in nags & cloud sync hooks |
| **Git Engine** | **Native Rust (`gitoxide` `gix 0.91`) Sidecar** | Node.js CLI spawns on extension host event loop |
| **Commit Graph + WIP + 2-Commit Diff** | **Virtualized HTML5 Canvas + Context Menu** | Separate graph extension or paid tier |
| **File, Line (`-L`) & Folder History** | **Built-in Churn Chart + Line Snippets** | Separate extension required |
| **Interactive Rebase + Live Conflicts** | **Visual `CustomTextEditor` + Topology Rail** | Plain text or split tools |
| **AI Workflows** | **12 Modes (Subscriptions + Ollama + BYOK)** | Locked behind proprietary token quotas |

---

## Key Features

### 1. Code Archaeology (Blame, Heatmap, CodeLens & Autolinks)
- **Unified `BlameCacheService`:** Runs pure-Rust `gix::blame_file` once per clean file (with porcelain CLI fallback for dirty working-tree lines), powering all editor annotations from a single snapshot.
- **Inline Blame & 6-Bucket Gutter Heatmap:** Subtle active-line authorship plus an age-based warm-to-cool gutter indicator (`deepgit.features.gutterHeatmap`).
- **Authorship CodeLens & Rich Hovers:** Optional function/class contributor summaries (`deepgit.features.codeLens`), autolinked `#123` / custom `deepgit.autolinks` prefixes, and one-click `deepgit-rev://` virtual diffs.

### 2. 60 FPS Canvas Commit Graph & Compare
- **High-DPI Virtualized Canvas:** Rust (`compute_graph_lanes`) computes topological DAG lanes and Bezier edges; the browser Canvas paints only visible rows.
- **`WIP` Uncommitted Changes Row:** Inspect staged, modified, and untracked files at the top of the graph with click-to-diff vs. `HEAD` and right-click Stash / Clean / Discard actions.
- **`Ctrl+Click` / `Cmd+Click` Two-Commit Diff:** Compare any two commits (or branches) with non-destructive `git merge-tree --write-tree` conflict detection.
- **Full Context Menu & Graph Controls:** Checkout, Create Branch/Tag, Merge, Rebase, Cherry-Pick, Revert, Reset (`soft`/`mixed`/`hard`), Copy SHA/Message/Patch, Fetch & Prune, Hide Merges, Remotes toggle, Load More pagination, and Repo Health optimization (`commit-graph write` + `git gc --auto`).

### 3. Visual File, Line (`-L`) & Folder History
- Right-click any file or folder in Explorer—or select lines in any editor—to open **DeepGit: View File History**, **View Line History**, or **View Folder History** with a Canvas churn chart, author/subject filters, **Diff vs Parent**, **Diff vs Workspace**, and **Open at Revision**.

### 4. Interactive Rebase, Worktrees, Reflog & PR Hub
- **Visual Interactive Rebase:** Automatically handles `**/git-rebase-todo` with drag-and-drop / `↑`/`↓` reordering, synchronized Canvas `squash`/`fixup` topology rail, inline `reword` editing, and a live **Conflicted Files** drawer with AI resolution suggestions.
- **Parallel Worktrees & Reflog Recovery:** Create, open in new window, or remove worktrees, and recover lost reflog commits to a new branch in one click.
- **Direct Pull Requests & Patches:** Connect GitHub (`vscode.authentication`) or GitLab (`SecretStorage` PAT) with no middleman server, open PRs in dedicated worktrees, and share `.patch` bundles via clipboard.

### 5. Subscription + Local + BYOK AI (Zero Markup)
Run **DeepGit: Configure AI & Subscription** (`deepgit.configureAI`) to choose from 12 modes:
- **Existing Subscriptions (Zero API Key):** `vscode-lm` (GitHub Copilot / IDE chat models), `github-models` (GitHub OAuth), `claude-cli`, `gemini-cli`, `codex-cli`, or `custom-cli`.
- **Offline Local:** `ollama` (`http://127.0.0.1:11434`).
- **BYOK API Keys (`vscode.SecretStorage`):** `openai`, `gemini`, `anthropic`, and `custom-openai`.

---

## Architecture

```text
+-----------------------------------+      +------------------------------------+      +-------------------------------------+
|   HTML5 Canvas Webviews (Browser) |      |  Thin TS Extension Host (~15%)      |      |  Rust Sidecar Daemon (~85%)         |
|  - Commit Graph (60 FPS DAG)      | <--> |  - Blame/Heatmap/CodeLens/Trees    | <==> |  - Content-Length JSON-RPC (stdio)  |
|  - Interactive Rebase Topology    |      |  - vscode.lm / Auth / SecretStorage|      |  - gitoxide (gix 0.91) + Lane Calc  |
|  - Visual File & Line History     |      |  - RustSidecarClient (IPC)         |      |  - 39 Git Read/Write/Merge-Tree RPCs|
+-----------------------------------+      +------------------------------------+      +-------------------------------------+
```

- **Zero-Tax Modularity:** `FeatureRegistry` activates modules lazily—disabled features register zero timers, file watchers, or background processes.

---

## Quick Start (Build & Install)

### Prerequisites
- **Node.js** `>= 20` and `npm`
- **Rust toolchain** (`rustc` + `cargo`)
- **Git** `>= 2.38`

### Build & Run Locally

```powershell
npm install
npm run typecheck
npm run build:all
```

Open this folder in VS Code and press **F5** (`Run DeepGit Extension`) to launch the Extension Development Host, then open any Git repository folder.

### Package `.vsix` & Install Into Other VS Code Sessions

```powershell
npm run package:vsix
code --install-extension deepgit-0.2.0.vsix --force
```

---

## Documentation & Guides

All developer documentation lives online at [https://toolsbyjs.github.io/deepgit/](https://toolsbyjs.github.io/deepgit/) and in `docs/`:
- `docs/index.html` — Self-contained single-page documentation website (interactive SVG architecture diagrams, all 21 commands, 14 settings, and 39 Rust JSON-RPC methods) ready for GitHub Pages.
- `docs/BUILD_AND_DEPLOY.md` — Local builds, binary staging, VSIX installation across VS Code/Insiders/Cursor/Remote SSH, and troubleshooting.
- `docs/PUBLISHING_GUIDE.md` — Public VS Code Marketplace & Open VSX publishing with multi-OS GitHub Actions CI.

---

## Contributing

1. Fork and create a feature branch.
2. Keep optional features gated behind `FeatureRegistry` and put heavy Git parsing/compute inside `GitEngine` in `rust/src/git_engine.rs` (preferring pure-Rust `gix` crates where practical).
3. Enforce strict Webview CSP nonces, HTML escaping, and `--vscode-*` theme tokens; store secrets exclusively in `vscode.SecretStorage`.
4. Run all verification checks before opening a PR:
   ```powershell
   npm run typecheck
   cargo test --manifest-path rust/Cargo.toml
   npm run package:vsix
   ```

---

## License

MIT License (clean-room open-source implementation, included in `LICENSE` and packaged `.vsix` releases).
