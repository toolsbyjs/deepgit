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

export interface PrChangedFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
}

export interface PrComment {
  id: number;
  author: string;
  body: string;
  createdAt: string;
  path?: string;
  line?: number;
}

export interface PrCiCheck {
  name: string;
  status: string;
  conclusion: string;
  url: string;
}

export interface PullRequestDetails {
  provider: 'github' | 'gitlab';
  number: number;
  title: string;
  body: string;
  state: string;
  author: string;
  baseBranch: string;
  headBranch: string;
  baseSha: string;
  headSha: string;
  url: string;
  draft: boolean;
  mergeableState: string;
  files: PrChangedFile[];
  comments: PrComment[];
  checks: PrCiCheck[];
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

  private async getGitHubHeaders(createIfNone: boolean): Promise<Record<string, string> | null> {
    const session = await vscode.authentication.getSession('github', ['repo'], { createIfNone });
    if (!session) return null;
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${session.accessToken}`,
      'User-Agent': 'DeepGit-VSCode'
    };
  }

  async listOpenPullRequests(repoPath: string): Promise<{ provider: string; items: PullRequestItem[] }> {
    const remote = await detectRemoteHost(repoPath);
    if (!remote) {
      return { provider: 'none', items: [] };
    }

    if (remote.provider === 'github') {
      const headers = await this.getGitHubHeaders(false);
      if (!headers) {
        return { provider: 'github-unauthenticated', items: [] };
      }

      const res = await fetch(
        `https://api.github.com/repos/${remote.owner}/${remote.repo}/pulls?state=open&per_page=25`,
        { headers }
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

  async getPullRequestDetails(repoPath: string, prNumber: number): Promise<PullRequestDetails> {
    const remote = await detectRemoteHost(repoPath);
    if (!remote) {
      throw new Error('No GitHub or GitLab origin remote detected.');
    }

    if (remote.provider === 'github') {
      const headers = await this.getGitHubHeaders(true);
      if (!headers) throw new Error('GitHub authentication required.');
      const base = `https://api.github.com/repos/${remote.owner}/${remote.repo}`;

      const [prRes, filesRes, issueCommentsRes, reviewCommentsRes] = await Promise.all([
        fetch(`${base}/pulls/${prNumber}`, { headers }),
        fetch(`${base}/pulls/${prNumber}/files?per_page=100`, { headers }),
        fetch(`${base}/issues/${prNumber}/comments?per_page=100`, { headers }),
        fetch(`${base}/pulls/${prNumber}/comments?per_page=100`, { headers })
      ]);

      if (!prRes.ok) throw new Error(`GitHub PR API ${prRes.status}`);
      const pr = (await prRes.json()) as {
        number: number;
        title: string;
        body?: string;
        state: string;
        draft?: boolean;
        mergeable_state?: string;
        html_url: string;
        user?: { login?: string };
        base?: { ref?: string; sha?: string };
        head?: { ref?: string; sha?: string };
      };

      const headSha = pr.head?.sha ?? '';
      let checks: PrCiCheck[] = [];
      if (headSha) {
        const checksRes = await fetch(`${base}/commits/${headSha}/check-runs`, { headers });
        if (checksRes.ok) {
          const chkJson = (await checksRes.json()) as {
            check_runs?: Array<{
              name: string;
              status: string;
              conclusion?: string | null;
              html_url?: string;
            }>;
          };
          checks = (chkJson.check_runs ?? []).map((c) => ({
            name: c.name,
            status: c.status,
            conclusion: c.conclusion ?? c.status,
            url: c.html_url ?? pr.html_url
          }));
        }
      }

      const rawFiles = filesRes.ok
        ? ((await filesRes.json()) as Array<{
            filename: string;
            status: string;
            additions: number;
            deletions: number;
            patch?: string;
          }>)
        : [];

      const issueComments = issueCommentsRes.ok
        ? ((await issueCommentsRes.json()) as Array<{
            id: number;
            body: string;
            created_at: string;
            user?: { login?: string };
          }>)
        : [];

      const reviewComments = reviewCommentsRes.ok
        ? ((await reviewCommentsRes.json()) as Array<{
            id: number;
            body: string;
            created_at: string;
            path?: string;
            line?: number;
            user?: { login?: string };
          }>)
        : [];

      const comments: PrComment[] = [
        ...issueComments.map((c) => ({
          id: c.id,
          author: c.user?.login ?? 'unknown',
          body: c.body,
          createdAt: c.created_at
        })),
        ...reviewComments.map((c) => ({
          id: c.id,
          author: c.user?.login ?? 'unknown',
          body: c.body,
          createdAt: c.created_at,
          path: c.path,
          line: c.line
        }))
      ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      return {
        provider: 'github',
        number: pr.number,
        title: pr.title,
        body: pr.body ?? '',
        state: pr.state,
        author: pr.user?.login ?? 'unknown',
        baseBranch: pr.base?.ref ?? 'main',
        headBranch: pr.head?.ref ?? '',
        baseSha: pr.base?.sha ?? '',
        headSha,
        url: pr.html_url,
        draft: Boolean(pr.draft),
        mergeableState: pr.mergeable_state ?? 'unknown',
        files: rawFiles.map((f) => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          patch: f.patch ?? ''
        })),
        comments,
        checks
      };
    }

    if (remote.provider === 'gitlab') {
      const pat = await this.secrets.get(GITLAB_PAT_KEY);
      if (!pat) throw new Error('GitLab PAT required.');
      const hostUrl = new URL(remote.baseUrl).origin;
      const projectPath = encodeURIComponent(`${remote.owner}/${remote.repo}`);
      const headers = { 'PRIVATE-TOKEN': pat };

      const [mrRes, notesRes, pipeRes] = await Promise.all([
        fetch(`${hostUrl}/api/v4/projects/${projectPath}/merge_requests/${prNumber}/changes`, {
          headers
        }),
        fetch(`${hostUrl}/api/v4/projects/${projectPath}/merge_requests/${prNumber}/notes`, {
          headers
        }),
        fetch(`${hostUrl}/api/v4/projects/${projectPath}/merge_requests/${prNumber}/pipelines`, {
          headers
        })
      ]);

      if (!mrRes.ok) throw new Error(`GitLab MR API ${mrRes.status}`);
      const mr = (await mrRes.json()) as {
        iid: number;
        title: string;
        description?: string;
        state: string;
        draft?: boolean;
        merge_status?: string;
        web_url: string;
        target_branch: string;
        source_branch: string;
        diff_refs?: { base_sha?: string; head_sha?: string };
        author?: { username?: string };
        changes?: Array<{
          new_path: string;
          new_file?: boolean;
          deleted_file?: boolean;
          renamed_file?: boolean;
          diff?: string;
        }>;
      };

      const notes = notesRes.ok
        ? ((await notesRes.json()) as Array<{
            id: number;
            body: string;
            created_at: string;
            system?: boolean;
            author?: { username?: string };
          }>)
        : [];

      const pipes = pipeRes.ok
        ? ((await pipeRes.json()) as Array<{ id: number; status: string; web_url?: string }>)
        : [];

      return {
        provider: 'gitlab',
        number: mr.iid,
        title: mr.title,
        body: mr.description ?? '',
        state: mr.state,
        author: mr.author?.username ?? 'unknown',
        baseBranch: mr.target_branch,
        headBranch: mr.source_branch,
        baseSha: mr.diff_refs?.base_sha ?? '',
        headSha: mr.diff_refs?.head_sha ?? '',
        url: mr.web_url,
        draft: Boolean(mr.draft),
        mergeableState: mr.merge_status ?? 'unknown',
        files: (mr.changes ?? []).map((c) => ({
          filename: c.new_path,
          status: c.new_file ? 'added' : c.deleted_file ? 'removed' : c.renamed_file ? 'renamed' : 'modified',
          additions: 0,
          deletions: 0,
          patch: c.diff ?? ''
        })),
        comments: notes
          .filter((n) => !n.system)
          .map((n) => ({
            id: n.id,
            author: n.author?.username ?? 'unknown',
            body: n.body,
            createdAt: n.created_at
          })),
        checks: pipes.map((p) => ({
          name: `Pipeline #${p.id}`,
          status: p.status,
          conclusion: p.status,
          url: p.web_url ?? mr.web_url
        }))
      };
    }

    throw new Error('Unsupported remote provider for PR review.');
  }

