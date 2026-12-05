// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! Configuration reads, file contents at a revision, and single-file diffs.

#[macro_use]
mod common;

use ggl_core::repository::Repo;
use ggl_core::{blob, config};

use common::TestRepo;

fn open(repo: &TestRepo) -> Repo {
    Repo::discover(repo.path()).expect("could not open the fixture repository")
}

#[test]
fn reads_the_identity_remotes_and_diff_tools() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "1\n", "first");
    repo.git(&["remote", "add", "origin", "https://example.invalid/one.git"]);
    repo.git(&[
        "remote",
        "add",
        "upstream",
        "https://example.invalid/two.git",
    ]);
    repo.git(&[
        "config",
        "remote.origin.pushurl",
        "git@example.invalid:one.git",
    ]);
    repo.git(&["config", "remote.pushdefault", "origin"]);
    repo.git(&["config", "diff.tool", "vscode"]);

    let engine = open(&repo);
    let snapshot = config::read_config(&engine).unwrap();

    assert_eq!(snapshot.user_name.as_deref(), Some("Test User"));
    assert_eq!(snapshot.user_email.as_deref(), Some("test@example.com"));
    assert_eq!(snapshot.push_default.as_deref(), Some("origin"));
    assert_eq!(snapshot.diff_tool.as_deref(), Some("vscode"));
    assert_eq!(snapshot.diff_gui_tool, None);

    // Remotes keep the order the config files declare them in.
    assert_eq!(snapshot.remotes.len(), 2);
    assert_eq!(snapshot.remotes[0].name, "origin");
    assert_eq!(
        snapshot.remotes[0].url.as_deref(),
        Some("https://example.invalid/one.git")
    );
    assert_eq!(
        snapshot.remotes[0].push_url.as_deref(),
        Some("git@example.invalid:one.git")
    );
    assert_eq!(snapshot.remotes[1].name, "upstream");
    assert_eq!(snapshot.remotes[1].push_url, None);
}

#[test]
fn reports_absent_configuration_as_none() {
    require_git!();
    let repo = TestRepo::new();
    // The fixture's own identity lives in the local config; undo it so nothing is set.
    repo.git(&["config", "--unset", "user.name"]);
    repo.git(&["config", "--unset", "user.email"]);

    // The machine running the test may have its own global and system configs; the engine must
    // see none of them for "absent" to be observable. Environment variables are process-wide, so
    // the override is taken under a lock and restored before returning.
    let _guard = ENV_LOCK.lock().unwrap();
    std::env::set_var("GIT_CONFIG_GLOBAL", repo.path().join("no-such-gitconfig"));
    std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");

    let engine = open(&repo);
    let snapshot = config::read_config(&engine).unwrap();

    std::env::remove_var("GIT_CONFIG_GLOBAL");
    std::env::remove_var("GIT_CONFIG_NOSYSTEM");

    assert_eq!(snapshot.user_name, None);
    assert_eq!(snapshot.user_email, None);
    assert_eq!(snapshot.push_default, None);
    assert_eq!(snapshot.diff_tool, None);
    assert_eq!(snapshot.diff_gui_tool, None);
    assert!(snapshot.remotes.is_empty());
}

/// Serialises the tests that touch process-wide configuration environment variables.
static ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[test]
fn resolves_remote_fields_independently_across_config_files() {
    require_git!();
    let repo = TestRepo::new();
    // The URL is local-only; the push URL for the very same remote exists only in a fake global
    // config. Each field must be resolved through its own local-over-global precedence, not both
    // taken from whichever config file's `[remote "origin"]` section is encountered first.
    repo.git(&["remote", "add", "origin", "https://example.invalid/one.git"]);

    let global_config = repo.path().join("fake-global-gitconfig");
    std::fs::write(
        &global_config,
        "[remote \"origin\"]\n\tpushurl = git@example.invalid:global-push.git\n",
    )
    .unwrap();

    let _guard = ENV_LOCK.lock().unwrap();
    std::env::set_var("GIT_CONFIG_GLOBAL", &global_config);
    std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");

    let engine = open(&repo);
    let snapshot = config::read_config(&engine).unwrap();

    std::env::remove_var("GIT_CONFIG_GLOBAL");
    std::env::remove_var("GIT_CONFIG_NOSYSTEM");

    assert_eq!(snapshot.remotes.len(), 1);
    assert_eq!(
        snapshot.remotes[0].url.as_deref(),
        Some("https://example.invalid/one.git")
    );
    assert_eq!(
        snapshot.remotes[0].push_url.as_deref(),
        Some("git@example.invalid:global-push.git")
    );
}

