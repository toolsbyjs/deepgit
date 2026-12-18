import themeCss from '../shared/vscodeTheme.css';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
};

interface FileHistoryPoint {
  hash: string;
  shortHash: string;
  author: string;
  timestamp: number;
  relativeTime: string;
  subject: string;
  additions: number;
  deletions: number;
}

interface LineHistoryPoint {
  hash: string;
  shortHash: string;
  author: string;
  relativeTime: string;
  subject: string;
  patchSnippet: string;
}

const vscode = acquireVsCodeApi();

const styleEl = document.createElement('style');
styleEl.textContent =
  themeCss +
  `
  .fh-wrap { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .fh-canvas-box { height: 210px; border-bottom: 1px solid var(--dg-border); background: var(--dg-bg); position: relative; }
  .fh-list { flex: 1; overflow-y: auto; padding: 8px 12px; }
  .fh-row { display: flex; align-items: center; gap: 10px; padding: 7px 8px; border-radius: 4px; border-bottom: 1px solid var(--dg-border); }
  .fh-row:hover { background: var(--dg-hover); }
  .fh-line-card { border: 1px solid var(--dg-border); border-radius: 6px; padding: 10px; margin-bottom: 10px; background: var(--dg-surface); }
  .fh-patch { margin: 8px 0 0; padding: 8px; background: var(--dg-bg); border-radius: 4px; overflow-x: auto; font-size: 11px; line-height: 1.45; }
  `;
document.head.appendChild(styleEl);

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="dg-shell">
    <div class="dg-toolbar">
      <span class="dg-brand">DeepGit</span>
      <span id="modeBadge" class="dg-badge">File History · Canvas</span>
      <span id="fileBadge" class="dg-badge">Loading...</span>
      <input id="authorFilter" class="dg-input" style="width: 150px;" placeholder="Filter author..." />
      <input id="msgFilter" class="dg-input" style="width: 180px;" placeholder="Filter subject..." />
      <div class="dg-spacer"></div>
      <button id="refreshBtn" class="dg-btn dg-btn-primary">Refresh</button>
    </div>
    <div class="fh-wrap">
      <div id="canvasBox" class="fh-canvas-box"><canvas id="churnCanvas" style="width:100%;height:100%;display:block;"></canvas></div>
      <div id="historyList" class="fh-list"></div>
    </div>
  </div>
