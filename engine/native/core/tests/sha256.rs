// SPDX-License-Identifier: AGPL-3.0-or-later

//! Repositories whose object names are SHA-256 (`git init --object-format=sha256`), read by the
//! engine against what `git` itself reports for the same questions.
//!
//! Before RM1 every such read failed to open and fell back to the CLI, and Statistics — which
//! has no CLI path — failed outright. Each test here pins one read end to end on a real SHA-256
//! fixture, once plainly and once with a commit-graph file, plus the classification of a
//! repository whose format the engine still cannot read.

#[macro_use]
mod common;

use std::process::Command;

use ggl_core::blame::read_blame;
use ggl_core::error::ErrorKind;
use ggl_core::log::{self, WalkOptions};
use ggl_core::merged::merged_branches;
use ggl_core::reflog::read_reflog;
use ggl_core::repository::Repo;
use ggl_core::search::search_commits;
use ggl_core::types::{CommitOrdering, LogOptions, SearchOptions};
use ggl_core::worktrees::list_worktrees;
use ggl_core::{details, diff, graph, stats};

use common::TestRepo;

/// Does the local `git` create SHA-256 repositories?
fn sha256_supported() -> bool {
    let dir = tempfile::tempdir().expect("could not create a temporary directory");
    Command::new("git")
        .args(["init", "--quiet", "--object-format=sha256"])
        .current_dir(dir.path())
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .is_ok_and(|out| out.status.success())
}

macro_rules! require_sha256 {
    () => {
        require_git!();
        if !sha256_supported() {
            eprintln!("skipping: this git does not support --object-format=sha256");
            return;
        }
    };
}

/// The fixture's commits, by name.
struct Fixture {
    repo: TestRepo,
    first: String,
    side: String,
    main: String,
    merge: String,
    tip: String,
}

/// main: first alpha ── main gamma ── merge delta ── tip epsilon (tag v1 on the merge)
/// side: first alpha ── side beta ──┘
///
/// Two authors, one merge, one tag, and a file whose lines come from three commits, so every
/// read has something distinct to report. The fixture clock ticks, so author and committer
/// dates increase together and every ordering has one exact answer.
fn fixture() -> Fixture {
    let mut repo = TestRepo::new_with_object_format("sha256");
    let first = repo.commit_file("a.txt", "l1\nl2\nl3\nl4\nl5\n", "first alpha");
    repo.git(&["checkout", "--quiet", "-b", "side"]);
    let side = repo.commit_file("a.txt", "l1\nl2\nside\nl4\nl5\n", "side beta");
    repo.git(&["checkout", "--quiet", "main"]);
    repo.write("b.txt", "bee\n");
    let main = repo.commit_as("Other Author", "other@example.com", "main gamma");
    repo.git(&["merge", "--quiet", "--no-ff", "-m", "merge delta", "side"]);
    let merge = repo.head();
    repo.git(&["tag", "v1"]);
    let tip = repo.commit_file("a.txt", "l1\nl2\nside\nl4\nl5\nl6\n", "tip epsilon");
    Fixture {
        repo,
        first,
        side,
        main,
        merge,
        tip,
    }
}

fn open(repo: &TestRepo) -> Repo {
    Repo::discover(repo.path()).expect("the engine must open a SHA-256 repository")
}

fn walk_hashes(engine: &Repo, ordering: CommitOrdering) -> Vec<String> {
    let tips = log::all_tips(engine, true, true).expect("could not resolve the tips");
    let options = WalkOptions {
        limit: 100,
        ordering,
        ..Default::default()
    };
    log::walk(engine, &tips, &options)
        .expect("the walk failed")
        .into_iter()
        .map(|record| record.hash)
        .collect()
}

/// The blame answer as one hash per line, from each implementation.
fn blame_hashes(f: &Fixture, engine: &Repo) -> (Vec<String>, Vec<String>) {
    let result = read_blame(engine, "a.txt", "HEAD").expect("blame failed");
    let mut engine_lines: Vec<String> = Vec::new();
    for hunk in &result.hunks {
        for _ in 0..hunk.line_count {
            engine_lines.push(hunk.commit_hash.clone());
        }
    }
    let porcelain = f.repo.git(&["blame", "--porcelain", "HEAD", "--", "a.txt"]);
    let git_lines: Vec<String> = porcelain
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let hash = parts.next()?;
            // Header lines are `<hash> <orig> <final> [<count>]`; property lines are not.
            (hash.len() == 64
                && parts
                    .next()
                    .is_some_and(|p| p.chars().all(|c| c.is_ascii_digit())))
            .then(|| hash.to_string())
        })
        .collect();
    (engine_lines, git_lines)
}

