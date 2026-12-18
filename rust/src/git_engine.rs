use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::process::Command;

use crate::protocol::{
    ActionResult, BlameFileResult, BlameLineInfo, BranchInfo, ChangedFile, CommitDetails,
    CompareResult, ConflictHunk, ConflictScanResult, DependencyEdge, DependencyGraphResult,
    DependencyNode, FileHistoryPoint, GraphCommit, GraphEdge, GraphParams, GraphResult,
    LineHistoryPoint, MergeTreeResult, RebaseConflictFile, RebaseStateResult, ReflogEntry,
    RepoHealthResult, StashInfo, SymbolHistoryHit, WorkingChangesSummary, WorktreeInfo,
};

pub trait GitEngine {
    fn get_commit_graph(&self, params: &GraphParams) -> Result<GraphResult, String>;
    fn get_branches(&self, repo_path: &str) -> Result<Vec<BranchInfo>, String>;
    fn get_worktrees(&self, repo_path: &str) -> Result<Vec<WorktreeInfo>, String>;
    fn get_stashes(&self, repo_path: &str) -> Result<Vec<StashInfo>, String>;
    fn get_reflog(&self, repo_path: &str, limit: usize) -> Result<Vec<ReflogEntry>, String>;
    fn get_commit_details(&self, repo_path: &str, hash: &str) -> Result<CommitDetails, String>;
    fn get_blame_line(
        &self,
        repo_path: &str,
        file_path: &str,
        line: usize,
    ) -> Result<BlameLineInfo, String>;
    fn get_blame_file(&self, repo_path: &str, file_path: &str) -> Result<BlameFileResult, String>;
    fn show_file(&self, repo_path: &str, rev: &str, file_path: &str) -> Result<String, String>;
    fn get_file_history(
        &self,
        repo_path: &str,
        file_path: &str,
        limit: usize,
    ) -> Result<Vec<FileHistoryPoint>, String>;
    fn get_line_history(
        &self,
        repo_path: &str,
        file_path: &str,
        start_line: usize,
        end_line: usize,
        limit: usize,
    ) -> Result<Vec<LineHistoryPoint>, String>;
    fn get_working_changes(&self, repo_path: &str) -> Result<WorkingChangesSummary, String>;
    fn fetch_all(&self, repo_path: &str) -> Result<ActionResult, String>;
    fn merge_ref(&self, repo_path: &str, target: &str) -> Result<ActionResult, String>;
    fn rebase_onto(&self, repo_path: &str, target: &str) -> Result<ActionResult, String>;
    fn stash_save(&self, repo_path: &str, message: &str) -> Result<ActionResult, String>;
    fn stash_op(&self, repo_path: &str, op: &str, selector: &str) -> Result<ActionResult, String>;
    fn clean_untracked(&self, repo_path: &str) -> Result<ActionResult, String>;
    fn discard_all(&self, repo_path: &str) -> Result<ActionResult, String>;
    fn compare_refs(
        &self,
        repo_path: &str,
        base: &str,
        target: &str,
    ) -> Result<CompareResult, String>;
    fn check_merge_tree(
        &self,
        repo_path: &str,
        base: &str,
        target: &str,
    ) -> Result<MergeTreeResult, String>;
    fn get_rebase_state(&self, repo_path: &str) -> Result<RebaseStateResult, String>;
    fn get_repo_health(&self, repo_path: &str) -> Result<RepoHealthResult, String>;
    fn run_maintenance(&self, repo_path: &str) -> Result<ActionResult, String>;
    fn checkout(&self, repo_path: &str, target: &str) -> Result<ActionResult, String>;
    fn create_branch(
        &self,
        repo_path: &str,
        name: &str,
        target: &str,
    ) -> Result<ActionResult, String>;
    fn create_tag(&self, repo_path: &str, name: &str, target: &str)
        -> Result<ActionResult, String>;
    fn cherry_pick(&self, repo_path: &str, hash: &str) -> Result<ActionResult, String>;
    fn revert_commit(&self, repo_path: &str, hash: &str) -> Result<ActionResult, String>;
    fn reset_to(&self, repo_path: &str, target: &str, mode: &str) -> Result<ActionResult, String>;
    fn create_worktree(
        &self,
        repo_path: &str,
        worktree_path: &str,
        branch: &str,
        create_branch: bool,
    ) -> Result<ActionResult, String>;
    fn remove_worktree(&self, repo_path: &str, worktree_path: &str) -> Result<ActionResult, String>;
    fn export_patch(&self, repo_path: &str, hash: &str) -> Result<String, String>;
    fn apply_patch(&self, repo_path: &str, patch_content: &str) -> Result<ActionResult, String>;
    fn get_staged_diff(&self, repo_path: &str) -> Result<String, String>;
    fn create_commit(&self, repo_path: &str, message: &str) -> Result<ActionResult, String>;
    fn scan_conflicts(&self, repo_path: &str, file_path: &str) -> Result<ConflictScanResult, String>;
    fn resolve_conflict(
        &self,
        repo_path: &str,
        file_path: &str,
        content: &str,
        stage: bool,
    ) -> Result<ActionResult, String>;
    fn get_symbol_history(
        &self,
        repo_path: &str,
        symbol: &str,
        file_path: &str,
        limit: usize,
    ) -> Result<Vec<SymbolHistoryHit>, String>;
    fn get_dependency_graph(
        &self,
        repo_path: &str,
        max_files: usize,
    ) -> Result<DependencyGraphResult, String>;
}

/// Hybrid Rust engine combining pure-Rust `gitoxide` (`gix`) repository discovery,
/// object/blame inspection, and commit-graph checks with `git` CLI write/porcelain paths.
pub struct GixHybridEngine;

impl GixHybridEngine {
    fn open_gix(&self, repo_path: &str) -> Result<gix::Repository, String> {
        gix::discover(repo_path).map_err(|e| format!("gix discover failed: {e}"))
    }

    fn run_git(&self, repo_path: &str, args: &[&str]) -> Result<String, String> {
        if !Path::new(repo_path).exists() {
            return Err(format!("Repository path does not exist: {repo_path}"));
        }

        let output = Command::new("git")
            .arg("-C")
            .arg(repo_path)
            .args(args)
            .output()
            .map_err(|e| format!("Failed to spawn git: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                format!("git exited with status {}", output.status)
            } else {
                stderr
            });
        }

        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    fn try_gix_blame_file(
        &self,
        repo_path: &str,
        file_path: &str,
    ) -> Result<BlameFileResult, String> {
        let repo = self.open_gix(repo_path)?;
        let work_dir = repo
            .workdir()
            .ok_or_else(|| "Bare repositories cannot be blamed".to_string())?;
        let full = Path::new(file_path);
        let rel = if full.is_absolute() {
            full.strip_prefix(work_dir)
                .map_err(|_| "File outside repository".to_string())?
                .to_path_buf()
        } else {
            Path::new(file_path).to_path_buf()
        };
        let rel_unix = rel.to_string_lossy().replace('\\', "/");

        let head_id = repo
            .head_id()
            .map_err(|e| format!("No HEAD commit: {e}"))?
            .detach();

        let outcome = repo
            .blame_file(
                rel_unix.as_str().into(),
                head_id,
                gix::repository::blame_file::Options::default(),
            )
            .map_err(|e| format!("gix blame_file error: {e}"))?;

        let mut lines = Vec::new();
        let mut commit_meta: HashMap<
            gix::ObjectId,
            (String, String, i64, String),
        > = HashMap::new();
        let mut unique_authors = BTreeSet::new();
        let mut min_ts = i64::MAX;
        let mut max_ts = i64::MIN;

        for entry in outcome.entries {
            let oid = entry.commit_id;
            let meta = if let Some(cached) = commit_meta.get(&oid) {
                cached.clone()
            } else {
                let commit = repo
                    .find_commit(oid)
                    .map_err(|e| format!("Commit lookup failed: {e}"))?;
                let author_sig = commit.author().map_err(|e| format!("Author decode failed: {e}"))?;
                let author = author_sig.name.to_string();
                let ts = author_sig.time().map(|t| t.seconds).unwrap_or(0);
                let msg = commit
                    .message_raw_sloppy()
                    .to_string()
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                let short = oid.to_hex_with_len(8).to_string();
                let item = (short, author, ts, msg);
                commit_meta.insert(oid, item.clone());
                item
            };

            let (short, author, ts, summary) = meta;
            unique_authors.insert(author.clone());
            if ts > 0 {
                min_ts = min_ts.min(ts);
                max_ts = max_ts.max(ts);
            }

            let start_line = entry.start_in_blamed_file + 1;
            for offset in 0..entry.len.get() {
                lines.push(BlameLineInfo {
                    line: (start_line + offset) as usize,
                    hash: short.clone(),
                    author: author.clone(),
                    timestamp: ts,
                    relative_time: format_relative_unix(ts),
                    summary: summary.clone(),
                    is_uncommitted: false,
                });
            }
        }

        lines.sort_by_key(|l| l.line);
        if min_ts == i64::MAX {
            min_ts = 0;
            max_ts = 0;
        }

        Ok(BlameFileResult {
            engine_used: "gitoxide (gix)".to_string(),
            min_timestamp: min_ts,
            max_timestamp: max_ts,
            unique_authors: unique_authors.into_iter().collect(),
            lines,
        })
    }

