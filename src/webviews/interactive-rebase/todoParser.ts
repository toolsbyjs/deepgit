export type RebaseAction = 'pick' | 'reword' | 'edit' | 'squash' | 'fixup' | 'drop';

export interface RebaseItem {
  id: string;
  action: RebaseAction;
  hash: string;
  message: string;
}

export interface ParsedTodo {
  items: RebaseItem[];
  trailingComments: string[];
}

const SHORT_TO_ACTION: Record<string, RebaseAction> = {
  p: 'pick',
  pick: 'pick',
  r: 'reword',
  reword: 'reword',
  e: 'edit',
  edit: 'edit',
  s: 'squash',
  squash: 'squash',
  f: 'fixup',
  fixup: 'fixup',
  d: 'drop',
  drop: 'drop'
};

export function parseGitRebaseTodo(text: string): ParsedTodo {
  const items: RebaseItem[] = [];
  const trailingComments: string[] = [];
  let seq = 0;

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      trailingComments.push(rawLine);
      continue;
    }

    const match = /^(\S+)\s+([0-9a-fA-F]{4,40})\s*(.*)$/.exec(trimmed);
    if (!match) {
      trailingComments.push(rawLine);
      continue;
    }

    const action = SHORT_TO_ACTION[match[1].toLowerCase()];
    if (!action) {
      trailingComments.push(rawLine);
      continue;
    }

    items.push({
      id: `item-${seq++}`,
      action,
      hash: match[2],
      message: match[3] ?? ''
    });
  }

  return { items, trailingComments };
}

export function serializeGitRebaseTodo(items: RebaseItem[], trailingComments: string[]): string {
  const lines = items.map((item) => `${item.action} ${item.hash} ${item.message}`.trimEnd());
  if (trailingComments.length > 0) {
    lines.push(...trailingComments);
  }
  return lines.join('\n') + '\n';
}
