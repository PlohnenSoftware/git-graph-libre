// SPDX-License-Identifier: AGPL-3.0-or-later AND (MIT OR Apache-2.0)
// Derived from `gix-blame/src/file/function.rs` (gitoxide 55b8042, MIT OR Apache-2.0).
// Modified for Git Graph Libre (`AGPL-3.0-or-later`): persistent `LineArena` diffing,
// changed-path Bloom filter skip (`file_with_bloom`), per-commit hunk bucketing,
// intermediate directory tree caching, `previous`/`boundary` tracking, bounded
// `resource_cache` cleanup, and the recent-blob cache that skips `resource_cache` for paths it
// already vetted (`BlobReader`).

use std::collections::hash_map::Entry as MapEntry;
use std::collections::{HashMap, HashSet};
use std::num::NonZeroU32;
use std::ops::ControlFlow;

use gix_diff::blob::TokenSource;
use gix_error::{bail, message, ErrorExt, OptionExt, Result, ResultExt};
use gix_hash::ObjectId;
use gix_object::bstr::{BStr, BString, ByteSlice};
use gix_object::tree::EntryKind;
use gix_object::FindExt;
use gix_revision::{Graph, PriorityQueue};
use smallvec::SmallVec;

use super::arena::LineArena;
use super::lru::OidLru;
use super::{process_changes_linear, UnblamedHunk};
use crate::bloom::{BloomIndex, BloomPathKeys};
use crate::types::{BlamePathEntry, Start};
use crate::{BlameEntry, Options, Outcome, Statistics};

/// Periodic reset cadence for `resource_cache` so long histories do not accumulate unbounded memory.
const RESOURCE_CACHE_CLEAR_INTERVAL: usize = 256;
/// How many bytes of blob data [`BlobReader`] keeps for parents that are diffed again later.
const MAX_CACHED_BLOB_BYTES: usize = 16 * 1024 * 1024;
/// How far into a blob Git and `gix-diff` look for a NUL byte to call it binary.
const BINARY_SNIFF_BYTES: usize = 8000;

/// Reads blobs for line diffs, keeping recent ones so a parent's blob read for one diff is not
/// read again when that parent becomes the suspect.
///
/// The first diff of each `(path, previous path)` pair goes through `gix-diff`'s resource cache,
/// which applies the paths' attributes (diff driver, `binary`, `-diff`, text conversion) and
/// declines what blame cannot diff as plain text. Later diffs of a pair that passed read the
/// blobs straight from the object database, which hands the diff the very bytes the resource
/// cache would have, because:
///
/// - The resource cache converts nothing in [`Mode::ToGit`] without worktree roots: an object's
///   diffable form is its stored bytes, or binary. Any other set-up never takes the shortcut.
/// - What the resource cache decides from attributes depends on the path alone, never on the
///   commit: it reads `.gitattributes` once, from the index (or `HEAD`) at the time of the
///   request, not from the commits being walked, so a `.gitattributes` that changes across
///   history changes nothing here (nor for `git blame`, which also reads the current ones).
/// - What it decides from content (a NUL byte in the first 8000 bytes, or a size above
///   `core.bigFileThreshold`, either of which makes a blob binary unless the diff driver says
///   otherwise) is checked again for every blob. A blob that trips either check sends that diff
///   back through the resource cache, which settles it exactly as before.
///
/// [`Mode::ToGit`]: gix_diff::blob::pipeline::Mode::ToGit
struct BlobReader {
    blobs: OidLru<Vec<u8>>,
    /// `(path, previous path)` pairs whose first diff the resource cache allowed. Blame follows
    /// one path at a time and a new pair only comes with a rename, so this stays short.
    validated: Vec<(BString, BString)>,
    /// Whether the resource cache diffs objects as stored, the condition for any shortcut.
    reads_raw_objects: bool,
    /// The size above which the resource cache treats a blob as binary, or zero for no limit.
    large_file_threshold: u64,
}

impl BlobReader {
    fn new(resource_cache: &gix_diff::blob::Platform) -> Self {
        Self {
            blobs: OidLru::new(MAX_CACHED_BLOB_BYTES),
            validated: Vec::new(),
            reads_raw_objects: resource_cache.filter_mode == gix_diff::blob::pipeline::Mode::ToGit
                && resource_cache.filter.roots.is_unset(),
            large_file_threshold: resource_cache.filter.options.large_file_threshold_bytes,
        }
    }

    fn is_validated(&self, path: &BStr, previous_path: &BStr) -> bool {
        self.validated
            .iter()
            .any(|(p, pp)| p == path && pp == previous_path)
    }

    /// Remember that the resource cache diffed `previous_path` against `path` as plain text.
    fn mark_validated(&mut self, path: &BStr, previous_path: &BStr) {
        if self.reads_raw_objects && !self.is_validated(path, previous_path) {
            self.validated
                .push((path.to_owned(), previous_path.to_owned()));
        }
    }

    /// The bytes of `blobs.previous_id` and `blobs.id`, when both are plain text by content.
    /// Otherwise both go back into the cache and the caller asks the resource cache instead.
    fn read_plain_pair(
        &mut self,
        odb: &impl gix_object::Find,
        blobs: &BlobPair,
    ) -> Result<Option<(Vec<u8>, Vec<u8>)>> {
        let before = self.take_or_read(odb, blobs.previous_id)?;
        let after = self.take_or_read(odb, blobs.id)?;
        if self.is_plain_text(&before) && self.is_plain_text(&after) {
            return Ok(Some((before, after)));
        }
        self.put(blobs.id, after);
        self.put(blobs.previous_id, before);
        Ok(None)
    }

    /// Whether the resource cache would read `data` as text unless a diff driver says otherwise.
    fn is_plain_text(&self, data: &[u8]) -> bool {
        let within_threshold =
            self.large_file_threshold == 0 || data.len() as u64 <= self.large_file_threshold;
        within_threshold && !data[..data.len().min(BINARY_SNIFF_BYTES)].contains(&0)
    }

    fn take_or_read(&mut self, odb: &impl gix_object::Find, id: ObjectId) -> Result<Vec<u8>> {
        match self.blobs.take(&id) {
            Some(data) => Ok(data),
            None => read_blob(odb, id),
        }
    }

    fn put(&mut self, id: ObjectId, data: Vec<u8>) {
        let weight = data.len().max(1);
        self.blobs.put(id, data, weight);
    }
}

