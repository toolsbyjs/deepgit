import * as path from 'path';
import * as vscode from 'vscode';
import { FileHistoryPoint, LineHistoryPoint, RustSidecarClient } from '../core/rustClient';
import { VirtualRevisionProvider } from '../core/virtualDocProvider';

export type HistoryViewMode =
  | { kind: 'file'; targetPath: string }
  | { kind: 'folder'; targetPath: string }
  | { kind: 'line'; targetPath: string; startLine: number; endLine: number };

export class VisualFileHistoryPanel {
  private static current: VisualFileHistoryPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client: RustSidecarClient,
    private repoPath: string,
    private mode: HistoryViewMode
  ) {
    this.panel = vscode.window.createWebviewPanel(
      'deepgit.visualFileHistory',
      buildTitle(mode),
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')]
      }
    );

    this.panel.iconPath = new vscode.ThemeIcon('graph-line');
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
    repoPath: string,
    mode: HistoryViewMode
  ): void {
    if (VisualFileHistoryPanel.current) {
      VisualFileHistoryPanel.current.repoPath = repoPath;
      VisualFileHistoryPanel.current.mode = mode;
      VisualFileHistoryPanel.current.panel.title = buildTitle(mode);
      VisualFileHistoryPanel.current.panel.reveal(vscode.ViewColumn.One);
      void VisualFileHistoryPanel.current.loadHistory();
      return;
    }
    VisualFileHistoryPanel.current = new VisualFileHistoryPanel(
      extensionUri,
      client,
      repoPath,
      mode
    );
  }

  private async handleMessage(msg: { type: string; hash?: string }): Promise<void> {
    if (msg.type === 'ready' || msg.type === 'refresh') {
      await this.loadHistory();
      return;
    }
    if (!msg.hash || this.mode.kind === 'folder') return;

    const rel = path.relative(this.repoPath, this.mode.targetPath).replace(/\\/g, '/');

    if (msg.type === 'openDiff') {
      const left = VirtualRevisionProvider.buildUri(this.repoPath, `${msg.hash}~1`, rel);
      const right = VirtualRevisionProvider.buildUri(this.repoPath, msg.hash, rel);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${path.basename(this.mode.targetPath)} (${msg.hash.slice(0, 7)})`
      );
    } else if (msg.type === 'diffWorkspace') {
      const left = VirtualRevisionProvider.buildUri(this.repoPath, msg.hash, rel);
      const right = vscode.Uri.file(this.mode.targetPath);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${path.basename(this.mode.targetPath)} (${msg.hash.slice(0, 7)} ↔ Workspace)`
      );
    } else if (msg.type === 'openAtRevision') {
      const uri = VirtualRevisionProvider.buildUri(this.repoPath, msg.hash, rel);
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc, { preview: true });
    }
  }

  private async loadHistory(): Promise<void> {
    const rel = path.relative(this.repoPath, this.mode.targetPath).replace(/\\/g, '/') || '.';
    try {
      if (this.mode.kind === 'line') {
        const linePoints = await this.client.request<LineHistoryPoint[]>('git/lineHistory', {
          repoPath: this.repoPath,
          filePath: rel,
          startLine: this.mode.startLine,
          endLine: this.mode.endLine,
          limit: 60
        });
        void this.panel.webview.postMessage({
          type: 'lineHistoryData',
          filePath: `${rel}:${this.mode.startLine}-${this.mode.endLine}`,
          linePoints
        });
      } else {
        const points = await this.client.request<FileHistoryPoint[]>('git/fileHistory', {
          repoPath: this.repoPath,
          filePath: rel,
          limit: 120
        });
        void this.panel.webview.postMessage({
          type: 'historyData',
          kind: this.mode.kind,
          filePath: rel,
          points
        });
      }
    } catch (err) {
      void this.panel.webview.postMessage({
        type: 'historyData',
        kind: this.mode.kind,
        filePath: rel,
        points: [],
        error: String(err)
      });
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webviews', 'file-history.js')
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
  <title>DeepGit History</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    VisualFileHistoryPanel.current = undefined;
    for (const d of this.disposables) d.dispose();
  }
}

function buildTitle(mode: HistoryViewMode): string {
  const base = path.basename(mode.targetPath) || 'Repository';
  if (mode.kind === 'line') {
    return `DeepGit: Line History (${base}:${mode.startLine}-${mode.endLine})`;
  }
  if (mode.kind === 'folder') {
    return `DeepGit: Folder History (${base})`;
  }
  return `DeepGit: File History (${base})`;
}
