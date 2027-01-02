// SPDX-License-Identifier: AGPL-3.0-or-later

//! The commits that branches, tags and remotes do not lead to: the ones only a reflog or another
//! ref still names, and the ones nothing names at all.
//!
//! Repository-level root collection (refs, worktrees, reflogs, shallow boundaries) and Git Graph
//! Libre's ref classification live here; commit reachability and object-database scanning delegate
//! to [`ggl_fsck::CommitReachability`].

use std::collections::{HashMap, HashSet};
use std::sync::atomic::AtomicBool;

use ggl_fsck::CommitReachability;
use gix::object::Kind;
use gix::ObjectId;

use crate::error::{Error, Result};
use crate::repository::{refresh_objects, Shallow};

/// Namespaces whose refs a graph always draws, besides those of the configured remotes.
const SHOWN: [&str; 2] = ["refs/heads/", "refs/tags/"];
/// Git's own bookkeeping, which no graph draws: notes, background fetches and replacement objects.
const BOOKKEEPING: [&str; 3] = ["refs/notes/", "refs/prefetch/", "refs/replace/"];
const REMOTE_REFS: &[u8] = b"refs/remotes/";
/// The newest stash. It is not "other" either: stashes have rows of their own.
const STASH_REF: &str = "refs/stash";

fn search_failed(error: impl std::fmt::Display) -> Error {
    Error::unsupported(format!("Could not search for hidden commits: {error}"))
}

fn kind_of(git: &gix::Repository, id: ObjectId) -> Option<Kind> {
    git.find_header(id).ok().map(|header| header.kind())
}

/// The commit `id` stands for: itself, or what an annotated tag points at.
fn commit_of(git: &gix::Repository, id: ObjectId) -> Option<ObjectId> {
    match kind_of(git, id)? {
        Kind::Commit => Some(id),
        Kind::Tag => {
            let target = git.find_object(id).ok()?.peel_tags_to_end().ok()?;
            (target.kind == Kind::Commit).then_some(target.id)
        }
        _ => None,
    }
}

/// The other worktrees of this repository, the main one included. Their `HEAD`s, their private
/// refs and the reflogs of both are not visible from here.
fn other_worktrees(git: &gix::Repository) -> Vec<gix::Repository> {
    let mut others = Vec::new();
    if let Ok(main) = git.main_repo() {
        others.push(main);
    }
    if let Ok(worktrees) = git.worktrees() {
        for proxy in worktrees {
            if let Ok(repo) = proxy.into_repo_with_possibly_inaccessible_worktree() {
                others.push(repo);
            }
        }
    }
    others.retain(|other| other.git_dir() != git.git_dir());
    others
}

fn is_below(namespaces: &[&str], name: &[u8]) -> bool {
    namespaces
        .iter()
        .any(|prefix| name.starts_with(prefix.as_bytes()))
}

fn is_private_to_a_worktree(reference: &gix::Reference<'_>) -> bool {
    reference
        .name()
        .category()
        .is_some_and(|category| category.is_worktree_private())
}

/// Every ref whose name `keep` accepts, with the commit it leads to.
fn commit_refs(
    git: &gix::Repository,
    keep: impl Fn(&[u8]) -> bool,
) -> Result<Vec<(String, ObjectId)>> {
    let platform = git.references().map_err(search_failed)?;
    let mut found = Vec::new();
    for mut reference in platform
        .all()
        .map_err(search_failed)?
        .filter_map(std::result::Result::ok)
    {
        let name = reference.name().as_bstr();
        if !keep(name) {
            continue;
        }
        let name = name.to_string();
        // A ref may name a tree or a blob, which no history starts from.
        if let Ok(id) = reference.peel_to_id() {
            let id = id.detach();
            if kind_of(git, id) == Some(Kind::Commit) {
                found.push((name, id));
            }
        }
    }
    Ok(found)
}

/// The configured remotes. They decide which refs under `refs/remotes/` are remote-tracking refs:
/// one that belongs to none of them is an "other" ref, as `git svn` leaves them.
pub struct Remotes(Vec<Vec<u8>>);

impl Remotes {
    /// The remotes `git remote` lists. An empty section names none.
    #[must_use]
    pub fn of(git: &gix::Repository) -> Self {
        let config = git.config_snapshot();
        let sections = config.plumbing().sections_by_name("remote");
        Self(
            sections
                .into_iter()
                .flatten()
                .filter(|section| section.body().num_values() > 0)
                .filter_map(|section| section.header().subsection_name().map(|name| name.to_vec()))
                .collect(),
        )
    }

