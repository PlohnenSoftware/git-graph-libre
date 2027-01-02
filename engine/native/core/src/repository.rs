// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! Repository discovery and the handle cache.
//!
//! The original extension answered every question by spawning `git`, which re-reads the pack
//! index files before doing any useful work — and a single view refresh makes several such calls.
//! Here a repository is opened once and kept open for the whole editor session, so the pack
//! indexes and the object cache stay resident between requests.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use crate::commit_graph::{CommitGraphFile, Usage};
use crate::deep_search::HiddenCache;
use crate::error::{Error, Result, ResultExt};

/// How much decompressed object data to keep per repository. Commit objects are small and the
/// graph walk reads each of them at least twice (once to order, once to render), so a modest
/// cache removes the second decompression entirely.
const OBJECT_CACHE_BYTES: usize = 32 * 1024 * 1024;
/// The most decompressed pack-delta base data one blame request handle retains.
///
/// This is per blame request handle, unlike Git's single process-wide 96 MiB
/// `core.deltaBaseCacheLimit` cache, and concurrent requests each hold their own, so it is kept
/// well below Git's figure. The cache fills lazily on demand and is released when the handle
/// drops. Only blame benefits, so it is installed only by [`Repo::borrow_for_blame`], sitting on
/// the measured speed plateau: 4 MiB already matched 96 MiB.
const PACK_CACHE_BYTES: usize = 16 * 1024 * 1024;

/// An open repository, shareable across threads.
///
/// `gix::Repository` is deliberately not `Sync` (it owns mutable caches), so the shared handle is
/// the `ThreadSafeRepository` and each request materializes its own cheap thread-local view.
pub struct Repo {
    inner: gix::ThreadSafeRepository,
    /// The worktree root, or the git directory for a bare repository.
    root: PathBuf,
    /// The git directory: the private admin directory (`<common>/worktrees/<id>`) in a linked
    /// worktree. Cached so that accessing it needs no thread-local view.
    git_dir: PathBuf,
    /// Is this a linked worktree, whose existence the `.git` file and the admin directory decide?
    linked: bool,
    /// The files the handle was opened with, as they were then.
    config: OpenStamp,
    /// The pack delta-base cache size for blame request handles ([`Repo::borrow_for_blame`]), read
    /// from `core.deltaBaseCacheLimit` at open like the rest of the configuration (see
    /// [`Repo::config_is_current`]). Zero means no cache.
    pack_cache_bytes: usize,
    /// Whether Git's commit-graph file may be trusted, as long as it stays as it is.
    pub(crate) commit_graph: CommitGraphFile,
    /// The hidden commits the last Deep Search found.
    pub(crate) hidden_commits: HiddenCache,
}

impl Repo {
    /// Open the repository containing `path`, searching upwards like `git rev-parse --show-toplevel`.
    ///
    /// A repository Git would refuse as owned by someone else is refused here too, as
    /// [`ErrorKind::Untrusted`](crate::error::ErrorKind::Untrusted), so no read is ever answered
    /// from a repository whose configuration gix would otherwise silently filter.
    pub fn discover(path: impl AsRef<Path>) -> Result<Repo> {
        Repo::discover_with(path.as_ref(), gix::discover::upwards::Options::default())
    }

    /// [`Repo::discover`] with reduced trust asserted instead of derived from file ownership.
    ///
    /// A real ownership mismatch cannot be built without another user's files, so this is the seam
    /// that lets a test reach the refusal; everything after discovery is the code a real mismatch
    /// runs through. The `safe.directory` check still applies, and reduced is the only level this
    /// seam can assert, so it can never be used to open a repository discovery would refuse.
    pub fn discover_assuming_reduced_trust(path: impl AsRef<Path>) -> Result<Repo> {
        let options = gix::discover::upwards::Options {
            trust: gix::discover::upwards::TrustPolicy::Assume(gix::sec::Trust::Reduced),
            ..Default::default()
        };
        Repo::discover_with(path.as_ref(), options)
    }

    fn discover_with(path: &Path, options: gix::discover::upwards::Options<'_>) -> Result<Repo> {
        // gix hands the callback the default options for the trust level discovery found (what
        // `trust::Mapping::default()` held per level before gix 0.91); both levels bail when untrusted.
        let repo = gix::ThreadSafeRepository::discover_opts(path, options, |open, _trust| {
            open.bail_if_untrusted(true)
        })
        .map_err(|e| open_error(path, &e))?;
        Repo::from_gix(repo.into())
    }

    /// Open the repository rooted exactly at `path`, without searching upwards.
    pub fn open(path: impl AsRef<Path>) -> Result<Repo> {
        let path = path.as_ref();
        let options = gix::open::Options::default().bail_if_untrusted(true);
        let repo = gix::open_opts(path, options).map_err(|e| open_error(path, &e))?;
        Repo::from_gix(repo)
    }

