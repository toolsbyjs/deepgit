import * as vscode from 'vscode';

export interface ParsedInlineConflict {
  startLine: number;
  endLine: number;
  ours: string;
  base: string;
  theirs: string;
}

export class ConflictCodeLensProvider implements vscode.CodeLensProvider {
  private readonly _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

  refresh(): void {
    this._onDidChangeCodeLenses.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (document.uri.scheme !== 'file') return [];
    const text = document.getText();
    if (!text.includes('<<<<<<<')) return [];

    const conflicts = findInlineConflicts(document);
    const lenses: vscode.CodeLens[] = [];

    for (const c of conflicts) {
      const range = new vscode.Range(c.startLine, 0, c.startLine, 0);
      lenses.push(
        new vscode.CodeLens(range, {
          title: 'Accept Current',
          command: 'deepgit.resolveInlineConflict',
          arguments: [document.uri, c, 'current']
        }),
        new vscode.CodeLens(range, {
          title: 'Accept Incoming',
          command: 'deepgit.resolveInlineConflict',
          arguments: [document.uri, c, 'incoming']
        }),
        new vscode.CodeLens(range, {
          title: 'Accept Both',
          command: 'deepgit.resolveInlineConflict',
          arguments: [document.uri, c, 'both']
        }),
        new vscode.CodeLens(range, {
          title: 'Open 3-Way Visual Resolver',
          command: 'deepgit.openMergeConflictEditor',
          arguments: [document.uri]
        }),
        new vscode.CodeLens(range, {
          title: 'AI Resolve Hunk',
          command: 'deepgit.resolveInlineConflict',
          arguments: [document.uri, c, 'ai']
        })
      );
    }

    return lenses;
  }
}

function findInlineConflicts(document: vscode.TextDocument): ParsedInlineConflict[] {
  const out: ParsedInlineConflict[] = [];
  let i = 0;

  while (i < document.lineCount) {
    const line = document.lineAt(i).text;
    if (line.startsWith('<<<<<<<')) {
      const startLine = i;
      const ours: string[] = [];
      const base: string[] = [];
      const theirs: string[] = [];
      let section: 'ours' | 'base' | 'theirs' = 'ours';
      let closed = false;

      i++;
      while (i < document.lineCount) {
        const cur = document.lineAt(i).text;
        if (cur.startsWith('|||||||') && section === 'ours') {
          section = 'base';
        } else if (cur.startsWith('=======') && section !== 'theirs') {
          section = 'theirs';
        } else if (cur.startsWith('>>>>>>>')) {
          out.push({
            startLine,
            endLine: i,
            ours: ours.join('\n'),
            base: base.join('\n'),
            theirs: theirs.join('\n')
          });
          closed = true;
          break;
        } else {
          if (section === 'ours') ours.push(cur);
          else if (section === 'base') base.push(cur);
          else theirs.push(cur);
        }
        i++;
      }
      if (!closed) break;
    }
    i++;
  }

  return out;
}
