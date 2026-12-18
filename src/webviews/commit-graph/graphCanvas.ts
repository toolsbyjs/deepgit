export interface CanvasGraphCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  email: string;
  timestamp: number;
  relativeTime: string;
  subject: string;
  refs: string[];
  lane: number;
  colorIndex: number;
  isHead: boolean;
  isUncommitted?: boolean;
}

export interface CanvasGraphEdge {
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  colorIndex: number;
}

const LANE_PALETTE = [
  '#4fc1ff',
  '#c586c0',
  '#4ec9b0',
  '#ce9178',
  '#dcdcaa',
  '#9cdcfe',
  '#f48771',
  '#b5cea8'
];

export const ROW_HEIGHT = 30;
const LANE_WIDTH = 16;
const GRAPH_LEFT_PAD = 16;

export class CommitGraphCanvas {
  private commits: CanvasGraphCommit[] = [];
  private edges: CanvasGraphEdge[] = [];
  private maxLanes = 1;
  private selectedHash: string | null = null;
  private secondaryHash: string | null = null;
  private hoveredRow = -1;
  private scrollTop = 0;

  private readonly scroller: HTMLDivElement;
  private readonly spacer: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    container: HTMLElement,
    private readonly onSelectCommit: (commit: CanvasGraphCommit) => void,
    private readonly onCompareCommits?: (base: CanvasGraphCommit, target: CanvasGraphCommit) => void,
    private readonly onContextMenu?: (
      commit: CanvasGraphCommit,
      clientX: number,
      clientY: number
    ) => void
  ) {
    container.style.position = 'relative';
    container.style.overflow = 'hidden';

    this.canvas = document.createElement('canvas');
    this.canvas.style.position = 'absolute';
    this.canvas.style.inset = '0';
    this.canvas.style.pointerEvents = 'none';

    this.scroller = document.createElement('div');
    this.scroller.style.position = 'absolute';
    this.scroller.style.inset = '0';
    this.scroller.style.overflowY = 'auto';
    this.scroller.tabIndex = 0;

    this.spacer = document.createElement('div');
    this.spacer.style.width = '1px';
    this.scroller.appendChild(this.spacer);

    container.appendChild(this.scroller);
    container.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D Canvas context unavailable');
    }
    this.ctx = ctx;

    this.scroller.addEventListener('scroll', () => {
      this.scrollTop = this.scroller.scrollTop;
      this.render();
    });

    this.scroller.addEventListener('mousemove', (e) => {
      const rect = this.scroller.getBoundingClientRect();
      const row = Math.floor((e.clientY - rect.top + this.scrollTop) / ROW_HEIGHT);
      const nextHover = row >= 0 && row < this.commits.length ? row : -1;
      if (nextHover !== this.hoveredRow) {
        this.hoveredRow = nextHover;
        this.scroller.style.cursor = nextHover >= 0 ? 'pointer' : 'default';
        this.render();
      }
    });

    this.scroller.addEventListener('mouseleave', () => {
      if (this.hoveredRow !== -1) {
        this.hoveredRow = -1;
        this.render();
      }
    });

    this.scroller.addEventListener('click', (e) => {
      const rect = this.scroller.getBoundingClientRect();
      const row = Math.floor((e.clientY - rect.top + this.scrollTop) / ROW_HEIGHT);
      if (row < 0 || row >= this.commits.length) return;

      const clicked = this.commits[row];
      if ((e.ctrlKey || e.metaKey) && this.selectedHash && this.selectedHash !== clicked.hash) {
        const first = this.commits.find((c) => c.hash === this.selectedHash);
        if (first && !first.isUncommitted && !clicked.isUncommitted && this.onCompareCommits) {
          this.secondaryHash = clicked.hash;
          this.render();
          this.onCompareCommits(clicked, first);
          return;
        }
      }

      this.secondaryHash = null;
      this.selectIndex(row);
    });

    this.scroller.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const rect = this.scroller.getBoundingClientRect();
      const row = Math.floor((e.clientY - rect.top + this.scrollTop) / ROW_HEIGHT);
      if (row >= 0 && row < this.commits.length) {
        this.selectIndex(row);
        this.onContextMenu?.(this.commits[row], e.clientX, e.clientY);
      }
    });

    this.scroller.addEventListener('keydown', (e) => {
      if (this.commits.length === 0) return;
      const curIdx = this.commits.findIndex((c) => c.hash === this.selectedHash);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.selectIndex(Math.min(this.commits.length - 1, curIdx + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.selectIndex(Math.max(0, curIdx <= 0 ? 0 : curIdx - 1));
      }
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  setData(commits: CanvasGraphCommit[], edges: CanvasGraphEdge[], maxLanes: number): void {
    this.commits = commits;
    this.edges = edges;
    this.maxLanes = Math.max(1, maxLanes);
    this.spacer.style.height = `${commits.length * ROW_HEIGHT}px`;
    if (commits.length > 0 && !commits.some((c) => c.hash === this.selectedHash)) {
      this.selectedHash = commits[0].hash;
      this.onSelectCommit(commits[0]);
    }
    this.render();
  }

  getSelectedHash(): string | null {
    return this.selectedHash;
  }

  selectHash(hash: string): void {
    const idx = this.commits.findIndex((c) => c.hash === hash);
    if (idx >= 0) {
      this.secondaryHash = null;
      this.selectIndex(idx);
      const targetTop = idx * ROW_HEIGHT;
      if (
        targetTop < this.scrollTop ||
        targetTop > this.scrollTop + this.scroller.clientHeight - ROW_HEIGHT
      ) {
        this.scroller.scrollTop = Math.max(0, targetTop - this.scroller.clientHeight / 3);
      }
    }
  }

  private selectIndex(idx: number): void {
    const commit = this.commits[idx];
    if (!commit) return;
    this.selectedHash = commit.hash;
    this.render();
    this.onSelectCommit(commit);
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const width = this.scroller.clientWidth;
    const height = this.scroller.clientHeight;
    this.canvas.width = Math.max(1, Math.floor(width * dpr));
    this.canvas.height = Math.max(1, Math.floor(height * dpr));
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  render(): void {
    const width = this.scroller.clientWidth;
    const height = this.scroller.clientHeight;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, width, height);
    if (width === 0 || height === 0) return;

    const styles = getComputedStyle(document.documentElement);
    const fg = styles.getPropertyValue('--dg-fg').trim() || '#cccccc';
    const muted = styles.getPropertyValue('--dg-muted').trim() || '#8c8c8c';
    const hoverBg = styles.getPropertyValue('--dg-hover').trim() || 'rgba(255,255,255,0.06)';
    const selBg = styles.getPropertyValue('--dg-selected').trim() || '#094771';
    const bg = styles.getPropertyValue('--dg-bg').trim() || '#1e1e1e';

    const firstVisible = Math.max(0, Math.floor(this.scrollTop / ROW_HEIGHT) - 2);
    const lastVisible = Math.min(
      this.commits.length - 1,
      Math.ceil((this.scrollTop + height) / ROW_HEIGHT) + 2
    );

    for (let r = firstVisible; r <= lastVisible; r++) {
      const c = this.commits[r];
      const y = r * ROW_HEIGHT - this.scrollTop;
      if (c.hash === this.selectedHash) {
        ctx.fillStyle = selBg;
        ctx.fillRect(0, y, width, ROW_HEIGHT);
      } else if (c.hash === this.secondaryHash) {
        ctx.fillStyle = 'rgba(197, 134, 192, 0.25)';
        ctx.fillRect(0, y, width, ROW_HEIGHT);
      } else if (r === this.hoveredRow) {
        ctx.fillStyle = hoverBg;
        ctx.fillRect(0, y, width, ROW_HEIGHT);
      }
    }

    ctx.lineWidth = 2;
    for (const edge of this.edges) {
      if (edge.toRow < firstVisible - 20 || edge.fromRow > lastVisible + 20) continue;
      const x1 = GRAPH_LEFT_PAD + edge.fromLane * LANE_WIDTH;
      const y1 = edge.fromRow * ROW_HEIGHT + ROW_HEIGHT / 2 - this.scrollTop;
      const x2 = GRAPH_LEFT_PAD + edge.toLane * LANE_WIDTH;
      const y2 = edge.toRow * ROW_HEIGHT + ROW_HEIGHT / 2 - this.scrollTop;

      ctx.strokeStyle = LANE_PALETTE[edge.colorIndex % LANE_PALETTE.length];
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      if (x1 === x2) {
        ctx.lineTo(x2, y2);
      } else {
        const midY = y1 + (y2 - y1) * 0.5;
        ctx.bezierCurveTo(x1, midY, x2, midY, x2, y2);
      }
      ctx.stroke();
    }

    const graphAreaWidth = GRAPH_LEFT_PAD + Math.min(this.maxLanes, 10) * LANE_WIDTH + 12;
    const rightMetaWidth = Math.min(250, Math.floor(width * 0.34));
    const subjectMaxX = Math.max(graphAreaWidth + 80, width - rightMetaWidth - 12);

    ctx.textBaseline = 'middle';

    for (let r = firstVisible; r <= lastVisible; r++) {
      const c = this.commits[r];
      const cy = r * ROW_HEIGHT + ROW_HEIGHT / 2 - this.scrollTop;
      const cx = GRAPH_LEFT_PAD + c.lane * LANE_WIDTH;
      const color = c.isUncommitted
        ? '#dcdcaa'
        : LANE_PALETTE[c.colorIndex % LANE_PALETTE.length];

      ctx.beginPath();
      ctx.arc(cx, cy, c.isHead ? 5.5 : 4, 0, Math.PI * 2);
      if (c.isUncommitted) {
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = bg;
        ctx.stroke();
      }

      if (c.isHead) {
        ctx.beginPath();
        ctx.arc(cx, cy, 7.5, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      let textX = graphAreaWidth;
      ctx.font = '600 10px var(--dg-font)';
      for (const refName of c.refs.slice(0, 3)) {
        const badgeW = Math.min(130, ctx.measureText(refName).width + 12);
        if (textX + badgeW > subjectMaxX - 40) break;
        ctx.fillStyle = refName.includes('HEAD')
          ? 'rgba(79,193,255,0.22)'
          : c.isUncommitted
            ? 'rgba(220,220,170,0.18)'
            : 'rgba(255,255,255,0.1)';
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        roundRect(ctx, textX, cy - 9, badgeW, 18, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = fg;
        ctx.fillText(truncateText(ctx, refName, badgeW - 10), textX + 6, cy + 0.5);
        textX += badgeW + 6;
      }

      ctx.font = c.isHead || c.isUncommitted ? '600 12px var(--dg-font)' : '400 12px var(--dg-font)';
      ctx.fillStyle = c.isUncommitted ? '#dcdcaa' : fg;
      const subjAvail = Math.max(40, subjectMaxX - textX);
      ctx.fillText(truncateText(ctx, c.subject, subjAvail), textX, cy + 0.5);

      if (width > 520) {
        ctx.font = '400 11px var(--dg-font)';
        ctx.fillStyle = muted;
        const meta = `${c.author} · ${c.relativeTime}`;
        const shaX = width - 72;
        const metaWidth = ctx.measureText(meta).width;
        const metaX = Math.max(subjectMaxX + 8, shaX - metaWidth - 12);
        ctx.fillText(truncateText(ctx, meta, shaX - metaX - 8), metaX, cy + 0.5);

        ctx.font = '500 11px var(--dg-mono)';
        ctx.fillText(c.shortHash, shaX, cy + 0.5);
      }
    }
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out + '…';
}