/// Every read the slice names, asserted against Git on the fixture as it stands.
fn assert_all_reads(f: &Fixture) {
    let engine = open(&f.repo);

    // The graph, in all three orders.
    for (ordering, flag) in [
        (CommitOrdering::Date, "--date-order"),
        (CommitOrdering::Topo, "--topo-order"),
        (CommitOrdering::AuthorDate, "--author-date-order"),
    ] {
        assert_eq!(
            walk_hashes(&engine, ordering),
            f.repo.log_hashes(&[flag, "--all"]),
            "{flag}"
        );
    }
    let mut options = LogOptions {
        max_commits: 100,
        show_tags: true,
        show_remote_branches: true,
        ..Default::default()
    };
    options.commit_ordering = CommitOrdering::Date;
    let data = graph::load_commits(&engine, &options).expect("the graph load failed");
    assert_eq!(data.head.as_deref(), Some(f.tip.as_str()));
    assert_eq!(data.tags, vec!["v1"]);
    let graph_hashes: Vec<&str> = data
        .commits
        .iter()
        .map(|commit| commit.hash.as_str())
        .filter(|hash| hash.len() == 64)
        .collect();
    assert_eq!(
        graph_hashes.len(),
        5,
        "every commit, once: {graph_hashes:?}"
    );

    // Commit details and a diff between two commits.
    let details = details::commit_details(&engine, &f.tip).expect("commit details failed");
    let detail_paths: Vec<&str> = details
        .file_changes
        .iter()
        .map(|change| change.new_file_path.as_str())
        .collect();
    assert_eq!(detail_paths, vec!["a.txt"]);
    let changes = diff::diff_revisions(&engine, &f.first, &f.tip).expect("the diff failed");
    let mut diff_paths: Vec<&str> = changes
        .iter()
        .map(|change| change.new_file_path.as_str())
        .collect();
    diff_paths.sort();
    let git_diff = f.repo.git(&["diff", "--name-only", &f.first, &f.tip]);
    let mut git_paths: Vec<&str> = git_diff.lines().collect();
    git_paths.sort();
    assert_eq!(diff_paths, git_paths);

    // Find, by full hash, by a hash prefix longer than any SHA-1 name, and by text.
    let search = |query: &str| {
        search_commits(
            &engine,
            &SearchOptions {
                query: query.to_string(),
                max_results: 50,
                branches: None,
                authors: None,
                show_tags: true,
                show_remote_branches: true,
                hide_remotes: Vec::new(),
                use_author_date: false,
                use_mailmap: false,
            },
        )
        .expect("the search failed")
        .into_iter()
        .map(|result| result.hash)
        .collect::<Vec<_>>()
    };
    assert_eq!(search(&f.main), vec![f.main.clone()], "full 64-char hash");
    assert_eq!(
        search(&f.main[..50]),
        vec![f.main.clone()],
        "50-char prefix, past the old 40-char limit"
    );
    assert_eq!(search("gamma"), vec![f.main.clone()], "message text");
    assert_eq!(search("delta"), vec![f.merge.clone()], "the merge commit");

    // The reflog, first page.
    let page = read_reflog(&engine, "HEAD", 100, 0).expect("the reflog read failed");
    let engine_entries: Vec<&str> = page.entries.iter().map(|e| e.hash.as_str()).collect();
    let git_entries = f.repo.log_hashes(&["-g", "HEAD"]);
    assert_eq!(engine_entries, git_entries);

    // Blame, line by line.
    let (engine_blame, git_blame) = blame_hashes(f, &engine);
    assert_eq!(engine_blame, git_blame);
    assert_eq!(engine_blame.len(), 6);
    assert_eq!(engine_blame[2], f.side, "line 3 came in on the side branch");

    // Prune Merged Branches' read, against `git for-each-ref --merged` (which lists the
    // target itself beside the branches merged into it, here `side`).
    let merged = merged_branches(&engine, "main").expect("the merged read failed");
    let git_merged = f.repo.git(&[
        "for-each-ref",
        "--merged=refs/heads/main",
        "--format=%(refname)",
        "refs/heads",
    ]);
    assert_eq!(merged.merged, git_merged.lines().collect::<Vec<_>>());
    assert!(merged.merged.contains(&"refs/heads/side".to_string()));

    // Statistics, which has no CLI fallback: two authors, merges excluded.
    let mut authors: Vec<(String, usize)> = stats::author_stats(&engine)
        .expect("author stats failed")
        .into_iter()
        .map(|stat| (stat.email, stat.commits))
        .collect();
    authors.sort();
    assert_eq!(
        authors,
        vec![
            ("other@example.com".to_string(), 1),
            ("test@example.com".to_string(), 3),
        ]
    );
    let heat_total: usize = stats::activity_heatmap(&engine)
        .expect("the heatmap failed")
        .into_iter()
        .map(|cell| cell.count)
        .sum();
    assert_eq!(heat_total, 4, "every non-merge commit, once");
}

