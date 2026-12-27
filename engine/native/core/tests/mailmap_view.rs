// SPDX-License-Identifier: AGPL-3.0-or-later

//! The graph, details, author list and Find with `use_mailmap` on, checked against what Git
//! prints with `--use-mailmap` and `%aN %aE %cN %cE`.

#[macro_use]
mod common;

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use ggl_core::error::ErrorKind;
use ggl_core::repository::Repo;
use ggl_core::types::{LogOptions, SearchOptions};
use ggl_core::{details, graph, log, search};

use common::TestRepo;

/// A repository holding every kind of identity the cases below map.
fn people() -> TestRepo {
    let mut repo = TestRepo::new();
    repo.commit_as("Bob", "bob@example.com", "by bob");
    repo.commit_as("Robbie", "rob@old.example.com", "by robbie, first address");
    repo.commit_as(
        "Robbie",
        "rob@older.example.com",
        "by robbie, second address",
    );
    repo.commit_as("Alice", "ALICE@Example.com", "by alice, other case");
    repo.commit_as("Carol", "carol@example.com", "by carol, unmapped");
    repo
}

fn open(dir: &Path) -> Repo {
    Repo::discover(dir).expect("could not open the fixture repository")
}

fn view_options(use_mailmap: bool) -> LogOptions {
    LogOptions {
        max_commits: 100,
        show_tags: true,
        show_remote_branches: true,
        use_mailmap,
        ..Default::default()
    }
}

/// `hash -> [name, email]` of every commit the engine's graph shows.
fn graph_identities(dir: &Path, options: &LogOptions) -> BTreeMap<String, (String, String)> {
    graph::load_commits(&open(dir), options)
        .expect("load_commits failed")
        .commits
        .into_iter()
        .map(|commit| (commit.hash, (commit.author, commit.email)))
        .collect()
}

fn git_identities(repo: &TestRepo, dir: &Path, format: &str) -> BTreeMap<String, (String, String)> {
    let format = format!("--format=%H%x1f{format}");
    repo.git_in(dir, &["log", "--all", &format], &[])
        .lines()
        .map(|line| {
            let mut fields = line.split('\x1f');
            let mut next = || fields.next().expect("a short log line").to_string();
            let hash = next();
            (hash, (next(), next()))
        })
        .collect()
}

fn git_hashes(repo: &TestRepo, dir: &Path, args: &[&str]) -> BTreeSet<String> {
    let mut command = vec!["log", "--all", "--use-mailmap", "--format=%H"];
    command.extend_from_slice(args);
    repo.git_in(dir, &command, &[])
        .lines()
        .map(str::to_string)
        .collect()
}

/// Every mapped read against Git's, for the repository at `dir`.
fn assert_parity_in(repo: &TestRepo, dir: &Path) {
    let authors = git_identities(repo, dir, "%aN%x1f%aE");
    assert_eq!(graph_identities(dir, &view_options(true)), authors, "graph");

    let committers = git_identities(repo, dir, "%cN%x1f%cE");
    let engine = open(dir);
    for (hash, author) in &authors {
        let mut commit = details::commit_details(&engine, hash).expect("details failed");
        details::apply_mailmap(&engine, &mut commit).expect("apply_mailmap failed");
        assert_eq!(&(commit.author, commit.author_email), author, "author");
        assert_eq!(
            &(commit.committer, commit.committer_email),
            &committers[hash],
            "committer"
        );
    }

    let listed: BTreeSet<String> = log::authors_with(&engine, true)
        .expect("authors failed")
        .into_iter()
        .map(|author| author.name)
        .collect();
    let expected: BTreeSet<String> = authors.values().map(|(name, _)| name.clone()).collect();
    assert_eq!(listed, expected, "author list");

    for name in &expected {
        let pattern = format!("--author={name} <");
        let filtered = LogOptions {
            authors: Some(vec![name.clone()]),
            ..view_options(true)
        };
        let shown: BTreeSet<String> = graph_identities(dir, &filtered).into_keys().collect();
        assert_eq!(
            shown,
            git_hashes(repo, dir, &["--fixed-strings", "-i", &pattern]),
            "author filter {name}"
        );

        let found: BTreeSet<String> = search::search_commits(
            &engine,
            &SearchOptions {
                query: name.clone(),
                max_results: 100,
                branches: None,
                authors: None,
                show_tags: true,
                show_remote_branches: true,
                hide_remotes: Vec::new(),
                use_author_date: false,
                use_mailmap: true,
            },
        )
        .expect("search failed")
        .into_iter()
        .filter(|result| &result.author == name)
        .map(|result| result.hash)
        .collect();
        let pattern = format!("--author={name}");
        assert_eq!(
            found,
            git_hashes(repo, dir, &["--fixed-strings", "-i", &pattern]),
            "find {name}"
        );
    }
}

