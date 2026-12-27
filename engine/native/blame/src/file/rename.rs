// SPDX-License-Identifier: AGPL-3.0-or-later

//! The search for the file that the blamed file was renamed from.
//!
//! Like `git blame`, it asks about one destination only: every file the commit deleted may be
//! the source, even one that resembles another added file more. A diff of the whole commit gives
//! each source away once, and has to compare every deleted file with every added one for that.

use std::convert::Infallible;
use std::ops::ControlFlow;

use gix_diff::rewrites::Tracker;
use gix_diff::tree::visit::{Action, Change};
use gix_diff::tree::{Recorder, State, Visit};
use gix_diff::Rewrites;
use gix_error::{message, ErrorExt, Result, ResultExt};
use gix_hash::{oid, ObjectId};
use gix_object::bstr::{BStr, BString};
use gix_object::FindExt;

/// Where a renamed file was before.
pub(super) struct RenameSource {
    pub path: BString,
    pub blob_id: ObjectId,
}

/// Find the file in `parent_tree` that became the new file at `path` in `tree`, if there is one
/// that `rewrites` accepts. Copies are not looked for, whatever `rewrites` says.
///
/// Nothing is found if `parent_tree` has a symlink or a submodule at `path`: to Git that is a
/// change of type, not a new file.
pub(super) fn find_rename_source(
    odb: &(impl gix_object::Find + gix_object::FindHeader),
    parent_tree: &oid,
    tree: &oid,
    path: &BStr,
    rewrites: Rewrites,
    resource_cache: &mut gix_diff::blob::Platform,
) -> Result<Option<RenameSource>> {
    let (mut parent_buf, mut buf) = (Vec::new(), Vec::new());
    let parent_tree = odb
        .find_tree_iter(parent_tree, &mut parent_buf)
        .or_raise(|| message("Could not find existing iterator over a tree"))?;
    let tree = odb
        .find_tree_iter(tree, &mut buf)
        .or_raise(|| message("Could not find existing iterator over a tree"))?;

    let mut candidates = Candidates {
        destination: path,
        tracker: Tracker::new(Rewrites {
            copies: None,
            // An empty file is no source for one with lines to blame. But it counts, as in Git,
            // when a deleted file is preferred for being the only one with the same name.
            track_empty: true,
            ..rewrites
        }),
        recorder: Recorder::default(),
    };
    gix_diff::tree(parent_tree, tree, State::default(), odb, &mut candidates)
        .map_err(ErrorExt::raise)?;

    let mut source = None;
    candidates.tracker.emit(
        |_, found| {
            // Matches are reported before everything unmatched, and there is one at most.
            source = found.map(|found| RenameSource {
                path: found.location.to_owned(),
                blob_id: found.change.oid().to_owned(),
            });
            ControlFlow::Break(())
        },
        resource_cache,
        odb,
        |_| Ok::<_, Infallible>(()),
        Default::default(),
        None,
        |_, _, err| Err(err),
    )?;
    Ok(source)
}

/// Collects what the search is about from a tree diff: all deletions, and the one destination.
struct Candidates<'a> {
    destination: &'a BStr,
    tracker: Tracker<Change>,
    /// Keeps track of the current path. It records no changes.
    recorder: Recorder,
}

impl Visit for Candidates<'_> {
    fn pop_front_tracked_path_and_set_current(&mut self) {
        self.recorder.pop_front_tracked_path_and_set_current();
    }

    fn push_back_tracked_path_component(&mut self, component: &BStr) {
        self.recorder.push_back_tracked_path_component(component);
    }

    fn push_path_component(&mut self, component: &BStr) {
        self.recorder.push_path_component(component);
    }

    fn pop_path_component(&mut self) {
        self.recorder.pop_path_component();
    }

    fn visit(&mut self, change: Change) -> Action {
        let path = self.recorder.path();
        let is_candidate = match change {
            Change::Deletion { .. } => true,
            Change::Addition { .. } => path == self.destination,
            Change::Modification { .. } => false,
        };
        if is_candidate {
            // Directories are handed back. Their files follow on their own.
            let _ = self.tracker.try_push_change(change, path);
        }
        ControlFlow::Continue(())
    }
}
