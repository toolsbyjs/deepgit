import themeCss from '../shared/vscodeTheme.css';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
};

interface ConflictFileItem {
  path: string;
  conflictCount: number;
}

interface ConflictHunk {
  index: number;
  startLine: number;
  endLine: number;
  oursLabel: string;
  theirsLabel: string;
  ours: string;
  base: string;
  theirs: string;
}

interface ConflictPayload {
  conflictedFiles: ConflictFileItem[];
  activeFile: string;
  rawContent: string;
  baseFileContent: string;
  hunks: ConflictHunk[];
}

const SAMPLE_PAYLOAD: ConflictPayload = {
  conflictedFiles: [
    { path: 'rust/src/git_engine.rs', conflictCount: 2 },
    { path: 'src/views/blameDecorations.ts', conflictCount: 1 }
  ],
  activeFile: 'rust/src/git_engine.rs',
  baseFileContent: '',
  rawContent: [
    'pub fn resolve_blame_mode(is_dirty: bool) -> &\'static str {',
    '<<<<<<< HEAD',
    '    if is_dirty { "git-cli-working-tree" } else { "gitoxide (gix)" }',
    '||||||| merged common ancestors',
    '    "git-cli"',
    '=======',
    '    if is_dirty { "porcelain" } else { "gix-mmap" }',
    '>>>>>>> feat/fast-blame',
    '}',
    '',
    'pub fn max_graph_batch() -> usize {',
    '<<<<<<< HEAD',
    '    250',
    '||||||| merged common ancestors',
    '    100',
    '=======',
    '    500',
    '>>>>>>> feat/fast-blame',
    '}'
  ].join('\n'),
  hunks: [
    {
      index: 0,
      startLine: 1,
      endLine: 7,
      oursLabel: 'HEAD',
      theirsLabel: 'feat/fast-blame',
      ours: '    if is_dirty { "git-cli-working-tree" } else { "gitoxide (gix)" }',
      base: '    "git-cli"',
      theirs: '    if is_dirty { "porcelain" } else { "gix-mmap" }'
    },
    {
      index: 1,
      startLine: 11,
      endLine: 17,
      oursLabel: 'HEAD',
      theirsLabel: 'feat/fast-blame',
      ours: '    250',
      base: '    100',
      theirs: '    500'
    }
  ]
};

const vscode = acquireVsCodeApi();

const styleEl = document.createElement('style');
styleEl.textContent =
  themeCss +
  `
  .mc-main { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow-y: auto; padding: 12px; gap: 14px; }
  .mc-hunk { border: 1px solid var(--dg-border); border-radius: 8px; overflow: hidden; background: var(--dg-surface); }
  .mc-hunk-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 12px; background: var(--dg-elevated); border-bottom: 1px solid var(--dg-border); }
  .mc-three-way { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-bottom: 1px solid var(--dg-border); }
  .mc-pane { min-width: 0; border-right: 1px solid var(--dg-border); display: flex; flex-direction: column; }
  .mc-pane:last-child { border-right: none; }
  .mc-pane-title { padding: 5px 10px; font-size: 11px; font-weight: 700; border-bottom: 1px solid var(--dg-border); }
  .mc-pane-ours .mc-pane-title { color: #4ec9b0; background: rgba(78,201,176,0.10); }
  .mc-pane-base .mc-pane-title { color: #dcdcaa; background: rgba(220,220,170,0.08); }
  .mc-pane-theirs .mc-pane-title { color: #c586c0; background: rgba(197,134,192,0.10); }
  .mc-code { margin: 0; padding: 10px; font-family: var(--dg-mono); font-size: 11.5px; line-height: 1.5; white-space: pre-wrap; overflow-x: auto; background: var(--dg-bg); flex: 1; }
  .mc-result-wrap { padding: 10px; background: var(--dg-surface); }
  .mc-textarea { width: 100%; min-height: 74px; resize: vertical; background: var(--dg-bg); color: var(--dg-fg); border: 1px solid var(--dg-border); border-radius: 4px; padding: 8px; font-family: var(--dg-mono); font-size: 11.5px; line-height: 1.45; }
  .mc-progress-bar { height: 6px; width: 140px; border-radius: 4px; background: var(--dg-bg); border: 1px solid var(--dg-border); overflow: hidden; }
  .mc-progress-fill { height: 100%; background: #4ec9b0; transition: width 0.2s; }
  `;
