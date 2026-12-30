// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! Fixture repositories, built with the `git` command line.
//!
//! Git is the reference implementation, so comparing against what git itself reports for the same
//! question is the strongest correctness signal available. This is the *only* place `git` is run:
//! nothing in the shipped engine ever spawns a process.

#![allow(dead_code)]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;

use ggl_core::types::{DeepSearchOptions, GitCommit};
use ggl_core::{deep_search, Repo, Result};
use tempfile::TempDir;

pub struct TestRepo {
    dir: TempDir,
    /// Commits get distinct, increasing timestamps so that date ordering is deterministic rather
    /// than depending on how fast the test machine runs.
    clock: i64,
}

impl TestRepo {
    /// Create an empty repository with a deterministic identity and configuration.
    pub fn new() -> TestRepo {
        let dir = tempfile::tempdir().expect("could not create a temporary directory");
        let repo = TestRepo {
            dir,
            clock: 1_600_000_000,
        };
        repo.git(&["init", "--quiet", "--initial-branch=main"]);
        repo.git(&["config", "user.name", "Test User"]);
        repo.git(&["config", "user.email", "test@example.com"]);
        repo.git(&["config", "commit.gpgsign", "false"]);
        repo.git(&["config", "gc.auto", "0"]);
        repo
    }

    /// Create an empty repository whose refs are stored in a non-default backend, when the local
    /// git supports it (`git init --ref-format=` arrived in git 2.45).
    pub fn new_with_ref_format(ref_format: &str) -> TestRepo {
        let dir = tempfile::tempdir().expect("could not create a temporary directory");
        let repo = TestRepo {
            dir,
            clock: 1_600_000_000,
        };
        repo.git(&[
            "init",
            "--quiet",
            "--initial-branch=main",
            "--ref-format",
            ref_format,
        ]);
        repo.git(&["config", "user.name", "Test User"]);
        repo.git(&["config", "user.email", "test@example.com"]);
        repo.git(&["config", "commit.gpgsign", "false"]);
        repo.git(&["config", "gc.auto", "0"]);
        repo
    }

    /// Create an empty repository with a non-default object format (`sha256`), when the local
    /// git supports it.
    pub fn new_with_object_format(object_format: &str) -> TestRepo {
        let dir = tempfile::tempdir().expect("could not create a temporary directory");
        let repo = TestRepo {
            dir,
            clock: 1_600_000_000,
        };
        repo.git(&[
            "init",
            "--quiet",
            "--initial-branch=main",
            "--object-format",
            object_format,
        ]);
        repo.git(&["config", "user.name", "Test User"]);
        repo.git(&["config", "user.email", "test@example.com"]);
        repo.git(&["config", "commit.gpgsign", "false"]);
        repo.git(&["config", "gc.auto", "0"]);
        repo
    }

    pub fn path(&self) -> &Path {
        self.dir.path()
    }

    /// Add a linked worktree of this repository on a new branch and return its path. It is
    /// nested in `<temp dir>/.worktrees/<folder>`, so it goes away with the repository's temporary
    /// directory; `folder` may carry a space or a non-ASCII character.
    pub fn add_worktree(&self, folder: &str, branch: &str) -> PathBuf {
        let path = self.path().join(".worktrees").join(folder);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        self.git(&[
            "worktree",
            "add",
            "--quiet",
            "-b",
            branch,
            path.to_str().unwrap(),
        ]);
        path
    }

