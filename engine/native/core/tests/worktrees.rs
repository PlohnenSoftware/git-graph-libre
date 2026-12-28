// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! `list_worktrees` against `git worktree list --porcelain -z` on repositories built with the
//! `git` command line: the engine must give the same list, or decline so the CLI answers.
//!
//! Every worktree is created in a temporary directory of its own, with awkward names (a space,
//! non-ASCII characters, mixed case), and nothing here touches a real repository.

#[macro_use]
mod common;

use std::fs;
use std::path::Path;

use ggl_core::error::ErrorKind;
use ggl_core::worktrees::{list_worktrees, Worktree};
use ggl_core::Repo;

use common::TestRepo;

/// What `git worktree list --porcelain -z` says, parsed into the engine's own shape.
fn cli_list(repo: &TestRepo, from: &Path) -> Vec<Worktree> {
    let output = std::process::Command::new("git")
        .args(["worktree", "list", "--porcelain", "-z"])
        .current_dir(from)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("HOME", repo.path())
        .output()
        .expect("could not run git");
    assert!(output.status.success(), "git worktree list failed");
    let text = String::from_utf8(output.stdout).expect("git printed non-UTF-8");
    let mut list = Vec::new();
    let mut current: Option<Worktree> = None;
    for field in text.split('\0') {
        if field.is_empty() {
            list.extend(current.take());
            continue;
        }
        let (key, value) = field.split_once(' ').unwrap_or((field, ""));
        if key == "worktree" {
            current = Some(Worktree {
                path: value.to_string(),
                head: None,
                branch: None,
                detached: false,
                bare: false,
                is_main: list.is_empty(),
                locked: None,
            });
            continue;
        }
        let entry = current.as_mut().expect("a field before its worktree line");
        match key {
            "HEAD" => entry.head = Some(value.to_string()),
            "branch" => entry.branch = value.strip_prefix("refs/heads/").map(str::to_string),
            "detached" => entry.detached = true,
            "bare" => entry.bare = true,
            "locked" => entry.locked = Some(value.to_string()),
            "prunable" => panic!("the parity fixtures must not be prunable: {field}"),
            other => panic!("an unexpected porcelain field: {other}"),
        }
    }
    list
}

fn engine_list(from: &Path) -> Result<Vec<Worktree>, ggl_core::Error> {
    list_worktrees(&Repo::discover(from).expect("could not open the repository"))
}

fn assert_same(repo: &TestRepo, from: &Path) {
    assert_eq!(
        engine_list(from).expect("the engine declined"),
        cli_list(repo, from),
        "listing from {}",
        from.display()
    );
}

fn add(repo: &TestRepo, parent: &Path, name: &str, args: &[&str]) -> String {
    let path = parent.join(name).display().to_string();
    let mut full = vec!["worktree", "add", "--quiet"];
    full.extend_from_slice(args);
    full.insert(3, &path);
    repo.git(&full);
    path
}

fn declined(result: Result<Vec<Worktree>, ggl_core::Error>) -> String {
    let error = result.expect_err("the engine should have declined");
    assert_eq!(error.kind, ErrorKind::Unsupported, "{error}");
    error.message
}

#[test]
fn a_repository_with_no_linked_worktree_lists_only_itself() {
    require_git!();
    let mut repo = TestRepo::new();
    // Unborn: Git prints the null id.
    assert_same(&repo, repo.path());
    repo.commit_file("a.txt", "one\n", "first");
    assert_same(&repo, repo.path());
    repo.git(&["checkout", "--quiet", "--detach"]);
    assert_same(&repo, repo.path());
    let list = engine_list(repo.path()).unwrap();
    assert_eq!(list.len(), 1);
    assert!(list[0].is_main && list[0].detached && list[0].branch.is_none());
}

#[test]
fn linked_worktrees_match_git_in_content_and_order() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    let names = [
        "wt-feat",
        "w b \u{fc}",
        "Zed",
        "alpha",
        "\u{c4}",
        "\u{e9}",
        "z-1",
        "z 1",
    ];
    for (i, name) in names.iter().enumerate() {
        if i % 2 == 0 {
            add(&repo, parent.path(), name, &["-b", &format!("b{i}")]);
        } else {
            add(&repo, parent.path(), name, &["--detach"]);
        }
    }
    assert_same(&repo, repo.path());
    let list = engine_list(repo.path()).unwrap();
    assert_eq!(list.len(), names.len() + 1);
    assert!(list[0].is_main);
    assert!(list[1..].iter().all(|w| !w.is_main && !w.bare));

    // The same list from inside a linked worktree and from a subdirectory of the main one.
    for name in names {
        assert_same(&repo, &parent.path().join(name));
    }
    fs::create_dir(repo.path().join("sub")).unwrap();
    assert_same(&repo, &repo.path().join("sub"));
}

