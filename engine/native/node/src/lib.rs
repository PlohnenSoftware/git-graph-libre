// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! Node-API bindings: the seam between the extension host and the Git engine.
//!
//! The ABI is deliberately small — a handful of functions, with structured data carried as JSON.
//! That is not laziness about typing: the alternative, building JavaScript objects property by
//! property across the boundary, costs a Node-API call *per field*, and a page of a thousand
//! commits has tens of thousands of them. Serialising once in Rust and calling `JSON.parse` once
//! in JavaScript is measurably faster, and it keeps the ABI stable while the engine's types evolve.
//!
//! The extension never calls this module directly: `src/backend/addon.ts` wraps it in the typed
//! API, and `src/backend/api.ts` is what replaces the original `DataSource`.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use napi::bindgen_prelude::*;
use napi_derive::napi;

/// Configure a compact Tokio runtime before any async export runs.
///
/// Tokio's default multi-thread runtime spawns one worker thread per CPU core and allows up to 512
/// blocking threads per VS Code window, multiplying thread stacks and allocator arenas across open
/// windows (especially on Windows). One worker thread handles async promise bridging, and six
/// blocking threads give concurrent graph, blame, diff, and statistics `spawn_blocking` calls
/// comfortable headroom while keeping the idle thread pool small.
#[napi_derive::module_init]
fn init_runtime() {
    if let Ok(rt) = napi::tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .max_blocking_threads(6)
        .thread_keep_alive(std::time::Duration::from_secs(15))
        .enable_all()
        .build()
    {
        napi::bindgen_prelude::create_custom_tokio_runtime(rt);
    }
}

mod diff_wire;

use ggl_core::types::{DeepSearchOptions, LogOptions, RefReadOptions};
use ggl_core::{
    blame, blob, config, deep_search, details, diff, graph, log, merged, reflog, refs, stash,
    stats, status, worktrees, Error, ErrorKind, RepoManager,
};

/// Open a repository and keep it open.
///
/// Returns the repository root — what `git rev-parse --show-toplevel` prints — because the caller
/// passes any path inside the repository and needs to know which repository it landed in.
#[napi]
pub async fn open_repository(path: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        Ok(repo.root().display().to_string())
    })
    .await
}

/// Drop a repository handle, releasing its object cache and open pack files.
///
/// Worth calling when a folder leaves the workspace; the handles are otherwise meant to live for
/// the whole editor session, which is where the performance comes from.
// `#[napi]` requires owned `String` for JS string marshaling.
#[allow(clippy::needless_pass_by_value)]
#[napi]
pub fn close_repository(path: String) {
    RepoManager::global().close(&path);
}

/// Drop every repository handle.
#[napi]
pub fn close_all_repositories() {
    RepoManager::global().close_all();
}

/// How many repositories are currently open. Exposed for the tests and for diagnostics.
#[napi]
pub fn open_repository_count() -> u32 {
    RepoManager::global().open_count() as u32
}

/// The repository information the view opens with: branches, tags, remotes, stashes and HEAD.
///
/// `options_json` is a [`RefOptionsPayload`].
#[napi]
pub async fn load_repo_info(path: String, options_json: String) -> Result<String> {
    run(move || {
        let payload: RefOptionsPayload = decode(&options_json)?;
        let repo = RepoManager::global().get(&path)?;
        let info = graph::repo_info(&repo, &payload.to_options(), payload.show_stashes)?;
        encode(&info)
    })
    .await
}

/// The deep searches that run right now, by the id their caller gave them. Setting a flag stops
/// the search it belongs to.
static DEEP_SEARCHES: Mutex<BTreeMap<u32, Arc<AtomicBool>>> = Mutex::new(BTreeMap::new());

fn deep_searches() -> MutexGuard<'static, BTreeMap<u32, Arc<AtomicBool>>> {
    DEEP_SEARCHES.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One page of a search of the whole history. `options_json` is a serialised `DeepSearchOptions`.
