import * as vscode from 'vscode';
import { BlameCacheService } from './blameDecorations';

export class DeepGitCodeLensProvider implements vscode.CodeLensProvider {
  private readonly _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

  constructor(
    private readonly blameCache: BlameCacheService,
    private readonly getRepoForUri: (uri: vscode.Uri) => string | undefined
  ) {}

  refresh(): void {
    this._onDidChangeCodeLenses.fire();
  }

  async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    const enabled = vscode.workspace
      .getConfiguration('deepgit.features')
      .get<boolean>('codeLens', false);
    if (!enabled || document.uri.scheme !== 'file' || document.lineCount > 5000) {
      return [];
    }

    const repoPath = this.getRepoForUri(document.uri);
    if (!repoPath) return [];

    try {
      const [symbols, blame] = await Promise.all([
        vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
          'vscode.executeDocumentSymbolProvider',
          document.uri
        ),
        this.blameCache.getFileBlame(repoPath, document.uri.fsPath)
      ]);

      const lenses: vscode.CodeLens[] = [];

      // File header lens
      if (blame.lines.length > 0) {
        const latest = blame.lines.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
        lenses.push(
          new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), {
            title: `${blame.uniqueAuthors.length} author(s) · Latest: ${latest.author}, ${latest.relativeTime}`,
            command: 'deepgit.openVisualFileHistory'
          })
        );
      }

      if (symbols && symbols.length > 0) {
        const interesting = flattenSymbols(symbols).filter((s) =>
          [
            vscode.SymbolKind.Function,
            vscode.SymbolKind.Method,
            vscode.SymbolKind.Class,
            vscode.SymbolKind.Interface,
            vscode.SymbolKind.Struct
          ].includes(s.kind)
        );

        for (const sym of interesting.slice(0, 40)) {
          const start = sym.range.start.line + 1;
          const end = sym.range.end.line + 1;
          const slice = blame.lines.filter((l) => l.line >= start && l.line <= end);
          if (slice.length === 0) continue;

          const authors = new Set(slice.map((l) => l.author));
          const latest = slice.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
          lenses.push(
            new vscode.CodeLens(sym.range, {
              title: `${authors.size} author(s) · ${latest.author}, ${latest.relativeTime}`,
              command: 'deepgit.openCommitGraph',
              arguments: [{ hash: latest.hash }]
            })
          );
        }
      }

      return lenses;
    } catch {
      return [];
    }
  }
}

function flattenSymbols(symbols: vscode.DocumentSymbol[]): vscode.DocumentSymbol[] {
  const out: vscode.DocumentSymbol[] = [];
  for (const s of symbols) {
    out.push(s);
    if (s.children && s.children.length > 0) {
      out.push(...flattenSymbols(s.children));
    }
  }
  return out;
}