#[test]
fn lock_reasons_read_as_git_prints_them() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    for name in ["plain", "empty", "spaced", "multi", "none"] {
        add(&repo, parent.path(), name, &["--detach"]);
    }
    // Git itself locks one with a reason, for the first line of the check below.
    let plain = parent.path().join("plain").display().to_string();
    repo.git(&[
        "worktree",
        "lock",
        "--reason",
        "on a drive that sleeps",
        &plain,
    ]);
    let admin = repo.path().join(".git/worktrees");
    // The odder files are written as a hand-edited or older Git would leave them.
    for (name, contents) in [
        ("plain", "on a drive that sleeps\n"),
        ("empty", ""),
        ("spaced", "  \t lead and trail \t \n"),
        ("multi", "two  \nlines  \n\n"),
    ] {
        fs::write(admin.join(name).join("locked"), contents).unwrap();
    }
    assert_same(&repo, repo.path());
    let list = engine_list(repo.path()).unwrap();
    let reason = |name: &str| {
        list.iter()
            .find(|w| w.path.ends_with(&format!("/{name}")))
            .unwrap()
            .locked
            .clone()
    };
    assert_eq!(reason("plain").as_deref(), Some("on a drive that sleeps"));
    assert_eq!(reason("empty").as_deref(), Some(""));
    assert_eq!(reason("spaced").as_deref(), Some("lead and trail"));
    assert_eq!(reason("multi").as_deref(), Some("two  \nlines"));
    assert_eq!(reason("none"), None);
}

#[test]
fn a_locked_worktree_whose_folder_is_gone_is_not_prunable_and_matches_git() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    let path = add(&repo, parent.path(), "away", &["--detach"]);
    repo.git(&["worktree", "lock", "--reason", "removable drive", &path]);
    fs::remove_dir_all(&path).unwrap();
    assert_same(&repo, repo.path());
}

#[test]
fn an_unborn_branch_in_a_linked_worktree_has_the_null_id() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    let path = add(&repo, parent.path(), "fresh", &["--detach"]);
    repo.git(&["-C", &path, "symbolic-ref", "HEAD", "refs/heads/not-yet"]);
    assert_same(&repo, repo.path());
    let list = engine_list(repo.path()).unwrap();
    assert_eq!(list[1].head.as_deref(), Some("0".repeat(40).as_str()));
    assert_eq!(list[1].branch.as_deref(), Some("not-yet"));
}

#[test]
fn a_bare_main_repository_lists_first_with_no_head() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    let bare = parent.path().join("origin.git");
    repo.git(&[
        "clone",
        "--quiet",
        "--bare",
        ".",
        &bare.display().to_string(),
    ]);
    let linked = parent.path().join("linked");
    repo.git(&[
        "-C",
        &bare.display().to_string(),
        "worktree",
        "add",
        "--quiet",
        "-b",
        "feat",
        &linked.display().to_string(),
        "main",
    ]);
    assert_same(&repo, &bare);
    assert_same(&repo, &linked);
    let list = engine_list(&bare).unwrap();
    assert!(list[0].bare && list[0].is_main && list[0].head.is_none());
    assert_eq!(list[1].branch.as_deref(), Some("feat"));
}

#[test]
fn core_ignorecase_sorts_the_way_git_does() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    for name in ["Zed", "alpha", "Beta", "gamma"] {
        add(&repo, parent.path(), name, &["--detach"]);
    }
    repo.git(&["config", "core.ignorecase", "true"]);
    assert_same(&repo, repo.path());
    repo.git(&["config", "core.ignorecase", "false"]);
    assert_same(&repo, repo.path());
}

