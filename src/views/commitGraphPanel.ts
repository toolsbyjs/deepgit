import * as vscode from 'vscode';
import { AiService } from '../core/aiService';
import {
  ActionResult,
  CommitDetails,
  CompareResult,
  GraphResult,
  MergeTreeResult,
  RepoHealthResult,
  RustSidecarClient
} from '../core/rustClient';
import { VirtualRevisionProvider } from '../core/virtualDocProvider';

export class CommitGraphPanel {
  private static current: CommitGraphPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];
  private pendingFocusHash: string | undefined;

  private constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client: RustSidecarClient,
    private readonly aiService: AiService,
    private repoPath: string | undefined,
    private readonly onRepoMutated: () => void
  ) {
    this.panel = vscode.window.createWebviewPanel(
      'deepgit.commitGraph',
      'DeepGit: Commit Graph',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')]
      }
    );

    this.panel.iconPath = new vscode.ThemeIcon('git-commit');
    this.panel.webview.html = this.getHtml(this.panel.webview);

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (msg) => void this.handleMessage(msg),
      null,
      this.disposables
    );
  }

  static show(
    extensionUri: vscode.Uri,
    client: RustSidecarClient,
    aiService: AiService,
    repoPath: string | undefined,
    onRepoMutated: () => void,
    focusHash?: string
  ): void {
    if (CommitGraphPanel.current) {
      CommitGraphPanel.current.repoPath = repoPath;
      CommitGraphPanel.current.pendingFocusHash = focusHash;
      CommitGraphPanel.current.panel.reveal(vscode.ViewColumn.One);
      void CommitGraphPanel.current.loadGraph({});
      return;
    }
    const created = new CommitGraphPanel(
      extensionUri,
      client,
      aiService,
      repoPath,
      onRepoMutated
    );
    created.pendingFocusHash = focusHash;
    CommitGraphPanel.current = created;
  }

  private async handleMessage(msg: {
    type: string;
    query?: string;
    branch?: string;
    author?: string;
    codeSearch?: string;
    includeRemotes?: boolean;
    hideMerges?: boolean;
    nlPrompt?: string;
    skip?: number;
    append?: boolean;
    hash?: string;
    filePath?: string;
    op?: string;
    base?: string;
    target?: string;
    mode?: string;
    selector?: string;
    text?: string;
  }): Promise<void> {
    if (msg.type === 'ready' || msg.type === 'loadGraph') {
      await this.loadGraph({
        query: msg.query,
        branch: msg.branch,
        author: msg.author,
        codeSearch: msg.codeSearch,
        includeRemotes: msg.includeRemotes,
        hideMerges: msg.hideMerges,
        skip: msg.skip,
        append: msg.append
      });
      if (msg.type === 'ready' && this.repoPath) {
        await this.sendRepoHealth();
      }
      return;
    }

    if (!this.repoPath) return;

    if (msg.type === 'selectCommit' && msg.hash) {
      try {
        const details = await this.client.request<CommitDetails>('git/commitDetails', {
          repoPath: this.repoPath,
          hash: msg.hash
        });
        void this.panel.webview.postMessage({ type: 'commitDetails', details });
      } catch (err) {
        void this.panel.webview.postMessage({ type: 'error', message: String(err) });
      }
    } else if (msg.type === 'openFileDiff' && msg.hash && msg.filePath) {
      const left = VirtualRevisionProvider.buildUri(this.repoPath, `${msg.hash}~1`, msg.filePath);
      const right = VirtualRevisionProvider.buildUri(this.repoPath, msg.hash, msg.filePath);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${msg.filePath} (${msg.hash.slice(0, 7)})`
      );
    } else if (msg.type === 'openCompareFileDiff' && msg.base && msg.target && msg.filePath) {
      const left = VirtualRevisionProvider.buildUri(this.repoPath, msg.base, msg.filePath);
      const right = VirtualRevisionProvider.buildUri(this.repoPath, msg.target, msg.filePath);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${msg.filePath} (${msg.base.slice(0, 7)}..${msg.target.slice(0, 7)})`
      );
    } else if (msg.type === 'openWorkingFileDiff' && msg.filePath) {
      const left = VirtualRevisionProvider.buildUri(this.repoPath, 'HEAD', msg.filePath);
      const right = vscode.Uri.file(require('path').join(this.repoPath, msg.filePath));
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${msg.filePath} (HEAD ↔ Working Tree)`
      );
    } else if (msg.type === 'commitAction' && msg.op) {
      await this.runCommitAction(msg.op, msg.hash ?? '', msg.mode, msg.text);
    } else if (msg.type === 'workingAction' && msg.op) {
      await this.runWorkingAction(msg.op);
    } else if (msg.type === 'stashAction' && msg.op && msg.selector) {
      await this.runStashAction(msg.op, msg.selector);
    } else if (msg.type === 'fetchRemotes') {
      try {
        const res = await this.client.request<ActionResult>('git/fetch', {
          repoPath: this.repoPath
        });
        vscode.window.showInformationMessage(res.message);
        this.onRepoMutated();
        await this.loadGraph({});
      } catch (err) {
        vscode.window.showErrorMessage(`Fetch failed: ${String(err)}`);
      }
    } else if (msg.type === 'compareRefs' && msg.base && msg.target) {
      try {
        const [compare, mergeCheck] = await Promise.all([
          this.client.request<CompareResult>('git/compareRefs', {
            repoPath: this.repoPath,
            base: msg.base,
            target: msg.target
          }),
          this.client.request<MergeTreeResult>('git/mergeTree', {
            repoPath: this.repoPath,
            base: msg.base,
            target: msg.target
          })
        ]);
        void this.panel.webview.postMessage({ type: 'compareResult', compare, mergeCheck });
      } catch (err) {
        vscode.window.showErrorMessage(`Compare failed: ${String(err)}`);
      }
    } else if (msg.type === 'runMaintenance') {
      try {
        const res = await this.client.request<ActionResult>('git/runMaintenance', {
          repoPath: this.repoPath
        });
        vscode.window.showInformationMessage(res.message);
        await this.sendRepoHealth();
      } catch (err) {
        vscode.window.showErrorMessage(`Maintenance failed: ${String(err)}`);
      }
    } else if (msg.type === 'aiExplainCommit' && msg.hash) {
      try {
        const [details, patch] = await Promise.all([
          this.client.request<CommitDetails>('git/commitDetails', {
            repoPath: this.repoPath,
            hash: msg.hash
          }),
          this.client.request<string>('git/exportPatch', {
            repoPath: this.repoPath,
            hash: msg.hash
          })
        ]);
        const explanation = await this.aiService.complete(
          'You are a concise senior code reviewer. Explain what this commit changes, why it matters, and any risks in 4-6 bullet points.',
          `Commit: ${details.subject}\nAuthor: ${details.author}\n\n${patch.slice(0, 8000)}`
        );
        void this.panel.webview.postMessage({
          type: 'aiExplanation',
          hash: msg.hash,
          text: explanation
        });
      } catch (err) {
        vscode.window.showErrorMessage(`AI Explain failed: ${String(err)}`);
      }
    } else if (msg.type === 'aiNlFilter' && msg.nlPrompt) {
      try {
        const raw = await this.aiService.complete(
          'Translate the user request into pure JSON with optional string keys: "query" (commit message grep), "author" (author name), "codeSearch" (exact code string for git -S), "branch". Return ONLY valid JSON with no markdown.',
          msg.nlPrompt
        );
        const cleaned = raw.replace(/^```json\s*|\s*```$/g, '').trim();
        const filters = JSON.parse(cleaned) as {
          query?: string;
          author?: string;
          codeSearch?: string;
          branch?: string;
        };
        void this.panel.webview.postMessage({ type: 'applyFilters', filters });
      } catch (err) {
        vscode.window.showErrorMessage(`AI Filter failed: ${String(err)}`);
      }
    }
  }

  private async runWorkingAction(op: string): Promise<void> {
    if (!this.repoPath) return;
    try {
      if (op === 'stashSave') {
        const message = await vscode.window.showInputBox({
          title: 'DeepGit: Stash Uncommitted Changes',
          placeHolder: 'Optional stash message'
        });
        if (message === undefined) return;
        const res = await this.client.request<ActionResult>('git/stashSave', {
          repoPath: this.repoPath,
          message
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'cleanUntracked') {
        const confirm = await vscode.window.showWarningMessage(
          'Delete all untracked files and directories (`git clean -fd`)?',
          { modal: true },
          'Clean Untracked'
        );
        if (confirm !== 'Clean Untracked') return;
        const res = await this.client.request<ActionResult>('git/cleanUntracked', {
          repoPath: this.repoPath
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'discardAll') {
        const confirm = await vscode.window.showWarningMessage(
          'Discard all unstaged modifications (`git checkout -- .`)?',
          { modal: true },
          'Discard Changes'
        );
        if (confirm !== 'Discard Changes') return;
        const res = await this.client.request<ActionResult>('git/discardAll', {
          repoPath: this.repoPath
        });
        vscode.window.showInformationMessage(res.message);
      }
      this.onRepoMutated();
      await this.loadGraph({});
    } catch (err) {
      vscode.window.showErrorMessage(`Working tree action failed: ${String(err)}`);
    }
  }

  private async runStashAction(op: string, selector: string): Promise<void> {
    if (!this.repoPath) return;
    const method =
      op === 'pop' ? 'git/stashPop' : op === 'drop' ? 'git/stashDrop' : 'git/stashApply';
    try {
      if (op === 'drop') {
        const confirm = await vscode.window.showWarningMessage(
          `Drop ${selector}?`,
          { modal: true },
          'Drop Stash'
        );
        if (confirm !== 'Drop Stash') return;
      }
      const res = await this.client.request<ActionResult>(method, {
        repoPath: this.repoPath,
        selector
      });
      vscode.window.showInformationMessage(res.message);
      this.onRepoMutated();
      await this.loadGraph({});
    } catch (err) {
      vscode.window.showErrorMessage(`Stash action failed: ${String(err)}`);
    }
  }

  private async runCommitAction(
    op: string,
    hash: string,
    mode?: string,
    text?: string
  ): Promise<void> {
    if (!this.repoPath) return;
    try {
      if (op === 'copyHash') {
        await vscode.env.clipboard.writeText(hash);
        vscode.window.showInformationMessage(`Copied SHA ${hash.slice(0, 7)}.`);
        return;
      }
      if (op === 'copyMessage') {
        await vscode.env.clipboard.writeText(text ?? '');
        vscode.window.showInformationMessage('Copied commit message.');
        return;
      }
      if (op === 'copyPatch') {
        const patch = await this.client.request<string>('git/exportPatch', {
          repoPath: this.repoPath,
          hash
        });
        await vscode.env.clipboard.writeText(patch);
        vscode.window.showInformationMessage(`Copied patch for ${hash.slice(0, 7)} to clipboard.`);
        return;
      }

      if (op === 'createBranch' || op === 'createTag') {
        const label = op === 'createBranch' ? 'Branch Name' : 'Tag Name';
        const name = await vscode.window.showInputBox({
          title: `DeepGit: ${label} at ${hash.slice(0, 7)}`
        });
        if (!name || !name.trim()) return;
        const method = op === 'createBranch' ? 'git/createBranch' : 'git/createTag';
        const res = await this.client.request<ActionResult>(method, {
          repoPath: this.repoPath,
          name: name.trim(),
          target: hash
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'checkout') {
        const res = await this.client.request<ActionResult>('git/checkout', {
          repoPath: this.repoPath,
          target: hash
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'merge') {
        const res = await this.client.request<ActionResult>('git/mergeRef', {
          repoPath: this.repoPath,
          target: hash
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'rebase') {
        const res = await this.client.request<ActionResult>('git/rebaseOnto', {
          repoPath: this.repoPath,
          target: hash
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'cherryPick') {
        const res = await this.client.request<ActionResult>('git/cherryPick', {
          repoPath: this.repoPath,
          hash
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'revert') {
        const res = await this.client.request<ActionResult>('git/revert', {
          repoPath: this.repoPath,
          hash
        });
        vscode.window.showInformationMessage(res.message);
      } else if (op === 'reset') {
        const chosenMode =
          mode ??
          (await vscode.window.showQuickPick(['soft', 'mixed', 'hard'], {
            title: `Reset current branch to ${hash.slice(0, 7)}`
          }));
        if (!chosenMode) return;
        if (chosenMode === 'hard') {
          const confirm = await vscode.window.showWarningMessage(
            `Hard reset to ${hash.slice(0, 7)} will discard uncommitted changes. Continue?`,
            { modal: true },
            'Hard Reset'
          );
          if (confirm !== 'Hard Reset') return;
        }
        const res = await this.client.request<ActionResult>('git/reset', {
          repoPath: this.repoPath,
          target: hash,
          mode: chosenMode
        });
        vscode.window.showInformationMessage(res.message);
      }

      this.onRepoMutated();
      await this.loadGraph({});
    } catch (err) {
      vscode.window.showErrorMessage(`Git action failed: ${String(err)}`);
    }
  }

  private async sendRepoHealth(): Promise<void> {
    if (!this.repoPath) return;
    try {
      const health = await this.client.request<RepoHealthResult>('git/repoHealth', {
        repoPath: this.repoPath
      });
      void this.panel.webview.postMessage({ type: 'repoHealth', health });
    } catch {
      // Non-fatal
    }
  }

  private async loadGraph(opts: {
    query?: string;
    branch?: string;
    author?: string;
    codeSearch?: string;
    includeRemotes?: boolean;
    hideMerges?: boolean;
    skip?: number;
    append?: boolean;
  }): Promise<void> {
    if (!this.repoPath) {
      void this.panel.webview.postMessage({
        type: 'graphData',
        payload: null,
        notice: 'No Git repository detected in the current workspace. Showing interactive UI layout preview.'
      });
      return;
    }

    try {
      const payload = await this.client.request<GraphResult>('git/graph', {
        repoPath: this.repoPath,
        limit: 250,
        skip: opts.skip ?? 0,
        query: opts.query ?? '',
        branch: opts.branch ?? '',
        author: opts.author ?? '',
        codeSearch: opts.codeSearch ?? '',
        includeRemotes: opts.includeRemotes ?? true,
        hideMerges: opts.hideMerges ?? false
      });
      void this.panel.webview.postMessage({
        type: 'graphData',
        payload,
        skip: opts.skip ?? 0,
        append: Boolean(opts.append)
      });
      if (this.pendingFocusHash && !opts.append) {
        const hash = this.pendingFocusHash;
        this.pendingFocusHash = undefined;
        void this.panel.webview.postMessage({ type: 'focusCommit', hash });
      }
    } catch (err) {
      void this.panel.webview.postMessage({
        type: 'graphData',
        payload: null,
        notice: `Rust sidecar unavailable (${String(err)}). Showing interactive UI layout preview.`
      });
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webviews', 'commit-graph.js')
    );
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let nonce = '';
    for (let i = 0; i < 24; i++) {
      nonce += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DeepGit Commit Graph</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    CommitGraphPanel.current = undefined;
    for (const d of this.disposables) d.dispose();
  }
}