fn assert_parity(repo: &TestRepo) {
    assert_parity_in(repo, repo.path());
}

/// The mailmap lines of the basic cases: a changed name, a changed address, both, two old
/// addresses that become one person, and an address written in another case.
const MAILMAP: &str = "Robert <bob@example.com>\n\
    Robbie Smith <rob@example.com> <rob@old.example.com>\n\
    Robbie Smith <rob@example.com> <rob@older.example.com>\n\
    <alice@new.example.com> <alice@example.com>\n";

#[test]
fn the_worktree_mailmap_is_shown_as_git_shows_it() {
    require_git!();
    let repo = people();
    repo.write(".mailmap", MAILMAP);
    assert_parity(&repo);

    let shown = graph_identities(repo.path(), &view_options(true));
    let names: BTreeSet<&str> = shown.values().map(|(name, _)| name.as_str()).collect();
    assert!(names.contains("Robert") && names.contains("Robbie Smith"));
    assert!(!names.contains("Bob") && !names.contains("Robbie"));
}

#[test]
fn with_the_option_off_the_commits_keep_their_own_identities() {
    require_git!();
    let repo = people();
    repo.write(".mailmap", MAILMAP);
    assert_eq!(
        graph_identities(repo.path(), &view_options(false)),
        git_identities(&repo, repo.path(), "%an%x1f%ae")
    );
    let engine = open(repo.path());
    let names: Vec<String> = log::authors(&engine)
        .unwrap()
        .into_iter()
        .map(|author| author.name)
        .collect();
    assert!(names.contains(&"Bob".to_string()));
}

#[test]
fn a_mailmap_blob_is_read() {
    require_git!();
    let repo = people();
    let id = repo.git_stdin(&["hash-object", "-w", "--stdin"], MAILMAP);
    repo.git(&["config", "mailmap.blob", id.trim()]);
    assert_parity(&repo);
}

#[test]
fn a_mailmap_file_is_read() {
    require_git!();
    let repo = people();
    repo.write("people.map", MAILMAP);
    repo.git(&["config", "mailmap.file", "people.map"]);
    assert_parity(&repo);
}

#[test]
fn two_sources_at_once_override_each_other_as_git_does() {
    require_git!();
    let repo = people();
    repo.write(".mailmap", MAILMAP);
    repo.write("people.map", "Bobby <bob@example.com>\n");
    repo.git(&["config", "mailmap.file", "people.map"]);
    assert_parity(&repo);

    repo.git(&["config", "--unset", "mailmap.file"]);
    let id = repo.git_stdin(
        &["hash-object", "-w", "--stdin"],
        "Carol Jones <carol@example.com>\n",
    );
    repo.git(&["config", "mailmap.blob", id.trim()]);
    assert_parity(&repo);
}

#[test]
fn a_bare_repository_reads_the_committed_mailmap() {
    require_git!();
    let mut repo = people();
    repo.write(".mailmap", MAILMAP);
    repo.commit("add the mailmap");
    let bare = repo.path().join("bare.git");
    repo.git(&["clone", "--quiet", "--bare", ".", bare.to_str().unwrap()]);
    assert_parity_in(&repo, &bare);
}

#[test]
fn a_matched_name_that_is_not_utf8_is_declined() {
    require_git!();
    let repo = people();
    std::fs::write(repo.path().join(".mailmap"), b"Ren\xe9 <bob@example.com>\n").unwrap();
    let engine = open(repo.path());
    let declined = |kind: ErrorKind| assert_eq!(kind, ErrorKind::Unsupported);

    declined(
        graph::load_commits(&engine, &view_options(true))
            .expect_err("the load must be declined")
            .kind,
    );
    declined(
        log::authors_with(&engine, true)
            .expect_err("the author list must be declined")
            .kind,
    );
    // Off, the same repository is served as before.
    graph::load_commits(&engine, &view_options(false)).expect("load_commits failed");
}
