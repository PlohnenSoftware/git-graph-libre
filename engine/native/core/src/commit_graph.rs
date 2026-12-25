// SPDX-License-Identifier: AGPL-3.0-or-later

//! Git's commit-graph file, handed out only once it has been checked.
//!
//! Git keeps the parents, the date and a generation of each commit in one file,
//! `objects/info/commit-graph`, or in several below `commit-graphs/`. An entry cannot get old: a
//! commit's hash covers its parents and its dates. Only the list of commits can, so a reader starts
//! from the refs and uses the file for nothing but looking up a commit it has already reached.
//!
//! What is left is a damaged or wrongly written file. gitoxide does not compare the checksum when
//! it opens one, so [`CommitGraphFile::checked`] does, once for each state of the file on disk. A
//! file that is refused is left alone until it changes, and the caller reads the commits instead.
//!
//! Only the verdict is kept between two requests, not the opened file: that one would go on showing
//! what Git has replaced since.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

use gix::commitgraph::Graph;
use gix::revision::walk::Platform;
use gix::ObjectId;

/// Why a commit-graph file is not used.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// It could not be opened: cut off, empty, or not a commit-graph.
    Unreadable,
    /// Its checksum, a generation or a date is wrong, or it has no generations.
    FailedCheck,
    /// It said something else about a commit than the commit itself.
    Contradicted,
    /// The walk that used it ended with an error.
    WalkFailed,
}

impl Refusal {
    /// The name the operation log prints.
    pub fn as_str(self) -> &'static str {
        match self {
            Refusal::Unreadable => "unreadable",
            Refusal::FailedCheck => "failedCheck",
            Refusal::Contradicted => "contradicted",
            Refusal::WalkFailed => "walkFailed",
        }
    }
}

/// What has been done with the file so far, for the log and the tests.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    /// How often the whole file was checked.
    pub checks: u32,
    /// How many pages were walked with it.
    pub pages: u32,
    /// Why the file on disk is not used, if it was refused.
    pub refusal: Option<Refusal>,
}

/// The files as they are on disk: path, size and time of each. Empty when there is none.
pub(crate) type Stamp = Vec<(PathBuf, u64, SystemTime)>;

#[derive(Default)]
struct State {
    /// The files `usage.refusal` is about.
    judged: Option<Stamp>,
    usage: Usage,
}

#[derive(Clone, Copy)]
enum CachedVerdict {
    Unknown,
    Accepted,
    Refused,
}

/// The verdict on a repository's commit-graph file, kept as long as its handle.
#[derive(Default)]
pub(crate) struct CommitGraphFile(Mutex<State>);

impl CommitGraphFile {
    /// The file, if there is one that this repository may use and that passed its check, together
    /// with the stamp [`CommitGraphFile::refuse`] wants.
    ///
    /// There is none when `core.commitGraph` is off, in a shallow clone, and where commits are
    /// replaced: the file knows nothing of either.
    pub(crate) fn checked(&self, git: &gix::Repository) -> Option<(Graph, Stamp)> {
        let info = git.objects.store_ref().path().join("info");
        let stamp = stamp_of(&info);
        let verdict = {
            let mut state = self.state();
            if state.judged.as_ref() != Some(&stamp) {
                state.judged = None;
                state.usage.refusal = None;
                CachedVerdict::Unknown
            } else if state.usage.refusal.is_some() {
                CachedVerdict::Refused
            } else {
                CachedVerdict::Accepted
            }
        };
        if stamp.is_empty() || matches!(verdict, CachedVerdict::Refused) {
            return None;
        }
        let graph = match git.commit_graph_if_enabled() {
            Ok(graph) => graph?,
            Err(_) => {
                // Skip caching a refusal if Git was mid-replacement and the stamp already moved.
                if stamp_of(&info) == stamp {
                    self.judge(stamp, Some(Refusal::Unreadable));
                }
                return None;
            }
        };
        // Git replaced the file between the stamp and the opening: this may be the new one, which
        // nobody has checked. The next request sees it with its own stamp.
        if stamp_of(&info) != stamp {
            return None;
        }
        if matches!(verdict, CachedVerdict::Unknown) {
            let passed = graph
                .verify_integrity(|_| Ok::<_, std::convert::Infallible>(()))
                .is_ok();
            let still_current = stamp_of(&info) == stamp;
            if !self.record_check(stamp.clone(), passed, still_current) {
                return None;
            }
        }
        Some((graph, stamp))
    }

