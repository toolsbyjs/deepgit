mod git_engine;
mod protocol;

use std::io::{self, BufRead, BufReader, BufWriter, Write};
use serde_json::{json, Value};

use git_engine::{GitEngine, GixHybridEngine};
use protocol::{
    BlameFileParams, BlameLineParams, CommitCreateParams, CommitParams, CompareRefsParams,
    ConflictResolveParams, ConflictScanParams, DependencyGraphParams, FileHistoryParams,
    FileShowParams, GraphParams, LineHistoryParams, PatchParams, RefOpParams, RepoParams,
    RpcRequest, RpcResponse, StashOpParams, SymbolHistoryParams, WorktreeOpParams,
};

fn main() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = BufReader::new(stdin.lock());
    let mut writer = BufWriter::new(stdout.lock());
    let engine = GixHybridEngine;

    while let Ok(Some(payload)) = read_framed_message(&mut reader) {
        let response = match serde_json::from_str::<RpcRequest>(&payload) {
            Ok(req) => handle_request(&engine, req),
            Err(err) => RpcResponse::err(Value::Null, -32700, format!("Invalid JSON: {err}")),
        };

        if let Err(err) = write_framed_message(&mut writer, &response) {
            eprintln!("[deepgit-core] write error: {err}");
            break;
        }
    }
}

fn handle_request(engine: &dyn GitEngine, req: RpcRequest) -> RpcResponse {
    match req.method.as_str() {
        "ping" => RpcResponse::ok(
            req.id,
            json!({ "status": "ok", "engine": "deepgit-core", "gix": true }),
        ),
        "git/graph" => dispatch(req.id, req.params, |p: GraphParams| engine.get_commit_graph(&p)),
        "git/branches" => dispatch(req.id, req.params, |p: RepoParams| engine.get_branches(&p.repo_path)),
        "git/worktrees" => dispatch(req.id, req.params, |p: RepoParams| engine.get_worktrees(&p.repo_path)),
        "git/stashes" => dispatch(req.id, req.params, |p: RepoParams| engine.get_stashes(&p.repo_path)),
        "git/reflog" => dispatch(req.id, req.params, |p: RepoParams| engine.get_reflog(&p.repo_path, 100)),
        "git/commitDetails" => dispatch(req.id, req.params, |p: CommitParams| {
            engine.get_commit_details(&p.repo_path, &p.hash)
        }),
        "git/blameLine" => dispatch(req.id, req.params, |p: BlameLineParams| {
            engine.get_blame_line(&p.repo_path, &p.file_path, p.line)
        }),
        "git/blameFile" => dispatch(req.id, req.params, |p: BlameFileParams| {
            engine.get_blame_file(&p.repo_path, &p.file_path)
        }),
        "git/showFile" => dispatch(req.id, req.params, |p: FileShowParams| {
            engine.show_file(&p.repo_path, &p.rev, &p.file_path)
        }),
        "git/fileHistory" => dispatch(req.id, req.params, |p: FileHistoryParams| {
            engine.get_file_history(&p.repo_path, &p.file_path, p.limit)
        }),
        "git/lineHistory" => dispatch(req.id, req.params, |p: LineHistoryParams| {
            engine.get_line_history(&p.repo_path, &p.file_path, p.start_line, p.end_line, p.limit)
        }),
        "git/workingChanges" => dispatch(req.id, req.params, |p: RepoParams| {
            engine.get_working_changes(&p.repo_path)
        }),
        "git/fetch" => dispatch(req.id, req.params, |p: RepoParams| engine.fetch_all(&p.repo_path)),
        "git/mergeRef" => dispatch(req.id, req.params, |p: RefOpParams| {
            engine.merge_ref(&p.repo_path, &p.target)
        }),
        "git/rebaseOnto" => dispatch(req.id, req.params, |p: RefOpParams| {
            engine.rebase_onto(&p.repo_path, &p.target)
        }),
        "git/stashSave" => dispatch(req.id, req.params, |p: StashOpParams| {
            engine.stash_save(&p.repo_path, &p.message)
        }),
        "git/stashApply" => dispatch(req.id, req.params, |p: StashOpParams| {
            engine.stash_op(&p.repo_path, "apply", &p.selector)
        }),
        "git/stashPop" => dispatch(req.id, req.params, |p: StashOpParams| {
            engine.stash_op(&p.repo_path, "pop", &p.selector)
        }),
        "git/stashDrop" => dispatch(req.id, req.params, |p: StashOpParams| {
            engine.stash_op(&p.repo_path, "drop", &p.selector)
        }),
        "git/cleanUntracked" => dispatch(req.id, req.params, |p: RepoParams| {
            engine.clean_untracked(&p.repo_path)
        }),
        "git/discardAll" => dispatch(req.id, req.params, |p: RepoParams| {
            engine.discard_all(&p.repo_path)
        }),
        "git/compareRefs" => dispatch(req.id, req.params, |p: CompareRefsParams| {
            engine.compare_refs(&p.repo_path, &p.base, &p.target)
        }),
        "git/mergeTree" => dispatch(req.id, req.params, |p: CompareRefsParams| {
            engine.check_merge_tree(&p.repo_path, &p.base, &p.target)
        }),
        "git/rebaseState" => dispatch(req.id, req.params, |p: RepoParams| {
            engine.get_rebase_state(&p.repo_path)
        }),
        "git/repoHealth" => dispatch(req.id, req.params, |p: RepoParams| {
            engine.get_repo_health(&p.repo_path)
        }),
        "git/runMaintenance" => dispatch(req.id, req.params, |p: RepoParams| {
            engine.run_maintenance(&p.repo_path)
        }),
        "git/checkout" => dispatch(req.id, req.params, |p: RefOpParams| {
            engine.checkout(&p.repo_path, &p.target)
        }),
        "git/createBranch" => dispatch(req.id, req.params, |p: RefOpParams| {
            engine.create_branch(&p.repo_path, &p.name, &p.target)
        }),
        "git/createTag" => dispatch(req.id, req.params, |p: RefOpParams| {
            engine.create_tag(&p.repo_path, &p.name, &p.target)
        }),
        "git/cherryPick" => dispatch(req.id, req.params, |p: CommitParams| {
            engine.cherry_pick(&p.repo_path, &p.hash)
        }),
        "git/revert" => dispatch(req.id, req.params, |p: CommitParams| {
            engine.revert_commit(&p.repo_path, &p.hash)
        }),
        "git/reset" => dispatch(req.id, req.params, |p: RefOpParams| {
            engine.reset_to(&p.repo_path, &p.target, &p.mode)
        }),
        "git/createWorktree" => dispatch(req.id, req.params, |p: WorktreeOpParams| {
            engine.create_worktree(&p.repo_path, &p.worktree_path, &p.branch, p.create_branch)
        }),
        "git/removeWorktree" => dispatch(req.id, req.params, |p: WorktreeOpParams| {
            engine.remove_worktree(&p.repo_path, &p.worktree_path)
        }),
        "git/exportPatch" => dispatch(req.id, req.params, |p: CommitParams| {
            engine.export_patch(&p.repo_path, &p.hash)
        }),
        "git/applyPatch" => dispatch(req.id, req.params, |p: PatchParams| {
            engine.apply_patch(&p.repo_path, &p.patch_content)
        }),
        "git/getStagedDiff" => dispatch(req.id, req.params, |p: RepoParams| {
            engine.get_staged_diff(&p.repo_path)
        }),
        "git/createCommit" => dispatch(req.id, req.params, |p: CommitCreateParams| {
            engine.create_commit(&p.repo_path, &p.message)
        }),
        "git/conflictScan" => dispatch(req.id, req.params, |p: ConflictScanParams| {
            engine.scan_conflicts(&p.repo_path, &p.file_path)
        }),
        "git/resolveConflict" => dispatch(req.id, req.params, |p: ConflictResolveParams| {
            engine.resolve_conflict(&p.repo_path, &p.file_path, &p.content, p.stage)
        }),
        "git/symbolHistory" => dispatch(req.id, req.params, |p: SymbolHistoryParams| {
            engine.get_symbol_history(&p.repo_path, &p.symbol, &p.file_path, p.limit)
        }),
        "git/dependencyGraph" => dispatch(req.id, req.params, |p: DependencyGraphParams| {
            engine.get_dependency_graph(&p.repo_path, p.max_files)
        }),
        other => RpcResponse::err(req.id, -32601, format!("Method not found: {other}")),
    }
}

