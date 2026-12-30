// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! The commit walk and the ref scan, checked against what git itself reports.

#[macro_use]
mod common;

use ggl_core::log::{self, WalkOptions};
use ggl_core::refs::read_refs;
use ggl_core::repository::Repo;
use ggl_core::types::{CommitOrdering, RefReadOptions};

use common::TestRepo;

fn open(repo: &TestRepo) -> Repo {
    Repo::discover(repo.path()).expect("could not open the fixture repository")
}

fn walk_all(repo: &TestRepo, limit: usize, ordering: CommitOrdering) -> Vec<String> {
    let engine = open(repo);
    let tips = log::all_tips(&engine, true, true).expect("could not resolve the tips");
    let options = WalkOptions {
        limit,
        ordering,
        ..Default::default()
    };
    log::walk(&engine, &tips, &options)
        .expect("the walk failed")
        .into_iter()
        .map(|record| record.hash)
        .collect()
}

#[test]
fn walks_a_linear_history_in_the_same_order_as_git() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "first");
    repo.commit_file("b.txt", "2", "second");
    repo.commit_file("c.txt", "3", "third");

    let expected = repo.log_hashes(&["--date-order", "--all"]);
    assert_eq!(walk_all(&repo, 100, CommitOrdering::Date), expected);
}

#[test]
fn walks_a_branching_history_in_the_same_order_as_git() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "base");
    repo.git(&["checkout", "--quiet", "-b", "feature"]);
    repo.commit_file("feature.txt", "f", "feature work");
    repo.git(&["checkout", "--quiet", "main"]);
    repo.commit_file("main.txt", "m", "main work");
    repo.git(&[
        "merge",
        "--quiet",
        "--no-ff",
        "-m",
        "merge feature",
        "feature",
    ]);

    let expected = repo.log_hashes(&["--date-order", "--all"]);
    assert_eq!(walk_all(&repo, 100, CommitOrdering::Date), expected);
}

#[test]
fn never_shows_a_parent_before_its_child() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "base");
    repo.git(&["checkout", "--quiet", "-b", "feature"]);
    repo.commit_file("f1.txt", "f", "feature one");
    repo.commit_file("f2.txt", "f", "feature two");
    repo.git(&["checkout", "--quiet", "main"]);
    repo.commit_file("m1.txt", "m", "main one");
    repo.git(&["merge", "--quiet", "--no-ff", "-m", "merge", "feature"]);

    // The invariant every one of git's orderings guarantees, and the one the graph renderer
    // depends on to lay out its lanes.
    for ordering in [
        CommitOrdering::Date,
        CommitOrdering::AuthorDate,
        CommitOrdering::Topo,
    ] {
        let hashes = walk_all(&repo, 100, ordering);
        let position: std::collections::HashMap<&str, usize> = hashes
            .iter()
            .enumerate()
            .map(|(index, hash)| (hash.as_str(), index))
            .collect();

        let engine = open(&repo);
        let git = engine.borrow();
        for hash in &hashes {
            let id = gix::ObjectId::from_hex(hash.as_bytes()).unwrap();
            let commit = git.find_commit(id).unwrap();
            for parent in commit.parent_ids() {
                let parent = parent.detach().to_string();
                if let Some(&parent_index) = position.get(parent.as_str()) {
                    assert!(
                        parent_index > position[hash.as_str()],
                        "{ordering:?}: parent {parent} was shown before its child {hash}"
                    );
                }
            }
        }
    }
}

#[test]
fn limits_the_page_to_the_requested_size() {
    require_git!();
    let mut repo = TestRepo::new();
    for index in 0..20 {
        repo.commit_file("a.txt", &index.to_string(), &format!("commit {index}"));
    }

    let hashes = walk_all(&repo, 5, CommitOrdering::Date);
    assert_eq!(hashes.len(), 5);
    assert_eq!(
        hashes,
        repo.log_hashes(&["--date-order", "--all", "--max-count=5"])
    );
}

