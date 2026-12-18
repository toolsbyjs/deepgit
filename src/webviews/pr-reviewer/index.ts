import themeCss from '../shared/vscodeTheme.css';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
};

interface PrFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
}

interface PrComment {
  id: number;
  author: string;
  body: string;
  createdAt: string;
  path?: string;
  line?: number;
}

interface PrCheck {
  name: string;
  status: string;
  conclusion: string;
  url: string;
}

interface PrDetails {
  provider: 'github' | 'gitlab';
  number: number;
  title: string;
  body: string;
  state: string;
  author: string;
  baseBranch: string;
  headBranch: string;
  baseSha: string;
  headSha: string;
  url: string;
  draft: boolean;
  mergeableState: string;
  files: PrFile[];
  comments: PrComment[];
  checks: PrCheck[];
}

const SAMPLE_PR: PrDetails = {
  provider: 'github',
  number: 42,
  title: 'feat(conflict): 3-way visual merge conflict resolver + AI hunk suggestions',
  body: 'Adds rust-side `git/conflictScan` and `git/resolveConflict` RPCs plus an interactive 3-way Webview and inline CodeLens actions.',
  state: 'open',
  author: 'toolsbyjs',
  baseBranch: 'main',
  headBranch: 'feat/merge-conflict-editor',
  baseSha: 'a5491e8',
  headSha: '799e546',
  url: 'https://github.com/toolsbyjs/deepgit/pulls',
  draft: false,
  mergeableState: 'clean',
  checks: [
    { name: 'cargo test (rust)', status: 'completed', conclusion: 'success', url: '' },
    { name: 'tsc --noEmit & esbuild', status: 'completed', conclusion: 'success', url: '' },
    { name: 'release-vsix (win32-x64)', status: 'in_progress', conclusion: 'pending', url: '' }
  ],
  files: [
    {
      filename: 'rust/src/git_engine.rs',
      status: 'modified',
      additions: 112,
      deletions: 4,
      patch: '@@ -740,4 +740,12 @@ impl GitEngine for GixHybridEngine {\n+    fn scan_conflicts(&self, repo_path: &str, file_path: &str) -> Result<ConflictScanResult, String> {\n+        // Parses 2-way & diff3 ||||||| base markers\n+    }'
    },
    {
      filename: 'src/webviews/merge-conflict/index.ts',
      status: 'added',
      additions: 248,
      deletions: 0,
      patch: '@@ -0,0 +1,5 @@\n+// 3-Way Current / Base / Incoming Webview Panel'
    }
  ],
  comments: [
    {
      id: 1,
      author: 'reviewer-bot',
      body: 'Nice separation—keeping conflict parsing inside Rust makes large files instant.',
      createdAt: '2026-12-18T10:15:00Z'
    },
    {
      id: 2,
      author: 'deepgit-dev',
      body: 'Also verify `stage: true` calls `git add -- <rel>` safely.',
      createdAt: '2026-12-18T10:22:00Z',
      path: 'rust/src/git_engine.rs',
      line: 792
    }
  ]
};

const vscode = acquireVsCodeApi();

