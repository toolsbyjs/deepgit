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

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const repoPath = params.get('repo') ?? '';
    const rev = params.get('rev') ?? 'HEAD';
    const filePath = params.get('path') ?? uri.path.replace(/^\/+/, '');
    if (!repoPath || !filePath) {
      return '';
    }
    return this.client.request<string>('git/showFile', { repoPath, rev, filePath });
  }
}