    /// Run a git command in the repository, asserting that it succeeded.
    pub fn git(&self, args: &[&str]) -> String {
        let output = fixture_git(self.path())
            .args(args)
            .current_dir(self.path())
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .unwrap_or_else(|e| panic!("could not run `git {}`: {e}", args.join(" ")));
        assert!(
            output.status.success(),
            "`git {}` failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    /// Run a git command in `dir` (a linked worktree, say) with extra environment variables,
    /// asserting that it succeeded.
    pub fn git_in(&self, dir: &Path, args: &[&str], envs: &[(&str, &str)]) -> String {
        let output = fixture_git(self.path())
            .args(args)
            .current_dir(dir)
            .env("GIT_TERMINAL_PROMPT", "0")
            .envs(envs.iter().copied())
            .output()
            .unwrap_or_else(|e| panic!("could not run `git {}`: {e}", args.join(" ")));
        assert!(
            output.status.success(),
            "`git {}` failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    /// Run a git command with something on stdin, for the plumbing that reads objects there.
    pub fn git_stdin(&self, args: &[&str], input: &str) -> String {
        let mut child = fixture_git(self.path())
            .args(args)
            .current_dir(self.path())
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap_or_else(|e| panic!("could not run `git {}`: {e}", args.join(" ")));
        child
            .stdin
            .take()
            .expect("stdin was not piped")
            .write_all(input.as_bytes())
            .expect("could not write to git");
        let output = child
            .wait_with_output()
            .unwrap_or_else(|e| panic!("could not wait for `git {}`: {e}", args.join(" ")));
        assert!(
            output.status.success(),
            "`git {}` failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    /// Run a git command and return its output whether or not it succeeded.
    pub fn git_allow_failure(&self, args: &[&str]) -> String {
        let output = fixture_git(self.path())
            .args(args)
            .current_dir(self.path())
            .output()
            .unwrap_or_else(|e| panic!("could not run `git {}`: {e}", args.join(" ")));
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    pub fn write(&self, path: &str, contents: &str) {
        let full = self.path().join(path);
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent).expect("could not create the parent directory");
        }
        std::fs::write(full, contents).expect("could not write the file");
    }

    pub fn remove(&self, path: &str) {
        std::fs::remove_file(self.path().join(path)).expect("could not remove the file");
    }

    /// Commit every change in the working tree, at the next tick of the fixture clock.
    pub fn commit(&mut self, message: &str) -> String {
        self.git(&["add", "-A"]);
        self.commit_at(message)
    }

    fn commit_at(&mut self, message: &str) -> String {
        self.clock += 60;
        let date = format!("{} +0000", self.clock);
        let output = fixture_git(self.path())
            .args(["commit", "--quiet", "--allow-empty", "-m", message])
            .current_dir(self.path())
            .env("GIT_AUTHOR_DATE", &date)
            .env("GIT_COMMITTER_DATE", &date)
            .output()
            .expect("could not run `git commit`");
        assert!(
            output.status.success(),
            "`git commit` failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        self.head()
    }

    /// Commit under a specific author, for tests that search or filter by one.
    pub fn commit_as(&mut self, name: &str, email: &str, message: &str) -> String {
        self.git(&["add", "-A"]);
        self.clock += 60;
        let date = format!("{} +0000", self.clock);
        let output = fixture_git(self.path())
            .args(["commit", "--quiet", "--allow-empty", "-m", message])
            .current_dir(self.path())
            .env("GIT_AUTHOR_DATE", &date)
            .env("GIT_COMMITTER_DATE", &date)
            .env("GIT_AUTHOR_NAME", name)
            .env("GIT_AUTHOR_EMAIL", email)
            .output()
            .expect("could not run `git commit`");
        assert!(
            output.status.success(),
            "`git commit` failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        self.head()
    }

    /// Write a file and commit it in one step.
    pub fn commit_file(&mut self, path: &str, contents: &str, message: &str) -> String {
        self.write(path, contents);
        self.commit(message)
    }

    pub fn head(&self) -> String {
        self.git(&["rev-parse", "HEAD"]).trim().to_string()
    }

    pub fn rev_parse(&self, revision: &str) -> String {
        self.git(&["rev-parse", revision]).trim().to_string()
    }

    /// The hashes `git log` reports for the given arguments — the expected answer.
    pub fn log_hashes(&self, args: &[&str]) -> Vec<String> {
        let mut all = vec!["log", "--format=%H"];
        all.extend_from_slice(args);
        self.git(&all).lines().map(str::to_string).collect()
    }

    /// Turn the repository into one that looks like it has a remote, without any network: the
    /// remote-tracking refs are written directly.
    pub fn add_fake_remote(&self, name: &str, branch: &str, hash: &str) {
        self.configure_remote(name);
        self.git(&["update-ref", &format!("refs/remotes/{name}/{branch}"), hash]);
    }

    /// Configure a remote and fetch nothing. Refs under its name are remote-tracking refs then.
    pub fn configure_remote(&self, name: &str) {
        self.git(&["remote", "add", name, "https://example.invalid/repo.git"]);
    }

    pub fn update_ref(&self, name: &str, hash: &str) {
        self.git(&["update-ref", name, hash]);
    }
}

/// The commits a search of the whole history finds for `query`.
pub fn find(repo: &Repo, query: &str, use_mailmap: bool) -> Result<Vec<GitCommit>> {
    let options = DeepSearchOptions {
        query: query.to_string(),
        page_size: 100,
        show_tags: true,
        show_remote_branches: true,
        use_mailmap,
        ..Default::default()
    };
    let page = deep_search::search(repo, &options, &AtomicBool::new(false))?;
    Ok(page.commits.into_iter().map(|found| found.commit).collect())
}

/// `git` for a fixture whose home directory is `home`, configured by nothing outside the fixture.
///
/// `GIT_CONFIG_GLOBAL` is dropped on purpose. The environment belongs to the whole process, so a
/// test running at the same time may have pointed it at a file of its own, and `git` stops with
/// "unknown error occurred while reading the configuration files" if that file goes away meanwhile.
pub fn fixture_git(home: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env_remove("GIT_CONFIG_GLOBAL")
        .env("HOME", home);
    command
}

/// Is `git` available? The fixtures cannot be built without it.
pub fn git_available() -> bool {
    Command::new("git")
        .arg("--version")
        .output()
        .is_ok_and(|out| out.status.success())
}

/// Skip a test when git is unavailable, rather than failing on a machine that cannot run it.
///
/// Exported with `#[macro_use]` on the module rather than `#[macro_export]`, so that the path it
/// expands to is unambiguous: the fixtures are only ever used from this crate's own tests.
macro_rules! require_git {
    () => {
        if !common::git_available() {
            eprintln!("skipping: `git` is not available");
            return;
        }
    };
}

pub fn repo_root(repo: &TestRepo) -> PathBuf {
    repo.path().to_path_buf()
}
