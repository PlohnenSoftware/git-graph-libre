// SPDX-License-Identifier: AGPL-3.0-or-later

//! The commits no branch, tag or remote leads to: the ones a reflog names, the unreachable ones
//! and the ones only another ref holds, each checked against what git says.

#[macro_use]
mod common;

use ggl_core::types::{GitCommit, LogOptions};
use ggl_core::{graph, repository::Repo, ErrorKind};

use common::TestRepo;

fn open(repo: &TestRepo) -> Repo {
    Repo::discover(repo.path()).expect("could not open the fixture repository")
}

fn options(reflog: bool, unreachable: bool) -> LogOptions {
    LogOptions {
        max_commits: 100,
        show_tags: true,
        show_remote_branches: true,
        show_stashes: true,
        include_commits_mentioned_by_reflogs: reflog,
        include_unreachable_commits: unreachable,
        ..Default::default()
    }
}

fn load(engine: &Repo, options: &LogOptions) -> Vec<GitCommit> {
    graph::load_commits(engine, options)
        .expect("the graph loads")
        .commits
}

fn hashes(commits: &[GitCommit]) -> Vec<String> {
    commits.iter().map(|commit| commit.hash.clone()).collect()
}

fn has(commits: &[GitCommit], hash: &str) -> bool {
    commits.iter().any(|commit| commit.hash == hash)
}

/// A commit no ref names, on `parent`, dated `minute` minutes after the fixture's own commits.
fn orphan(repo: &TestRepo, parent: &str, minute: u32, message: &str) -> String {
    let date = format!("{} +0000", 1_600_100_000 + u64::from(minute) * 60);
    let tree = format!("{parent}^{{tree}}");
    repo.git_in(
        repo.path(),
        &["commit-tree", "-p", parent, "-m", message, &tree],
        &[("GIT_AUTHOR_DATE", &date), ("GIT_COMMITTER_DATE", &date)],
    )
    .trim()
    .to_string()
}

fn fsck_unreachable(repo: &TestRepo) -> Vec<String> {
    repo.git(&[
        "fsck",
        "--unreachable",
        "--no-reflogs",
        "--no-progress",
        "--connectivity-only",
    ])
    .lines()
    .filter_map(|line| line.strip_prefix("unreachable commit ").map(str::to_string))
    .collect()
}

/// `git log` from every branch, tag and remote, and from `extra`.
fn log_with(repo: &TestRepo, extra: &[&str]) -> Vec<String> {
    let mut args = vec!["--date-order", "HEAD", "--branches", "--tags", "--remotes"];
    args.extend_from_slice(extra);
    repo.log_hashes(&args)
}

#[test]
fn adds_the_commits_git_log_reflog_adds() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "first");
    let undone = repo.commit_file("a.txt", "2", "undone");
    repo.git(&["reset", "--quiet", "--hard", "HEAD~1"]);
    repo.commit_file("a.txt", "3", "third");

    let engine = open(&repo);
    assert!(!has(&load(&engine, &options(false, false)), &undone));
    assert_eq!(
        hashes(&load(&engine, &options(true, false))),
        log_with(&repo, &["--reflog"])
    );
}

#[test]
fn adds_the_commits_fsck_calls_unreachable() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "first");
    repo.commit_file("a.txt", "2", "undone");
    repo.git(&["reset", "--quiet", "--hard", "HEAD~1"]);
    let lost = orphan(&repo, &base, 1, "lost");
    let child = orphan(&repo, &lost, 2, "child of lost");
    repo.git(&["branch", "deleted", &child]);
    repo.git(&["branch", "--quiet", "-D", "deleted"]);

    let unreachable = fsck_unreachable(&repo);
    assert_eq!(unreachable.len(), 3);
    let extra: Vec<&str> = unreachable.iter().map(String::as_str).collect();

    assert_eq!(
        hashes(&load(&open(&repo), &options(false, true))),
        log_with(&repo, &extra)
    );
}

#[test]
fn draws_and_names_what_only_another_ref_holds() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "first");
    let backup = orphan(&repo, &base, 1, "backup");
    repo.update_ref("refs/original/refs/heads/old", &backup);
    repo.update_ref("refs/some-tool/snapshot/1", &base);
    let prefetched = orphan(&repo, &base, 2, "prefetched");
    repo.update_ref("refs/prefetch/remotes/origin/main", &prefetched);
    repo.git(&["notes", "add", "-m", "a note", &base]);
    let note = repo.rev_parse("refs/notes/commits");

    let engine = open(&repo);
    let without = load(&engine, &options(false, false));
    assert!(!has(&without, &backup));
    assert!(without.iter().all(|commit| commit.others.is_empty()));

    let shown = load(&engine, &options(false, true));
    let others = |hash: &str| {
        shown
            .iter()
            .find(|commit| commit.hash == hash)
            .map(|commit| commit.others.clone())
    };
    assert_eq!(
        others(&backup),
        Some(vec!["original/refs/heads/old".into()])
    );
    assert_eq!(others(&base), Some(vec!["some-tool/snapshot/1".into()]));
    // Git's own bookkeeping stays out.
    assert!(!has(&shown, &prefetched));
    assert!(!has(&shown, &note));
}