#[cfg(unix)]
#[test]
fn a_repository_reached_through_a_symlink_lists_its_real_path() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    add(&repo, parent.path(), "wt", &["--detach"]);
    let link = parent.path().join("link");
    std::os::unix::fs::symlink(repo.path(), &link).unwrap();
    assert_eq!(
        engine_list(&link).unwrap(),
        cli_list(&repo, &link),
        "listing through the symlink"
    );
}

#[test]
fn a_prunable_worktree_declines() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    let path = add(&repo, parent.path(), "gone", &["--detach"]);
    add(&repo, parent.path(), "kept", &["--detach"]);
    fs::remove_dir_all(&path).unwrap();
    assert!(declined(engine_list(repo.path())).contains("prunable"));
}

#[test]
fn an_admin_entry_without_a_gitdir_file_declines() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    add(&repo, parent.path(), "orphan", &["--detach"]);
    fs::remove_file(repo.path().join(".git/worktrees/orphan/gitdir")).unwrap();
    assert!(declined(engine_list(repo.path())).contains("no gitdir file"));
}

#[test]
fn a_stray_file_in_the_admin_directory_declines() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    add(&repo, parent.path(), "wt", &["--detach"]);
    fs::write(repo.path().join(".git/worktrees/README"), "hello").unwrap();
    assert!(declined(engine_list(repo.path())).contains("not a directory"));
}

/// `git worktree add --relative-paths` arrived in Git 2.48.
fn git_writes_relative_paths() -> bool {
    let output = std::process::Command::new("git")
        .arg("--version")
        .output()
        .expect("could not run git");
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    let mut numbers = text
        .split_whitespace()
        .nth(2)
        .expect("a version")
        .split('.')
        .map(|part| part.parse::<u32>().unwrap_or(0));
    let version = (numbers.next().unwrap_or(0), numbers.next().unwrap_or(0));
    version >= (2, 48)
}

macro_rules! require_relative_paths {
    () => {
        require_git!();
        if !git_writes_relative_paths() {
            eprintln!("skipped: this Git cannot write relative worktree paths");
            return;
        }
    };
}

/// A main repository at `<parent>/<folder>/main`, so that the whole folder can be moved.
fn movable_repo(parent: &Path) -> (TestRepo, std::path::PathBuf) {
    let mut source = TestRepo::new();
    source.commit_file("a.txt", "one\n", "first");
    let main = parent.join("before").join("main");
    source.git(&["clone", "--quiet", ".", &main.display().to_string()]);
    (source, main)
}

fn add_from(repo: &TestRepo, main: &Path, path: &Path, relative: bool) {
    let path = path.display().to_string();
    let option = if relative {
        "--relative-paths"
    } else {
        "--no-relative-paths"
    };
    repo.git_in(
        main,
        &["worktree", "add", "--quiet", "--detach", option, &path],
        &[],
    );
}

fn gitdir_of(main: &Path, id: &str) -> String {
    fs::read_to_string(main.join(".git/worktrees").join(id).join("gitdir")).unwrap()
}

#[test]
fn relative_and_absolute_worktrees_mixed_match_git() {
    require_relative_paths!();
    let parent = tempfile::tempdir().unwrap();
    let (repo, main) = movable_repo(parent.path());
    let folder = main.parent().unwrap();
    add_from(&repo, &main, &folder.join("rel one"), true);
    add_from(&repo, &main, &folder.join("r\u{e9}l-\u{fc}"), true);
    add_from(&repo, &main, &folder.join("absolute"), false);
    add_from(&repo, &main, &main.join("nested/inside"), true);
    add_from(&repo, &main, &folder.join("kept"), true);
    add_from(&repo, &main, &folder.join("away"), true);
    assert!(!Path::new(gitdir_of(&main, "kept").trim_end()).is_absolute());
    assert!(Path::new(gitdir_of(&main, "absolute").trim_end()).is_absolute());

    // A locked worktree, once with its folder and once without it.
    repo.git_in(
        &main,
        &["worktree", "lock", "--reason", "kept", "../kept"],
        &[],
    );
    repo.git_in(
        &main,
        &["worktree", "lock", "--reason", "away", "../away"],
        &[],
    );
    fs::remove_dir_all(folder.join("away")).unwrap();

    assert_same(&repo, &main);
    assert_same(&repo, &folder.join("rel one"));
    assert_same(&repo, &folder.join("r\u{e9}l-\u{fc}"));
    assert_same(&repo, &main.join("nested/inside"));
    assert_eq!(engine_list(&main).unwrap().len(), 7);
}