const styleEl = document.createElement('style');
styleEl.textContent =
  themeCss +
  `
  .pr-checks { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 7px 12px; background: var(--dg-surface); border-bottom: 1px solid var(--dg-border); }
  .pr-check-pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 12px; font-size: 11px; border: 1px solid var(--dg-border); background: var(--dg-elevated); cursor: pointer; }
  .pr-center { flex: 1; min-width: 0; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .pr-patch { margin: 0; padding: 10px; background: var(--dg-bg); border: 1px solid var(--dg-border); border-radius: 6px; font-family: var(--dg-mono); font-size: 11.5px; line-height: 1.5; white-space: pre-wrap; overflow-x: auto; }
  .pr-comments-pane { width: 360px; background: var(--dg-surface); border-left: 1px solid var(--dg-border); display: flex; flex-direction: column; flex-shrink: 0; }
  .pr-comments-list { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .pr-comment-card { background: var(--dg-bg); border: 1px solid var(--dg-border); border-radius: 6px; padding: 9px 10px; }
  .pr-composer { padding: 10px 12px; border-top: 1px solid var(--dg-border); display: flex; flex-direction: column; gap: 8px; }
  .pr-textarea { width: 100%; min-height: 68px; resize: vertical; background: var(--dg-input-bg); color: var(--dg-input-fg); border: 1px solid var(--dg-border); border-radius: 4px; padding: 7px 9px; font-family: var(--dg-font); font-size: 12px; }
  .pr-ai-box { background: rgba(79,193,255,0.09); border: 1px solid rgba(79,193,255,0.35); border-radius: 6px; padding: 10px; white-space: pre-wrap; font-size: 12px; line-height: 1.45; }
  `;
document.head.appendChild(styleEl);

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="dg-shell">
    <div class="dg-toolbar">
      <span class="dg-brand">DeepGit PR</span>
      <span id="prNumBadge" class="dg-badge">#—</span>
      <span id="prBranchBadge" class="dg-badge">—</span>
      <span id="prStateBadge" class="dg-badge">—</span>
      <div class="dg-spacer"></div>
      <button id="aiReviewBtn" class="dg-btn dg-btn-primary">AI Review PR</button>
      <button id="worktreeBtn" class="dg-btn">Open in Worktree</button>
      <button id="openWebBtn" class="dg-btn">Open on Web</button>
      <button id="refreshBtn" class="dg-btn">Refresh</button>
    </div>
    <div id="noticeBar" class="dg-notice" style="display:none;"></div>
    <div id="checksBar" class="pr-checks"></div>
    <div class="dg-workspace">
      <aside class="dg-rail">
        <div class="dg-rail-title" id="filesTitle">Changed Files (0)</div>
        <div id="filesList"></div>
      </aside>
      <main id="centerPane" class="pr-center"></main>
      <aside class="pr-comments-pane">
        <div style="padding:10px 12px;border-bottom:1px solid var(--dg-border);font-weight:700;" id="commentsTitle">Conversation &amp; Reviews (0)</div>
        <div id="commentsList" class="pr-comments-list"></div>
        <div class="pr-composer">
          <textarea id="reviewInput" class="pr-textarea" placeholder="Write a PR comment or review note..."></textarea>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button id="commentBtn" class="dg-btn">Comment</button>
            <button id="approveBtn" class="dg-btn dg-btn-primary">Approve</button>
            <button id="changesBtn" class="dg-btn" style="color:#f48771;">Request Changes</button>
          </div>
        </div>
      </aside>
    </div>
  </div>
