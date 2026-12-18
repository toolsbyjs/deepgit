import * as path from 'path';
import * as vscode from 'vscode';
import { detectRemoteHost, formatAutolinksMarkdown } from '../core/autolinks';
import { BlameFileResult, BlameLineInfo, RustSidecarClient } from '../core/rustClient';

const HEATMAP_PALETTE = [
  'rgba(244, 135, 113, 0.90)', // hottest (most recent)
  'rgba(206, 145, 120, 0.78)',
  'rgba(220, 220, 170, 0.65)',
  'rgba(78, 201, 176, 0.55)',
  'rgba(79, 193, 255, 0.45)',
  'rgba(100, 115, 135, 0.30)' // coldest (oldest)
];

export class BlameCacheService implements vscode.Disposable {
  private readonly cache = new Map<string, BlameFileResult>();
  private readonly inflight = new Map<string, Promise<BlameFileResult>>();
  private readonly _onDidUpdate = new vscode.EventEmitter<string>();
  readonly onDidUpdate = this._onDidUpdate.event;
  private readonly sub: vscode.Disposable;

  constructor(private readonly client: RustSidecarClient) {
    this.sub = vscode.workspace.onDidSaveTextDocument((doc) => {
      this.invalidate(doc.uri.fsPath);
    });
  }

  invalidate(fsPath?: string): void {
    if (fsPath) {
      this.cache.delete(fsPath);
      this._onDidUpdate.fire(fsPath);
    } else {
      this.cache.clear();
      this._onDidUpdate.fire('');
    }
  }

  async getFileBlame(repoPath: string, filePath: string): Promise<BlameFileResult> {
    const absKey = path.isAbsolute(filePath) ? filePath : path.join(repoPath, filePath);
    const cached = this.cache.get(absKey);
    if (cached) return cached;

    const existing = this.inflight.get(absKey);
    if (existing) return existing;

    const rel = path.relative(repoPath, absKey).replace(/\\/g, '/');
    const promise = this.client
      .request<BlameFileResult>('git/blameFile', { repoPath, filePath: rel })
      .then((res) => {
        this.cache.set(absKey, res);
        this.inflight.delete(absKey);
        return res;
      })
      .catch((err) => {
        this.inflight.delete(absKey);
        throw err;
      });

    this.inflight.set(absKey, promise);
    return promise;
  }

  getCachedLine(fsPath: string, oneBasedLine: number): BlameLineInfo | undefined {
    const cached = this.cache.get(fsPath);
    if (!cached) return undefined;
    return cached.lines.find((l) => l.line === oneBasedLine);
  }

  dispose(): void {
    this.sub.dispose();
    this._onDidUpdate.dispose();
    this.cache.clear();
  }
}

export class BlameDecorationController implements vscode.Disposable {
  private readonly inlineDecoration: vscode.TextEditorDecorationType;
  private readonly heatmapDecorations: vscode.TextEditorDecorationType[];
  private readonly disposables: vscode.Disposable[] = [];
  private debounceTimer: NodeJS.Timeout | undefined;
  private inlineEnabled = true;
  private heatmapEnabled = false;

  constructor(
    private readonly blameCache: BlameCacheService,
    private readonly getRepoForUri: (uri: vscode.Uri) => string | undefined
  ) {
    this.inlineDecoration = vscode.window.createTextEditorDecorationType({
      after: {
        margin: '0 0 0 2.5em',
        color: new vscode.ThemeColor('editorCodeLens.foreground')
      }
    });

    this.heatmapDecorations = HEATMAP_PALETTE.map((color) =>
      vscode.window.createTextEditorDecorationType({
        borderWidth: '0 0 0 3px',
        borderStyle: 'solid',
        borderColor: color,
        isWholeLine: false
      })
    );

    this.syncFlags();

    this.disposables.push(
      this.inlineDecoration,
      ...this.heatmapDecorations,
      vscode.window.onDidChangeTextEditorSelection((e) => this.scheduleUpdate(e.textEditor)),
      vscode.window.onDidChangeActiveTextEditor((ed) => {
        if (ed) this.scheduleUpdate(ed);
      }),
      this.blameCache.onDidUpdate(() => {
        if (vscode.window.activeTextEditor) {
          this.scheduleUpdate(vscode.window.activeTextEditor);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('deepgit.features')) {
          this.syncFlags();
          if (vscode.window.activeTextEditor) {
            this.scheduleUpdate(vscode.window.activeTextEditor);
          }
        }
      })
    );

    if (vscode.window.activeTextEditor) {
      this.scheduleUpdate(vscode.window.activeTextEditor);
    }
  }

  private syncFlags(): void {
    const cfg = vscode.workspace.getConfiguration('deepgit.features');
    this.inlineEnabled = cfg.get<boolean>('inlineBlame', true);
    this.heatmapEnabled = cfg.get<boolean>('gutterHeatmap', false);
  }