/// The bytes of blob `id`, in a buffer of their own.
fn read_blob(odb: &impl gix_object::Find, id: ObjectId) -> Result<Vec<u8>> {
    let mut buf = Vec::new();
    let (start, len) = {
        let blob = odb
            .find_blob(&id, &mut buf)
            .or_raise(|| message("Could not find existing blob"))?;
        (blob.data.as_ptr() as usize, blob.data.len())
    };
    // Object stores decode into the buffer they are given; keep just the object's bytes.
    let base = buf.as_ptr() as usize;
    if start >= base && start + len <= base + buf.len() {
        let offset = start - base;
        buf.truncate(offset + len);
        buf.drain(..offset);
        return Ok(buf);
    }
    Ok(odb
        .find_blob(&id, &mut buf)
        .or_raise(|| message("Could not find existing blob"))?
        .data
        .to_vec())
}

/// Commit metadata retained in the revision graph by [`file()`] and [`file_with_bloom()`].
#[derive(Default, Clone)]
pub struct CommitMetadata {
    info: Option<CommitInfo>,
}

#[derive(Clone)]
struct CommitInfo {
    root_tree_id: ObjectId,
    commit_time: gix_date::SecondsSinceUnixEpoch,
    parents: SmallVec<[ObjectId; 2]>,
}

struct ParentInfo {
    id: ObjectId,
    commit_time: i64,
    tree_id: ObjectId,
    entry: Option<ObjectId>,
}

/// Produce a list of consecutive [`BlameEntry`] instances indicating which commits introduced
/// each range of the file at `start:<file_path>`.
pub fn file(
    odb: impl gix_object::Find + gix_object::FindHeader,
    start: Start<'_>,
    graph: &mut Graph<'_, '_, CommitMetadata>,
    resource_cache: &mut gix_diff::blob::Platform,
    file_path: &BStr,
    options: Options,
) -> Result<Outcome> {
    file_with_bloom(odb, start, graph, resource_cache, file_path, options, None)
}

/// Like [`file()`], additionally skipping unmodified first-parent commits via `bloom`
/// without decoding their trees.
pub fn file_with_bloom(
    odb: impl gix_object::Find + gix_object::FindHeader,
    start: Start<'_>,
    graph: &mut Graph<'_, '_, CommitMetadata>,
    resource_cache: &mut gix_diff::blob::Platform,
    file_path: &BStr,
    options: Options,
    bloom: Option<&BloomIndex>,
) -> Result<Outcome> {
    let _span = gix_trace::coarse!("ggl_blame::file()", ?file_path, ?start);

    let mut stats = Statistics::default();
    let mut buf = Vec::new();
    let mut arena = LineArena::new();
    let blob_reader = BlobReader::new(resource_cache);

    let cached_path: BString = file_path.to_owned();
    let mut dir_cache: DirCache = HashMap::new();
    let bloom_keys = bloom.map(|_| BloomPathKeys::from_path(cached_path.as_ref()));

    let InitialState {
        blamed_file_blob,
        hunks_to_blame,
        out,
        first_suspect,
        initial_entry,
    } = initial_state(
        &odb,
        start,
        graph,
        file_path,
        &options,
        &mut arena,
        &mut dir_cache,
        &mut buf,
        &mut stats,
    )?;

    if hunks_to_blame.is_empty() {
        return Ok(finish_outcome(out, blamed_file_blob, stats, None));
    }

    // (commit_id, path, blob_oid) carried across adjacent linear steps.
    let previous_entry = initial_entry.map(|(cid, blob_id)| (cid, file_path.to_owned(), blob_id));
    let blame_path = options.debug_track_path.then(Vec::new);
    let mut walk = BlameWalk {
        odb,
        graph,
        resource_cache,
        file_path,
        options,
        bloom,
        stats,
        buf,
        buf2: Vec::new(),
        buf3: Vec::new(),
        arena,
        blob_reader,
        cached_path,
        dir_cache,
        bloom_keys,
        out,
        by_commit: HashMap::new(),
        multi_hunks: Vec::new(),
        queue: PriorityQueue::new(),
        in_queue: HashSet::new(),
        diff_state: gix_diff::tree::State::default(),
        previous_entry,
        blame_path,
        diffs_since_clear: 0,
    };
    for hunk in hunks_to_blame {
        store_hunk(hunk, &mut walk.by_commit, &mut walk.multi_hunks);
    }
    if let Some(first_suspect) = first_suspect {
        let info = commit_info(walk.graph, &first_suspect)?;
        walk.enqueue(first_suspect, info.commit_time);
    }

    walk.run()?;

    debug_assert!(
        walk.all_hunks_blamed(),
        "blame must attribute every requested hunk"
    );
    Ok(finish_outcome(
        walk.out,
        blamed_file_blob,
        walk.stats,
        walk.blame_path,
    ))
}

/// Sort `out` by position in the blamed file, merge adjacent entries, and wrap up the result.
fn finish_outcome(
    mut out: Vec<BlameEntry>,
    blob: Vec<u8>,
    statistics: Statistics,
    blame_path: Option<Vec<BlamePathEntry>>,
) -> Outcome {
    out.sort_by_key(|entry| entry.start_in_blamed_file);
    Outcome {
        entries: coalesce_blame_entries(out),
        blob,
        statistics,
        blame_path,
    }
}

/// The commit whose hunks are being blamed, with the path and blob the file has there.
struct Suspect<'p> {
    id: ObjectId,
    /// The path of the blamed file in this commit, which differs from the requested one
    /// after a rename.
    path: &'p BString,
    root_tree_id: ObjectId,
    /// The blob at `path` in this commit.
    entry_id: ObjectId,
}

/// The blob in the suspect (`id`) and the one in a parent (`previous_id`) it is diffed against.
struct BlobPair {
    id: ObjectId,
    previous_id: ObjectId,
}

/// What [`BlameWalk::scan_parents()`] learned about the parents of a suspect.
enum ParentScan {
    /// This parent has the very same blob, so it takes all of the suspect's blame.
    Identical { id: ObjectId, commit_time: i64 },
    /// The file differs from every parent; these still have to be diffed.
    Changed(SmallVec<[ParentInfo; 2]>),
}

