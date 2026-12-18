import themeCss from '../shared/vscodeTheme.css';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
};

interface ChangedFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

interface SymbolHit {
  hash: string;
  shortHash: string;
  author: string;
  relativeTime: string;
  subject: string;
  files: ChangedFile[];
}

interface DepNode {
  id: string;
  label: string;
  group: string;
  churnCount: number;
  inDegree: number;
  outDegree: number;
}

interface DepEdge {
  from: string;
  to: string;
}

interface DepGraphPayload {
  nodes: DepNode[];
  edges: DepEdge[];
  totalFiles: number;
}

interface LayoutNode extends DepNode {
  x: number;
  y: number;
  radius: number;
}

const SAMPLE_GRAPH: DepGraphPayload = {
  totalFiles: 6,
  nodes: [
    { id: 'src/extension.ts', label: 'extension.ts', group: 'src', churnCount: 18, inDegree: 0, outDegree: 4 },
    { id: 'src/core/rustClient.ts', label: 'rustClient.ts', group: 'src', churnCount: 14, inDegree: 3, outDegree: 0 },
    { id: 'src/views/commitGraphPanel.ts', label: 'commitGraphPanel.ts', group: 'src', churnCount: 11, inDegree: 1, outDegree: 1 },
    { id: 'src/views/blameDecorations.ts', label: 'blameDecorations.ts', group: 'src', churnCount: 9, inDegree: 1, outDegree: 1 },
    { id: 'rust/src/main.rs', label: 'main.rs', group: 'rust', churnCount: 12, inDegree: 0, outDegree: 2 },
    { id: 'rust/src/git_engine.rs', label: 'git_engine.rs', group: 'rust', churnCount: 22, inDegree: 1, outDegree: 1 }
  ],
  edges: [
    { from: 'src/extension.ts', to: 'src/core/rustClient.ts' },
    { from: 'src/extension.ts', to: 'src/views/commitGraphPanel.ts' },
    { from: 'src/extension.ts', to: 'src/views/blameDecorations.ts' },
    { from: 'src/views/commitGraphPanel.ts', to: 'src/core/rustClient.ts' },
    { from: 'src/views/blameDecorations.ts', to: 'src/core/rustClient.ts' },
    { from: 'rust/src/main.rs', to: 'rust/src/git_engine.rs' }
  ]
};

const vscode = acquireVsCodeApi();

const styleEl = document.createElement('style');
styleEl.textContent =
  themeCss +
  `
  .sg-tabs { display: flex; gap: 4px; }
  .sg-tab { padding: 4px 10px; border-radius: 4px; border: 1px solid var(--dg-border); background: var(--dg-elevated); color: var(--dg-muted); cursor: pointer; font-size: 12px; }
  .sg-tab.active { background: var(--dg-accent); color: var(--dg-accent-fg); border-color: transparent; }
  .sg-canvas-wrap { flex: 1; position: relative; min-width: 0; min-height: 0; overflow: hidden; background: var(--dg-bg); }
  .sg-sym-list { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .sg-hit { border: 1px solid var(--dg-border); border-radius: 6px; padding: 10px; background: var(--dg-surface); }
  `;
document.head.appendChild(styleEl);

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="dg-shell">
    <div class="dg-toolbar">
      <span class="dg-brand">DeepGit</span>
      <div class="sg-tabs">
        <button id="tabGraph" class="sg-tab active">Dependency Graph (Canvas)</button>
        <button id="tabSymbol" class="sg-tab">Symbol History (-S)</button>
      </div>
      <input id="filterInput" class="dg-input" style="min-width:220px;" placeholder="Filter modules or search symbol..." />
      <button id="searchBtn" class="dg-btn dg-btn-primary">Run</button>
      <div class="dg-spacer"></div>
      <span id="statsBadge" class="dg-badge">0 modules</span>
      <button id="resetZoomBtn" class="dg-btn">Reset View</button>
    </div>
    <div id="noticeBar" class="dg-notice" style="display:none;"></div>
    <div id="graphView" class="dg-workspace">
      <div class="sg-canvas-wrap">
        <canvas id="depCanvas" style="width:100%;height:100%;display:block;cursor:grab;"></canvas>
      </div>
      <aside id="depInspector" class="dg-inspector">
        <div style="color:var(--dg-muted);">Click any module node to inspect its Git commit churn, dependents, and outgoing imports. Scroll to zoom, drag to pan.</div>
      </aside>
    </div>
    <div id="symbolView" class="dg-workspace" style="display:none;">
      <div id="symResults" class="sg-sym-list">
        <div style="color:var(--dg-muted);">Enter a function, class, or symbol name above and click <strong>Run</strong> to trace every commit across the workspace.</div>
      </div>
    </div>
  </div>