`;

const prNumBadge = document.getElementById('prNumBadge') as HTMLSpanElement;
const prBranchBadge = document.getElementById('prBranchBadge') as HTMLSpanElement;
const prStateBadge = document.getElementById('prStateBadge') as HTMLSpanElement;
const noticeBar = document.getElementById('noticeBar') as HTMLDivElement;
const checksBar = document.getElementById('checksBar') as HTMLDivElement;
const filesTitle = document.getElementById('filesTitle') as HTMLDivElement;
const filesList = document.getElementById('filesList') as HTMLDivElement;
const centerPane = document.getElementById('centerPane') as HTMLElement;
const commentsTitle = document.getElementById('commentsTitle') as HTMLDivElement;
const commentsList = document.getElementById('commentsList') as HTMLDivElement;
const reviewInput = document.getElementById('reviewInput') as HTMLTextAreaElement;

let isPreviewMode = false;
let currentPr: PrDetails = SAMPLE_PR;
let selectedFileIdx = 0;
let aiReviewText = '';

document.getElementById('refreshBtn')?.addEventListener('click', () => {
  vscode.postMessage({ type: 'refresh' });
});
document.getElementById('openWebBtn')?.addEventListener('click', () => {
  vscode.postMessage({ type: 'openWeb', url: currentPr.url });
});
document.getElementById('worktreeBtn')?.addEventListener('click', () => {
  if (!isPreviewMode) {
    vscode.postMessage({ type: 'openWorktree', prNumber: currentPr.number, branch: currentPr.headBranch });
  }
});
document.getElementById('aiReviewBtn')?.addEventListener('click', () => {
  if (isPreviewMode) {
    aiReviewText = 'Preview AI Summary: Adds clean 3-way conflict scanner in Rust and side-by-side resolver UI. Check path traversal guard on resolveConflict.';
    renderCenter();
    return;
  }
  vscode.postMessage({ type: 'aiReviewPr', pr: currentPr });
});

document.getElementById('commentBtn')?.addEventListener('click', () => sendReview('COMMENT'));
document.getElementById('approveBtn')?.addEventListener('click', () => sendReview('APPROVE'));
document.getElementById('changesBtn')?.addEventListener('click', () => sendReview('REQUEST_CHANGES'));

function sendReview(event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'): void {
  const body = reviewInput.value.trim();
  if (event === 'COMMENT' && !body) return;
  if (isPreviewMode) {
    currentPr.comments.push({
      id: Date.now(),
      author: 'you (preview)',
      body: body || `[${event}]`,
      createdAt: new Date().toISOString()
    });
    reviewInput.value = '';
    renderComments();
    return;
  }
  vscode.postMessage({ type: 'submitReview', prNumber: currentPr.number, event, body });
  reviewInput.value = '';
}

window.addEventListener('message', (event) => {
  const msg = event.data as {
    type: string;
    pr?: PrDetails | null;
    notice?: string;
    aiSummary?: string;
  };

  if (msg.type === 'prData') {
    aiReviewText = '';
    if (msg.pr) {
      isPreviewMode = false;
      noticeBar.style.display = 'none';
      currentPr = msg.pr;
    } else {
      isPreviewMode = true;
      noticeBar.style.display = 'block';
      noticeBar.textContent =
        msg.notice ?? 'Layout Preview Mode — open a GitHub/GitLab repository PR to review live.';
      currentPr = SAMPLE_PR;
    }
    selectedFileIdx = 0;
    renderAll();
  } else if (msg.type === 'aiSummary' && typeof msg.aiSummary === 'string') {
    aiReviewText = msg.aiSummary;
    renderCenter();
  }
});

function renderAll(): void {
  prNumBadge.textContent = `#${currentPr.number}`;
  prBranchBadge.textContent = `${currentPr.baseBranch} ← ${currentPr.headBranch}`;
  prStateBadge.textContent = currentPr.draft ? 'Draft' : `${currentPr.state} · ${currentPr.mergeableState}`;

  renderChecks();
  renderFiles();
  renderCenter();
  renderComments();
}

function renderChecks(): void {
  if (currentPr.checks.length === 0) {
    checksBar.innerHTML = '<span style="color:var(--dg-muted);font-size:11px;">CI Checks: None reported on head commit</span>';
    return;
  }
  checksBar.innerHTML = '<span style="font-weight:700;font-size:11px;margin-right:4px;">CI Checks:</span>';
  for (const chk of currentPr.checks) {
    const pill = document.createElement('span');
    pill.className = 'pr-check-pill';
    const c = (chk.conclusion || chk.status).toLowerCase();
    const icon = c === 'success' || c === 'passed' ? '✓' : c === 'failure' || c === 'failed' ? '✕' : '●';
    const color = c === 'success' || c === 'passed' ? '#4ec9b0' : c === 'failure' || c === 'failed' ? '#f48771' : '#dcdcaa';
    pill.innerHTML = `<span style="color:${color};font-weight:700;">${icon}</span><span>${escapeHtml(chk.name)}</span>`;
    pill.title = `${chk.status} (${chk.conclusion})`;
    pill.addEventListener('click', () => {
      if (chk.url) vscode.postMessage({ type: 'openWeb', url: chk.url });
    });
    checksBar.appendChild(pill);
  }
}

