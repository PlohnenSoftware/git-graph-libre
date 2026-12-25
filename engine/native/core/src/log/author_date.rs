// SPDX-License-Identifier: AGPL-3.0-or-later

//! Author-date order with Git's commit-graph file, reading only as much history as the page
//! needs.
//!
//! The order is the one [`super::ranked`] produces: a commit is shown only after every child
//! of it, and among the commits that are ready the newest author date comes first, ties going
//! to the commit made ready first. `ranked` can only know a commit's child count after it has
//! visited the whole reachable history. The file shortcuts that count: a commit's generation
//! is always higher than the generations of its parents, so counting children from the tips
//! downwards, highest generation first, can stop as soon as everything still uncounted sits at
//! or below the generation of the commit whose count has to be final — no child of it can
//! still turn up below that line.
//!
//! The file holds no author dates, so one is read from the commit itself, and only when the
//! commit becomes ready: the page, plus the few commits waiting beside it. A commit the file
//! does not know is read from the repository and counts above every generation in the file,
//! so an outdated file still answers. Parents and committer dates of the commits the walk
//! emits are reported as [`super::PageStep`]s, so the page check in `super::read_steps`
//! compares them with the commits themselves, exactly as it does for topological order.
//!
//! Two cases take the normal traversal in `ranked` instead, without recording anything
//! against the file ([`super::FileWalkFailure::Unusable`]): a commit in the file whose
//! generation cannot bound anything (none computed, or capped), and a commit outside the
//! file that cannot be read, which `ranked` leaves out rather than reporting. A commit the
//! file holds but the repository no longer does is the file contradicting the repository, and
//! is refused as such, as the page check would refuse it.

use std::collections::{BinaryHeap, HashMap};

use gix::commitgraph::{Graph, Position};
use gix::ObjectId;

use super::ranked::Ready;
use super::{agrees, FileWalkFailure, PageStep};
use crate::commit_graph::Refusal;
use crate::repository::Shallow;

type WalkResult<T> = std::result::Result<T, FileWalkFailure>;

/// One commit the walk has reached, by index into [`Walk::nodes`].
struct Node {
    id: ObjectId,
    /// Its place in the commit-graph file, when the file knows it.
    position: Option<Position>,
    /// The generation the counting queue orders by: the file's own measure (a topological
    /// level, or a corrected commit date when the whole file has them), and above every
    /// one of them for a commit outside the file.
    generation: u64,
    /// The committer date, from the file or, for a commit outside it, from the commit once
    /// read. Only the starting commits are ever ordered by it.
    committer: i64,
    /// The author date, read when the commit becomes ready (or with the commit, for one
    /// outside the file whose parents had to be read).
    author: Option<i64>,
    /// The parents, in the order the commit lists them and with a parent listed twice kept
    /// twice, as `ranked` counts them. `None` until they are read.
    parents: Option<Vec<u32>>,
    /// How many counted children this commit is still waiting for.
    children: u32,
    /// Is this commit one of the walk's starting commits?
    tip: bool,
    /// Is it waiting in the counting queue?
    queued: bool,
    /// Have its parents been counted from it?
    counted: bool,
}

/// The author-date walk over one checked commit-graph file, as a source of [`PageStep`]s.
pub(super) struct Walk<'a> {
    git: &'a gix::Repository,
    shallow: &'a Shallow,
    graph: Graph,
    nodes: Vec<Node>,
    index_of: HashMap<ObjectId, u32>,
    /// Reached commits whose parents are not counted yet, highest generation first.
    counting: BinaryHeap<(u64, u32)>,
    ready: BinaryHeap<Ready>,
    /// When each ready commit was made ready, for the tie-break `ranked` uses.
    sequence: usize,
    finished: bool,
}

impl<'a> Walk<'a> {
    /// Start from `tips`: count children down to the lowest generation among them, so that
    /// every starting commit knows whether something still waits above it, and make the
    /// ones nothing waits for ready, sorted by committer date newest first with equal
    /// dates in the order the tips were given — the visit order `ranked` seeds its ready
    /// set from.
    pub(super) fn new(
        git: &'a gix::Repository,
        graph: Graph,
        shallow: &'a Shallow,
        tips: &[ObjectId],
    ) -> WalkResult<Self> {
        let mut walk = Self {
            git,
            shallow,
            graph,
            nodes: Vec::new(),
            index_of: HashMap::new(),
            counting: BinaryHeap::new(),
            ready: BinaryHeap::new(),
            sequence: 0,
            finished: false,
        };
        let mut starting: Vec<u32> = Vec::with_capacity(tips.len());
        for tip in tips {
            let index = walk.intern(*tip, None)?;
            if !walk.nodes[index as usize].tip {
                walk.nodes[index as usize].tip = true;
                starting.push(index);
            }
        }
        // A starting commit outside the file has to be read now: the seeding above orders
        // the starting commits by committer date, which only the commit itself knows then.
        for &index in &starting {
            if walk.nodes[index as usize].position.is_none() {
                walk.read_commit(index)?;
            }
            walk.queue_for_counting(index);
        }
        let lowest = starting
            .iter()
            .map(|&index| walk.nodes[index as usize].generation)
            .min()
            .unwrap_or(u64::MAX);
        walk.count_to_depth(lowest)?;

        let mut initial: Vec<u32> = starting
            .into_iter()
            .filter(|&index| walk.nodes[index as usize].children == 0)
            .collect();
        // Stable, so equal committer dates keep the order the tips were given in.
        initial.sort_by(|&a, &b| {
            walk.nodes[b as usize]
                .committer
                .cmp(&walk.nodes[a as usize].committer)
        });
        for index in initial {
            walk.make_ready(index)?;
        }
        Ok(walk)
    }

