// SPDX-License-Identifier: AGPL-3.0-or-later

//! `git blame` compares the lines of files that count as binary for a diff, and of what
//! `diff.<driver>.textconv` makes of them. The engine does the former and declines the latter.
//! These fixtures also pin down that a `.gitattributes` changing across history does not change
//! the outcome.

#[macro_use]
mod common;

use ggl_core::blame::{read_blame, BlameState};
use ggl_core::repository::Repo;
use ggl_core::ErrorKind;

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

/// Twenty lines, then a NUL byte far into history, then several plain edits.
fn history_with_a_binary_blob() -> TestRepo {
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", &numbered_lines(20, &[]), "text");
    repo.commit_file("a.txt", "bin\0ary\nline 1\nline 2\n", "binary by content");
    for i in 0..4 {
        repo.commit_file(
            "a.txt",
            &numbered_lines(20, &[(i, "edited")]),
            &format!("edit {i}"),
        );
    }
    repo
}

fn assert_matches_git_with_and_without_filters(repo: &TestRepo, path: &str) {
    let expected = git_line_commits(repo, path);
    assert_eq!(engine_line_commits(repo, path), expected);
    repo.git(&["commit-graph", "write", "--reachable", "--changed-paths"]);
    assert_eq!(engine_line_commits(repo, path), expected);
}

#[test]
fn a_binary_blob_deep_in_history_is_blamed_like_git() {
    require_git!();
    let repo = history_with_a_binary_blob();
    assert_matches_git_with_and_without_filters(&repo, "a.txt");
}

#[test]
fn files_binary_by_attribute_or_size_are_blamed_like_git() {
    require_git!();
    for attribute in ["-diff", "binary", ""] {
        let mut repo = TestRepo::new();
        if attribute.is_empty() {
            repo.git(&["config", "core.bigFileThreshold", "10"]);
        } else {
            repo.write(".gitattributes", &format!("a.txt {attribute}\n"));
        }
        repo.commit_file("a.txt", &numbered_lines(20, &[]), "add");
        repo.commit_file("a.txt", &numbered_lines(20, &[(5, "five")]), "edit");
        repo.commit_file(
            "a.txt",
            &numbered_lines(20, &[(5, "five"), (9, "nine")]),
            "more",
        );
        assert_matches_git_with_and_without_filters(&repo, "a.txt");
    }
}

/// A repository with a textconv driver `up` that ignores case, and `attributes`.
fn textconv_repo(attributes: &str) -> TestRepo {
    let repo = TestRepo::new();
    repo.git(&["config", "diff.up.textconv", "tr a-z A-Z <"]);
    repo.write(".gitattributes", attributes);
    repo
}

#[track_caller]
fn assert_declines_textconv(repo: &TestRepo, path: &str) {
    let engine = Repo::discover(repo.path()).expect("could not open the fixture repository");
    let error = read_blame(&engine, path, "HEAD").expect_err("textconv must decline");
    assert_eq!(error.kind, ErrorKind::Unsupported);
    assert!(error.to_string().contains("textconv"), "{error}");
}

fn commit_a_change_of_case(repo: &mut TestRepo, path: &str) {
    repo.commit_file(path, &numbered_lines(8, &[]), "add");
    repo.commit_file(path, &numbered_lines(8, &[(0, "LINE 0")]), "change case");
}

#[test]
fn textconv_on_the_blamed_path_declines() {
    require_git!();
    let mut repo = textconv_repo("*.txt diff=up\n");
    commit_a_change_of_case(&mut repo, "a.txt");
    // The reason to decline: Git gives the changed line to the first commit.
    let lines = git_line_commits(&repo, "a.txt");
    assert_eq!(lines[0], lines[1]);
    assert_declines_textconv(&repo, "a.txt");

    // A file in `info/attributes` selects a driver just the same, and so does one that no
    // longer matches the index.
    repo.write(".gitattributes", "");
    repo.write(".git/info/attributes", "a.txt diff=up\n");
    assert_declines_textconv(&repo, "a.txt");
}

#[test]
fn a_textconv_driver_called_default_applies_without_a_diff_attribute() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.git(&["config", "diff.default.textconv", "tr a-z A-Z <"]);
    commit_a_change_of_case(&mut repo, "a.txt");
    assert_declines_textconv(&repo, "a.txt");
}

#[test]
fn textconv_on_an_older_name_only_declines() {
    require_git!();
    let mut repo = textconv_repo("*.up diff=up\n");
    commit_a_change_of_case(&mut repo, "a.up");
    repo.git(&["mv", "a.up", "middle.up"]);
    repo.commit("rename");
    repo.git(&["mv", "middle.up", "a.txt"]);
    repo.commit("rename again");
    assert_declines_textconv(&repo, "a.txt");
}

#[test]
fn textconv_that_no_attribute_selects_does_not_decline() {
    require_git!();
    for attributes in [
        "*.doc diff=up\n",
        "*.txt diff\n",
        "*.txt -diff\n",
        "*.txt diff=other\n",
    ] {
        let mut repo = textconv_repo(attributes);
        commit_a_change_of_case(&mut repo, "a.txt");
        assert_eq!(
            engine_line_commits(&repo, "a.txt"),
            git_line_commits(&repo, "a.txt"),
            "{attributes}"
        );
    }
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

#[test]
fn a_disabled_indent_heuristic_declines() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.git(&["config", "core.autocrlf", "false"]);
    repo.commit_file("f", "\nb\nb\n", "add");
    repo.commit_file("f", "\nb\nb\n    c\n    c\nb\n", "insert");

    let with_heuristic = git_line_commits(&repo, "f");
    assert_eq!(engine_line_commits(&repo, "f"), with_heuristic);
    repo.git(&["config", "diff.indentHeuristic", "true"]);
    assert_eq!(engine_line_commits(&repo, "f"), with_heuristic);

    repo.git(&["config", "diff.indentHeuristic", "false"]);
    // The reason to decline: Git now attributes some lines differently.
    assert_ne!(git_line_commits(&repo, "f"), with_heuristic);
    let engine = Repo::discover(repo.path()).expect("could not open the fixture repository");
    let error = read_blame(&engine, "f", "HEAD").expect_err("the setting must decline");
    assert_eq!(error.kind, ErrorKind::Unsupported, "{error}");
}