document.head.appendChild(styleEl);

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="dg-shell">
    <div class="dg-toolbar">
      <span class="dg-brand">DeepGit</span>
      <span class="dg-badge">Visual 3-Way Merge Conflict Resolver</span>
      <span id="activeFileBadge" class="dg-badge">No active file</span>
      <div class="mc-progress-bar"><div id="progressFill" class="mc-progress-fill" style="width:0%;"></div></div>
      <span id="progressText" class="dg-badge">0 / 0 resolved</span>
      <div class="dg-spacer"></div>
      <button id="refreshBtn" class="dg-btn">Rescan</button>
      <button id="saveBtn" class="dg-btn">Save File</button>
      <button id="saveStageBtn" class="dg-btn dg-btn-primary">Save &amp; Stage (git add)</button>
    </div>
    <div id="noticeBar" class="dg-notice" style="display:none;"></div>
    <div class="dg-workspace">
      <aside class="dg-rail">
        <div class="dg-rail-section">
          <div class="dg-rail-title">Conflicted Files</div>
          <div id="filesList"></div>
        </div>
        <div class="dg-rail-section">
          <div class="dg-rail-title">Assembled Output Preview</div>
          <pre id="fullPreview" class="dg-mono" style="margin:0;padding:8px;background:var(--dg-bg);border:1px solid var(--dg-border);border-radius:4px;font-size:10px;max-height:280px;overflow:auto;white-space:pre-wrap;"></pre>
        </div>
      </aside>
      <main id="hunksArea" class="mc-main"></main>
    </div>
  </div>