    fn cli_blame_file(&self, repo_path: &str, file_path: &str) -> Result<BlameFileResult, String> {
        let raw = self.run_git(repo_path, &["blame", "--line-porcelain", "--", file_path])?;
        let mut lines = Vec::new();
        let mut unique_authors = BTreeSet::new();
        let mut min_ts = i64::MAX;
        let mut max_ts = i64::MIN;

        let mut cur_hash = String::new();
        let mut cur_line: usize = 0;
        let mut cur_author = String::new();
        let mut cur_ts: i64 = 0;
        let mut cur_summary = String::new();
        let mut header_meta: HashMap<String, (String, i64, String)> = HashMap::new();

        for l in raw.lines() {
            if l.starts_with('\t') {
                let is_uncommitted =
                    !cur_hash.is_empty() && cur_hash.chars().all(|c| c == '0');
                let (author, ts, summary) = if let Some(cached) = header_meta.get(&cur_hash) {
                    cached.clone()
                } else {
                    (cur_author.clone(), cur_ts, cur_summary.clone())
                };
                if !is_uncommitted && !author.is_empty() {
                    unique_authors.insert(author.clone());
                }
                if !is_uncommitted && ts > 0 {
                    min_ts = min_ts.min(ts);
                    max_ts = max_ts.max(ts);
                }
                lines.push(BlameLineInfo {
                    line: cur_line,
                    hash: cur_hash.chars().take(8).collect(),
                    author: if is_uncommitted {
                        "You".to_string()
                    } else {
                        author
                    },
                    timestamp: ts,
                    relative_time: if is_uncommitted {
                        "Uncommitted".to_string()
                    } else {
                        format_relative_unix(ts)
                    },
                    summary: if is_uncommitted {
                        "Working tree changes".to_string()
                    } else {
                        summary
                    },
                    is_uncommitted,
                });
                continue;
            }

            if let Some(val) = l.strip_prefix("author ") {
                cur_author = val.to_string();
            } else if let Some(val) = l.strip_prefix("author-time ") {
                cur_ts = val.parse().unwrap_or(0);
            } else if let Some(val) = l.strip_prefix("summary ") {
                cur_summary = val.to_string();
                header_meta.insert(
                    cur_hash.clone(),
                    (cur_author.clone(), cur_ts, cur_summary.clone()),
                );
            } else {
                let mut parts = l.split_whitespace();
                if let (Some(h), Some(_orig), Some(final_l)) =
                    (parts.next(), parts.next(), parts.next())
                {
                    if h.len() >= 40 && h.chars().all(|c| c.is_ascii_hexdigit()) {
                        cur_hash = h.to_string();
                        cur_line = final_l.parse().unwrap_or(lines.len() + 1);
                    }
                }
            }
        }

        if min_ts == i64::MAX {
            min_ts = 0;
            max_ts = 0;
        }

        Ok(BlameFileResult {
            engine_used: "git-cli-working-tree".to_string(),
            min_timestamp: min_ts,
            max_timestamp: max_ts,
            unique_authors: unique_authors.into_iter().collect(),
            lines,
        })
    }
}

impl GitEngine for GixHybridEngine {
    fn get_commit_graph(&self, params: &GraphParams) -> Result<GraphResult, String> {
        let engine_backend = if self.open_gix(&params.repo_path).is_ok() {
            "gitoxide + git".to_string()
        } else {
            "git-cli".to_string()
        };

        let mut args = vec![
            "log",
            "--topo-order",
            "--date-order",
            "--decorate=short",
            "--format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%cr%x1f%s%x1f%D%x1e",
        ];

        let skip_str = format!("--skip={}", params.skip);
        let limit_str = format!("--max-count={}", params.limit.clamp(1, 1000));
        args.push(&skip_str);
        args.push(&limit_str);

        let grep_flag;
        if !params.query.trim().is_empty() {
            grep_flag = format!("--grep={}", params.query.trim());
            args.push("--regexp-ignore-case");
            args.push(&grep_flag);
        }

        let author_flag;
        if !params.author.trim().is_empty() {
            author_flag = format!("--author={}", params.author.trim());
            args.push("--regexp-ignore-case");
            args.push(&author_flag);
        }

        let s_flag;
        if !params.code_search.trim().is_empty() {
            s_flag = format!("-S{}", params.code_search.trim());
            args.push(&s_flag);
        }

        if params.hide_merges {
            args.push("--no-merges");
        }

        let branch_ref = params.branch.trim().to_string();
        if branch_ref.is_empty() {
            if params.include_remotes {
                args.push("--all");
            } else {
                args.push("--branches");
                args.push("--tags");
            }
        } else {
            args.push(&branch_ref);
        }

        let raw = self.run_git(&params.repo_path, &args)?;
        let mut commits = parse_graph_commits(&raw);
        let (edges, max_lanes) = compute_graph_lanes(&mut commits);

        let branches = self.get_branches(&params.repo_path).unwrap_or_default();
        let stashes = self.get_stashes(&params.repo_path).unwrap_or_default();
        let worktrees = self.get_worktrees(&params.repo_path).unwrap_or_default();
        let working_changes = self
            .get_working_changes(&params.repo_path)
            .unwrap_or(WorkingChangesSummary {
                total_count: 0,
                staged_count: 0,
                unstaged_count: 0,
                untracked_count: 0,
                files: Vec::new(),
            });

        Ok(GraphResult {
            commits,
            edges,
            max_lanes,
            branches,
            stashes,
            worktrees,
            working_changes,
            engine_backend,
        })
    }