    fn from_gix(repo: gix::Repository) -> Result<Repo> {
        let git_dir = repo.git_dir().to_path_buf();
        let root = repo
            .workdir()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| git_dir.clone());
        // Declined before anything is read: an openable-looking repository whose refs cannot be
        // seen would render as an empty graph, which the caller cannot tell from an empty
        // repository.
        if uses_reftable(&git_dir) {
            return Err(Error::unsupported(format!(
                "{} stores its refs in the reftable format, which this engine cannot read",
                git_dir.display()
            )));
        }
        // Stamped before the grafts file is looked at: one written in between then no longer matches
        // the stamp, and the next request opens the repository again.
        let config = OpenStamp::of(&repo);
        // Declined for the same reason: Git replaces parents from this file, gitoxide does not, so
        // the engine would show commits and lines that `git log` does not.
        if has_grafts(repo.common_dir()) {
            return Err(Error::unsupported(format!(
                "{} replaces parents in info/grafts, which this engine does not read",
                git_dir.display()
            )));
        }
        let pack_cache_bytes =
            effective_pack_cache_bytes(repo.config_snapshot().integer("core.deltaBaseCacheLimit"));
        let linked = repo.kind() == gix::repository::Kind::LinkedWorkTree;
        Ok(Repo {
            inner: repo.into_sync(),
            root,
            git_dir,
            linked,
            config,
            pack_cache_bytes,
            commit_graph: CommitGraphFile::default(),
            hidden_commits: HiddenCache::default(),
        })
    }

    /// What this handle has done with Git's commit-graph file so far.
    pub fn commit_graph_usage(&self) -> Usage {
        self.commit_graph.usage()
    }

    /// Is the configuration this handle read at open still what is on disk?
    pub fn config_is_current(&self) -> bool {
        self.config.is_current()
    }

    /// Has a linked worktree vanished since this handle was opened: its `.git` file or its admin
    /// directory is gone (`git worktree remove`, `move`, `prune`, or the folder deleted)?
    ///
    /// Refs and objects are shared, so a handle for such a worktree would otherwise keep
    /// answering from the shared refs, with no HEAD, as if the worktree still existed. Always
    /// false for anything but a linked worktree.
    pub fn is_gone(&self) -> bool {
        self.linked && !(self.root.join(".git").is_file() && self.git_dir.is_dir())
    }

    /// A thread-local view of the repository without object or pack delta-base caches.
    ///
    /// Use this for ref, config, stash, status, worktree, reflog, and single-revision reads that
    /// do not repeatedly decompress objects.
    pub fn borrow_uncached(&self) -> gix::Repository {
        self.inner.to_thread_local()
    }

    /// A thread-local view of the repository with the per-handle object cache, for use within a
    /// single request that reads objects repeatedly (graph walks, details, diffs, search, stats).
    pub fn borrow(&self) -> gix::Repository {
        let mut repo = self.inner.to_thread_local();
        repo.object_cache_size_if_unset(OBJECT_CACHE_BYTES);
        repo
    }

    /// A thread-local view of the repository with the pack delta-base cache installed, for blame
    /// walks (the only workload that measurably benefits from it).
    pub fn borrow_for_blame(&self) -> gix::Repository {
        let mut repo = self.borrow();
        // `MemoryCappedHashmap` panics on a zero capacity, so no cache is installed for zero.
        let bytes = self.pack_cache_bytes;
        if bytes > 0 {
            repo.objects.set_pack_cache(move || {
                Box::new(gix::odb::pack::cache::lru::MemoryCappedHashmap::new(bytes))
            });
        }
        repo
    }

    /// The worktree root (what `git rev-parse --show-toplevel` prints), or the git directory when
    /// the repository is bare.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The `.git` directory.
    pub fn git_dir(&self) -> &Path {
        &self.git_dir
    }

    pub fn is_bare(&self) -> bool {
        self.inner.work_tree.is_none()
    }

    /// The names of the repository's remotes, in the order `git remote` lists them (alphabetical).
    pub fn remote_names(&self) -> Vec<String> {
        let repo = self.borrow_uncached();
        let mut names: Vec<String> = repo
            .remote_names()
            .into_iter()
            .map(|name| name.to_string())
            .collect();
        names.sort();
        names
    }

    /// Resolve a revision specification (`HEAD`, a branch name, a hash, `HEAD~2`, ...) to a commit.
    pub fn resolve_commit(&self, rev: &str) -> Result<gix::ObjectId> {
        resolve_commit_in(&self.borrow_uncached(), rev)
    }
}

/// The per-handle pack cache size for a configured `core.deltaBaseCacheLimit`: unset means the
/// default, zero or negative disables the cache, and anything else is an upper bound on the
/// default, never a way to raise it.
fn effective_pack_cache_bytes(configured: Option<i64>) -> usize {
    match configured {
        None => PACK_CACHE_BYTES,
        Some(limit) if limit <= 0 => 0,
        Some(limit) => usize::try_from(limit).map_or(PACK_CACHE_BYTES, |l| l.min(PACK_CACHE_BYTES)),
    }
}

