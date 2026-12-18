import themeCss from '../shared/vscodeTheme.css';
import { CanvasGraphCommit, CanvasGraphEdge, CommitGraphCanvas } from './graphCanvas';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
};

interface BranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  target: string;
}

interface StashInfo {
  selector: string;
  message: string;
  hash: string;
}

interface WorktreeInfo {
  path: string;
  branch: string;
  head: string;
}

interface ChangedFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

interface WorkingChanges {
  totalCount: number;
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  files: ChangedFile[];
}

interface GraphPayload {
  commits: CanvasGraphCommit[];
  edges: CanvasGraphEdge[];
  maxLanes: number;
  branches: BranchInfo[];
  stashes: StashInfo[];
  worktrees: WorktreeInfo[];
  workingChanges?: WorkingChanges;
  engineBackend?: string;
}

interface CommitDetails {
  hash: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
  files: ChangedFile[];
}

interface RepoHealth {
  repoName: string;
  looseObjects: number;
  packedObjects: number;
  packSizeKb: number;
  hasCommitGraph: boolean;
  branchCount: number;
  recommendation: string;
}

interface ComparePayload {
  base: string;
  target: string;
  ahead: number;
  behind: number;
  files: ChangedFile[];
}

interface MergeCheckPayload {
  hasConflicts: boolean;
  summary: string;
  conflictingFiles: string[];
}

const SAMPLE_GRAPH: GraphPayload = {
  maxLanes: 3,
  engineBackend: 'preview',
  workingChanges: {
    totalCount: 2,
    stagedCount: 1,
    unstagedCount: 1,
    untrackedCount: 0,
    files: [
      { path: 'src/webviews/commit-graph/index.ts', status: 'M', additions: 0, deletions: 0 },
      { path: 'rust/src/git_engine.rs', status: 'M', additions: 0, deletions: 0 }
    ]
  },
  branches: [
    { name: 'main', isCurrent: true, isRemote: false, target: '9f4c21a' },
    { name: 'feat/canvas-graph', isCurrent: false, isRemote: false, target: '7e10a9c' },
    { name: 'feat/rust-blame', isCurrent: false, isRemote: false, target: '3b81d04' }
  ],
  stashes: [{ selector: 'stash@{0}', message: 'WIP: rebase conflict drawer', hash: '1d55e80' }],
  worktrees: [{ path: '/repo', branch: 'main', head: '9f4c21a' }],
  commits: [
    {
      hash: '9f4c21a000000000000000000000000000000001',
      shortHash: '9f4c21a',
      parents: ['7e10a9c000000000000000000000000000000002', '3b81d04000000000000000000000000000000003'],
      author: 'DeepGit Dev',
      email: 'dev@deepgit.org',
      timestamp: 1766000000,
      relativeTime: '12m ago',
      subject: 'Merge feat/canvas-graph & rust-blame into main',
      refs: ['HEAD -> main'],
      lane: 0,
      colorIndex: 0,
      isHead: true
    },
    {
      hash: '7e10a9c000000000000000000000000000000002',
      shortHash: '7e10a9c',
      parents: ['1d55e80000000000000000000000000000000004'],
      author: 'DeepGit Dev',
      email: 'dev@deepgit.org',
      timestamp: 1765995000,
      relativeTime: '1h ago',
      subject: 'feat(graph): virtualized 60fps HTML5 Canvas DAG',
      refs: ['feat/canvas-graph'],
      lane: 1,
      colorIndex: 1,
      isHead: false
    },
    {
      hash: '3b81d04000000000000000000000000000000003',
      shortHash: '3b81d04',
      parents: ['1d55e80000000000000000000000000000000004'],
      author: 'Rust Core',
      email: 'rust@deepgit.org',
      timestamp: 1765990000,
      relativeTime: '3h ago',
      subject: 'feat(rust): multi-threaded gitoxide blame & reflog RPC',
      refs: ['feat/rust-blame'],
      lane: 2,
      colorIndex: 2,
      isHead: false
    },
    {
      hash: '1d55e80000000000000000000000000000000004',
      shortHash: '1d55e80',
      parents: [],
      author: 'DeepGit Dev',
      email: 'dev@deepgit.org',
      timestamp: 1765980000,
      relativeTime: '1d ago',
      subject: 'chore: initial DeepGit clean-room scaffold',
      refs: ['v0.1.0'],
      lane: 0,
      colorIndex: 0,
      isHead: false
    }
  ],
  edges: [
    { fromRow: 0, fromLane: 0, toRow: 1, toLane: 1, colorIndex: 1 },
    { fromRow: 0, fromLane: 0, toRow: 2, toLane: 2, colorIndex: 2 },
    { fromRow: 1, fromLane: 1, toRow: 3, toLane: 0, colorIndex: 1 },
    { fromRow: 2, fromLane: 2, toRow: 3, toLane: 0, colorIndex: 2 }
  ]
};