    fn get_branches(&self, repo_path: &str) -> Result<Vec<BranchInfo>, String> {
        let raw = self.run_git(
            repo_path,
            &[
                "for-each-ref",
                "--format=%(HEAD)%x1f%(refname:short)%x1f%(refname)%x1f%(objectname:short)%x1f%(upstream:track)",
                "refs/heads",
                "refs/remotes",
            ],
        )?;

        let mut branches = Vec::new();
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let parts: Vec<&str> = line.split('\x1f').collect();
            if parts.len() < 4 {
                continue;
            }
            let track = parts.get(4).copied().unwrap_or("");
            let (ahead, behind) = parse_track_counts(track);
            branches.push(BranchInfo {
                is_current: parts[0].trim() == "*",
                name: parts[1].to_string(),
                is_remote: parts[2].starts_with("refs/remotes/"),
                target: parts[3].to_string(),
                ahead,
                behind,
            });
        }
        Ok(branches)
    }

    fn get_worktrees(&self, repo_path: &str) -> Result<Vec<WorktreeInfo>, String> {
        let raw = self.run_git(repo_path, &["worktree", "list", "--porcelain"])?;
        let mut out = Vec::new();
        let mut current = WorktreeInfo {
            path: String::new(),
            branch: String::new(),
            head: String::new(),
            is_bare: false,
        };

        for line in raw.lines() {
            if line.trim().is_empty() {
                if !current.path.is_empty() {
                    out.push(current.clone());
                }
                current = WorktreeInfo {
                    path: String::new(),
                    branch: String::new(),
                    head: String::new(),
                    is_bare: false,
                };
                continue;
            }
            if let Some(p) = line.strip_prefix("worktree ") {
                current.path = p.to_string();
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                current.head = h.chars().take(8).collect();
            } else if let Some(b) = line.strip_prefix("branch ") {
                current.branch = b.strip_prefix("refs/heads/").unwrap_or(b).to_string();
            } else if line == "bare" {
                current.is_bare = true;
            }
        }
        if !current.path.is_empty() {
            out.push(current);
        }
        Ok(out)
    }

    fn get_stashes(&self, repo_path: &str) -> Result<Vec<StashInfo>, String> {
        let raw = self.run_git(
            repo_path,
            &["stash", "list", "--format=%gd%x1f%h%x1f%gs"],
        )?;
        let mut out = Vec::new();
        for (idx, line) in raw.lines().filter(|l| !l.trim().is_empty()).enumerate() {
            let parts: Vec<&str> = line.split('\x1f').collect();
            if parts.len() < 3 {
                continue;
            }
            out.push(StashInfo {
                index: idx,
                selector: parts[0].to_string(),
                hash: parts[1].to_string(),
                message: parts[2].to_string(),
            });
        }
        Ok(out)
    }

    fn get_reflog(&self, repo_path: &str, limit: usize) -> Result<Vec<ReflogEntry>, String> {
        let limit_arg = format!("-n{}", limit.clamp(1, 200));
        let raw = match self.run_git(
            repo_path,
            &["reflog", &limit_arg, "--format=%gd%x1f%h%x1f%gs%x1f%cr"],
        ) {
            Ok(out) => out,
            Err(err)
                if err.contains("does not have any commits yet")
                    || err.contains("bad default revision") =>
            {
                return Ok(Vec::new());
            }
            Err(err) => return Err(err),
        };
        let mut out = Vec::new();
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let parts: Vec<&str> = line.split('\x1f').collect();
            if parts.len() < 4 {
                continue;
            }
            let (action, msg) = match parts[2].split_once(':') {
                Some((a, m)) => (a.trim().to_string(), m.trim().to_string()),
                None => ("ref".to_string(), parts[2].to_string()),
            };
            out.push(ReflogEntry {
                selector: parts[0].to_string(),
                hash: parts[1].to_string(),
                action,
                message: msg,
                relative_time: parts[3].to_string(),
            });
        }
        Ok(out)
    }

    fn get_commit_details(&self, repo_path: &str, hash: &str) -> Result<CommitDetails, String> {
        let header_raw = self.run_git(
            repo_path,
            &[
                "show",
                "--no-patch",
                "--format=%H%x1f%an%x1f%ae%x1f%ad%x1f%s%x1f%b",
                "--date=iso",
                hash,
            ],
        )?;
        let parts: Vec<&str> = header_raw.split('\x1f').collect();
        if parts.len() < 6 {
            return Err("Unable to parse commit header".into());
        }

        let numstat_raw = self.run_git(
            repo_path,
            &["diff-tree", "--no-commit-id", "--numstat", "-r", "--root", hash],
        )?;
        let name_status_raw = self.run_git(
            repo_path,
            &[
                "diff-tree",
                "--no-commit-id",
                "--name-status",
                "-r",
                "--root",
                hash,
            ],
        )?;

        let mut statuses = HashMap::new();
        for line in name_status_raw.lines() {
            let mut cols = line.split('\t');
            if let (Some(st), Some(path)) = (cols.next(), cols.next()) {
                statuses.insert(path.to_string(), st.to_string());
            }
        }

        let mut files = Vec::new();
        for line in numstat_raw.lines().filter(|l| !l.trim().is_empty()) {
            let mut cols = line.split('\t');
            if let (Some(add_s), Some(del_s), Some(path)) = (cols.next(), cols.next(), cols.next())
            {
                files.push(ChangedFile {
                    path: path.to_string(),
                    status: statuses
                        .get(path)
                        .cloned()
                        .unwrap_or_else(|| "M".to_string()),
                    additions: add_s.parse().unwrap_or(0),
                    deletions: del_s.parse().unwrap_or(0),
                });
            }
        }

        Ok(CommitDetails {
            hash: parts[0].to_string(),
            author: parts[1].to_string(),
            email: parts[2].to_string(),
            date: parts[3].to_string(),
            subject: parts[4].to_string(),
            body: parts[5].trim().to_string(),
            files,
        })
    }

    fn get_blame_line(
        &self,
        repo_path: &str,
        file_path: &str,
        line: usize,
    ) -> Result<BlameLineInfo, String> {
        let range = format!("{line},{line}");
        let raw = self.run_git(
            repo_path,
            &["blame", "--line-porcelain", "-L", &range, "--", file_path],
        )?;

        let mut hash = String::new();
        let mut author = String::new();
        let mut summary = String::new();
        let mut author_time: i64 = 0;

        for (idx, l) in raw.lines().enumerate() {
            if idx == 0 {
                hash = l.split_whitespace().next().unwrap_or("").to_string();
            } else if let Some(val) = l.strip_prefix("author ") {
                author = val.to_string();
            } else if let Some(val) = l.strip_prefix("author-time ") {
                author_time = val.parse().unwrap_or(0);
            } else if let Some(val) = l.strip_prefix("summary ") {
                summary = val.to_string();
            }
        }

        let is_uncommitted = hash.chars().all(|c| c == '0') && !hash.is_empty();
        Ok(BlameLineInfo {
            line,
            hash: hash.chars().take(8).collect(),
            author: if is_uncommitted {
                "You".to_string()
            } else {
                author
            },
            timestamp: author_time,
            relative_time: if is_uncommitted {
                "Uncommitted".to_string()
            } else {
                format_relative_unix(author_time)
            },
            summary: if is_uncommitted {
                "Working tree changes".to_string()
            } else {
                summary
            },
            is_uncommitted,
        })
    }

    fn get_blame_file(&self, repo_path: &str, file_path: &str) -> Result<BlameFileResult, String> {
        // Check if file has uncommitted working tree changes; if clean, use pure-Rust gix blame.
        let dirty = self
            .run_git(repo_path, &["status", "--porcelain", "--", file_path])
            .unwrap_or_default();
        if dirty.trim().is_empty() {
            if let Ok(gix_res) = self.try_gix_blame_file(repo_path, file_path) {
                return Ok(gix_res);
            }
        }
        self.cli_blame_file(repo_path, file_path)
    }

    fn show_file(&self, repo_path: &str, rev: &str, file_path: &str) -> Result<String, String> {
        let spec = format!("{rev}:{file_path}");
        self.run_git(repo_path, &["show", &spec])
    }

    fn get_file_history(
        &self,
        repo_path: &str,
        file_path: &str,
        limit: usize,
    ) -> Result<Vec<FileHistoryPoint>, String> {
        let max_c = format!("--max-count={}", limit.clamp(1, 250));
        let raw = self.run_git(
            repo_path,
            &[
                "log",
                "--follow",
                "--numstat",
                &max_c,
                "--format=__COMMIT__%x1f%H%x1f%h%x1f%an%x1f%ct%x1f%cr%x1f%s",
                "--",
                file_path,
            ],
        )?;

        let mut points: Vec<FileHistoryPoint> = Vec::new();
        for line in raw.lines() {
            if let Some(rest) = line.strip_prefix("__COMMIT__\x1f") {
                let parts: Vec<&str> = rest.split('\x1f').collect();
                if parts.len() >= 6 {
                    points.push(FileHistoryPoint {
                        hash: parts[0].to_string(),
                        short_hash: parts[1].to_string(),
                        author: parts[2].to_string(),
                        timestamp: parts[3].parse().unwrap_or(0),
                        relative_time: parts[4].to_string(),
                        subject: parts[5].to_string(),
                        additions: 0,
                        deletions: 0,
                    });
                }
            } else if let Some(last) = points.last_mut() {
                let mut cols = line.split('\t');
                if let (Some(a), Some(d)) = (cols.next(), cols.next()) {
                    last.additions += a.parse::<usize>().unwrap_or(0);
                    last.deletions += d.parse::<usize>().unwrap_or(0);
                }
            }
        }
        Ok(points)
    }

    fn get_line_history(
        &self,
        repo_path: &str,
        file_path: &str,
        start_line: usize,
        end_line: usize,
        limit: usize,
    ) -> Result<Vec<LineHistoryPoint>, String> {
        let max_c = format!("--max-count={}", limit.clamp(1, 100));
        let l_arg = format!("-L{},{}:{}", start_line.max(1), end_line.max(start_line.max(1)), file_path);
        let raw = self.run_git(
            repo_path,
            &[
                "log",
                &max_c,
                "--format=__LINE_COMMIT__%x1f%H%x1f%h%x1f%an%x1f%cr%x1f%s",
                &l_arg,
            ],
        )?;

        let mut points: Vec<LineHistoryPoint> = Vec::new();
        for line in raw.lines() {
            if let Some(rest) = line.strip_prefix("__LINE_COMMIT__\x1f") {
                let parts: Vec<&str> = rest.split('\x1f').collect();
                if parts.len() >= 5 {
                    points.push(LineHistoryPoint {
                        hash: parts[0].to_string(),
                        short_hash: parts[1].to_string(),
                        author: parts[2].to_string(),
                        relative_time: parts[3].to_string(),
                        subject: parts[4].to_string(),
                        patch_snippet: String::new(),
                    });
                }
            } else if let Some(last) = points.last_mut() {
                if last.patch_snippet.len() < 1600 {
                    last.patch_snippet.push_str(line);
                    last.patch_snippet.push('\n');
                }
            }
        }
        Ok(points)
    }

    fn get_working_changes(&self, repo_path: &str) -> Result<WorkingChangesSummary, String> {
        let raw = self.run_git(repo_path, &["status", "--porcelain"])?;
        let mut files = Vec::new();
        let mut staged_count = 0usize;
        let mut unstaged_count = 0usize;
        let mut untracked_count = 0usize;

        for line in raw.lines().filter(|l| l.len() >= 4) {
            let x = line.chars().next().unwrap_or(' ');
            let y = line.chars().nth(1).unwrap_or(' ');
            let path = line[3..].trim().to_string();
            if x == '?' && y == '?' {
                untracked_count += 1;
            } else {
                if x != ' ' {
                    staged_count += 1;
                }
                if y != ' ' {
                    unstaged_count += 1;
                }
            }
            files.push(ChangedFile {
                path,
                status: format!("{x}{y}").trim().to_string(),
                additions: 0,
                deletions: 0,
            });
        }

        Ok(WorkingChangesSummary {
            total_count: files.len(),
            staged_count,
            unstaged_count,
            untracked_count,
            files,
        })
    }

    fn fetch_all(&self, repo_path: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["fetch", "--all", "--prune"])?;
        Ok(ActionResult {
            ok: true,
            message: "Fetched all remotes and pruned stale branches.".to_string(),
        })
    }

    fn merge_ref(&self, repo_path: &str, target: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["merge", target])?;
        Ok(ActionResult {
            ok: true,
            message: format!("Merged {target} into current branch."),
        })
    }

    fn rebase_onto(&self, repo_path: &str, target: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["rebase", target])?;
        Ok(ActionResult {
            ok: true,
            message: format!("Rebased current branch onto {target}."),
        })
    }

    fn stash_save(&self, repo_path: &str, message: &str) -> Result<ActionResult, String> {
        if message.trim().is_empty() {
            self.run_git(repo_path, &["stash", "push", "-u"])?;
        } else {
            self.run_git(repo_path, &["stash", "push", "-u", "-m", message.trim()])?;
        }
        Ok(ActionResult {
            ok: true,
            message: "Saved uncommitted changes to stash.".to_string(),
        })
    }

    fn stash_op(&self, repo_path: &str, op: &str, selector: &str) -> Result<ActionResult, String> {
        let sub = match op {
            "pop" => "pop",
            "drop" => "drop",
            _ => "apply",
        };
        if selector.trim().is_empty() {
            self.run_git(repo_path, &["stash", sub])?;
        } else {
            self.run_git(repo_path, &["stash", sub, selector.trim()])?;
        }
        Ok(ActionResult {
            ok: true,
            message: format!("Stash {sub} completed ({selector})."),
        })
    }

    fn clean_untracked(&self, repo_path: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["clean", "-fd"])?;
        Ok(ActionResult {
            ok: true,
            message: "Removed untracked files and directories.".to_string(),
        })
    }

    fn discard_all(&self, repo_path: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["checkout", "--", "."])?;
        Ok(ActionResult {
            ok: true,
            message: "Discarded unstaged modifications.".to_string(),
        })
    }

    fn compare_refs(
        &self,
        repo_path: &str,
        base: &str,
        target: &str,
    ) -> Result<CompareResult, String> {
        let rev_range = format!("{base}...{target}");
        let counts_raw = self
            .run_git(repo_path, &["rev-list", "--left-right", "--count", &rev_range])
            .unwrap_or_else(|_| "0\t0".to_string());
        let mut count_cols = counts_raw.split_whitespace();
        let behind = count_cols.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        let ahead = count_cols.next().and_then(|s| s.parse().ok()).unwrap_or(0);

        let diff_range = format!("{base}..{target}");
        let numstat_raw = self.run_git(repo_path, &["diff", "--numstat", &diff_range])?;
        let status_raw = self.run_git(repo_path, &["diff", "--name-status", &diff_range])?;

        let mut statuses = HashMap::new();
        for line in status_raw.lines() {
            let mut cols = line.split('\t');
            if let (Some(st), Some(p)) = (cols.next(), cols.next()) {
                statuses.insert(p.to_string(), st.to_string());
            }
        }

        let mut files = Vec::new();
        for line in numstat_raw.lines().filter(|l| !l.trim().is_empty()) {
            let mut cols = line.split('\t');
            if let (Some(a), Some(d), Some(p)) = (cols.next(), cols.next(), cols.next()) {
                files.push(ChangedFile {
                    path: p.to_string(),
                    status: statuses.get(p).cloned().unwrap_or_else(|| "M".to_string()),
                    additions: a.parse().unwrap_or(0),
                    deletions: d.parse().unwrap_or(0),
                });
            }
        }

        let log_raw = self.run_git(
            repo_path,
            &[
                "log",
                "--max-count=80",
                "--format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%cr%x1f%s%x1f%D%x1e",
                &diff_range,
            ],
        )?;
        let commits = parse_graph_commits(&log_raw);

        Ok(CompareResult {
            base: base.to_string(),
            target: target.to_string(),
            ahead,
            behind,
            files,
            commits,
        })
    }

    fn check_merge_tree(
        &self,
        repo_path: &str,
        base: &str,
        target: &str,
    ) -> Result<MergeTreeResult, String> {
        let output = Command::new("git")
            .arg("-C")
            .arg(repo_path)
            .args(["merge-tree", "--write-tree", "--name-only", base, target])
            .output()
            .map_err(|e| format!("Failed to spawn git merge-tree: {e}"))?;

        let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
        let mut lines = stdout.lines();
        let tree_oid = lines.next().unwrap_or("").trim().to_string();

        if output.status.success() {
            return Ok(MergeTreeResult {
                has_conflicts: false,
                tree_oid,
                conflicting_files: Vec::new(),
                summary: format!("Clean merge between {base} and {target}"),
            });
        }

        let mut files = Vec::new();
        for l in lines {
            let t = l.trim();
            if t.is_empty() || t.starts_with("CONFLICT") {
                continue;
            }
            files.push(t.to_string());
        }
        let count = files.len();
        Ok(MergeTreeResult {
            has_conflicts: true,
            tree_oid,
            conflicting_files: files,
            summary: format!("{count} potential conflicting file(s) detected between {base} and {target}"),
        })
    }

    fn get_rebase_state(&self, repo_path: &str) -> Result<RebaseStateResult, String> {
        let git_dir = self
            .run_git(repo_path, &["rev-parse", "--git-dir"])
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| ".git".to_string());
        let resolved_git = if Path::new(&git_dir).is_absolute() {
            Path::new(&git_dir).to_path_buf()
        } else {
            Path::new(repo_path).join(&git_dir)
        };

        let rebase_merge = resolved_git.join("rebase-merge");
        let rebase_apply = resolved_git.join("rebase-apply");
        let in_progress = rebase_merge.exists() || rebase_apply.exists();

        let step = if rebase_merge.exists() {
            let msgnum = fs::read_to_string(rebase_merge.join("msgnum")).unwrap_or_default();
            let end = fs::read_to_string(rebase_merge.join("end")).unwrap_or_default();
            if !msgnum.trim().is_empty() && !end.trim().is_empty() {
                format!("Step {} of {}", msgnum.trim(), end.trim())
            } else {
                "Rebase in progress".to_string()
            }
        } else if rebase_apply.exists() {
            "Rebase apply in progress".to_string()
        } else {
            "Idle".to_string()
        };

        let unmerged = self
            .run_git(repo_path, &["diff", "--name-only", "--diff-filter=U"])
            .unwrap_or_default();
        let mut conflicts = Vec::new();
        for path in unmerged.lines().filter(|l| !l.trim().is_empty()) {
            let full = Path::new(repo_path).join(path);
            let count = fs::read_to_string(&full)
                .map(|c| c.matches("<<<<<<<").count().max(1))
                .unwrap_or(1);
            conflicts.push(RebaseConflictFile {
                path: path.to_string(),
                conflict_count: count,
            });
        }

        Ok(RebaseStateResult {
            in_progress,
            step,
            conflicts,
        })
    }

    fn get_repo_health(&self, repo_path: &str) -> Result<RepoHealthResult, String> {
        let repo_name = Path::new(repo_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("repository")
            .to_string();

        let count_raw = self
            .run_git(repo_path, &["count-objects", "-v"])
            .unwrap_or_default();
        let mut loose = 0usize;
        let mut packed = 0usize;
        let mut pack_size_kb = 0usize;

        for l in count_raw.lines() {
            if let Some(v) = l.strip_prefix("count: ") {
                loose = v.trim().parse().unwrap_or(0);
            } else if let Some(v) = l.strip_prefix("in-pack: ") {
                packed = v.trim().parse().unwrap_or(0);
            } else if let Some(v) = l.strip_prefix("size-pack: ") {
                pack_size_kb = v.trim().parse().unwrap_or(0);
            }
        }

        let has_commit_graph = self
            .open_gix(repo_path)
            .ok()
            .map(|r| r.git_dir().join("objects/info/commit-graph").exists())
            .unwrap_or(false);

        let branch_count = self.get_branches(repo_path).map(|b| b.len()).unwrap_or(0);

        let recommendation = if !has_commit_graph {
            "Write a commit-graph file to speed up Commit Graph & blame queries.".to_string()
        } else if loose > 500 {
            "High loose object count detected; run Git maintenance to repack.".to_string()
        } else {
            "Repository index and packfiles are healthy.".to_string()
        };

        Ok(RepoHealthResult {
            repo_name,
            loose_objects: loose,
            packed_objects: packed,
            pack_size_kb,
            has_commit_graph,
            branch_count,
            recommendation,
        })
    }

    fn run_maintenance(&self, repo_path: &str) -> Result<ActionResult, String> {
        self.run_git(
            repo_path,
            &["commit-graph", "write", "--reachable", "--changed-paths"],
        )?;
        self.run_git(repo_path, &["gc", "--auto"])?;
        Ok(ActionResult {
            ok: true,
            message: "Updated commit-graph index and ran git gc --auto.".to_string(),
        })
    }

    fn checkout(&self, repo_path: &str, target: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["checkout", target])?;
        Ok(ActionResult {
            ok: true,
            message: format!("Checked out {target}"),
        })
    }

    fn create_branch(
        &self,
        repo_path: &str,
        name: &str,
        target: &str,
    ) -> Result<ActionResult, String> {
        if target.trim().is_empty() {
            self.run_git(repo_path, &["branch", name])?;
        } else {
            self.run_git(repo_path, &["branch", name, target])?;
        }
        Ok(ActionResult {
            ok: true,
            message: format!("Created branch {name}"),
        })
    }

    fn create_tag(
        &self,
        repo_path: &str,
        name: &str,
        target: &str,
    ) -> Result<ActionResult, String> {
        if target.trim().is_empty() {
            self.run_git(repo_path, &["tag", name])?;
        } else {
            self.run_git(repo_path, &["tag", name, target])?;
        }
        Ok(ActionResult {
            ok: true,
            message: format!("Created tag {name}"),
        })
    }

    fn cherry_pick(&self, repo_path: &str, hash: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["cherry-pick", hash])?;
        Ok(ActionResult {
            ok: true,
            message: format!("Cherry-picked {}", &hash[..hash.len().min(8)]),
        })
    }

    fn revert_commit(&self, repo_path: &str, hash: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["revert", "--no-edit", hash])?;
        Ok(ActionResult {
            ok: true,
            message: format!("Reverted {}", &hash[..hash.len().min(8)]),
        })
    }

    fn reset_to(&self, repo_path: &str, target: &str, mode: &str) -> Result<ActionResult, String> {
        let flag = match mode {
            "soft" => "--soft",
            "hard" => "--hard",
            _ => "--mixed",
        };
        self.run_git(repo_path, &["reset", flag, target])?;
        Ok(ActionResult {
            ok: true,
            message: format!("Reset ({mode}) to {target}"),
        })
    }

    fn create_worktree(
        &self,
        repo_path: &str,
        worktree_path: &str,
        branch: &str,
        create_branch: bool,
    ) -> Result<ActionResult, String> {
        if create_branch {
            self.run_git(
                repo_path,
                &["worktree", "add", "-b", branch, worktree_path],
            )?;
        } else if !branch.trim().is_empty() {
            self.run_git(repo_path, &["worktree", "add", worktree_path, branch])?;
        } else {
            self.run_git(repo_path, &["worktree", "add", worktree_path])?;
        }
        Ok(ActionResult {
            ok: true,
            message: format!("Created worktree at {worktree_path}"),
        })
    }

    fn remove_worktree(&self, repo_path: &str, worktree_path: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["worktree", "remove", worktree_path])?;
        Ok(ActionResult {
            ok: true,
            message: format!("Removed worktree {worktree_path}"),
        })
    }

    fn export_patch(&self, repo_path: &str, hash: &str) -> Result<String, String> {
        self.run_git(repo_path, &["format-patch", "-1", "--stdout", hash])
    }

    fn apply_patch(&self, repo_path: &str, patch_content: &str) -> Result<ActionResult, String> {
        use std::io::Write;
        use std::process::Stdio;

        let mut child = Command::new("git")
            .arg("-C")
            .arg(repo_path)
            .args(["apply", "--3way"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to spawn git apply: {e}"))?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(patch_content.as_bytes())
                .map_err(|e| format!("Failed to write patch stdin: {e}"))?;
        }

        let output = child
            .wait_with_output()
            .map_err(|e| format!("git apply failed: {e}"))?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        Ok(ActionResult {
            ok: true,
            message: "Applied patch to working tree".to_string(),
        })
    }

    fn get_staged_diff(&self, repo_path: &str) -> Result<String, String> {
        let staged = self.run_git(repo_path, &["diff", "--cached"])?;
        if !staged.trim().is_empty() {
            return Ok(staged);
        }
        self.run_git(repo_path, &["diff"])
    }

    fn create_commit(&self, repo_path: &str, message: &str) -> Result<ActionResult, String> {
        self.run_git(repo_path, &["commit", "-m", message])?;
        Ok(ActionResult {
            ok: true,
            message: "Created commit".to_string(),
        })
    }

    fn scan_conflicts(&self, repo_path: &str, file_path: &str) -> Result<ConflictScanResult, String> {
        let unmerged = self
            .run_git(repo_path, &["diff", "--name-only", "--diff-filter=U"])
            .unwrap_or_default();

        let mut conflicted_files = Vec::new();
        for p in unmerged.lines().filter(|l| !l.trim().is_empty()) {
            let full = Path::new(repo_path).join(p);
            let count = fs::read_to_string(&full)
                .map(|c| c.matches("<<<<<<<").count())
                .unwrap_or(0);
            conflicted_files.push(RebaseConflictFile {
                path: p.to_string(),
                conflict_count: count.max(1),
            });
        }

        let active_file = if !file_path.trim().is_empty() {
            file_path.trim().replace('\\', "/")
        } else {
            conflicted_files
                .first()
                .map(|c| c.path.clone())
                .unwrap_or_default()
        };

        if active_file.is_empty() {
            return Ok(ConflictScanResult {
                conflicted_files,
                active_file: String::new(),
                raw_content: String::new(),
                base_file_content: String::new(),
                hunks: Vec::new(),
            });
        }

        let full_active = Path::new(repo_path).join(&active_file);
        let raw_content = fs::read_to_string(&full_active)
            .map_err(|e| format!("Failed to read {active_file}: {e}"))?;
        let base_spec = format!(":1:{active_file}");
        let base_file_content = self
            .run_git(repo_path, &["show", &base_spec])
            .unwrap_or_default();
        let hunks = parse_conflict_hunks(&raw_content);

        Ok(ConflictScanResult {
            conflicted_files,
            active_file,
            raw_content,
            base_file_content,
            hunks,
        })
    }

    fn resolve_conflict(
        &self,
        repo_path: &str,
        file_path: &str,
        content: &str,
        stage: bool,
    ) -> Result<ActionResult, String> {
        let rel = file_path.trim().replace('\\', "/");
        if rel.is_empty() || rel.contains("..") {
            return Err("Invalid conflict file path".to_string());
        }
        let target = Path::new(repo_path).join(&rel);
        fs::write(&target, content).map_err(|e| format!("Failed to write {rel}: {e}"))?;
        if stage {
            self.run_git(repo_path, &["add", "--", &rel])?;
            return Ok(ActionResult {
                ok: true,
                message: format!("Saved and staged resolved file: {rel}"),
            });
        }
        Ok(ActionResult {
            ok: true,
            message: format!("Saved resolution to {rel}"),
        })
    }

    fn get_symbol_history(
        &self,
        repo_path: &str,
        symbol: &str,
        file_path: &str,
        limit: usize,
    ) -> Result<Vec<SymbolHistoryHit>, String> {
        let sym = symbol.trim();
        if sym.is_empty() {
            return Ok(Vec::new());
        }
        let max_c = format!("--max-count={}", limit.clamp(1, 150));
        let s_flag = format!("-S{sym}");
        let mut args = vec![
            "log",
            &max_c,
            "--numstat",
            &s_flag,
            "--format=__SYM__%x1f%H%x1f%h%x1f%an%x1f%cr%x1f%s",
        ];
        let trimmed_file = file_path.trim().replace('\\', "/");
        if !trimmed_file.is_empty() {
            args.push("--");
            args.push(&trimmed_file);
        }

        let raw = self.run_git(repo_path, &args)?;
        let mut hits: Vec<SymbolHistoryHit> = Vec::new();
        for line in raw.lines() {
            if let Some(rest) = line.strip_prefix("__SYM__\x1f") {
                let parts: Vec<&str> = rest.split('\x1f').collect();
                if parts.len() >= 5 {
                    hits.push(SymbolHistoryHit {
                        hash: parts[0].to_string(),
                        short_hash: parts[1].to_string(),
                        author: parts[2].to_string(),
                        relative_time: parts[3].to_string(),
                        subject: parts[4].to_string(),
                        files: Vec::new(),
                    });
                }
            } else if let Some(last) = hits.last_mut() {
                let mut cols = line.split('\t');
                if let (Some(a), Some(d), Some(p)) = (cols.next(), cols.next(), cols.next()) {
                    last.files.push(ChangedFile {
                        path: p.to_string(),
                        status: "M".to_string(),
                        additions: a.parse().unwrap_or(0),
                        deletions: d.parse().unwrap_or(0),
                    });
                }
            }
        }
        Ok(hits)
    }

    fn get_dependency_graph(
        &self,
        repo_path: &str,
        max_files: usize,
    ) -> Result<DependencyGraphResult, String> {
        let ls_raw = self.run_git(repo_path, &["ls-files"])?;
        let source_files: Vec<String> = ls_raw
            .lines()
            .map(|l| l.trim().replace('\\', "/"))
            .filter(|p| is_graph_source_file(p))
            .take(max_files.clamp(10, 300))
            .collect();

        let file_set: BTreeSet<String> = source_files.iter().cloned().collect();

        // Collect recent commit churn counts per file.
        let churn_raw = self
            .run_git(repo_path, &["log", "--max-count=200", "--name-only", "--format="])
            .unwrap_or_default();
        let mut churn_map: HashMap<String, usize> = HashMap::new();
        for line in churn_raw.lines().map(|l| l.trim()).filter(|l| !l.is_empty()) {
            *churn_map.entry(line.to_string()).or_insert(0) += 1;
        }

        let mut edges: Vec<DependencyEdge> = Vec::new();
        let mut edge_dedup: BTreeSet<(String, String)> = BTreeSet::new();
        let mut in_deg: HashMap<String, usize> = HashMap::new();
        let mut out_deg: HashMap<String, usize> = HashMap::new();

        for rel in &source_files {
            let full = Path::new(repo_path).join(rel);
            let content = match fs::read_to_string(&full) {
                Ok(c) => c,
                Err(_) => continue,
            };
            for target in extract_file_dependencies(rel, &content, &file_set) {
                if &target != rel && edge_dedup.insert((rel.clone(), target.clone())) {
                    *out_deg.entry(rel.clone()).or_insert(0) += 1;
                    *in_deg.entry(target.clone()).or_insert(0) += 1;
                    edges.push(DependencyEdge {
                        from: rel.clone(),
                        to: target,
                    });
                }
            }
        }

        let nodes: Vec<DependencyNode> = source_files
            .iter()
            .map(|rel| {
                let label = Path::new(rel)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(rel)
                    .to_string();
                let group = rel
                    .split('/')
                    .next()
                    .unwrap_or("root")
                    .to_string();
                DependencyNode {
                    id: rel.clone(),
                    label,
                    group,
                    churn_count: *churn_map.get(rel).unwrap_or(&0),
                    in_degree: *in_deg.get(rel).unwrap_or(&0),
                    out_degree: *out_deg.get(rel).unwrap_or(&0),
                }
            })
            .collect();

        Ok(DependencyGraphResult {
            total_files: nodes.len(),
            nodes,
            edges,
        })
    }
}