///
/// `search_id` is what [`cancel_deep_search`] takes, and is in use until the promise settles. The
/// search is registered before this returns, so a cancellation right after the call is not lost.
#[napi]
pub fn deep_search_page(
    env: &Env,
    path: String,
    options_json: String,
    search_id: u32,
) -> Result<PromiseRaw<'_, String>> {
    let stop = Arc::new(AtomicBool::new(false));
    deep_searches().insert(search_id, Arc::clone(&stop));
    env.spawn_future(async move {
        let page = run(move || {
            let options: DeepSearchOptions = decode(&options_json)?;
            let repo = RepoManager::global().get(&path)?;
            encode(&deep_search::search(&repo, &options, &stop)?)
        })
        .await;
        deep_searches().remove(&search_id);
        page
    })
}

/// Stop a running [`deep_search_page`]. Its promise then rejects as `Cancelled`.
#[napi]
pub fn cancel_deep_search(search_id: u32) {
    if let Some(stop) = deep_searches().get(&search_id) {
        stop.store(true, Ordering::Relaxed);
    }
}

/// A page of the graph. `options_json` is a serialised `LogOptions`.
#[napi]
pub async fn load_commits(path: String, options_json: String) -> Result<String> {
    run(move || {
        let options: LogOptions = decode(&options_json)?;
        let repo = RepoManager::global().get(&path)?;
        let data = graph::load_commits(&repo, &options)?;
        encode(&data)
    })
    .await
}

/// The refs of a repository, without the commits.
#[napi]
pub async fn load_refs(path: String, options_json: String) -> Result<String> {
    run(move || {
        let payload: RefOptionsPayload = decode(&options_json)?;
        let repo = RepoManager::global().get(&path)?;
        let snapshot = refs::read_refs(&repo, &payload.to_options())?;
        encode(&snapshot.ref_data)
    })
    .await
}

/// One commit in full, with the files it changed — their statuses only, without line counts,
/// which arrive separately through [`load_line_counts`] so a many-file commit renders at once.
#[napi]
pub async fn load_commit_details(
    path: String,
    hash: String,
    use_mailmap: Option<bool>,
) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        let mut commit = details::commit_details(&repo, &hash)?;
        if use_mailmap == Some(true) {
            details::apply_mailmap(&repo, &mut commit)?;
        }
        encode(&commit)
    })
    .await
}

/// The `+N/-M` line counts of the given paths, keyed by path.
///
/// `from` is null to diff `to` against its first parent (the Commit Details view), or a revision
/// (the Commit Comparison view, or a stash's base). `paths_json` is a JSON array of paths; binary
/// files come back with null counts, as `git diff --numstat` prints a dash for them.
#[napi]
pub async fn load_line_counts(
    path: String,
    from: Option<String>,
    to: String,
    paths_json: String,
) -> Result<String> {
    run(move || {
        let paths: Vec<String> = decode(&paths_json)?;
        let repo = RepoManager::global().get(&path)?;
        encode(&diff::line_counts(&repo, from.as_deref(), &to, &paths)?)
    })
    .await
}

/// The "Uncommitted Changes" row in full.
#[napi]
pub async fn load_uncommitted_details(path: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&details::uncommitted_details(&repo)?)
    })
    .await
}

/// A stash entry in full. `stash_json` is a serialised `GitCommitStash`.
#[napi]
pub async fn load_stash_details(path: String, hash: String, stash_json: String) -> Result<String> {
    run(move || {
        let commit_stash: ggl_core::types::GitCommitStash = decode(&stash_json)?;
        let repo = RepoManager::global().get(&path)?;
        encode(&details::stash_details(&repo, &hash, &commit_stash)?)
    })
    .await
}

/// The files that differ between two revisions. An empty `to` compares against the working tree.
#[napi]
pub async fn compare_commits(path: String, from: String, to: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&diff::diff_revisions(&repo, &from, &to)?)
    })
    .await
}

/// How many uncommitted changes there are — the number the "Uncommitted Changes" row shows.
#[napi]
pub async fn count_uncommitted_changes(path: String, include_untracked: bool) -> Result<u32> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        Ok(status::count_changes(&repo, include_untracked)? as u32)
    })
    .await
}

