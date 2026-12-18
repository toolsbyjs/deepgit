import themeCss from '../shared/vscodeTheme.css';
import {
  ParsedTodo,
  parseGitRebaseTodo,
  RebaseAction,
  RebaseItem,
  serializeGitRebaseTodo
} from './todoParser';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
};

interface ConflictFile {
  path: string;
  conflictCount: number;
}

const ACTION_COLORS: Record<RebaseAction, string> = {
  pick: '#4fc1ff',
  reword: '#dcdcaa',
  edit: '#ce9178',
  squash: '#c586c0',
  fixup: '#4ec9b0',
  drop: '#f48771'
};

const ACTIONS: RebaseAction[] = ['pick', 'reword', 'edit', 'squash', 'fixup', 'drop'];
const ROW_H = 44;

const vscode = acquireVsCodeApi();

const styleEl = document.createElement('style');
styleEl.textContent =
  themeCss +
  `
  .rb-layout { display: flex; flex: 1; min-height: 0; overflow: hidden; }
  .rb-list-wrap { flex: 1; display: flex; overflow-y: auto; position: relative; min-width: 0; }
  .rb-canvas { width: 64px; flex-shrink: 0; display: block; background: var(--dg-surface); border-right: 1px solid var(--dg-border); }
  .rb-rows { flex: 1; min-width: 0; }
  .rb-row { height: ${ROW_H}px; display: flex; align-items: center; gap: 8px; padding: 0 12px; border-bottom: 1px solid var(--dg-border); cursor: grab; }
  .rb-row:hover { background: var(--dg-hover); }
  .rb-row.selected { background: var(--dg-selected); }
  .rb-row.dropped { opacity: 0.45; }
  .rb-row.dropped .rb-msg { text-decoration: line-through; }
  .rb-msg { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rb-drawer { width: 350px; background: var(--dg-surface); border-left: 1px solid var(--dg-border); display: flex; flex-direction: column; flex-shrink: 0; }
  .rb-tabs { display: flex; border-bottom: 1px solid var(--dg-border); }
  .rb-tab { flex: 1; padding: 8px 10px; text-align: center; cursor: pointer; border: none; background: transparent; color: var(--dg-muted); font-weight: 600; font-size: 11px; }
  .rb-tab.active { color: var(--dg-fg); border-bottom: 2px solid var(--dg-accent); }
  .rb-drawer-body { flex: 1; padding: 12px; overflow-y: auto; }
  `;
document.head.appendChild(styleEl);

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="dg-shell">
    <div class="dg-toolbar">
      <span class="dg-brand">DeepGit</span>
      <span class="dg-badge">Interactive Rebase · Canvas Topology</span>
      <span id="stepBadge" class="dg-badge">Ready</span>
      <span id="summaryBadge" class="dg-badge">0 commits</span>
      <div class="dg-spacer"></div>
      <button id="resetBtn" class="dg-btn">Reset</button>
      <button id="abortBtn" class="dg-btn">Abort</button>
      <button id="continueBtn" class="dg-btn dg-btn-primary">Save &amp; Start Rebase</button>
    </div>
    <div id="previewNotice" class="dg-notice" style="display: none;"></div>
    <div class="rb-layout">
      <div class="rb-list-wrap">
        <canvas id="rebaseCanvas" class="rb-canvas"></canvas>
        <div id="rowsContainer" class="rb-rows"></div>
      </div>
      <aside class="rb-drawer">
        <div class="rb-tabs">
          <button id="tabTodo" class="rb-tab active">Raw git-rebase-todo</button>
          <button id="tabConflicts" class="rb-tab">Conflicted Files (0)</button>
        </div>
        <div id="drawerBody" class="rb-drawer-body"></div>
      </aside>
    </div>
  </div>