fn is_graph_source_file(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    (lower.ends_with(".ts")
        || lower.ends_with(".tsx")
        || lower.ends_with(".js")
        || lower.ends_with(".jsx")
        || lower.ends_with(".mjs")
        || lower.ends_with(".rs")
        || lower.ends_with(".py")
        || lower.ends_with(".go"))
        && !lower.ends_with(".d.ts")
        && !lower.contains("node_modules/")
        && !lower.contains("/target/")
}

pub fn extract_file_dependencies(
    rel_path: &str,
    content: &str,
    known_files: &BTreeSet<String>,
) -> Vec<String> {
    let mut deps = Vec::new();
    let dir = Path::new(rel_path)
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();

    for line in content.lines() {
        let trimmed = line.trim();

        // JS / TS relative imports: import ... from './foo' or require('./foo')
        if let Some(spec) = extract_quoted_relative(trimmed) {
            let candidate = normalize_rel_join(&dir, &spec);
            for ext in ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", "/index.ts", "/index.js"] {
                let with_ext = format!("{candidate}{ext}");
                if known_files.contains(&with_ext) {
                    deps.push(with_ext);
                    break;
                }
            }
        }

        // Rust: mod foo; or use crate::foo
        if let Some(rest) = trimmed.strip_prefix("mod ") {
            if let Some(mod_name) = rest.strip_suffix(';').map(|s| s.trim()) {
                for cand in [
                    format!("{dir}/{mod_name}.rs"),
                    format!("{dir}/{mod_name}/mod.rs"),
                ] {
                    let clean = cand.trim_start_matches('/').to_string();
                    if known_files.contains(&clean) {
                        deps.push(clean);
                        break;
                    }
                }
            }
        } else if let Some(idx) = trimmed.find("use crate::") {
            let rest = &trimmed[idx + "use crate::".len()..];
            let seg = rest
                .split(|c: char| c == ':' || c == ';' || c == '{' || c.is_whitespace())
                .next()
                .unwrap_or("");
            if !seg.is_empty() {
                for cand in [
                    format!("rust/src/{seg}.rs"),
                    format!("src/{seg}.rs"),
                    format!("rust/src/{seg}/mod.rs"),
                ] {
                    if known_files.contains(&cand) {
                        deps.push(cand);
                        break;
                    }
                }
            }
        }
    }

    deps
}