/// What a failed open means to the caller: gix classifies a trust refusal (the ownership check,
/// whether discovery or the open raised it) as permission denied, which separates "Git would
/// refuse this" from every other failure. Of the rest, only discovery finding no repository at
/// all is `NotARepository`; a repository that is there but cannot be opened — an object format
/// or extension this engine does not read, a configuration it cannot load — is `Unsupported`,
/// so the caller hands it to Git instead of reporting that no repository exists.
fn open_error(path: &Path, error: &gix::Error) -> Error {
    let message = format!("{}: {error}", path.display());
    if error.is_permission_denied() {
        Error::untrusted(message)
    } else if error.is_not_found() {
        Error::not_a_repository(message)
    } else {
        Error::unsupported(message)
    }
}

/// When each file a handle depends on was last written, so a stale handle can be told from a
/// current one.
///
/// gix reads the configuration once, when a repository is opened, and the handle then lives for
/// the session. Refs and objects are re-read on every call, but remotes, their URLs and the user
/// identity all come from that one reading — so after `git remote add` or `git remote set-url`,
/// whether run by the extension or in a terminal, every read kept answering with the old remotes
/// until the repository was closed. Comparing these stamps on each request costs a handful of
/// `stat` calls, and a changed one reopens the repository.
///
/// The files are every one the configuration was actually loaded from — system, global, XDG,
/// local, `config.worktree` and anything they include — plus the local configuration and the
/// worktree configuration whether or not they existed, since either can appear later. A file that
/// is absent is stamped as absent, so creating it counts as a change.
///
/// `info/grafts` of the common directory is stamped the same way: [`has_grafts`] is answered only
/// when a handle is opened, so a file that appears later must reopen the repository (and be
/// declined), and a deleted one must bring the engine back.
#[derive(Debug)]
struct OpenStamp(Vec<(PathBuf, Option<(SystemTime, u64)>)>);

impl OpenStamp {
    fn of(repo: &gix::Repository) -> OpenStamp {
        let mut paths: Vec<PathBuf> = repo
            .config_snapshot()
            .plumbing()
            .sections()
            .filter_map(|section| section.meta().path.clone())
            .collect();
        paths.push(repo.common_dir().join("config"));
        paths.push(repo.git_dir().join("config.worktree"));
        paths.push(grafts_path(repo.common_dir()));
        paths.sort();
        paths.dedup();
        OpenStamp(
            paths
                .into_iter()
                .map(|path| {
                    let stamp = file_stamp(&path);
                    (path, stamp)
                })
                .collect(),
        )
    }

    fn is_current(&self) -> bool {
        self.0
            .iter()
            .all(|(path, stamp)| file_stamp(path) == *stamp)
    }
}

/// A file's modification time and length, or `None` when it does not exist. The length catches a
/// rewrite that lands within the file system's timestamp resolution.
fn file_stamp(path: &Path) -> Option<(SystemTime, u64)> {
    let metadata = std::fs::metadata(path).ok()?;
    Some((metadata.modified().ok()?, metadata.len()))
}

/// Where Git looks for its old grafts file. A linked worktree uses the one of the main
/// repository, so this is the common directory, never the worktree's private git directory.
fn grafts_path(common_dir: &Path) -> PathBuf {
    common_dir.join("info").join("grafts")
}

/// Does `info/grafts` give any commit other parents?
///
/// Git still obeys that deprecated file in every command, gitoxide does not read it. A line counts
/// unless it is empty or a comment, as in Git. A file that cannot be read counts too, so that Git
/// itself says what is wrong; no file at all does not.
fn has_grafts(common_dir: &Path) -> bool {
    match std::fs::read(grafts_path(common_dir)) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).lines().any(|line| {
            let line = line.trim();
            !line.is_empty() && !line.starts_with('#')
        }),
        Err(error) => error.kind() != std::io::ErrorKind::NotFound,
    }
}

/// Does the repository store its refs in the [reftable] format?
///
/// gitoxide reads only the files backend (loose refs and `packed-refs`); a reftable repository
/// opens without complaint but reports no refs and no HEAD at all, which the view renders as an
/// empty graph — indistinguishable from an empty repository. Answering `Unsupported` instead
/// hands the repository to the extension's `git` CLI backend, which reads reftable natively.
///
/// The layout is detected from the shapes only git's reftable backend produces, in both of its
/// arrangements: the default *dirtree* layout keeps the tables in `<git-dir>/reftable/` and
/// replaces `refs/heads` with a regular file saying so, while the rare *embedded* layout makes
/// `refs` itself a file pointing at the tables. A linked worktree keeps its refs in the main
/// repository's reftable, reached through the `commondir` file.
///
/// [reftable]: https://git-scm.com/docs/reftable
fn uses_reftable(git_dir: &Path) -> bool {
    fn markers(dir: &Path) -> bool {
        dir.join("refs").is_file()
            || dir.join("refs").join("heads").is_file()
            || dir.join("reftable").join("tables.list").is_file()
    }

    if markers(git_dir) {
        return true;
    }
    match std::fs::read_to_string(git_dir.join("commondir")) {
        Ok(common) => {
            let common = common.trim();
            if common.is_empty() {
                return false;
            }
            let common = Path::new(common);
            let common_dir = if common.is_absolute() {
                common.to_path_buf()
            } else {
                git_dir.join(common)
            };
            markers(&common_dir)
        }
        Err(_) => false,
    }
}

