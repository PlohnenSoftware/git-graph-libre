// SPDX-License-Identifier: AGPL-3.0-or-later

//! How much has changed in one worktree, for a view that lists several of them.
//!
//! Such a view says "clean", "3 changes" or "20+ changes", so the count stops at a limit. And one
//! slow worktree must not hold up the others, so there is also a limit for the time.

use std::cell::OnceCell;
use std::collections::HashSet;
use std::path::Path;
use std::time::{Duration, Instant};

use gix::bstr::{BStr, BString, ByteSlice};
use gix::index::entry::{Flags, Stage};
use gix::index::{AccelerateLookup, State};
use gix::status::index_worktree::{self, iter::Summary};
use gix::status::plumbing::index_as_worktree::{Change, EntryStatus};
use gix::status::tree_index::TrackRenames;
use gix::status::{Item, UntrackedFiles};
use gix::worktree::IndexPersistedOrInMemory;
use serde::Serialize;

use super::{configured_pairing, track_renames, Pairing, Renames, UNREADABLE};
use crate::error::{Error, ErrorKind, Result, ResultExt};
use crate::repository::Repo;

/// How many threads compare the tracked files of one worktree. Several worktrees are read at the
/// same time, so none of them may take every core. For a few thousand files more threads aren't
/// faster anyway.
const COMPARING_THREADS: usize = 2;

/// How much has changed in one worktree.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeChangeSummary {
    /// How many changes there are, but never more than the limit.
    pub count: u32,
    /// Whether there are more changes than the limit.
    pub truncated: bool,
}

/// Count the lines `git status --porcelain --untracked-files=normal` prints in the worktree at
/// `path`, up to `limit` of them.
///
/// After `timeout` the answer is [`ErrorKind::Cancelled`], unless the timeout is zero.
///
/// The repository is opened for this one read. The cache of open ones keeps them for the whole
/// session, and a list of worktrees names folders that no view may ever open.
pub fn worktree_change_summary(
    path: &Path,
    limit: usize,
    timeout: Option<Duration>,
) -> Result<WorktreeChangeSummary> {
    let end = timeout
        .filter(|timeout| !timeout.is_zero())
        .and_then(|timeout| Instant::now().checked_add(timeout));
    let is_over = move || end.is_some_and(|end| Instant::now() >= end);

    let repo = Repo::open(path)?;
    let git = repo.borrow_uncached();
    // There are no files that could have changed, and "clean" would be a false answer.
    if git.workdir().is_none() {
        return Err(Error::unsupported("bare repository has no working tree"));
    }
    let index = git.index_or_empty().git_ctx(UNREADABLE)?;
    // It has a single entry for each folder outside the sparse checkout, and gix needs the files.
    if index.is_sparse() {
        return Err(Error::unsupported("the engine can't read a sparse index"));
    }
    // With copies, Git may see in a new file the copy of a changed one, and not a deleted one that
    // was renamed. Then there is a line for the deleted file as well.
    if configured_pairing(&git)? == Pairing::Copies {
        return Err(Error::unsupported("only Git finds copies"));
    }
    let renames = track_renames(&git, Renames::AsStatus)?;
    let mut items = git
        .status(gix::progress::Discard)
        .git_ctx(UNREADABLE)?
        .index(IndexPersistedOrInMemory::Persisted(index.clone()))
        .tree_index_track_renames(renames)
        // Said here, so that `status.showUntrackedFiles` can't hide them.
        .untracked_files(UntrackedFiles::Collapsed)
        .index_worktree_options_mut(|options| options.thread_limit = Some(COMPARING_THREADS))
        .should_interrupt(is_over)
        .into_iter(None)
        .git_ctx(UNREADABLE)?;

    let mut lines = Lines {
        folders: Folders::new(&git, &index),
        tracked: HashSet::new(),
        untracked: HashSet::new(),
        missing_file: false,
        racy_files: 0,
    };
    // Git also looks for renames in the working tree, and then has no line for the missing file. gix
    // doesn't, so the lines found here can be more than Git's, by one for each possible target.
    let targets = match renames {
        TrackRenames::Disabled => 0,
        _ => rename_targets(&index),
    };
    for item in items.by_ref() {
        // Once the time is over gix also ends the scan, with an error that doesn't say why.
        if is_over() {
            let message = "Worktree status timed out";
            return Err(Error::new(ErrorKind::Cancelled, message));
        }
        let item = item.git_ctx(UNREADABLE)?;
        if may_be_ignored(&item) {
            return Err(Error::unsupported(
                "only Git knows whether it ignores this submodule",
            ));
        }
        lines.add(&item);
        if lines.len() > limit.saturating_add(targets) {
            return Ok(lines.up_to(limit));
        }
    }
    if targets > 0 && lines.missing_file {
        return Err(Error::unsupported(
            "only Git finds renames in the working tree",
        ));
    }
    // Git calls a file of another size changed. gix runs the file's clean filter first, and when that
    // gives the content of the index, it reports nothing. It only says how many files it compared by
    // their content and found unchanged. The files that are as new as the index are among them, but
    // those are compared by Git, too.
    let same_content = items.into_outcome().is_some_and(|outcome| {
        let files = outcome.index_worktree.tracked_file_modification;
        files.entries_to_update + lines.racy_files > files.racy_clean
    });
    let config = git.config_snapshot();
    if same_content && config.plumbing().sections_by_name("filter").is_some() {
        return Err(Error::unsupported(
            "a clean filter can hide a change that Git reports",
        ));
    }
    Ok(lines.up_to(limit))
}

