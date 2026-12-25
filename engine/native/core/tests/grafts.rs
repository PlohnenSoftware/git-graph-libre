// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! Repositories that carry Git's old `info/grafts` file.
//!
//! Git still obeys that file in every command and gives the listed commits other parents; gitoxide
//! does not read it, so the engine would show commits and lines that `git log` does not. The
//! engine must decline such a repository as `Unsupported`, which the extension turns into a
//! transparent fallback to the `git` CLI. The file is checked when a handle is opened, so a file
//! that appears or disappears while the repository is open must reopen the handle too.

#[macro_use]
mod common;

use std::path::PathBuf;

use ggl_core::error::ErrorKind;
use ggl_core::graph;
use ggl_core::repository::{Repo, RepoManager};
use ggl_core::types::LogOptions;

use common::TestRepo;

/// Four commits `c1` to `c4` on `main`, returned oldest first.
fn four_commits() -> (TestRepo, Vec<String>) {
    let mut repo = TestRepo::new();
    let hashes = (1..=4)
        .map(|n| repo.commit_file("a.txt", &n.to_string(), &format!("commit {n}")))
        .collect();
    (repo, hashes)
}

/// Where Git reads the grafts file: the main repository's, whatever worktree asks.
fn grafts_file(repo: &TestRepo) -> PathBuf {
    let path = repo.path().join(".git").join("info").join("grafts");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    path
}

fn graft_c1_onto_c4(repo: &TestRepo, hashes: &[String]) {
    // `c4` gets `c1` as its only parent, which cuts `c2` and `c3` out of the history.
    std::fs::write(grafts_file(repo), format!("{} {}\n", hashes[3], hashes[0])).unwrap();
}

fn engine_hashes(repo: &Repo) -> Vec<String> {
    let options = LogOptions {
        max_commits: 10,
        ..Default::default()
    };
    graph::load_commits(repo, &options)
        .unwrap()
        .commits
        .into_iter()
        .map(|commit| commit.hash)
        .collect()
}

fn declined(path: &std::path::Path) -> bool {
    match Repo::discover(path) {
        Err(error) => {
            assert_eq!(error.kind, ErrorKind::Unsupported);
            true
        }
        Ok(_) => false,
    }
}

#[test]
fn a_repository_with_a_graft_is_declined_as_unsupported() {
    require_git!();
    let (repo, hashes) = four_commits();
    graft_c1_onto_c4(&repo, &hashes);

    // Git follows the graft; this is what the engine would have got wrong.
    assert_eq!(
        repo.log_hashes(&[]),
        vec![hashes[3].clone(), hashes[0].clone()]
    );
    assert!(declined(repo.path()));
}

#[test]
fn a_linked_worktree_uses_the_grafts_of_the_main_repository() {
    require_git!();
    let (repo, hashes) = four_commits();
    let worktree = repo.add_worktree("wt", "side");
    assert!(!declined(&worktree), "no graft yet");

    graft_c1_onto_c4(&repo, &hashes);
    assert!(declined(&worktree));
}

#[test]
fn comments_and_empty_lines_do_not_count() {
    require_git!();
    let (repo, _hashes) = four_commits();
    let file = grafts_file(&repo);

    std::fs::write(&file, "").unwrap();
    assert!(!declined(repo.path()), "an empty file");
    std::fs::write(&file, "\n   \n# a comment\n  # another\r\n\n").unwrap();
    assert!(!declined(repo.path()), "only comments and empty lines");
}

#[test]
fn a_file_that_comes_and_goes_while_the_repository_is_open_is_noticed() {
    require_git!();
    let (repo, hashes) = four_commits();
    let manager = RepoManager::new();
    let handle = manager.get(repo.path()).expect("opens without the file");
    assert_eq!(engine_hashes(&handle).len(), 4);

    graft_c1_onto_c4(&repo, &hashes);
    let error = manager
        .get(repo.path())
        .err()
        .expect("the cached handle must not be reused once the file exists");
    assert_eq!(error.kind, ErrorKind::Unsupported);

    std::fs::remove_file(grafts_file(&repo)).unwrap();
    let handle = manager
        .get(repo.path())
        .expect("works again without the file");
    assert_eq!(engine_hashes(&handle).len(), 4);
}

#[test]
fn after_converting_the_file_to_replace_refs_the_engine_matches_git_again() {
    require_git!();
    let (repo, hashes) = four_commits();
    graft_c1_onto_c4(&repo, &hashes);
    assert!(declined(repo.path()));

    repo.git(&["replace", "--convert-graft-file"]);
    assert!(
        !grafts_file(&repo).exists(),
        "Git deletes the converted file"
    );
    let engine = Repo::discover(repo.path()).expect("opens once the file is gone");
    let git_hashes = repo.log_hashes(&[]);
    assert_eq!(git_hashes, vec![hashes[3].clone(), hashes[0].clone()]);
    assert_eq!(engine_hashes(&engine), git_hashes);
}