/// Resolve a revision against an already-borrowed repository.
///
/// Resolving a list of revisions goes through this rather than through [`Repo::resolve_commit`]:
/// borrowing materializes a fresh thread-local view and config re-derivation, and a view of a
/// repository with a few hundred tags resolves a few hundred revisions per load.
pub fn resolve_commit_in(repo: &gix::Repository, rev: &str) -> Result<gix::ObjectId> {
    // Most of what a view load resolves is already a full hash — the refs were just read, and
    // their targets are handed straight back here. Going through the revspec *parser* for those
    // is pure overhead, and there are hundreds of them on a repository with many tags.
    if let Ok(id) = gix::ObjectId::from_hex(rev.as_bytes()) {
        // A commit is by far the common case and needs no peeling at all; only a tag object does.
        return match repo.find_object(id) {
            Ok(object) if object.kind == gix::object::Kind::Commit => Ok(id),
            Ok(object) => object
                .peel_to_kind(gix::object::Kind::Commit)
                .map(|commit| commit.id)
                .map_err(|e| Error::not_found(format!("'{rev}' is not a commit: {e}"))),
            Err(e) => Err(Error::not_found(format!("Could not resolve '{rev}': {e}"))),
        };
    }

    let id = repo
        .rev_parse_single(rev)
        .map_err(|e| Error::not_found(format!("Could not resolve '{rev}': {e}")))?;
    let object = id.object().git_ctx("Could not read object")?;
    let commit = object
        .peel_to_kind(gix::object::Kind::Commit)
        .map_err(|e| Error::not_found(format!("'{rev}' is not a commit: {e}")))?;
    Ok(commit.id)
}

/// The commits on a shallow clone's boundary (`.git/shallow`), whose parents git treats as absent.
///
/// gix hands out a boundary commit's parent ids as the commit object records them, but those
/// parents were never fetched: git shows the commit as a root (`git log --format=%P` prints nothing
/// for it) and diffs it against the empty tree. Every parent the engine reports, or diffs against,
/// goes through [`Shallow::parents`] so the two agree — otherwise the graph draws a line to a
/// commit that does not exist, and commit details fail on the missing parent instead of showing
/// the commit's files as added. Read once per operation: the boundary is a small file, and in a
/// repository that is not shallow its absence costs one failed open.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Shallow(HashSet<gix::ObjectId>);

impl Shallow {
    pub fn of(git: &gix::Repository) -> Shallow {
        match git.shallow_commits() {
            Ok(Some(commits)) => Shallow(commits.iter().copied().collect()),
            _ => Shallow::default(),
        }
    }

    /// True when the repository has no shallow boundary commits.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Whether `id` sits on the shallow boundary.
    pub(crate) fn contains(&self, id: &gix::ObjectId) -> bool {
        self.0.contains(id)
    }

    /// The shallow boundary commit IDs.
    pub(crate) fn ids(&self) -> impl Iterator<Item = gix::ObjectId> + '_ {
        self.0.iter().copied()
    }

    /// A commit's parents as git reports them: none for a commit on the shallow boundary.
    pub fn parents(&self, commit: &gix::Commit<'_>) -> Vec<gix::ObjectId> {
        if self.0.contains(&commit.id) {
            return Vec::new();
        }
        commit.parent_ids().map(|parent| parent.detach()).collect()
    }
}

/// Looks at the disk again for pack files written since the repository was opened. gix does that
/// on a lookup that finds nothing, but by default only if it has not looked for a second, and
/// listing all objects never looks at all.
pub fn refresh_objects(git: &gix::Repository) {
    let mut git = git.clone();
    git.objects.refresh = gix::odb::store::RefreshMode::AfterAllIndicesLoaded;
    // No object has this name.
    let nobody = gix::ObjectId::from_bytes_or_panic(&vec![0xff; git.object_hash().len_in_bytes()]);
    let _ = git.has_object(nobody);
}

/// The most open repository handles [`RepoManager`] keeps resident at once.
///
/// Sized for multi-repository and linked-worktree workspaces without letting stale handles
/// accumulate across long sessions; once full, inserting a new repository evicts the
/// least-recently-used entry.
const MAX_OPEN_REPOS: usize = 16;

/// How long an idle repository handle stays cached before being evicted on a later
/// [`RepoManager::get`] call.
///
/// Bounds packfile and memory-map retention across long multi-repository sessions without evicting
/// the handle currently being requested.
const IDLE_EVICT_AFTER: Duration = Duration::from_secs(10 * 60);

/// Normalize a repository path into a stable cache key.
///
/// Backslashes become forward slashes, redundant trailing slashes are stripped (while preserving
/// root `/` and Windows drive roots like `C:/`), and Windows keys are ASCII-lowercased so
/// equivalent spellings share one handle and match on [`RepoManager::close`].
fn normalize_repo_key(path: &Path) -> String {
    let mut key = path.to_string_lossy().replace('\\', "/");
    while key.len() > 1 && key.ends_with('/') {
        let is_drive_root =
            key.len() == 3 && key.as_bytes()[0].is_ascii_alphabetic() && key.as_bytes()[1] == b':';
        if is_drive_root {
            break;
        }
        key.pop();
    }
    if cfg!(windows) {
        key.make_ascii_lowercase();
    }
    key
}

