// SPDX-License-Identifier: AGPL-3.0-or-later

//! Which of a set of commits another commit can reach, in one walk for all of them.
//!
//! The walk goes from the newest commit to the oldest, and ends as soon as every wanted commit has
//! been found. One that cannot be reached would make it read the whole history. Where Git keeps a
//! commit-graph file, the walk leaves a line of history once it is below every commit still
//! wanted: a commit's generation is always higher than that of each of its ancestors.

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