/// The stashes of a repository, newest first.
#[napi]
pub async fn load_stashes(path: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&stash::read_stashes(&repo)?)
    })
    .await
}

/// The repository configuration: remotes, identity and diff tool settings.
#[napi]
pub async fn load_config(path: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&config::read_config(&repo)?)
    })
    .await
}

/// The content of one file at one revision, or a binary marker when it is not text.
#[napi]
pub async fn load_commit_file(path: String, commit_hash: String, file: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&blob::commit_file(&repo, &commit_hash, &file)?)
    })
    .await
}

/// The content of one file's staged copy — what the index holds — or a binary marker when it
/// is not text. A path that is not in the index answers `NotFound`.
#[napi]
pub async fn load_index_file(path: String, file: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&blob::index_file(&repo, &file)?)
    })
    .await
}

/// The repository's worktrees, as `git worktree list` reports them: the main worktree, then every
/// linked one sorted by path. Answers `Unsupported` wherever Git's own answer could differ (a
/// prunable worktree, an admin entry with no `gitdir` file, ...), and the caller lists with the CLI.
#[napi]
pub async fn list_worktrees(path: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&worktrees::list_worktrees(&repo)?)
    })
    .await
}

/// The local branches and the remotes' `HEAD`s, with the local branches that are merged into
/// `target`, as `git for-each-ref` and its `--merged` report them. Answers `Unsupported` wherever
/// Git's own answer could differ (a missing target, a broken or chained symbolic ref, replacement
/// objects, ...), and the caller asks the CLI.
#[napi]
pub async fn merged_branches(path: String, target: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&merged::merged_branches(&repo, &target)?)
    })
    .await
}

/// How much has changed in the worktree at `path`: the number of lines `git status --porcelain
/// --untracked-files=normal` prints there, up to `limit`, and whether there are more.
///
/// No handle is kept, unlike for the other reads, so listing many worktrees opens none of them for
/// good. After `timeout_ms` the answer is `Cancelled`, where zero means no limit. Answers
/// `Unsupported` wherever Git's own answer could differ (a sparse index, `status.renames=copies`, a
/// possible rename in the working tree, a change that a clean filter hides, a submodule that Git may
/// ignore), and the caller asks the CLI.
#[napi]
pub async fn worktree_change_summary(path: String, limit: u32, timeout_ms: u32) -> Result<String> {
    run(move || {
        let timeout = Some(std::time::Duration::from_millis(timeout_ms.into()));
        let changes = status::worktree_change_summary(path.as_ref(), limit as usize, timeout)?;
        encode(&changes)
    })
    .await
}

/// One page of a ref's reflog, as `git log -g` reports it: `limit` shown entries after skipping
/// `offset` shown ones, newest first, each with its selector index over the whole file. Answers
/// `Unsupported` wherever Git's own answer could differ (a malformed reflog line, a missing or
/// non-commit target, a symbolic ref, a missing or empty `HEAD` log with its branch fallback,
/// ...), and the caller reads with the CLI.
#[napi]
pub async fn load_reflog(
    path: String,
    ref_name: String,
    limit: u32,
    offset: u32,
) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&reflog::read_reflog(
            &repo,
            &ref_name,
            limit as usize,
            offset as usize,
        )?)
    })
    .await
}

/// Plain revision blame for one file at `rev`, as `git blame --porcelain` reports it. Answers
/// `Unsupported` wherever Git's own answer could differ (shallow clones, replace refs, configured
/// `blame.ignoreRevsFile` or `blame.showRoot`, non-blob targets, non-UTF-8 blobs or paths, ...),
/// and the caller reads with the CLI.
#[napi]
pub async fn load_blame(path: String, file_path: String, rev: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&blame::read_blame(&repo, &file_path, &rev)?)
    })
    .await
}

