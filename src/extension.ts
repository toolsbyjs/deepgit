import * as path from 'path';
import * as vscode from 'vscode';
import { AiService } from './core/aiService';
import { FeatureRegistry } from './core/featureRegistry';
import { PrService, PullRequestItem } from './core/prService';
import {
  ActionResult,
  BranchInfo,
  MergeTreeResult,
  ReflogEntry,
  RustSidecarClient,
  WorktreeInfo
} from './core/rustClient';
import { DEEPGIT_REV_SCHEME, VirtualRevisionProvider } from './core/virtualDocProvider';
import {
  BlameCacheService,
  BlameDecorationController,
  DeepGitHoverProvider
} from './views/blameDecorations';
import { DeepGitCodeLensProvider } from './views/codeLensProvider';
import { CommitGraphPanel } from './views/commitGraphPanel';
import { ConflictCodeLensProvider, ParsedInlineConflict } from './views/conflictCodeLens';
import { InteractiveRebaseEditorProvider } from './views/interactiveRebaseEditor';
import { MergeConflictPanel } from './views/mergeConflictPanel';
import { PrHubProvider } from './views/prHubProvider';
import { PrReviewPanel } from './views/prReviewPanel';
import { DeepGitTimelineProvider, ScmHistoryProvider } from './views/scmHistoryProvider';
import { SymbolGraphPanel } from './views/symbolGraphPanel';
import {
  BranchesWorktreesProvider,
  DeepGitTreeItem,
  FileHistoryProvider,
  HomeOverviewProvider,
  ReflogStashesProvider
} from './views/treeProviders';
import { VisualFileHistoryPanel } from './views/visualFileHistoryPanel';

interface BuiltinGitRepo {
  rootUri: vscode.Uri;
  inputBox: { value: string };
  state?: { onDidChange: vscode.Event<void> };
}

interface BuiltinGitApi {
  repositories: BuiltinGitRepo[];
  onDidOpenRepository: vscode.Event<BuiltinGitRepo>;
  onDidCloseRepository: vscode.Event<BuiltinGitRepo>;
}

function getBuiltinGitApi(): BuiltinGitApi | undefined {
  const gitExt = vscode.extensions.getExtension<{ getAPI(version: number): BuiltinGitApi }>('vscode.git');
  if (gitExt?.isActive) {
    return gitExt.exports.getAPI(1);
  }
  return undefined;
}