#[test]
fn a_moved_repository_lists_its_relative_worktrees_where_they_are_now() {
    require_relative_paths!();
    let parent = tempfile::tempdir().unwrap();
    let (repo, main) = movable_repo(parent.path());
    add_from(&repo, &main, &main.parent().unwrap().join("wt a"), true);
    let after = parent.path().join("after the move");
    fs::rename(parent.path().join("before"), &after).unwrap();

    assert_same(&repo, &after.join("main"));
    assert_same(&repo, &after.join("wt a"));
    let list = engine_list(&after.join("main")).unwrap();
    assert!(list[1].path.ends_with("/after the move/wt a"), "{list:?}");
}

#[test]
fn a_moved_repository_with_an_absolute_worktree_declines() {
    require_relative_paths!();
    let parent = tempfile::tempdir().unwrap();
    let (repo, main) = movable_repo(parent.path());
    add_from(&repo, &main, &main.parent().unwrap().join("wt"), false);
    let after = parent.path().join("after");
    fs::rename(parent.path().join("before"), &after).unwrap();
    assert!(declined(engine_list(&after.join("main"))).contains("prunable"));
}

/// A repository with one worktree `wt` whose `gitdir` is then rewritten by hand.
fn with_gitdir(contents: &str) -> (TestRepo, tempfile::TempDir) {
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    add(&repo, parent.path(), "wt", &["--detach"]);
    fs::write(repo.path().join(".git/worktrees/wt/gitdir"), contents).unwrap();
    (repo, parent)
}

#[test]
fn a_relative_gitdir_that_leads_nowhere_declines() {
    require_git!();
    let (repo, _parent) = with_gitdir("../../../gone/.git\n");
    assert!(declined(engine_list(repo.path())).contains("prunable"));
}

#[test]
fn a_relative_gitdir_in_another_case_declines() {
    require_git!();
    let (repo, _parent) = with_gitdir("../../../Folder/.git\n");
    fs::create_dir(repo.path().join("folder")).unwrap();
    fs::write(repo.path().join("folder/.git"), "gitdir: elsewhere\n").unwrap();
    // A case-insensitive file system finds the folder and Git prints the written case, which
    // this module leaves to Git; a case-sensitive one finds nothing.
    let why = declined(engine_list(repo.path()));
    assert!(
        why.contains("another spelling") || why.contains("prunable"),
        "{why}"
    );
}

#[cfg(windows)]
#[test]
fn a_rooted_gitdir_without_a_drive_declines() {
    require_git!();
    let (repo, _parent) = with_gitdir("/somewhere/wt/.git\n");
    assert!(declined(engine_list(repo.path())).contains("neither absolute nor relative"));
}

/// A directory link: a symlink, or on Windows a junction, which needs no special right.
fn link_dir(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        let status = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .args([link, target])
            .stdout(std::process::Stdio::null())
            .status()
            .expect("could not run mklink");
        assert!(status.success(), "mklink failed");
    }
}

#[test]
fn a_relative_gitdir_through_a_link_declines() {
    require_git!();
    let (repo, parent) = with_gitdir("../../../link/.git\n");
    link_dir(&parent.path().join("wt"), &repo.path().join("link"));
    assert!(declined(engine_list(repo.path())).contains("link"));
}

#[test]
fn a_head_outside_refs_heads_declines() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    let parent = tempfile::tempdir().unwrap();
    let path = add(&repo, parent.path(), "odd", &["--detach"]);
    repo.git(&["-C", &path, "symbolic-ref", "HEAD", "refs/odd/place"]);
    assert!(declined(engine_list(repo.path())).contains("outside refs/heads/"));
}

#[test]
fn a_git_directory_not_named_dot_git_declines() {
    require_git!();
    let parent = tempfile::tempdir().unwrap();
    let repo = TestRepo::new();
    let separate = parent.path().join("elsewhere");
    let work = parent.path().join("work");
    fs::create_dir(&work).unwrap();
    repo.git(&[
        "init",
        "--quiet",
        "--separate-git-dir",
        &separate.display().to_string(),
        &work.display().to_string(),
    ]);
    assert!(declined(engine_list(&work)).contains("not named .git"));
}