struct CachedRepo {
    repo: Arc<Repo>,
    last_used_tick: u64,
    last_used_at: Instant,
}

struct RepoCache {
    entries: HashMap<String, CachedRepo>,
    clock: u64,
    max_open: usize,
    idle_limit: Duration,
}

impl Default for RepoCache {
    fn default() -> Self {
        Self::with_limits(MAX_OPEN_REPOS, IDLE_EVICT_AFTER)
    }
}

impl RepoCache {
    fn with_limits(max_open: usize, idle_limit: Duration) -> Self {
        Self {
            entries: HashMap::new(),
            clock: 0,
            max_open: max_open.max(1),
            idle_limit,
        }
    }

    #[cfg(test)]
    fn with_max_open(max_open: usize) -> Self {
        Self::with_limits(max_open, IDLE_EVICT_AFTER)
    }

    fn next_tick(&mut self) -> u64 {
        self.clock = self.clock.wrapping_add(1);
        self.clock
    }

    /// Evict every cached handle other than `keep_key` whose idle duration exceeds `idle_limit`.
    fn evict_idle(&mut self, keep_key: &str, now: Instant) {
        let idle_limit = self.idle_limit;
        self.entries.retain(|key, entry| {
            key == keep_key || now.saturating_duration_since(entry.last_used_at) <= idle_limit
        });
    }

    /// Evict the least-recently-used entry until inserting a new key stays within `max_open`.
    fn evict_if_full(&mut self, incoming_key: &str) {
        if self.entries.contains_key(incoming_key) {
            return;
        }
        while self.entries.len() >= self.max_open {
            let Some(oldest_key) = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used_tick)
                .map(|(key, _)| key.clone())
            else {
                break;
            };
            self.entries.remove(&oldest_key);
        }
    }
}

/// The set of repositories the extension has open.
///
/// Repositories are keyed by a normalized form of the path the caller passed (forward slashes, no
/// redundant trailing slash, and ASCII-lowercased on Windows), so equivalent spellings share one
/// handle and match on [`RepoManager::close`]. Capacity is bounded by [`MAX_OPEN_REPOS`] with
/// least-recently-used eviction, and handles idle past [`IDLE_EVICT_AFTER`] are evicted on later
/// [`RepoManager::get`] calls.
#[derive(Default)]
pub struct RepoManager {
    repos: Mutex<RepoCache>,
}

impl RepoManager {
    pub fn new() -> RepoManager {
        RepoManager::default()
    }

    #[cfg(test)]
    fn with_max_open(max_open: usize) -> RepoManager {
        RepoManager {
            repos: Mutex::new(RepoCache::with_max_open(max_open)),
        }
    }

    #[cfg(test)]
    fn with_limits(max_open: usize, idle_limit: Duration) -> RepoManager {
        RepoManager {
            repos: Mutex::new(RepoCache::with_limits(max_open, idle_limit)),
        }
    }

    /// The process-wide manager. The extension host is one process per window, and the handles are
    /// meant to outlive individual requests, so a single instance is what the whole extension uses.
    pub fn global() -> &'static RepoManager {
        static MANAGER: OnceLock<RepoManager> = OnceLock::new();
        MANAGER.get_or_init(RepoManager::new)
    }

    /// Get the open handle for `path`, opening it if this is the first request for it — or
    /// reopening it when its configuration changed on disk since it was opened (see
    /// [`OpenStamp`]).
    ///
    /// A linked worktree that has vanished since (see [`Repo::is_gone`]) has its handle evicted
    /// and is reported as not a repository, rather than being reopened: searching upwards from
    /// the missing folder could land on an unrelated enclosing repository.
    pub fn get(&self, path: impl AsRef<Path>) -> Result<Arc<Repo>> {
        let path = path.as_ref();
        let key = normalize_repo_key(path);
        if let Some(repo) = self.cached(&key, path)? {
            return Ok(repo);
        }
        // Opening happens outside the lock: it touches the disk, and a slow open of one repository
        // must not block requests for the others.
        let repo = Arc::new(Repo::discover(path)?);
        let mut cache = self.lock_repos();
        let now = Instant::now();
        let next_tick = cache.clock.wrapping_add(1);
        if let Some(existing) = cache.entries.get_mut(&key) {
            if !existing.repo.is_gone() && existing.repo.config_is_current() {
                // Another thread opened a current handle while we were; keep the one that landed
                // first so that callers never hold two current handles to the same repository.
                existing.last_used_tick = next_tick;
                existing.last_used_at = now;
                let existing = Arc::clone(&existing.repo);
                cache.clock = next_tick;
                cache.evict_idle(&key, now);
                return Ok(existing);
            }
        }
        // First open, or replacing a stale handle. Requests still holding the old one finish
        // on it; it is dropped with its last reference.
        cache.evict_idle(&key, now);
        cache.evict_if_full(&key);
        let tick = cache.next_tick();
        cache.entries.insert(
            key,
            CachedRepo {
                repo: Arc::clone(&repo),
                last_used_tick: tick,
                last_used_at: now,
            },
        );
        Ok(repo)
    }

    /// The cached handle for `key` when it is current. A vanished linked worktree is evicted and
    /// declined; any other stale handle is left for the caller to replace.
    fn cached(&self, key: &str, path: &Path) -> Result<Option<Arc<Repo>>> {
        let mut cache = self.lock_repos();
        let next_tick = cache.clock.wrapping_add(1);
        let Some(entry) = cache.entries.get_mut(key) else {
            return Ok(None);
        };
        if entry.repo.is_gone() {
            cache.entries.remove(key);
            return Err(Error::not_a_repository(format!(
                "{}: the linked worktree no longer exists",
                path.display()
            )));
        }
        if !entry.repo.config_is_current() {
            return Ok(None);
        }
        let now = Instant::now();
        entry.last_used_tick = next_tick;
        entry.last_used_at = now;
        let repo = Arc::clone(&entry.repo);
        cache.clock = next_tick;
        cache.evict_idle(key, now);
        Ok(Some(repo))
    }

    /// Drop the handle for `path` (e.g. because the folder was removed from the workspace).
    pub fn close(&self, path: impl AsRef<Path>) {
        let key = normalize_repo_key(path.as_ref());
        self.lock_repos().entries.remove(&key);
    }

    /// Drop every handle.
    pub fn close_all(&self) {
        self.lock_repos().entries.clear();
    }

    pub fn open_count(&self) -> usize {
        self.lock_repos().entries.len()
    }

    /// The handle cache, recovered rather than refused when a holder panicked: the manager is
    /// process-wide and outlives every request, so one panicking request must not poison the
    /// whole extension host. The cache is only ever mutated under this lock, so recovering it can
    /// at worst observe one of those mutations finished whole.
    fn lock_repos(&self) -> std::sync::MutexGuard<'_, RepoCache> {
        self.repos
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// The root of the repository containing `path` — what `git rev-parse --show-toplevel` prints —
/// without keeping the repository open afterwards (the caller may only be scanning for roots).
pub fn repo_root(path: &str) -> Result<String> {
    let repo = Repo::discover(path)?;
    Ok(repo.root().display().to_string())
}