function getActiveRepoPath(): string | undefined {
  const api = getBuiltinGitApi();
  if (api && api.repositories.length > 0) {
    return api.repositories[0].rootUri.fsPath;
  }
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('DeepGit');
  const client = new RustSidecarClient(context, output);
  const registry = new FeatureRegistry();
  const blameCache = new BlameCacheService(client);
  const aiService = new AiService(context.secrets);
  const prService = new PrService(context.secrets);

  const homeProvider = new HomeOverviewProvider(() => getActiveRepoPath());
  const branchesProvider = new BranchesWorktreesProvider(client, () => getActiveRepoPath());
  const reflogProvider = new ReflogStashesProvider(client, () => getActiveRepoPath());
  const historyProvider = new FileHistoryProvider(
    () => vscode.window.activeTextEditor?.document.uri.fsPath
  );
  const scmHistoryProvider = new ScmHistoryProvider(
    client,
    () => getActiveRepoPath(),
    () => vscode.window.activeTextEditor?.document.uri.fsPath
  );
  const timelineProvider = new DeepGitTimelineProvider(client, () => getActiveRepoPath());
  const prProvider = new PrHubProvider(prService, () => getActiveRepoPath());
  const codeLensProvider = new DeepGitCodeLensProvider(blameCache, () => getActiveRepoPath());
  const conflictLensProvider = new ConflictCodeLensProvider();

  const refreshAll = () => {
    blameCache.invalidate();
    homeProvider.refresh();
    branchesProvider.refresh();
    reflogProvider.refresh();
    historyProvider.refresh();
    scmHistoryProvider.refresh();
    timelineProvider.refresh();
    prProvider.refresh();
    codeLensProvider.refresh();
  };

  context.subscriptions.push(
    output,
    client,
    registry,
    blameCache,
    vscode.workspace.registerTextDocumentContentProvider(
      DEEPGIT_REV_SCHEME,
      new VirtualRevisionProvider(client)
    ),
    vscode.languages.registerHoverProvider(
      { scheme: 'file' },
      new DeepGitHoverProvider(blameCache, () => getActiveRepoPath())
    ),
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, codeLensProvider),
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, conflictLensProvider),
    vscode.window.registerTreeDataProvider('deepgit.homeView', homeProvider),
    vscode.window.registerTreeDataProvider('deepgit.branchesView', branchesProvider),
    vscode.window.registerTreeDataProvider('deepgit.prView', prProvider),
    vscode.window.registerTreeDataProvider('deepgit.reflogView', reflogProvider),
    vscode.window.registerTreeDataProvider('deepgit.historyView', historyProvider),
    vscode.window.registerTreeDataProvider('deepgit.scmHistoryView', scmHistoryProvider),
    vscode.window.registerCustomEditorProvider(
      InteractiveRebaseEditorProvider.viewType,
      new InteractiveRebaseEditorProvider(context.extensionUri, client, aiService, () =>
        getActiveRepoPath()
      ),
      { webviewOptions: { retainContextWhenHidden: true } }
    ),
    vscode.window.onDidChangeActiveTextEditor(() => {
      historyProvider.refresh();
      scmHistoryProvider.refresh();
    })
  );

  try {
    if (typeof vscode.workspace.registerTimelineProvider === 'function') {
      context.subscriptions.push(
        vscode.workspace.registerTimelineProvider('deepgit.timeline', 'DeepGit History', 'file', timelineProvider)
      );
    }
  } catch {
    // Timeline registration may be gated in some VS Code forks; SCM TreeView remains active.
  }

  const gitApi = getBuiltinGitApi();
  if (gitApi) {
    const repoStateSubs = new Set<string>();
    const watchRepo = (repo: BuiltinGitRepo) => {
      const key = repo.rootUri.toString();
      if (repoStateSubs.has(key) || !repo.state?.onDidChange) return;
      repoStateSubs.add(key);
      context.subscriptions.push(repo.state.onDidChange(() => scmHistoryProvider.refresh()));
    };
    gitApi.repositories.forEach(watchRepo);
    context.subscriptions.push(
      gitApi.onDidOpenRepository((repo) => {
        watchRepo(repo);
        refreshAll();
      }),
      gitApi.onDidCloseRepository(() => refreshAll())
    );
  }

  context.subscriptions.push(
    new BlameDecorationController(blameCache, () => getActiveRepoPath())
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('deepgit.openCommitGraph', (arg?: { hash?: string }) => {
      CommitGraphPanel.show(
        context.extensionUri,
        client,
        aiService,
        getActiveRepoPath(),
        refreshAll,
        arg?.hash
      );
    }),
    vscode.commands.registerCommand('deepgit.openVisualFileHistory', (uri?: vscode.Uri) => {
      const repo = getActiveRepoPath();
      const file = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
      if (!repo || !file) {
        vscode.window.showInformationMessage('Open a file inside a Git repository first.');
        return;
      }
      VisualFileHistoryPanel.show(context.extensionUri, client, repo, {
        kind: 'file',
        targetPath: file
      });
    }),
    vscode.commands.registerCommand('deepgit.viewLineHistory', () => {
      const repo = getActiveRepoPath();
      const editor = vscode.window.activeTextEditor;
      if (!repo || !editor || editor.document.uri.scheme !== 'file') {
        vscode.window.showInformationMessage('Open a file and select lines inside a Git repository first.');
        return;
      }
      const startLine = editor.selection.start.line + 1;
      const endLine = editor.selection.end.line + 1;
      VisualFileHistoryPanel.show(context.extensionUri, client, repo, {
        kind: 'line',
        targetPath: editor.document.uri.fsPath,
        startLine,
        endLine
      });
    }),
    vscode.commands.registerCommand('deepgit.viewFolderHistory', (uri?: vscode.Uri) => {
      const repo = getActiveRepoPath();
      const folder = uri?.fsPath ?? repo;
      if (!repo || !folder) {
        vscode.window.showInformationMessage('Open a Git repository folder first.');
        return;
      }
      VisualFileHistoryPanel.show(context.extensionUri, client, repo, {
        kind: 'folder',
        targetPath: folder
      });
    }),
    vscode.commands.registerCommand('deepgit.openCommitFileDiff', async (arg?: { hash?: string; filePath?: string }) => {
      const repo = getActiveRepoPath();
      if (!repo || !arg?.hash || !arg?.filePath) return;
      const left = VirtualRevisionProvider.buildUri(repo, `${arg.hash}~1`, arg.filePath);
      const right = VirtualRevisionProvider.buildUri(repo, arg.hash, arg.filePath);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${arg.filePath} (${arg.hash.slice(0, 7)})`
      );
    }),
    vscode.commands.registerCommand('deepgit.openInteractiveRebasePreview', () => {
      InteractiveRebaseEditorProvider.openLayoutPreview(context.extensionUri);
    }),
    vscode.commands.registerCommand('deepgit.openMergeConflictEditor', (uri?: vscode.Uri) => {
      const repo = getActiveRepoPath();
      const targetFs = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
      const rel = repo && targetFs ? path.relative(repo, targetFs).replace(/\\/g, '/') : '';
      MergeConflictPanel.show(
        context.extensionUri,
        client,
        aiService,
        repo,
        refreshAll,
        rel
      );
    }),
    vscode.commands.registerCommand(
      'deepgit.resolveInlineConflict',
      async (
        uri: vscode.Uri,
        conflict: ParsedInlineConflict,
        choice: 'current' | 'incoming' | 'both' | 'ai'
      ) => {
        let replacement = conflict.ours;
        if (choice === 'incoming') {
          replacement = conflict.theirs;
        } else if (choice === 'both') {
          replacement = [conflict.ours, conflict.theirs].filter(Boolean).join('\n');
        } else if (choice === 'ai') {
          try {
            const raw = await aiService.complete(
              'Resolve this Git conflict cleanly. Return ONLY the final resolved code with no markdown fences.',
              `[CURRENT]:\n${conflict.ours}\n\n[BASE]:\n${conflict.base}\n\n[INCOMING]:\n${conflict.theirs}`
            );
            replacement = raw.replace(/^```[a-zA-Z]*\r?\n|\r?\n```$/g, '');
          } catch (err) {
            vscode.window.showErrorMessage(`AI Resolve failed: ${String(err)}`);
            return;
          }
        }

        const doc = await vscode.workspace.openTextDocument(uri);
        const edit = new vscode.WorkspaceEdit();
        const range = new vscode.Range(
          conflict.startLine,
          0,
          conflict.endLine,
          doc.lineAt(conflict.endLine).text.length
        );
        edit.replace(uri, range, replacement);
        await vscode.workspace.applyEdit(edit);
        conflictLensProvider.refresh();
      }
    ),
    vscode.commands.registerCommand('deepgit.toggleInlineBlame', async () => {
      const cfg = vscode.workspace.getConfiguration('deepgit.features');
      await cfg.update('inlineBlame', !cfg.get<boolean>('inlineBlame', true), true);
    }),
    vscode.commands.registerCommand('deepgit.toggleGutterHeatmap', async () => {
      const cfg = vscode.workspace.getConfiguration('deepgit.features');
      await cfg.update('gutterHeatmap', !cfg.get<boolean>('gutterHeatmap', false), true);
    }),
    vscode.commands.registerCommand('deepgit.toggleGutterBlame', async () => {
      const cfg = vscode.workspace.getConfiguration('deepgit.features');
      await cfg.update('gutterBlame', !cfg.get<boolean>('gutterBlame', false), true);
    }),
    vscode.commands.registerCommand('deepgit.toggleCodeLens', async () => {
      const cfg = vscode.workspace.getConfiguration('deepgit.features');
      await cfg.update('codeLens', !cfg.get<boolean>('codeLens', false), true);
      codeLensProvider.refresh();
    }),
    vscode.commands.registerCommand('deepgit.configureAI', async () => {
      await aiService.configureInteractive();
      homeProvider.refresh();
    }),
    vscode.commands.registerCommand('deepgit.aiGenerateCommitMessage', async () => {
      const repo = getActiveRepoPath();
      if (!repo) {
        vscode.window.showInformationMessage('No active Git repository.');
        return;
      }
      try {
        const diff = await client.request<string>('git/getStagedDiff', { repoPath: repo });
        if (!diff.trim()) {
          vscode.window.showInformationMessage('No staged or working-tree diff found.');
          return;
        }
        const msg = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'DeepGit: Generating commit message...' },
          () =>
            aiService.complete(
              'Write a concise Conventional Commits message (subject <= 72 chars, optional short bullet body). Return ONLY the commit message.',
              diff.slice(0, 12000)
            )
        );
        const api = getBuiltinGitApi();
        if (api && api.repositories.length > 0) {
          api.repositories[0].inputBox.value = msg;
          vscode.window.showInformationMessage('DeepGit placed the generated commit message in Source Control.');
        } else {
          await vscode.env.clipboard.writeText(msg);
          vscode.window.showInformationMessage('Commit message copied to clipboard.');
        }
      } catch (err) {
        vscode.window.showErrorMessage(`AI commit message failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.checkMergeConflicts', async () => {
      const repo = getActiveRepoPath();
      if (!repo) return;
      try {
        const branches = await client.request<BranchInfo[]>('git/branches', { repoPath: repo });
        const pick = await vscode.window.showQuickPick(
          branches.map((b) => b.name),
          { title: 'Check merge-tree conflicts against current HEAD' }
        );
        if (!pick) return;
        const res = await client.request<MergeTreeResult>('git/mergeTree', {
          repoPath: repo,
          base: 'HEAD',
          target: pick
        });
        if (res.hasConflicts) {
          vscode.window.showWarningMessage(
            `${res.summary}: ${res.conflictingFiles.slice(0, 5).join(', ')}`
          );
        } else {
          vscode.window.showInformationMessage(res.summary);
        }
      } catch (err) {
        vscode.window.showErrorMessage(`merge-tree check failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.createWorktree', async () => {
      const repo = getActiveRepoPath();
      if (!repo) return;
      const branch = await vscode.window.showInputBox({
        title: 'DeepGit: New Worktree Branch Name'
      });
      if (!branch || !branch.trim()) return;
      const defaultPath = path.join(path.dirname(repo), `${path.basename(repo)}-${branch.trim().replace(/[\\/]/g, '-')}`);
      const wtPath = await vscode.window.showInputBox({
        title: 'Worktree Directory Path',
        value: defaultPath
      });
      if (!wtPath) return;
      try {
        const res = await client.request<ActionResult>('git/createWorktree', {
          repoPath: repo,
          worktreePath: wtPath,
          branch: branch.trim(),
          createBranch: true
        });
        vscode.window.showInformationMessage(res.message);
        branchesProvider.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(`Create worktree failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.openWorktree', async (item?: DeepGitTreeItem) => {
      const wt = item?.payload as WorktreeInfo | undefined;
      if (!wt?.path) return;
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(wt.path), true);
    }),
    vscode.commands.registerCommand('deepgit.removeWorktree', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const wt = item?.payload as WorktreeInfo | undefined;
      if (!repo || !wt?.path) return;
      try {
        const res = await client.request<ActionResult>('git/removeWorktree', {
          repoPath: repo,
          worktreePath: wt.path
        });
        vscode.window.showInformationMessage(res.message);
        branchesProvider.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(`Remove worktree failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.recoverReflogCommit', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const entry = item?.payload as ReflogEntry | undefined;
      if (!repo || !entry?.hash) return;
      const branch = await vscode.window.showInputBox({
        title: `Recover ${entry.hash} to new branch`,
        value: `recover-${entry.hash.slice(0, 7)}`
      });
      if (!branch || !branch.trim()) return;
      try {
        const res = await client.request<ActionResult>('git/createBranch', {
          repoPath: repo,
          name: branch.trim(),
          target: entry.hash
        });
        vscode.window.showInformationMessage(res.message);
        branchesProvider.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(`Reflog recovery failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.applyPatchFromClipboard', async () => {
      const repo = getActiveRepoPath();
      if (!repo) return;
      const patchContent = await vscode.env.clipboard.readText();
      if (!patchContent.trim()) {
        vscode.window.showInformationMessage('Clipboard is empty.');
        return;
      }
      try {
        const res = await client.request<ActionResult>('git/applyPatch', {
          repoPath: repo,
          patchContent
        });
        vscode.window.showInformationMessage(res.message);
      } catch (err) {
        vscode.window.showErrorMessage(`Apply patch failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.openPrReviewer', (arg?: number | DeepGitTreeItem) => {
      const prNum =
        typeof arg === 'number'
          ? arg
          : (arg?.payload as PullRequestItem | undefined)?.number;
      PrReviewPanel.show(context.extensionUri, prService, aiService, getActiveRepoPath(), prNum);
    }),
    vscode.commands.registerCommand('deepgit.openDependencyGraph', () => {
      SymbolGraphPanel.show(context.extensionUri, client, getActiveRepoPath());
    }),
    vscode.commands.registerCommand('deepgit.searchSymbolHistory', async () => {
      const editor = vscode.window.activeTextEditor;
      let symbol = '';
      if (editor) {
        const wordRange = editor.document.getWordRangeAtPosition(editor.selection.active);
        if (wordRange) symbol = editor.document.getText(wordRange);
      }
      if (!symbol) {
        symbol =
          (await vscode.window.showInputBox({
            title: 'DeepGit: Search Workspace Symbol History (git log -S)',
            placeHolder: 'Function, class, or identifier name...'
          })) ?? '';
      }
      if (!symbol.trim()) return;
      SymbolGraphPanel.show(context.extensionUri, client, getActiveRepoPath(), symbol.trim());
    }),
    vscode.commands.registerCommand('deepgit.connectGitHubAuth', async () => {
      await vscode.authentication.getSession('github', ['repo'], { createIfNone: true });
      prProvider.refresh();
    }),
    vscode.commands.registerCommand('deepgit.connectGitLabAuth', async () => {
      await prService.configureGitLabPat();
      prProvider.refresh();
    }),
    vscode.commands.registerCommand('deepgit.checkoutPrWorktree', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const pr = item?.payload as PullRequestItem | undefined;
      if (!repo || !pr?.branch) return;
      const wtPath = path.join(path.dirname(repo), `${path.basename(repo)}-pr-${pr.number}`);
      try {
        const res = await client.request<ActionResult>('git/createWorktree', {
          repoPath: repo,
          worktreePath: wtPath,
          branch: pr.branch,
          createBranch: false
        });
        vscode.window.showInformationMessage(res.message);
        branchesProvider.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(`PR worktree failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.openCommitFromScm', (item?: DeepGitTreeItem) => {
      const payload = item?.payload as { hash?: string } | undefined;
      CommitGraphPanel.show(
        context.extensionUri,
        client,
        aiService,
        getActiveRepoPath(),
        refreshAll,
        payload?.hash
      );
    }),
    vscode.commands.registerCommand('deepgit.copyCommitHash', async (item?: DeepGitTreeItem) => {
      const payload = item?.payload as { hash?: string; shortHash?: string } | undefined;
      if (!payload?.hash) return;
      await vscode.env.clipboard.writeText(payload.hash);
      vscode.window.showInformationMessage(`Copied commit SHA ${payload.shortHash ?? payload.hash.slice(0, 7)}.`);
    }),
    vscode.commands.registerCommand('deepgit.refreshViews', refreshAll)
  );
}

export function deactivate(): void {
  // Disposables are cleaned up automatically via context.subscriptions.
}