    /// The next commit in author-date order, as the file described it. After a failure the
    /// walk is over: the caller throws the page away either way.
    pub(super) fn next_step(&mut self) -> WalkResult<Option<PageStep>> {
        if self.finished {
            return Ok(None);
        }
        match self.step() {
            Ok(step) => Ok(step),
            Err(failure) => {
                self.finished = true;
                Err(failure)
            }
        }
    }

    fn step(&mut self) -> WalkResult<Option<PageStep>> {
        let Some(ready) = self.ready.pop() else {
            return Ok(None);
        };
        let index = ready.index();
        // A ready commit was counted before it could become ready (see `count_to_depth` in
        // the loop below), so its parents are read; count it here anyway rather than
        // trusting that, because a parent only ever counted from a counted child.
        if !self.nodes[index as usize].counted {
            self.queue_for_counting(index);
            self.count_to_depth(self.nodes[index as usize].generation)?;
        }
        for at in 0..self.parent_len(index) {
            let parent = self.parent_at(index, at);
            // The parent's count is final once everything uncounted sits at or below its
            // generation. Counting down to it counts the parent itself as well, which is
            // what lets the decrement below be the last word about it.
            self.count_to_depth(self.nodes[parent as usize].generation)?;
            let node = &mut self.nodes[parent as usize];
            if node.children == 0 {
                // This commit was counted as one of its children above, so a count of
                // zero here means the file's edges do not hold together.
                return Err(FileWalkFailure::Refused(Refusal::WalkFailed));
            }
            node.children -= 1;
            if node.children == 0 {
                self.make_ready(parent)?;
            }
        }
        Ok(Some(self.page_step(index)))
    }

    /// What the file said about a counted commit, for the page check.
    fn page_step(&self, index: u32) -> PageStep {
        let node = &self.nodes[index as usize];
        PageStep {
            id: node.id,
            parent_ids: (0..self.parent_len(index))
                .map(|at| self.nodes[self.parent_at(index, at) as usize].id)
                .collect(),
            commit_time: node.position.map(|_| node.committer),
            from_file: node.position.is_some(),
        }
    }

    /// Count children until everything still uncounted has a generation below `cutoff`:
    /// at that point the count of every commit at `cutoff` or above is final, because a
    /// child always has the higher generation. Commits outside the file sit above every
    /// generation, so they are counted first, and their own parents outside the file with
    /// them.
    fn count_to_depth(&mut self, cutoff: u64) -> WalkResult<()> {
        while let Some(&(generation, _)) = self.counting.peek() {
            if generation < cutoff {
                break;
            }
            let (_, index) = self.counting.pop().expect("peeked above");
            {
                let node = &mut self.nodes[index as usize];
                node.queued = false;
                node.counted = true;
            }
            self.read_parents(index)?;
            for at in 0..self.parent_len(index) {
                let parent = self.parent_at(index, at);
                let node = &mut self.nodes[parent as usize];
                node.children = node
                    .children
                    .checked_add(1)
                    .ok_or(FileWalkFailure::Refused(Refusal::WalkFailed))?;
                self.queue_for_counting(parent);
            }
        }
        Ok(())
    }

    fn queue_for_counting(&mut self, index: u32) {
        let node = &mut self.nodes[index as usize];
        if node.queued || node.counted {
            return;
        }
        node.queued = true;
        self.counting.push((node.generation, index));
    }

    fn make_ready(&mut self, index: u32) -> WalkResult<()> {
        let date = self.author_date(index)?;
        self.ready
            .push(Ready::by_author_date(date, self.sequence, index));
        self.sequence += 1;
        Ok(())
    }

    /// How many parents a counted commit has, and the one at `at`: read one by one so the
    /// counting loop can update other commits while it works through them.
    fn parent_len(&self, index: u32) -> usize {
        self.nodes[index as usize]
            .parents
            .as_ref()
            .expect("a counted commit has its parents read")
            .len()
    }

    fn parent_at(&self, index: u32, at: usize) -> u32 {
        self.nodes[index as usize]
            .parents
            .as_ref()
            .expect("a counted commit has its parents read")[at]
    }