#[test]
fn reads_the_commit_fields_the_graph_renders() {
    require_git!();
    let mut repo = TestRepo::new();
    let hash = repo.commit_file("a.txt", "1", "the subject line\n\nthe body");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let records = log::walk(
        &engine,
        &tips,
        &WalkOptions {
            limit: 10,
            ..Default::default()
        },
    )
    .unwrap();

    assert_eq!(records.len(), 1);
    let record = &records[0];
    assert_eq!(record.hash, hash);
    assert_eq!(record.author, "Test User");
    assert_eq!(record.email, "test@example.com");
    // The graph's message column shows the subject only, as `git log --format=%s` does.
    assert_eq!(record.message, "the subject line");
    assert!(record.parents.is_empty());
    assert_eq!(
        record.date.to_string(),
        repo.git(&["log", "-1", "--format=%ct"]).trim()
    );
}

#[test]
fn filters_commits_by_author() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "by the default user");
    repo.git(&["config", "user.name", "Other Person"]);
    repo.git(&["config", "user.email", "other@example.com"]);
    let other = repo.commit_file("b.txt", "2", "by the other user");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let options = WalkOptions {
        limit: 100,
        authors: Some(vec!["Other Person".to_string()]),
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();

    assert_eq!(records.len(), 1);
    assert_eq!(records[0].hash, other);
}

#[test]
fn filters_commits_by_path() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("src/a.txt", "1", "touches src");
    repo.commit_file("docs/b.txt", "2", "touches docs");
    repo.commit_file("src/c.txt", "3", "touches src again");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).expect("could not resolve the tips");
    let options = WalkOptions {
        limit: 100,
        filter_paths: vec!["src".to_string()],
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();
    let hashes: Vec<String> = records.iter().map(|record| record.hash.clone()).collect();

    assert_eq!(
        hashes,
        repo.log_hashes(&["--format=%H", "--all", "--", "src"])
    );
}

#[test]
fn path_filter_spellings_and_an_empty_author_list_filter_nothing_extra() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("sub/a.txt", "1", "touches sub");
    repo.commit_file("other/b.txt", "2", "touches other");
    repo.commit_file("sub/c.txt", "3", "touches sub again");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let expected = repo.log_hashes(&["--all", "--", "sub/a.txt"]);

    // The spellings a caller can hand over for the same repository-relative path — a leading
    // `./`, a Windows separator — name the path git knows, not a path that matches nothing.
    for spelling in ["./sub/a.txt", "sub\\a.txt"] {
        let options = WalkOptions {
            limit: 100,
            filter_paths: vec![spelling.to_string()],
            ..Default::default()
        };
        let records = log::walk(&engine, &tips, &options).unwrap();
        let hashes: Vec<String> = records.iter().map(|record| record.hash.clone()).collect();
        assert_eq!(hashes, expected, "filter path spelling {spelling:?}");
    }

    // An empty author list is no author filter (the CLI passes no `--author` for one), not a
    // filter that matches nobody.
    let options = WalkOptions {
        limit: 100,
        authors: Some(Vec::new()),
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();
    assert_eq!(records.len(), 3);
}

#[test]
fn filters_commits_by_a_single_file_path() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("src/keep.txt", "1", "base");
    let added = repo.commit_file("src/watched.txt", "1", "add the watched file");
    // A sibling changing must not read as the watched file changing, even though both commits
    // rewrite the same directory tree.
    repo.commit_file("src/keep.txt", "2", "touch only the sibling");
    repo.remove("src/watched.txt");
    let removed = repo.commit("remove the watched file");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let options = WalkOptions {
        limit: 100,
        filter_paths: vec!["src/watched.txt".to_string()],
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();
    let hashes: Vec<String> = records.iter().map(|record| record.hash.clone()).collect();

    assert_eq!(
        hashes,
        repo.log_hashes(&["--format=%H", "--all", "--", "src/watched.txt"])
    );
    assert_eq!(hashes, vec![removed, added]);
}

#[test]
fn filters_commits_by_several_paths_at_once() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("src/a.txt", "1", "base");
    let second = repo.commit_file("docs/b.txt", "2", "docs");
    repo.commit_file("src/c.txt", "3", "src");
    repo.commit_file("other/d.txt", "4", "neither of the filtered paths");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let options = WalkOptions {
        limit: 100,
        filter_paths: vec!["src/a.txt".to_string(), "docs/b.txt".to_string()],
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();
    let hashes: Vec<String> = records.iter().map(|record| record.hash.clone()).collect();

    assert_eq!(
        hashes,
        repo.log_hashes(&["--format=%H", "--all", "--", "src/a.txt", "docs/b.txt"])
    );
    assert_eq!(hashes, vec![second, first]);
}

