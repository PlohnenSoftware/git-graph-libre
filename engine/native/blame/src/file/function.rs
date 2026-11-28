// SPDX-License-Identifier: AGPL-3.0-or-later AND (MIT OR Apache-2.0)
// Derived from `gix-blame/src/file/function.rs` (gitoxide 55b8042, MIT OR Apache-2.0).
// Modified for Git Graph Libre (`AGPL-3.0-or-later`): persistent `LineArena` diffing,
// changed-path Bloom filter skip (`file_with_bloom`), per-commit hunk bucketing,
// intermediate directory tree caching, `previous`/`boundary` tracking, and bounded
// `resource_cache` cleanup.

use std::collections::hash_map::Entry as MapEntry;
use std::collections::{HashMap, HashSet};
use std::num::NonZeroU32;

use gix_diff::blob::TokenSource;
use gix_error::{bail, message, ErrorExt, OptionExt, Result, ResultExt};
use gix_hash::ObjectId;
use gix_object::bstr::{BStr, BString, ByteSlice};
use gix_object::tree::EntryKind;
use gix_object::FindExt;
use gix_revision::{Graph, PriorityQueue};
use smallvec::SmallVec;

use super::arena::LineArena;
use super::{process_changes_linear, UnblamedHunk};
use crate::bloom::{BloomIndex, BloomPathKeys};
use crate::types::{BlamePathEntry, Start};
use crate::{BlameEntry, Options, Outcome, Statistics};

