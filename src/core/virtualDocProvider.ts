import * as vscode from 'vscode';
import { RustSidecarClient } from './rustClient';

export const DEEPGIT_REV_SCHEME = 'deepgit-rev';

export class VirtualRevisionProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly client: RustSidecarClient) {}

  static buildUri(repoPath: string, rev: string, relativePath: string): vscode.Uri {
    const query = new URLSearchParams({ repo: repoPath, rev, path: relativePath }).toString();
    return vscode.Uri.from({
      scheme: DEEPGIT_REV_SCHEME,
      path: `/${relativePath}`,
      query
    });
  }

  static parseUri(uri: vscode.Uri): { repoPath: string; rev: string; filePath: string } | undefined {
    if (uri.scheme !== DEEPGIT_REV_SCHEME) return undefined;
    const params = new URLSearchParams(uri.query);
    const repoPath = params.get('repo') ?? '';
    const rev = params.get('rev') ?? 'HEAD';
    const filePath = params.get('path') ?? uri.path.replace(/^\/+/, '');
    if (!repoPath || !filePath) return undefined;
    return { repoPath, rev, filePath };
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const parsed = VirtualRevisionProvider.parseUri(uri);
    if (!parsed) {
      return '';
    }
    try {
      return await this.client.request<string>('git/showFile', parsed);
    } catch {
      // Newly added or deleted files may not exist in parent (~1) or target revisions.
      return '';
    }
  }
}