#[test]
fn reads_a_sha256_repository_like_git() {
    require_sha256!();
    let f = fixture();
    assert_eq!(f.tip.len(), 64, "the fixture really is SHA-256");
    assert_all_reads(&f);
}

#[test]
fn reads_a_sha256_repository_with_a_commit_graph_like_git() {
    require_sha256!();
    let f = fixture();
    // The commit-graph file and its changed-path filters carry the hash version; both readers
    // (the checked graph walk and blame's Bloom filters) must follow it, not decline or guess.
    f.repo
        .git(&["commit-graph", "write", "--reachable", "--changed-paths"]);
    assert_all_reads(&f);
}

#[test]
fn lists_worktrees_of_a_sha256_repository_like_git() {
    require_sha256!();
    let f = fixture();
    let linked = f.repo.add_worktree("linked one", "wt-branch");

    let engine = open(&f.repo);
    let list = list_worktrees(&engine).expect("the worktree list failed");
    assert_eq!(list.len(), 2, "main and the linked worktree: {list:?}");

    let porcelain = f.repo.git(&["worktree", "list", "--porcelain"]);
    let git_heads: Vec<&str> = porcelain
        .lines()
        .filter_map(|line| line.strip_prefix("HEAD "))
        .collect();
    let mut engine_heads: Vec<&str> = list.iter().filter_map(|wt| wt.head.as_deref()).collect();
    engine_heads.sort();
    let mut git_heads = git_heads;
    git_heads.sort();
    assert_eq!(engine_heads, git_heads);

    // The linked worktree opens through the engine as well.
    let linked_engine = Repo::discover(&linked).expect("the linked worktree must open");
    let linked_list = list_worktrees(&linked_engine).expect("the list from the worktree failed");
    assert_eq!(linked_list.len(), 2);
}

fn open_error(result: ggl_core::Result<Repo>) -> ggl_core::Error {
    match result {
        Err(error) => error,
        Ok(_) => panic!("the engine must not open this"),
    }
}

#[test]
fn a_plain_directory_is_not_a_repository() {
    require_git!();
    let dir = tempfile::tempdir().expect("could not create a temporary directory");
    let error = open_error(Repo::discover(dir.path()));
    assert_eq!(error.kind, ErrorKind::NotARepository, "{error}");
}

#[test]
fn an_unknown_object_format_is_unsupported_not_absent() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1\n", "first");
    // A real repository whose declared object format neither Git nor the engine knows. The
    // config is edited as a file because `git config` itself refuses the value once written.
    repo.git(&["config", "core.repositoryformatversion", "1"]);
    let config = repo.path().join(".git/config");
    let mut text = std::fs::read_to_string(&config).expect("could not read the config");
    text.push_str("[extensions]\n\tobjectformat = sha512\n");
    std::fs::write(&config, text).expect("could not write the config");
    assert_eq!(
        repo.git_allow_failure(&["rev-parse", "HEAD"]).trim(),
        "",
        "git itself cannot read this repository either"
    );

    let error = open_error(Repo::discover(repo.path()));
    assert_eq!(error.kind, ErrorKind::Unsupported, "{error}");
    let error = open_error(Repo::open(repo.path()));
    assert_eq!(error.kind, ErrorKind::Unsupported, "{error}");
}
