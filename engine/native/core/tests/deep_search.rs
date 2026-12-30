// SPDX-License-Identifier: AGPL-3.0-or-later

//! The Deep Search tab's search: what matches, what counts as hidden and why, and the order and
//! the pages it comes in. The Git command line is held to the same answers by
//! `tests/backend/engine/deepSearchParity.test.ts`.

#[macro_use]
mod common;

use std::sync::atomic::AtomicBool;

use ggl_core::types::{DeepSearchCommit, DeepSearchOptions, DeepSearchPage, HiddenKind};
use ggl_core::{deep_search, repository::Repo, ErrorKind};

use common::TestRepo;

fn open(repo: &TestRepo) -> Repo {
    Repo::discover(repo.path()).expect("could not open the fixture repository")
}

fn options(query: &str) -> DeepSearchOptions {
    DeepSearchOptions {
        query: query.to_string(),
        page_size: 100,
        show_tags: true,
        show_remote_branches: true,
        ..Default::default()
    }
}

fn with_hidden(query: &str) -> DeepSearchOptions {
    DeepSearchOptions {
        include_hidden: true,
        ..options(query)
    }
}

fn only_hidden(query: &str) -> DeepSearchOptions {
    DeepSearchOptions {
        only_hidden: true,
        ..options(query)
    }
}

fn page(engine: &Repo, options: &DeepSearchOptions) -> DeepSearchPage {
    deep_search::search(engine, options, &AtomicBool::new(false)).expect("the search failed")
}

fn found(repo: &TestRepo, options: &DeepSearchOptions) -> Vec<DeepSearchCommit> {
    page(&open(repo), options).commits
}

fn subjects(repo: &TestRepo, options: &DeepSearchOptions) -> Vec<String> {
    let commits = found(repo, options).into_iter();
    commits.map(|found| found.commit.message).collect()
}

/// Every subject with what holds the commit.
fn kinds(repo: &TestRepo, options: &DeepSearchOptions) -> Vec<(String, Option<HiddenKind>)> {
    let commits = found(repo, options).into_iter();
    commits
        .map(|found| (found.commit.message, found.hidden))
        .collect()
}

fn named(subject: &str, hidden: Option<HiddenKind>) -> (String, Option<HiddenKind>) {
    (subject.to_string(), hidden)
}

/// A commit no ref names, dated `second` seconds after the fixture's first commit.
fn orphan(repo: &TestRepo, parents: &[&str], second: u32, message: &str) -> String {
    let date = format!("{} +0000", 1_600_000_060 + u64::from(second));
    let tree = repo.rev_parse("HEAD^{tree}");
    let mut args = vec!["commit-tree", "-m", message, &tree];
    for parent in parents {
        args.extend(["-p", parent]);
    }
    let envs = [
        ("GIT_AUTHOR_DATE", date.as_str()),
        ("GIT_COMMITTER_DATE", date.as_str()),
    ];
    repo.git_in(repo.path(), &args, &envs).trim().to_string()
}

/// Git prints what it can of a commit whose author or committer line it cannot split; the engine
/// leaves such a commit to it, whichever part of the search meets it first.
#[test]
fn a_malformed_identity_is_left_to_git() {
    require_git!();
    let good = "Test <test@example.com> 1600000300 +0000";
    let bad = "Nobody 1600000300 +0000";
    for (author, committer) in [(bad, good), (good, bad)] {
        let mut repo = TestRepo::new();
        let head = repo.commit("first");
        let tree = repo.rev_parse("HEAD^{tree}");
        let object = format!(
            "tree {tree}\nparent {head}\nauthor {author}\ncommitter {committer}\n\nmalformed\n"
        );
        let hash = repo.git_stdin(
            &[
                "hash-object",
                "-t",
                "commit",
                "-w",
                "--literally",
                "--stdin",
            ],
            &object,
        );
        let engine = open(&repo);
        let kind = |options: &DeepSearchOptions| {
            deep_search::search(&engine, options, &AtomicBool::new(false))
                .expect_err("the engine answered")
                .kind
        };
        assert_eq!(kind(&with_hidden("")), ErrorKind::Unsupported);
        assert_eq!(kind(&only_hidden("malformed")), ErrorKind::Unsupported);
        assert_eq!(kind(&with_hidden(hash.trim())), ErrorKind::Unsupported);
        if author == bad {
            // Neither the message nor the hash matches, so the author is looked at.
            assert_eq!(kind(&with_hidden("somebody")), ErrorKind::Unsupported);
            let mut by_author = with_hidden("");
            by_author.authors = Some(vec!["Test".to_string()]);
            assert_eq!(kind(&by_author), ErrorKind::Unsupported);
        }
    }
}