/// The state of one blame walk, from the start commit back through history until every
/// line of the blamed file is attributed to the commit that introduced it.
struct BlameWalk<'a, 'g, 'c, O> {
    odb: O,
    graph: &'a mut Graph<'g, 'c, CommitMetadata>,
    resource_cache: &'a mut gix_diff::blob::Platform,
    /// The path that was asked for at the start commit.
    file_path: &'a BStr,
    options: Options,
    bloom: Option<&'a BloomIndex>,
    stats: Statistics,
    buf: Vec<u8>,
    buf2: Vec<u8>,
    buf3: Vec<u8>,
    arena: LineArena,
    blob_reader: BlobReader,
    /// The path the cached directory entries and Bloom keys belong to.
    cached_path: BString,
    dir_cache: DirCache,
    bloom_keys: Option<BloomPathKeys>,
    /// The entries attributed so far, in no particular order.
    out: Vec<BlameEntry>,
    /// Hunks with a single suspect, keyed by that suspect.
    by_commit: HashMap<ObjectId, Vec<UnblamedHunk>>,
    /// Hunks shared by several suspects, as after a merge.
    multi_hunks: Vec<UnblamedHunk>,
    /// Commits still to visit, newest commit time first.
    queue: PriorityQueue<i64, ObjectId>,
    in_queue: HashSet<ObjectId>,
    diff_state: gix_diff::tree::State,
    /// `(commit_id, path, blob_oid)` carried across adjacent linear steps.
    previous_entry: Option<(ObjectId, BString, ObjectId)>,
    blame_path: Option<Vec<BlamePathEntry>>,
    diffs_since_clear: usize,
}