fn extract_quoted_relative(line: &str) -> Option<String> {
    if !(line.contains("from ") || line.contains("import ") || line.contains("require(")) {
        return None;
    }
    for quote in ['\'', '"'] {
        let pattern = format!("{quote}.");
        if let Some(start) = line.find(&pattern) {
            let after = &line[start + 1..];
            if let Some(end) = after.find(quote) {
                return Some(after[..end].to_string());
            }
        }
    }
    None
}

fn normalize_rel_join(base_dir: &str, rel_spec: &str) -> String {
    let mut parts: Vec<String> = base_dir
        .split('/')
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    for seg in rel_spec.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            parts.pop();
        } else {
            parts.push(seg.to_string());
        }
    }
    parts.join("/")
}

pub fn parse_conflict_hunks(text: &str) -> Vec<ConflictHunk> {
    let mut hunks = Vec::new();
    let lines: Vec<&str> = text.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        if let Some(ours_lbl) = lines[i].strip_prefix("<<<<<<<") {
            let start_line = i;
            let ours_label = ours_lbl.trim().to_string();
            let mut ours_lines = Vec::new();
            let mut base_lines = Vec::new();
            let mut theirs_lines = Vec::new();
            let mut section = 0; // 0 = ours, 1 = base, 2 = theirs
            let mut end_line = i;
            let mut theirs_label = String::new();
            let mut closed = false;

            i += 1;
            while i < lines.len() {
                if lines[i].starts_with("|||||||") && section == 0 {
                    section = 1;
                } else if lines[i].starts_with("=======") && section != 2 {
                    section = 2;
                } else if let Some(th_lbl) = lines[i].strip_prefix(">>>>>>>") {
                    theirs_label = th_lbl.trim().to_string();
                    end_line = i;
                    closed = true;
                    break;
                } else {
                    match section {
                        0 => ours_lines.push(lines[i]),
                        1 => base_lines.push(lines[i]),
                        _ => theirs_lines.push(lines[i]),
                    }
                }
                i += 1;
            }

            if closed {
                let idx = hunks.len();
                hunks.push(ConflictHunk {
                    index: idx,
                    start_line,
                    end_line,
                    ours_label,
                    theirs_label,
                    ours: ours_lines.join("\n"),
                    base: base_lines.join("\n"),
                    theirs: theirs_lines.join("\n"),
                });
            }
        }
        i += 1;
    }

    hunks
}