/// Periodic reset cadence for `resource_cache` so long histories do not accumulate unbounded memory.
const RESOURCE_CACHE_CLEAR_INTERVAL: usize = 256;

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
    let (mut buf, mut buf2, mut buf3) = (Vec::new(), Vec::new(), Vec::new());
    let mut arena = LineArena::new();

    let mut cached_path: BString = file_path.to_owned();
    let mut dir_cache: DirCache = HashMap::new();
    let mut bloom_keys = bloom.map(|_| BloomPathKeys::from_path(cached_path.as_ref()));

    let InitialState {
        blamed_file_blob,
        hunks_to_blame,
        mut out,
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
        out.sort_by_key(|entry| entry.start_in_blamed_file);
        return Ok(Outcome {
            entries: coalesce_blame_entries(out),
            blob: blamed_file_blob,
            statistics: stats,
            blame_path: None,
        });
    }

    let mut by_commit: HashMap<ObjectId, Vec<UnblamedHunk>> = HashMap::new();
    let mut multi_hunks: Vec<UnblamedHunk> = Vec::new();
    for hunk in hunks_to_blame {
        store_hunk(hunk, &mut by_commit, &mut multi_hunks);
    }

    let mut queue = PriorityQueue::new();
    let mut in_queue: HashSet<ObjectId> = HashSet::new();
    if let Some(first_suspect) = first_suspect {
        let info = commit_info(graph, &first_suspect)?;
        queue.insert(info.commit_time, first_suspect);
        in_queue.insert(first_suspect);
    }

    let mut diff_state = gix_diff::tree::State::default();
    // (commit_id, path, blob_oid) carried across adjacent linear steps.
    let mut previous_entry: Option<(ObjectId, BString, ObjectId)> =
        initial_entry.map(|(cid, blob_id)| (cid, file_path.to_owned(), blob_id));
    let mut blame_path = options.debug_track_path.then(Vec::new);
    let mut diffs_since_clear = 0usize;

    'outer: while let Some(suspect) = queue.pop_value() {
        in_queue.remove(&suspect);
        stats.commits_traversed += 1;
        if by_commit.is_empty() && multi_hunks.is_empty() {
            break;
        }

        let (mut suspect_hunks, pulled_multi) =
            take_suspect_hunks(&suspect, &mut by_commit, &mut multi_hunks);
        if suspect_hunks.is_empty() {
            continue 'outer;
        }

        let current_file_path = suspect_hunks[0]
            .source_file_name
            .clone()
            .unwrap_or_else(|| file_path.to_owned());

        if current_file_path != cached_path {
            cached_path = current_file_path.clone();
            dir_cache.clear();
            previous_entry = None;
            if bloom.is_some() {
                bloom_keys = Some(BloomPathKeys::from_path(cached_path.as_ref()));
            }
        }

        let meta = commit_info(graph, &suspect)?;

        if let Some(since) = options.since {
            if meta.commit_time < since.seconds {
                emit_all_hunks(suspect_hunks, &mut out, suspect, None, true);
                if by_commit.is_empty() && multi_hunks.is_empty() {
                    break 'outer;
                }
                continue 'outer;
            }
        }

        if meta.parents.is_empty() {
            let mut deferred = Vec::new();
            for hunk in suspect_hunks {
                if hunk.suspects.len() == 1 || queue.is_empty() {
                    if let Some(entry) = BlameEntry::from_unblamed_hunk(&hunk, suspect, None, true)
                    {
                        out.push(entry);
                    }
                } else {
                    deferred.push(hunk);
                }
            }
            if !deferred.is_empty() {
                for hunk in deferred {
                    store_hunk(hunk, &mut by_commit, &mut multi_hunks);
                }
                if in_queue.insert(suspect) {
                    queue.insert(i64::MIN, suspect);
                }
            } else {
                if let Some(ref mut bp) = blame_path {
                    let blob_id = previous_entry
                        .take()
                        .filter(|(id, p, _)| *id == suspect && *p == current_file_path)
                        .map(|(_, _, oid)| oid)
                        .unwrap_or_else(|| suspect.kind().null());
                    bp.push(BlamePathEntry {
                        source_file_path: current_file_path.clone(),
                        previous_source_file_path: None,
                        commit_id: suspect,
                        blob_id,
                        previous_blob_id: suspect.kind().null(),
                        parent_index: 0,
                    });
                }
                if by_commit.is_empty() && multi_hunks.is_empty() {
                    break 'outer;
                }
            }
            continue 'outer;
        }

        let cached_entry = previous_entry
            .take()
            .filter(|(id, p, _)| *id == suspect && *p == current_file_path)
            .map(|(_, _, oid)| oid);

        // Changed-path Bloom filter fast-path against first parent (`parents[0]`):
        // when the commit-graph proves `current_file_path` did not change vs first parent,
        // pass all blame to `parents[0]` without decoding either tree.
        if let (Some(bloom_idx), Some(ref keys)) = (bloom, &bloom_keys) {
            if !bloom_idx.maybe_changed(&suspect, keys) {
                let first_parent = meta.parents[0];
                let pmeta = commit_info(graph, &first_parent)?;
                stats.bloom_skips += 1;
                if let Some(oid) = cached_entry {
                    previous_entry = Some((first_parent, current_file_path, oid));
                }
                pass_hunks_to_parent(
                    suspect,
                    first_parent,
                    suspect_hunks,
                    pulled_multi,
                    &mut by_commit,
                    &mut multi_hunks,
                );
                if in_queue.insert(first_parent) {
                    queue.insert(pmeta.commit_time, first_parent);
                }
                continue 'outer;
            }
        }

        let components: SmallVec<[&[u8]; 8]> = current_file_path.split(|&b| b == b'/').collect();
        let entry = match cached_entry {
            Some(oid) => Some(oid),
            None => find_blob_entry_cached(
                &odb,
                meta.root_tree_id,
                &components,
                &mut dir_cache,
                &mut buf,
                &mut stats,
            )?,
        };
        let Some(entry_id) = entry else {
            for hunk in suspect_hunks {
                store_hunk(hunk, &mut by_commit, &mut multi_hunks);
            }
            continue 'outer;
        };

        // Loop 1: check each parent for an identical blob OID (passes blame without diffing).
        let mut parent_info: SmallVec<[ParentInfo; 2]> = SmallVec::new();
        for (pid, &parent_id) in meta.parents.iter().enumerate() {
            let pmeta = commit_info(graph, &parent_id)?;
            let parent_entry = if pmeta.root_tree_id == meta.root_tree_id {
                Some(entry_id)
            } else {
                find_blob_entry_cached(
                    &odb,
                    pmeta.root_tree_id,
                    &components,
                    &mut dir_cache,
                    &mut buf,
                    &mut stats,
                )?
            };
            if let Some(pe_id) = parent_entry {
                if pid == 0 {
                    previous_entry = Some((parent_id, current_file_path.clone(), pe_id));
                }
                if entry_id == pe_id {
                    if pid == 0 && bloom.is_some() {
                        stats.bloom_false_positives += 1;
                    }
                    if pid > 0 {
                        previous_entry = Some((parent_id, current_file_path.clone(), pe_id));
                    }
                    pass_hunks_to_parent(
                        suspect,
                        parent_id,
                        suspect_hunks,
                        pulled_multi,
                        &mut by_commit,
                        &mut multi_hunks,
                    );
                    if in_queue.insert(parent_id) {
                        queue.insert(pmeta.commit_time, parent_id);
                    }
                    continue 'outer;
                }
            }
            parent_info.push(ParentInfo {
                id: parent_id,
                commit_time: pmeta.commit_time,
                tree_id: pmeta.root_tree_id,
                entry: parent_entry,
            });
        }

        // Loop 2: `suspect` changed (or added/renamed) `current_file_path` relative to every parent.
        let more_than_one_parent = parent_info.len() > 1;
        let mut first_previous_origin: Option<(ObjectId, BString)> = None;

        for (index, parent) in parent_info.into_iter().enumerate() {
            let ParentInfo {
                id: parent_id,
                commit_time: parent_commit_time,
                tree_id: parent_tree_id,
                entry: parent_entry,
            } = parent;
            if in_queue.insert(parent_id) {
                queue.insert(parent_commit_time, parent_id);
            }

            let modification = match parent_entry {
                Some(previous_id) => Some(TreeDiffChange::Modification {
                    previous_id,
                    id: entry_id,
                }),
                None => {
                    if let Some(rewrites) = options.rewrites {
                        let parent_tree_iter = odb
                            .find_tree_iter(&parent_tree_id, &mut buf2)
                            .or_raise(|| message("Could not find existing iterator over a tree"))?;
                        stats.trees_decoded += 1;
                        let tree_iter = odb
                            .find_tree_iter(&meta.root_tree_id, &mut buf3)
                            .or_raise(|| message("Could not find existing iterator over a tree"))?;
                        stats.trees_decoded += 1;
                        tree_diff_with_rewrites_at_file_path(
                            &odb,
                            current_file_path.as_ref(),
                            &mut stats,
                            &mut diff_state,
                            resource_cache,
                            parent_tree_iter,
                            tree_iter,
                            rewrites,
                        )?
                        .or(Some(TreeDiffChange::Addition { id: entry_id }))
                    } else {
                        Some(TreeDiffChange::Addition { id: entry_id })
                    }
                }
            };

            let Some(modification) = modification else {
                if more_than_one_parent {
                    for hunk in &mut suspect_hunks {
                        hunk.clone_blame(suspect, parent_id);
                    }
                } else {
                    for hunk in &mut suspect_hunks {
                        hunk.pass_blame(suspect, parent_id);
                    }
                }
                continue;
            };

            match modification {
                TreeDiffChange::Addition { id } => {
                    if !more_than_one_parent {
                        emit_all_hunks(suspect_hunks, &mut out, suspect, None, false);
                        if let Some(ref mut bp) = blame_path {
                            bp.push(BlamePathEntry {
                                source_file_path: current_file_path.clone(),
                                previous_source_file_path: None,
                                commit_id: suspect,
                                blob_id: id,
                                previous_blob_id: suspect.kind().null(),
                                parent_index: index,
                            });
                        }
                        if by_commit.is_empty() && multi_hunks.is_empty() {
                            break 'outer;
                        }
                        continue 'outer;
                    }
                }
                TreeDiffChange::Deletion => {
                    unreachable!("file_path was verified present in suspect^{{tree}}")
                }
                TreeDiffChange::Modification { previous_id, id } => {
                    if first_previous_origin.is_none() {
                        first_previous_origin = Some((parent_id, current_file_path.clone()));
                    }
                    let changes = blob_changes(
                        &odb,
                        resource_cache,
                        &mut arena,
                        id,
                        previous_id,
                        current_file_path.as_ref(),
                        current_file_path.as_ref(),
                        options.diff_algorithm,
                        &mut stats,
                    )?;
                    diffs_since_clear += 1;
                    if diffs_since_clear >= RESOURCE_CACHE_CLEAR_INTERVAL {
                        resource_cache.clear_resource_cache_keep_allocation();
                        diffs_since_clear = 0;
                    }
                    suspect_hunks =
                        process_changes_linear(suspect_hunks, &changes, suspect, parent_id);
                    if let Some(ref mut bp) = blame_path {
                        if suspect_hunks.iter().any(|h| h.has_suspect(&parent_id)) {
                            bp.push(BlamePathEntry {
                                source_file_path: current_file_path.clone(),
                                previous_source_file_path: Some(current_file_path.clone()),
                                commit_id: suspect,
                                blob_id: id,
                                previous_blob_id: previous_id,
                                parent_index: index,
                            });
                        }
                    }
                }
                TreeDiffChange::Rewrite {
                    source_location,
                    source_id,
                    id,
                } => {
                    if first_previous_origin.is_none() {
                        first_previous_origin = Some((parent_id, source_location.clone()));
                    }
                    let changes = blob_changes(
                        &odb,
                        resource_cache,
                        &mut arena,
                        id,
                        source_id,
                        current_file_path.as_ref(),
                        source_location.as_ref(),
                        options.diff_algorithm,
                        &mut stats,
                    )?;
                    diffs_since_clear += 1;
                    if diffs_since_clear >= RESOURCE_CACHE_CLEAR_INTERVAL {
                        resource_cache.clear_resource_cache_keep_allocation();
                        diffs_since_clear = 0;
                    }
                    suspect_hunks =
                        process_changes_linear(suspect_hunks, &changes, suspect, parent_id);

                    let mut passed = false;
                    for hunk in &mut suspect_hunks {
                        if hunk.has_suspect(&parent_id) {
                            hunk.source_file_name = Some(source_location.clone());
                            passed = true;
                        }
                    }
                    if passed {
                        if let Some(ref mut bp) = blame_path {
                            bp.push(BlamePathEntry {
                                source_file_path: current_file_path.clone(),
                                previous_source_file_path: Some(source_location.clone()),
                                commit_id: suspect,
                                blob_id: id,
                                previous_blob_id: source_id,
                                parent_index: index,
                            });
                        }
                    }
                }
            }
        }

        // Hunks that still only have `suspect` were introduced by `suspect` itself.
        for mut hunk in suspect_hunks {
            if hunk.suspects.len() == 1 {
                if let Some(entry) = BlameEntry::from_unblamed_hunk(
                    &hunk,
                    suspect,
                    first_previous_origin.clone(),
                    false,
                ) {
                    out.push(entry);
                    continue;
                }
            }
            hunk.remove_blame(suspect);
            if !hunk.suspects.is_empty() {
                store_hunk(hunk, &mut by_commit, &mut multi_hunks);
            }
        }
    }

    debug_assert!(
        by_commit.is_empty() && multi_hunks.is_empty(),
        "blame must attribute every requested hunk"
    );

    out.sort_by_key(|entry| entry.start_in_blamed_file);
    Ok(Outcome {
        entries: coalesce_blame_entries(out),
        blob: blamed_file_blob,
        statistics: stats,
        blame_path,
    })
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
    previous: Option<(ObjectId, BString)>,
    boundary: bool,
) {
    for hunk in hunks {
        if let Some(entry) =
            BlameEntry::from_unblamed_hunk(&hunk, suspect, previous.clone(), boundary)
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
        resource_cache,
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
