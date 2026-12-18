import * as path from 'path';
import * as vscode from 'vscode';
import { DependencyGraphResult, RustSidecarClient, SymbolHistoryHit } from '../core/rustClient';
import { VirtualRevisionProvider } from '../core/virtualDocProvider';

export class SymbolGraphPanel {
  private static current: SymbolGraphPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client: RustSidecarClient,
    private repoPath: string | undefined,
    private initialSymbol?: string
  ) {
    this.panel = vscode.window.createWebviewPanel(
      'deepgit.symbolGraph',
      'DeepGit: Symbol History & Dependency Graph',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')]
      }
    );

    this.panel.iconPath = new vscode.ThemeIcon('type-hierarchy-sub');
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
    repoPath: string | undefined,
    initialSymbol?: string
  ): void {
    if (SymbolGraphPanel.current) {
      SymbolGraphPanel.current.repoPath = repoPath;
      SymbolGraphPanel.current.initialSymbol = initialSymbol;
      SymbolGraphPanel.current.panel.reveal(vscode.ViewColumn.One);
      void SymbolGraphPanel.current.loadInitial();
      return;
    }
    SymbolGraphPanel.current = new SymbolGraphPanel(extensionUri, client, repoPath, initialSymbol);
  }

  private async handleMessage(msg: {
    type: string;
    symbol?: string;
    filePath?: string;
    hash?: string;
  }): Promise<void> {
    if (msg.type === 'ready') {
      await this.loadInitial();
    } else if (msg.type === 'searchSymbol' && msg.symbol && this.repoPath) {
      await this.searchSymbol(msg.symbol);
    } else if (msg.type === 'openFile' && msg.filePath && this.repoPath) {
      const uri = vscode.Uri.file(path.join(this.repoPath, msg.filePath));
      await vscode.window.showTextDocument(uri);
    } else if (msg.type === 'openFileHistory' && msg.filePath && this.repoPath) {
      const uri = vscode.Uri.file(path.join(this.repoPath, msg.filePath));
      await vscode.commands.executeCommand('deepgit.openVisualFileHistory', uri);
    } else if (msg.type === 'openCommitFileDiff' && msg.hash && msg.filePath && this.repoPath) {
      const left = VirtualRevisionProvider.buildUri(this.repoPath, `${msg.hash}~1`, msg.filePath);
      const right = VirtualRevisionProvider.buildUri(this.repoPath, msg.hash, msg.filePath);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${msg.filePath} (${msg.hash.slice(0, 7)})`
      );
    }
  }

  private async loadInitial(): Promise<void> {
    if (!this.repoPath) {
      void this.panel.webview.postMessage({
        type: 'depGraphData',
        graph: null,
        notice: 'No Git repository open — showing interactive Dependency Graph layout preview.'
      });
    } else {
      try {
        const graph = await this.client.request<DependencyGraphResult>('git/dependencyGraph', {
          repoPath: this.repoPath,
          maxFiles: 140
        });
        void this.panel.webview.postMessage({ type: 'depGraphData', graph });
      } catch (err) {
        void this.panel.webview.postMessage({
          type: 'depGraphData',
          graph: null,
          notice: `Dependency scan fallback (${String(err)}). Showing layout preview.`
        });
      }
    }

    if (this.initialSymbol && this.repoPath) {
      await this.searchSymbol(this.initialSymbol);
    }
  }

  private async searchSymbol(symbol: string): Promise<void> {
    if (!this.repoPath) return;
    try {
      const hits = await this.client.request<SymbolHistoryHit[]>('git/symbolHistory', {
        repoPath: this.repoPath,
        symbol,
        limit: 60
      });
      void this.panel.webview.postMessage({ type: 'symbolHistoryData', symbol, hits });
    } catch (err) {
      vscode.window.showErrorMessage(`Symbol history failed: ${String(err)}`);
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webviews', 'symbol-graph.js')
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
  <title>DeepGit Symbol &amp; Dependency Graph</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    SymbolGraphPanel.current = undefined;
    for (const d of this.disposables) d.dispose();
  }
}