#[test]
fn draws_each_stash_once() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "first");
    repo.write("a.txt", "older");
    repo.git(&["stash", "push", "--quiet", "-m", "older"]);
    repo.write("a.txt", "newer");
    repo.write("untracked.txt", "new");
    repo.git(&[
        "stash",
        "push",
        "--quiet",
        "--include-untracked",
        "-m",
        "newer",
    ]);
    let stashes = [repo.rev_parse("stash@{0}"), repo.rev_parse("stash@{1}")];
    let behind = [
        repo.rev_parse("stash@{0}^2"),
        repo.rev_parse("stash@{0}^3"),
        repo.rev_parse("stash@{1}^2"),
    ];

    let engine = open(&repo);
    for (reflog, unreachable) in [(true, false), (false, true), (true, true)] {
        let commits = load(&engine, &options(reflog, unreachable));
        for stash in &stashes {
            let rows: Vec<&GitCommit> = commits.iter().filter(|c| &c.hash == stash).collect();
            assert_eq!(rows.len(), 1, "reflog {reflog}, unreachable {unreachable}");
            assert_eq!(rows[0].parents, vec![base.clone()]);
            assert!(rows[0].stash.is_some());
        }
        assert!(behind.iter().all(|hash| !has(&commits, hash)));
    }

    // With stash rows off they are commits like any other, as on the command line.
    let mut plain = options(true, false);
    plain.show_stashes = false;
    let commits = load(&engine, &plain);
    assert!(stashes.iter().all(|stash| has(&commits, stash)));
}

#[test]
fn finds_work_reset_away_in_another_worktree() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "first");
    let worktree = repo.add_worktree("other", "side");
    repo.git_in(&worktree, &["checkout", "--quiet", "--detach"], &[]);
    repo.git_in(
        &worktree,
        &["commit", "--quiet", "--allow-empty", "-m", "elsewhere"],
        &[],
    );
    let elsewhere = repo.git_in(&worktree, &["rev-parse", "HEAD"], &[]);
    let elsewhere = elsewhere.trim();
    repo.git_in(&worktree, &["reset", "--quiet", "--hard", "HEAD~1"], &[]);

    let engine = open(&repo);
    assert!(has(&load(&engine, &options(true, false)), elsewhere));
    assert!(has(&load(&engine, &options(false, true)), elsewhere));
}

#[test]
fn another_worktrees_private_ref_does_not_hide_a_commit() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "first");
    let worktree = repo.add_worktree("other", "side");
    let private = orphan(&repo, &base, 1, "private");
    repo.git_in(
        &worktree,
        &["update-ref", "refs/worktree/mine", &private],
        &[],
    );
    assert!(fsck_unreachable(&repo).contains(&private));

    // Unreachable from the main worktree, and an "other" ref in the one that has it.
    let main = load(&open(&repo), &options(false, true));
    assert!(has(&main, &private));
    assert!(main.iter().all(|commit| commit.others.is_empty()));

    let linked = Repo::discover(&worktree).expect("the worktree opens");
    let shown = load(&linked, &options(false, true));
    let named = shown.iter().find(|commit| commit.hash == private);
    assert_eq!(
        named.map(|c| c.others.clone()),
        Some(vec!["worktree/mine".into()])
    );
}

#[test]
fn searches_history_as_written_not_as_replaced() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "first");
    let middle = repo.commit_file("a.txt", "2", "middle");
    repo.commit_file("a.txt", "3", "last");
    // The last commit now stands without parents, so the middle one is out of sight.
    repo.git(&["replace", "--graft", "HEAD"]);
    assert!(!fsck_unreachable(&repo).contains(&middle));

    assert!(!has(&load(&open(&repo), &options(false, true)), &middle));
}

#[test]
fn leaves_a_missing_parent_to_git() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "first");
    let parent = orphan(&repo, &base, 1, "gone");
    orphan(&repo, &parent, 2, "left");
    let loose = format!(".git/objects/{}/{}", &parent[..2], &parent[2..]);
    repo.remove(&loose);

    let engine = open(&repo);
    let error = graph::load_commits(&engine, &options(false, true)).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Unsupported);
    assert!(graph::load_commits(&engine, &options(false, false)).is_ok());
}

#[test]
fn a_shallow_boundary_is_not_a_missing_parent() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "first");
    let tip = repo.commit_file("a.txt", "2", "second");
    let url = format!("file://{}", repo.path().display());
    repo.git(&["clone", "--quiet", "--depth", "1", &url, "shallow"]);

    let engine = Repo::discover(repo.path().join("shallow")).expect("the clone opens");
    assert_eq!(hashes(&load(&engine, &options(true, true))), vec![tip]);
}

#[test]
fn finds_commits_packed_after_the_repository_was_opened() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "first");
    let engine = open(&repo);
    load(&engine, &options(false, true));

    let lost = orphan(&repo, &base, 1, "lost");
    repo.git(&["gc", "--quiet"]);
    let loose = format!(".git/objects/{}/{}", &lost[..2], &lost[2..]);
    assert!(!repo.path().join(loose).exists(), "gc packs the commit");

    assert!(has(&load(&engine, &options(false, true)), &lost));
}

/// A rebase writes its commits within one second, and once they are lost each of them is a tip of
/// the walk. Git still lists every one of them before its parent.
#[test]
fn lost_commits_of_one_second_keep_their_order_with_an_author_filter() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "first");
    let mut tip = base;
    for number in 0..12 {
        tip = orphan(&repo, &tip, 1, &format!("lost {number}"));
    }
    let author = repo.git(&["log", "-1", "--format=%an", &tip]);
    let author = author.trim();

    let mut lost = fsck_unreachable(&repo);
    lost.sort_unstable();
    let by_author = format!("--author={author}");
    let mut extra = vec![by_author.as_str()];
    extra.extend(lost.iter().map(String::as_str));

    let engine = open(&repo);
    let filtered = LogOptions {
        authors: Some(vec![author.to_string()]),
        ..options(false, true)
    };
    let shown = hashes(&load(&engine, &filtered));
    assert_eq!(shown.len(), 13);
    assert_eq!(shown, log_with(&repo, &extra));
}
