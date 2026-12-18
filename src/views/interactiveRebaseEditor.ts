import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AiService } from '../core/aiService';
import { RebaseStateResult, RustSidecarClient } from '../core/rustClient';

export class InteractiveRebaseEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = 'deepgit.interactiveRebase';

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client: RustSidecarClient,
    private readonly aiService: AiService,
    private readonly getRepoPath: () => string | undefined
  ) {}

  static openLayoutPreview(extensionUri: vscode.Uri): void {
    const panel = vscode.window.createWebviewPanel(
      'deepgit.interactiveRebasePreview',
      'DeepGit: Interactive Rebase (Preview)',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')]
      }
    );

    panel.iconPath = new vscode.ThemeIcon('list-ordered');
    panel.webview.html = buildRebaseHtml(panel.webview, extensionUri);

    const sampleTodo = [
      'pick 9f4c21a feat(rust): add streaming gitoxide blame cache',
      'reword 3b81d04 feat(graph): render high-dpi bezier commit lanes',
      'squash 7e10a9c wip: tweak lane color palette',
      'fixup 1d55e80 fix: clamp scroll offset on resize',
      'edit a82c441 feat(rebase): wire git-rebase-todo custom editor',
      'drop 44c9b12 chore: temporary debug logging',
      '',
      '# Rebase 0a1b2c3..44c9b12 onto 0a1b2c3 (6 commands)'
    ].join('\n');

    panel.webview.onDidReceiveMessage((msg) => {
      if (msg.type === 'ready') {
        void panel.webview.postMessage({
          type: 'init',
          text: sampleTodo,
          isPreview: true,
          step: 'Preview Mode',
          conflicts: [
            { path: 'rust/src/git_engine.rs', conflictCount: 2 },
            { path: 'src/webviews/commit-graph/graphCanvas.ts', conflictCount: 1 }
          ]
        });
      }
    });
  }

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel
  ): Promise<void> {
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist')]
    };
    webviewPanel.webview.html = buildRebaseHtml(webviewPanel.webview, this.extensionUri);

    let applyingFromWebview = false;

    const pushDocument = async () => {
      const repoPath = this.getRepoPath();
      let rebaseState: RebaseStateResult = { inProgress: false, step: 'Editing plan', conflicts: [] };
      if (repoPath) {
        rebaseState = await this.client
          .request<RebaseStateResult>('git/rebaseState', { repoPath })
          .catch(() => rebaseState);
      }

      void webviewPanel.webview.postMessage({
        type: 'init',
        text: document.getText(),
        isPreview: false,
        step: rebaseState.step,
        conflicts: rebaseState.conflicts
      });
    };

    const changeSub = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() === document.uri.toString() && !applyingFromWebview) {
        void pushDocument();
      }
    });

    webviewPanel.webview.onDidReceiveMessage(async (msg) => {
      const repoPath = this.getRepoPath();
      if (msg.type === 'ready') {
        await pushDocument();
      } else if (msg.type === 'updateTodo' && typeof msg.text === 'string') {
        applyingFromWebview = true;
        const edit = new vscode.WorkspaceEdit();
        const fullRange = new vscode.Range(0, 0, document.lineCount, 0);
        edit.replace(document.uri, fullRange, msg.text);
        await vscode.workspace.applyEdit(edit);
        applyingFromWebview = false;
      } else if (msg.type === 'saveAndContinue') {
        await document.save();
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      } else if (msg.type === 'abortRebase') {
        const edit = new vscode.WorkspaceEdit();
        const fullRange = new vscode.Range(0, 0, document.lineCount, 0);
        edit.replace(document.uri, fullRange, '');
        await vscode.workspace.applyEdit(edit);
        await document.save();
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      } else if (msg.type === 'openConflictFile' && typeof msg.filePath === 'string' && repoPath) {
        const uri = vscode.Uri.file(path.join(repoPath, msg.filePath));
        await vscode.window.showTextDocument(uri);
      } else if (msg.type === 'aiResolveConflict' && typeof msg.filePath === 'string' && repoPath) {
        try {
          const full = path.join(repoPath, msg.filePath);
          const content = fs.readFileSync(full, 'utf8');
          const suggestion = await this.aiService.complete(
            'You are resolving a Git rebase conflict. Inspect the <<<<<<< / ======= / >>>>>>> conflict blocks and provide clean resolved code blocks with brief reasoning.',
            `File: ${msg.filePath}\n\n${content.slice(0, 12000)}`
          );
          const doc = await vscode.workspace.openTextDocument({
            language: 'markdown',
            content: `# DeepGit AI Conflict Suggestion: ${msg.filePath}\n\n${suggestion}\n`
          });
          await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
        } catch (err) {
          vscode.window.showErrorMessage(`AI Conflict Suggest failed: ${String(err)}`);
        }
      }
    });

    webviewPanel.onDidDispose(() => changeSub.dispose());
  }
}

function buildRebaseHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'webviews', 'interactive-rebase.js')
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
  <title>DeepGit Interactive Rebase</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