#[test]
fn a_mode_change_counts_as_a_change_to_the_file() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("run.sh", "1", "base");
    // The filesystem cannot carry the bit everywhere, so the index is told directly — the mode is
    // part of a tree entry, and a commit that only flips it is in the file's history.
    repo.git(&["config", "core.filemode", "false"]);
    repo.git(&["update-index", "--chmod=+x", "run.sh"]);
    let flipped = repo.commit("make the file executable");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let options = WalkOptions {
        limit: 100,
        filter_paths: vec!["run.sh".to_string()],
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();
    let hashes: Vec<String> = records.iter().map(|record| record.hash.clone()).collect();

    assert_eq!(
        hashes,
        repo.log_hashes(&["--format=%H", "--all", "--", "run.sh"])
    );
    assert!(hashes.contains(&flipped));
}

#[test]
fn a_merge_carrying_a_branchs_changes_in_stays_out_of_the_filtered_log() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("src/a.txt", "1", "base");
    repo.git(&["checkout", "--quiet", "-b", "feature"]);
    let feature = repo.commit_file("src/feature.txt", "f", "feature work");
    repo.git(&["checkout", "--quiet", "main"]);
    let main = repo.commit_file("docs/main.txt", "m", "main work");
    repo.git(&[
        "merge",
        "--quiet",
        "--no-ff",
        "-m",
        "merge feature",
        "feature",
    ]);

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();

    // The merge is treesame to the feature side for src, and to the main side for docs, so neither
    // filtered log shows it — matching `git log -- <path>`, which simplifies it away.
    for (path, expected) in [("src", vec![feature, base]), ("docs", vec![main])] {
        let options = WalkOptions {
            limit: 100,
            filter_paths: vec![path.to_string()],
            ..Default::default()
        };
        let records = log::walk(&engine, &tips, &options).unwrap();
        let hashes: Vec<String> = records.iter().map(|record| record.hash.clone()).collect();
        assert_eq!(hashes, expected, "filtering by {path}");
        assert_eq!(
            hashes,
            repo.log_hashes(&["--format=%H", "--all", "--", path]),
            "git disagrees about filtering by {path}"
        );
    }
}

#[test]
fn keeps_reparenting_when_the_author_filter_hides_the_commits_between() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("src/a.txt", "1", "by the default user");
    repo.git(&["config", "user.name", "Other Person"]);
    repo.git(&["config", "user.email", "other@example.com"]);
    repo.commit_file("docs/b.txt", "2", "by the other user");
    repo.git(&["config", "user.name", "Test User"]);
    repo.git(&["config", "user.email", "test@example.com"]);
    let top = repo.commit_file("src/c.txt", "3", "by the default user again");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let options = WalkOptions {
        limit: 100,
        authors: Some(vec!["Test User".to_string()]),
        filter_paths: vec!["src".to_string()],
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();
    let hashes: Vec<String> = records.iter().map(|record| record.hash.clone()).collect();

    // The other user's commit was read by the walk even though both filters hid it — that is what
    // lets the src commit above it find its nearest shown ancestor, the base commit.
    assert_eq!(hashes, vec![top, base.clone()]);
    assert_eq!(records[0].parents, vec![base]);
}

#[test]
fn keeps_the_graph_connected_when_filtering_by_path() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("src/a.txt", "1", "touches src");
    repo.commit_file("docs/b.txt", "2", "touches docs only");
    let third = repo.commit_file("src/c.txt", "3", "touches src again");

    let engine = open(&repo);
    let tips = log::all_tips(&engine, true, true).unwrap();
    let options = WalkOptions {
        limit: 100,
        filter_paths: vec!["src".to_string()],
        ..Default::default()
    };
    let records = log::walk(&engine, &tips, &options).unwrap();

    // The docs-only commit is hidden, so the src commit above it must be re-parented onto the src
    // commit below it — otherwise the graph would render as two disconnected fragments.
    let newest = records
        .iter()
        .find(|record| record.hash == third)
        .expect("the newest commit");
    assert_eq!(
        newest.parents,
        vec![first],
        "the hidden commit was not simplified away"
    );
}

