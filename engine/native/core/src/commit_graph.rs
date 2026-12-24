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
        let known = {
            let mut state = self.state();
            if state.judged.as_ref() != Some(&stamp) {
                state.judged = None;
                state.usage.refusal = None;
            }
            state.judged.is_some()
        };
        if stamp.is_empty() || (known && self.usage().refusal.is_some()) {
            return None;
        }
        let graph = match git.commit_graph_if_enabled() {
            Ok(graph) => graph?,
            Err(_) => {
                self.judge(stamp, Some(Refusal::Unreadable));
                return None;
            }
        };
        // Git replaced the file between the stamp and the opening: this may be the new one, which
        // nobody has checked. The next request sees it with its own stamp.
        if stamp_of(&info) != stamp {
            return None;
        }
        if !known {
            let passed = graph
                .verify_integrity(|_| Ok::<_, std::convert::Infallible>(()))
                .is_ok();
            self.state().usage.checks += 1;
            self.judge(stamp.clone(), (!passed).then_some(Refusal::FailedCheck));
            if !passed {
                return None;
            }
        }
        Some((graph, stamp))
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