#[test]
fn finds_literal_text_in_any_case_in_the_whole_message() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file(
        "a.txt",
        "1",
        "release a.c happened\n\nThe body has WINDMILLS",
    );
    repo.commit_file("b.txt", "2", "release abc (unbalanced");

    assert_eq!(subjects(&repo, &options("a.c")), ["release a.c happened"]);
    assert_eq!(subjects(&repo, &options("(")), ["release abc (unbalanced"]);
    // Shown is the subject alone, wherever the match is.
    let body = subjects(&repo, &options("windMills"));
    assert_eq!(body, ["release a.c happened"]);
    assert_eq!(subjects(&repo, &options("  release ")).len(), 2);
    assert!(subjects(&repo, &options("nowhere")).is_empty());
}

#[test]
fn finds_an_author_by_name_or_email_and_a_commit_by_its_hash() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("a.txt", "1", "nothing relevant");
    repo.commit_as("Ada Lovelace", "ada@example.invalid", "by ada about ada");

    assert_eq!(subjects(&repo, &options("LOVELACE")), ["by ada about ada"]);
    assert_eq!(
        subjects(&repo, &options("lace <ada@")),
        ["by ada about ada"]
    );
    let prefix = &first.to_uppercase()[..9];
    assert_eq!(subjects(&repo, &options(prefix)), ["nothing relevant"]);
    // Shorter than the shortest prefix Git takes.
    assert!(subjects(&repo, &options(&first[..3])).is_empty());
}

#[test]
fn the_author_filter_applies_to_every_commit_and_to_whole_names() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_as("Bob", "bob@example.invalid", "match from bob");
    repo.commit_as("Bobby", "bobby@example.invalid", "match from bobby");
    repo.commit_as("Bob", "bob@example.invalid", "match from bob, lost");
    repo.commit_as("Bobby", "bobby@example.invalid", "match from bobby, lost");
    repo.git(&["reset", "--quiet", "--hard", "HEAD~2"]);

    let mut asked = with_hidden("match");
    asked.authors = Some(vec!["bob".to_string()]);
    assert_eq!(
        subjects(&repo, &asked),
        ["match from bob, lost", "match from bob"]
    );
    asked.authors = Some(Vec::new());
    assert_eq!(subjects(&repo, &asked).len(), 4);
}

#[test]
fn says_what_still_holds_each_hidden_commit() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "on main");
    repo.commit_file("a.txt", "2", "reset away, below");
    repo.commit_file("a.txt", "3", "reset away");
    repo.git(&["reset", "--quiet", "--hard", "HEAD~2"]);
    let lost = orphan(&repo, &[&base], 300, "lost");
    orphan(&repo, &[&lost], 400, "child of lost");
    let below = orphan(&repo, &[&base], 500, "below a backup");
    let backup = orphan(&repo, &[&below], 600, "a backup");
    repo.update_ref("refs/original/refs/heads/old", &backup);
    let leftover = orphan(&repo, &[&base], 700, "of a remote long gone");
    repo.update_ref("refs/remotes/gone/main", &leftover);
    let prefetched = orphan(&repo, &[&base], 800, "prefetched");
    repo.update_ref("refs/prefetch/remotes/origin/main", &prefetched);

    let hidden = [
        named("of a remote long gone", Some(HiddenKind::OtherRef)),
        named("a backup", Some(HiddenKind::OtherRef)),
        named("below a backup", Some(HiddenKind::OtherRef)),
        named("child of lost", Some(HiddenKind::Unreachable)),
        named("lost", Some(HiddenKind::Unreachable)),
        named("reset away", Some(HiddenKind::Reflog)),
        named("reset away, below", Some(HiddenKind::Reflog)),
    ];
    // Asked for hidden commits alone, no text means all of them.
    assert_eq!(kinds(&repo, &only_hidden("")), hidden);
    assert_eq!(
        kinds(&repo, &only_hidden("reset")),
        hidden[5..].to_vec(),
        "the text still counts"
    );
    let mut all = hidden.to_vec();
    all.push(named("on main", None));
    assert_eq!(kinds(&repo, &with_hidden("")), all);
    assert_eq!(kinds(&repo, &options("")), all[7..]);
}

