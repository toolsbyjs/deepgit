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
  private readonly gutterBlameDecoration: vscode.TextEditorDecorationType;
  private readonly heatmapDecorations: vscode.TextEditorDecorationType[];
  private readonly statusBarItem: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];
  private debounceTimer: NodeJS.Timeout | undefined;
  private inlineEnabled = true;
  private heatmapEnabled = false;
  private gutterBlameEnabled = false;
  private statusBarEnabled = true;

  constructor(
    private readonly blameCache: BlameCacheService,
    private readonly getRepoForUri: (uri: vscode.Uri) => string | undefined
  ) {
    this.inlineDecoration = vscode.window.createTextEditorDecorationType({
      after: {
        margin: '0 0 0 3em',
        color: new vscode.ThemeColor('editorCodeLens.foreground'),
        fontStyle: 'normal',
        fontWeight: 'normal',
        textDecoration: 'none; opacity: 0.45'
      },
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedOpen
    });

    this.gutterBlameDecoration = vscode.window.createTextEditorDecorationType({
      before: {
        margin: '0 1.2em 0 0',
        color: new vscode.ThemeColor('editorCodeLens.foreground'),
        fontStyle: 'normal',
        fontWeight: 'normal',
        textDecoration: 'none; opacity: 0.65'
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

    this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.statusBarItem.name = 'DeepGit Current Line Blame';

    this.syncFlags();

    this.disposables.push(
      this.inlineDecoration,
      this.gutterBlameDecoration,
      this.statusBarItem,
      ...this.heatmapDecorations,
      vscode.window.onDidChangeTextEditorSelection((e) => this.scheduleUpdate(e.textEditor)),
      vscode.window.onDidChangeActiveTextEditor((ed) => {
        if (ed) {
          this.scheduleUpdate(ed);
        } else {
          this.statusBarItem.hide();
        }
      }),
      this.blameCache.onDidUpdate(() => {
        if (vscode.window.activeTextEditor) {
          this.scheduleUpdate(vscode.window.activeTextEditor);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('deepgit.features') || e.affectsConfiguration('deepgit.blame')) {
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
    const feat = vscode.workspace.getConfiguration('deepgit.features');
    this.inlineEnabled = feat.get<boolean>('inlineBlame', true);
    this.heatmapEnabled = feat.get<boolean>('gutterHeatmap', false);
    this.gutterBlameEnabled = feat.get<boolean>('gutterBlame', false);
    this.statusBarEnabled = feat.get<boolean>('statusBarBlame', true);
  }

  private scheduleUpdate(editor: vscode.TextEditor): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      void this.updateEditor(editor);
    }, 60);
  }

  private clearDecorations(editor: vscode.TextEditor): void {
    editor.setDecorations(this.inlineDecoration, []);
    editor.setDecorations(this.gutterBlameDecoration, []);
    for (const dec of this.heatmapDecorations) {
      editor.setDecorations(dec, []);
    }
    this.statusBarItem.hide();
  }

  private async updateEditor(editor: vscode.TextEditor): Promise<void> {
    if (
      editor.document.uri.scheme !== 'file' ||
      (!this.inlineEnabled && !this.heatmapEnabled && !this.gutterBlameEnabled && !this.statusBarEnabled)
    ) {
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

      const blameCfg = vscode.workspace.getConfiguration('deepgit.blame');
      const template = blameCfg.get<string>('format', '${author}, ${ago} • ${message}');
      const maxSummary = Math.max(20, blameCfg.get<number>('maxSummaryLength', 48));

      const lineZero = editor.selection.active.line;
      const lineInfo = blameFile.lines.find((l) => l.line === lineZero + 1);

      // 1. Active-line inline blame overlay (subtle dimmed + truncated + hoverable)
      if (this.inlineEnabled && lineInfo) {
        const lineLen = editor.document.lineAt(lineZero).text.length;
        const range = new vscode.Range(lineZero, lineLen, lineZero, lineLen);
        const label = formatBlameOverlay(lineInfo, template, maxSummary);
        const hoverMd = await buildBlameHoverMarkdown(
          lineInfo,
          repoPath,
          editor.document.uri.fsPath,
          blameFile.engineUsed
        );

        editor.setDecorations(this.inlineDecoration, [
          {
            range,
            hoverMessage: hoverMd,
            renderOptions: {
              after: { contentText: label }
            }
          }
        ]);
      } else {
        editor.setDecorations(this.inlineDecoration, []);
      }

      // 2. Status Bar current-line blame
      if (this.statusBarEnabled && lineInfo) {
        if (lineInfo.isUncommitted) {
          this.statusBarItem.text = '$(git-commit) You, Uncommitted';
          this.statusBarItem.tooltip = 'Uncommitted working-tree changes';
          this.statusBarItem.command = 'deepgit.openCommitGraph';
        } else {
          this.statusBarItem.text = `$(git-commit) ${lineInfo.author}, ${lineInfo.relativeTime}`;
          this.statusBarItem.tooltip = `${lineInfo.summary} (${lineInfo.hash}) — Click to open in DeepGit Commit Graph`;
          this.statusBarItem.command = {
            command: 'deepgit.openCommitGraph',
            title: 'Open Commit in Graph',
            arguments: [{ hash: lineInfo.hash }]
          };
        }
        this.statusBarItem.show();
      } else {
        this.statusBarItem.hide();
      }

      // 3. Full-file gutter blame annotations (optional toggle)
      if (this.gutterBlameEnabled && blameFile.lines.length > 0) {
        const gutterDecs: vscode.DecorationOptions[] = [];
        for (const entry of blameFile.lines) {
          const z = entry.line - 1;
          if (z < 0 || z >= editor.document.lineCount) continue;
          const authorPad = (entry.isUncommitted ? 'You' : entry.author).slice(0, 12).padEnd(12, ' ');
          const timePad = (entry.isUncommitted ? 'now' : entry.relativeTime).slice(0, 8).padEnd(8, ' ');
          gutterDecs.push({
            range: new vscode.Range(z, 0, z, 0),
            renderOptions: {
              before: {
                contentText: `${authorPad} ${timePad}`
              }
            }
          });
        }
        editor.setDecorations(this.gutterBlameDecoration, gutterDecs);
      } else {
        editor.setDecorations(this.gutterBlameDecoration, []);
      }

      // 4. Age-based gutter heatmap across the file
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
            const norm = (entry.timestamp - blameFile.minTimestamp) / span;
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

function formatBlameOverlay(info: BlameLineInfo, template: string, maxSummaryLen: number): string {
  if (info.isUncommitted) {
    return 'You, Uncommitted changes';
  }
  const msg =
    info.summary.length > maxSummaryLen
      ? `${info.summary.slice(0, maxSummaryLen - 1)}…`
      : info.summary;

  return template
    .replace(/\$\{author\}/g, info.author)
    .replace(/\$\{ago\}/g, info.relativeTime)
    .replace(/\$\{message\}/g, msg)
    .replace(/\$\{sha\}/g, info.hash);
}

async function buildBlameHoverMarkdown(
  info: BlameLineInfo,
  repoPath: string,
  fsPath: string,
  engineUsed: string
): Promise<vscode.MarkdownString> {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = true;

  if (info.isUncommitted) {
    md.appendMarkdown(
      `**DeepGit** · Uncommitted working-tree changes\n\n` +
        `[Generate AI Commit Message](command:deepgit.aiGenerateCommitMessage) · ` +
        `[Open 3-Way Conflict Editor](command:deepgit.openMergeConflictEditor)`
    );
    return md;
  }

  const remote = await detectRemoteHost(repoPath);
  const linkedSummary = formatAutolinksMarkdown(info.summary, remote);
  const relPath = path.relative(repoPath, fsPath).replace(/\\/g, '/');
  const diffArgs = encodeURIComponent(JSON.stringify([{ hash: info.hash, filePath: relPath }]));
  const graphArgs = encodeURIComponent(JSON.stringify([{ hash: info.hash }]));
  const copyArgs = encodeURIComponent(
    JSON.stringify([{ payload: { hash: info.hash, shortHash: info.hash.slice(0, 7) } }])
  );

  md.appendMarkdown(
    `**${info.author}** · ${info.relativeTime} · \`${info.hash}\` *(engine: ${engineUsed})*\n\n` +
      `${linkedSummary}\n\n` +
      `[$(git-commit) Commit Graph](command:deepgit.openCommitGraph?${graphArgs}) · ` +
      `[$(diff) Commit Diff](command:deepgit.openCommitFileDiff?${diffArgs}) · ` +
      `[$(graph-line) File History](command:deepgit.openVisualFileHistory) · ` +
      `[$(list-selection) Line History](command:deepgit.viewLineHistory) · ` +
      `[$(copy) Copy SHA](command:deepgit.copyCommitHash?${copyArgs})`
  );
  return md;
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

      const md = await buildBlameHoverMarkdown(
        info,
        repoPath,
        document.uri.fsPath,
        blameFile.engineUsed
      );
      return new vscode.Hover(md);
    } catch {
      return undefined;
    }
  }
}