#[cfg(test)]
mod pack_cache_tests {
    use super::{effective_pack_cache_bytes, PACK_CACHE_BYTES};

    #[test]
    fn the_configured_limit_only_ever_lowers_the_default() {
        assert_eq!(effective_pack_cache_bytes(None), PACK_CACHE_BYTES);
        assert_eq!(effective_pack_cache_bytes(Some(0)), 0);
        assert_eq!(effective_pack_cache_bytes(Some(-5)), 0);
        assert_eq!(effective_pack_cache_bytes(Some(1024)), 1024);
        assert_eq!(effective_pack_cache_bytes(Some(i64::MAX)), PACK_CACHE_BYTES);
    }
}

#[cfg(test)]
mod repo_manager_tests {
    use super::{normalize_repo_key, Repo, RepoManager};
    use std::path::Path;
    use std::process::Command;
    use std::sync::Arc;
    use std::time::Duration;

    fn run_git(dir: &Path, args: &[&str]) {
        let output = Command::new("git")
            .args(args)
            .current_dir(dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("HOME", dir)
            .env("USERPROFILE", dir)
            .output()
            .unwrap_or_else(|e| panic!("could not run `git {}`: {e}", args.join(" ")));
        assert!(
            output.status.success(),
            "`git {}` failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn init_temp_repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("could not create a temporary directory");
        run_git(dir.path(), &["init", "--quiet", "--initial-branch=main"]);
        run_git(dir.path(), &["config", "user.name", "Test User"]);
        run_git(dir.path(), &["config", "user.email", "test@example.com"]);
        run_git(dir.path(), &["config", "commit.gpgsign", "false"]);
        run_git(dir.path(), &["config", "gc.auto", "0"]);
        std::fs::write(dir.path().join("a.txt"), "hello\n").unwrap();
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "--quiet", "-m", "initial commit"]);
        dir
    }

    #[test]
    fn a_panicked_holder_does_not_poison_the_manager() {
        let manager = Arc::new(RepoManager::new());
        // Poison the handle map the way a panicking request would: hold the lock and unwind.
        let poisoning = {
            let manager = Arc::clone(&manager);
            std::thread::spawn(move || {
                let _guard = manager.repos.lock().unwrap();
                panic!("a request panicking while holding the handle map");
            })
        };
        assert!(poisoning.join().is_err(), "the poisoning thread must panic");
        assert!(manager.repos.is_poisoned());

        // Every entry point still answers instead of panicking on the poisoned lock. `get` on
        // a path that is not a repository exercises the cached-handle lock and fails as a
        // repository error, which is the answer the caller can act on.
        assert_eq!(manager.open_count(), 0);
        assert!(manager.get("/nonexistent/ggl-poison-test").is_err());
        manager.close("/nonexistent/ggl-poison-test");
        manager.close_all();
        assert_eq!(manager.open_count(), 0);
    }

