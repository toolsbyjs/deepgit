<div align="center">

<img src="resources/banner.png" alt="DeepGit Hero Banner" width="100%" />

# DeepGit

**Free, open-source, Rust-powered Git intelligence, 60 FPS Canvas Commit Graph, Visual File & Line History, Interactive Rebase, and Subscription + BYOK AI for VS Code.**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg)](LICENSE)
[![Version](https://img.shields.io/badge/Version-0.8.0-38bdf8.svg)](https://github.com/toolsbyjs/deepgit/releases)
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

### Source Control Tab History (`v0.6.0`) & Click-to-Diff
> Built-in **DeepGit History** inside VS Code's native **Source Control (`scm`)** sidebar showing active file history (up to 25 commits), expandable repository commits (up to 50) with changed file stats, click-to-diff, and inline **Open Commit in Graph** / **Copy Hash** actions.

[![DeepGit Source Control History View](resources/scm-history-view.jpg)](https://toolsbyjs.github.io/deepgit/#overview)

### Explorer Timeline Integration & DeepGit Commit Graph
> Auto-refreshing **DeepGit History** entries inside VS Code's **Explorer → Timeline** drawer with commit diff tooltips, seamlessly jumping into the multi-lane Canvas Commit Graph.

[![DeepGit Explorer Timeline & Commit Graph Showcase](resources/timeline-and-graph.jpg)](https://toolsbyjs.github.io/deepgit/#visual-tour)

---

## Why DeepGit?

| Capability | DeepGit (`MIT`) | Legacy Paid / Fragmented Extensions |
| :--- | :---: | :--- |
| **Private Repositories** | **100% Free** | Paywalled Commit Graph, Worktrees & Visual History |
| **Privacy & Accounts** | **Zero Accounts, Zero Telemetry** | Account sign-in nags & cloud sync hooks |
| **Git Engine** | **Native Rust (`gitoxide` `gix 0.91`) Sidecar** | Node.js CLI spawns on extension host event loop |
| **Commit Graph + WIP + 2-Commit Diff** | **Virtualized HTML5 Canvas + Context Menu** | Separate graph extension or paid tier |
| **File, Line (`-L`) & Symbol History** | **Churn Chart + Workspace `-S` + Dep Graph** | Separate extension required |
| **3-Way Merge Conflict Resolver** | **Side-by-Side Current/Base/Incoming + AI** | Paid or manual conflict markers |
| **Interactive Rebase + Live Conflicts** | **Visual `CustomTextEditor` + Topology Rail** | Plain text or split tools |
| **Interactive PR Reviewer & CI Checks** | **Diffs, Comments, Approvals & Pipelines** | Browser switch or paid tier |
| **AI Workflows** | **12 Modes (Subscriptions + Ollama + BYOK)** | Locked behind proprietary token quotas |

---

## Interactive Architecture (Pan & Zoom)

```mermaid
flowchart LR
    subgraph Webviews["HTML5 Canvas Webviews (Browser)"]
        CG["Canvas Commit Graph<br/>(60 FPS DAG, WIP Row, 2-Commit Diff)"]
        MC["3-Way Merge Conflict Resolver<br/>(Current / Base / Incoming + CodeLens)"]
        PR["Interactive PR Reviewer<br/>(Comments, CI Checks, Diffs)"]
        SG["Symbol History &amp; Dep Graph<br/>(Canvas Churn Map + git log -S)"]
    end

    subgraph TS["Thin VS Code TS Host (~15%)"]
        UI["Blame, Heatmap, Status Bar, CodeLens,<br/>TreeViews, deepgit-rev:// VFS"]
        AI["Subscription + BYOK AI &amp; PR Client<br/>(vscode.lm, GitHub OAuth, CLIs, SecretStorage)"]
        RPC["RustSidecarClient<br/>(Content-Length stdio IPC)"]
    end

    subgraph Rust["Native Rust Sidecar (~85%): deepgit-core"]
        Router["JSON-RPC Router (43 Methods)<br/>+ compute_graph_lanes()"]
        Gix["gitoxide (gix 0.91)<br/>blame_file, discover, commit-graph"]
        CLI["Git CLI Fallback &amp; Write Ops<br/>merge-tree, log -L/-S, conflicts, worktrees"]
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
<summary><strong>1. Code Archaeology, 3-Way Conflicts, PR Reviews &amp; Dependency Graph</strong> (click to expand)</summary>

- **Unified `BlameCacheService`:** Runs pure-Rust `gix::blame_file` once per clean file (with porcelain CLI fallback for dirty working-tree lines), powering subtle dimmed inline blame (`deepgit.blame.format`), **Status Bar blame**, toggleable **Gutter File Blame**, **6-Bucket Gutter Heatmap**, **CodeLens**, and **Autolinks**.
- **3-Way Visual Merge Conflict Editor (`v0.3.0`):** Parses 2-way and `diff3` (`|||||||`) + stage `:1:` base conflicts in Rust, with inline CodeLenses (`Accept Current`, `Accept Incoming`, `Accept Both`, `AI Resolve Hunk`) and a side-by-side 3-column resolver (`Save & Stage`).
- **Interactive PR Reviewer (`v0.4.0`):** Fetches PR/MR files, threaded comments, and live CI Check Runs / GitLab Pipelines; supports side-by-side diffs, **AI Review PR**, **Open in Worktree**, and submitting **Comment / Approve / Request Changes** directly inside VS Code.
- **Source Control Tab History (`v0.6.0`):** Embedded **DeepGit History** view directly inside VS Code's native **Source Control (`scm`)** sidebar—showing active file history + repository commits, expandable commit changed files with `+add/-del` stats, click-to-diff, inline **Open in Graph** / **Copy SHA**, and VS Code Timeline integration.
- **Everyday Editor Ergonomics & Revision Time-Travel (`v0.7.0`):** Smart active-editor multi-repo tracking, **Editor Title** buttons & `Alt+G [` / `Alt+G ]` shortcuts to step backward/forward across file commits in virtual diffs, clickable blame hover action links, reliable first-open Commit Graph focus, and full context actions on Branches (`Checkout`, `Create Branch`, `Merge`, `Preview Conflicts`) and Stashes (`Save`, `Apply`, `Pop`, `Drop`).
- **Unified Right-Click Context Submenus & Quick Switcher (`v0.8.0`):** Categorized **DeepGit** submenus across **Editor**, **Editor Gutter / Line Numbers**, **Explorer**, and **Source Control Changes** (`scm/resourceState/context`), expanded DeepGit TreeView right-click actions, plus **DeepGit: Quick Switch Views, Overlays & Workflows** (`Alt+G Alt+S`) showing live `[ON]`/`[OFF]` overlay toggles.
- **Workspace Symbol History &amp; Dependency Graph (`v0.5.0`):** Interactive Canvas graph mapping module imports weighted by Git commit churn hotspots, paired with `git log -S` symbol evolution search across the workspace.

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
<summary><strong>3. All 40 VS Code Commands, 7 Keybindings &amp; 43 Rust JSON-RPC Methods</strong> (click to expand)</summary>

- **Quick Switch, Graph &amp; History Navigation:** `deepgit.quickSwitch` (`Alt+G Alt+S`), `deepgit.openCommitGraph` (`Alt+G Alt+G`), `deepgit.openVisualFileHistory` (`Alt+G Alt+H`), `deepgit.viewLineHistory` (`Alt+G Alt+L`), `deepgit.viewFolderHistory`, `deepgit.fileRevisionPrev` (`Alt+G [`), `deepgit.fileRevisionNext` (`Alt+G ]`), `deepgit.openDependencyGraph`, `deepgit.searchSymbolHistory`, `deepgit.openCommitFileDiff`, `deepgit.openCommitFromScm`, `deepgit.copyCommitHash`, `deepgit.checkMergeConflicts`
- **Blame, Rebase &amp; Conflict Resolution:** `deepgit.toggleInlineBlame` (`Alt+G Alt+B`), `deepgit.toggleGutterHeatmap`, `deepgit.toggleGutterBlame`, `deepgit.toggleCodeLens`, `deepgit.openInteractiveRebasePreview`, `deepgit.openMergeConflictEditor`, `deepgit.resolveInlineConflict`
- **Branches, Stashes, Worktrees, Reflog, Patches &amp; PRs:** `deepgit.checkoutBranch`, `deepgit.createBranchFromItem`, `deepgit.mergeBranchIntoCurrent`, `deepgit.compareBranchWithHead`, `deepgit.stashSave`, `deepgit.stashApply`, `deepgit.stashPop`, `deepgit.stashDrop`, `deepgit.createWorktree`, `deepgit.openWorktree`, `deepgit.removeWorktree`, `deepgit.recoverReflogCommit`, `deepgit.applyPatchFromClipboard`, `deepgit.connectGitHubAuth`, `deepgit.connectGitLabAuth`, `deepgit.openPrReviewer`, `deepgit.checkoutPrWorktree`, `deepgit.refreshViews`
- **AI:** `deepgit.configureAI`, `deepgit.aiGenerateCommitMessage`
- **Rust Sidecar (`rust/src/main.rs`):** 43 `Content-Length`-framed JSON-RPC methods covering graph lanes, `gix` blame, `log -L`/`-S`, dependency import scanning, 3-way conflict parsing/staging, `merge-tree`, rebase state, repo health/maintenance, worktrees, stashes, reflog, and patches — documented in full on [the interactive docs site](https://toolsbyjs.github.io/deepgit/#rpc-protocol).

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
code --install-extension deepgit-0.8.0.vsix --force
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
