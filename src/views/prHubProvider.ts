import * as vscode from 'vscode';
import { PrService, PullRequestItem } from '../core/prService';
import { DeepGitTreeItem } from './treeProviders';

export class PrHubProvider implements vscode.TreeDataProvider<DeepGitTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(
    private readonly prService: PrService,
    private readonly getRepoPath: () => string | undefined
  ) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(el: DeepGitTreeItem): vscode.TreeItem {
    return el;
  }

  async getChildren(): Promise<DeepGitTreeItem[]> {
    const repoPath = this.getRepoPath();
    if (!repoPath) {
      return [new DeepGitTreeItem('Open a repository to view Pull Requests', vscode.TreeItemCollapsibleState.None)];
    }

    try {
      const { provider, items } = await this.prService.listOpenPullRequests(repoPath);
      if (provider === 'github-unauthenticated') {
        return [
          new DeepGitTreeItem('Connect GitHub Account for Open PRs', vscode.TreeItemCollapsibleState.None, {
            icon: 'github',
            command: { command: 'deepgit.connectGitHubAuth', title: 'Connect GitHub' }
          })
        ];
      }
      if (provider === 'gitlab-unauthenticated') {
        return [
          new DeepGitTreeItem('Connect GitLab Token for Open MRs', vscode.TreeItemCollapsibleState.None, {
            icon: 'key',
            command: { command: 'deepgit.connectGitLabAuth', title: 'Connect GitLab' }
          })
        ];
      }
      if (provider === 'none' || provider === 'unknown') {
        return [
          new DeepGitTreeItem('No supported GitHub/GitLab origin remote detected', vscode.TreeItemCollapsibleState.None, {
            icon: 'info'
          })
        ];
      }
      if (items.length === 0) {
        return [new DeepGitTreeItem('No open pull requests', vscode.TreeItemCollapsibleState.None, { icon: 'check' })];
      }

      return items.map((pr: PullRequestItem) =>
        new DeepGitTreeItem(`#${pr.number} ${pr.title}`, vscode.TreeItemCollapsibleState.None, {
          description: `${pr.author} · ${pr.branch}${pr.draft ? ' [Draft]' : ''}`,
          tooltip: `${pr.url}\nUpdated: ${pr.updatedAt}\nClick to open Interactive PR Reviewer`,
          icon: pr.draft ? 'git-pull-request-draft' : 'git-pull-request',
          contextValue: 'pullRequest',
          payload: pr,
          command: {
            command: 'deepgit.openPrReviewer',
            title: 'Open Interactive PR Reviewer',
            arguments: [pr.number]
          }
        })
      );
    } catch (err) {
      return [new DeepGitTreeItem(`PR lookup error: ${String(err)}`, vscode.TreeItemCollapsibleState.None)];
    }
  }
}
