import * as path from 'path';
import * as vscode from 'vscode';
import {
  BranchInfo,
  ReflogEntry,
  RustSidecarClient,
  StashInfo,
  WorktreeInfo
} from '../core/rustClient';

export class DeepGitTreeItem extends vscode.TreeItem {
  readonly payload?: unknown;

  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    options?: {
      description?: string;
      tooltip?: string;
      icon?: string;
      command?: vscode.Command;
      contextValue?: string;
      payload?: unknown;
    }
  ) {
    super(label, collapsibleState);
    if (options?.description) this.description = options.description;
    if (options?.tooltip) this.tooltip = options.tooltip;
    if (options?.icon) this.iconPath = new vscode.ThemeIcon(options.icon);
    if (options?.command) this.command = options.command;
    if (options?.contextValue) this.contextValue = options.contextValue;
    this.payload = options?.payload;
  }
}

export function formatTreeErrorItem(err: unknown): DeepGitTreeItem {
  const msg = String(err);
  if (/not a git repository/i.test(msg)) {
    return new DeepGitTreeItem('Current folder is not a Git repository', vscode.TreeItemCollapsibleState.None, {
      description: 'Open a Git repo or run git init',
      icon: 'info'
    });
  }
  if (/does not have any commits yet/i.test(msg)) {
    return new DeepGitTreeItem('Repository has no commits yet', vscode.TreeItemCollapsibleState.None, {
      icon: 'info'
    });
  }
  if (/binary not found/i.test(msg)) {
    return new DeepGitTreeItem('deepgit-core binary not found', vscode.TreeItemCollapsibleState.None, {
      description: 'Run npm run build:all',
      tooltip: msg,
      icon: 'warning'
    });
  }
  return new DeepGitTreeItem(`DeepGit error: ${msg}`, vscode.TreeItemCollapsibleState.None, {
    icon: 'error'
  });
}

export class HomeOverviewProvider implements vscode.TreeDataProvider<DeepGitTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly getRepoPath: () => string | undefined) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(el: DeepGitTreeItem): vscode.TreeItem {
    return el;
  }

  getChildren(): DeepGitTreeItem[] {
    const repo = this.getRepoPath();
    const aiMode = vscode.workspace
      .getConfiguration('deepgit.features')
      .get<string>('aiProvider', 'disabled');
    return [
      new DeepGitTreeItem('Open Canvas Commit Graph', vscode.TreeItemCollapsibleState.None, {
        description: repo ? path.basename(repo) : 'No repo open',
        icon: 'git-commit',
        command: { command: 'deepgit.openCommitGraph', title: 'Open Commit Graph' }
      }),
      new DeepGitTreeItem('Visual File History', vscode.TreeItemCollapsibleState.None, {
        description: 'Active file churn chart',
        icon: 'graph-line',
        command: { command: 'deepgit.openVisualFileHistory', title: 'Visual File History' }
      }),
      new DeepGitTreeItem('Line / Selection History', vscode.TreeItemCollapsibleState.None, {
        description: 'git log -L for active lines',
        icon: 'list-selection',
        command: { command: 'deepgit.viewLineHistory', title: 'View Line History' }
      }),
      new DeepGitTreeItem('Interactive Rebase Editor', vscode.TreeItemCollapsibleState.None, {
        description: 'Visual git-rebase-todo',
        icon: 'list-ordered',
        command: { command: 'deepgit.openInteractiveRebasePreview', title: 'Open Interactive Rebase' }
      }),
      new DeepGitTreeItem('3-Way Merge Conflict Editor', vscode.TreeItemCollapsibleState.None, {
        description: 'Current / Base / Incoming',
        icon: 'git-merge',
        command: { command: 'deepgit.openMergeConflictEditor', title: 'Open Merge Conflict Editor' }
      }),
      new DeepGitTreeItem('Interactive PR Reviewer', vscode.TreeItemCollapsibleState.None, {
        description: 'Diffs, comments & CI checks',
        icon: 'git-pull-request',
        command: { command: 'deepgit.openPrReviewer', title: 'Open Interactive PR Reviewer' }
      }),
      new DeepGitTreeItem('Dependency Graph & Symbol History', vscode.TreeItemCollapsibleState.None, {
        description: 'Churn map & git log -S',
        icon: 'type-hierarchy-sub',
        command: { command: 'deepgit.openDependencyGraph', title: 'Open Dependency Graph' }
      }),
      new DeepGitTreeItem('Generate Commit Message (AI)', vscode.TreeItemCollapsibleState.None, {
        description: aiMode,
        icon: 'sparkle',
        command: { command: 'deepgit.aiGenerateCommitMessage', title: 'Generate Commit Message' }
      }),
      new DeepGitTreeItem('Connect AI Subscription / BYOK', vscode.TreeItemCollapsibleState.None, {
        description: aiMode,
        icon: 'plug',
        command: { command: 'deepgit.configureAI', title: 'Configure AI' }
      }),
      new DeepGitTreeItem('Check Branch Conflicts (merge-tree)', vscode.TreeItemCollapsibleState.None, {
        description: 'Non-destructive dry-run',
        icon: 'git-compare',
        command: { command: 'deepgit.checkMergeConflicts', title: 'Check Merge Conflicts' }
      }),
      new DeepGitTreeItem('Toggle Inline Blame', vscode.TreeItemCollapsibleState.None, {
        icon: 'comment',
        command: { command: 'deepgit.toggleInlineBlame', title: 'Toggle Inline Blame' }
      }),
      new DeepGitTreeItem('Toggle Gutter Heatmap', vscode.TreeItemCollapsibleState.None, {
        icon: 'flame',
        command: { command: 'deepgit.toggleGutterHeatmap', title: 'Toggle Gutter Heatmap' }
      }),
      new DeepGitTreeItem('Toggle Gutter File Blame', vscode.TreeItemCollapsibleState.None, {
        icon: 'person',
        command: { command: 'deepgit.toggleGutterBlame', title: 'Toggle Gutter File Blame' }
      })
    ];
  }
}

