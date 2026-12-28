// SPDX-License-Identifier: AGPL-3.0-or-later

//! `worktree_change_summary` has to count the lines that
//! `git status --porcelain -z --untracked-files=normal` prints in the same worktree.

#[macro_use]
mod common;

use std::path::Path;
use std::time::Duration;

use ggl_core::error::ErrorKind;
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
    let counted = worktree_change_summary(path, LIMIT, None);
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
    let count = |limit| worktree_change_summary(repo.path(), limit, None).unwrap();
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
    let count = || worktree_change_summary(repo.path(), LIMIT, None).unwrap();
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

#[test]
fn a_path_is_one_line_unless_it_left_the_index_only() {
    require_git!();
    let repo = fixture();
    repo.write("a.txt", "staged\n");
    repo.git(&["add", "a.txt"]);
    repo.write("a.txt", "changed again\n");
    repo.remove("dir/b.txt");
    assert_lines(&repo, repo.path(), &["MM a.txt", " D dir/b.txt"]);

    repo.write("dir/b.txt", "back\n");
    repo.write("dir/c.txt", "new\n");
    repo.git(&["rm", "--quiet", "-r", "--cached", "--force", "."]);
    let expected = ["D  a.txt", "D  dir/b.txt", "?? a.txt", "?? dir/"];
    assert_lines(&repo, repo.path(), &expected);
}

#[test]
fn an_untracked_folder_is_one_line_whatever_the_setting() {
    require_git!();
    let repo = fixture();
    for file in 0..50 {
        repo.write(&format!("many/{}/{file}.txt", file % 5), "new\n");
    }
    repo.write("dir/new.txt", "new\n");
    repo.write("dir/sub/one.txt", "new\n");
    repo.write("dir/sub/two.txt", "new\n");
    repo.write(".git/info/exclude", "*.log\n");
    repo.write("ignored/a.log", "log\n");
    repo.write("mixed/a.log", "log\n");
    repo.write("mixed/a.txt", "new\n");
    std::fs::create_dir_all(repo.path().join("empty/inside")).unwrap();

    let expected = ["?? dir/new.txt", "?? dir/sub/", "?? many/", "?? mixed/"];
    assert_lines(&repo, repo.path(), &expected);
    for setting in ["no", "all"] {
        repo.git(&["config", "status.showUntrackedFiles", setting]);
        assert_lines(&repo, repo.path(), &expected);
    }
}

#[test]
fn a_staged_rename_is_one_line_unless_the_configuration_says_no() {
    require_git!();
    let repo = fixture();
    repo.git(&["mv", "a.txt", "moved.txt"]);
    assert_lines(&repo, repo.path(), &["R  moved.txt"]);
    // Changed since, and with a new file at the old path.
    repo.write("moved.txt", "one\ntwo\nthree\nfour\nsix\n");
    repo.write("a.txt", "new\n");
    for (setting, expected) in [
        ("true", &["RM moved.txt", "?? a.txt"][..]),
        ("false", &["D  a.txt", "AM moved.txt", "?? a.txt"][..]),
    ] {
        repo.git(&["config", "status.renames", setting]);
        assert_lines(&repo, repo.path(), expected);
    }
}

/// When Git finds that a new file is a copy, it was not renamed from a deleted one.
#[test]
fn a_search_for_copies_is_left_to_git() {
    require_git!();
    let mut repo = fixture();
    repo.write("similar.txt", "one\ntwo\nthree\nfour\n");
    repo.commit("similar");
    repo.git(&["mv", "similar.txt", "copy.txt"]);
    repo.write("copy.txt", "one\ntwo\nthree\nfour\nfive\n");
    repo.write("a.txt", "changed\n");
    repo.git(&["add", "--all"]);
    let expected = ["M  a.txt", "R  copy.txt"];
    assert_lines(&repo, repo.path(), &expected);

    repo.git(&["config", "diff.renames", "Copies"]);
    let expected = ["M  a.txt", "C  copy.txt", "D  similar.txt"];
    assert_eq!(git_lines(&repo, repo.path()), expected);
    let error = worktree_change_summary(repo.path(), LIMIT, None).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Unsupported);
}

