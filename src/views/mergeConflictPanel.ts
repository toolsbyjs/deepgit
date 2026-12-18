import * as vscode from 'vscode';
import { AiService } from '../core/aiService';
import { ActionResult, ConflictHunk, ConflictScanResult, RustSidecarClient } from '../core/rustClient';

export class MergeConflictPanel {
  private static current: MergeConflictPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client: RustSidecarClient,
    private readonly aiService: AiService,
    private repoPath: string | undefined,
    private targetFile: string,
    private readonly onResolved: () => void
  ) {
    this.panel = vscode.window.createWebviewPanel(
      'deepgit.mergeConflictEditor',
      'DeepGit: 3-Way Merge Conflict Editor',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')]
      }
    );

    this.panel.iconPath = new vscode.ThemeIcon('git-merge');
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
    onResolved: () => void,
    targetFile = ''
  ): void {
    if (MergeConflictPanel.current) {
      MergeConflictPanel.current.repoPath = repoPath;
      if (targetFile) MergeConflictPanel.current.targetFile = targetFile;
      MergeConflictPanel.current.panel.reveal(vscode.ViewColumn.One);
      void MergeConflictPanel.current.scan(MergeConflictPanel.current.targetFile);
      return;
    }
    MergeConflictPanel.current = new MergeConflictPanel(
      extensionUri,
      client,
      aiService,
      repoPath,
      targetFile,
      onResolved
    );
  }

  private async handleMessage(msg: {
    type: string;
    filePath?: string;
    content?: string;
    stage?: boolean;
    hunk?: ConflictHunk;
  }): Promise<void> {
    if (msg.type === 'ready') {
      await this.scan(this.targetFile);
    } else if (msg.type === 'scan') {
      await this.scan(msg.filePath ?? '');
    } else if (msg.type === 'applyResolution' && this.repoPath && msg.filePath && typeof msg.content === 'string') {
      try {
        const res = await this.client.request<ActionResult>('git/resolveConflict', {
          repoPath: this.repoPath,
          filePath: msg.filePath,
          content: msg.content,
          stage: Boolean(msg.stage)
        });
        vscode.window.showInformationMessage(res.message);
        this.onResolved();
        await this.scan('');
      } catch (err) {
        vscode.window.showErrorMessage(`Failed to save conflict resolution: ${String(err)}`);
      }
    } else if (msg.type === 'aiResolveHunk' && msg.hunk && msg.filePath) {
      try {
        const resolved = await this.aiService.complete(
          'Resolve this 3-way Git merge conflict cleanly. Return ONLY the final resolved code snippet with zero markdown fences and zero commentary.',
          `File: ${msg.filePath}\n\n[CURRENT (${msg.hunk.oursLabel})]:\n${msg.hunk.ours}\n\n[BASE]:\n${msg.hunk.base}\n\n[INCOMING (${msg.hunk.theirsLabel})]:\n${msg.hunk.theirs}`
        );
        const cleaned = resolved.replace(/^```[a-zA-Z]*\r?\n|\r?\n```$/g, '');
        void this.panel.webview.postMessage({
          type: 'aiHunkResult',
          hunkIndex: msg.hunk.index,
          text: cleaned
        });
      } catch (err) {
        vscode.window.showErrorMessage(`AI Hunk Resolve failed: ${String(err)}`);
      }
    }
  }

  private async scan(filePath: string): Promise<void> {
    if (!this.repoPath) {
      void this.panel.webview.postMessage({
        type: 'conflictData',
        payload: null,
        notice: 'No Git repository open — showing interactive 3-Way Merge Conflict layout preview.'
      });
      return;
    }

    try {
      const payload = await this.client.request<ConflictScanResult>('git/conflictScan', {
        repoPath: this.repoPath,
        filePath
      });
      void this.panel.webview.postMessage({ type: 'conflictData', payload });
    } catch (err) {
      void this.panel.webview.postMessage({
        type: 'conflictData',
        payload: null,
        notice: `Conflict scan fallback (${String(err)}). Showing layout preview.`
      });
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webviews', 'merge-conflict.js')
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
  <title>DeepGit 3-Way Merge Conflict Editor</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    MergeConflictPanel.current = undefined;
    for (const d of this.disposables) d.dispose();
  }
}