/// Whether the item is a submodule that Git may have no line for.
///
/// The configuration can tell Git which changes in a submodule to ignore. gix does the same, except
/// for a submodule whose folder is gone or something else now, and for one that has changed only in a
/// submodule of its own.
fn may_be_ignored(item: &Item) -> bool {
    match submodule_status(item) {
        Some(EntryStatus::Change(Change::SubmoduleModification(found))) => {
            let mut changes = found.changes.iter().flatten();
            found.checked_out_head_id == found.index_id
                && changes.all(|change| submodule_status(change).is_some())
        }
        Some(EntryStatus::Change(_)) => true,
        _ => false,
    }
}

fn submodule_status(item: &Item) -> Option<&EntryStatus<(), gix::submodule::Status>> {
    match item {
        Item::IndexWorktree(index_worktree::Item::Modification { entry, status, .. }) => {
            entry.mode.is_submodule().then_some(status)
        }
        _ => None,
    }
}

/// How many files Git may take for the new place of a missing one, or more: those that `git add -N`
/// has marked, and those with a conflict, which have up to three entries.
fn rename_targets(index: &State) -> usize {
    let entries = index.entries().iter();
    let is_target =
        |flags: Flags| flags.contains(Flags::INTENT_TO_ADD) || flags.stage() != Stage::Unconflicted;
    entries.filter(|entry| is_target(entry.flags)).count()
}

/// The lines found so far, as the paths they are about.
///
/// Git prints one line for a tracked path, however many ways it changed (`MM path`), and another
/// one for something untracked at the same path (`D  path` and `?? path` after
/// `git rm --cached`). A set of paths never shrinks, so a scan can end as soon as there are too
/// many lines: nothing it finds later takes one away.
struct Lines<'index> {
    folders: Folders<'index>,
    tracked: HashSet<BString>,
    untracked: HashSet<BString>,
    /// Whether a tracked file is gone from the working tree.
    missing_file: bool,
    /// How many changed files are as new as the index, so that only their content shows the change.
    racy_files: usize,
}

impl Lines<'_> {
    fn add(&mut self, item: &Item) {
        let path = item.location();
        if let Item::IndexWorktree(change) = item {
            match change.summary() {
                Some(Summary::Added) => {
                    self.untracked.extend(self.folders.untracked_line(path));
                    return;
                }
                Some(kind) => self.missing_file |= kind == Summary::Removed,
                // Only the file times in the index are out of date: Git prints nothing for that.
                None => return,
            }
            self.racy_files += usize::from(is_racy(change));
        }
        self.tracked.insert(path.to_owned());
    }

    fn len(&self) -> usize {
        self.tracked.len() + self.untracked.len()
    }

    fn up_to(&self, limit: usize) -> WorktreeChangeSummary {
        WorktreeChangeSummary {
            count: u32::try_from(self.len().min(limit)).unwrap_or(u32::MAX),
            truncated: self.len() > limit,
        }
    }
}

fn is_racy(change: &index_worktree::Item) -> bool {
    let index_worktree::Item::Modification { status, .. } = change else {
        return false;
    };
    matches!(
        status,
        EntryStatus::Change(Change::Modification {
            set_entry_stat_size_zero: true,
            ..
        })
    )
}

/// The folders that hold tracked files, which decide how Git lists an untracked path.
struct Folders<'index> {
    index: &'index State,
    /// Whether the folder on disk may be spelled differently (`core.ignorecase`).
    ignore_case: bool,
    /// The folders of the index in any case. It takes in the whole index, so it is made on demand.
    any_case: OnceCell<AccelerateLookup<'index>>,
}

impl<'index> Folders<'index> {
    fn new(git: &gix::Repository, index: &'index State) -> Self {
        Folders {
            index,
            ignore_case: git.config_snapshot().boolean("core.ignorecase") == Some(true),
            any_case: OnceCell::new(),
        }
    }

    /// The path on Git's line for an untracked one: the outermost folder without tracked files.
    ///
    /// gix reports that folder too, unless a repository lies somewhere in it. Then the parts come
    /// one by one, such as each linked worktree of a `.worktrees` folder that isn't ignored.
    ///
    /// There is no line for a folder in the place of a tracked file. Git only says that the file
    /// is missing.
    fn untracked_line(&self, path: &BStr) -> Option<BString> {
        let line = path
            .find_iter("/")
            .map(|end| path[..end].as_bstr())
            .find(|folder| !self.is_tracked(folder))
            .unwrap_or(path);
        let in_place_of_a_file = self.index.entry_by_path(line).is_some();
        (!in_place_of_a_file).then(|| line.to_owned())
    }

    fn is_tracked(&self, folder: &BStr) -> bool {
        let in_any_case = || {
            let folders = self
                .any_case
                .get_or_init(|| {
                    self.index
                        .prepare_icase_backing(gix::index::accelerate::Mode::Eager)
                });
            self.index.path_is_directory_icase(folder, true, folders)
        };
        self.index.path_is_directory(folder) || (self.ignore_case && in_any_case())
    }
}