#[test]
fn reads_branches_tags_and_head() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("a.txt", "1", "first");
    repo.git(&["tag", "v1.0"]);
    repo.git(&["checkout", "--quiet", "-b", "feature"]);
    let second = repo.commit_file("b.txt", "2", "second");
    repo.git(&["tag", "-a", "v2.0", "-m", "annotated"]);

    let engine = open(&repo);
    let snapshot = read_refs(&engine, &RefReadOptions::default()).unwrap();

    assert_eq!(snapshot.ref_data.head.as_deref(), Some(second.as_str()));
    assert_eq!(snapshot.branch_head.as_deref(), Some("feature"));
    // The checked-out branch is listed first, as `git branch` lists it.
    assert_eq!(snapshot.branches, vec!["feature", "main"]);
    assert_eq!(snapshot.tag_names, vec!["v1.0", "v2.0"]);

    let heads: Vec<(&str, &str)> = snapshot
        .ref_data
        .heads
        .iter()
        .map(|head| (head.name.as_str(), head.hash.as_str()))
        .collect();
    assert!(heads.contains(&("main", first.as_str())));
    assert!(heads.contains(&("feature", second.as_str())));

    // A lightweight tag points straight at its commit; an annotated one only reaches its commit
    // through the peeled record, which is what carries the label in the graph.
    let lightweight = snapshot
        .ref_data
        .tags
        .iter()
        .find(|tag| tag.name == "v1.0")
        .unwrap();
    assert_eq!(lightweight.hash, first);
    assert!(!lightweight.annotated);

    let peeled = snapshot
        .ref_data
        .tags
        .iter()
        .find(|tag| tag.name == "v2.0" && tag.annotated)
        .expect("the annotated tag was not peeled");
    assert_eq!(peeled.hash, second);
}

#[test]
fn reads_remote_tracking_branches_and_honours_the_view_options() {
    require_git!();
    let mut repo = TestRepo::new();
    let head = repo.commit_file("a.txt", "1", "first");
    repo.add_fake_remote("origin", "main", &head);
    repo.update_ref("refs/remotes/origin/HEAD", &head);
    repo.add_fake_remote("upstream", "main", &head);

    let engine = open(&repo);

    // Remote branches hidden entirely.
    let snapshot = read_refs(&engine, &RefReadOptions::default()).unwrap();
    assert!(snapshot.ref_data.remotes.is_empty());

    // Remote branches shown, remote HEADs hidden (the default).
    let options = RefReadOptions {
        show_remote_branches: true,
        ..Default::default()
    };
    let snapshot = read_refs(&engine, &options).unwrap();
    let names: Vec<&str> = snapshot
        .ref_data
        .remotes
        .iter()
        .map(|r| r.name.as_str())
        .collect();
    assert!(names.contains(&"origin/main"));
    assert!(names.contains(&"upstream/main"));
    assert!(
        !names.contains(&"origin/HEAD"),
        "remote HEADs should be hidden by default"
    );
    assert!(snapshot
        .branches
        .contains(&"remotes/origin/main".to_string()));

    // A hidden remote drops out completely.
    let options = RefReadOptions {
        show_remote_branches: true,
        hide_remotes: vec!["upstream".to_string()],
        ..Default::default()
    };
    let snapshot = read_refs(&engine, &options).unwrap();
    let names: Vec<&str> = snapshot
        .ref_data
        .remotes
        .iter()
        .map(|r| r.name.as_str())
        .collect();
    assert!(names.contains(&"origin/main"));
    assert!(!names.contains(&"upstream/main"));
}