/// Diff two texts with the Phase 17 port of VS Code's algorithm, pure. `options_json` holds
/// `ignoreTrimWhitespace`, `maxComputationTimeMs` (0 is no limit), `computeMoves` and
/// `extendToSubwords`, each optional. Answers VS Code's `LinesDiff` as JSON, with UTF-16 columns.
///
/// A computation VS Code would throw on is an `Unsupported` error rather than a crash.
#[napi]
pub async fn diff_texts(
    original: String,
    modified: String,
    options_json: String,
) -> Result<String> {
    run(move || diff_wire::diff_to_json(&original, &modified, &options_json)).await
}

/// Diff one file between two revisions, reading both blobs in process. `old_path` is the file's
/// path at `from`, `new_path` its path at `to`; a side where it is absent reads as empty. A binary
/// side answers the marker `load_commit_file` gives. Options and answer as for [`diff_texts`].
#[napi]
pub async fn diff_file_at_revisions(
    path: String,
    from: String,
    to: String,
    old_path: String,
    new_path: String,
    options_json: String,
) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        diff_wire::diff_files_to_json(&repo, &from, &to, &old_path, &new_path, &options_json)
    })
    .await
}

/// The full commit message of each of the given commits, keyed by hash, as a JSON object.
#[napi]
pub async fn load_commit_bodies(path: String, hashes: Vec<String>) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&details::commit_bodies(&repo, &hashes)?)
    })
    .await
}
/// The summary of each of the given commits, keyed by hash, as a JSON object.
#[napi]
pub async fn load_commit_summaries(path: String, hashes: Vec<String>) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&details::commit_summaries(&repo, &hashes)?)
    })
    .await
}
/// A tag in full (tagger, message, signature presence), as a JSON object.
#[napi]
pub async fn load_tag_details(path: String, tag_name: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&details::tag_details(&repo, &tag_name)?)
    })
    .await
}

/// The fetch URL of a remote, or NULL when it is not configured.
#[napi]
pub async fn remote_url(path: String, remote: String) -> Result<Option<String>> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        config::remote_url(&repo, &remote)
    })
    .await
}

/// Where a file was renamed to between a commit and the working tree, or NULL when it was not.
#[napi]
pub async fn new_path_of_renamed_file(
    path: String,
    commit_hash: String,
    old_file_path: String,
) -> Result<Option<String>> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        diff::new_path_of_renamed_file(&repo, &commit_hash, &old_file_path)
    })
    .await
}

/// The roots of the repository's initialised submodules.
#[napi]
pub async fn submodules(path: String) -> Result<Vec<String>> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        config::submodules(&repo)
    })
    .await
}
/// How many commits are reachable from the shown refs but not from `hash` — `git rev-list --count`.
#[napi]
pub async fn count_commits_before(
    path: String,
    branches: Option<Vec<String>>,
    hash: String,
    show_remote_branches: bool,
    include_reflogs: bool,
) -> Result<u32> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        Ok(log::count_commits_before(
            &repo,
            branches.as_deref(),
            &hash,
            show_remote_branches,
            include_reflogs,
        )? as u32)
    })
    .await
}

/// The root of the repository containing a path, without keeping the repository open.
#[napi]
pub async fn repo_root(path: String) -> Result<String> {
    run(move || ggl_core::repository::repo_root(&path)).await
}
/// The distinct commit authors of the current branch's history, as a JSON array.
#[napi]
pub async fn authors(path: String, use_mailmap: Option<bool>) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&log::authors_with(&repo, use_mailmap == Some(true))?)
    })
    .await
}

/// Commit counts per author across all refs (branches, tags, remote-tracking, the stash), merge
/// commits excluded, as a JSON array - what the Statistics view's author table lists.
#[napi]
pub async fn author_stats(path: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&stats::author_stats(&repo)?)
    })
    .await
}

/// The commit-activity heatmap (author-local weekday/hour) across all refs, merge commits
/// excluded, as a JSON array of non-zero cells.
#[napi]
pub async fn activity_heatmap(path: String) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&stats::activity_heatmap(&repo)?)
    })
    .await
}

