import * as vscode from 'vscode';
import { AiService } from '../core/aiService';
import { PrService, PullRequestDetails } from '../core/prService';
import { VirtualRevisionProvider } from '../core/virtualDocProvider';

export class PrReviewPanel {
  private static current: PrReviewPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly prService: PrService,
    private readonly aiService: AiService,
    private repoPath: string | undefined,
    private prNumber: number | undefined
  ) {
    this.panel = vscode.window.createWebviewPanel(
      'deepgit.prReviewer',
      prNumber ? `DeepGit: PR #${prNumber}` : 'DeepGit: PR Reviewer (Preview)',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')]
      }
    );

    this.panel.iconPath = new vscode.ThemeIcon('git-pull-request');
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
    prService: PrService,
    aiService: AiService,
    repoPath: string | undefined,
    prNumber?: number
  ): void {
    if (PrReviewPanel.current) {
      PrReviewPanel.current.repoPath = repoPath;
      PrReviewPanel.current.prNumber = prNumber;
      PrReviewPanel.current.panel.title = prNumber
        ? `DeepGit: PR #${prNumber}`
        : 'DeepGit: PR Reviewer (Preview)';
      PrReviewPanel.current.panel.reveal(vscode.ViewColumn.One);
      void PrReviewPanel.current.loadPr();
      return;
    }
    PrReviewPanel.current = new PrReviewPanel(
      extensionUri,
      prService,
      aiService,
      repoPath,
      prNumber
    );
  }

  private async handleMessage(msg: {
    type: string;
    url?: string;
    prNumber?: number;
    branch?: string;
    event?: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
    body?: string;
    pr?: PullRequestDetails;
    filename?: string;
    baseSha?: string;
    headSha?: string;
  }): Promise<void> {
    if (msg.type === 'ready' || msg.type === 'refresh') {
      await this.loadPr();
    } else if (msg.type === 'openWeb' && msg.url) {
      await vscode.env.openExternal(vscode.Uri.parse(msg.url));
    } else if (msg.type === 'openWorktree' && msg.prNumber && msg.branch) {
      await vscode.commands.executeCommand('deepgit.checkoutPrWorktree', {
        payload: { number: msg.prNumber, branch: msg.branch }
      });
    } else if (msg.type === 'openSideDiff' && this.repoPath && msg.filename && msg.baseSha && msg.headSha) {
      const left = VirtualRevisionProvider.buildUri(this.repoPath, msg.baseSha, msg.filename);
      const right = VirtualRevisionProvider.buildUri(this.repoPath, msg.headSha, msg.filename);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${msg.filename} (PR #${this.prNumber ?? ''})`
      );
    } else if (msg.type === 'submitReview' && this.repoPath && msg.prNumber && msg.event) {
      try {
        if (msg.event === 'COMMENT') {
          await this.prService.postPullRequestComment(this.repoPath, msg.prNumber, msg.body ?? '');
        } else {
          await this.prService.submitPullRequestReview(
            this.repoPath,
            msg.prNumber,
            msg.event,
            msg.body ?? ''
          );
        }
        vscode.window.showInformationMessage(`Submitted ${msg.event} on PR #${msg.prNumber}.`);
        await this.loadPr();
      } catch (err) {
        vscode.window.showErrorMessage(`Review failed: ${String(err)}`);
      }
    } else if (msg.type === 'aiReviewPr' && msg.pr) {
      try {
        const diffExcerpt = msg.pr.files
          .slice(0, 12)
          .map((f) => `### ${f.filename} (+${f.additions}/-${f.deletions})\n${f.patch.slice(0, 1200)}`)
          .join('\n\n');
        const summary = await this.aiService.complete(
          'You are a senior engineer reviewing a pull request. Summarize what changed, highlight potential bugs/edge cases, and suggest test checks in concise bullet points.',
          `PR #${msg.pr.number}: ${msg.pr.title}\n\n${msg.pr.body}\n\n${diffExcerpt.slice(0, 12000)}`
        );
        void this.panel.webview.postMessage({ type: 'aiSummary', aiSummary: summary });
      } catch (err) {
        vscode.window.showErrorMessage(`AI PR Review failed: ${String(err)}`);
      }
    }
  }

  private async loadPr(): Promise<void> {
    if (!this.repoPath || !this.prNumber) {
      void this.panel.webview.postMessage({
        type: 'prData',
        pr: null,
        notice: 'Showing Interactive PR Reviewer Layout Preview. Select an open PR in the DeepGit Pull Requests sidebar to review live.'
      });
      return;
    }

    try {
      const pr = await this.prService.getPullRequestDetails(this.repoPath, this.prNumber);
      void this.panel.webview.postMessage({ type: 'prData', pr });
    } catch (err) {
      void this.panel.webview.postMessage({
        type: 'prData',
        pr: null,
        notice: `Unable to load PR #${this.prNumber} (${String(err)}). Showing layout preview.`
      });
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webviews', 'pr-reviewer.js')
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
  <title>DeepGit PR Reviewer</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    PrReviewPanel.current = undefined;
    for (const d of this.disposables) d.dispose();
  }
}