    /// Whether `refs/remotes/<below>` belongs to one of them. A remote's name may hold a slash.
    #[must_use]
    pub fn own(&self, below: &[u8]) -> bool {
        self.0.iter().any(|remote| {
            below
                .strip_prefix(remote.as_slice())
                .is_some_and(|rest| rest.starts_with(b"/"))
        })
    }

    /// Whether the ref `name` is neither drawn anyway nor Git's own bookkeeping.
    fn leave_out(&self, name: &[u8]) -> bool {
        match name.strip_prefix(REMOTE_REFS) {
            Some(below) => !self.own(below),
            None => {
                name != STASH_REF.as_bytes()
                    && !is_below(&SHOWN, name)
                    && !is_below(&BOOKKEEPING, name)
            }
        }
    }
}

/// The refs outside heads, tags, the configured remotes, the stash and Git's own bookkeeping, each
/// with its full name and its commit. A tool's backup under `refs/original/` is one, and so is a
/// ref under `refs/remotes/` that no configured remote owns.
pub fn other_refs(git: &gix::Repository) -> Result<Vec<(String, ObjectId)>> {
    let remotes = Remotes::of(git);
    commit_refs(git, |name| remotes.leave_out(name))
}

#[derive(Default)]
struct Logged {
    seen: HashSet<ObjectId>,
    commits: Vec<ObjectId>,
}

impl Logged {
    /// Both ends of every line: the value a ref had and the one it got.
    fn read(&mut self, git: &gix::Repository, reference: &gix::Reference<'_>) {
        let mut platform = reference.log_iter();
        let Ok(Some(lines)) = platform.all() else {
            return;
        };
        for line in lines.filter_map(std::result::Result::ok) {
            for id in [line.previous_oid(), line.new_oid()] {
                if !id.is_null() && self.seen.insert(id) {
                    if let Some(commit) = commit_of(git, id) {
                        self.commits.push(commit);
                    }
                }
            }
        }
    }

    fn read_all(
        &mut self,
        git: &gix::Repository,
        keep: impl Fn(&gix::Reference<'_>) -> bool,
    ) -> Result<()> {
        if let Ok(head) = git.find_reference("HEAD") {
            self.read(git, &head);
        }
        let platform = git.references().map_err(search_failed)?;
        for reference in platform
            .all()
            .map_err(search_failed)?
            .filter_map(std::result::Result::ok)
        {
            if keep(&reference) {
                self.read(git, &reference);
            }
        }
        Ok(())
    }
}

fn reflog_tips_in(git: &gix::Repository, others: &[gix::Repository]) -> Result<Vec<ObjectId>> {
    let mut logged = Logged::default();
    logged.read_all(git, |_| true)?;
    for other in others {
        logged.read_all(other, is_private_to_a_worktree)?;
    }
    Ok(logged.commits)
}

/// Every commit any reflog of any worktree mentions, as `git log --reflog` starts from.
pub fn reflog_tips(git: &gix::Repository) -> Result<Vec<ObjectId>> {
    let others = other_worktrees(git);
    reflog_tips_in(git, &others)
}

/// Every commit in the object database that no ref and no worktree's `HEAD` leads to, and with
/// `count_reflogs` no reflog either. Without it, this is `git fsck --unreachable --no-reflogs`.
///
/// Like Git, this counts a commit as unreachable when only another worktree's private ref
/// (`refs/worktree/*`, `refs/bisect/*`) holds it: nothing visible from here names it.
pub fn unreachable_commits(git: &gix::Repository, count_reflogs: bool) -> Result<Vec<ObjectId>> {
    refresh_objects(git);
    // Like `git fsck`, follow history as it is written, not as `git replace` rewrites it.
    let mut git = git.clone();
    git.objects.ignore_replacements = true;

    let others = other_worktrees(&git);
    let mut roots = Vec::new();
    if let Ok(head) = git.head_id() {
        roots.push(head.detach());
    }
    roots.extend(commit_refs(&git, |_| true)?.into_iter().map(|(_, id)| id));
    for other in &others {
        if let Ok(head) = other.head_id() {
            roots.push(head.detach());
        }
    }
    if count_reflogs {
        roots.extend(reflog_tips_in(&git, &others)?);
    }

    let never = AtomicBool::new(false);
    let shallow = Shallow::of(&git);
    let mut reach = CommitReachability::with_shallow(&git.objects, shallow.ids());
    reach
        .mark_reachable(roots, &never, |_| {})
        .map_err(search_failed)?;
    let objects = git.objects.iter().map_err(search_failed)?;
    let mut found = Vec::new();
    reach
        .unreachable_commits(objects, &never, |id| found.push(*id))
        .map_err(search_failed)?;
    Ok(found)
}

/// What still holds a commit that a graph of branches, tags and remotes does not show.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Holder {
    /// A ref outside heads, tags and the configured remotes ([`other_refs`]), or one below it.
    OtherRef,
    /// No ref, but a reflog entry, or one that names a later commit.
    Reflog,
    /// Nothing: Git may delete the commit.
    Nothing,
}