const vscode = acquireVsCodeApi();

const styleEl = document.createElement('style');
styleEl.textContent =
  themeCss +
  `
  .dg-actions-grid { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 12px; }
  .dg-subbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 12px; background: var(--dg-surface); border-bottom: 1px solid var(--dg-border); }
  .dg-ai-box { background: rgba(79,193,255,0.09); border: 1px solid rgba(79,193,255,0.35); border-radius: 4px; padding: 8px; margin-bottom: 10px; white-space: pre-wrap; font-size: 11px; line-height: 1.45; }
  .dg-check { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--dg-fg); cursor: pointer; user-select: none; }
  .dg-ctx-menu { position: fixed; z-index: 9999; min-width: 210px; background: var(--dg-elevated); border: 1px solid var(--dg-border); border-radius: 6px; box-shadow: 0 6px 22px rgba(0,0,0,0.45); padding: 4px; display: none; }
  .dg-ctx-item { padding: 6px 10px; border-radius: 4px; cursor: pointer; font-size: 12px; display: flex; justify-content: space-between; }
  .dg-ctx-item:hover { background: var(--dg-selected); }
  .dg-ctx-sep { height: 1px; background: var(--dg-border); margin: 4px 0; }
  .dg-footer-bar { display: flex; align-items: center; justify-content: space-between; padding: 5px 12px; background: var(--dg-surface); border-top: 1px solid var(--dg-border); font-size: 11px; color: var(--dg-muted); }
  `;
document.head.appendChild(styleEl);

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="dg-shell">
    <div class="dg-toolbar">
      <span class="dg-brand">DeepGit</span>
      <span id="engineBadge" class="dg-badge">Canvas Graph · gix</span>
      <input id="focusInput" class="dg-input" style="min-width: 170px;" placeholder="Filter msg or AI ask..." />
      <button id="aiFilterBtn" class="dg-btn" title="Translate natural language to git filters via AI">AI Filter</button>
      <input id="authorInput" class="dg-input" style="width: 105px;" placeholder="Author..." />
      <input id="codeSearchInput" class="dg-input" style="width: 110px;" placeholder="Code (-S)..." />
      <select id="branchFilter" class="dg-select">
        <option value="">All Branches</option>
      </select>
      <label class="dg-check"><input id="remotesChk" type="checkbox" checked /> Remotes</label>
      <label class="dg-check"><input id="hideMergesChk" type="checkbox" /> Hide Merges</label>
      <button id="fetchBtn" class="dg-btn" title="git fetch --all --prune">Fetch</button>
      <button id="toggleCompareBtn" class="dg-btn">Compare</button>
      <button id="toggleRailBtn" class="dg-btn">Sidebar</button>
      <button id="toggleLayoutBtn" class="dg-btn">Bottom</button>
      <div class="dg-spacer"></div>
      <span id="healthBadge" class="dg-badge" title="Repository health">—</span>
      <button id="maintBtn" class="dg-btn" title="Write commit-graph & run git gc --auto">Optimize</button>
      <button id="refreshBtn" class="dg-btn dg-btn-primary">Refresh</button>
    </div>
    <div id="compareBar" class="dg-subbar" style="display: none;">
      <span style="font-weight:600;">Compare &amp; Merge-Tree Check:</span>
      <select id="cmpBase" class="dg-select"></select>
      <span>..</span>
      <select id="cmpTarget" class="dg-select"></select>
      <button id="runCompareBtn" class="dg-btn dg-btn-primary">Compare &amp; Check Conflicts</button>
      <span id="cmpSummary" class="dg-badge">Tip: Ctrl+Click any 2 commits in the graph to compare</span>
    </div>
    <div id="noticeBar" class="dg-notice" style="display: none;"></div>
    <div id="workspace" class="dg-workspace">
      <aside id="leftRail" class="dg-rail">
        <div class="dg-rail-section">
          <div class="dg-rail-title">Branches</div>
          <div id="branchesList"></div>
        </div>
        <div class="dg-rail-section">
          <div class="dg-rail-title">Worktrees</div>
          <div id="worktreesList"></div>
        </div>
        <div class="dg-rail-section">
          <div class="dg-rail-title">Stashes</div>
          <div id="stashesList"></div>
        </div>
      </aside>
      <main class="dg-main">
        <div id="canvasContainer" style="flex:1;min-height:0;position:relative;"></div>
        <div class="dg-footer-bar">
          <span id="repoStats">0 commits</span>
          <span>Right-click row for Git actions · Ctrl+Click two commits to compare</span>
          <button id="loadMoreBtn" class="dg-btn" style="padding:2px 8px;font-size:11px;">Load More (+250)</button>
        </div>
      </main>
      <aside id="inspector" class="dg-inspector">
        <div style="color: var(--dg-muted);">Select a commit node in the Canvas graph to inspect details, run Git actions, or ask AI to explain it.</div>
      </aside>
    </div>
  </div>
  <div id="ctxMenu" class="dg-ctx-menu"></div>