    #[test]
    fn borrow_variants_all_read_the_repository_cleanly() {
        let dir = init_temp_repo();
        run_git(
            dir.path(),
            &["remote", "add", "origin", "https://example.com/repo.git"],
        );
        let repo = Repo::discover(dir.path()).expect("could not open temporary repository");

        let uncached_head = repo
            .borrow_uncached()
            .head_id()
            .expect("uncached borrow must resolve HEAD")
            .detach();
        let cached_head = repo
            .borrow()
            .head_id()
            .expect("cached borrow must resolve HEAD")
            .detach();
        let blame_head = repo
            .borrow_for_blame()
            .head_id()
            .expect("blame borrow must resolve HEAD")
            .detach();
        assert_eq!(uncached_head, cached_head);
        assert_eq!(cached_head, blame_head);

        assert_eq!(repo.remote_names(), vec!["origin"]);
        assert_eq!(repo.resolve_commit("HEAD").unwrap(), uncached_head);

        let cfg = crate::config::read_config(&repo).unwrap();
        assert_eq!(cfg.remotes.len(), 1);
        assert_eq!(
            crate::config::remote_url(&repo, "origin").unwrap(),
            Some("https://example.com/repo.git".to_string())
        );

        let refs = crate::refs::read_refs(&repo, &crate::types::RefReadOptions::default()).unwrap();
        assert_eq!(refs.ref_data.head, Some(uncached_head.to_string()));
        assert_eq!(refs.branches, vec!["main"]);

        assert!(!crate::status::is_dirty(&repo).unwrap());
        assert_eq!(crate::status::count_changes(&repo, true).unwrap(), 0);
        assert!(crate::stash::read_stashes(&repo).unwrap().is_empty());
        assert_eq!(crate::worktrees::list_worktrees(&repo).unwrap().len(), 1);
        assert_eq!(
            crate::reflog::read_reflog(&repo, "HEAD", 10, 0)
                .unwrap()
                .entries
                .len(),
            1
        );

        let blame = crate::blame::read_blame(&repo, "a.txt", "HEAD").unwrap();
        assert_eq!(blame.state, crate::blame::BlameState::Lines);
        assert_eq!(blame.total_lines, 1);
    }

