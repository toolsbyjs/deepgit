import { execFile } from 'child_process';
import { promisify } from 'util';
import * as vscode from 'vscode';

const execFileAsync = promisify(execFile);

export interface AutolinkRule {
  prefix: string;
  url: string;
  title?: string;
}

export interface RemoteHostInfo {
  provider: 'github' | 'gitlab' | 'unknown';
  baseUrl: string;
  owner: string;
  repo: string;
}

const remoteCache = new Map<string, RemoteHostInfo | null>();

export async function detectRemoteHost(repoPath: string): Promise<RemoteHostInfo | null> {
  if (remoteCache.has(repoPath)) {
    return remoteCache.get(repoPath) ?? null;
  }

  try {
    const { stdout } = await execFileAsync('git', ['-C', repoPath, 'remote', 'get-url', 'origin']);
    const parsed = parseGitRemoteUrl(stdout.trim());
    remoteCache.set(repoPath, parsed);
    return parsed;
  } catch {
    remoteCache.set(repoPath, null);
    return null;
  }
}

export function parseGitRemoteUrl(raw: string): RemoteHostInfo | null {
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/]([^/]+)\/(.+?)(?:\.git)?$/i.exec(raw);
  const https = /^https?:\/\/([^/]+)\/([^/]+)\/(.+?)(?:\.git)?$/i.exec(raw);
  const m = ssh ?? https;
  if (!m) return null;

  const host = m[1].toLowerCase();
  const owner = m[2];
  const repo = m[3];
  const provider: RemoteHostInfo['provider'] = host.includes('github')
    ? 'github'
    : host.includes('gitlab')
      ? 'gitlab'
      : 'unknown';

  return {
    provider,
    baseUrl: `https://${m[1]}/${owner}/${repo}`,
    owner,
    repo
  };
}

export function formatAutolinksMarkdown(text: string, remote: RemoteHostInfo | null): string {
  let out = text;

  const customRules = vscode.workspace
    .getConfiguration('deepgit')
    .get<AutolinkRule[]>('autolinks', []);

  for (const rule of customRules) {
    if (!rule.prefix || !rule.url) continue;
    const escaped = rule.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`\\b(${escaped}(\\d+|[A-Z0-9-]+))\\b`, 'g');
    out = out.replace(rx, (full, _g1, num) => {
      const targetUrl = rule.url.replace('<num>', num || full);
      return `[${full}](${targetUrl})`;
    });
  }

  if (remote && remote.provider !== 'unknown') {
    const issuePath = remote.provider === 'github' ? 'issues' : '-/issues';
    out = out.replace(/(^|\s)#(\d+)\b/g, (_m, lead, num) => {
      return `${lead}[#${num}](${remote.baseUrl}/${issuePath}/${num})`;
    });
  }

  return out;
}