    /// The index of `id`, read from the file where the file knows it. `known` is the place
    /// a file entry already named for this commit, which skips the lookup by hash.
    fn intern(&mut self, id: ObjectId, known: Option<Position>) -> WalkResult<u32> {
        if let Some(&index) = self.index_of.get(&id) {
            return Ok(index);
        }
        let position = known.or_else(|| self.graph.lookup(id));
        let (generation, committer) = match position {
            Some(position) => {
                let commit = self.graph.commit_at(position);
                let ancestry = commit
                    .ancestry_generation()
                    .map_err(|_| FileWalkFailure::Refused(Refusal::WalkFailed))?
                    .ok_or(FileWalkFailure::Unusable)?;
                // One number for the queue: whichever measure the whole file uses, a
                // parent's is always the smaller one.
                let generation = match ancestry.topological_level() {
                    Some(level) => u64::from(level.get()),
                    None => ancestry
                        .corrected_commit_date()
                        .ok_or(FileWalkFailure::Unusable)?
                        .get(),
                };
                (
                    generation,
                    i64::try_from(commit.committer_timestamp()).unwrap_or(i64::MAX),
                )
            }
            None => (u64::MAX, 0),
        };
        let index = u32::try_from(self.nodes.len())
            .map_err(|_| FileWalkFailure::Refused(Refusal::WalkFailed))?;
        self.nodes.push(Node {
            id,
            position,
            generation,
            committer,
            author: None,
            parents: None,
            children: 0,
            tip: false,
            queued: false,
            counted: false,
        });
        self.index_of.insert(id, index);
        Ok(index)
    }

    /// Read a commit's parents from the file, or from the commit itself where the file
    /// does not know it.
    fn read_parents(&mut self, index: u32) -> WalkResult<()> {
        if self.nodes[index as usize].parents.is_some() {
            return Ok(());
        }
        let Some(position) = self.nodes[index as usize].position else {
            return self.read_commit(index);
        };
        // Collected first, because interning a parent borrows the walk the file is part of.
        let positions: WalkResult<Vec<Position>> = self
            .graph
            .commit_at(position)
            .iter_parents()
            .map(|parent| parent.map_err(|_| FileWalkFailure::Refused(Refusal::WalkFailed)))
            .collect();
        let mut parents = Vec::with_capacity(positions.as_ref().map_or(0, Vec::len));
        for parent in positions? {
            let id = self.graph.id_at(parent).to_owned();
            parents.push(self.intern(id, Some(parent))?);
        }
        self.nodes[index as usize].parents = Some(parents);
        Ok(())
    }

    /// Read a commit outside the file: its parents, and its two dates with them. A commit
    /// that cannot be read here is one `ranked` leaves out, so the walk gives up to it
    /// instead of guessing.
    fn read_commit(&mut self, index: u32) -> WalkResult<()> {
        if self.nodes[index as usize].parents.is_some() {
            return Ok(());
        }
        let id = self.nodes[index as usize].id;
        let Ok(commit) = self.git.find_commit(id) else {
            return Err(FileWalkFailure::Unusable);
        };
        let committer = commit
            .committer()
            .ok()
            .and_then(|signature| signature.time().ok())
            .map_or(0, |time| time.seconds);
        let author = commit
            .author()
            .ok()
            .and_then(|signature| signature.time().ok())
            .map_or(0, |time| time.seconds);
        let parent_ids = self.shallow.parents(&commit);
        {
            let node = &mut self.nodes[index as usize];
            node.committer = committer;
            node.author = Some(author);
        }
        let mut parents = Vec::with_capacity(parent_ids.len());
        for parent in parent_ids {
            parents.push(self.intern(parent, None)?);
        }
        self.nodes[index as usize].parents = Some(parents);
        Ok(())
    }

    /// A commit's author date, read from the commit itself: the file has none. For a
    /// commit in the file this is the first time the walk opens it, so its entry is compared
    /// here already, not only once it is on the page: a wrong committer date changes the order
    /// of the starting commits, and with it which of them the page ends before.
    fn author_date(&mut self, index: u32) -> WalkResult<i64> {
        if let Some(author) = self.nodes[index as usize].author {
            return Ok(author);
        }
        if self.nodes[index as usize].position.is_none() {
            self.read_commit(index)?;
            return Ok(self.nodes[index as usize]
                .author
                .expect("read with the commit"));
        }
        let id = self.nodes[index as usize].id;
        let Ok(commit) = self.git.find_commit(id) else {
            return Err(FileWalkFailure::Refused(Refusal::Contradicted));
        };
        if !agrees(&self.page_step(index), &commit) {
            return Err(FileWalkFailure::Refused(Refusal::Contradicted));
        }
        let author = commit
            .author()
            .ok()
            .and_then(|signature| signature.time().ok())
            .map_or(0, |time| time.seconds);
        self.nodes[index as usize].author = Some(author);
        Ok(author)
    }
}