    #[test]
    fn normalizes_repo_keys_across_separators_trailing_slashes_and_roots() {
        assert_eq!(
            normalize_repo_key(Path::new("/home/user/repo")),
            "/home/user/repo"
        );
        assert_eq!(
            normalize_repo_key(Path::new("/home/user/repo/")),
            "/home/user/repo"
        );
        assert_eq!(
            normalize_repo_key(Path::new("/home/user/repo///")),
            "/home/user/repo"
        );
        assert_eq!(normalize_repo_key(Path::new("/")), "/");
        assert_eq!(normalize_repo_key(Path::new("///")), "/");
        assert_eq!(normalize_repo_key(Path::new(r"a\b\c\")), "a/b/c");

        let drive_expected = if cfg!(windows) { "c:/" } else { "C:/" };
        assert_eq!(normalize_repo_key(Path::new(r"C:\")), drive_expected);
        assert_eq!(normalize_repo_key(Path::new("C:/")), drive_expected);
        assert_eq!(normalize_repo_key(Path::new(r"C:\\\")), drive_expected);
        assert_eq!(normalize_repo_key(Path::new("C:///")), drive_expected);

        let mixed_expected = if cfg!(windows) {
            "c:/users/dev/repo"
        } else {
            "C:/Users/Dev/Repo"
        };
        assert_eq!(
            normalize_repo_key(Path::new(r"C:\Users/Dev\Repo\")),
            mixed_expected
        );
        assert_eq!(
            normalize_repo_key(Path::new("C:/Users/Dev/Repo///")),
            mixed_expected
        );

        #[cfg(windows)]
        assert_eq!(
            normalize_repo_key(Path::new(r"C:\Users\Dev\Repo")),
            normalize_repo_key(Path::new("c:/users/dev/repo/"))
        );
    }

    #[test]
    fn equivalent_path_spellings_share_one_handle_and_close_cleanly() {
        let dir = init_temp_repo();
        let manager = RepoManager::new();

        let raw = dir.path().to_string_lossy().into_owned();
        let forward = raw.replace('\\', "/");
        let trailing = format!("{forward}/");

        let first = manager.get(dir.path()).unwrap();
        let second = manager.get(&forward).unwrap();
        let third = manager.get(&trailing).unwrap();
        assert!(Arc::ptr_eq(&first, &second));
        assert!(Arc::ptr_eq(&first, &third));
        assert_eq!(manager.open_count(), 1);

        #[cfg(windows)]
        {
            let backslashes = forward.replace('/', "\\");
            let upper = forward.to_ascii_uppercase();
            assert!(Arc::ptr_eq(&first, &manager.get(&backslashes).unwrap()));
            assert!(Arc::ptr_eq(&first, &manager.get(&upper).unwrap()));
            assert_eq!(manager.open_count(), 1);
        }

        // Closing through a differently-spelled path still evicts the single cached handle.
        manager.close(&trailing);
        assert_eq!(manager.open_count(), 0);
    }

    #[test]
    fn lru_evicts_least_recently_used_handle_when_at_capacity() {
        let repo_a = init_temp_repo();
        let repo_b = init_temp_repo();
        let repo_c = init_temp_repo();
        let manager = RepoManager::with_max_open(2);

        let handle_a = manager.get(repo_a.path()).unwrap();
        let handle_b = manager.get(repo_b.path()).unwrap();
        assert_eq!(manager.open_count(), 2);

        // Touch A so B becomes least-recently-used.
        let handle_a_touched = manager.get(repo_a.path()).unwrap();
        assert!(Arc::ptr_eq(&handle_a, &handle_a_touched));

        // Opening C at capacity evicts B and keeps A and C resident.
        let handle_c = manager.get(repo_c.path()).unwrap();
        assert_eq!(manager.open_count(), 2);
        assert!(Arc::ptr_eq(&handle_a, &manager.get(repo_a.path()).unwrap()));
        assert!(Arc::ptr_eq(&handle_c, &manager.get(repo_c.path()).unwrap()));

        // B was evicted, so requesting it opens a fresh handle while staying at capacity.
        let handle_b_reopened = manager.get(repo_b.path()).unwrap();
        assert!(!Arc::ptr_eq(&handle_b, &handle_b_reopened));
        assert_eq!(manager.open_count(), 2);
    }

    fn age_all_entries(manager: &RepoManager, by: Duration) {
        let mut cache = manager.lock_repos();
        for entry in cache.entries.values_mut() {
            entry.last_used_at = entry
                .last_used_at
                .checked_sub(by)
                .expect("monotonic clock uptime must exceed test backdate");
        }
    }

    #[test]
    fn idle_handle_is_evicted_on_next_get_while_existing_arc_stays_usable() {
        let repo_a = init_temp_repo();
        let repo_b = init_temp_repo();
        let manager = RepoManager::with_limits(4, Duration::from_millis(10));

        let handle_a = manager.get(repo_a.path()).unwrap();
        let expected_head = handle_a.resolve_commit("HEAD").unwrap();
        assert_eq!(manager.open_count(), 1);

        // Wait past the idle threshold so A expires before B is requested.
        std::thread::sleep(Duration::from_millis(40));
        let _handle_b = manager.get(repo_b.path()).unwrap();
        assert_eq!(manager.open_count(), 1);

        // Callers still holding the evicted Arc can finish their reads cleanly.
        assert_eq!(handle_a.resolve_commit("HEAD").unwrap(), expected_head);

        // Requesting A again opens a fresh handle rather than reusing the evicted one.
        let handle_a_reopened = manager.get(repo_a.path()).unwrap();
        assert!(!Arc::ptr_eq(&handle_a, &handle_a_reopened));
    }

    #[test]
    fn touching_a_handle_refreshes_its_idle_timestamp() {
        let repo_a = init_temp_repo();
        let repo_b = init_temp_repo();
        let manager = RepoManager::with_limits(4, Duration::from_secs(5));

        let handle_a = manager.get(repo_a.path()).unwrap();
        let handle_b = manager.get(repo_b.path()).unwrap();
        assert_eq!(manager.open_count(), 2);

        // Age both handles to 4 s (within the 5 s window), then touch A to refresh it.
        age_all_entries(&manager, Duration::from_secs(4));
        let touched_a = manager.get(repo_a.path()).unwrap();
        assert!(Arc::ptr_eq(&handle_a, &touched_a));
        assert_eq!(manager.open_count(), 2);

        // Advance both handles by 2 s: A is ~2 s old (fresh), B is ~6 s old (expired).
        age_all_entries(&manager, Duration::from_secs(2));
        let still_a = manager.get(repo_a.path()).unwrap();
        assert!(Arc::ptr_eq(&handle_a, &still_a));
        assert_eq!(manager.open_count(), 1);

        // B was evicted on the cache-hit path, so requesting B opens a fresh handle.
        let reopened_b = manager.get(repo_b.path()).unwrap();
        assert!(!Arc::ptr_eq(&handle_b, &reopened_b));
        assert_eq!(manager.open_count(), 2);
    }

    #[test]
    fn currently_requested_handle_is_never_evicted_even_with_zero_idle_limit() {
        let repo_a = init_temp_repo();
        let repo_b = init_temp_repo();
        let manager = RepoManager::with_limits(4, Duration::ZERO);

        let handle_a = manager.get(repo_a.path()).unwrap();
        assert_eq!(manager.open_count(), 1);

        // Even after wall time advances past Duration::ZERO, requesting A keeps A resident.
        std::thread::sleep(Duration::from_millis(20));
        let handle_a_again = manager.get(repo_a.path()).unwrap();
        assert!(Arc::ptr_eq(&handle_a, &handle_a_again));
        assert_eq!(manager.open_count(), 1);

        // Requesting B evicts the idle A handle while keeping B itself resident.
        std::thread::sleep(Duration::from_millis(20));
        let handle_b = manager.get(repo_b.path()).unwrap();
        assert_eq!(manager.open_count(), 1);

        std::thread::sleep(Duration::from_millis(20));
        let handle_b_again = manager.get(repo_b.path()).unwrap();
        assert!(Arc::ptr_eq(&handle_b, &handle_b_again));
        assert_eq!(manager.open_count(), 1);
    }
}
