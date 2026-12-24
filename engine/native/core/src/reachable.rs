// SPDX-License-Identifier: AGPL-3.0-or-later

//! Which of a set of commits another commit can reach, in one walk for all of them.
//!
//! The walk goes from the newest commit to the oldest, and ends as soon as every wanted commit has
//! been found. One that cannot be reached would make it read the whole history. Where Git keeps a
//! commit-graph file, the walk leaves a line of history once it is below every commit still
//! wanted: a commit's generation is always higher than that of each of its ancestors.

use std::collections::{BinaryHeap, HashMap, HashSet};

use gix::commitgraph::Generation;
use gix::ObjectId;

use crate::error::{Result, ResultExt};
use crate::repository::Shallow;

struct Node {
    time: i64,
    generation: Generation,
    parents: Vec<ObjectId>,
}

struct Reader<'repo> {
    git: &'repo gix::Repository,
    graph: Option<gix::commitgraph::Graph>,
    shallow: Shallow,
}

impl Reader<'_> {
    fn read(&self, id: ObjectId) -> Result<Node> {
        if let Some(commit) = self.graph.as_ref().and_then(|graph| graph.commit_by_id(id)) {
            let graph = self.graph.as_ref().expect("the commit came from it");
            let mut parents = Vec::new();
            for parent in commit.iter_parents() {
                let position = parent.git_ctx("Could not read the commit-graph")?;
                parents.push(graph.id_at(position).to_owned());
            }
            return Ok(Node {
                time: i64::try_from(commit.committer_timestamp()).unwrap_or(i64::MAX),
                generation: commit.generation(),
                parents,
            });
        }
        let commit = self
            .git
            .find_commit(id)
            .git_ctx("Could not read a commit")?;
        Ok(Node {
            time: commit.time().git_ctx("Could not read a commit")?.seconds,
            generation: Generation::INFINITY,
            parents: self.shallow.parents(&commit),
        })
    }
}

/// The commit-graph, but not in a shallow repository: the file knows nothing of the boundary, so
/// it would lead past it.
fn usable_graph(git: &gix::Repository, shallow: &Shallow) -> Option<gix::commitgraph::Graph> {
    if !shallow.is_empty() {
        return None;
    }
    git.commit_graph_if_enabled().ok().flatten()
}

/// The commits of `wanted` that `from` can reach, itself included.
pub fn reachable_from(
    git: &gix::Repository,
    from: ObjectId,
    wanted: &HashSet<ObjectId>,
) -> Result<HashSet<ObjectId>> {
    let shallow = Shallow::of(git);
    let graph = usable_graph(git, &shallow);
    let reader = Reader {
        git,
        graph,
        shallow,
    };

    let mut pending: HashMap<ObjectId, Generation> = HashMap::with_capacity(wanted.len());
    for id in wanted {
        pending.insert(*id, reader.read(*id)?.generation);
    }
    let mut lowest = lowest_generation(&pending);
    let mut found = HashSet::new();
    let mut seen = HashSet::from([from]);
    let first = reader.read(from)?;
    let mut queue = BinaryHeap::from([(first.time, from)]);
    let mut nodes = HashMap::from([(from, first)]);

    while let Some((_, id)) = queue.pop() {
        if pending.remove(&id).is_some() {
            found.insert(id);
            if pending.is_empty() {
                break;
            }
            lowest = lowest_generation(&pending);
        }
        let Some(node) = nodes.remove(&id) else {
            continue;
        };
        // A commit in the file has all its ancestors in it, so it cannot reach a wanted commit
        // outside the file, which counts as higher than every generation. A wanted commit whose
        // generation was never computed is lower than all, so nothing is left out.
        if node.generation.is_reliable() && node.generation <= lowest {
            continue;
        }
        for parent in node.parents {
            if seen.insert(parent) {
                let next = reader.read(parent)?;
                queue.push((next.time, parent));
                nodes.insert(parent, next);
            }
        }
    }
    Ok(found)
}

fn lowest_generation(pending: &HashMap<ObjectId, Generation>) -> Generation {
    pending
        .values()
        .copied()
        .min()
        .unwrap_or(Generation::INFINITY)
}
