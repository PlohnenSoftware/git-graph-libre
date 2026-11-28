// SPDX-License-Identifier: AGPL-3.0-or-later

//! Blame reads each path's attributes once, from the current index, and then skips the diff
//! resource cache for later blobs at the same paths. These fixtures pin down that a
//! `.gitattributes` changing across history does not change the outcome, and that a blob which
//! is binary by content still goes through the resource cache's binary handling.

#[macro_use]
mod common;

use ggl_core::blame::{read_blame, BlameState};
use ggl_core::repository::Repo;

use common::TestRepo;

/// The commit `git blame --porcelain` attributes each line of `path` at `HEAD` to.
fn git_line_commits(repo: &TestRepo, path: &str) -> Vec<String> {
    let porcelain = repo.git(&["blame", "--porcelain", "HEAD", "--", path]);
    let mut commits = Vec::new();
    let mut current: Option<String> = None;
    for line in porcelain.lines() {
        if line.starts_with('\t') {
            commits.extend(current.take());
        } else if current.is_none() {
            let hash = line.split(' ').next().unwrap_or_default();
            if hash.len() == 40 && hash.bytes().all(|b| b.is_ascii_hexdigit()) {
                current = Some(hash.to_string());
            }
        }
    }
    commits
}

/// The commit the engine attributes each line of `path` at `HEAD` to.
fn engine_line_commits(repo: &TestRepo, path: &str) -> Vec<String> {
    let engine = Repo::discover(repo.path()).expect("could not open the fixture repository");
    let blame = read_blame(&engine, path, "HEAD").expect("blame failed");
    assert_eq!(blame.state, BlameState::Lines);
    blame
        .hunks
        .iter()
        .flat_map(|hunk| hunk.lines.iter().map(|_| hunk.commit_hash.clone()))
        .collect()
}

fn numbered_lines(count: usize, edited: &[(usize, &str)]) -> String {
    (0..count)
        .map(|i| {
            edited
                .iter()
                .find(|(line, _)| *line == i)
                .map_or_else(|| format!("line {i}\n"), |(_, text)| format!("{text}\n"))
        })
        .collect()
}

#[test]
fn gitattributes_changing_across_history_does_not_change_blame() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.write(".gitattributes", "a.txt -diff\n");
    repo.commit_file("a.txt", &numbered_lines(40, &[]), "add a.txt as -diff");
    repo.commit_file(
        "a.txt",
        &numbered_lines(40, &[(5, "edit five")]),
        "edit while -diff",
    );
    repo.commit_file(
        ".gitattributes",
        "a.txt diff\n*.txt text\n",
        "diff a.txt again",
    );
    repo.commit_file(
        "a.txt",
        &numbered_lines(40, &[(5, "edit five"), (20, "edit twenty")]),
        "edit while diff",
    );
    repo.commit_file(".gitattributes", "a.txt binary\n", "a.txt binary");
    repo.commit_file(
        "a.txt",
        &numbered_lines(40, &[(5, "edit five"), (20, "edit twenty"), (30, "x")]),
        "edit while binary",
    );
    repo.remove(".gitattributes");
    repo.commit("drop .gitattributes");
    repo.commit_file(
        "a.txt",
        &numbered_lines(
            41,
            &[
                (5, "edit five"),
                (10, "ten"),
                (20, "edit twenty"),
                (30, "x"),
            ],
        ),
        "edit without attributes",
    );

    let engine = engine_line_commits(&repo, "a.txt");
    assert_eq!(engine, git_line_commits(&repo, "a.txt"));
    // Every edit landed where it was made, so the walk did diff through the attribute changes.
    let distinct: std::collections::HashSet<_> = engine.iter().collect();
    assert_eq!(distinct.len(), 5);
}

#[test]
fn a_binary_blob_deep_in_history_still_declines() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", &numbered_lines(20, &[]), "text");
    repo.commit_file("a.txt", "bin\0ary\nline 1\n", "binary by content");
    // Several plain-text diffs at the same path come first, so the walk reaches the binary blob
    // on the shortcut that skips the resource cache.
    for i in 0..4 {
        repo.commit_file(
            "a.txt",
            &numbered_lines(20, &[(i, "edited")]),
            &format!("edit {i}"),
        );
    }

    let engine = Repo::discover(repo.path()).expect("could not open the fixture repository");
    let error = read_blame(&engine, "a.txt", "HEAD").expect_err("a binary diff must decline");
    assert!(
        format!("{error}").contains("binary"),
        "unexpected error: {error}"
    );
}

#[test]
fn a_text_diff_driver_lets_blobs_with_nul_bytes_through() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.git(&["config", "diff.plain.binary", "false"]);
    repo.write(".gitattributes", "a.txt diff=plain\n");
    repo.commit_file("a.txt", &numbered_lines(20, &[]), "text");
    for i in 0..4 {
        let mut text = numbered_lines(20, &[(i, "edited")]);
        if i == 1 {
            text.insert(0, '\0');
        }
        repo.commit_file("a.txt", &text, &format!("edit {i}"));
    }

    assert_eq!(
        engine_line_commits(&repo, "a.txt"),
        git_line_commits(&repo, "a.txt")
    );
}
