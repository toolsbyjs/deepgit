import * as vscode from 'vscode';
import { detectRemoteHost } from './autolinks';

export interface PullRequestItem {
  number: number;
  title: string;
  state: string;
  author: string;
  branch: string;
  url: string;
  updatedAt: string;
  draft: boolean;
}

const GITLAB_PAT_KEY = 'deepgit.gitlabPat';

export class PrService {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async configureGitLabPat(): Promise<void> {
    const token = await vscode.window.showInputBox({
      title: 'DeepGit: Connect GitLab Personal Access Token',
      prompt: 'Stored securely in VS Code SecretStorage for direct GitLab MR access.',
      password: true
    });
    if (token && token.trim()) {
      await this.secrets.store(GITLAB_PAT_KEY, token.trim());
      vscode.window.showInformationMessage('GitLab token saved in SecretStorage.');
    }
  }

  async listOpenPullRequests(repoPath: string): Promise<{ provider: string; items: PullRequestItem[] }> {
    const remote = await detectRemoteHost(repoPath);
    if (!remote) {
      return { provider: 'none', items: [] };
    }

    if (remote.provider === 'github') {
      const session = await vscode.authentication.getSession('github', ['repo'], {
        createIfNone: false
      });
      if (!session) {
        return { provider: 'github-unauthenticated', items: [] };
      }

      const res = await fetch(
        `https://api.github.com/repos/${remote.owner}/${remote.repo}/pulls?state=open&per_page=25`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${session.accessToken}`,
            'User-Agent': 'DeepGit-VSCode'
          }
        }
      );
      if (!res.ok) {
        throw new Error(`GitHub API ${res.status}`);
      }
      const raw = (await res.json()) as Array<{
        number: number;
        title: string;
        state: string;
        draft?: boolean;
        html_url: string;
        updated_at: string;
        user?: { login?: string };
        head?: { ref?: string };
      }>;
      return {
        provider: 'github',
        items: raw.map((pr) => ({
          number: pr.number,
          title: pr.title,
          state: pr.state,
          author: pr.user?.login ?? 'unknown',
          branch: pr.head?.ref ?? '',
          url: pr.html_url,
          updatedAt: pr.updated_at.slice(0, 10),
          draft: Boolean(pr.draft)
        }))
      };
    }

    if (remote.provider === 'gitlab') {
      const pat = await this.secrets.get(GITLAB_PAT_KEY);
      if (!pat) {
        return { provider: 'gitlab-unauthenticated', items: [] };
      }
      const hostUrl = new URL(remote.baseUrl).origin;
      const projectPath = encodeURIComponent(`${remote.owner}/${remote.repo}`);
      const res = await fetch(
        `${hostUrl}/api/v4/projects/${projectPath}/merge_requests?state=opened&per_page=25`,
        { headers: { 'PRIVATE-TOKEN': pat } }
      );
      if (!res.ok) throw new Error(`GitLab API ${res.status}`);
      const raw = (await res.json()) as Array<{
        iid: number;
        title: string;
        state: string;
        draft?: boolean;
        web_url: string;
        updated_at: string;
        author?: { username?: string };
        source_branch?: string;
      }>;
      return {
        provider: 'gitlab',
        items: raw.map((mr) => ({
          number: mr.iid,
          title: mr.title,
          state: mr.state,
          author: mr.author?.username ?? 'unknown',
          branch: mr.source_branch ?? '',
          url: mr.web_url,
          updatedAt: mr.updated_at.slice(0, 10),
          draft: Boolean(mr.draft)
        }))
      };
    }

    return { provider: 'unknown', items: [] };
  }
}