#[test]
fn an_empty_home_falls_through_to_userprofile_for_the_global_config() {
    require_git!();
    let repo = TestRepo::new();
    // The profile directory holds the only global config; `HOME` is set but empty, the common
    // Windows arrangement git skips over on its way to `USERPROFILE`.
    let profile = repo.path().join("fake-profile");
    std::fs::create_dir(&profile).unwrap();
    std::fs::write(
        profile.join(".gitconfig"),
        "[user]\n\tname = Profile User\n",
    )
    .unwrap();

    let _guard = ENV_LOCK.lock().unwrap();
    let saved: Vec<(&str, Option<std::ffi::OsString>)> = [
        "HOME",
        "USERPROFILE",
        "GIT_CONFIG_GLOBAL",
        "XDG_CONFIG_HOME",
    ]
    .iter()
    .map(|key| (*key, std::env::var_os(key)))
    .collect();
    std::env::set_var("HOME", "");
    std::env::set_var("USERPROFILE", &profile);
    std::env::remove_var("GIT_CONFIG_GLOBAL");
    std::env::remove_var("XDG_CONFIG_HOME");

    let engine = open(&repo);
    let entries = config::config_list(&engine, config::ConfigLocation::Global).unwrap();

    for (key, value) in saved {
        match value {
            Some(value) => std::env::set_var(key, value),
            None => std::env::remove_var(key),
        }
    }

    assert_eq!(
        entries.get("user.name").map(String::as_str),
        Some("Profile User")
    );
}

#[test]
fn reads_a_text_file_at_a_revision() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\ntwo\n", "first");
    let hash = repo.commit_file("a.txt", "one\ntwo\nthree\n", "second");

    let engine = open(&repo);
    let file = blob::commit_file(&engine, &hash, "a.txt").unwrap();

    assert!(!file.binary);
    assert_eq!(file.contents.as_deref(), Some("one\ntwo\nthree\n"));
}

#[test]
fn reads_a_committed_symlink_at_a_revision() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "target\n", "first");
    // A symlink is a `120000` tree entry whose blob holds the target path. Plumbing creates it
    // on every platform, without the privilege a working-tree symlink needs on Windows.
    let blob = repo.git_stdin(&["hash-object", "-w", "--stdin"], "a.txt");
    let blob = blob.trim();
    repo.git(&[
        "update-index",
        "--add",
        "--cacheinfo",
        &format!("120000,{blob},link.txt"),
    ]);
    // Not `repo.commit`: its `git add -A` would delete the index-only entry again.
    repo.git(&["commit", "--quiet", "-m", "add a symlink"]);
    let hash = repo.head();

    // git's answer for the same read: the link target, as text.
    let expected = repo.git(&["show", "HEAD:link.txt"]);
    assert_eq!(expected, "a.txt");

    let engine = open(&repo);
    let file = blob::commit_file(&engine, &hash, "link.txt").unwrap();

    assert!(!file.binary);
    assert_eq!(file.contents.as_deref(), Some("a.txt"));

    // The staged copy reads the same way (the working tree itself is untouched here, since the
    // entry was written to the index alone).
    let staged = blob::index_file(&engine, "link.txt").unwrap();
    assert_eq!(staged.contents.as_deref(), Some("a.txt"));
}

#[test]
fn reports_a_binary_file_as_binary() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.write("blob.bin", "text\0with a nul\n");
    let hash = repo.commit("add a binary file");

    let engine = open(&repo);
    let file = blob::commit_file(&engine, &hash, "blob.bin").unwrap();

    assert!(file.binary);
    assert_eq!(file.contents, None);
}

#[test]
fn a_missing_path_is_not_found() {
    require_git!();
    let mut repo = TestRepo::new();
    let hash = repo.commit_file("a.txt", "1\n", "first");

    let engine = open(&repo);
    let error = blob::commit_file(&engine, &hash, "no-such.txt").unwrap_err();

    assert_eq!(error.kind, ggl_core::ErrorKind::NotFound);
}

#[test]
fn reads_the_staged_copy_from_the_index() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    // Stage a modification of `a.txt` and a brand-new file, then edit
    // `a.txt` once more: the index must still hold the staged text.
    repo.write("a.txt", "staged\n");
    repo.write("new.txt", "newly staged\n");
    repo.git(&["add", "a.txt", "new.txt"]);
    repo.write("a.txt", "working\n");

    let engine = open(&repo);
    let staged = blob::index_file(&engine, "a.txt").unwrap();
    let new = blob::index_file(&engine, "new.txt").unwrap();

    assert!(!staged.binary);
    assert_eq!(staged.contents.as_deref(), Some("staged\n"));
    assert_eq!(new.contents.as_deref(), Some("newly staged\n"));
}

#[test]
fn reports_a_staged_binary_file_as_binary() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    repo.write("blob.bin", "text\0with a nul\n");
    repo.git(&["add", "blob.bin"]);

    let engine = open(&repo);
    let file = blob::index_file(&engine, "blob.bin").unwrap();

    assert!(file.binary);
    assert_eq!(file.contents, None);
}

#[test]
fn a_path_outside_the_index_is_not_found() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.commit_file("a.txt", "one\n", "first");
    // Present on disk but never staged: not in the index either.
    repo.write("untracked.txt", "not staged\n");

    let engine = open(&repo);
    let error = blob::index_file(&engine, "untracked.txt").unwrap_err();

    assert_eq!(error.kind, ggl_core::ErrorKind::NotFound);
}