fn parse_track_counts(track: &str) -> (usize, usize) {
    let mut ahead = 0;
    let mut behind = 0;
    for part in track.trim_matches(|c| c == '[' || c == ']').split(',') {
        let t = part.trim();
        if let Some(n) = t.strip_prefix("ahead ") {
            ahead = n.trim().parse().unwrap_or(0);
        } else if let Some(n) = t.strip_prefix("behind ") {
            behind = n.trim().parse().unwrap_or(0);
        }
    }
    (ahead, behind)
}

fn parse_graph_commits(raw: &str) -> Vec<GraphCommit> {
    let mut commits = Vec::new();
    for rec in raw.split('\x1e') {
        let rec = rec.trim_matches(|c| c == '\n' || c == '\r');
        if rec.is_empty() {
            continue;
        }
        let parts: Vec<&str> = rec.split('\x1f').collect();
        if parts.len() < 9 {
            continue;
        }
        let parents: Vec<String> = parts[2]
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        let refs_raw = parts[8].trim();
        let is_head = refs_raw.contains("HEAD ->") || refs_raw == "HEAD";
        let refs: Vec<String> = if refs_raw.is_empty() {
            Vec::new()
        } else {
            refs_raw
                .split(", ")
                .map(|r| r.trim().to_string())
                .filter(|r| !r.is_empty())
                .collect()
        };

        commits.push(GraphCommit {
            hash: parts[0].to_string(),
            short_hash: parts[1].to_string(),
            parents,
            author: parts[3].to_string(),
            email: parts[4].to_string(),
            timestamp: parts[5].parse().unwrap_or(0),
            relative_time: parts[6].to_string(),
            subject: parts[7].to_string(),
            refs,
            lane: 0,
            color_index: 0,
            is_head,
        });
    }
    commits
}