`;

const tabGraph = document.getElementById('tabGraph') as HTMLButtonElement;
const tabSymbol = document.getElementById('tabSymbol') as HTMLButtonElement;
const filterInput = document.getElementById('filterInput') as HTMLInputElement;
const searchBtn = document.getElementById('searchBtn') as HTMLButtonElement;
const resetZoomBtn = document.getElementById('resetZoomBtn') as HTMLButtonElement;
const statsBadge = document.getElementById('statsBadge') as HTMLSpanElement;
const noticeBar = document.getElementById('noticeBar') as HTMLDivElement;
const graphView = document.getElementById('graphView') as HTMLDivElement;
const symbolView = document.getElementById('symbolView') as HTMLDivElement;
const depCanvas = document.getElementById('depCanvas') as HTMLCanvasElement;
const depInspector = document.getElementById('depInspector') as HTMLElement;
const symResults = document.getElementById('symResults') as HTMLDivElement;

let activeTab: 'graph' | 'symbol' = 'graph';
let isPreview = false;
let graphData: DepGraphPayload = SAMPLE_GRAPH;
let layoutNodes: LayoutNode[] = [];
let selectedNodeId: string | null = null;
let hoveredNodeId: string | null = null;

let panX = 0;
let panY = 0;
let zoom = 1;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;

function switchTab(next: 'graph' | 'symbol'): void {
  activeTab = next;
  tabGraph.classList.toggle('active', next === 'graph');
  tabSymbol.classList.toggle('active', next === 'symbol');
  graphView.style.display = next === 'graph' ? 'flex' : 'none';
  symbolView.style.display = next === 'symbol' ? 'flex' : 'none';
  resetZoomBtn.style.display = next === 'graph' ? '' : 'none';
  if (next === 'graph') renderDepCanvas();
}

tabGraph.addEventListener('click', () => switchTab('graph'));
tabSymbol.addEventListener('click', () => switchTab('symbol'));

resetZoomBtn.addEventListener('click', () => {
  panX = 0;
  panY = 0;
  zoom = 1;
  renderDepCanvas();
});

function runQuery(): void {
  const q = filterInput.value.trim();
  if (activeTab === 'graph') {
    computeLayout();
    renderDepCanvas();
  } else if (q) {
    vscode.postMessage({ type: 'searchSymbol', symbol: q });
  }
}

searchBtn.addEventListener('click', runQuery);
filterInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runQuery();
});
filterInput.addEventListener('input', () => {
  if (activeTab === 'graph') {
    computeLayout();
    renderDepCanvas();
  }
});

depCanvas.addEventListener('mousedown', (e) => {
  const hit = hitTest(e.offsetX, e.offsetY);
  if (hit) {
    selectedNodeId = hit.id;
    renderDepCanvas();
    renderNodeInspector(hit);
    return;
  }
  isDragging = true;
  dragStartX = e.clientX - panX;
  dragStartY = e.clientY - panY;
  depCanvas.style.cursor = 'grabbing';
});

window.addEventListener('mouseup', () => {
  isDragging = false;
  depCanvas.style.cursor = 'grab';
});

depCanvas.addEventListener('mousemove', (e) => {
  if (isDragging) {
    panX = e.clientX - dragStartX;
    panY = e.clientY - dragStartY;
    renderDepCanvas();
    return;
  }
  const hit = hitTest(e.offsetX, e.offsetY);
  const nextHover = hit ? hit.id : null;
  if (nextHover !== hoveredNodeId) {
    hoveredNodeId = nextHover;
    depCanvas.style.cursor = hit ? 'pointer' : 'grab';
    renderDepCanvas();
  }
});

depCanvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    zoom = Math.max(0.35, Math.min(2.6, zoom * factor));
    renderDepCanvas();
  },
  { passive: false }
);

new ResizeObserver(() => {
  computeLayout();
  renderDepCanvas();
}).observe(depCanvas.parentElement!);

window.addEventListener('message', (event) => {
  const msg = event.data as {
    type: string;
    graph?: DepGraphPayload | null;
    notice?: string;
    symbol?: string;
    hits?: SymbolHit[];
  };

  if (msg.type === 'depGraphData') {
    if (msg.graph && msg.graph.nodes.length > 0) {
      isPreview = false;
      noticeBar.style.display = 'none';
      graphData = msg.graph;
    } else {
      isPreview = true;
      noticeBar.style.display = 'block';
      noticeBar.textContent = msg.notice ?? 'Showing interactive Dependency Graph layout preview.';
      graphData = SAMPLE_GRAPH;
    }
    statsBadge.textContent = `${graphData.nodes.length} modules · ${graphData.edges.length} edges`;
    computeLayout();
    renderDepCanvas();
  } else if (msg.type === 'symbolHistoryData') {
    switchTab('symbol');
    if (msg.symbol) filterInput.value = msg.symbol;
    renderSymbolHits(msg.symbol ?? '', msg.hits ?? []);
  }
});

function computeLayout(): void {
  const q = filterInput.value.trim().toLowerCase();
  const visible = graphData.nodes.filter(
    (n) => !q || n.id.toLowerCase().includes(q) || n.group.toLowerCase().includes(q)
  );

  const w = depCanvas.parentElement?.clientWidth || 720;
  const h = depCanvas.parentElement?.clientHeight || 480;
  const cx = w / 2;
  const cy = h / 2;

  const groups = Array.from(new Set(visible.map((n) => n.group)));
  const groupRadius = Math.min(w, h) * 0.28;

  const byGroup = new Map<string, DepNode[]>();
  for (const n of visible) {
    const arr = byGroup.get(n.group) ?? [];
    arr.push(n);
    byGroup.set(n.group, arr);
  }

  layoutNodes = [];
  groups.forEach((grp, gIdx) => {
    const angleG = (gIdx / Math.max(1, groups.length)) * Math.PI * 2 - Math.PI / 2;
    const gCenterX = groups.length === 1 ? cx : cx + Math.cos(angleG) * groupRadius;
    const gCenterY = groups.length === 1 ? cy : cy + Math.sin(angleG) * groupRadius;
    const items = byGroup.get(grp) ?? [];
    const localR = Math.min(130, Math.max(46, items.length * 14));

    items.forEach((n, idx) => {
      const a = (idx / Math.max(1, items.length)) * Math.PI * 2;
      const r = items.length === 1 ? 0 : localR;
      layoutNodes.push({
        ...n,
        x: gCenterX + Math.cos(a) * r,
        y: gCenterY + Math.sin(a) * r,
        radius: Math.min(18, 7 + Math.sqrt(n.churnCount + n.inDegree + n.outDegree) * 1.5)
      });
    });
  });
}

function hitTest(px: number, py: number): LayoutNode | undefined {
  const wx = (px - panX) / zoom;
  const wy = (py - panY) / zoom;
  return layoutNodes.find((n) => Math.hypot(wx - n.x, wy - n.y) <= n.radius + 5);
}

function nodeColor(churn: number): string {
  if (churn >= 15) return '#f48771'; // hotspot
  if (churn >= 7) return '#dcdcaa'; // warm
  if (churn >= 2) return '#4ec9b0'; // active
  return '#4fc1ff'; // stable
}

function renderDepCanvas(): void {
  if (activeTab !== 'graph') return;
  const parent = depCanvas.parentElement!;
  const dpr = window.devicePixelRatio || 1;
  const w = parent.clientWidth;
  const h = parent.clientHeight;
  depCanvas.width = Math.max(1, Math.floor(w * dpr));
  depCanvas.height = Math.max(1, Math.floor(h * dpr));
  const ctx = depCanvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  ctx.translate(panX, panY);
  ctx.scale(zoom, zoom);

  const byId = new Map(layoutNodes.map((n) => [n.id, n]));
  const focusId = hoveredNodeId ?? selectedNodeId;

  for (const edge of graphData.edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;

    const highlighted = focusId && (edge.from === focusId || edge.to === focusId);
    ctx.strokeStyle = highlighted ? '#4fc1ff' : 'rgba(148,163,184,0.22)';
    ctx.lineWidth = highlighted ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    if (highlighted) {
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const ax = b.x - Math.cos(ang) * (b.radius + 4);
      const ay = b.y - Math.sin(ang) * (b.radius + 4);
      ctx.fillStyle = '#4fc1ff';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax - 7 * Math.cos(ang - 0.4), ay - 7 * Math.sin(ang - 0.4));
      ctx.lineTo(ax - 7 * Math.cos(ang + 0.4), ay - 7 * Math.sin(ang + 0.4));
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = '500 10.5px var(--dg-font)';

  for (const n of layoutNodes) {
    const color = nodeColor(n.churnCount);
    const isSel = n.id === selectedNodeId || n.id === hoveredNodeId;

    ctx.beginPath();
    ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = isSel ? 2.5 : 1.5;
    ctx.strokeStyle = isSel ? '#ffffff' : '#1e1e1e';
    ctx.stroke();

    ctx.fillStyle = isSel ? '#ffffff' : '#cccccc';
    ctx.fillText(n.label, n.x, n.y + n.radius + 4);
  }

  ctx.restore();
}

function renderNodeInspector(node: LayoutNode): void {
  const incoming = graphData.edges.filter((e) => e.to === node.id).map((e) => e.from);
  const outgoing = graphData.edges.filter((e) => e.from === node.id).map((e) => e.to);

  depInspector.innerHTML = `
    <div style="font-weight:700;font-size:13px;margin-bottom:4px;">${escapeHtml(node.label)}</div>
    <div class="dg-mono" style="color:var(--dg-muted);font-size:11px;margin-bottom:10px;">${escapeHtml(node.id)}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
      <span class="dg-badge">Churn: ${node.churnCount} commits</span>
      <span class="dg-badge">Dependents: ${incoming.length}</span>
      <span class="dg-badge">Imports: ${outgoing.length}</span>
    </div>
    <div style="display:flex;gap:6px;margin-bottom:14px;">
      <button id="openModBtn" class="dg-btn dg-btn-primary">Open File</button>
      <button id="histModBtn" class="dg-btn">Visual File History</button>
    </div>
    <div class="dg-rail-title" style="margin-left:0;">Imported By (${incoming.length})</div>
    <div style="margin-bottom:12px;">${incoming.map((p) => `<div class="dg-file-row dg-mono" style="font-size:11px;">${escapeHtml(p)}</div>`).join('') || '<div style="color:var(--dg-muted);">None</div>'}</div>
    <div class="dg-rail-title" style="margin-left:0;">Imports (${outgoing.length})</div>
    <div>${outgoing.map((p) => `<div class="dg-file-row dg-mono" style="font-size:11px;">${escapeHtml(p)}</div>`).join('') || '<div style="color:var(--dg-muted);">None</div>'}</div>
  `;

  document.getElementById('openModBtn')?.addEventListener('click', () => {
    if (!isPreview) vscode.postMessage({ type: 'openFile', filePath: node.id });
  });
  document.getElementById('histModBtn')?.addEventListener('click', () => {
    if (!isPreview) vscode.postMessage({ type: 'openFileHistory', filePath: node.id });
  });
}

function renderSymbolHits(symbol: string, hits: SymbolHit[]): void {
  statsBadge.textContent = `${hits.length} commits for "${symbol}"`;
  if (hits.length === 0) {
    symResults.innerHTML = `<div style="color:var(--dg-muted);">No commits matched symbol <code>${escapeHtml(symbol)}</code>.</div>`;
    return;
  }

  symResults.innerHTML = hits
    .map(
      (h) => `
      <div class="sg-hit">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
          <span class="dg-mono" style="color:#4fc1ff;">${escapeHtml(h.shortHash)}</span>
          <strong style="flex:1;">${escapeHtml(h.subject)}</strong>
          <span style="color:var(--dg-muted);font-size:11px;">${escapeHtml(h.author)} · ${escapeHtml(h.relativeTime)}</span>
        </div>
        ${h.files
          .map(
            (f) => `
          <div class="dg-file-row sym-diff" data-hash="${escapeHtml(h.hash)}" data-file="${escapeHtml(f.path)}">
            <span class="dg-mono" style="font-size:11px;">${escapeHtml(f.path)}</span>
            <span class="dg-mono" style="font-size:11px;"><span style="color:#4ec9b0;">+${f.additions}</span> <span style="color:#f48771;">-${f.deletions}</span></span>
          </div>`
          )
          .join('')}
      </div>`
    )
    .join('');

  symResults.querySelectorAll<HTMLElement>('.sym-diff').forEach((el) => {
    el.addEventListener('click', () => {
      if (el.dataset.hash && el.dataset.file) {
        vscode.postMessage({
          type: 'openCommitFileDiff',
          hash: el.dataset.hash,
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