fn dispatch<P, T, F>(id: Value, params: Value, handler: F) -> RpcResponse
where
    P: serde::de::DeserializeOwned,
    T: serde::Serialize,
    F: FnOnce(P) -> Result<T, String>,
{
    match serde_json::from_value::<P>(params) {
        Ok(p) => match handler(p) {
            Ok(val) => match serde_json::to_value(val) {
                Ok(json_val) => RpcResponse::ok(id, json_val),
                Err(e) => RpcResponse::err(id, -32603, format!("Serialization error: {e}")),
            },
            Err(msg) => RpcResponse::err(id, -32000, msg),
        },
        Err(e) => RpcResponse::err(id, -32602, format!("Invalid params: {e}")),
    }
}

fn read_framed_message(reader: &mut impl BufRead) -> io::Result<Option<String>> {
    let mut content_length: Option<usize> = None;
    let mut line = String::new();

    loop {
        line.clear();
        let bytes = reader.read_line(&mut line)?;
        if bytes == 0 {
            return Ok(None);
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some(len_str) = trimmed.strip_prefix("Content-Length:") {
            content_length = len_str.trim().parse::<usize>().ok();
        }
    }

    let len = match content_length {
        Some(n) => n,
        None => return Ok(None),
    };

    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf)?;
    Ok(Some(String::from_utf8_lossy(&buf).into_owned()))
}

fn write_framed_message(writer: &mut impl Write, msg: &RpcResponse) -> io::Result<()> {
    let body = serde_json::to_string(msg)?;
    write!(writer, "Content-Length: {}\r\n\r\n{}", body.len(), body)?;
    writer.flush()
}