`;

const engineBadge = document.getElementById('engineBadge') as HTMLSpanElement;
const focusInput = document.getElementById('focusInput') as HTMLInputElement;
const aiFilterBtn = document.getElementById('aiFilterBtn') as HTMLButtonElement;
const authorInput = document.getElementById('authorInput') as HTMLInputElement;
const codeSearchInput = document.getElementById('codeSearchInput') as HTMLInputElement;
const branchFilter = document.getElementById('branchFilter') as HTMLSelectElement;
const remotesChk = document.getElementById('remotesChk') as HTMLInputElement;
const hideMergesChk = document.getElementById('hideMergesChk') as HTMLInputElement;
const fetchBtn = document.getElementById('fetchBtn') as HTMLButtonElement;
const toggleCompareBtn = document.getElementById('toggleCompareBtn') as HTMLButtonElement;
const compareBar = document.getElementById('compareBar') as HTMLDivElement;
const cmpBase = document.getElementById('cmpBase') as HTMLSelectElement;
const cmpTarget = document.getElementById('cmpTarget') as HTMLSelectElement;
const runCompareBtn = document.getElementById('runCompareBtn') as HTMLButtonElement;
const cmpSummary = document.getElementById('cmpSummary') as HTMLSpanElement;
const toggleRailBtn = document.getElementById('toggleRailBtn') as HTMLButtonElement;
const toggleLayoutBtn = document.getElementById('toggleLayoutBtn') as HTMLButtonElement;
const healthBadge = document.getElementById('healthBadge') as HTMLSpanElement;
const maintBtn = document.getElementById('maintBtn') as HTMLButtonElement;
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;
const loadMoreBtn = document.getElementById('loadMoreBtn') as HTMLButtonElement;
const noticeBar = document.getElementById('noticeBar') as HTMLDivElement;
const workspace = document.getElementById('workspace') as HTMLDivElement;
const leftRail = document.getElementById('leftRail') as HTMLElement;
const branchesList = document.getElementById('branchesList') as HTMLDivElement;
const worktreesList = document.getElementById('worktreesList') as HTMLDivElement;
const stashesList = document.getElementById('stashesList') as HTMLDivElement;
const repoStats = document.getElementById('repoStats') as HTMLSpanElement;
const inspector = document.getElementById('inspector') as HTMLElement;
const ctxMenu = document.getElementById('ctxMenu') as HTMLDivElement;

let isPreviewMode = false;
let currentGraph: GraphPayload = SAMPLE_GRAPH;
let loadedCommitCount = 0;
let selectedDetails: CommitDetails | null = null;
let aiExplanationText = '';

const graphCanvas = new CommitGraphCanvas(
  document.getElementById('canvasContainer')!,
  (commit) => {
    aiExplanationText = '';
    if (commit.isUncommitted) {
      renderWorkingChangesInspector(currentGraph.workingChanges);
      return;
    }
    if (isPreviewMode) {
      renderInspector({
        hash: commit.hash,
        author: commit.author,
        email: commit.email,
        date: commit.relativeTime,
        subject: commit.subject,
        body: 'Sample preview commit. Open a Git repository to inspect real diffs.',
        files: [
          { path: 'rust/src/git_engine.rs', status: 'M', additions: 42, deletions: 8 },
          { path: 'src/webviews/commit-graph/graphCanvas.ts', status: 'A', additions: 190, deletions: 0 }
        ]
      });
    } else {
      vscode.postMessage({ type: 'selectCommit', hash: commit.hash });
    }
  },
  (baseCommit, targetCommit) => {
    if (isPreviewMode) return;
    vscode.postMessage({
      type: 'compareRefs',
      base: baseCommit.hash,
      target: targetCommit.hash
    });
  },
  (commit, clientX, clientY) => {
    openRowContextMenu(commit, clientX, clientY);
  }
);

document.addEventListener('click', () => {
  ctxMenu.style.display = 'none';
});

function openRowContextMenu(commit: CanvasGraphCommit, x: number, y: number): void {
  ctxMenu.innerHTML = '';
  const items: Array<{ label: string; hint?: string; sep?: boolean; run?: () => void }> = commit.isUncommitted
    ? [
        { label: 'Stash All Uncommitted Changes...', run: () => vscode.postMessage({ type: 'workingAction', op: 'stashSave' }) },
        { label: 'Clean Untracked Files...', run: () => vscode.postMessage({ type: 'workingAction', op: 'cleanUntracked' }) },
        { label: 'Discard Unstaged Changes...', run: () => vscode.postMessage({ type: 'workingAction', op: 'discardAll' }) }
      ]
    : [
        {
          label: 'Compare with Parent',
          run: () => {
            if (commit.parents[0]) {
              vscode.postMessage({ type: 'compareRefs', base: commit.parents[0], target: commit.hash });
            }
          }
        },
        { label: 'Checkout Commit', run: () => vscode.postMessage({ type: 'commitAction', op: 'checkout', hash: commit.hash }) },
        { label: 'Create Branch Here...', run: () => vscode.postMessage({ type: 'commitAction', op: 'createBranch', hash: commit.hash }) },
        { label: 'Create Tag Here...', run: () => vscode.postMessage({ type: 'commitAction', op: 'createTag', hash: commit.hash }) },
        { label: '', sep: true },
        { label: 'Merge into Current Branch', run: () => vscode.postMessage({ type: 'commitAction', op: 'merge', hash: commit.hash }) },
        { label: 'Rebase Current Branch onto Here', run: () => vscode.postMessage({ type: 'commitAction', op: 'rebase', hash: commit.hash }) },
        { label: 'Cherry-Pick Commit', run: () => vscode.postMessage({ type: 'commitAction', op: 'cherryPick', hash: commit.hash }) },
        { label: 'Revert Commit', run: () => vscode.postMessage({ type: 'commitAction', op: 'revert', hash: commit.hash }) },
        { label: 'Reset Current Branch Here...', run: () => vscode.postMessage({ type: 'commitAction', op: 'reset', hash: commit.hash }) },
        { label: '', sep: true },
        { label: 'Copy Commit Hash', hint: commit.shortHash, run: () => vscode.postMessage({ type: 'commitAction', op: 'copyHash', hash: commit.hash }) },
        { label: 'Copy Commit Message', run: () => vscode.postMessage({ type: 'commitAction', op: 'copyMessage', hash: commit.hash, text: commit.subject }) },
        { label: 'Copy Patch (.patch)', run: () => vscode.postMessage({ type: 'commitAction', op: 'copyPatch', hash: commit.hash }) },
        { label: 'AI Explain Commit', run: () => vscode.postMessage({ type: 'aiExplainCommit', hash: commit.hash }) }
      ];

  for (const entry of items) {
    if (entry.sep) {
      const sep = document.createElement('div');
      sep.className = 'dg-ctx-sep';
      ctxMenu.appendChild(sep);
      continue;
    }
    const el = document.createElement('div');
    el.className = 'dg-ctx-item';
    el.innerHTML = `<span>${escapeHtml(entry.label)}</span>${entry.hint ? `<span class="dg-mono" style="color:var(--dg-muted);font-size:10px;">${escapeHtml(entry.hint)}</span>` : ''}`;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      ctxMenu.style.display = 'none';
      if (!isPreviewMode) entry.run?.();
    });
    ctxMenu.appendChild(el);
  }

  ctxMenu.style.display = 'block';
  const maxX = window.innerWidth - 224;
  const maxY = window.innerHeight - ctxMenu.offsetHeight - 8;
  ctxMenu.style.left = `${Math.max(8, Math.min(x, maxX))}px`;
  ctxMenu.style.top = `${Math.max(8, Math.min(y, maxY))}px`;
}

function triggerLoadGraph(append = false): void {
  vscode.postMessage({
    type: 'loadGraph',
    query: focusInput.value,
    branch: branchFilter.value,
    author: authorInput.value,
    codeSearch: codeSearchInput.value,
    includeRemotes: remotesChk.checked,
    hideMerges: hideMergesChk.checked,
    skip: append ? loadedCommitCount : 0,
    append
  });
}

toggleRailBtn.addEventListener('click', () => {
  leftRail.classList.toggle('collapsed');
  graphCanvas.render();
});

toggleLayoutBtn.addEventListener('click', () => {
  const bottom = workspace.classList.toggle('layout-bottom');
  toggleLayoutBtn.textContent = bottom ? 'Right' : 'Bottom';
  graphCanvas.render();
});

fetchBtn.addEventListener('click', () => vscode.postMessage({ type: 'fetchRemotes' }));
toggleCompareBtn.addEventListener('click', () => {
  compareBar.style.display = compareBar.style.display === 'none' ? 'flex' : 'none';
});
runCompareBtn.addEventListener('click', () => {
  if (!cmpBase.value || !cmpTarget.value) return;
  vscode.postMessage({ type: 'compareRefs', base: cmpBase.value, target: cmpTarget.value });
});
maintBtn.addEventListener('click', () => vscode.postMessage({ type: 'runMaintenance' }));
aiFilterBtn.addEventListener('click', () => {
  if (focusInput.value.trim()) {
    vscode.postMessage({ type: 'aiNlFilter', nlPrompt: focusInput.value.trim() });
  }
});
loadMoreBtn.addEventListener('click', () => triggerLoadGraph(true));

let filterTimer: number | undefined;
for (const inputEl of [focusInput, authorInput, codeSearchInput]) {
  inputEl.addEventListener('input', () => {
    window.clearTimeout(filterTimer);
    filterTimer = window.setTimeout(() => triggerLoadGraph(false), 200);
  });
}

branchFilter.addEventListener('change', () => triggerLoadGraph(false));
remotesChk.addEventListener('change', () => triggerLoadGraph(false));
hideMergesChk.addEventListener('change', () => triggerLoadGraph(false));
refreshBtn.addEventListener('click', () => triggerLoadGraph(false));

window.addEventListener('message', (event) => {
  const msg = event.data as {
    type: string;
    payload?: GraphPayload | null;
    append?: boolean;
    notice?: string;
    details?: CommitDetails;
    health?: RepoHealth;
    compare?: ComparePayload;
    mergeCheck?: MergeCheckPayload;
    hash?: string;
    text?: string;
    filters?: { query?: string; author?: string; codeSearch?: string; branch?: string };
  };

  if (msg.type === 'graphData') {
    if (msg.payload) {
      isPreviewMode = false;
      noticeBar.style.display = 'none';
      if (msg.append) {
        const existingCommits = currentGraph.commits.filter((c) => !c.isUncommitted);
        const mergedCommits = [...existingCommits, ...msg.payload.commits];
        const rowOffset = existingCommits.length;
        const shiftedEdges = msg.payload.edges.map((e) => ({
          ...e,
          fromRow: e.fromRow + rowOffset,
          toRow: e.toRow + rowOffset
        }));
        applyGraph({
          ...msg.payload,
          commits: mergedCommits,
          edges: [...currentGraph.edges, ...shiftedEdges]
        });
      } else {
        applyGraph(msg.payload);
      }
    } else {
      isPreviewMode = true;
      noticeBar.style.display = 'block';
      noticeBar.textContent = msg.notice ?? 'Showing interactive layout preview.';
      applyGraph(SAMPLE_GRAPH);
    }
  } else if (msg.type === 'commitDetails' && msg.details) {
    renderInspector(msg.details);
  } else if (msg.type === 'repoHealth' && msg.health) {
    healthBadge.textContent = msg.health.hasCommitGraph
      ? `Healthy · ${msg.health.looseObjects} loose`
      : `Needs index · ${msg.health.looseObjects} loose`;
    healthBadge.title = msg.health.recommendation;
  } else if (msg.type === 'compareResult' && msg.compare && msg.mergeCheck) {
    cmpSummary.textContent = `${msg.compare.ahead} ahead / ${msg.compare.behind} behind · ${msg.compare.files.length} files · ${msg.mergeCheck.summary}`;
    renderCompareInspector(msg.compare, msg.mergeCheck);
  } else if (msg.type === 'aiExplanation' && msg.text && selectedDetails && msg.hash === selectedDetails.hash) {
    aiExplanationText = msg.text;
    renderInspector(selectedDetails);
  } else if (msg.type === 'focusCommit' && msg.hash) {
    graphCanvas.selectHash(msg.hash);
  } else if (msg.type === 'applyFilters' && msg.filters) {
    focusInput.value = msg.filters.query ?? '';
    authorInput.value = msg.filters.author ?? '';
    codeSearchInput.value = msg.filters.codeSearch ?? '';
    if (msg.filters.branch) branchFilter.value = msg.filters.branch;
    triggerLoadGraph(false);
  }
});

function applyGraph(data: GraphPayload): void {
  loadedCommitCount = data.commits.length;
  const hasUncommitted = Boolean(data.workingChanges && data.workingChanges.totalCount > 0);

  let commitsWithWorking = data.commits;
  let edgesWithWorking = data.edges;

  if (hasUncommitted && data.workingChanges) {
    const wc = data.workingChanges;
    const headIdx = data.commits.findIndex((c) => c.isHead);
    const uncommittedRow: CanvasGraphCommit = {
      hash: 'UNCOMMITTED',
      shortHash: 'WIP',
      parents: headIdx >= 0 ? [data.commits[headIdx].hash] : [],
      author: 'Working Tree',
      email: '',
      timestamp: Date.now(),
      relativeTime: `${wc.stagedCount}S / ${wc.unstagedCount}M / ${wc.untrackedCount}U`,
      subject: `Uncommitted Changes (${wc.totalCount} file${wc.totalCount === 1 ? '' : 's'})`,
      refs: ['WIP'],
      lane: 0,
      colorIndex: 4,
      isHead: false,
      isUncommitted: true
    };
    commitsWithWorking = [uncommittedRow, ...data.commits];
    edgesWithWorking = data.edges.map((e) => ({
      ...e,
      fromRow: e.fromRow + 1,
      toRow: e.toRow + 1
    }));
    if (headIdx >= 0) {
      edgesWithWorking.unshift({
        fromRow: 0,
        fromLane: 0,
        toRow: headIdx + 1,
        toLane: data.commits[headIdx].lane,
        colorIndex: 4
      });
    }
  }

  currentGraph = { ...data, commits: commitsWithWorking, edges: edgesWithWorking };
  engineBadge.textContent = `Canvas · ${data.engineBackend ?? 'rust-core'}`;
  repoStats.textContent = `${data.commits.length} commits · ${data.branches.length} branches`;

  const prevSelected = branchFilter.value;
  const localBranches = data.branches.filter((br) => !br.isRemote);
  branchFilter.innerHTML = '<option value="">All Branches</option>';
  cmpBase.innerHTML = '';
  cmpTarget.innerHTML = '';

  for (const b of localBranches) {
    const opt = document.createElement('option');
    opt.value = b.name;
    opt.textContent = b.isCurrent ? `★ ${b.name}` : b.name;
    branchFilter.appendChild(opt);

    const o1 = document.createElement('option');
    o1.value = b.name;
    o1.textContent = b.name;
    cmpBase.appendChild(o1);

    const o2 = document.createElement('option');
    o2.value = b.name;
    o2.textContent = b.name;
    cmpTarget.appendChild(o2);
  }
  branchFilter.value = prevSelected;
  if (localBranches.length >= 2) {
    cmpBase.selectedIndex = 0;
    cmpTarget.selectedIndex = 1;
  }

  branchesList.innerHTML = '';
  for (const b of data.branches.slice(0, 40)) {
    const item = document.createElement('div');
    item.className = `dg-rail-item${b.isCurrent ? ' active' : ''}`;
    item.innerHTML = `<span>${escapeHtml(b.name)}</span><span class="dg-mono" style="color:var(--dg-muted);font-size:10px;">${escapeHtml(b.target)}</span>`;
    item.addEventListener('click', () => {
      const targetCommit = currentGraph.commits.find(
        (c) => c.shortHash === b.target || c.refs.some((r) => r.includes(b.name))
      );
      if (targetCommit) graphCanvas.selectHash(targetCommit.hash);
    });
    branchesList.appendChild(item);
  }

  worktreesList.innerHTML =
    data.worktrees.length === 0
      ? '<div style="color:var(--dg-muted);padding:4px;">None</div>'
      : data.worktrees
          .map(
            (w) =>
              `<div class="dg-rail-item" title="${escapeHtml(w.path)}"><span>${escapeHtml(w.branch || w.path)}</span><span class="dg-mono" style="color:var(--dg-muted);font-size:10px;">${escapeHtml(w.head)}</span></div>`
          )
          .join('');

  stashesList.innerHTML = '';
  if (data.stashes.length === 0) {
    stashesList.innerHTML = '<div style="color:var(--dg-muted);padding:4px;">None</div>';
  } else {
    for (const s of data.stashes) {
      const row = document.createElement('div');
      row.className = 'dg-rail-item';
      row.style.gap = '4px';
      row.title = s.message;
      row.innerHTML = `
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(s.selector)}: ${escapeHtml(s.message)}</span>
        <button class="dg-btn stash-act" data-op="apply" style="padding:1px 4px;font-size:10px;">Apply</button>
        <button class="dg-btn stash-act" data-op="pop" style="padding:1px 4px;font-size:10px;">Pop</button>
        <button class="dg-btn stash-act" data-op="drop" style="padding:1px 4px;font-size:10px;">×</button>
      `;
      row.querySelectorAll<HTMLButtonElement>('.stash-act').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!isPreviewMode) {
            vscode.postMessage({ type: 'stashAction', op: btn.dataset.op, selector: s.selector });
          }
        });
      });
      stashesList.appendChild(row);
    }
  }

  graphCanvas.setData(commitsWithWorking, edgesWithWorking, data.maxLanes);
}

function renderWorkingChangesInspector(wc?: WorkingChanges): void {
  if (!wc) return;
  const filesHtml = wc.files
    .map(
      (f) => `
      <div class="dg-file-row" data-file="${escapeHtml(f.path)}">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          <strong style="margin-right:6px;color:#dcdcaa;">${escapeHtml(f.status || 'M')}</strong>${escapeHtml(f.path)}
        </span>
      </div>`
    )
    .join('');

  inspector.innerHTML = `
    <div style="font-weight:700;font-size:13px;margin-bottom:6px;color:#dcdcaa;">Uncommitted Changes (${wc.totalCount})</div>
    <div style="color:var(--dg-muted);margin-bottom:8px;">Staged: ${wc.stagedCount} · Modified: ${wc.unstagedCount} · Untracked: ${wc.untrackedCount}</div>
    <div class="dg-actions-grid">
      <button class="dg-btn dg-btn-primary" id="wcStashBtn">Stash Changes</button>
      <button class="dg-btn" id="wcCleanBtn">Clean Untracked</button>
      <button class="dg-btn" id="wcDiscardBtn">Discard Unstaged</button>
    </div>
    <div class="dg-rail-title" style="margin-left:0;">Changed Working Files</div>
    <div>${filesHtml || '<div style="color:var(--dg-muted);">Working tree clean</div>'}</div>
  `;

  document.getElementById('wcStashBtn')?.addEventListener('click', () => {
    if (!isPreviewMode) vscode.postMessage({ type: 'workingAction', op: 'stashSave' });
  });
  document.getElementById('wcCleanBtn')?.addEventListener('click', () => {
    if (!isPreviewMode) vscode.postMessage({ type: 'workingAction', op: 'cleanUntracked' });
  });
  document.getElementById('wcDiscardBtn')?.addEventListener('click', () => {
    if (!isPreviewMode) vscode.postMessage({ type: 'workingAction', op: 'discardAll' });
  });
  inspector.querySelectorAll<HTMLElement>('.dg-file-row').forEach((el) => {
    el.addEventListener('click', () => {
      if (!isPreviewMode && el.dataset.file) {
        vscode.postMessage({ type: 'openWorkingFileDiff', filePath: el.dataset.file });
      }
    });
  });
}

function renderInspector(details: CommitDetails): void {
  selectedDetails = details;
  const filesHtml = details.files
    .map(
      (f) => `
      <div class="dg-file-row" data-file="${escapeHtml(f.path)}">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          <strong style="margin-right:6px;">${escapeHtml(f.status)}</strong>${escapeHtml(f.path)}
        </span>
        <span class="dg-mono" style="font-size:11px;flex-shrink:0;">
          <span style="color:#4ec9b0;">+${f.additions}</span>
          <span style="color:#f48771;margin-left:4px;">-${f.deletions}</span>
        </span>
      </div>`
    )
    .join('');

  inspector.innerHTML = `
    <div style="font-weight:700;font-size:13px;margin-bottom:6px;">${escapeHtml(details.subject)}</div>
    <div style="color:var(--dg-muted);margin-bottom:8px;line-height:1.5;">
      <div><strong>${escapeHtml(details.author)}</strong> &lt;${escapeHtml(details.email)}&gt;</div>
      <div class="dg-mono" style="font-size:11px;">${escapeHtml(details.hash.slice(0, 12))} · ${escapeHtml(details.date)}</div>
    </div>
    <div class="dg-actions-grid">
      <button class="dg-btn" data-op="checkout">Checkout</button>
      <button class="dg-btn" data-op="createBranch">Branch</button>
      <button class="dg-btn" data-op="createTag">Tag</button>
      <button class="dg-btn" data-op="merge">Merge</button>
      <button class="dg-btn" data-op="rebase">Rebase</button>
      <button class="dg-btn" data-op="cherryPick">Cherry-Pick</button>
      <button class="dg-btn" data-op="revert">Revert</button>
      <button class="dg-btn" data-op="reset">Reset</button>
      <button class="dg-btn" data-op="copyPatch">Copy Patch</button>
      <button class="dg-btn dg-btn-primary" id="aiExplainBtn">AI Explain</button>
    </div>
    ${aiExplanationText ? `<div class="dg-ai-box"><strong>AI Commit Explanation</strong>\n${escapeHtml(aiExplanationText)}</div>` : ''}
    ${details.body ? `<pre style="white-space:pre-wrap;background:var(--dg-bg);padding:8px;border-radius:4px;border:1px solid var(--dg-border);margin:0 0 12px;">${escapeHtml(details.body)}</pre>` : ''}
    <div class="dg-rail-title" style="margin-left:0;">Changed Files (${details.files.length})</div>
    <div>${filesHtml || '<div style="color:var(--dg-muted);">No file changes</div>'}</div>
  `;

  inspector.querySelectorAll<HTMLButtonElement>('button[data-op]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isPreviewMode) return;
      vscode.postMessage({ type: 'commitAction', op: btn.dataset.op, hash: details.hash });
    });
  });

  document.getElementById('aiExplainBtn')?.addEventListener('click', () => {
    if (isPreviewMode) return;
    vscode.postMessage({ type: 'aiExplainCommit', hash: details.hash });
  });

  inspector.querySelectorAll<HTMLElement>('.dg-file-row').forEach((el) => {
    el.addEventListener('click', () => {
      const filePath = el.dataset.file;
      if (filePath && !isPreviewMode) {
        vscode.postMessage({ type: 'openFileDiff', hash: details.hash, filePath });
      }
    });
  });
}

function renderCompareInspector(cmp: ComparePayload, mergeCheck: MergeCheckPayload): void {
  const conflictsHtml = mergeCheck.hasConflicts
    ? `<div class="dg-ai-box" style="border-color:#f48771;background:rgba(244,135,113,0.12);">
        <strong>Merge-Tree Dry Run: Conflicts Detected</strong>\n${escapeHtml(mergeCheck.summary)}\n${mergeCheck.conflictingFiles.map((f) => `• ${escapeHtml(f)}`).join('\n')}
       </div>`
    : `<div class="dg-ai-box" style="border-color:#4ec9b0;background:rgba(78,201,176,0.12);">
        <strong>Merge-Tree Dry Run: Clean</strong>\n${escapeHtml(mergeCheck.summary)}
       </div>`;

  const filesHtml = cmp.files
    .map(
      (f) => `
      <div class="dg-file-row cmp-file-row" data-file="${escapeHtml(f.path)}">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>${escapeHtml(f.status)}</strong> ${escapeHtml(f.path)}</span>
        <span class="dg-mono" style="font-size:11px;"><span style="color:#4ec9b0;">+${f.additions}</span> <span style="color:#f48771;">-${f.deletions}</span></span>
      </div>`
    )
    .join('');

  inspector.innerHTML = `
    <div style="font-weight:700;font-size:13px;margin-bottom:6px;">${escapeHtml(cmp.base.slice(0, 12))} .. ${escapeHtml(cmp.target.slice(0, 12))}</div>
    <div style="color:var(--dg-muted);margin-bottom:10px;">${cmp.ahead} ahead · ${cmp.behind} behind</div>
    ${conflictsHtml}
    <div class="dg-rail-title" style="margin-left:0;">Diff Files (${cmp.files.length}) — Click to Diff</div>
    <div>${filesHtml || '<div style="color:var(--dg-muted);">No differences</div>'}</div>
  `;

  inspector.querySelectorAll<HTMLElement>('.cmp-file-row').forEach((el) => {
    el.addEventListener('click', () => {
      if (!isPreviewMode && el.dataset.file) {
        vscode.postMessage({
          type: 'openCompareFileDiff',
          base: cmp.base,
          target: cmp.target,
          filePath: el.dataset.file
        });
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