#[test]
fn a_commit_something_else_shows_is_not_hidden() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "on main");
    let detached = orphan(&repo, &[&base], 100, "of a detached worktree");
    let tagged = orphan(&repo, &[&base], 200, "of a tag");
    let tracked = orphan(&repo, &[&base], 300, "of a remote");
    let concealed = orphan(&repo, &[&base], 400, "of a remote the view hides");
    repo.git(&["worktree", "add", "--detach", "--quiet", "other", &detached]);
    repo.git(&["tag", "-a", "-m", "a tag", "v1", &tagged]);
    repo.add_fake_remote("team/fork", "main", &tracked);
    repo.add_fake_remote("concealed", "main", &concealed);

    let mut asked = with_hidden("of a");
    asked.hide_remotes = vec!["concealed".to_string()];
    let expected = ["of a remote", "of a tag", "of a detached worktree"];
    assert_eq!(kinds(&repo, &asked), expected.map(|name| named(name, None)));
    // What the filters leave out is not found, and not taken for hidden either.
    asked.show_tags = false;
    asked.show_remote_branches = false;
    assert_eq!(subjects(&repo, &asked), ["of a detached worktree"]);
    asked.only_hidden = true;
    assert!(subjects(&repo, &asked).is_empty());
}

#[test]
fn a_stash_is_found_and_not_lost_until_it_is_dropped() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "on main");
    // Git writes the index of all three as one commit if they are of the same second.
    for (message, seconds) in [
        ("dropped", 1_800_000_000),
        ("older", 1_800_000_060),
        ("newest", 1_800_000_120),
    ] {
        repo.write("a.txt", message);
        repo.write("untracked.txt", message);
        let date = format!("{seconds} +0000");
        repo.git_in(
            repo.path(),
            &["stash", "push", "--quiet", "-u", "-m", message],
            &[("GIT_AUTHOR_DATE", &date), ("GIT_COMMITTER_DATE", &date)],
        );
    }
    repo.git(&["stash", "drop", "--quiet", "stash@{2}"]);

    let mut all = kinds(&repo, &with_hidden("on main"));
    all.sort_by(|left, right| left.0.cmp(&right.0));
    assert_eq!(
        all,
        [
            named("On main: dropped", Some(HiddenKind::Unreachable)),
            named("On main: newest", None),
            named("On main: older", None),
            // What Git keeps behind the dropped one. Behind the others it is no result.
            named("index on main: ", Some(HiddenKind::Unreachable)),
            named("on main", None),
            named("untracked files on main: ", Some(HiddenKind::Unreachable)),
        ]
        .map(|(subject, kind)| {
            let base = &repo.head()[..7];
            let subject = if subject.ends_with(": ") {
                format!("{subject}{base} on main")
            } else {
                subject
            };
            (subject, kind)
        })
    );
    assert_eq!(subjects(&repo, &options("on main:")).len(), 2);
    assert_eq!(subjects(&repo, &only_hidden("")).len(), 3);
    let mut branch = options("on main");
    branch.branches = Some(vec!["main".to_string()]);
    assert_eq!(subjects(&repo, &branch), ["on main"]);
}