export class BranchesWorktreesProvider implements vscode.TreeDataProvider<DeepGitTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(
    private readonly client: RustSidecarClient,
    private readonly getRepoPath: () => string | undefined
  ) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(el: DeepGitTreeItem): vscode.TreeItem {
    return el;
  }

  async getChildren(element?: DeepGitTreeItem): Promise<DeepGitTreeItem[]> {
    const repoPath = this.getRepoPath();
    if (!repoPath) {
      return [new DeepGitTreeItem('Open a Git repository to inspect branches', vscode.TreeItemCollapsibleState.None)];
    }

    if (!element) {
      return [
        new DeepGitTreeItem('Local & Remote Branches', vscode.TreeItemCollapsibleState.Expanded, {
          icon: 'git-branch',
          contextValue: 'group-branches'
        }),
        new DeepGitTreeItem('Worktrees', vscode.TreeItemCollapsibleState.Expanded, {
          icon: 'folder-library',
          contextValue: 'group-worktrees'
        })
      ];
    }

    try {
      if (element.contextValue === 'group-branches') {
        const branches = await this.client.request<BranchInfo[]>('git/branches', { repoPath });
        return branches.slice(0, 60).map((b) => {
          const track =
            b.ahead > 0 || b.behind > 0 ? ` ↑${b.ahead} ↓${b.behind}` : '';
          return new DeepGitTreeItem(b.name, vscode.TreeItemCollapsibleState.None, {
            description: `${b.target}${track}${b.isCurrent ? ' (HEAD)' : ''}`,
            tooltip: `${b.name} -> ${b.target}${track}`,
            icon: b.isCurrent ? 'check' : b.isRemote ? 'cloud' : 'git-branch',
            contextValue: b.isCurrent ? 'currentBranchItem' : 'branchItem',
            payload: b
          });
        });
      }

      if (element.contextValue === 'group-worktrees') {
        const worktrees = await this.client.request<WorktreeInfo[]>('git/worktrees', { repoPath });
        return worktrees.map(
          (w) =>
            new DeepGitTreeItem(w.branch || path.basename(w.path), vscode.TreeItemCollapsibleState.None, {
              description: w.head,
              tooltip: w.path,
              icon: 'folder-opened',
              contextValue: 'worktreeItem',
              payload: w
            })
        );
      }
    } catch (err) {
      return [formatTreeErrorItem(err)];
    }

    return [];
  }
}

