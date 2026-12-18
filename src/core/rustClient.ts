import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export interface GraphEdge {
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  colorIndex: number;
}

export interface GraphCommit {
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
}

export interface BranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  target: string;
  ahead: number;
  behind: number;
}

export interface StashInfo {
  index: number;
  selector: string;
  message: string;
  hash: string;
}

export interface WorktreeInfo {
  path: string;
  branch: string;
  head: string;
  isBare: boolean;
}

export interface WorkingChangesSummary {
  totalCount: number;
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  files: ChangedFile[];
}

export interface LineHistoryPoint {
  hash: string;
  shortHash: string;
  author: string;
  relativeTime: string;
  subject: string;
  patchSnippet: string;
}

export interface GraphResult {
  commits: GraphCommit[];
  edges: GraphEdge[];
  maxLanes: number;
  branches: BranchInfo[];
  stashes: StashInfo[];
  worktrees: WorktreeInfo[];
  workingChanges?: WorkingChangesSummary;
  engineBackend?: string;
}

export interface ReflogEntry {
  selector: string;
  hash: string;
  action: string;
  message: string;
  relativeTime: string;
}

export interface ChangedFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface CommitDetails {
  hash: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
  files: ChangedFile[];
}

export interface BlameLineInfo {
  line: number;
  hash: string;
  author: string;
  timestamp: number;
  relativeTime: string;
  summary: string;
  isUncommitted: boolean;
}

export interface BlameFileResult {
  engineUsed: string;
  minTimestamp: number;
  maxTimestamp: number;
  uniqueAuthors: string[];
  lines: BlameLineInfo[];
}

export interface FileHistoryPoint {
  hash: string;
  shortHash: string;
  author: string;
  timestamp: number;
  relativeTime: string;
  subject: string;
  additions: number;
  deletions: number;
}

export interface CompareResult {
  base: string;
  target: string;
  ahead: number;
  behind: number;
  files: ChangedFile[];
  commits: GraphCommit[];
}

export interface MergeTreeResult {
  hasConflicts: boolean;
  treeOid: string;
  conflictingFiles: string[];
  summary: string;
}

export interface RebaseConflictFile {
  path: string;
  conflictCount: number;
}

export interface ConflictHunk {
  index: number;
  startLine: number;
  endLine: number;
  oursLabel: string;
  theirsLabel: string;
  ours: string;
  base: string;
  theirs: string;
}

export interface ConflictScanResult {
  conflictedFiles: RebaseConflictFile[];
  activeFile: string;
  rawContent: string;
  baseFileContent: string;
  hunks: ConflictHunk[];
}

export interface SymbolHistoryHit {
  hash: string;
  shortHash: string;
  author: string;
  relativeTime: string;
  subject: string;
  files: ChangedFile[];
}

export interface DependencyNode {
  id: string;
  label: string;
  group: string;
  churnCount: number;
  inDegree: number;
  outDegree: number;
}

export interface DependencyEdge {
  from: string;
  to: string;
}

export interface DependencyGraphResult {
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  totalFiles: number;
}

export interface RebaseStateResult {
  inProgress: boolean;
  step: string;
  conflicts: RebaseConflictFile[];
}

export interface RepoHealthResult {
  repoName: string;
  looseObjects: number;
  packedObjects: number;
  packSizeKb: number;
  hasCommitGraph: boolean;
  branchCount: number;
  recommendation: string;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

export class RustSidecarClient implements vscode.Disposable {
  private proc: ChildProcessWithoutNullStreams | undefined;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private rxBuffer = Buffer.alloc(0);

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel
  ) {}

  private resolveBinaryPath(): string | undefined {
    const configured = vscode.workspace
      .getConfiguration('deepgit')
      .get<string>('rustCorePath', '')
      .trim();
    if (configured && fs.existsSync(configured)) {
      return configured;
    }

    const exe = process.platform === 'win32' ? 'deepgit-core.exe' : 'deepgit-core';
    const candidates = [
      path.join(this.context.extensionPath, 'bin', exe),
      path.join(this.context.extensionPath, 'rust', 'target', 'release', exe),
      path.join(this.context.extensionPath, 'rust', 'target', 'debug', exe)
    ];

    return candidates.find((p) => fs.existsSync(p));
  }

  private ensureStarted(): void {
    if (this.proc && !this.proc.killed) {
      return;
    }

    const binPath = this.resolveBinaryPath();
    if (!binPath) {
      const exe = process.platform === 'win32' ? 'deepgit-core.exe' : 'deepgit-core';
      const searched = [
        path.join(this.context.extensionPath, 'bin', exe),
        path.join(this.context.extensionPath, 'rust', 'target', 'release', exe),
        path.join(this.context.extensionPath, 'rust', 'target', 'debug', exe)
      ].join(', ');
      this.output.appendLine(`[DeepGit] Missing ${exe}. Searched: ${searched}`);
      throw new Error(
        `deepgit-core binary not found (searched: ${searched}). Run "npm run build:all" or set deepgit.rustCorePath.`
      );
    }

    this.output.appendLine(`[DeepGit] Starting Rust sidecar: ${binPath}`);
    this.proc = spawn(binPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.rxBuffer = Buffer.alloc(0);

    this.proc.stdout.on('data', (chunk: Buffer) => this.onData(chunk));
    this.proc.stderr.on('data', (chunk: Buffer) => {
      this.output.appendLine(`[deepgit-core stderr] ${chunk.toString('utf8').trim()}`);
    });
    this.proc.on('exit', (code) => {
      this.output.appendLine(`[DeepGit] Rust sidecar exited with code ${code ?? 'null'}`);
      for (const [, call] of this.pending) {
        call.reject(new Error('Rust sidecar exited unexpectedly'));
      }
      this.pending.clear();
      this.proc = undefined;
    });
  }

  private onData(chunk: Buffer): void {
    this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);

    while (true) {
      const sepIndex = this.rxBuffer.indexOf('\r\n\r\n');
      if (sepIndex === -1) {
        return;
      }

      const header = this.rxBuffer.subarray(0, sepIndex).toString('ascii');
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.rxBuffer = this.rxBuffer.subarray(sepIndex + 4);
        continue;
      }

      const contentLength = Number(match[1]);
      const frameEnd = sepIndex + 4 + contentLength;
      if (this.rxBuffer.length < frameEnd) {
        return;
      }

      const body = this.rxBuffer.subarray(sepIndex + 4, frameEnd).toString('utf8');
      this.rxBuffer = this.rxBuffer.subarray(frameEnd);

      try {
        const msg = JSON.parse(body) as {
          id?: number;
          result?: unknown;
          error?: { message: string };
        };
        if (typeof msg.id === 'number') {
          const call = this.pending.get(msg.id);
          if (call) {
            this.pending.delete(msg.id);
            if (msg.error) {
              call.reject(new Error(msg.error.message));
            } else {
              call.resolve(msg.result);
            }
          }
        }
      } catch (err) {
        this.output.appendLine(`[DeepGit] Failed to parse RPC frame: ${String(err)}`);
      }
    }
  }

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.ensureStarted();
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const frame = `Content-Length: ${Buffer.byteLength(payload, 'utf8')}\r\n\r\n${payload}`;

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject
      });
      this.proc?.stdin.write(frame, 'utf8');
    });
  }

  dispose(): void {
    this.proc?.kill();
    this.proc = undefined;
    this.pending.clear();
  }
}
