// SPDX-License-Identifier: AGPL-3.0-or-later

//! Blame after merges that join several renamed files into one.
//!
//! The lines of the merged file reach the commit they were last edited in under
//! different file names (`a.txt`, `b.txt`, …), so that commit has to be blamed
//! once per name, each time against the blob that name has there. The engine
//! once took the first name for all of them and applied one file's changes to
//! the other files' lines. The expected answer always comes from
//! `git blame --porcelain` on the same fixture.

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

/// One source file of a fixture: 20 lines, one of them edited in the shared edit commit.
struct Source {
    file: &'static str,
    prefix: &'static str,
    /// Zero-based index of the line the shared edit commit changes, if any.
    edit_line: Option<usize>,
}

const LINES_PER_SOURCE: usize = 20;

impl Source {
    fn contents(&self, edited: bool) -> String {
        (0..LINES_PER_SOURCE)
            .map(|line| {
                if edited && self.edit_line == Some(line) {
                    format!("{} line {line} edited\n", self.prefix)
                } else {
                    format!("{} line {line}\n", self.prefix)
                }
            })
            .collect()
    }
}

/// The fixture's three interesting commits.
struct History {
    root: String,
    edit: String,
}

/// Build: every source committed at the root, the edited ones changed in one
/// shared commit, each renamed to `f.txt` on a branch of its own, and the
/// branches merged one after another with `f.txt` holding all sources in order.
fn merged_renames(sources: &[Source]) -> (TestRepo, History) {
    let mut repo = TestRepo::new();
    for source in sources {
        repo.write(source.file, &source.contents(false));
    }
    let root = repo.commit("add the sources");
    for source in sources {
        if source.edit_line.is_some() {
            repo.write(source.file, &source.contents(true));
        }
    }
    let edit = repo.commit("edit the sources");

    let mut branches = Vec::new();
    for source in sources {
        let branch = format!("rename-{}", source.prefix);
        repo.git(&["checkout", "--quiet", "main"]);
        repo.git(&["checkout", "--quiet", "-b", &branch]);
        repo.git(&["mv", source.file, "f.txt"]);
        repo.commit(&format!("rename {} to f.txt", source.file));
        branches.push(branch);
    }

    repo.git(&["checkout", "--quiet", &branches[0]]);
    let source_files: Vec<&str> = sources.iter().map(|source| source.file).collect();
    for (step, branch) in branches.iter().enumerate().skip(1) {
        repo.git_allow_failure(&["merge", "--quiet", branch]);
        let mut remove = vec!["rm", "-f", "--ignore-unmatch", "--"];
        remove.extend_from_slice(&source_files);
        repo.git_allow_failure(&remove);
        let merged: String = sources[..=step]
            .iter()
            .map(|source| source.contents(true))
            .collect();
        repo.write("f.txt", &merged);
        repo.commit(&format!("merge {branch}"));
    }
    (repo, History { root, edit })
}

#[track_caller]
fn assert_blame_matches_git(repo: &TestRepo, sources: &[Source], history: &History) {
    let engine = engine_line_commits(repo, "f.txt");
    assert_eq!(
        engine,
        git_line_commits(repo, "f.txt"),
        "engine and git disagree on the merged f.txt"
    );
    assert_eq!(engine.len(), sources.len() * LINES_PER_SOURCE);
    for (index, source) in sources.iter().enumerate() {
        let first = index * LINES_PER_SOURCE;
        assert_eq!(
            engine[first], history.root,
            "first line of {} should come from the root commit",
            source.file
        );
        if let Some(line) = source.edit_line {
            assert_eq!(
                engine[first + line],
                history.edit,
                "edited line of {} should come from the shared edit commit",
                source.file
            );
        }
    }
}

#[test]
fn blame_after_merging_two_renamed_files_matches_git_with_and_without_a_commit_graph() {
    require_git!();
    let sources = [
        Source {
            file: "a.txt",
            prefix: "a",
            edit_line: Some(4),
        },
        Source {
            file: "b.txt",
            prefix: "b",
            edit_line: Some(11),
        },
    ];
    let (repo, history) = merged_renames(&sources);

    assert_blame_matches_git(&repo, &sources, &history);

    repo.git(&["commit-graph", "write", "--reachable", "--changed-paths"]);
    assert_blame_matches_git(&repo, &sources, &history);
}

#[test]
fn blame_after_merging_three_renamed_files_matches_git() {
    require_git!();
    let sources = [
        Source {
            file: "a.txt",
            prefix: "a",
            edit_line: Some(4),
        },
        Source {
            file: "b.txt",
            prefix: "b",
            edit_line: Some(11),
        },
        Source {
            file: "c.txt",
            prefix: "c",
            edit_line: Some(16),
        },
    ];
    let (repo, history) = merged_renames(&sources);

    assert_blame_matches_git(&repo, &sources, &history);
}

#[test]
fn blame_after_merging_two_renamed_files_where_only_one_was_changed_matches_git() {
    require_git!();
    let sources = [
        Source {
            file: "a.txt",
            prefix: "a",
            edit_line: Some(4),
        },
        Source {
            file: "b.txt",
            prefix: "b",
            edit_line: None,
        },
    ];
    let (repo, history) = merged_renames(&sources);

    assert_blame_matches_git(&repo, &sources, &history);
    // The never-edited file's lines all come from the root commit, including
    // the line at the position the other file was edited in.
    let engine = engine_line_commits(&repo, "f.txt");
    assert!(engine[LINES_PER_SOURCE..]
        .iter()
        .all(|hash| *hash == history.root));
}
