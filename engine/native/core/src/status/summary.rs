// SPDX-License-Identifier: AGPL-3.0-or-later

//! How much has changed in one worktree, for a view that lists several of them.
//!
//! Such a view says "clean", "3 changes" or "20+ changes", so the count stops at a limit.

use std::collections::HashSet;
use std::path::Path;

use gix::bstr::BString;
use gix::status::index_worktree::iter::Summary;
use gix::status::{Item, UntrackedFiles};
use serde::Serialize;

use super::{track_renames, Renames, UNREADABLE};
use crate::error::{Error, Result, ResultExt};
use crate::repository::Repo;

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
/// The repository is opened for this one read. The cache of open ones keeps them for the whole
/// session, and a list of worktrees names folders that no view may ever open.
pub fn worktree_change_summary(path: &Path, limit: usize) -> Result<WorktreeChangeSummary> {
    let repo = Repo::open(path)?;
    let git = repo.borrow_uncached();
    // There are no files that could have changed, and "clean" would be a false answer.
    if git.workdir().is_none() {
        return Err(Error::unsupported("bare repository has no working tree"));
    }
    let items = git
        .status(gix::progress::Discard)
        .git_ctx(UNREADABLE)?
        .tree_index_track_renames(track_renames(&git, Renames::AsStatus)?)
        // Said here, so that `status.showUntrackedFiles` can't hide them.
        .untracked_files(UntrackedFiles::Collapsed)
        .into_iter(None)
        .git_ctx(UNREADABLE)?;

    let mut lines = Lines::default();
    for item in items {
        lines.add(&item.git_ctx(UNREADABLE)?);
        if lines.len() > limit {
            break;
        }
    }
    Ok(WorktreeChangeSummary {
        count: u32::try_from(lines.len().min(limit)).unwrap_or(u32::MAX),
        truncated: lines.len() > limit,
    })
}

/// The lines found so far, as the paths they are about.
///
/// Git prints one line for a tracked path, however many ways it changed (`MM path`), and another
/// one for something untracked at the same path (`D  path` and `?? path` after
/// `git rm --cached`). A set of paths never shrinks, so a scan can end as soon as there are too
/// many lines: nothing it finds later takes one away.
#[derive(Default)]
struct Lines {
    tracked: HashSet<BString>,
    untracked: HashSet<BString>,
}

impl Lines {
    fn add(&mut self, item: &Item) {
        let lines = match item {
            Item::TreeIndex(_) => &mut self.tracked,
            Item::IndexWorktree(change) => match change.summary() {
                Some(Summary::Added) => &mut self.untracked,
                Some(_) => &mut self.tracked,
                // Only the file times in the index are out of date: Git prints nothing for that.
                None => return,
            },
        };
        lines.insert(item.location().to_owned());
    }

    fn len(&self) -> usize {
        self.tracked.len() + self.untracked.len()
    }
}