#[test]
fn a_dirty_submodule_is_one_line() {
    require_git!();
    let mut source = TestRepo::new();
    source.commit_file("inside.txt", "one\n", "inside");
    let url = source.path().display().to_string().replace('\\', "/");
    let mut repo = fixture();
    let allow = "protocol.file.allow=always";
    repo.git(&["-c", allow, "submodule", "add", "--quiet", &url, "sub"]);
    assert_lines(&repo, repo.path(), &["A  .gitmodules", "A  sub"]);
    repo.commit("submodule");
    assert_lines(&repo, repo.path(), &[]);

    repo.write("sub/new.txt", "new\n");
    assert_lines(&repo, repo.path(), &[" M sub"]);
    repo.write("sub/inside.txt", "two\n");
    assert_lines(&repo, repo.path(), &[" M sub"]);
    let name = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
    let commit = ["commit", "--quiet", "--no-gpg-sign", "-am", "moved on"];
    let args = [&name[..], &commit[..]].concat();
    repo.git_in(&repo.path().join("sub"), &args, &[]);
    repo.remove("sub/new.txt");
    assert_lines(&repo, repo.path(), &[" M sub"]);

    // Without a repository in it, the folder of a submodule is nobody's business.
    std::fs::remove_dir_all(repo.path().join("sub")).unwrap();
    repo.write("sub/stray/file.txt", "new\n");
    assert_lines(&repo, repo.path(), &[]);
}

/// Git can be told to ignore changes in a submodule, which gix doesn't do for all of them.
#[test]
fn a_submodule_that_git_may_ignore_is_left_to_git() {
    require_git!();
    let add = |repo: &mut TestRepo, source: &TestRepo| {
        let url = source.path().display().to_string().replace('\\', "/");
        let allow = "protocol.file.allow=always";
        repo.git(&["-c", allow, "submodule", "add", "--quiet", &url, "sub"]);
        repo.git(&["-c", allow, "submodule", "update", "--init", "--recursive"]);
        repo.commit("submodule");
    };
    let [inner, mut middle, mut repo] = [fixture(), fixture(), fixture()];
    add(&mut middle, &inner);
    add(&mut repo, &middle);
    assert_lines(&repo, repo.path(), &[]);

    let ignoring = |setting: &str, expected: &[&str]| {
        repo.git(&["config", "submodule.sub.ignore", setting]);
        assert_eq!(git_lines(&repo, repo.path()), expected, "{setting}");
        let error = worktree_change_summary(repo.path(), LIMIT, None).unwrap_err();
        assert_eq!(error.kind, ErrorKind::Unsupported, "{setting}");
    };
    repo.write("sub/sub/new.txt", "new\n");
    ignoring("none", &[" M sub"]);
    ignoring("untracked", &[]);
    std::fs::remove_dir_all(repo.path().join("sub")).unwrap();
    ignoring("untracked", &[" D sub"]);
    ignoring("all", &[]);
}

/// A repository whose merge has stopped, because `a.txt` changed on both sides and `dir/b.txt` was
/// deleted on one.
fn stopped_merge() -> TestRepo {
    let mut repo = fixture();
    repo.write("c.txt", "c\n");
    repo.commit("more");
    repo.git(&["checkout", "--quiet", "-b", "other"]);
    repo.write("a.txt", "theirs\n");
    repo.remove("dir/b.txt");
    repo.commit("theirs");
    repo.git(&["checkout", "--quiet", "main"]);
    repo.write("a.txt", "ours\n");
    repo.write("dir/b.txt", "ours\n");
    repo.commit("ours");
    repo.git_allow_failure(&["merge", "other"]);
    repo
}

#[test]
fn a_conflict_is_one_line() {
    require_git!();
    let repo = stopped_merge();
    assert_lines(&repo, repo.path(), &["UU a.txt", "UD dir/b.txt"]);
    repo.remove("a.txt");
    assert_lines(&repo, repo.path(), &["UU a.txt", "UD dir/b.txt"]);
    repo.write("a.txt/file.txt", "new\n");
    assert_lines(&repo, repo.path(), &["UU a.txt", "UD dir/b.txt"]);
}

#[test]
fn a_worktree_needs_neither_commits_nor_an_index() {
    require_git!();
    let repo = TestRepo::new();
    assert_lines(&repo, repo.path(), &[]);
    repo.write("one.txt", "new\n");
    repo.write("dir/two.txt", "new\n");
    repo.write("dir/three.txt", "new\n");
    assert_lines(&repo, repo.path(), &["?? dir/", "?? one.txt"]);

    let repo = fixture();
    repo.remove(".git/index");
    let expected = ["D  a.txt", "D  dir/b.txt", "?? a.txt", "?? dir/"];
    assert_lines(&repo, repo.path(), &expected);
}

/// gix lists the parts of an untracked folder one by one if there is another repository in it, as
/// in the folder of the linked worktrees here.
#[test]
fn an_untracked_folder_with_repositories_in_it_is_one_line() {
    require_git!();
    let repo = fixture();
    repo.add_worktree("one", "one");
    repo.add_worktree("two", "two");
    assert_lines(&repo, repo.path(), &["?? .worktrees/"]);

    for folder in ["alone", "dir/new", "x/y"] {
        repo.git(&["init", "--quiet", &format!("{folder}/nested")]);
        repo.write(&format!("{folder}/file.txt"), "new\n");
    }
    repo.write("x/z/file.txt", "new\n");
    let expected = ["?? .worktrees/", "?? alone/", "?? dir/new/", "?? x/"];
    assert_lines(&repo, repo.path(), &expected);
}

