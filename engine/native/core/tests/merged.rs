// SPDX-License-Identifier: AGPL-3.0-or-later

//! `merged_branches` against `git for-each-ref --merged` on repositories built with the `git`
//! command line: the engine must give the same answer, or decline so the CLI answers.

#[macro_use]
mod common;

use ggl_core::error::ErrorKind;
use ggl_core::merged::{merged_branches, MergedBranches};
use ggl_core::Repo;

use common::TestRepo;

fn engine(repo: &TestRepo, target: &str) -> Result<MergedBranches, ggl_core::Error> {
    merged_branches(
        &Repo::discover(repo.path()).expect("could not open the repository"),
        target,
    )
}

fn assert_same(repo: &TestRepo, target: &str) -> Vec<String> {
    let answer = engine(repo, target).expect("the engine declined");
    let merged = format!("--merged=refs/heads/{target}");
    let listed = repo.git(&[
        "for-each-ref",
        merged.as_str(),
        "--format=%(refname)",
        "refs/heads",
    ]);
    assert_eq!(
        answer.merged,
        listed.lines().collect::<Vec<_>>(),
        "{target}"
    );

    let refs: Vec<String> = answer
        .refs
        .iter()
        .map(|r| {
            let head = if r.is_head { "*" } else { " " };
            format!("{}|{head}|{}", r.name, r.symref.as_deref().unwrap_or(""))
        })
        .collect();
    let listed = repo.git(&[
        "for-each-ref",
        "--format=%(refname)|%(HEAD)|%(symref)",
        "refs/heads",
        "refs/remotes/**/HEAD",
    ]);
    assert_eq!(refs, listed.lines().collect::<Vec<_>>(), "{target}");
    answer.merged
}

fn declined(repo: &TestRepo, target: &str) {
    let error = engine(repo, target).expect_err("the engine should have declined");
    assert_eq!(error.kind, ErrorKind::Unsupported, "{error}");
}

/// `main` with a merged branch, an old one, an unmerged one and one ahead of a merged one.
fn history() -> TestRepo {
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    repo.git(&["branch", "old"]);
    repo.git(&["checkout", "--quiet", "-b", "feat/merged"]);
    repo.commit_file("b.txt", "one\n", "feature");
    repo.git(&["checkout", "--quiet", "-b", "ahead"]);
    repo.commit_file("c.txt", "one\n", "ahead");
    repo.git(&["checkout", "--quiet", "-b", "unmerged", "old"]);
    repo.commit_file("d.txt", "one\n", "unmerged");
    repo.git(&["checkout", "--quiet", "main"]);
    repo.commit_file("e.txt", "one\n", "second");
    repo.git(&["merge", "--quiet", "--no-ff", "-m", "merge", "feat/merged"]);
    repo.git(&["branch", "same"]);
    repo
}

const TARGETS: [&str; 6] = ["main", "same", "old", "feat/merged", "ahead", "unmerged"];

#[test]
fn every_target_matches_git_with_and_without_a_commit_graph() {
    require_git!();
    let mut repo = history();
    for target in TARGETS {
        assert_same(&repo, target);
    }
    assert_eq!(assert_same(&repo, "main").len(), 4);
    repo.git(&["pack-refs", "--all"]);
    repo.git(&["commit-graph", "write", "--reachable"]);
    for target in TARGETS {
        assert_same(&repo, target);
    }
    // Commits newer than the file: a merged and an unmerged one.
    repo.commit_file("f.txt", "one\n", "third");
    repo.git(&["branch", "outside"]);
    repo.git(&["checkout", "--quiet", "-b", "newer"]);
    repo.commit_file("g.txt", "one\n", "newer");
    repo.git(&["checkout", "--quiet", "main"]);
    for target in TARGETS.iter().chain(&["outside", "newer"]) {
        assert_same(&repo, target);
    }
}

#[test]
fn symbolic_refs_and_a_detached_head_match_git() {
    require_git!();
    let repo = history();
    repo.git(&["symbolic-ref", "refs/heads/alias", "refs/heads/old"]);
    repo.git(&["update-ref", "refs/remotes/a/b/trunk", "main"]);
    repo.git(&[
        "symbolic-ref",
        "refs/remotes/a/b/HEAD",
        "refs/remotes/a/b/trunk",
    ]);
    assert_same(&repo, "main");
    repo.git(&["checkout", "--quiet", "--detach"]);
    assert_same(&repo, "main");
}

#[test]
fn a_shallow_clone_matches_git() {
    require_git!();
    let repo = history();
    let old = repo.git(&["rev-parse", "main^"]);
    std::fs::write(
        repo.path().join(".git/shallow"),
        format!("{}\n", old.trim()),
    )
    .unwrap();
    assert_same(&repo, "main");
}

#[test]
fn what_git_may_answer_differently_is_declined() {
    require_git!();
    let repo = history();
    declined(&repo, "missing");
    declined(&repo, "");
    repo.git(&["symbolic-ref", "refs/heads/one", "refs/heads/old"]);
    repo.git(&["symbolic-ref", "refs/heads/two", "refs/heads/one"]);
    declined(&repo, "main");
    repo.git(&["symbolic-ref", "--delete", "refs/heads/two"]);
    repo.git(&["symbolic-ref", "HEAD", "refs/heads/one"]);
    declined(&repo, "main");
    repo.git(&["symbolic-ref", "HEAD", "refs/heads/main"]);
    assert_same(&repo, "main");
    repo.git(&["replace", "main", "old"]);
    declined(&repo, "main");
}