// Deliberate behavior change (R06, integrator decision): the `/changes/` filter is removed, so these
// refs are remote branches as the CLI shows them. The former test asserted the filter.
#[test]
fn lists_code_review_change_refs_as_remote_branches_like_git() {
    require_git!();
    let mut repo = TestRepo::new();
    let head = repo.commit_file("a.txt", "1", "first");
    repo.add_fake_remote("origin", "main", &head);
    repo.update_ref("refs/remotes/origin/changes/45/12345/1", &head);
    repo.update_ref("refs/remotes/origin/changes/45/12345/meta", &head);

    let engine = open(&repo);

    // A `changes/` segment is an ordinary branch name: the ref is listed as a remote branch, in the
    // graph and in the Branches dropdown, exactly as `git for-each-ref refs/remotes` lists it.
    let options = RefReadOptions {
        show_remote_branches: true,
        ..Default::default()
    };
    let snapshot = read_refs(&engine, &options).unwrap();
    let listed = repo.git(&["for-each-ref", "--format=%(refname)", "refs/remotes"]);
    for name in ["origin/changes/45/12345/1", "origin/changes/45/12345/meta"] {
        assert!(listed.contains(&format!("refs/remotes/{name}")));
        let entry = snapshot
            .ref_data
            .remotes
            .iter()
            .find(|r| r.name == name)
            .unwrap_or_else(|| panic!("{name} was dropped"));
        assert_eq!(entry.hash, head);
        assert!(snapshot.branches.contains(&format!("remotes/{name}")));
    }
}

#[test]
fn an_empty_repository_reports_no_head_rather_than_failing() {
    require_git!();
    let repo = TestRepo::new();
    let engine = open(&repo);

    let snapshot = read_refs(&engine, &RefReadOptions::default()).unwrap();
    assert_eq!(snapshot.ref_data.head, None);
    // The unborn branch has no ref, but its name is still listed — as the CLI backend and
    // `git status` report it — so the view names the branch the first commit will land on.
    assert_eq!(snapshot.branches, vec!["main"]);
}

/// Write a tag object carrying a PGP signature block, without needing a keyring.
///
/// The engine only reports signature *presence*, so a fabricated block exercises exactly the
/// path a real signature would, and the fixture stays deterministic on a machine with no GPG.
fn write_signed_tag(repo: &TestRepo, tag_name: &str, target: &str) {
    let object = format!(
        "object {target}\n\
         type commit\n\
         tag {tag_name}\n\
         tagger Test <test@example.invalid> 0 +0000\n\
         \n\
         a signed tag\n\
         -----BEGIN PGP SIGNATURE-----\n\
         \n\
         aBcD\n\
         -----END PGP SIGNATURE-----\n"
    );
    let hash = repo.git_stdin(&["hash-object", "-t", "tag", "-w", "--stdin"], &object);
    repo.update_ref(&format!("refs/tags/{tag_name}"), hash.trim());
}

#[test]
fn reports_tag_signature_presence_the_way_for_each_ref_does() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("a.txt", "1", "first");
    // Three of the four shapes `for-each-ref %(contents:signature)` distinguishes. The fourth —
    // a lightweight tag over a *signed commit* — is false by construction here: the check reads
    // the tag object, and a lightweight tag has none, so a commit's own signature never leaks
    // into a tag badge. Verified against git directly before this was written.
    repo.git(&["tag", "lightweight"]);
    repo.git(&["tag", "-a", "annotated", "-m", "unsigned annotated"]);
    write_signed_tag(&repo, "signed", &first);

    let engine = open(&repo);
    let snapshot = read_refs(&engine, &RefReadOptions::default()).unwrap();

    let signed_for = |name: &str| -> bool {
        snapshot
            .ref_data
            .tags
            .iter()
            .find(|tag| tag.name == name)
            .unwrap_or_else(|| panic!("the tag {name} was not read"))
            .signed
    };
    assert!(
        !signed_for("lightweight"),
        "a lightweight tag is never signed"
    );
    assert!(
        !signed_for("annotated"),
        "an unsigned annotated tag is not signed"
    );
    assert!(
        signed_for("signed"),
        "a signed tag object was reported unsigned"
    );

    // Both records of an annotated tag agree, because the signature belongs to the tag rather
    // than to either hash, and the graph attaches the peeled record.
    let records: Vec<bool> = snapshot
        .ref_data
        .tags
        .iter()
        .filter(|tag| tag.name == "signed")
        .map(|tag| tag.signed)
        .collect();
    assert_eq!(
        records,
        vec![true, true],
        "the peeled record lost the signature"
    );
}