pub fn compute_graph_lanes(commits: &mut [GraphCommit]) -> (Vec<GraphEdge>, usize) {
    let mut row_by_hash = HashMap::with_capacity(commits.len());
    for (idx, c) in commits.iter().enumerate() {
        row_by_hash.insert(c.hash.clone(), idx);
    }

    let mut active_lanes: Vec<Option<(String, usize)>> = Vec::new();
    let mut next_color: usize = 0;
    let mut max_lanes: usize = 1;
    let mut edges = Vec::new();

    for row in 0..commits.len() {
        let hash = commits[row].hash.clone();
        let parents = commits[row].parents.clone();

        let mut lane_idx = active_lanes
            .iter()
            .position(|slot| matches!(slot, Some((h, _)) if h == &hash));

        let color_index = if let Some(idx) = lane_idx {
            active_lanes[idx].as_ref().map(|(_, c)| *c).unwrap_or(0)
        } else {
            let free = active_lanes.iter().position(|slot| slot.is_none());
            let c = next_color;
            next_color = (next_color + 1) % 8;
            match free {
                Some(idx) => {
                    lane_idx = Some(idx);
                    active_lanes[idx] = Some((hash.clone(), c));
                }
                None => {
                    lane_idx = Some(active_lanes.len());
                    active_lanes.push(Some((hash.clone(), c)));
                }
            }
            c
        };

        let lane = lane_idx.unwrap_or(0);
        commits[row].lane = lane;
        commits[row].color_index = color_index;

        for (idx, slot) in active_lanes.iter_mut().enumerate() {
            if idx != lane && matches!(slot, Some((h, _)) if h == &hash) {
                *slot = None;
            }
        }

        if let Some(first_parent) = parents.first() {
            active_lanes[lane] = Some((first_parent.clone(), color_index));
            if let Some(&to_row) = row_by_hash.get(first_parent) {
                edges.push(GraphEdge {
                    from_row: row,
                    from_lane: lane,
                    to_row,
                    to_lane: lane,
                    color_index,
                });
            }
        } else {
            active_lanes[lane] = None;
        }

        for extra_parent in parents.iter().skip(1) {
            let existing = active_lanes
                .iter()
                .position(|slot| matches!(slot, Some((h, _)) if h == extra_parent));

            let (p_lane, p_color) = if let Some(idx) = existing {
                (
                    idx,
                    active_lanes[idx]
                        .as_ref()
                        .map(|(_, c)| *c)
                        .unwrap_or(color_index),
                )
            } else {
                let free = active_lanes.iter().position(|slot| slot.is_none());
                let c = next_color;
                next_color = (next_color + 1) % 8;
                let idx = match free {
                    Some(i) => {
                        active_lanes[i] = Some((extra_parent.clone(), c));
                        i
                    }
                    None => {
                        active_lanes.push(Some((extra_parent.clone(), c)));
                        active_lanes.len() - 1
                    }
                };
                (idx, c)
            };

            if let Some(&to_row) = row_by_hash.get(extra_parent) {
                edges.push(GraphEdge {
                    from_row: row,
                    from_lane: lane,
                    to_row,
                    to_lane: p_lane,
                    color_index: p_color,
                });
            }
        }

        while matches!(active_lanes.last(), Some(None)) {
            active_lanes.pop();
        }
        max_lanes = max_lanes.max(active_lanes.len()).max(lane + 1);
    }

    (edges, max_lanes)
}