impl<O> BlameWalk<'_, '_, '_, O>
where
    O: gix_object::Find + gix_object::FindHeader,
{
    /// Visit queued commits until every hunk is attributed or no commit is left.
    fn run(&mut self) -> Result<()> {
        while let Some(suspect) = self.queue.pop_value() {
            self.in_queue.remove(&suspect);
            self.stats.commits_traversed += 1;
            if self.all_hunks_blamed() {
                break;
            }
            if self.blame_suspect(suspect)?.is_break() {
                break;
            }
        }
        Ok(())
    }

    /// Whether no hunk is waiting for a suspect any more.
    fn all_hunks_blamed(&self) -> bool {
        self.by_commit.is_empty() && self.multi_hunks.is_empty()
    }

    /// Stop the walk once every hunk is attributed, or go on with the next commit.
    fn finished_or_next(&self) -> ControlFlow<()> {
        if self.all_hunks_blamed() {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    }

    /// Queue `id` for a visit unless it is already queued.
    fn enqueue(&mut self, id: ObjectId, commit_time: i64) {
        if self.in_queue.insert(id) {
            self.queue.insert(commit_time, id);
        }
    }

    /// Attribute what can be attributed among the hunks `suspect` holds, and pass the
    /// rest on to its parents.
    fn blame_suspect(&mut self, suspect: ObjectId) -> Result<ControlFlow<()>> {
        let (suspect_hunks, pulled_multi) =
            take_suspect_hunks(&suspect, &mut self.by_commit, &mut self.multi_hunks);
        if suspect_hunks.is_empty() {
            return Ok(ControlFlow::Continue(()));
        }

        let current_file_path = suspect_hunks[0]
            .source_file_name
            .clone()
            .unwrap_or_else(|| self.file_path.to_owned());
        self.follow_path(&current_file_path);

        let meta = commit_info(self.graph, &suspect)?;
        if self.is_before_since(meta.commit_time) {
            emit_all_hunks(suspect_hunks, &mut self.out, suspect, None, true);
            return Ok(self.finished_or_next());
        }
        if meta.parents.is_empty() {
            return Ok(self.blame_root(suspect, suspect_hunks, &current_file_path));
        }

        // Lines can reach `suspect` under more than one file name, as after a merge that
        // joins several renamed files into one. Only the hunks under `current_file_path`
        // may be blamed against the blob at that name, so the rest wait for another visit
        // to `suspect`, one name at a time. (The same one-name-at-a-time requeue that
        // fixed this in gitoxide's `gix-blame`, `5913828f2`.) The common single-name case
        // keeps the hunks as they are and allocates nothing.
        let (suspect_hunks, has_multi) = {
            let current: &[u8] = current_file_path.as_ref();
            let requested: &[u8] = self.file_path.as_ref();
            // A hunk with no name of its own reaches `suspect` under the requested name.
            let requested_is_current = requested == current;
            let under_current_name = |hunk: &UnblamedHunk| match &hunk.source_file_name {
                None => requested_is_current,
                Some(name) => {
                    let name: &[u8] = name.as_ref();
                    name == current
                }
            };
            if suspect_hunks.iter().all(&under_current_name) {
                (suspect_hunks, pulled_multi)
            } else {
                let (under_current, deferred): (Vec<UnblamedHunk>, Vec<UnblamedHunk>) =
                    suspect_hunks.into_iter().partition(under_current_name);
                let has_multi = under_current.iter().any(|hunk| hunk.suspects.len() > 1);
                for hunk in deferred {
                    store_hunk(hunk, &mut self.by_commit, &mut self.multi_hunks);
                }
                self.enqueue(suspect, meta.commit_time);
                (under_current, has_multi)
            }
        };

        let cached_entry = self.take_previous_entry(suspect, &current_file_path);

        // Changed-path Bloom filter fast-path against first parent (`parents[0]`):
        // when the commit-graph proves `current_file_path` did not change vs first parent,
        // pass all blame to `parents[0]` without decoding either tree.
        if self.bloom_proves_unchanged(&suspect) {
            self.pass_to_first_parent(
                suspect,
                meta.parents[0],
                suspect_hunks,
                has_multi,
                cached_entry,
                current_file_path,
            )?;
            return Ok(ControlFlow::Continue(()));
        }

        let components: SmallVec<[&[u8]; 8]> = current_file_path.split(|&b| b == b'/').collect();
        let entry = match cached_entry {
            Some(oid) => Some(oid),
            None => self.find_blob_entry(meta.root_tree_id, &components)?,
        };
        let Some(entry_id) = entry else {
            for hunk in suspect_hunks {
                store_hunk(hunk, &mut self.by_commit, &mut self.multi_hunks);
            }
            return Ok(ControlFlow::Continue(()));
        };

        let suspect = Suspect {
            id: suspect,
            path: &current_file_path,
            root_tree_id: meta.root_tree_id,
            entry_id,
        };
        match self.scan_parents(&suspect, &meta.parents, &components)? {
            ParentScan::Identical { id, commit_time } => {
                pass_hunks_to_parent(
                    suspect.id,
                    id,
                    suspect_hunks,
                    has_multi,
                    &mut self.by_commit,
                    &mut self.multi_hunks,
                );
                self.enqueue(id, commit_time);
                Ok(ControlFlow::Continue(()))
            }
            ParentScan::Changed(parent_info) => {
                self.diff_against_parents(&suspect, suspect_hunks, parent_info)
            }
        }
    }

    /// Switch the per-path caches over when the walk follows the file to `current_file_path`.
    fn follow_path(&mut self, current_file_path: &BString) {
        if *current_file_path == self.cached_path {
            return;
        }
        self.cached_path = current_file_path.clone();
        self.dir_cache.clear();
        self.previous_entry = None;
        if self.bloom.is_some() {
            self.bloom_keys = Some(BloomPathKeys::from_path(self.cached_path.as_ref()));
        }
    }

    /// Whether `commit_time` lies before the `since` cut-off, which makes its commit a boundary.
    fn is_before_since(&self, commit_time: i64) -> bool {
        self.options
            .since
            .as_ref()
            .is_some_and(|since| commit_time < since.seconds)
    }

    /// The blob remembered from the previous step, if it belongs to `suspect` at `path`.
    /// The memory is used up either way.
    fn take_previous_entry(&mut self, suspect: ObjectId, path: &BString) -> Option<ObjectId> {
        self.previous_entry
            .take()
            .filter(|(id, p, _)| *id == suspect && p == path)
            .map(|(_, _, oid)| oid)
    }

    /// Whether the changed-path Bloom filter proves the followed path unchanged between
    /// `suspect` and its first parent.
    fn bloom_proves_unchanged(&self, suspect: &ObjectId) -> bool {
        match (self.bloom, &self.bloom_keys) {
            (Some(bloom_idx), Some(keys)) => !bloom_idx.maybe_changed(suspect, keys),
            _ => false,
        }
    }

    /// The blob at the path split into `components` in `root_tree`, if there is one.
    fn find_blob_entry(
        &mut self,
        root_tree: ObjectId,
        components: &[&[u8]],
    ) -> Result<Option<ObjectId>> {
        find_blob_entry_cached(
            &self.odb,
            root_tree,
            components,
            &mut self.dir_cache,
            &mut self.buf,
            &mut self.stats,
        )
    }

    /// Attribute the hunks of a root commit, which has no parent to pass blame to.
    ///
    /// Hunks other suspects still share wait, re-queued at the very end, until those
    /// suspects have had their turn.
    fn blame_root(
        &mut self,
        suspect: ObjectId,
        suspect_hunks: Vec<UnblamedHunk>,
        current_file_path: &BString,
    ) -> ControlFlow<()> {
        let mut deferred = Vec::new();
        for hunk in suspect_hunks {
            if hunk.suspects.len() == 1 || self.queue.is_empty() {
                if let Some(entry) = BlameEntry::from_unblamed_hunk(&hunk, suspect, None, true) {
                    self.out.push(entry);
                }
            } else {
                deferred.push(hunk);
            }
        }
        if !deferred.is_empty() {
            for hunk in deferred {
                store_hunk(hunk, &mut self.by_commit, &mut self.multi_hunks);
            }
            self.enqueue(suspect, i64::MIN);
            return ControlFlow::Continue(());
        }
        self.record_root_path(suspect, current_file_path);
        self.finished_or_next()
    }

    /// Log the root commit in the blame path, when the path is tracked.
    fn record_root_path(&mut self, suspect: ObjectId, current_file_path: &BString) {
        if self.blame_path.is_none() {
            return;
        }
        let blob_id = self
            .take_previous_entry(suspect, current_file_path)
            .unwrap_or_else(|| suspect.kind().null());
        if let Some(bp) = &mut self.blame_path {
            bp.push(BlamePathEntry {
                source_file_path: current_file_path.clone(),
                previous_source_file_path: None,
                commit_id: suspect,
                blob_id,
                previous_blob_id: suspect.kind().null(),
                parent_index: 0,
            });
        }
    }

    /// Pass all of `suspect`'s hunks to `first_parent` after the Bloom filter proved the file
    /// unchanged between them.
    fn pass_to_first_parent(
        &mut self,
        suspect: ObjectId,
        first_parent: ObjectId,
        suspect_hunks: Vec<UnblamedHunk>,
        pulled_multi: bool,
        cached_entry: Option<ObjectId>,
        current_file_path: BString,
    ) -> Result<()> {
        let pmeta = commit_info(self.graph, &first_parent)?;
        self.stats.bloom_skips += 1;
        if let Some(oid) = cached_entry {
            self.previous_entry = Some((first_parent, current_file_path, oid));
        }
        pass_hunks_to_parent(
            suspect,
            first_parent,
            suspect_hunks,
            pulled_multi,
            &mut self.by_commit,
            &mut self.multi_hunks,
        );
        self.enqueue(first_parent, pmeta.commit_time);
        Ok(())
    }

    /// Look up the file in every parent, stopping at the first with the very same blob
    /// (which passes blame without diffing).
    fn scan_parents(
        &mut self,
        suspect: &Suspect<'_>,
        parents: &[ObjectId],
        components: &[&[u8]],
    ) -> Result<ParentScan> {
        let mut parent_info: SmallVec<[ParentInfo; 2]> = SmallVec::new();
        for (pid, &parent_id) in parents.iter().enumerate() {
            let pmeta = commit_info(self.graph, &parent_id)?;
            let parent_entry = self.parent_blob_entry(suspect, &pmeta, components)?;
            let identical = parent_entry == Some(suspect.entry_id);
            if let Some(pe_id) = parent_entry.filter(|_| pid == 0 || identical) {
                self.previous_entry = Some((parent_id, suspect.path.clone(), pe_id));
            }
            if identical {
                if pid == 0 && self.bloom.is_some() {
                    self.stats.bloom_false_positives += 1;
                }
                return Ok(ParentScan::Identical {
                    id: parent_id,
                    commit_time: pmeta.commit_time,
                });
            }
            parent_info.push(ParentInfo {
                id: parent_id,
                commit_time: pmeta.commit_time,
                tree_id: pmeta.root_tree_id,
                entry: parent_entry,
            });
        }
        Ok(ParentScan::Changed(parent_info))
    }

    /// The blob at the suspect's path in a parent, reusing the suspect's own entry when both
    /// commits share their root tree.
    fn parent_blob_entry(
        &mut self,
        suspect: &Suspect<'_>,
        pmeta: &CommitInfo,
        components: &[&[u8]],
    ) -> Result<Option<ObjectId>> {
        if pmeta.root_tree_id == suspect.root_tree_id {
            return Ok(Some(suspect.entry_id));
        }
        self.find_blob_entry(pmeta.root_tree_id, components)
    }

    /// `suspect` changed (or added, or renamed) its file relative to every parent: diff
    /// against each, and attribute to `suspect` what no parent explains.
    fn diff_against_parents(
        &mut self,
        suspect: &Suspect<'_>,
        mut suspect_hunks: Vec<UnblamedHunk>,
        parent_info: SmallVec<[ParentInfo; 2]>,
    ) -> Result<ControlFlow<()>> {
        let more_than_one_parent = parent_info.len() > 1;
        let mut first_previous_origin: Option<(ObjectId, BString)> = None;

        for (index, parent) in parent_info.into_iter().enumerate() {
            self.enqueue(parent.id, parent.commit_time);
            let Some(change) = self.change_from_parent(suspect, &parent)? else {
                share_blame(
                    &mut suspect_hunks,
                    suspect.id,
                    parent.id,
                    more_than_one_parent,
                );
                continue;
            };
            match change {
                TreeDiffChange::Addition { id } => {
                    if !more_than_one_parent {
                        return Ok(self.blame_addition(suspect, suspect_hunks, id, index));
                    }
                }
                TreeDiffChange::Deletion => {
                    unreachable!("file_path was verified present in suspect^{{tree}}")
                }
                TreeDiffChange::Modification { previous_id, id } => {
                    first_previous_origin.get_or_insert_with(|| (parent.id, suspect.path.clone()));
                    suspect_hunks = self.diff_modification(
                        suspect,
                        suspect_hunks,
                        parent.id,
                        index,
                        &BlobPair { id, previous_id },
                    )?;
                }
                TreeDiffChange::Rewrite {
                    source_location,
                    source_id,
                    id,
                } => {
                    first_previous_origin
                        .get_or_insert_with(|| (parent.id, source_location.clone()));
                    suspect_hunks = self.diff_rewrite(
                        suspect,
                        suspect_hunks,
                        parent.id,
                        index,
                        source_location,
                        &BlobPair {
                            id,
                            previous_id: source_id,
                        },
                    )?;
                }
            }
        }

        self.settle_suspect_hunks(suspect.id, suspect_hunks, first_previous_origin.as_ref());
        Ok(ControlFlow::Continue(()))
    }

    /// How the suspect's file relates to the file in `parent`: modified when the parent has
    /// it at the same path, otherwise renamed (when rewrite tracking finds a source) or added.
    fn change_from_parent(
        &mut self,
        suspect: &Suspect<'_>,
        parent: &ParentInfo,
    ) -> Result<Option<TreeDiffChange>> {
        if let Some(previous_id) = parent.entry {
            return Ok(Some(TreeDiffChange::Modification {
                previous_id,
                id: suspect.entry_id,
            }));
        }
        let Some(rewrites) = self.options.rewrites else {
            return Ok(Some(TreeDiffChange::Addition {
                id: suspect.entry_id,
            }));
        };
        let parent_tree_iter = self
            .odb
            .find_tree_iter(&parent.tree_id, &mut self.buf2)
            .or_raise(|| message("Could not find existing iterator over a tree"))?;
        self.stats.trees_decoded += 1;
        let tree_iter = self
            .odb
            .find_tree_iter(&suspect.root_tree_id, &mut self.buf3)
            .or_raise(|| message("Could not find existing iterator over a tree"))?;
        self.stats.trees_decoded += 1;
        Ok(tree_diff_with_rewrites_at_file_path(
            &self.odb,
            suspect.path.as_ref(),
            &mut self.stats,
            &mut self.diff_state,
            self.resource_cache,
            parent_tree_iter,
            tree_iter,
            rewrites,
        )?
        .or(Some(TreeDiffChange::Addition {
            id: suspect.entry_id,
        })))
    }

    /// Attribute all hunks to `suspect`, which added the file relative to its only parent.
    fn blame_addition(
        &mut self,
        suspect: &Suspect<'_>,
        suspect_hunks: Vec<UnblamedHunk>,
        id: ObjectId,
        index: usize,
    ) -> ControlFlow<()> {
        emit_all_hunks(suspect_hunks, &mut self.out, suspect.id, None, false);
        if let Some(bp) = &mut self.blame_path {
            bp.push(BlamePathEntry {
                source_file_path: suspect.path.clone(),
                previous_source_file_path: None,
                commit_id: suspect.id,
                blob_id: id,
                previous_blob_id: suspect.id.kind().null(),
                parent_index: index,
            });
        }
        self.finished_or_next()
    }

    /// Diff the file against the same path in parent number `index` and pass the unchanged
    /// lines to that parent.
    fn diff_modification(
        &mut self,
        suspect: &Suspect<'_>,
        suspect_hunks: Vec<UnblamedHunk>,
        parent_id: ObjectId,
        index: usize,
        blobs: &BlobPair,
    ) -> Result<Vec<UnblamedHunk>> {
        let suspect_hunks = self.diff_into_parent(
            suspect,
            suspect_hunks,
            parent_id,
            blobs,
            suspect.path.as_ref(),
        )?;
        let Some(bp) = &mut self.blame_path else {
            return Ok(suspect_hunks);
        };
        if suspect_hunks.iter().any(|h| h.has_suspect(&parent_id)) {
            bp.push(BlamePathEntry {
                source_file_path: suspect.path.clone(),
                previous_source_file_path: Some(suspect.path.clone()),
                commit_id: suspect.id,
                blob_id: blobs.id,
                previous_blob_id: blobs.previous_id,
                parent_index: index,
            });
        }
        Ok(suspect_hunks)
    }

    /// Diff the file against its rename source `source_location` in parent number `index`,
    /// pass the unchanged lines to that parent, and have them follow the old name.
    fn diff_rewrite(
        &mut self,
        suspect: &Suspect<'_>,
        suspect_hunks: Vec<UnblamedHunk>,
        parent_id: ObjectId,
        index: usize,
        source_location: BString,
        blobs: &BlobPair,
    ) -> Result<Vec<UnblamedHunk>> {
        let mut suspect_hunks = self.diff_into_parent(
            suspect,
            suspect_hunks,
            parent_id,
            blobs,
            source_location.as_ref(),
        )?;
        let passed = rename_hunks_of(&mut suspect_hunks, &parent_id, &source_location);
        let Some(bp) = self.blame_path.as_mut().filter(|_| passed) else {
            return Ok(suspect_hunks);
        };
        bp.push(BlamePathEntry {
            source_file_path: suspect.path.clone(),
            previous_source_file_path: Some(source_location),
            commit_id: suspect.id,
            blob_id: blobs.id,
            previous_blob_id: blobs.previous_id,
            parent_index: index,
        });
        Ok(suspect_hunks)
    }

    /// Diff `blobs.previous_id` (at `previous_path` in `parent_id`) against `blobs.id` (in the
    /// suspect) and hand the lines they share to `parent_id`.
    fn diff_into_parent(
        &mut self,
        suspect: &Suspect<'_>,
        suspect_hunks: Vec<UnblamedHunk>,
        parent_id: ObjectId,
        blobs: &BlobPair,
        previous_path: &BStr,
    ) -> Result<Vec<UnblamedHunk>> {
        let changes = self.blob_changes(blobs, suspect.path.as_ref(), previous_path)?;
        self.diffs_since_clear += 1;
        if self.diffs_since_clear >= RESOURCE_CACHE_CLEAR_INTERVAL {
            self.resource_cache.clear_resource_cache_keep_allocation();
            self.diffs_since_clear = 0;
        }
        Ok(process_changes_linear(
            suspect_hunks,
            &changes,
            suspect.id,
            parent_id,
        ))
    }

    /// The line changes from `blobs.previous_id` (at `previous_path`) to `blobs.id` (at `path`),
    /// read through [`BlobReader`] once the resource cache has vetted that pair of paths.
    fn blob_changes(
        &mut self,
        blobs: &BlobPair,
        path: &BStr,
        previous_path: &BStr,
    ) -> Result<Vec<super::Change>> {
        if self.blob_reader.is_validated(path, previous_path) {
            if let Some((before, after)) = self.blob_reader.read_plain_pair(&self.odb, blobs)? {
                let changes = self.arena.diff_blobs(
                    Some(blobs.id),
                    Some(blobs.previous_id),
                    &before,
                    &after,
                    self.options.diff_algorithm,
                    &mut self.stats,
                );
                // The parent's blob goes in last, as the parent is usually diffed next.
                self.blob_reader.put(blobs.id, after);
                self.blob_reader.put(blobs.previous_id, before);
                return Ok(changes);
            }
        }
        let changes = blob_changes(
            &self.odb,
            self.resource_cache,
            &mut self.arena,
            blobs.id,
            blobs.previous_id,
            path,
            previous_path,
            self.options.diff_algorithm,
            &mut self.stats,
        )?;
        self.blob_reader.mark_validated(path, previous_path);
        Ok(changes)
    }

    /// Attribute to `suspect` the hunks only it still holds (it introduced them), and put
    /// the rest back for the parents they were passed to.
    fn settle_suspect_hunks(
        &mut self,
        suspect: ObjectId,
        suspect_hunks: Vec<UnblamedHunk>,
        first_previous_origin: Option<&(ObjectId, BString)>,
    ) {
        for mut hunk in suspect_hunks {
            if hunk.suspects.len() == 1 {
                if let Some(entry) = BlameEntry::from_unblamed_hunk(
                    &hunk,
                    suspect,
                    first_previous_origin.cloned(),
                    false,
                ) {
                    self.out.push(entry);
                    continue;
                }
            }
            hunk.remove_blame(suspect);
            if !hunk.suspects.is_empty() {
                store_hunk(hunk, &mut self.by_commit, &mut self.multi_hunks);
            }
        }
    }
}

/// Hand every hunk of `suspect` to `parent_id` unchanged: shared with it when the commit
/// has several parents, passed outright when it has just this one.
fn share_blame(
    suspect_hunks: &mut [UnblamedHunk],
    suspect: ObjectId,
    parent_id: ObjectId,
    more_than_one_parent: bool,
) {
    if more_than_one_parent {
        for hunk in suspect_hunks {
            hunk.clone_blame(suspect, parent_id);
        }
    } else {
        for hunk in suspect_hunks {
            hunk.pass_blame(suspect, parent_id);
        }
    }
}

/// Have the hunks passed to `parent_id` follow the file to its old name `source_location`.
/// Returns whether any hunk was passed.
fn rename_hunks_of(
    suspect_hunks: &mut [UnblamedHunk],
    parent_id: &ObjectId,
    source_location: &BString,
) -> bool {
    let mut passed = false;
    for hunk in suspect_hunks {
        if hunk.has_suspect(parent_id) {
            hunk.source_file_name = Some(source_location.clone());
            passed = true;
        }
    }
    passed
}

fn store_hunk(
    hunk: UnblamedHunk,
    by_commit: &mut HashMap<ObjectId, Vec<UnblamedHunk>>,
    multi_hunks: &mut Vec<UnblamedHunk>,
) {
    if hunk.suspects.len() == 1 {
        let cid = hunk.suspects[0].0;
        by_commit.entry(cid).or_default().push(hunk);
    } else if !hunk.suspects.is_empty() {
        multi_hunks.push(hunk);
    }
}

fn take_suspect_hunks(
    suspect: &ObjectId,
    by_commit: &mut HashMap<ObjectId, Vec<UnblamedHunk>>,
    multi_hunks: &mut Vec<UnblamedHunk>,
) -> (Vec<UnblamedHunk>, bool) {
    let mut hunks = by_commit.remove(suspect).unwrap_or_default();
    let mut pulled_multi = false;
    if !multi_hunks.is_empty() {
        let mut i = 0;
        while i < multi_hunks.len() {
            if multi_hunks[i].has_suspect(suspect) {
                hunks.push(multi_hunks.swap_remove(i));
                pulled_multi = true;
            } else {
                i += 1;
            }
        }
    }
    (hunks, pulled_multi)
}

fn pass_hunks_to_parent(
    suspect: ObjectId,
    parent_id: ObjectId,
    mut suspect_hunks: Vec<UnblamedHunk>,
    pulled_multi: bool,
    by_commit: &mut HashMap<ObjectId, Vec<UnblamedHunk>>,
    multi_hunks: &mut Vec<UnblamedHunk>,
) {
    if !pulled_multi {
        for hunk in &mut suspect_hunks {
            hunk.suspects[0].0 = parent_id;
        }
        match by_commit.entry(parent_id) {
            MapEntry::Vacant(vacant) => {
                vacant.insert(suspect_hunks);
            }
            MapEntry::Occupied(mut occupied) => {
                occupied.get_mut().append(&mut suspect_hunks);
            }
        }
    } else {
        for mut hunk in suspect_hunks {
            hunk.pass_blame(suspect, parent_id);
            store_hunk(hunk, by_commit, multi_hunks);
        }
    }
}

fn emit_all_hunks(
    hunks: Vec<UnblamedHunk>,
    out: &mut Vec<BlameEntry>,
    suspect: ObjectId,
    previous: Option<&(ObjectId, BString)>,
    boundary: bool,
) {
    for hunk in hunks {
        if let Some(entry) =
            BlameEntry::from_unblamed_hunk(&hunk, suspect, previous.cloned(), boundary)
        {
            out.push(entry);
        }
    }
}

/// Merge adjacent blame entries that share commit, origin path, previous origin, boundary flag,
/// and are contiguous in both the blamed file and the source file.
fn coalesce_blame_entries(lines_blamed: Vec<BlameEntry>) -> Vec<BlameEntry> {
    let mut acc: Vec<BlameEntry> = Vec::with_capacity(lines_blamed.len());
    for entry in lines_blamed {
        if let Some(prev) = acc.last_mut() {
            let prev_blamed = prev.range_in_blamed_file();
            let cur_blamed = entry.range_in_blamed_file();
            let prev_source = prev.range_in_source_file();
            let cur_source = entry.range_in_source_file();
            if prev.commit_id == entry.commit_id
                && prev.source_file_name == entry.source_file_name
                && prev.previous == entry.previous
                && prev.boundary == entry.boundary
                && prev_blamed.end == cur_blamed.start
                && prev_source.end == cur_source.start
            {
                prev.len = NonZeroU32::new((cur_source.end - prev_source.start) as u32)
                    .expect("BUG: hunks are never zero-sized");
                continue;
            }
        }
        acc.push(entry);
    }
    acc
}

enum TreeDiffChange {
    Addition {
        id: ObjectId,
    },
    Deletion,
    Modification {
        previous_id: ObjectId,
        id: ObjectId,
    },
    Rewrite {
        source_location: BString,
        source_id: ObjectId,
        id: ObjectId,
    },
}

#[allow(clippy::too_many_arguments)]
fn tree_diff_with_rewrites_at_file_path(
    odb: impl gix_object::Find + gix_object::FindHeader,
    file_path: &BStr,
    stats: &mut Statistics,
    state: &mut gix_diff::tree::State,
    resource_cache: &mut gix_diff::blob::Platform,
    parent_tree_iter: gix_object::TreeRefIter<'_>,
    tree_iter: gix_object::TreeRefIter<'_>,
    rewrites: gix_diff::Rewrites,
) -> Result<Option<TreeDiffChange>> {
    use gix_diff::tree_with_rewrites::ChangeRef;

    let mut change: Option<TreeDiffChange> = None;
    let options = gix_diff::tree_with_rewrites::Options {
        location: Some(gix_diff::tree::recorder::Location::Path),
        rewrites: Some(rewrites),
    };
    let result = gix_diff::tree_with_rewrites(
        parent_tree_iter,
        tree_iter,
        || Ok(resource_cache),
        state,
        &odb,
        |change_ref| {
            if change_ref.location() == file_path {
                change = Some(match change_ref {
                    ChangeRef::Addition { id, .. } => TreeDiffChange::Addition { id },
                    ChangeRef::Deletion { .. } => TreeDiffChange::Deletion,
                    ChangeRef::Modification {
                        previous_id, id, ..
                    } => TreeDiffChange::Modification { previous_id, id },
                    ChangeRef::Rewrite {
                        source_location,
                        source_id,
                        id,
                        ..
                    } => TreeDiffChange::Rewrite {
                        source_location: source_location.to_owned(),
                        source_id,
                        id,
                    },
                });
                Ok(std::ops::ControlFlow::Break(()))
            } else {
                Ok(std::ops::ControlFlow::Continue(()))
            }
        },
        options,
    );
    stats.trees_diffed_with_rewrites += 1;

    match result {
        Ok(_) | Err(gix_diff::tree::Error::Cancelled) => Ok(change),
        Err(error) => Err(error.raise()),
    }
}

#[allow(clippy::too_many_arguments)]
fn blob_changes(
    odb: impl gix_object::Find + gix_object::FindHeader,
    resource_cache: &mut gix_diff::blob::Platform,
    arena: &mut LineArena,
    oid: ObjectId,
    previous_oid: ObjectId,
    file_path: &BStr,
    previous_file_path: &BStr,
    diff_algorithm: gix_diff::blob::Algorithm,
    stats: &mut Statistics,
) -> Result<Vec<super::Change>> {
    use gix_diff::blob::platform::prepare_diff::{Operation, TextChange};

    resource_cache.set_resource(
        Some(previous_oid),
        EntryKind::Blob,
        previous_file_path,
        gix_diff::blob::ResourceKind::OldOrSource,
        &odb,
    )?;
    resource_cache.set_resource(
        Some(oid),
        EntryKind::Blob,
        file_path,
        gix_diff::blob::ResourceKind::NewOrDestination,
        &odb,
    )?;

    let outcome = resource_cache.prepare_diff()?;
    let pair = match outcome.operation {
        Operation::InternalDiff {
            change: TextChange::Modification(pair),
            ..
        }
        | Operation::ExternalCommand {
            change: TextChange::Modification(pair),
            ..
        } => pair,
        Operation::SourceOrDestinationIsBinary => {
            bail!(message!(
                "Cannot blame \"{file_path}\" against \"{previous_file_path}\": a diff resource is binary"
            )
            .validation());
        }
        Operation::InternalDiff { .. }
        | Operation::ExternalCommand { .. }
        | Operation::NeitherExists => {
            bail!(message!(
                "Cannot blame \"{file_path}\" against \"{previous_file_path}\": both diff resources must exist"
            )
            .validation());
        }
    };

    if pair.before().is_derived() || pair.after().is_derived() {
        bail!(message!(
            "Cannot blame \"{file_path}\" against \"{previous_file_path}\": text conversion is active"
        )
        .validation());
    }

    Ok(arena.diff_blobs(
        Some(oid),
        Some(previous_oid),
        pair.before().as_slice(),
        pair.after().as_slice(),
        diff_algorithm,
        stats,
    ))
}

/// Cached mapping from `(tree_oid, component_depth)` to `(entry_oid, entry_kind)`.
type DirCache = HashMap<(ObjectId, usize), Option<(ObjectId, EntryKind)>>;

fn find_blob_entry_cached(
    odb: &impl gix_object::Find,
    root_tree: ObjectId,
    components: &[&[u8]],
    dir_cache: &mut DirCache,
    buf: &mut Vec<u8>,
    stats: &mut Statistics,
) -> Result<Option<ObjectId>> {
    let mut cur_tree = root_tree;
    let last_depth = components.len().saturating_sub(1);
    for (depth, &comp) in components.iter().enumerate() {
        let key = (cur_tree, depth);
        let found = match dir_cache.get(&key) {
            Some(&cached) => cached,
            None => {
                let matched = find_tree_entry(odb, &cur_tree, comp, buf, stats)?;
                dir_cache.insert(key, matched);
                matched
            }
        };
        let Some((oid, kind)) = found else {
            return Ok(None);
        };
        if depth == last_depth {
            return blob_at_leaf(oid, kind);
        }
        if kind != EntryKind::Tree {
            return Ok(None);
        }
        cur_tree = oid;
    }
    Ok(None)
}

/// The entry called `name` in `tree`, decoding the tree once.
fn find_tree_entry(
    odb: &impl gix_object::Find,
    tree: &ObjectId,
    name: &[u8],
    buf: &mut Vec<u8>,
    stats: &mut Statistics,
) -> Result<Option<(ObjectId, EntryKind)>> {
    let iter = odb
        .find_tree_iter(tree, buf)
        .or_raise(|| message("Could not find existing iterator over a tree"))?;
    stats.trees_decoded += 1;
    for entry_res in iter {
        let entry = entry_res.or_raise(|| message("Could not decode tree entry while blaming"))?;
        if entry.filename.as_bytes() == name {
            return Ok(Some((entry.oid.to_owned(), entry.mode.kind())));
        }
    }
    Ok(None)
}

/// The blob at the end of the path: a file is blamed, a directory is not found, and a
/// symlink or submodule cannot be blamed.
fn blob_at_leaf(oid: ObjectId, kind: EntryKind) -> Result<Option<ObjectId>> {
    match kind {
        EntryKind::Blob | EntryKind::BlobExecutable => Ok(Some(oid)),
        EntryKind::Link | EntryKind::Commit => {
            bail!(message!("Cannot blame non-blob entry kind {kind:?} at path").validation());
        }
        EntryKind::Tree => Ok(None),
    }
}

fn commit_info(
    graph: &mut Graph<'_, '_, CommitMetadata>,
    commit_id: &gix_hash::oid,
) -> Result<CommitInfo> {
    if let Some(info) = graph.get(commit_id).and_then(|meta| meta.info.as_ref()) {
        return Ok(info.clone());
    }
    let lazy = graph.lookup(commit_id)?;
    let info = CommitInfo {
        root_tree_id: lazy
            .tree_id()
            .or_raise(|| message!("Could not decode the root tree of commit {commit_id}"))?,
        commit_time: lazy.committer_timestamp()?,
        parents: lazy.iter_parents().collect::<Result<_>>()?,
    };
    graph.insert(
        commit_id.to_owned(),
        CommitMetadata {
            info: Some(info.clone()),
        },
    );
    Ok(info)
}

/// Unified line tokenizer used for both diffing and line extraction.
pub(crate) fn tokens_for_diffing(data: &[u8]) -> impl TokenSource<Token = &[u8]> {
    gix_diff::blob::sources::byte_lines(data)
}

struct InitialState {
    blamed_file_blob: Vec<u8>,
    hunks_to_blame: Vec<UnblamedHunk>,
    out: Vec<BlameEntry>,
    first_suspect: Option<ObjectId>,
    initial_entry: Option<(ObjectId, ObjectId)>,
}

#[allow(clippy::too_many_arguments)]
fn initial_state(
    odb: &impl gix_object::Find,
    start: Start<'_>,
    graph: &mut Graph<'_, '_, CommitMetadata>,
    file_path: &BStr,
    options: &Options,
    arena: &mut LineArena,
    dir_cache: &mut DirCache,
    buf: &mut Vec<u8>,
    stats: &mut Statistics,
) -> Result<InitialState> {
    let components: SmallVec<[&[u8]; 8]> = file_path.split(|&b| b == b'/').collect();
    match start {
        Start::Commit(suspect) => {
            let meta = commit_info(graph, &suspect)?;
            let blamed_file_entry_id = find_blob_entry_cached(
                odb,
                meta.root_tree_id,
                &components,
                dir_cache,
                buf,
                stats,
            )?
            .ok_or_raise(|| {
                message!(
                    "The file to blame at \"{file_path}\" wasn't found in the first commit at {suspect}"
                )
                .not_found()
            })?;
            let blamed_file_blob = odb
                .find_blob(&blamed_file_entry_id, buf)
                .or_raise(|| message("Could not find existing blob or commit"))?
                .data
                .to_vec();
            let num_lines_in_blamed =
                tokens_for_diffing(&blamed_file_blob).tokenize().count() as u32;

            if num_lines_in_blamed == 0 {
                return Ok(InitialState {
                    blamed_file_blob,
                    hunks_to_blame: Vec::new(),
                    out: Vec::new(),
                    first_suspect: None,
                    initial_entry: None,
                });
            }

            let ranges_to_blame = options
                .ranges
                .to_zero_based_exclusive_ranges(num_lines_in_blamed);
            let hunks_to_blame = ranges_to_blame
                .into_iter()
                .map(|range| UnblamedHunk::new(range, suspect))
                .collect();

            Ok(InitialState {
                blamed_file_blob,
                hunks_to_blame,
                out: Vec::new(),
                first_suspect: Some(suspect),
                initial_entry: Some((suspect, blamed_file_entry_id)),
            })
        }
        Start::Contents {
            first_suspect,
            contents,
        } => {
            let null_id = first_suspect.kind().null();
            let blamed_file_blob = contents.into_owned();
            let num_lines_in_blamed =
                tokens_for_diffing(&blamed_file_blob).tokenize().count() as u32;

            if num_lines_in_blamed == 0 {
                return Ok(InitialState {
                    blamed_file_blob,
                    hunks_to_blame: Vec::new(),
                    out: Vec::new(),
                    first_suspect: None,
                    initial_entry: None,
                });
            }

            let ranges_to_blame = options
                .ranges
                .to_zero_based_exclusive_ranges(num_lines_in_blamed);
            let hunks_to_blame: Vec<_> = ranges_to_blame
                .into_iter()
                .map(|range| UnblamedHunk::new(range, null_id))
                .collect();

            let mut out = Vec::new();
            let meta = commit_info(graph, &first_suspect)?;
            let Some(first_suspect_entry_id) =
                find_blob_entry_cached(odb, meta.root_tree_id, &components, dir_cache, buf, stats)?
            else {
                emit_all_hunks(hunks_to_blame, &mut out, null_id, None, false);
                return Ok(InitialState {
                    blamed_file_blob,
                    hunks_to_blame: Vec::new(),
                    out,
                    first_suspect: None,
                    initial_entry: None,
                });
            };

            let first_suspect_blob = odb
                .find_blob(&first_suspect_entry_id, buf)
                .or_raise(|| message("Could not find existing blob or commit"))?
                .data
                .to_vec();

            let changes = arena.diff_blobs(
                None,
                Some(first_suspect_entry_id),
                &first_suspect_blob,
                &blamed_file_blob,
                options.diff_algorithm,
                stats,
            );
            let processed =
                process_changes_linear(hunks_to_blame, &changes, null_id, first_suspect);

            let previous = Some((first_suspect, file_path.to_owned()));
            let mut remaining = Vec::new();
            for hunk in processed {
                if let Some(entry) =
                    BlameEntry::from_unblamed_hunk(&hunk, null_id, previous.clone(), false)
                {
                    out.push(entry);
                } else {
                    remaining.push(hunk);
                }
            }

            let next_suspect = remaining
                .iter()
                .any(|hunk| hunk.has_suspect(&first_suspect))
                .then_some(first_suspect);

            Ok(InitialState {
                blamed_file_blob,
                hunks_to_blame: remaining,
                out,
                first_suspect: next_suspect,
                initial_entry: next_suspect.map(|s| (s, first_suspect_entry_id)),
            })
        }
    }
}