#[test]
fn a_folder_with_tracked_files_is_known_in_any_case() {
    require_git!();
    let repo = fixture();
    if !repo.path().join("A.TXT").exists() {
        eprintln!("skipping: this file system tells upper from lower case");
        return;
    }
    std::fs::rename(repo.path().join("dir"), repo.path().join("moving")).unwrap();
    std::fs::rename(repo.path().join("moving"), repo.path().join("DIR")).unwrap();
    repo.write("DIR/one.txt", "new\n");
    repo.write("DIR/two.txt", "new\n");
    repo.write("DIR/x/file.txt", "new\n");
    repo.git(&["init", "--quiet", "DIR/x/nested"]);
    let expected = ["?? DIR/one.txt", "?? DIR/two.txt", "?? DIR/x/"];
    assert_lines(&repo, repo.path(), &expected);
}

#[test]
fn a_folder_in_the_place_of_a_tracked_file_is_no_line() {
    require_git!();
    let repo = fixture();
    repo.remove("a.txt");
    repo.write("a.txt/file.txt", "new\n");
    repo.remove("dir/b.txt");
    repo.git(&["init", "--quiet", "dir/b.txt/nested"]);
    assert_lines(&repo, repo.path(), &[" D a.txt", " D dir/b.txt"]);
    // Without the file in the index it is a new folder like any other.
    repo.git(&["rm", "--quiet", "--cached", "a.txt"]);
    let expected = ["D  a.txt", " D dir/b.txt", "?? a.txt/"];
    assert_lines(&repo, repo.path(), &expected);
}

/// Git looks for renames in the working tree too, among the files `git add -N` has marked.
#[test]
fn a_possible_rename_in_the_working_tree_is_left_to_git() {
    require_git!();
    let repo = fixture();
    repo.write("new.txt", "new\n");
    repo.git(&["add", "-N", "new.txt"]);
    assert_lines(&repo, repo.path(), &[" A new.txt"]);

    let summary = |limit| worktree_change_summary(repo.path(), limit, None);
    std::fs::rename(repo.path().join("a.txt"), repo.path().join("b.txt")).unwrap();
    repo.git(&["add", "-N", "b.txt"]);
    let expected = [" R b.txt", " A new.txt"];
    assert_eq!(git_lines(&repo, repo.path()), expected);
    assert_eq!(summary(LIMIT).unwrap_err().kind, ErrorKind::Unsupported);
    // Three changes are found and a rename makes two of them one: still more than none.
    assert_eq!(summary(0).unwrap(), changes(2, 0));

    repo.git(&["config", "status.renames", "false"]);
    let expected = [" D a.txt", " A b.txt", " A new.txt"];
    assert_lines(&repo, repo.path(), &expected);
}

/// A file with a conflict can be the target of such a rename as well.
#[test]
fn a_missing_file_beside_a_conflict_is_left_to_git() {
    require_git!();
    let repo = stopped_merge();
    repo.write("a.txt", "c\n");
    repo.remove("c.txt");
    // There is no line for the missing `c.txt`, whose content `a.txt` has now.
    assert_eq!(git_lines(&repo, repo.path()), ["UU a.txt", "UD dir/b.txt"]);
    let error = worktree_change_summary(repo.path(), LIMIT, None).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Unsupported);

    repo.git(&["config", "status.renames", "false"]);
    let expected = ["UU a.txt", " D c.txt", "UD dir/b.txt"];
    assert_lines(&repo, repo.path(), &expected);
}

/// Before 2.98, Git calls every file of another size modified, without asking the clean filter.
fn git_trusts_a_size_change(repo: &TestRepo) -> bool {
    let version = repo.git(&["--version"]);
    let mut numbers = version
        .split(|c: char| !c.is_ascii_digit())
        .filter_map(|number| number.parse::<u32>().ok());
    (numbers.next(), numbers.next()) < (Some(2), Some(98))
}