    /// gitoxide's walk over the history of `tips`, with the file if [`Self::checked`] hands it out.
    ///
    /// Every plain walk starts here: left to itself, `git.rev_walk()` opens the file unchecked, and
    /// a damaged one would drop or reorder commits without a word. Not using it at all would be safe
    /// as well, but a walk that needs no more than the parents is several times slower then.
    pub(crate) fn rev_walk<'git>(
        &self,
        git: &'git gix::Repository,
        tips: impl IntoIterator<Item = ObjectId>,
    ) -> Platform<'git, 'git> {
        let graph = self.checked(git).map(|(graph, _)| graph);
        git.rev_walk(tips)
            .use_commit_graph(graph.is_some())
            .with_commit_graph(graph)
    }

    /// Does `objects/info` on disk still match `stamp`? Callers that open a second view of the
    /// same commit-graph files after [`Self::checked`] (such as `BloomIndex`) use this to discard
    /// that view if Git replaced the files in between.
    pub(crate) fn stamp_matches(&self, git: &gix::Repository, stamp: &Stamp) -> bool {
        stamp_of(&git.objects.store_ref().path().join("info")) == *stamp
    }

    /// Record the outcome of `verify_integrity` under one lock without clobbering a concurrent
    /// page-check refusal for the same stamp or a verdict already stored for a newer file.
    /// Returns whether the caller may proceed with this graph.
    fn record_check(&self, stamp: Stamp, passed: bool, still_current: bool) -> bool {
        let mut state = self.state();
        state.usage.checks += 1;
        if !passed {
            if still_current {
                state.judged = Some(stamp);
                state.usage.refusal = Some(Refusal::FailedCheck);
            }
            return false;
        }
        if state.judged.as_ref() == Some(&stamp) && state.usage.refusal.is_some() {
            return false;
        }
        if still_current {
            state.judged = Some(stamp);
            state.usage.refusal = None;
        }
        true
    }

    /// Leave the file with this `stamp` alone until it changes.
    pub(crate) fn refuse(&self, stamp: Stamp, refusal: Refusal) {
        self.judge(stamp, Some(refusal));
    }

    /// A page was walked with the file.
    pub(crate) fn count_page(&self) {
        self.state().usage.pages += 1;
    }

    pub(crate) fn usage(&self) -> Usage {
        self.state().usage
    }

    fn judge(&self, stamp: Stamp, refusal: Option<Refusal>) {
        let mut state = self.state();
        state.judged = Some(stamp);
        state.usage.refusal = refusal;
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Every file the commit-graph may consist of. The parts of a split one are named after their
/// checksum, but a damaged part keeps its name, so all of them count.
fn stamp_of(info: &Path) -> Stamp {
    let mut files = vec![info.join("commit-graph")];
    if let Ok(entries) = std::fs::read_dir(info.join("commit-graphs")) {
        files.extend(entries.filter_map(Result::ok).map(|entry| entry.path()));
    }
    let mut stamp: Stamp = files
        .into_iter()
        .filter_map(|path| {
            let meta = std::fs::metadata(&path).ok()?;
            let time = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            Some((path, meta.len(), time))
        })
        .collect();
    stamp.sort();
    stamp
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_stamp(name: &str, len: u64) -> Stamp {
        vec![(PathBuf::from(name), len, SystemTime::UNIX_EPOCH)]
    }

    #[test]
    fn a_passing_file_check_does_not_overwrite_a_concurrent_refusal_for_the_same_stamp() {
        let file = CommitGraphFile::default();
        let stamp = fake_stamp("commit-graph", 100);
        file.refuse(stamp.clone(), Refusal::Contradicted);

        assert!(!file.record_check(stamp, true, true));
        assert_eq!(file.usage().checks, 1);
        assert_eq!(file.usage().refusal, Some(Refusal::Contradicted));
    }

    #[test]
    fn a_stale_check_does_not_overwrite_a_newer_stamps_verdict() {
        let file = CommitGraphFile::default();
        let old = fake_stamp("commit-graph", 100);
        let newer = fake_stamp("commit-graph", 200);

        assert!(file.record_check(newer.clone(), true, true));
        assert!(!file.record_check(old, false, false));
        assert_eq!(file.usage().checks, 2);
        assert_eq!(file.usage().refusal, None);
        assert_eq!(file.state().judged, Some(newer));
    }
}
