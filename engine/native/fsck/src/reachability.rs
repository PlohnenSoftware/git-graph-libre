// SPDX-License-Identifier: AGPL-3.0-or-later

use std::sync::atomic::{AtomicBool, Ordering};

use gix_error::{Result, ResultExt, bail, cancelled, message};
use gix_hash::ObjectId;
use gix_hashtable::HashSet;
use gix_object::{FindExt, FindHeader, Kind};

/// Tracks commit reachability across an object database and discovers unreachable commits.
///
/// Like [`Connectivity`](crate::Connectivity), this operates directly on plumbing object-store
/// traits ([`FindExt`] and [`FindHeader`]) with a reusable read buffer and
/// [`gix_hashtable::HashSet`], without depending on high-level repository APIs.
pub struct CommitReachability<T> {
    db: T,
    shallow: HashSet,
    seen: HashSet,
    buf: Vec<u8>,
}

impl<T> CommitReachability<T> {
    /// Instantiate a commit reachability tracker with no shallow boundary.
    pub fn new(db: T) -> Self {
        Self {
            db,
            shallow: HashSet::default(),
            seen: HashSet::default(),
            buf: Vec::new(),
        }
    }

    /// Instantiate a commit reachability tracker that stops parent expansion at commits in
    /// `shallow`.
    pub fn with_shallow(db: T, shallow: impl IntoIterator<Item = ObjectId>) -> Self {
        Self {
            db,
            shallow: shallow.into_iter().collect(),
            seen: HashSet::default(),
            buf: Vec::new(),
        }
    }

    /// Return `true` if `oid` was visited by an earlier [`Self::mark_reachable`] call.
    #[must_use]
    pub fn is_reached(&self, oid: &ObjectId) -> bool {
        self.seen.contains(oid)
    }
}

impl<T> CommitReachability<T>
where
    T: FindExt,
{
    /// Walk commit ancestry starting from `roots`, recording every newly reached commit ID and
    /// passing each one to `on_reached`.
    ///
    /// Commits already visited by this instance are skipped silently. Expansion stops at commits
    /// in the configured shallow boundary and at missing or non-commit objects, while storage or
    /// lookup errors are propagated. Setting `should_interrupt` stops the walk with a cancelled
    /// error.
    pub fn mark_reachable(
        &mut self,
        roots: impl IntoIterator<Item = ObjectId>,
        should_interrupt: &AtomicBool,
        mut on_reached: impl FnMut(&ObjectId),
    ) -> Result {
        let mut stack: Vec<ObjectId> = roots.into_iter().collect();
        while let Some(id) = stack.pop() {
            check_interrupt(should_interrupt)?;
            if self.seen.contains(&id) {
                continue;
            }
            if self.shallow.contains(&id) {
                self.seen.insert(id);
                on_reached(&id);
                continue;
            }
            let Some(object) = self.db.try_find(&id, &mut self.buf)? else {
                self.seen.insert(id);
                continue;
            };
            self.seen.insert(id);
            if let Some(commit) = object.try_into_commit_iter() {
                on_reached(&id);
                stack.extend(commit.parent_ids());
            }
        }
        Ok(())
    }
}

impl<T> CommitReachability<T>
where
    T: FindHeader,
{
    /// Scan `all_objects` and pass each commit ID not yet marked reachable to `on_unreachable`,
    /// deduplicating IDs that appear more than once in `all_objects` (for example across multiple
    /// pack files).
    ///
    /// Only object headers are inspected so non-commit objects are neither inflated nor stored in
    /// memory. Setting `should_interrupt` stops the scan with a cancelled error.
    pub fn unreachable_commits<I, E>(
        &self,
        all_objects: I,
        should_interrupt: &AtomicBool,
        mut on_unreachable: impl FnMut(&ObjectId),
    ) -> Result
    where
        I: IntoIterator<Item = std::result::Result<ObjectId, E>>,
        E: std::error::Error + Send + Sync + 'static,
    {
        // Only unseen commits are remembered: a repository holds far more trees and blobs, and
        // checking membership before `try_header` also skips duplicate commit reads across packs.
        let mut unseen_commits = HashSet::default();
        for id in all_objects {
            check_interrupt(should_interrupt)?;
            let id = id.or_raise(|| message("Could not list objects"))?;
            if self.seen.contains(&id) || unseen_commits.contains(&id) {
                continue;
            }
            if let Some(header) = self.db.try_header(&id)?
                && header.kind == Kind::Commit
            {
                unseen_commits.insert(id);
                on_unreachable(&id);
            }
        }
        Ok(())
    }
}

fn check_interrupt(should_interrupt: &AtomicBool) -> Result {
    if should_interrupt.load(Ordering::Relaxed) {
        bail!(cancelled("Interrupted"));
    }
    Ok(())
}