export class ReflogStashesProvider implements vscode.TreeDataProvider<DeepGitTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(
    private readonly client: RustSidecarClient,
    private readonly getRepoPath: () => string | undefined
  ) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(el: DeepGitTreeItem): vscode.TreeItem {
    return el;
  }

  async getChildren(element?: DeepGitTreeItem): Promise<DeepGitTreeItem[]> {
    const repoPath = this.getRepoPath();
    if (!repoPath) return [];

    if (!element) {
      return [
        new DeepGitTreeItem('Stashes', vscode.TreeItemCollapsibleState.Expanded, {
          icon: 'archive',
          contextValue: 'group-stashes'
        }),
        new DeepGitTreeItem('Reflog (Recovery)', vscode.TreeItemCollapsibleState.Expanded, {
          icon: 'history',
          contextValue: 'group-reflog'
        })
      ];
    }

    try {
      if (element.contextValue === 'group-stashes') {
        const stashes = await this.client.request<StashInfo[]>('git/stashes', { repoPath });
        if (stashes.length === 0) {
          return [new DeepGitTreeItem('No stashes', vscode.TreeItemCollapsibleState.None)];
        }
        return stashes.map(
          (s) =>
            new DeepGitTreeItem(s.message, vscode.TreeItemCollapsibleState.None, {
              description: `${s.selector} · ${s.hash}`,
              tooltip: `${s.selector} (${s.hash}) — Click to inspect in Commit Graph`,
              icon: 'archive',
              contextValue: 'stashItem',
              payload: s,
              command: {
                command: 'deepgit.openCommitGraph',
                title: 'Inspect Stash in Commit Graph',
                arguments: [{ hash: s.hash }]
              }
            })
        );
      }

      if (element.contextValue === 'group-reflog') {
        const entries = await this.client.request<ReflogEntry[]>('git/reflog', { repoPath });
        return entries.slice(0, 40).map(
          (r) =>
            new DeepGitTreeItem(`${r.action}: ${r.message}`, vscode.TreeItemCollapsibleState.None, {
              description: `${r.hash} · ${r.relativeTime}`,
              tooltip: `${r.selector} (${r.hash}) — Right-click to recover to a branch`,
              icon: 'history',
              contextValue: 'reflogItem',
              payload: r
            })
        );
      }
    } catch (err) {
      return [formatTreeErrorItem(err)];
    }

    return [];
  }
}

export class FileHistoryProvider implements vscode.TreeDataProvider<DeepGitTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly getActiveFile: () => string | undefined) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(el: DeepGitTreeItem): vscode.TreeItem {
    return el;
  }

  getChildren(): DeepGitTreeItem[] {
    const file = this.getActiveFile();
    if (!file) {
      return [new DeepGitTreeItem('Open a file to inspect line & file history', vscode.TreeItemCollapsibleState.None)];
    }
    return [
      new DeepGitTreeItem(path.basename(file), vscode.TreeItemCollapsibleState.None, {
        description: 'Active file tracked by DeepGit',
        icon: 'file-code'
      }),
      new DeepGitTreeItem('Open Visual File History', vscode.TreeItemCollapsibleState.None, {
        icon: 'graph-line',
        command: { command: 'deepgit.openVisualFileHistory', title: 'Open Visual File History' }
      }),
      new DeepGitTreeItem('View Line History (git log -L)', vscode.TreeItemCollapsibleState.None, {
        icon: 'list-selection',
        command: { command: 'deepgit.viewLineHistory', title: 'View Line History' }
      }),
      new DeepGitTreeItem('Open in Commit Graph', vscode.TreeItemCollapsibleState.None, {
        icon: 'git-commit',
        command: { command: 'deepgit.openCommitGraph', title: 'Open Commit Graph' }
      })
    ];
  }
}