/// The configuration entries of one location (local or global), last value per key, as JSON.
#[napi]
pub async fn config_list(path: String, local: bool) -> Result<String> {
    run(move || {
        let repo = RepoManager::global().get(&path)?;
        encode(&config::config_list(
            &repo,
            if local {
                config::ConfigLocation::Local
            } else {
                config::ConfigLocation::Global
            },
        )?)
    })
    .await
}
/// The engine's version, so the extension can report which backend it is running.
#[napi]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/* ---------- Plumbing ---------- */

/// Run a blocking engine call off the JavaScript thread.
///
/// The work is CPU- and disk-bound, and it runs on napi's own runtime rather than on libuv's
/// thread pool — which is capped at four threads and is already serving the editor's own file I/O.
///
/// The closure works in the engine's own `Result`, so `?` composes throughout it; the single
/// conversion to a JavaScript error happens here.
async fn run<T, F>(work: F) -> Result<T>
where
    F: FnOnce() -> ggl_core::Result<T> + Send + 'static,
    T: Send + 'static,
{
    let outcome = napi::tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, format!("Git: {e}")))?;
    outcome.map_err(|error| to_js_error(&error))
}

/// Turn an engine error into the JavaScript error the extension will see.
///
/// The kind is prefixed onto the message so that the TypeScript side can tell "this repository is
/// not usable, fall back to the `git` CLI" from "this operation failed, show the user".
fn to_js_error(error: &Error) -> napi::Error {
    let kind = match error.kind {
        ErrorKind::NotARepository => "NotARepository",
        ErrorKind::NotFound => "NotFound",
        ErrorKind::InvalidArgument => "InvalidArgument",
        ErrorKind::Git => "Git",
        ErrorKind::Io => "Io",
        ErrorKind::Cancelled => "Cancelled",
        ErrorKind::Unsupported => "Unsupported",
        ErrorKind::Untrusted => "Untrusted",
        ErrorKind::TooLarge => "TooLarge",
    };
    napi::Error::new(
        napi::Status::GenericFailure,
        format!("{kind}: {}", error.message),
    )
}

/// Serialising a response cannot fail for the engine's own types, but a failure would mean the
/// view silently rendered nothing, so it is reported rather than swallowed.
fn encode<T: serde::Serialize>(value: &T) -> ggl_core::Result<String> {
    serde_json::to_string(value).map_err(|e| {
        Error::new(
            ErrorKind::Git,
            format!("Could not encode the response: {e}"),
        )
    })
}

/// A malformed request means the TypeScript and Rust sides disagree about the contract, which is a
/// bug rather than a user error — so it names the field that did not fit.
fn decode<T: serde::de::DeserializeOwned>(json: &str) -> ggl_core::Result<T> {
    serde_json::from_str(json).map_err(|e| {
        Error::new(
            ErrorKind::InvalidArgument,
            format!("Could not decode the request: {e}"),
        )
    })
}

/// The wire form of [`RefReadOptions`], plus the stash flag `loadRepoInfo` also needs.
///
/// The defaults are the ones a view load uses, so an omitted field means "the usual".
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RefOptionsPayload {
    show_remote_branches: bool,
    show_remote_heads: bool,
    hide_remotes: Vec<String>,
    hide_branches: Vec<String>,
    show_stashes: bool,
}

impl Default for RefOptionsPayload {
    fn default() -> Self {
        RefOptionsPayload {
            show_remote_branches: true,
            show_remote_heads: false,
            hide_remotes: Vec::new(),
            hide_branches: Vec::new(),
            show_stashes: true,
        }
    }
}

impl RefOptionsPayload {
    fn to_options(&self) -> RefReadOptions {
        RefReadOptions {
            show_remote_branches: self.show_remote_branches,
            show_remote_heads: self.show_remote_heads,
            hide_remotes: self.hide_remotes.clone(),
            hide_branches: self.hide_branches.clone(),
        }
    }
}

// Lets the Linux glibc build load into a musl process too; see the module. Declared last so
// that the platforms which compile it out build byte-identical binaries: everything above
// keeps its line numbers, which rustc embeds for panic locations.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
mod glibc;