#[test]
fn resolves_a_symbolic_remote_head_rather_than_dropping_it() {
    require_git!();
    let mut repo = TestRepo::new();
    let head = repo.commit_file("a.txt", "1", "first");
    repo.add_fake_remote("origin", "main", &head);
    // What `git clone` writes: a *symbolic* ref, unlike the direct one the neighbouring test
    // uses. `for-each-ref %(objectname)` reports the object it resolves to, so the view shows
    // the label — dropping it here is what used to cost a `for-each-ref` spawn to put back.
    repo.git(&[
        "symbolic-ref",
        "refs/remotes/origin/HEAD",
        "refs/remotes/origin/main",
    ]);

    let engine = open(&repo);
    let options = RefReadOptions {
        show_remote_branches: true,
        show_remote_heads: true,
        ..Default::default()
    };
    let snapshot = read_refs(&engine, &options).unwrap();

    let entry = snapshot
        .ref_data
        .remotes
        .iter()
        .find(|r| r.name == "origin/HEAD")
        .expect("the symbolic remote HEAD was dropped");
    assert_eq!(entry.hash, head, "the symref resolved to the wrong object");
}

fn tag_hashes(snapshot: &ggl_core::types::RefSnapshot, name: &str) -> Vec<String> {
    snapshot
        .ref_data
        .tags
        .iter()
        .filter(|tag| tag.name == name)
        .map(|tag| tag.hash.clone())
        .collect()
}

#[test]
fn hides_a_remote_tracking_tag_that_mirrors_the_same_local_tag() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("a.txt", "1", "first");
    let second = repo.commit_file("b.txt", "2", "second");
    repo.git(&["tag", "-a", "annotated", "-m", "annotated", &first]);
    repo.git(&["tag", "light", &second]);
    let annotated = repo.rev_parse("refs/tags/annotated");
    for remote in ["origin", "dev"] {
        repo.configure_remote(remote);
        repo.update_ref(&format!("refs/remotes/{remote}/tags/annotated"), &annotated);
        repo.update_ref(&format!("refs/remotes/{remote}/tags/light"), &second);
    }

    let engine = open(&repo);
    let options = RefReadOptions {
        show_remote_branches: true,
        ..Default::default()
    };
    let snapshot = read_refs(&engine, &options).unwrap();

    for remote in ["origin", "dev"] {
        assert!(tag_hashes(&snapshot, &format!("{remote}/annotated")).is_empty());
        assert!(tag_hashes(&snapshot, &format!("{remote}/light")).is_empty());
    }
    // The local tags are untouched.
    assert_eq!(tag_hashes(&snapshot, "annotated").len(), 2);
    assert_eq!(tag_hashes(&snapshot, "light"), vec![second]);
}

#[test]
fn keeps_a_remote_tracking_tag_that_differs_or_has_no_local_tag() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("a.txt", "1", "first");
    let second = repo.commit_file("b.txt", "2", "second");
    repo.git(&["tag", "moved", &first]);
    repo.git(&["tag", "-a", "note", "-m", "one", &first]);
    // Same commit, but a different tag object: not the same tag.
    repo.git(&["tag", "-a", "other", "-m", "two", &first]);
    let other = repo.rev_parse("refs/tags/other");
    repo.configure_remote("origin");
    repo.update_ref("refs/remotes/origin/tags/moved", &second);
    repo.update_ref("refs/remotes/origin/tags/note", &other);
    repo.update_ref("refs/remotes/origin/tags/remote-only", &second);

    let engine = open(&repo);
    let options = RefReadOptions {
        show_remote_branches: true,
        ..Default::default()
    };
    let snapshot = read_refs(&engine, &options).unwrap();

    assert_eq!(tag_hashes(&snapshot, "origin/moved"), vec![second.clone()]);
    assert_eq!(tag_hashes(&snapshot, "origin/remote-only"), vec![second]);
    // The annotated mirror keeps both records: the tag object and the peeled commit.
    assert_eq!(tag_hashes(&snapshot, "origin/note").len(), 2);
}

#[test]
fn a_hidden_remote_shows_no_tracking_tag_at_all() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("a.txt", "1", "first");
    repo.configure_remote("dev");
    repo.update_ref("refs/remotes/dev/tags/only", &first);

    let engine = open(&repo);
    let options = RefReadOptions {
        show_remote_branches: true,
        hide_remotes: vec!["dev".to_string()],
        ..Default::default()
    };
    let snapshot = read_refs(&engine, &options).unwrap();
    assert!(tag_hashes(&snapshot, "dev/only").is_empty());
}
