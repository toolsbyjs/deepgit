<div align="center">

<img src="resources/banner.png" alt="DeepGit Hero Banner" width="100%" />

# DeepGit

**Free, open-source, Rust-powered Git intelligence, 60 FPS Canvas Commit Graph, Visual File & Line History, Interactive Rebase, and Subscription + BYOK AI for VS Code.**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg)](LICENSE)
[![Rust Engine](https://img.shields.io/badge/Rust-gitoxide%20gix%200.91-38bdf8.svg)](https://github.com/toolsbyjs/deepgit)
[![Interactive Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-c084fc.svg)](https://toolsbyjs.github.io/deepgit/)
[![Releases](https://img.shields.io/badge/Releases-Download%20VSIX-fbbf24.svg)](https://github.com/toolsbyjs/deepgit/releases)

**[Interactive Website & Live Playground](https://toolsbyjs.github.io/deepgit/)** · **[Download `.vsix` Releases](https://github.com/toolsbyjs/deepgit/releases)** · **[Architecture](https://toolsbyjs.github.io/deepgit/#architecture)** · **[Contributing](#contributing)**

</div>

---

## Visual Showcase

### 60 FPS Canvas Commit Graph, `WIP` Row & AI Commit Inspector
> Click commits to inspect diffs, **`Ctrl+Click` / `Cmd+Click`** any two commits to compare with non-destructive `git merge-tree` conflict detection, or right-click any row for Checkout, Branch, Tag, Merge, Rebase, Cherry-Pick, Revert, Reset, Copy Patch, and AI Explain.

[![DeepGit Canvas Commit Graph Showcase](resources/commit-graph.jpg)](https://toolsbyjs.github.io/deepgit/#visual-tour)

### Visual Interactive Rebase Editor & File / Line History (`git log -L`)
> Drag-and-drop `git-rebase-todo` with a synchronized Canvas `squash`/`fixup` topology rail and live **Conflicted Files** drawer alongside **Visual File & Line History** churn charts.

[![DeepGit Interactive Rebase & Visual File History Showcase](resources/rebase-and-history.jpg)](https://toolsbyjs.github.io/deepgit/#visual-tour)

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

## Interactive Architecture (Pan & Zoom)

```mermaid
flowchart LR
    subgraph Webviews["HTML5 Canvas Webviews (Browser)"]
        CG["Canvas Commit Graph<br/>(60 FPS DAG, WIP Row, 2-Commit Diff)"]
        RB["Interactive Rebase Editor<br/>(Topology Rail + Conflicted Files)"]
        FH["Visual File & Line History<br/>(Churn Chart + git log -L)"]
    end

    subgraph TS["Thin VS Code TS Host (~15%)"]
        UI["Decorations, CodeLens, Hovers,<br/>TreeViews, deepgit-rev:// VFS"]
        AI["Subscription + BYOK AI & PR Hub<br/>(vscode.lm, GitHub OAuth, CLIs, SecretStorage)"]
        RPC["RustSidecarClient<br/>(Content-Length stdio IPC)"]
    end

    subgraph Rust["Native Rust Sidecar (~85%): deepgit-core"]
        Router["JSON-RPC Router (39 Methods)<br/>+ compute_graph_lanes()"]
        Gix["gitoxide (gix 0.91)<br/>blame_file, discover, commit-graph"]
        CLI["Git CLI Fallback & Write Ops<br/>merge-tree, log -L, worktrees, rebase"]
    end

    Webviews <--> UI
    UI --> RPC
    AI --> RPC
    RPC <==>|"stdio JSON-RPC"| Router
    Router --> Gix
    Gix --> CLI
```

```mermaid
gitGraph
    commit id: "1d55e80 init"
    branch feat/rust-blame
    commit id: "3b81d04 gix blame_file"
    checkout main
    branch feat/canvas-graph
    commit id: "8c12f91 line history -L"
    commit id: "7e10a9c 60fps canvas"
    checkout main
    merge feat/rust-blame tag: "0.2.0"
    merge feat/canvas-graph id: "a5491e8 release ci"
```

---

## Interactive Feature & API Explorer

<details>
<summary><strong>1. Code Archaeology: Blame, 6-Bucket Gutter Heatmap, CodeLens & Autolinks</strong> (click to expand)</summary>

- **Unified `BlameCacheService`:** Runs pure-Rust `gix::blame_file` once per clean file (with porcelain CLI fallback for dirty working-tree lines), powering inline blame, gutter heatmaps, hovers, and CodeLens from one cached snapshot.
- **6-Bucket Gutter Heatmap:** Age-graded left gutter strip (`#f48771` hot → `#647387` cold), toggled via `deepgit.toggleGutterHeatmap`.
- **Authorship CodeLens & Autolinks:** Function/class contributor summaries (`deepgit.features.codeLens`) plus automatic `#123` GitHub/GitLab links and custom prefix rules via `deepgit.autolinks`.

</details>

<details>
<summary><strong>2. Subscription + Local Ollama + BYOK AI (12 Modes, Zero Markup)</strong> (click to expand)</summary>

Run **DeepGit: Configure AI & Subscription** (`deepgit.configureAI`) to connect:

| Mode | Category | How It Connects |
| :--- | :--- | :--- |
| `vscode-lm` | IDE / Copilot Subscription | `vscode.lm.selectChatModels()` — zero API key |
| `github-models` | GitHub Account Subscription | `vscode.authentication` session → `models.inference.ai.azure.com` |
| `claude-cli` / `gemini-cli` / `codex-cli` | Paid CLI Subscriptions | Invokes your authenticated `claude -p`, `gemini -p`, or `codex exec` CLI |
| `custom-cli` | Custom CLI Wrapper | Configured via `deepgit.ai.customCliCommand` |
| `ollama` | Local Offline | `http://127.0.0.1:11434/api/chat` (100% air-gapped) |
| `openai` / `gemini` / `anthropic` / `custom-openai` | BYOK API Keys | Encrypted in `vscode.SecretStorage` (never stored in `settings.json`) |

</details>

<details>
<summary><strong>3. All 21 VS Code Commands & 39 Rust JSON-RPC Methods</strong> (click to expand)</summary>

- **Graph & History:** `deepgit.openCommitGraph`, `deepgit.openVisualFileHistory`, `deepgit.viewLineHistory`, `deepgit.viewFolderHistory`, `deepgit.openCommitFileDiff`, `deepgit.checkMergeConflicts`
- **Editor & Archaeology:** `deepgit.toggleInlineBlame`, `deepgit.toggleGutterHeatmap`, `deepgit.toggleCodeLens`, `deepgit.openInteractiveRebasePreview`
- **Worktrees, Reflog, Patches & PRs:** `deepgit.createWorktree`, `deepgit.openWorktree`, `deepgit.removeWorktree`, `deepgit.recoverReflogCommit`, `deepgit.applyPatchFromClipboard`, `deepgit.connectGitHubAuth`, `deepgit.connectGitLabAuth`, `deepgit.checkoutPrWorktree`, `deepgit.refreshViews`
- **AI:** `deepgit.configureAI`, `deepgit.aiGenerateCommitMessage`
- **Rust Sidecar (`rust/src/main.rs`):** 39 `Content-Length`-framed JSON-RPC methods covering graph lanes, `gix` blame, `log -L`, `merge-tree`, rebase state, repo health/maintenance, worktrees, stashes, reflog, and patches — documented in full on [the interactive docs site](https://toolsbyjs.github.io/deepgit/#rpc-protocol).

</details>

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

- **Interactive Single-Page Website:** [https://toolsbyjs.github.io/deepgit/](https://toolsbyjs.github.io/deepgit/) (`docs/index.html`)
- **Build & Deploy Guide:** `docs/BUILD_AND_DEPLOY.md`
- **Marketplace & Open VSX Publishing Guide:** `docs/PUBLISHING_GUIDE.md`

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

MIT License — clean-room open-source implementation, included in `LICENSE` and packaged `.vsix` releases.
