import * as path from 'path';
import * as vscode from 'vscode';
import {
  CommitDetails,
  FileHistoryPoint,
  GraphCommit,
  GraphResult,
  RustSidecarClient
} from '../core/rustClient';
import { DeepGitTreeItem, formatTreeErrorItem } from './treeProviders';

export class ScmHistoryProvider implements vscode.TreeDataProvider<DeepGitTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(
    private readonly client: RustSidecarClient,
    private readonly getRepoPath: () => string | undefined,
    private readonly getActiveFile: () => string | undefined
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
      return [
        new DeepGitTreeItem('Open a Git repository to view history', vscode.TreeItemCollapsibleState.None, {
          icon: 'info'
        })
      ];
    }

    if (!element) {
      const items: DeepGitTreeItem[] = [];
      const activeFile = this.getActiveFile();
      if (activeFile && activeFile.startsWith(repoPath)) {
        const rel = path.relative(repoPath, activeFile).replace(/\\/g, '/');
        if (rel && !rel.startsWith('..')) {
          items.push(
            new DeepGitTreeItem(`File History: ${path.basename(activeFile)}`, vscode.TreeItemCollapsibleState.Expanded, {
              description: rel,
              icon: 'file-code',
              contextValue: 'scm-group-file',
              payload: rel
            })
          );
        }
      }

      items.push(
        new DeepGitTreeItem('Repository Commits', vscode.TreeItemCollapsibleState.Expanded, {
          description: path.basename(repoPath),
          icon: 'history',
          contextValue: 'scm-group-commits'
        })
      );
      return items;
    }

    try {
      if (element.contextValue === 'scm-group-file' && typeof element.payload === 'string') {
        const relFile = element.payload;
        const points = await this.client.request<FileHistoryPoint[]>('git/fileHistory', {
          repoPath,
          filePath: relFile,
          limit: 25
        });
        if (points.length === 0) {
          return [new DeepGitTreeItem('No file commits yet', vscode.TreeItemCollapsibleState.None, { icon: 'info' })];
        }
        return points.map((p) =>
          new DeepGitTreeItem(p.subject, vscode.TreeItemCollapsibleState.None, {
            description: `${p.shortHash} · ${p.author} · ${p.relativeTime} (+${p.additions}/-${p.deletions})`,
            tooltip: `${p.hash}\n${p.subject}\n${p.author} (${p.relativeTime}) — Click to open diff`,
            icon: 'git-commit',
            contextValue: 'scmFileCommitItem',
            payload: { hash: p.hash, filePath: relFile },
            command: {
              command: 'deepgit.openCommitFileDiff',
              title: 'Open Commit File Diff',
              arguments: [{ hash: p.hash, filePath: relFile }]
            }
          })
        );
      }

      if (element.contextValue === 'scm-group-commits') {
        const graph = await this.client.request<GraphResult>('git/graph', {
          repoPath,
          limit: 50,
          skip: 0
        });
        if (graph.commits.length === 0) {
          return [new DeepGitTreeItem('Repository has no commits yet', vscode.TreeItemCollapsibleState.None, { icon: 'info' })];
        }
        return graph.commits.map((c: GraphCommit) => {
          const refTag = c.refs.length > 0 ? `[${c.refs.join(', ')}] ` : '';
          return new DeepGitTreeItem(c.subject, vscode.TreeItemCollapsibleState.Collapsed, {
            description: `${refTag}${c.shortHash} · ${c.author} · ${c.relativeTime}`,
            tooltip: `${c.hash}\n${c.subject}\n${c.author} <${c.email}> (${c.relativeTime})`,
            icon: c.isHead ? 'star-full' : 'git-commit',
            contextValue: 'scmCommitItem',
            payload: { hash: c.hash, shortHash: c.shortHash, subject: c.subject }
          });
        });
      }

      if (element.contextValue === 'scmCommitItem') {
        const payload = element.payload as { hash?: string } | undefined;
        if (!payload?.hash) return [];
        const details = await this.client.request<CommitDetails>('git/commitDetails', {
          repoPath,
          hash: payload.hash
        });
        if (details.files.length === 0) {
          return [new DeepGitTreeItem('No file changes in commit', vscode.TreeItemCollapsibleState.None, { icon: 'info' })];
        }
        return details.files.map((f) =>
          new DeepGitTreeItem(path.basename(f.path), vscode.TreeItemCollapsibleState.None, {
            description: `${f.status} · ${f.path} (+${f.additions}/-${f.deletions})`,
            tooltip: `Open diff for ${f.path} at ${details.hash.slice(0, 7)}`,
            icon: f.status === 'A' ? 'diff-added' : f.status === 'D' ? 'diff-removed' : 'diff-modified',
            contextValue: 'scmCommitFileItem',
            payload: { hash: details.hash, filePath: f.path },
            command: {
              command: 'deepgit.openCommitFileDiff',
              title: 'Open Commit File Diff',
              arguments: [{ hash: details.hash, filePath: f.path }]
            }
          })
        );
      }
    } catch (err) {
      return [formatTreeErrorItem(err)];
    }

    return [];
  }
}

export class DeepGitTimelineProvider implements vscode.TimelineProvider {
  readonly id = 'deepgit.timeline';
  readonly label = 'DeepGit History';
  private readonly _onDidChangeTimeline = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
  readonly onDidChangeTimeline = this._onDidChangeTimeline.event;

  constructor(
    private readonly client: RustSidecarClient,
    private readonly getRepoPath: (uri: vscode.Uri) => string | undefined
  ) {}

  refresh(uri?: vscode.Uri): void {
    this._onDidChangeTimeline.fire(uri);
  }

  async provideTimeline(
    uri: vscode.Uri,
    options: vscode.TimelineOptions,
    token: vscode.CancellationToken
  ): Promise<vscode.Timeline> {
    if (uri.scheme !== 'file' || token.isCancellationRequested) {
      return { items: [] };
    }
    const repoPath = this.getRepoPath(uri);
    if (!repoPath) {
      return { items: [] };
    }
    const rel = path.relative(repoPath, uri.fsPath).replace(/\\/g, '/');
    if (!rel || rel.startsWith('..')) {
      return { items: [] };
    }

    try {
      const limit = typeof options.limit === 'number' ? options.limit : 40;
      const points = await this.client.request<FileHistoryPoint[]>('git/fileHistory', {
        repoPath,
        filePath: rel,
        limit
      });
      if (token.isCancellationRequested) {
        return { items: [] };
      }

      const items: vscode.TimelineItem[] = points.map((p) => {
        const item = new vscode.TimelineItem(p.subject, p.timestamp * 1000);
        item.id = p.hash;
        item.description = `${p.shortHash} · ${p.author}`;
        item.tooltip = `${p.shortHash} · ${p.author} · ${p.relativeTime} (+${p.additions}/-${p.deletions})`;
        item.iconPath = new vscode.ThemeIcon('git-commit');
        item.command = {
          command: 'deepgit.openCommitFileDiff',
          title: 'Compare Commit Diff',
          arguments: [{ hash: p.hash, filePath: rel }]
        };
        return item;
      });
      return { items };
    } catch {
      return { items: [] };
    }
  }
}