`;

const stepBadge = document.getElementById('stepBadge') as HTMLSpanElement;
const summaryBadge = document.getElementById('summaryBadge') as HTMLSpanElement;
const previewNotice = document.getElementById('previewNotice') as HTMLDivElement;
const rebaseCanvas = document.getElementById('rebaseCanvas') as HTMLCanvasElement;
const rowsContainer = document.getElementById('rowsContainer') as HTMLDivElement;
const tabTodo = document.getElementById('tabTodo') as HTMLButtonElement;
const tabConflicts = document.getElementById('tabConflicts') as HTMLButtonElement;
const drawerBody = document.getElementById('drawerBody') as HTMLDivElement;
const resetBtn = document.getElementById('resetBtn') as HTMLButtonElement;
const abortBtn = document.getElementById('abortBtn') as HTMLButtonElement;
const continueBtn = document.getElementById('continueBtn') as HTMLButtonElement;

let originalText = '';
let parsed: ParsedTodo = { items: [], trailingComments: [] };
let conflicts: ConflictFile[] = [];
let isPreviewMode = false;
let selectedId: string | null = null;
let dragSourceIdx: number | null = null;
let activeTab: 'todo' | 'conflicts' = 'todo';

tabTodo.addEventListener('click', () => {
  activeTab = 'todo';
  tabTodo.classList.add('active');
  tabConflicts.classList.remove('active');
  renderDrawer();
});

tabConflicts.addEventListener('click', () => {
  activeTab = 'conflicts';
  tabConflicts.classList.add('active');
  tabTodo.classList.remove('active');
  renderDrawer();
});

resetBtn.addEventListener('click', () => {
  parsed = parseGitRebaseTodo(originalText);
  syncAndRender();
});

abortBtn.addEventListener('click', () => {
  vscode.postMessage({ type: 'abortRebase' });
});

continueBtn.addEventListener('click', () => {
  vscode.postMessage({ type: 'saveAndContinue' });
});

window.addEventListener('message', (event) => {
  const msg = event.data as {
    type: string;
    text?: string;
    isPreview?: boolean;
    step?: string;
    conflicts?: ConflictFile[];
  };

  if (msg.type === 'init' && typeof msg.text === 'string') {
    originalText = msg.text;
    parsed = parseGitRebaseTodo(msg.text);
    conflicts = msg.conflicts ?? [];
    isPreviewMode = Boolean(msg.isPreview);
    stepBadge.textContent = msg.step ?? 'Ready';
    tabConflicts.textContent = `Conflicted Files (${conflicts.length})`;

    if (isPreviewMode) {
      previewNotice.style.display = 'block';
      previewNotice.textContent =
        'Layout Preview Mode — changes stay local here. During a real `git rebase -i`, this editor automatically opens `git-rebase-todo`.';
    } else {
      previewNotice.style.display = 'none';
    }
    renderAll();
  }
});

function syncAndRender(): void {
  const serialized = serializeGitRebaseTodo(parsed.items, parsed.trailingComments);
  vscode.postMessage({ type: 'updateTodo', text: serialized });
  renderAll();
}

function renderAll(): void {
  const counts = parsed.items.reduce<Record<string, number>>((acc, it) => {
    acc[it.action] = (acc[it.action] ?? 0) + 1;
    return acc;
  }, {});
  summaryBadge.textContent = `${parsed.items.length} commits · ${counts.squash ?? 0} squash · ${counts.drop ?? 0} drop`;

  renderRows();
  renderTopologyCanvas();
  renderDrawer();
}

function renderRows(): void {
  rowsContainer.innerHTML = '';

  parsed.items.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = `rb-row${item.id === selectedId ? ' selected' : ''}${item.action === 'drop' ? ' dropped' : ''}`;
    row.draggable = true;

    row.addEventListener('click', () => {
      selectedId = item.id;
      renderRows();
    });

    row.addEventListener('dragstart', () => {
      dragSourceIdx = idx;
    });

    row.addEventListener('dragover', (e) => {
      e.preventDefault();
    });

    row.addEventListener('drop', (e) => {
      e.preventDefault();
      if (dragSourceIdx === null || dragSourceIdx === idx) return;
      const [moved] = parsed.items.splice(dragSourceIdx, 1);
      parsed.items.splice(idx, 0, moved);
      dragSourceIdx = null;
      syncAndRender();
    });

    const select = document.createElement('select');
    select.className = 'dg-select';
    select.style.borderLeft = `3px solid ${ACTION_COLORS[item.action]}`;
    for (const act of ACTIONS) {
      const opt = document.createElement('option');
      opt.value = act;
      opt.textContent = act;
      if (act === item.action) opt.selected = true;
      select.appendChild(opt);
    }
    select.addEventListener('click', (e) => e.stopPropagation());
    select.addEventListener('change', () => {
      item.action = select.value as RebaseAction;
      syncAndRender();
    });

    const sha = document.createElement('span');
    sha.className = 'dg-mono';
    sha.style.color = 'var(--dg-muted)';
    sha.style.fontSize = '11px';
    sha.textContent = item.hash.slice(0, 7);

    let msgNode: HTMLElement;
    if (item.action === 'reword') {
      const input = document.createElement('input');
      input.className = 'dg-input rb-msg';
      input.value = item.message;
      input.addEventListener('click', (e) => e.stopPropagation());
      input.addEventListener('change', () => {
        item.message = input.value;
        syncAndRender();
      });
      msgNode = input;
    } else {
      const span = document.createElement('span');
      span.className = 'rb-msg';
      span.textContent = item.message;
      msgNode = span;
    }

    const upBtn = document.createElement('button');
    upBtn.className = 'dg-btn';
    upBtn.textContent = '↑';
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (idx > 0) {
        [parsed.items[idx - 1], parsed.items[idx]] = [parsed.items[idx], parsed.items[idx - 1]];
        syncAndRender();
      }
    });

    const downBtn = document.createElement('button');
    downBtn.className = 'dg-btn';
    downBtn.textContent = '↓';
    downBtn.disabled = idx === parsed.items.length - 1;
    downBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (idx < parsed.items.length - 1) {
        [parsed.items[idx + 1], parsed.items[idx]] = [parsed.items[idx], parsed.items[idx + 1]];
        syncAndRender();
      }
    });

    row.append(select, sha, msgNode, upBtn, downBtn);
    rowsContainer.appendChild(row);
  });
}

function renderTopologyCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  const width = 64;
  const height = Math.max(ROW_H, parsed.items.length * ROW_H);

  rebaseCanvas.width = width * dpr;
  rebaseCanvas.height = height * dpr;
  rebaseCanvas.style.width = `${width}px`;
  rebaseCanvas.style.height = `${height}px`;

  const ctx = rebaseCanvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const mainX = 24;
  const squashX = 44;

  if (parsed.items.length > 1) {
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mainX, ROW_H / 2);
    ctx.lineTo(mainX, (parsed.items.length - 1) * ROW_H + ROW_H / 2);
    ctx.stroke();
  }

  let lastKeepIdx = -1;
  parsed.items.forEach((item: RebaseItem, idx: number) => {
    const cy = idx * ROW_H + ROW_H / 2;
    const color = ACTION_COLORS[item.action];
    const isSquashLike = item.action === 'squash' || item.action === 'fixup';
    const x = isSquashLike ? squashX : mainX;

    if (isSquashLike && lastKeepIdx >= 0) {
      const targetY = lastKeepIdx * ROW_H + ROW_H / 2;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, cy);
      ctx.bezierCurveTo(x, (cy + targetY) / 2, mainX, (cy + targetY) / 2, mainX, targetY);
      ctx.stroke();
    } else if (item.action !== 'drop') {
      lastKeepIdx = idx;
    }

    ctx.beginPath();
    ctx.arc(x, cy, item.action === 'drop' ? 4 : 5.5, 0, Math.PI * 2);
    ctx.fillStyle = item.action === 'drop' ? 'transparent' : color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();

    if (item.action === 'edit') {
      ctx.beginPath();
      ctx.arc(x, cy, 8, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  });
}

function renderDrawer(): void {
  if (activeTab === 'todo') {
    const text = serializeGitRebaseTodo(parsed.items, parsed.trailingComments);
    drawerBody.innerHTML = `
      <div class="dg-rail-title" style="margin-left:0;">Live Serialized Output</div>
      <pre class="dg-mono" style="margin:0;padding:10px;background:var(--dg-bg);border:1px solid var(--dg-border);border-radius:4px;white-space:pre-wrap;font-size:11px;line-height:1.5;">${escapeHtml(text)}</pre>
    `;
    return;
  }

  if (conflicts.length === 0) {
    drawerBody.innerHTML =
      '<div style="color:var(--dg-muted);">No merge conflicts detected in the current rebase state.</div>';
    return;
  }

  drawerBody.innerHTML = conflicts
    .map(
      (c) => `
      <div class="dg-file-row" style="flex-wrap:wrap;">
        <span class="dg-mono conflict-open" data-path="${escapeHtml(c.path)}" style="flex:1;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;">${escapeHtml(c.path)}</span>
        <span class="dg-pill" style="background:rgba(244,135,113,0.2);color:#f48771;">${c.conflictCount} conflicts</span>
        <button class="dg-btn conflict-ai" data-path="${escapeHtml(c.path)}" style="padding:2px 6px;font-size:10px;">AI Suggest</button>
      </div>`
    )
    .join('');

  drawerBody.querySelectorAll<HTMLElement>('.conflict-open').forEach((el) => {
    el.addEventListener('click', () => {
      if (!isPreviewMode && el.dataset.path) {
        vscode.postMessage({ type: 'openConflictFile', filePath: el.dataset.path });
      }
    });
  });

  drawerBody.querySelectorAll<HTMLButtonElement>('.conflict-ai').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!isPreviewMode && btn.dataset.path) {
        vscode.postMessage({ type: 'aiResolveConflict', filePath: btn.dataset.path });
      }
    });
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

vscode.postMessage({ type: 'ready' });