/// Where a search for hidden commits starts. While these and the objects stay the same, so does
/// what [`hidden_commits`] finds.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct HiddenRoots {
    /// What a graph shows without being asked for more, the stashes among it.
    shown: Vec<ObjectId>,
    others: Vec<ObjectId>,
    /// Commits of Git's own, which are neither shown nor missing.
    bookkeeping: Vec<ObjectId>,
    logged: Vec<ObjectId>,
}

impl HiddenRoots {
    /// Reads the refs, the worktrees' `HEAD`s and the reflogs. All but the newest of the `stashes`
    /// stand in a reflog alone and are not lost, so the caller has to name them.
    pub fn read(git: &gix::Repository, stashes: impl Iterator<Item = ObjectId>) -> Result<Self> {
        let remotes = Remotes::of(git);
        let others = other_worktrees(git);
        let mut roots = Self {
            shown: stashes.collect(),
            logged: reflog_tips_in(git, &others)?,
            ..Self::default()
        };
        for repo in std::iter::once(git).chain(&others) {
            roots.shown.extend(repo.head_id().ok().map(gix::Id::detach));
        }
        for (name, id) in commit_refs(git, |_| true)? {
            let name = name.as_bytes();
            let list = if remotes.leave_out(name) {
                &mut roots.others
            } else if is_below(&BOOKKEEPING, name) {
                &mut roots.bookkeeping
            } else {
                &mut roots.shown
            };
            list.push(id);
        }
        Ok(roots)
    }
}

/// Every commit a graph of branches, tags and remotes does not show, with what holds it. Setting
/// `stop` ends the search with [`Error::cancelled`].
///
/// History is followed as it is written, not as `git replace` rewrites it, like in
/// [`unreachable_commits`].
pub fn hidden_commits(
    git: &gix::Repository,
    roots: &HiddenRoots,
    shallow: &Shallow,
    stop: &AtomicBool,
) -> Result<HashMap<ObjectId, Holder>> {
    refresh_objects(git);
    let mut git = git.clone();
    git.objects.ignore_replacements = true;
    let map_err = |error: gix::Error| {
        if error.is_cancelled() {
            Error::cancelled()
        } else {
            search_failed(error)
        }
    };

    let mut reach = CommitReachability::with_shallow(&git.objects, shallow.ids());
    reach
        .mark_reachable(roots.shown.iter().copied(), stop, |_| {})
        .map_err(map_err)?;

    let mut hidden = HashMap::new();
    reach
        .mark_reachable(roots.others.iter().copied(), stop, |id| {
            hidden.insert(*id, Holder::OtherRef);
        })
        .map_err(map_err)?;
    reach
        .mark_reachable(roots.bookkeeping.iter().copied(), stop, |_| {})
        .map_err(map_err)?;

    let objects = git.objects.iter().map_err(search_failed)?;
    reach
        .unreachable_commits(objects, stop, |id| {
            hidden.insert(*id, Holder::Nothing);
        })
        .map_err(map_err)?;
    reach
        .mark_reachable(roots.logged.iter().copied(), stop, |id| {
            // One the reflog names although the repository no longer has it is not there to show.
            if let Some(holder) = hidden.get_mut(id) {
                *holder = Holder::Reflog;
            }
        })
        .map_err(map_err)?;
    Ok(hidden)
}

/// Whether one of `commits` names a parent the repository does not have. A walk started there
/// cannot finish.
#[must_use]
pub fn has_missing_parent(git: &gix::Repository, commits: &[ObjectId]) -> bool {
    let shallow = Shallow::of(git);
    commits.iter().filter(|id| !shallow.contains(id)).any(|id| {
        git.find_commit(*id).map_or(true, |commit| {
            commit
                .parent_ids()
                .any(|parent| kind_of(git, parent.detach()).is_none())
        })
    })
}