`;

const activeFileBadge = document.getElementById('activeFileBadge') as HTMLSpanElement;
const progressFill = document.getElementById('progressFill') as HTMLDivElement;
const progressText = document.getElementById('progressText') as HTMLSpanElement;
const noticeBar = document.getElementById('noticeBar') as HTMLDivElement;
const filesList = document.getElementById('filesList') as HTMLDivElement;
const fullPreview = document.getElementById('fullPreview') as HTMLPreElement;
const hunksArea = document.getElementById('hunksArea') as HTMLElement;
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;
const saveBtn = document.getElementById('saveBtn') as HTMLButtonElement;
const saveStageBtn = document.getElementById('saveStageBtn') as HTMLButtonElement;

let isPreviewMode = false;
let currentPayload: ConflictPayload = SAMPLE_PAYLOAD;
const hunkResolutions = new Map<number, string>();

refreshBtn.addEventListener('click', () => {
  vscode.postMessage({ type: 'scan', filePath: currentPayload.activeFile });
});

saveBtn.addEventListener('click', () => submitResolution(false));
saveStageBtn.addEventListener('click', () => submitResolution(true));

function submitResolution(stage: boolean): void {
  if (isPreviewMode) {
    noticeBar.style.display = 'block';
    noticeBar.textContent =
      'Preview Mode: resolution preview updated locally. Open a repository with merge/rebase conflicts to save & stage files.';
    return;
  }
  vscode.postMessage({
    type: 'applyResolution',
    filePath: currentPayload.activeFile,
    content: assembleResolvedFile(),
    stage
  });
}

window.addEventListener('message', (event) => {
  const msg = event.data as {
    type: string;
    payload?: ConflictPayload | null;
    notice?: string;
    hunkIndex?: number;
    text?: string;
  };

  if (msg.type === 'conflictData') {
    hunkResolutions.clear();
    if (msg.payload && msg.payload.conflictedFiles.length > 0) {
      isPreviewMode = false;
      noticeBar.style.display = 'none';
      currentPayload = msg.payload;
    } else {
      isPreviewMode = true;
      noticeBar.style.display = 'block';
      noticeBar.textContent =
        msg.notice ??
        'No unmerged conflicts detected right now — showing interactive 3-Way Merge Conflict layout preview.';
      currentPayload = SAMPLE_PAYLOAD;
    }
    renderAll();
  } else if (msg.type === 'aiHunkResult' && typeof msg.hunkIndex === 'number' && typeof msg.text === 'string') {
    hunkResolutions.set(msg.hunkIndex, msg.text);
    renderAll();
  }
});

function assembleResolvedFile(): string {
  const lines = currentPayload.rawContent.split(/\r?\n/);
  const hunks = [...currentPayload.hunks].sort((a, b) => a.startLine - b.startLine);
  const out: string[] = [];
  let cursor = 0;

  for (const h of hunks) {
    while (cursor < h.startLine && cursor < lines.length) {
      out.push(lines[cursor++]);
    }
    const chosen = hunkResolutions.get(h.index);
    if (chosen !== undefined) {
      if (chosen.length > 0) out.push(chosen);
    } else {
      for (let k = h.startLine; k <= h.endLine && k < lines.length; k++) {
        out.push(lines[k]);
      }
    }
    cursor = h.endLine + 1;
  }

  while (cursor < lines.length) {
    out.push(lines[cursor++]);
  }
  return out.join('\n');
}

function renderAll(): void {
  activeFileBadge.textContent = currentPayload.activeFile || 'None';
  const total = currentPayload.hunks.length;
  const resolvedCount = currentPayload.hunks.filter((h) => hunkResolutions.has(h.index)).length;
  const pct = total === 0 ? 100 : Math.round((resolvedCount / total) * 100);
  progressFill.style.width = `${pct}%`;
  progressText.textContent = `${resolvedCount} / ${total} resolved`;

  filesList.innerHTML = '';
  for (const f of currentPayload.conflictedFiles) {
    const row = document.createElement('div');
    row.className = `dg-rail-item${f.path === currentPayload.activeFile ? ' active' : ''}`;
    row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(f.path)}</span><span class="dg-pill" style="background:rgba(244,135,113,0.2);color:#f48771;">${f.conflictCount}</span>`;
    row.addEventListener('click', () => {
      if (!isPreviewMode) {
        vscode.postMessage({ type: 'scan', filePath: f.path });
      }
    });
    filesList.appendChild(row);
  }

  hunksArea.innerHTML = '';
  if (currentPayload.hunks.length === 0) {
    hunksArea.innerHTML = '<div style="color:var(--dg-muted);">No conflict markers remain in this file.</div>';
  }

  for (const h of currentPayload.hunks) {
    const resolvedVal = hunkResolutions.get(h.index);
    const isResolved = resolvedVal !== undefined;
    const card = document.createElement('div');
    card.className = 'mc-hunk';
    card.innerHTML = `
      <div class="mc-hunk-head">
        <strong>Conflict #${h.index + 1}</strong>
        <span class="dg-badge">Lines ${h.startLine + 1}–${h.endLine + 1}</span>
        <span class="dg-badge" style="${isResolved ? 'color:#4ec9b0;border-color:#4ec9b0;' : 'color:#f48771;border-color:#f48771;'}">${isResolved ? 'Resolved' : 'Unresolved'}</span>
        <div class="dg-spacer"></div>
        <button class="dg-btn pick-ours">Accept Current</button>
        <button class="dg-btn pick-theirs">Accept Incoming</button>
        <button class="dg-btn pick-both">Accept Both</button>
        ${h.base ? '<button class="dg-btn pick-base">Accept Base</button>' : ''}
        <button class="dg-btn dg-btn-primary pick-ai">AI Resolve</button>
      </div>
      <div class="mc-three-way">
        <div class="mc-pane mc-pane-ours">
          <div class="mc-pane-title">Current (${escapeHtml(h.oursLabel || 'HEAD')})</div>
          <pre class="mc-code">${escapeHtml(h.ours || '(empty)')}</pre>
        </div>
        <div class="mc-pane mc-pane-base">
          <div class="mc-pane-title">Common Ancestor (Base)</div>
          <pre class="mc-code">${escapeHtml(h.base || '(no diff3 base marker — stage :1: used if available)')}</pre>
        </div>
        <div class="mc-pane mc-pane-theirs">
          <div class="mc-pane-title">Incoming (${escapeHtml(h.theirsLabel || 'Theirs')})</div>
          <pre class="mc-code">${escapeHtml(h.theirs || '(empty)')}</pre>
        </div>
      </div>
      <div class="mc-result-wrap">
        <div class="dg-rail-title" style="margin:0 0 6px;">Result Output (Editable)</div>
        <textarea class="mc-textarea">${escapeHtml(resolvedVal ?? '')}</textarea>
      </div>
    `;

    const textarea = card.querySelector('.mc-textarea') as HTMLTextAreaElement;
    if (!isResolved) {
      textarea.placeholder = 'Choose Accept Current / Incoming / Both / AI Resolve, or type custom resolution...';
    }

    card.querySelector('.pick-ours')?.addEventListener('click', () => {
      hunkResolutions.set(h.index, h.ours);
      renderAll();
    });
    card.querySelector('.pick-theirs')?.addEventListener('click', () => {
      hunkResolutions.set(h.index, h.theirs);
      renderAll();
    });
    card.querySelector('.pick-both')?.addEventListener('click', () => {
      hunkResolutions.set(h.index, [h.ours, h.theirs].filter(Boolean).join('\n'));
      renderAll();
    });
    card.querySelector('.pick-base')?.addEventListener('click', () => {
      hunkResolutions.set(h.index, h.base);
      renderAll();
    });
    card.querySelector('.pick-ai')?.addEventListener('click', () => {
      if (isPreviewMode) {
        hunkResolutions.set(h.index, h.ours);
        renderAll();
        return;
      }
      vscode.postMessage({
        type: 'aiResolveHunk',
        filePath: currentPayload.activeFile,
        hunk: h
      });
    });

    textarea.addEventListener('input', () => {
      hunkResolutions.set(h.index, textarea.value);
      fullPreview.textContent = assembleResolvedFile();
    });

    hunksArea.appendChild(card);
  }

  fullPreview.textContent = assembleResolvedFile();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

vscode.postMessage({ type: 'ready' });