`;

const modeBadge = document.getElementById('modeBadge') as HTMLSpanElement;
const fileBadge = document.getElementById('fileBadge') as HTMLSpanElement;
const authorFilter = document.getElementById('authorFilter') as HTMLInputElement;
const msgFilter = document.getElementById('msgFilter') as HTMLInputElement;
const canvasBox = document.getElementById('canvasBox') as HTMLDivElement;
const canvas = document.getElementById('churnCanvas') as HTMLCanvasElement;
const historyList = document.getElementById('historyList') as HTMLDivElement;
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;

let currentKind: 'file' | 'folder' | 'line' = 'file';
let currentPoints: FileHistoryPoint[] = [];
let currentLinePoints: LineHistoryPoint[] = [];

refreshBtn.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
authorFilter.addEventListener('input', () => renderCurrent());
msgFilter.addEventListener('input', () => renderCurrent());
new ResizeObserver(() => drawChart()).observe(canvasBox);

window.addEventListener('message', (event) => {
  const msg = event.data as {
    type: string;
    kind?: 'file' | 'folder';
    filePath?: string;
    points?: FileHistoryPoint[];
    linePoints?: LineHistoryPoint[];
    error?: string;
  };

  if (msg.type === 'historyData') {
    currentKind = msg.kind ?? 'file';
    currentPoints = msg.points ?? [];
    currentLinePoints = [];
    canvasBox.style.display = 'block';
    modeBadge.textContent =
      currentKind === 'folder' ? 'Folder History · Canvas' : 'File History · Canvas';
    fileBadge.textContent = `${msg.filePath ?? ''} (${currentPoints.length} commits)`;
    renderCurrent(msg.error);
  } else if (msg.type === 'lineHistoryData') {
    currentKind = 'line';
    currentLinePoints = msg.linePoints ?? [];
    currentPoints = [];
    canvasBox.style.display = 'none';
    modeBadge.textContent = 'Line History (git log -L)';
    fileBadge.textContent = `${msg.filePath ?? ''} (${currentLinePoints.length} commits)`;
    renderCurrent();
  }
});

function renderCurrent(error?: string): void {
  const aQ = authorFilter.value.trim().toLowerCase();
  const mQ = msgFilter.value.trim().toLowerCase();

  if (currentKind === 'line') {
    const filtered = currentLinePoints.filter(
      (p) =>
        (!aQ || p.author.toLowerCase().includes(aQ)) &&
        (!mQ || p.subject.toLowerCase().includes(mQ))
    );
    if (filtered.length === 0) {
      historyList.innerHTML = '<div style="color:var(--dg-muted);">No matching line history commits.</div>';
      return;
    }
    historyList.innerHTML = filtered
      .map(
        (p) => `
      <div class="fh-line-card">
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="dg-mono" style="color:#4fc1ff;">${escapeHtml(p.shortHash)}</span>
          <strong style="flex:1;">${escapeHtml(p.subject)}</strong>
          <span style="color:var(--dg-muted);font-size:11px;">${escapeHtml(p.author)} · ${escapeHtml(p.relativeTime)}</span>
          <button class="dg-btn act-diff" data-hash="${escapeHtml(p.hash)}" style="padding:2px 7px;font-size:11px;">Diff</button>
          <button class="dg-btn act-ws" data-hash="${escapeHtml(p.hash)}" style="padding:2px 7px;font-size:11px;">vs Workspace</button>
        </div>
        ${p.patchSnippet ? `<pre class="fh-patch dg-mono">${escapeHtml(p.patchSnippet)}</pre>` : ''}
      </div>`
      )
      .join('');
    bindRowButtons();
    return;
  }

  const filtered = currentPoints.filter(
    (p) =>
      (!aQ || p.author.toLowerCase().includes(aQ)) &&
      (!mQ || p.subject.toLowerCase().includes(mQ))
  );
  drawChart(filtered);
  renderList(filtered, error);
}

function drawChart(points: FileHistoryPoint[] = currentPoints): void {
  if (currentKind === 'line') return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvasBox.clientWidth;
  const h = canvasBox.clientHeight;
  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (points.length === 0) return;

  const pad = 28;
  const midY = h / 2;
  const maxChurn = Math.max(10, ...points.map((p) => Math.max(p.additions, p.deletions)));
  const ordered = [...points].reverse();
  const stepX = ordered.length > 1 ? (w - pad * 2) / (ordered.length - 1) : 0;

  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.moveTo(pad, midY);
  ctx.lineTo(w - pad, midY);
  ctx.stroke();

  ordered.forEach((p, idx) => {
    const x = ordered.length === 1 ? w / 2 : pad + idx * stepX;
    const addH = (p.additions / maxChurn) * (midY - 22);
    const delH = (p.deletions / maxChurn) * (midY - 22);
    const barW = Math.max(4, Math.min(18, stepX * 0.55 || 12));

    if (addH > 0) {
      ctx.fillStyle = '#4ec9b0';
      ctx.fillRect(x - barW / 2, midY - addH, barW, addH);
    }
    if (delH > 0) {
      ctx.fillStyle = '#f48771';
      ctx.fillRect(x - barW / 2, midY, barW, delH);
    }

    ctx.beginPath();
    ctx.arc(x, midY, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#4fc1ff';
    ctx.fill();
  });
}

function renderList(points: FileHistoryPoint[], error?: string): void {
  if (error) {
    historyList.innerHTML = `<div style="color:#f48771;">${escapeHtml(error)}</div>`;
    return;
  }
  if (points.length === 0) {
    historyList.innerHTML = `<div style="color:var(--dg-muted);">No commit history found.</div>`;
    return;
  }

  historyList.innerHTML = points
    .map(
      (p) => `
      <div class="fh-row">
        <span class="dg-mono" style="color:#4fc1ff;font-size:11px;">${escapeHtml(p.shortHash)}</span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.subject)}</span>
        <span style="color:var(--dg-muted);font-size:11px;">${escapeHtml(p.author)} · ${escapeHtml(p.relativeTime)}</span>
        <span class="dg-mono" style="font-size:11px;">
          <span style="color:#4ec9b0;">+${p.additions}</span>
          <span style="color:#f48771;margin-left:4px;">-${p.deletions}</span>
        </span>
        ${
          currentKind === 'file'
            ? `<button class="dg-btn act-diff" data-hash="${escapeHtml(p.hash)}" style="padding:2px 6px;font-size:10px;">Diff</button>
               <button class="dg-btn act-ws" data-hash="${escapeHtml(p.hash)}" style="padding:2px 6px;font-size:10px;">vs Workspace</button>
               <button class="dg-btn act-open" data-hash="${escapeHtml(p.hash)}" style="padding:2px 6px;font-size:10px;">View</button>`
            : ''
        }
      </div>`
    )
    .join('');

  bindRowButtons();
}

function bindRowButtons(): void {
  historyList.querySelectorAll<HTMLButtonElement>('.act-diff').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.hash) vscode.postMessage({ type: 'openDiff', hash: btn.dataset.hash });
    });
  });
  historyList.querySelectorAll<HTMLButtonElement>('.act-ws').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.hash) vscode.postMessage({ type: 'diffWorkspace', hash: btn.dataset.hash });
    });
  });
  historyList.querySelectorAll<HTMLButtonElement>('.act-open').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.hash) vscode.postMessage({ type: 'openAtRevision', hash: btn.dataset.hash });
    });
  });
}

function escapeHtml(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

vscode.postMessage({ type: 'ready' });
