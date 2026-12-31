import * as path from 'path';
import * as vscode from 'vscode';
import { AiService } from './core/aiService';
import { FeatureRegistry } from './core/featureRegistry';
import { PrService, PullRequestItem } from './core/prService';
import {
  ActionResult,
  BranchInfo,
  FileHistoryPoint,
  MergeTreeResult,
  ReflogEntry,
  RustSidecarClient,
  StashInfo,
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

function isPathInside(parentPath: string, targetPath: string): boolean {
  const rel = path.relative(parentPath, targetPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function getRepoForUri(uri?: vscode.Uri): string | undefined {
  if (uri?.scheme === DEEPGIT_REV_SCHEME) {
    const parsed = VirtualRevisionProvider.parseUri(uri);
    if (parsed?.repoPath) return parsed.repoPath;
  }

  const api = getBuiltinGitApi();
  if (uri?.scheme === 'file' && api && api.repositories.length > 0) {
    let bestMatch: string | undefined;
    for (const repo of api.repositories) {
      const root = repo.rootUri.fsPath;
      if (isPathInside(root, uri.fsPath) && (!bestMatch || root.length > bestMatch.length)) {
        bestMatch = root;
      }
    }
    if (bestMatch) return bestMatch;
  }

  if (uri) {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder) return folder.uri.fsPath;
  }

  if (api && api.repositories.length > 0) {
    return api.repositories[0].rootUri.fsPath;
  }
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function getActiveRepoPath(): string | undefined {
  return getRepoForUri(vscode.window.activeTextEditor?.document.uri);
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
  const timelineProvider = new DeepGitTimelineProvider(client, getRepoForUri);
  const prProvider = new PrHubProvider(prService, () => getActiveRepoPath());
  const codeLensProvider = new DeepGitCodeLensProvider(blameCache, getRepoForUri);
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

  let lastActiveRepo = getActiveRepoPath();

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
      new DeepGitHoverProvider(blameCache, getRepoForUri)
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
    vscode.window.onDidChangeActiveTextEditor((ed) => {
      const nextRepo = getRepoForUri(ed?.document.uri);
      if (nextRepo !== lastActiveRepo) {
        lastActiveRepo = nextRepo;
        refreshAll();
      } else {
        historyProvider.refresh();
        scmHistoryProvider.refresh();
      }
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
    new BlameDecorationController(blameCache, getRepoForUri)
  );

  const runRepoGitAction = async (
    method: string,
    params: Record<string, unknown>,
    errorPrefix: string
  ): Promise<ActionResult | undefined> => {
    try {
      const res = await client.request<ActionResult>(method, params);
      vscode.window.showInformationMessage(res.message);
      refreshAll();
      return res;
    } catch (err) {
      vscode.window.showErrorMessage(`${errorPrefix}: ${String(err)}`);
      return undefined;
    }
  };

  const resolveCommandUri = (arg: unknown, fallbackRepo?: string): vscode.Uri | undefined => {
    if (arg instanceof vscode.Uri) return arg;
    if (arg && typeof arg === 'object') {
      const obj = arg as {
        resourceUri?: vscode.Uri;
        uri?: vscode.Uri;
        payload?: { filePath?: string };
      };
      if (obj.resourceUri) return obj.resourceUri;
      if (obj.uri) return obj.uri;
      const repo = fallbackRepo ?? getActiveRepoPath();
      if (obj.payload?.filePath && repo) {
        return vscode.Uri.file(path.join(repo, obj.payload.filePath));
      }
    }
    return vscode.window.activeTextEditor?.document.uri;
  };

  const stepFileRevision = async (direction: 'prev' | 'next', arg?: unknown): Promise<void> => {
    const uri = resolveCommandUri(arg);
    if (!uri) {
      vscode.window.showInformationMessage('Open a file inside a Git repository first.');
      return;
    }

    let repoPath: string | undefined;
    let relPath: string | undefined;
    let currentRev: string | undefined;

    if (uri.scheme === DEEPGIT_REV_SCHEME) {
      const parsed = VirtualRevisionProvider.parseUri(uri);
      if (parsed) {
        repoPath = parsed.repoPath;
        relPath = parsed.filePath;
        currentRev = parsed.rev.replace(/~1$/, '');
      }
    } else if (uri.scheme === 'file') {
      repoPath = getRepoForUri(uri);
      if (repoPath) {
        const rel = path.relative(repoPath, uri.fsPath).replace(/\\/g, '/');
        if (rel && !rel.startsWith('..')) relPath = rel;
      }
    }

    if (!repoPath || !relPath) {
      vscode.window.showInformationMessage('Active editor is not inside a tracked Git repository.');
      return;
    }

    try {
      const points = await client.request<FileHistoryPoint[]>('git/fileHistory', {
        repoPath,
        filePath: relPath,
        limit: 100
      });
      if (points.length === 0) {
        vscode.window.showInformationMessage(`No Git commits found for ${path.basename(relPath)}.`);
        return;
      }

      const currentIdx = currentRev
        ? points.findIndex((p) => p.hash === currentRev || p.shortHash === currentRev)
        : -1;

      if (direction === 'prev') {
        const targetIdx = currentRev === undefined ? 0 : currentIdx >= 0 ? currentIdx + 1 : 0;
        if (targetIdx >= points.length) {
          vscode.window.showInformationMessage('Already at the oldest commit in loaded file history.');
          return;
        }
        const target = points[targetIdx];
        const left = VirtualRevisionProvider.buildUri(repoPath, `${target.hash}~1`, relPath);
        const right = VirtualRevisionProvider.buildUri(repoPath, target.hash, relPath);
        await vscode.commands.executeCommand(
          'vscode.diff',
          left,
          right,
          `${path.basename(relPath)} (${target.shortHash} [${targetIdx + 1}/${points.length}]: ${target.subject})`
        );
      } else {
        if (currentRev === undefined) {
          vscode.window.showInformationMessage('Already viewing the current working file.');
          return;
        }
        if (currentIdx === 0) {
          await vscode.window.showTextDocument(vscode.Uri.file(path.join(repoPath, relPath)));
          return;
        }
        const targetIdx = currentIdx > 0 ? currentIdx - 1 : 0;
        const target = points[targetIdx];
        const left = VirtualRevisionProvider.buildUri(repoPath, `${target.hash}~1`, relPath);
        const right = VirtualRevisionProvider.buildUri(repoPath, target.hash, relPath);
        await vscode.commands.executeCommand(
          'vscode.diff',
          left,
          right,
          `${path.basename(relPath)} (${target.shortHash} [${targetIdx + 1}/${points.length}]: ${target.subject})`
        );
      }
    } catch (err) {
      vscode.window.showErrorMessage(`Failed to step file revision: ${String(err)}`);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('deepgit.openCommitGraph', (arg?: { hash?: string; payload?: { hash?: string } }) => {
      const hash = arg?.hash ?? arg?.payload?.hash;
      CommitGraphPanel.show(
        context.extensionUri,
        client,
        aiService,
        getActiveRepoPath(),
        refreshAll,
        hash
      );
    }),
    vscode.commands.registerCommand('deepgit.openVisualFileHistory', (arg?: unknown) => {
      const targetUri = resolveCommandUri(arg);
      const parsedRev = targetUri ? VirtualRevisionProvider.parseUri(targetUri) : undefined;
      const repo = parsedRev?.repoPath ?? getRepoForUri(targetUri);
      const file = parsedRev ? path.join(parsedRev.repoPath, parsedRev.filePath) : targetUri?.fsPath;
      if (!repo || !file) {
        vscode.window.showInformationMessage('Open a file inside a Git repository first.');
        return;
      }
      VisualFileHistoryPanel.show(context.extensionUri, client, repo, {
        kind: 'file',
        targetPath: file
      });
    }),
    vscode.commands.registerCommand('deepgit.fileRevisionPrev', (arg?: unknown) => stepFileRevision('prev', arg)),
    vscode.commands.registerCommand('deepgit.fileRevisionNext', (arg?: unknown) => stepFileRevision('next', arg)),
    vscode.commands.registerCommand('deepgit.viewLineHistory', (arg?: { uri?: vscode.Uri; lineNumber?: number }) => {
      const editor = vscode.window.activeTextEditor;
      const targetUri = resolveCommandUri(arg);
      const repo = getRepoForUri(targetUri);
      if (!repo || !targetUri || targetUri.scheme !== 'file') {
        vscode.window.showInformationMessage('Open a file and select lines inside a Git repository first.');
        return;
      }
      const lineFromArg = typeof arg?.lineNumber === 'number' ? arg.lineNumber : undefined;
      const startLine = lineFromArg ?? (editor && editor.document.uri.toString() === targetUri.toString() ? editor.selection.start.line + 1 : 1);
      const endLine = lineFromArg ?? (editor && editor.document.uri.toString() === targetUri.toString() ? editor.selection.end.line + 1 : startLine);
      VisualFileHistoryPanel.show(context.extensionUri, client, repo, {
        kind: 'line',
        targetPath: targetUri.fsPath,
        startLine,
        endLine
      });
    }),
    vscode.commands.registerCommand('deepgit.viewFolderHistory', (arg?: unknown) => {
      const uri = resolveCommandUri(arg);
      const repo = getRepoForUri(uri);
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
    vscode.commands.registerCommand('deepgit.openCommitFileDiff', async (arg?: { hash?: string; filePath?: string; payload?: { hash?: string; filePath?: string } }) => {
      const repo = getActiveRepoPath();
      const target = arg?.hash && arg?.filePath ? { hash: arg.hash, filePath: arg.filePath } : arg?.payload;
      if (!repo || !target?.hash || !target?.filePath) return;
      const left = VirtualRevisionProvider.buildUri(repo, `${target.hash}~1`, target.filePath);
      const right = VirtualRevisionProvider.buildUri(repo, target.hash, target.filePath);
      await vscode.commands.executeCommand(
        'vscode.diff',
        left,
        right,
        `${target.filePath} (${target.hash.slice(0, 7)})`
      );
    }),
    vscode.commands.registerCommand('deepgit.openInteractiveRebasePreview', () => {
      InteractiveRebaseEditorProvider.openLayoutPreview(context.extensionUri);
    }),
    vscode.commands.registerCommand('deepgit.openMergeConflictEditor', (arg?: unknown) => {
      const uri = resolveCommandUri(arg);
      const repo = getRepoForUri(uri);
      const targetFs = uri?.scheme === 'file' ? uri.fsPath : undefined;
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
        const activeRepo = api?.repositories.find((r) => r.rootUri.fsPath === repo) ?? api?.repositories[0];
        if (activeRepo) {
          activeRepo.inputBox.value = msg;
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
    vscode.commands.registerCommand('deepgit.checkoutBranch', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const b = item?.payload as BranchInfo | undefined;
      if (!repo || !b?.name) return;
      const target = b.isRemote ? b.name.replace(/^[^/]+\//, '') : b.name;
      await runRepoGitAction('git/checkout', { repoPath: repo, target }, 'Checkout failed');
    }),
    vscode.commands.registerCommand('deepgit.createBranchFromItem', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const b = item?.payload as BranchInfo | undefined;
      if (!repo || !b?.name) return;
      const name = await vscode.window.showInputBox({
        title: `Create Branch from ${b.name}`,
        placeHolder: 'feature/my-branch'
      });
      if (!name?.trim()) return;
      await runRepoGitAction(
        'git/createBranch',
        { repoPath: repo, name: name.trim(), target: b.name },
        'Create branch failed'
      );
    }),
    vscode.commands.registerCommand('deepgit.mergeBranchIntoCurrent', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const b = item?.payload as BranchInfo | undefined;
      if (!repo || !b?.name || b.isCurrent) return;
      await runRepoGitAction('git/mergeRef', { repoPath: repo, target: b.name }, 'Merge failed');
    }),
    vscode.commands.registerCommand('deepgit.compareBranchWithHead', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const b = item?.payload as BranchInfo | undefined;
      if (!repo || !b?.name) return;
      try {
        const res = await client.request<MergeTreeResult>('git/mergeTree', {
          repoPath: repo,
          base: 'HEAD',
          target: b.name
        });
        if (res.hasConflicts) {
          vscode.window.showWarningMessage(
            `${res.summary}: ${res.conflictingFiles.slice(0, 5).join(', ')}`
          );
        } else {
          vscode.window.showInformationMessage(res.summary);
        }
      } catch (err) {
        vscode.window.showErrorMessage(`Conflict preview failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand('deepgit.stashSave', async () => {
      const repo = getActiveRepoPath();
      if (!repo) return;
      const message = await vscode.window.showInputBox({
        title: 'DeepGit: Stash Working Changes',
        placeHolder: 'Optional stash message (leave empty for default)...'
      });
      if (message === undefined) return;
      await runRepoGitAction('git/stashSave', { repoPath: repo, message: message.trim() }, 'Stash save failed');
    }),
    vscode.commands.registerCommand('deepgit.stashApply', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const s = item?.payload as StashInfo | undefined;
      if (!repo || !s?.selector) return;
      await runRepoGitAction('git/stashApply', { repoPath: repo, selector: s.selector }, 'Stash apply failed');
    }),
    vscode.commands.registerCommand('deepgit.stashPop', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const s = item?.payload as StashInfo | undefined;
      if (!repo || !s?.selector) return;
      await runRepoGitAction('git/stashPop', { repoPath: repo, selector: s.selector }, 'Stash pop failed');
    }),
    vscode.commands.registerCommand('deepgit.stashDrop', async (item?: DeepGitTreeItem) => {
      const repo = getActiveRepoPath();
      const s = item?.payload as StashInfo | undefined;
      if (!repo || !s?.selector) return;
      const confirm = await vscode.window.showWarningMessage(
        `Drop ${s.selector} (${s.message}) permanently?`,
        { modal: true },
        'Drop Stash'
      );
      if (confirm !== 'Drop Stash') return;
      await runRepoGitAction('git/stashDrop', { repoPath: repo, selector: s.selector }, 'Stash drop failed');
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
    vscode.commands.registerCommand('deepgit.quickSwitch', async () => {
      const cfg = vscode.workspace.getConfiguration('deepgit.features');
      const stateTag = (key: string, def: boolean) => (cfg.get<boolean>(key, def) ? '[ON]' : '[OFF]');
      const aiMode = cfg.get<string>('aiProvider', 'disabled');

      interface SwitchItem extends vscode.QuickPickItem {
        command?: string;
        toggleKey?: string;
        toggleDefault?: boolean;
      }

      const items: SwitchItem[] = [
        { label: `$(comment) Toggle Inline Blame ${stateTag('inlineBlame', true)}`, toggleKey: 'inlineBlame', toggleDefault: true },
        { label: `$(flame) Toggle Gutter Heatmap ${stateTag('gutterHeatmap', false)}`, toggleKey: 'gutterHeatmap', toggleDefault: false },
        { label: `$(person) Toggle Gutter File Blame ${stateTag('gutterBlame', false)}`, toggleKey: 'gutterBlame', toggleDefault: false },
        { label: `$(symbol-method) Toggle Authorship CodeLens ${stateTag('codeLens', false)}`, toggleKey: 'codeLens', toggleDefault: false },
        { label: `$(history) Toggle Source Control History View ${stateTag('scmHistoryView', true)}`, toggleKey: 'scmHistoryView', toggleDefault: true },
        { label: '', kind: vscode.QuickPickItemKind.Separator },
        { label: '$(git-commit) Open Canvas Commit Graph', command: 'deepgit.openCommitGraph' },
        { label: '$(graph-line) View Active File History', command: 'deepgit.openVisualFileHistory' },
        { label: '$(list-selection) View Selected Line History', command: 'deepgit.viewLineHistory' },
        { label: '$(search) Search Workspace Symbol History', command: 'deepgit.searchSymbolHistory' },
        { label: '$(type-hierarchy-sub) Open Dependency Graph', command: 'deepgit.openDependencyGraph' },
        { label: '$(git-merge) Open 3-Way Merge Conflict Editor', command: 'deepgit.openMergeConflictEditor' },
        { label: '$(git-pull-request) Open Interactive PR Reviewer', command: 'deepgit.openPrReviewer' },
        { label: '$(list-ordered) Open Interactive Rebase Preview', command: 'deepgit.openInteractiveRebasePreview' },
        { label: '', kind: vscode.QuickPickItemKind.Separator },
        { label: '$(archive) Stash Working Changes', command: 'deepgit.stashSave' },
        { label: '$(git-compare) Check Branch Conflicts (merge-tree)', command: 'deepgit.checkMergeConflicts' },
        { label: '$(sparkle) Generate Commit Message (AI)', command: 'deepgit.aiGenerateCommitMessage' },
        { label: `$(plug) Configure AI & Subscription (${aiMode})`, command: 'deepgit.configureAI' }
      ];

      const pick = await vscode.window.showQuickPick(items, {
        title: 'DeepGit: Switch Views, Overlays & Workflows',
        placeHolder: 'Pick a DeepGit view to open or an overlay/feature to toggle...'
      });
      if (!pick) return;
      if (pick.toggleKey) {
        const nextVal = !cfg.get<boolean>(pick.toggleKey, Boolean(pick.toggleDefault));
        await cfg.update(pick.toggleKey, nextVal, true);
        refreshAll();
      } else if (pick.command) {
        await vscode.commands.executeCommand(pick.command);
      }
    }),
    vscode.commands.registerCommand('deepgit.refreshViews', refreshAll)
  );
}

export function deactivate(): void {
  // Disposables are cleaned up automatically via context.subscriptions.
}