#[test]
fn chosen_branches_say_nothing_about_a_hidden_commit() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "base");
    repo.git(&["branch", "side"]);
    repo.commit_file("a.txt", "2", "on main");
    orphan(&repo, &[&base], 300, "lost");
    let trunk = orphan(&repo, &[&base], 400, "of git svn");
    repo.update_ref("refs/remotes/trunk", &trunk);

    let mut asked = with_hidden("");
    asked.branches = Some(vec!["side".to_string()]);
    let lost = named("lost", Some(HiddenKind::Unreachable));
    let svn = named("of git svn", Some(HiddenKind::OtherRef));
    assert_eq!(
        kinds(&repo, &asked),
        [svn.clone(), lost.clone(), named("base", None)]
    );
    // Found on the branch as well as among the hidden ones, and listed once.
    asked.branches = Some(vec!["remotes/trunk".to_string()]);
    assert_eq!(kinds(&repo, &asked), [svn, lost, named("base", None)]);

    asked.branches = Some(vec!["--glob=refs/heads/s*".to_string()]);
    let refused = deep_search::search(&open(&repo), &asked, &AtomicBool::new(false));
    assert_eq!(refused.unwrap_err().kind, ErrorKind::Unsupported);
}

#[test]
fn names_the_refs_at_each_commit() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "base");
    repo.git(&["tag", "v1"]);
    repo.add_fake_remote("origin", "main", &base);
    repo.update_ref("refs/tool/snapshot", &base);
    let kept = orphan(&repo, &[&base], 100, "kept");
    repo.update_ref("refs/tool/kept", &kept);

    let labels = |options: &DeepSearchOptions| -> Vec<Vec<String>> {
        found(&repo, options)
            .into_iter()
            .map(|DeepSearchCommit { commit, .. }| {
                let mut names = commit.heads;
                names.extend(commit.tags.into_iter().map(|tag| tag.name));
                names.extend(commit.remotes.into_iter().map(|remote| remote.name));
                names.extend(commit.others);
                names
            })
            .collect()
    };
    assert_eq!(
        labels(&with_hidden("")),
        [
            vec!["tool/kept"],
            vec!["main", "v1", "origin/main", "tool/snapshot"]
        ]
    );
    // Without hidden commits it names what the graph names.
    let mut asked = options("");
    assert_eq!(labels(&asked), [["main", "v1", "origin/main"]]);
    asked.show_tags = false;
    asked.show_remote_branches = false;
    assert_eq!(labels(&asked), [["main"]]);
}

#[test]
fn lists_the_history_as_git_log_does_and_the_hidden_commits_by_date() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "root");
    // Commits of one second, and a child older than its parent.
    let left = orphan(&repo, &[&base], 100, "left");
    let right = orphan(&repo, &[&base], 100, "right");
    let merge = orphan(&repo, &[&left, &right], 100, "merge");
    let skewed = orphan(&repo, &[&merge], 50, "skewed");
    repo.git(&["update-ref", "refs/heads/main", &skewed]);
    let twin = orphan(&repo, &[&base], 100, "twin");
    repo.git(&["branch", "twin", &twin]);
    let log = repo.git(&["log", "--format=%s", "HEAD", "--branches"]);
    let history: Vec<&str> = log.lines().collect();
    assert_eq!(subjects(&repo, &options("")), history);

    let mut same: Vec<(String, &str)> = ["one", "two", "three"]
        .iter()
        .map(|name| (orphan(&repo, &[&base], 70, name), *name))
        .collect();
    same.sort();
    orphan(&repo, &[&base], 100, "as old as the history");
    let expected: Vec<&str> = std::iter::once("as old as the history")
        .chain(same.iter().map(|(_, name)| *name))
        .collect();
    assert_eq!(subjects(&repo, &only_hidden("")), expected);

    // On equal dates the history comes first.
    let all = subjects(&repo, &with_hidden(""));
    let place = |subject: &str| all.iter().position(|found| found == subject).unwrap();
    assert!(place("twin") < place("as old as the history"));
    assert_eq!(all.len(), history.len() + expected.len());
}