  private scheduleUpdate(editor: vscode.TextEditor): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      void this.updateEditor(editor);
    }, 80);
  }

  private clearDecorations(editor: vscode.TextEditor): void {
    editor.setDecorations(this.inlineDecoration, []);
    for (const dec of this.heatmapDecorations) {
      editor.setDecorations(dec, []);
    }
  }

  private async updateEditor(editor: vscode.TextEditor): Promise<void> {
    if (editor.document.uri.scheme !== 'file' || (!this.inlineEnabled && !this.heatmapEnabled)) {
      this.clearDecorations(editor);
      return;
    }

    const repoPath = this.getRepoForUri(editor.document.uri);
    if (!repoPath) {
      this.clearDecorations(editor);
      return;
    }

    try {
      const blameFile = await this.blameCache.getFileBlame(repoPath, editor.document.uri.fsPath);
      if (vscode.window.activeTextEditor !== editor) return;

      // 1. Active-line inline blame
      if (this.inlineEnabled) {
        const lineZero = editor.selection.active.line;
        const lineInfo = blameFile.lines.find((l) => l.line === lineZero + 1);
        if (lineInfo) {
          const lineLen = editor.document.lineAt(lineZero).text.length;
          const range = new vscode.Range(lineZero, lineLen, lineZero, lineLen);
          const label = lineInfo.isUncommitted
            ? 'You · Uncommitted changes'
            : `${lineInfo.author}, ${lineInfo.relativeTime} · ${lineInfo.summary} (${lineInfo.hash})`;
          editor.setDecorations(this.inlineDecoration, [
            { range, renderOptions: { after: { contentText: label } } }
          ]);
        } else {
          editor.setDecorations(this.inlineDecoration, []);
        }
      } else {
        editor.setDecorations(this.inlineDecoration, []);
      }

      // 2. Age-based gutter heatmap across the file
      if (this.heatmapEnabled && blameFile.lines.length > 0) {
        const buckets: vscode.Range[][] = HEATMAP_PALETTE.map(() => []);
        const span = Math.max(1, blameFile.maxTimestamp - blameFile.minTimestamp);

        for (const entry of blameFile.lines) {
          const zeroLine = entry.line - 1;
          if (zeroLine < 0 || zeroLine >= editor.document.lineCount) continue;
          let bucketIdx = HEATMAP_PALETTE.length - 1;
          if (entry.isUncommitted) {
            bucketIdx = 0;
          } else if (entry.timestamp > 0) {
            const norm = (entry.timestamp - blameFile.minTimestamp) / span; // 1 = newest, 0 = oldest
            bucketIdx = Math.min(
              HEATMAP_PALETTE.length - 1,
              Math.max(0, Math.floor((1 - norm) * (HEATMAP_PALETTE.length - 0.01)))
            );
          }
          buckets[bucketIdx].push(new vscode.Range(zeroLine, 0, zeroLine, 0));
        }

        buckets.forEach((ranges, idx) => {
          editor.setDecorations(this.heatmapDecorations[idx], ranges);
        });
      } else {
        for (const dec of this.heatmapDecorations) {
          editor.setDecorations(dec, []);
        }
      }
    } catch {
      this.clearDecorations(editor);
    }
  }

  dispose(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    for (const d of this.disposables) d.dispose();
  }
}

export class DeepGitHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly blameCache: BlameCacheService,
    private readonly getRepoForUri: (uri: vscode.Uri) => string | undefined
  ) {}

  async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<vscode.Hover | undefined> {
    if (document.uri.scheme !== 'file') return undefined;
    const repoPath = this.getRepoForUri(document.uri);
    if (!repoPath) return undefined;

    try {
      const blameFile = await this.blameCache.getFileBlame(repoPath, document.uri.fsPath);
      const info = blameFile.lines.find((l) => l.line === position.line + 1);
      if (!info) return undefined;

      const remote = await detectRemoteHost(repoPath);
      const linkedSummary = formatAutolinksMarkdown(info.summary, remote);

      const md = new vscode.MarkdownString(undefined, true);
      md.isTrusted = true;
      if (info.isUncommitted) {
        md.appendMarkdown(`**DeepGit** · Uncommitted working-tree changes`);
      } else {
        const diffArgs = encodeURIComponent(
          JSON.stringify([{ hash: info.hash, filePath: path.relative(repoPath, document.uri.fsPath).replace(/\\/g, '/') }])
        );
        const graphArgs = encodeURIComponent(JSON.stringify([{ hash: info.hash }]));
        md.appendMarkdown(
          `**${info.author}** · ${info.relativeTime} · \`${info.hash}\` *(engine: ${blameFile.engineUsed})*\n\n` +
            `${linkedSummary}\n\n` +
            `[Open in Commit Graph](command:deepgit.openCommitGraph?${graphArgs}) · ` +
            `[Inspect Commit Diff](command:deepgit.openCommitFileDiff?${diffArgs})`
        );
      }

      return new vscode.Hover(md);
    } catch {
      return undefined;
    }
  }
}