fn format_relative_unix(unix_secs: i64) -> String {
    if unix_secs <= 0 {
        return "unknown".to_string();
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(unix_secs);
    let diff = (now - unix_secs).max(0);
    if diff < 60 {
        "just now".to_string()
    } else if diff < 3600 {
        format!("{}m ago", diff / 60)
    } else if diff < 86400 {
        format!("{}h ago", diff / 3600)
    } else if diff < 2_592_000 {
        format!("{}d ago", diff / 86400)
    } else if diff < 31_536_000 {
        format!("{}mo ago", diff / 2_592_000)
    } else {
        format!("{}y ago", diff / 31_536_000)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assigns_lanes_for_branch_and_merge() {
        let mut commits = vec![
            GraphCommit {
                hash: "m1".into(),
                short_hash: "m1".into(),
                parents: vec!["a2".into(), "b1".into()],
                author: "Dev".into(),
                email: "d@e.com".into(),
                timestamp: 3,
                relative_time: "1m ago".into(),
                subject: "Merge feature".into(),
                refs: vec!["HEAD -> main".into()],
                lane: 0,
                color_index: 0,
                is_head: true,
            },
            GraphCommit {
                hash: "b1".into(),
                short_hash: "b1".into(),
                parents: vec!["a1".into()],
                author: "Dev".into(),
                email: "d@e.com".into(),
                timestamp: 2,
                relative_time: "2m ago".into(),
                subject: "Feature work".into(),
                refs: vec![],
                lane: 0,
                color_index: 0,
                is_head: false,
            },
            GraphCommit {
                hash: "a2".into(),
                short_hash: "a2".into(),
                parents: vec!["a1".into()],
                author: "Dev".into(),
                email: "d@e.com".into(),
                timestamp: 2,
                relative_time: "2m ago".into(),
                subject: "Main work".into(),
                refs: vec![],
                lane: 0,
                color_index: 0,
                is_head: false,
            },
            GraphCommit {
                hash: "a1".into(),
                short_hash: "a1".into(),
                parents: vec![],
                author: "Dev".into(),
                email: "d@e.com".into(),
                timestamp: 1,
                relative_time: "3m ago".into(),
                subject: "Root".into(),
                refs: vec![],
                lane: 0,
                color_index: 0,
                is_head: false,
            },
        ];

        let (edges, max_lanes) = compute_graph_lanes(&mut commits);
        assert!(max_lanes >= 2);
        assert_eq!(commits[0].lane, 0);
        assert_eq!(commits[1].lane, 1);
        assert!(!edges.is_empty());
    }

    #[test]
    fn parses_track_ahead_behind() {
        assert_eq!(parse_track_counts("[ahead 3, behind 2]"), (3, 2));
        assert_eq!(parse_track_counts("[ahead 1]"), (1, 0));
        assert_eq!(parse_track_counts(""), (0, 0));
    }

    #[test]
    fn parses_two_way_and_diff3_conflicts() {
        let sample = [
            "fn main() {",
            "<<<<<<< HEAD",
            "    println!(\"ours\");",
            "||||||| merged common ancestors",
            "    println!(\"base\");",
            "=======",
            "    println!(\"theirs\");",
            ">>>>>>> feat/branch",
            "}",
        ]
        .join("\n");

        let hunks = parse_conflict_hunks(&sample);
        assert_eq!(hunks.len(), 1);
        assert_eq!(hunks[0].ours_label, "HEAD");
        assert_eq!(hunks[0].theirs_label, "feat/branch");
        assert_eq!(hunks[0].ours, "    println!(\"ours\");");
        assert_eq!(hunks[0].base, "    println!(\"base\");");
        assert_eq!(hunks[0].theirs, "    println!(\"theirs\");");
    }

    #[test]
    fn extracts_ts_and_rust_dependencies() {
        let mut known = BTreeSet::new();
        known.insert("src/extension.ts".to_string());
        known.insert("src/core/rustClient.ts".to_string());
        known.insert("rust/src/main.rs".to_string());
        known.insert("rust/src/protocol.rs".to_string());

        let ts_deps = extract_file_dependencies(
            "src/extension.ts",
            "import { RustSidecarClient } from './core/rustClient';",
            &known,
        );
        assert_eq!(ts_deps, vec!["src/core/rustClient.ts".to_string()]);

        let rs_deps = extract_file_dependencies("rust/src/main.rs", "mod protocol;", &known);
        assert_eq!(rs_deps, vec!["rust/src/protocol.rs".to_string()]);
    }
}