#[test]
fn pages_follow_each_other_without_a_gap_or_a_repeat() {
    require_git!();
    let mut repo = TestRepo::new();
    let mut base = String::new();
    for number in 0..5 {
        base = repo.commit_file("a.txt", &number.to_string(), &format!("match {number}"));
    }
    for second in [30, 90, 150] {
        orphan(&repo, &[&base], second, &format!("match, lost at {second}"));
    }
    let engine = open(&repo);
    let whole = page(&engine, &with_hidden("match"));
    assert_eq!(whole.commits.len(), 8);
    assert!(!whole.has_more);

    let mut paged = Vec::new();
    for offset in (0..8).step_by(3) {
        let part = page(
            &engine,
            &DeepSearchOptions {
                offset,
                page_size: 3,
                ..with_hidden("match")
            },
        );
        assert_eq!(part.has_more, offset < 6);
        paged.extend(part.commits);
    }
    let hashes = |commits: Vec<DeepSearchCommit>| -> Vec<String> {
        commits.into_iter().map(|found| found.commit.hash).collect()
    };
    assert_eq!(hashes(paged), hashes(whole.commits));

    let mut exact = with_hidden("match");
    exact.page_size = 8;
    assert!(!page(&engine, &exact).has_more);
    exact.offset = 9;
    assert!(page(&engine, &exact).commits.is_empty());
}

#[test]
fn a_stopped_search_ends_as_cancelled() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1", "on main");
    let engine = open(&repo);
    for asked in [options("main"), only_hidden("")] {
        let stopped = deep_search::search(&engine, &asked, &AtomicBool::new(true));
        assert_eq!(stopped.unwrap_err().kind, ErrorKind::Cancelled);
        // Nothing of it is kept.
        assert!(deep_search::search(&engine, &asked, &AtomicBool::new(false)).is_ok());
    }
}

#[test]
fn a_repeated_search_sees_what_changed_since() {
    require_git!();
    let mut repo = TestRepo::new();
    let base = repo.commit_file("a.txt", "1", "on main");
    let lost = orphan(&repo, &[&base], 100, "lost");
    let engine = open(&repo);
    // Old enough for the list to be kept, as for a repository nobody wrote to just now.
    std::thread::sleep(std::time::Duration::from_millis(2100));
    let hidden = |engine: &Repo| -> Vec<(String, Option<HiddenKind>)> {
        let commits = page(engine, &only_hidden("")).commits.into_iter();
        commits
            .map(|found| (found.commit.message, found.hidden))
            .collect()
    };
    let unreachable = named("lost", Some(HiddenKind::Unreachable));
    assert_eq!(hidden(&engine), std::slice::from_ref(&unreachable));
    assert_eq!(hidden(&engine), std::slice::from_ref(&unreachable));

    orphan(&repo, &[&base], 200, "lost later");
    let later = named("lost later", Some(HiddenKind::Unreachable));
    assert_eq!(hidden(&engine), [later.clone(), unreachable]);

    repo.update_ref("refs/backup/lost", &lost);
    let backed_up = named("lost", Some(HiddenKind::OtherRef));
    assert_eq!(hidden(&engine), [later.clone(), backed_up]);

    repo.git(&["branch", "found", &lost]);
    assert_eq!(hidden(&engine), [later]);
}

#[test]
fn a_shallow_clone_ends_at_its_boundary_and_a_damaged_history_is_left_to_git() {
    require_git!();
    let mut repo = TestRepo::new();
    let first = repo.commit_file("a.txt", "1", "first");
    repo.commit_file("a.txt", "2", "second");
    repo.commit_file("a.txt", "3", "third");
    let object = format!(".git/objects/{}/{}", &first[..2], &first[2..]);
    repo.remove(&object);

    let damaged = deep_search::search(&open(&repo), &options("t"), &AtomicBool::new(false));
    assert_eq!(damaged.unwrap_err().kind, ErrorKind::Unsupported);

    repo.write(".git/shallow", &format!("{}\n", repo.rev_parse("HEAD~1")));
    let commits = found(&repo, &with_hidden("on"));
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].commit.message, "second");
    assert!(commits[0].commit.parents.is_empty());
    assert!(subjects(&repo, &only_hidden("")).is_empty());
}