  async postPullRequestComment(repoPath: string, prNumber: number, body: string): Promise<void> {
    const remote = await detectRemoteHost(repoPath);
    if (!remote) throw new Error('No remote detected.');

    if (remote.provider === 'github') {
      const headers = await this.getGitHubHeaders(true);
      if (!headers) throw new Error('GitHub authentication required.');
      const res = await fetch(
        `https://api.github.com/repos/${remote.owner}/${remote.repo}/issues/${prNumber}/comments`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body })
        }
      );
      if (!res.ok) throw new Error(`Failed to post GitHub comment (${res.status})`);
      return;
    }

    if (remote.provider === 'gitlab') {
      const pat = await this.secrets.get(GITLAB_PAT_KEY);
      if (!pat) throw new Error('GitLab PAT required.');
      const hostUrl = new URL(remote.baseUrl).origin;
      const projectPath = encodeURIComponent(`${remote.owner}/${remote.repo}`);
      const res = await fetch(
        `${hostUrl}/api/v4/projects/${projectPath}/merge_requests/${prNumber}/notes`,
        {
          method: 'POST',
          headers: { 'PRIVATE-TOKEN': pat, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body })
        }
      );
      if (!res.ok) throw new Error(`Failed to post GitLab note (${res.status})`);
    }
  }

  async submitPullRequestReview(
    repoPath: string,
    prNumber: number,
    event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
    body: string
  ): Promise<void> {
    const remote = await detectRemoteHost(repoPath);
    if (!remote) throw new Error('No remote detected.');

    if (remote.provider === 'github') {
      const headers = await this.getGitHubHeaders(true);
      if (!headers) throw new Error('GitHub authentication required.');
      const res = await fetch(
        `https://api.github.com/repos/${remote.owner}/${remote.repo}/pulls/${prNumber}/reviews`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ event, body })
        }
      );
      if (!res.ok) throw new Error(`GitHub review submit failed (${res.status})`);
      return;
    }

    if (remote.provider === 'gitlab') {
      if (event === 'APPROVE') {
        const pat = await this.secrets.get(GITLAB_PAT_KEY);
        if (!pat) throw new Error('GitLab PAT required.');
        const hostUrl = new URL(remote.baseUrl).origin;
        const projectPath = encodeURIComponent(`${remote.owner}/${remote.repo}`);
        const res = await fetch(
          `${hostUrl}/api/v4/projects/${projectPath}/merge_requests/${prNumber}/approve`,
          { method: 'POST', headers: { 'PRIVATE-TOKEN': pat } }
        );
        if (!res.ok) throw new Error(`GitLab approve failed (${res.status})`);
      }
      if (body.trim()) {
        await this.postPullRequestComment(repoPath, prNumber, body.trim());
      }
    }
  }
}
