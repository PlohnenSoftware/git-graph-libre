// SPDX-License-Identifier: AGPL-3.0-or-later

//! `worktree_change_summary` has to count the lines that
//! `git status --porcelain -z --untracked-files=normal` prints in the same worktree.

#[macro_use]
mod common;

use std::path::Path;

use ggl_core::status::{worktree_change_summary, WorktreeChangeSummary};

use common::TestRepo;

/// As many changes as the Worktrees popup counts.
const LIMIT: usize = 20;

/// A repository with two committed files, one of them in a folder.
fn fixture() -> TestRepo {
    let mut repo = TestRepo::new();
    repo.write("a.txt", "one\ntwo\nthree\nfour\nfive\n");
    repo.write("dir/b.txt", "b\n");
    repo.commit("base");
    repo
}

/// What Git prints for the worktree at `path`. A rename is one line, without the old path.
fn git_lines(repo: &TestRepo, path: &Path) -> Vec<String> {
    let args = ["status", "--porcelain", "-z", "--untracked-files=normal"];
    let output = repo.git_in(path, &args, &[]);
    let mut fields = output.split_terminator('\0');
    let mut lines = Vec::new();
    while let Some(line) = fields.next() {
        if line[..2].contains(['R', 'C']) {
            fields.next();
        }
        lines.push(line.to_string());
    }
    lines
}

/// The answer for a worktree with this many changes.
fn changes(count: usize, limit: usize) -> WorktreeChangeSummary {
    WorktreeChangeSummary {
        count: u32::try_from(count.min(limit)).unwrap(),
        truncated: count > limit,
    }
}

/// Assert that Git prints `expected` for the worktree at `path`, and that the engine counts it.
fn assert_lines(repo: &TestRepo, path: &Path, expected: &[&str]) {
    // The engine first: `git status` would refresh the index for it.
    let counted = worktree_change_summary(path, LIMIT);
    assert_eq!(git_lines(repo, path), expected);
    assert_eq!(
        counted.unwrap(),
        changes(expected.len(), LIMIT),
        "{expected:?}"
    );
}

#[test]
fn each_worktree_has_its_own_changes() {
    require_git!();
    let repo = fixture();
    std::fs::write(repo.path().join(".git/info/exclude"), ".worktrees/\n").unwrap();
    let linked = repo.add_worktree("linked é one", "feature");
    assert_lines(&repo, repo.path(), &[]);
    assert_lines(&repo, &linked, &[]);

    std::fs::write(linked.join("a.txt"), "changed\n").unwrap();
    std::fs::write(linked.join("new ü.txt"), "new\n").unwrap();
    assert_lines(&repo, &linked, &[" M a.txt", "?? new ü.txt"]);
    assert_lines(&repo, repo.path(), &[]);
}

#[test]
fn the_count_stops_at_the_limit() {
    require_git!();
    let repo = fixture();
    let count = |limit| worktree_change_summary(repo.path(), limit).unwrap();
    assert_eq!(count(0), changes(0, 0), "none is not more than none");
    for made in 1..=LIMIT + 2 {
        repo.write(&format!("new {made}.txt"), "new\n");
        assert_eq!(count(LIMIT), changes(made, LIMIT));
    }
    assert_eq!(git_lines(&repo, repo.path()).len(), LIMIT + 2);
    assert_eq!(count(0), changes(LIMIT + 2, 0));
    assert_eq!(count(usize::MAX), changes(LIMIT + 2, usize::MAX));
}

/// The staged, the unstaged and the untracked changes are found at the same time, in any order.
/// Whichever comes last here, it has to add nothing in the first case and one line in the second.
#[test]
fn the_order_of_the_findings_does_not_matter_at_the_limit() {
    require_git!();
    let repo = fixture();
    let count = || worktree_change_summary(repo.path(), LIMIT).unwrap();
    for made in 1..LIMIT {
        repo.write(&format!("new {made}.txt"), "new\n");
    }
    repo.write("a.txt", "staged\n");
    repo.git(&["add", "a.txt"]);
    repo.write("a.txt", "changed again\n");
    for _ in 0..20 {
        assert_eq!(count(), changes(LIMIT, LIMIT), "one line for `MM`");
    }
    let lines = git_lines(&repo, repo.path());
    assert_eq!((lines.len(), lines[0].as_str()), (LIMIT, "MM a.txt"));

    repo.git(&["rm", "--quiet", "--cached", "--force", "a.txt"]);
    for _ in 0..20 {
        assert_eq!(count(), changes(LIMIT + 1, LIMIT), "two for `D ` and `??`");
    }
    assert_eq!(git_lines(&repo, repo.path()).len(), LIMIT + 1);
}