/// Git before 2.98 calls every file of another size modified. gix asks the clean filter first, which
/// can still find the same content, as `nbstripout` does in a notebook with new output.
#[test]
fn a_change_that_a_clean_filter_hides_is_left_to_git() {
    require_git!();
    let mut repo = fixture();
    let folder = repo.path().to_path_buf();
    repo.write(".git/info/attributes", "a.txt filter=strip\n");
    repo.git(&["config", "filter.strip.clean", "tr -d X"]);
    // New files are compared by their content, and that alone is no reason to ask Git.
    assert_lines(&repo, &folder, &[]);
    repo.write("dir/b.txt", "changed\n");
    assert_lines(&repo, &folder, &[" M dir/b.txt"]);
    repo.commit("changed");
    let hidden: &[&str] = if git_trusts_a_size_change(&repo) {
        &[" M a.txt"]
    } else {
        &[]
    };

    let left_to_git = |expected: &[&str]| {
        let error = worktree_change_summary(&folder, LIMIT, None).unwrap_err();
        assert_eq!(error.kind, ErrorKind::Unsupported);
        assert_eq!(git_lines(&repo, &folder), expected);
    };
    repo.write("a.txt", "Xone\ntwo\nthree\nfour\nfive\n");
    left_to_git(hidden);
    // Git 2.98 has just recorded the new size in the index, so `a.txt` changes size again.
    repo.write("a.txt", "XXone\ntwo\nthree\nfour\nfive\n");

    // `b.txt` changes in the second in which it was added, so that its size and times stay.
    repo.git(&["config", "core.trustctime", "false"]);
    let added = std::fs::metadata(folder.join("dir/b.txt")).unwrap();
    repo.write("dir/b.txt", "CHANGED\n");
    for file in ["dir/b.txt", ".git/index"] {
        let file = std::fs::File::options()
            .append(true)
            .open(folder.join(file));
        file.unwrap()
            .set_modified(added.modified().unwrap())
            .unwrap();
    }
    left_to_git(&[hidden, &[" M dir/b.txt"]].concat());
}

#[test]
fn what_has_no_working_tree_of_its_own_is_declined() {
    require_git!();
    let repo = fixture();
    let refusal = |folder: &str| {
        let path = repo.path().join(folder);
        worktree_change_summary(&path, LIMIT, None)
            .unwrap_err()
            .kind
    };
    // A folder inside of a repository isn't one: the answer would be about the repository.
    assert_eq!(refusal("dir"), ErrorKind::NotARepository);
    assert_eq!(refusal("nowhere"), ErrorKind::NotARepository);

    repo.git(&["clone", "--quiet", "--bare", ".", "bare.git"]);
    assert_eq!(refusal("bare.git"), ErrorKind::Unsupported);
    // Its linked worktrees do have files.
    let bare = repo.path().join("bare.git");
    let linked = repo.path().join("linked");
    let add = ["worktree", "add", "--quiet", "-b", "linked", "../linked"];
    repo.git_in(&bare, &add, &[]);
    assert_lines(&repo, &linked, &[]);
    std::fs::write(linked.join("a.txt"), "changed\n").unwrap();
    assert_lines(&repo, &linked, &[" M a.txt"]);
}

#[test]
fn a_sparse_index_is_left_to_git() {
    require_git!();
    let mut repo = fixture();
    repo.commit_file("other/c.txt", "c\n", "other");
    let cone = ["sparse-checkout", "set", "--cone"];
    repo.git(&[&cone[..], &["--no-sparse-index", "dir"]].concat());
    repo.write("dir/new.txt", "new\n");
    assert_lines(&repo, repo.path(), &["?? dir/new.txt"]);

    repo.git(&[&cone[..], &["--sparse-index", "dir"]].concat());
    let error = worktree_change_summary(repo.path(), LIMIT, None).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Unsupported, "{}", error.message);
}

#[test]
fn a_scan_ends_when_its_time_is_over() {
    require_git!();
    let repo = fixture();
    let within = |timeout| worktree_change_summary(repo.path(), LIMIT, Some(timeout));
    let error = within(Duration::from_nanos(1)).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Cancelled);
    assert_eq!(error.message, "Worktree status timed out");
    // Zero stands for no limit, and an end that the clock can't express is none either.
    for unlimited in [Duration::ZERO, Duration::MAX, Duration::from_secs(60)] {
        assert_eq!(within(unlimited).unwrap(), changes(0, LIMIT));
    }
}

/// A scan can wait for a program that the repository's configuration names, as Git LFS does.
#[test]
fn a_scan_that_hangs_ends_when_its_time_is_over() {
    require_git!();
    let repo = fixture();
    let ended = repo.path().join(".git/filter-ended");
    let marker = ended.display().to_string().replace('\\', "/");
    repo.git(&[
        "config",
        "filter.slow.clean",
        &format!("sleep 2; cat; touch '{marker}'"),
    ]);
    repo.write(".git/info/attributes", "a.txt filter=slow\n");
    repo.write("a.txt", "changed\n");
    let timeout = Some(Duration::from_millis(200));
    let error = worktree_change_summary(repo.path(), LIMIT, timeout).unwrap_err();
    assert!(!ended.exists(), "the answer waited for the filter");
    assert_eq!(error.kind, ErrorKind::Cancelled);

    // Nothing stops the filter, so let it end before its repository is deleted.
    for _ in 0..200 {
        if ended.exists() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("the filter never ran");
}