function renderFiles(): void {
  filesTitle.textContent = `Changed Files (${currentPr.files.length})`;
  filesList.innerHTML = '';
  currentPr.files.forEach((f, idx) => {
    const row = document.createElement('div');
    row.className = `dg-rail-item${idx === selectedFileIdx ? ' active' : ''}`;
    row.innerHTML = `
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(f.filename)}</span>
      <span class="dg-mono" style="font-size:10px;flex-shrink:0;">
        <span style="color:#4ec9b0;">+${f.additions}</span>
        <span style="color:#f48771;margin-left:3px;">-${f.deletions}</span>
      </span>`;
    row.addEventListener('click', () => {
      selectedFileIdx = idx;
      renderFiles();
      renderCenter();
    });
    filesList.appendChild(row);
  });
}

function renderCenter(): void {
  const file = currentPr.files[selectedFileIdx];
  centerPane.innerHTML = `
    <div style="background:var(--dg-surface);border:1px solid var(--dg-border);border-radius:8px;padding:12px;">
      <div style="font-weight:700;font-size:15px;margin-bottom:4px;">${escapeHtml(currentPr.title)}</div>
      <div style="color:var(--dg-muted);font-size:12px;margin-bottom:8px;">Opened by <strong>${escapeHtml(currentPr.author)}</strong> · <code>${escapeHtml(currentPr.baseSha.slice(0, 7))}..${escapeHtml(currentPr.headSha.slice(0, 7))}</code></div>
      <div style="white-space:pre-wrap;font-size:12.5px;">${escapeHtml(currentPr.body || '(No description)')}</div>
    </div>
    ${aiReviewText ? `<div class="pr-ai-box"><strong>AI PR Review</strong>\n${escapeHtml(aiReviewText)}</div>` : ''}
    ${
      file
        ? `<div style="display:flex;align-items:center;justify-content:space-between;">
             <strong class="dg-mono" style="font-size:12px;">${escapeHtml(file.filename)} (${escapeHtml(file.status)})</strong>
             <button id="sideDiffBtn" class="dg-btn" style="padding:3px 9px;font-size:11px;">Open Side-by-Side Diff</button>
           </div>
           <pre class="pr-patch">${escapeHtml(file.patch || '(Binary or empty patch)')}</pre>`
        : '<div style="color:var(--dg-muted);">No changed files in this pull request.</div>'
    }
  `;

  document.getElementById('sideDiffBtn')?.addEventListener('click', () => {
    if (!isPreviewMode && file) {
      vscode.postMessage({
        type: 'openSideDiff',
        filename: file.filename,
        baseSha: currentPr.baseSha,
        headSha: currentPr.headSha
      });
    }
  });
}

function renderComments(): void {
  commentsTitle.textContent = `Conversation & Reviews (${currentPr.comments.length})`;
  if (currentPr.comments.length === 0) {
    commentsList.innerHTML = '<div style="color:var(--dg-muted);">No comments yet.</div>';
    return;
  }

  commentsList.innerHTML = currentPr.comments
    .map(
      (c) => `
      <div class="pr-comment-card">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px;font-size:11px;">
          <strong>${escapeHtml(c.author)}</strong>
          <span style="color:var(--dg-muted);">${escapeHtml(c.createdAt.slice(0, 10))}</span>
        </div>
        ${c.path ? `<div class="dg-mono" style="font-size:10px;color:#4fc1ff;margin-bottom:4px;">${escapeHtml(c.path)}${c.line ? `:${c.line}` : ''}</div>` : ''}
        <div style="white-space:pre-wrap;font-size:12px;">${escapeHtml(c.body)}</div>
      </div>`
    )
    .join('');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

vscode.postMessage({ type: 'ready' });
