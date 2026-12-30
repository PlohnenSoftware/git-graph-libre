// SPDX-License-Identifier: AGPL-3.0-or-later
//! The commits that branches, tags and remotes do not lead to: the ones only a reflog or another
//! ref still names, and the ones nothing names at all.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};

use gix::ObjectId;
use gix::object::Kind;
use gix_error::{Result, bail, message};

/// Namespaces whose refs a graph always draws, besides those of the configured remotes.
const SHOWN: [&str; 2] = ["refs/heads/", "refs/tags/"];
/// Git's own bookkeeping, which no graph draws: notes, background fetches and replacement objects.
const BOOKKEEPING: [&str; 3] = ["refs/notes/", "refs/prefetch/", "refs/replace/"];
const REMOTE_REFS: &[u8] = b"refs/remotes/";
/// The newest stash. It is not "other" either: stashes have rows of their own.
const STASH_REF: &str = "refs/stash";
/// Namespaces each worktree keeps for itself; every other ref is shared between them.
const PER_WORKTREE: [&str; 3] = ["refs/bisect/", "refs/rewritten/", "refs/worktree/"];

fn context<T, E: std::fmt::Display>(result: std::result::Result<T, E>, what: &str) -> Result<T> {
    match result {
        Ok(value) => Ok(value),
        Err(error) => bail!(message!("{what}: {error}")),
    }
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

fn is_private_to_a_worktree(name: &[u8]) -> bool {
    is_below(&PER_WORKTREE, name)
}

/// Every ref whose name `keep` accepts, with the commit it leads to.
fn commit_refs(
    git: &gix::Repository,
    keep: impl Fn(&[u8]) -> bool,
) -> Result<Vec<(String, ObjectId)>> {
    let platform = context(git.references(), "Could not read references")?;
    let mut found = Vec::new();
    for mut reference in
        context(platform.all(), "Could not read references")?.filter_map(std::result::Result::ok)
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
                if !id.is_null()
                    && self.seen.insert(id)
                    && let Some(commit) = commit_of(git, id)
                {
                    self.commits.push(commit);
                }
            }
        }
    }

    fn read_all(&mut self, git: &gix::Repository, keep: impl Fn(&[u8]) -> bool) -> Result<()> {
        if let Ok(head) = git.find_reference("HEAD") {
            self.read(git, &head);
        }
        let platform = context(git.references(), "Could not read references")?;
        for reference in context(platform.all(), "Could not read references")?
            .filter_map(std::result::Result::ok)
        {
            if keep(reference.name().as_bstr()) {
                self.read(git, &reference);
            }
        }
        Ok(())
    }
}

/// Every commit any reflog of any worktree mentions, as `git log --reflog` starts from.
pub fn reflog_tips(git: &gix::Repository) -> Result<Vec<ObjectId>> {
    let mut logged = Logged::default();
    logged.read_all(git, |_| true)?;
    for other in other_worktrees(git) {
        logged.read_all(&other, is_private_to_a_worktree)?;
    }
    Ok(logged.commits)
}

/// The commits on a shallow clone's boundary, which have no parents as far as Git is concerned.
fn shallow_boundary(git: &gix::Repository) -> HashSet<ObjectId> {
    match git.shallow_commits() {
        Ok(Some(commits)) => commits.iter().copied().collect(),
        _ => HashSet::new(),
    }
}

/// Looks at the disk again for pack files written since the repository was opened. gix does that
/// on a lookup that finds nothing, but by default only if it has not looked for a second, and
/// listing all objects never looks at all.
pub fn refresh(git: &gix::Repository) {
    let mut git = git.clone();
    git.objects.refresh = gix::odb::store::RefreshMode::AfterAllIndicesLoaded;
    // No object has this name.
    let nobody = ObjectId::from_bytes_or_panic(&vec![0xff; git.object_hash().len_in_bytes()]);
    let _ = git.has_object(nobody);
}

/// Every commit in the object database that no ref and no worktree's `HEAD` leads to, and with
/// `count_reflogs` no reflog either. Without it, this is `git fsck --unreachable --no-reflogs`.
///
/// Like Git, this counts a commit as unreachable when only another worktree's private ref
/// (`refs/worktree/*`, `refs/bisect/*`) holds it: nothing visible from here names it.
pub fn unreachable_commits(git: &gix::Repository, count_reflogs: bool) -> Result<Vec<ObjectId>> {
    refresh(git);
    // Like `git fsck`, follow history as it is written, not as `git replace` rewrites it.
    let mut git = git.clone();
    git.objects.ignore_replacements = true;

    let mut roots = Vec::new();
    if let Ok(head) = git.head_id() {
        roots.push(head.detach());
    }
    roots.extend(commit_refs(&git, |_| true)?.into_iter().map(|(_, id)| id));
    for other in other_worktrees(&git) {
        if let Ok(head) = other.head_id() {
            roots.push(head.detach());
        }
    }
    if count_reflogs {
        roots.extend(reflog_tips(&git)?);
    }

    let never = AtomicBool::new(false);
    let mut reached = HashSet::new();
    let walk = Walk {
        git: &git,
        shallow: shallow_boundary(&git),
        stop: &never,
    };
    walk.reach(roots, &mut reached, |_| {})?;
    Ok(walk.commits_outside(&reached)?.into_iter().collect())
}

/// A search over one repository, given up once `stop` is set.
struct Walk<'a> {
    git: &'a gix::Repository,
    shallow: HashSet<ObjectId>,
    stop: &'a AtomicBool,
}

impl Walk<'_> {
    fn go_on(&self) -> Result<()> {
        if self.stop.load(Ordering::Relaxed) {
            bail!(message!("The search was stopped"));
        }
        Ok(())
    }

    /// Adds every commit `roots` lead to, and tells `found` which ones `reached` did not have.
    fn reach(
        &self,
        mut roots: Vec<ObjectId>,
        reached: &mut HashSet<ObjectId>,
        mut found: impl FnMut(ObjectId),
    ) -> Result<()> {
        while let Some(id) = roots.pop() {
            self.go_on()?;
            if !reached.insert(id) {
                continue;
            }
            found(id);
            if self.shallow.contains(&id) {
                continue;
            }
            if let Ok(commit) = self.git.find_commit(id) {
                roots.extend(commit.parent_ids().map(gix::Id::detach));
            }
        }
        Ok(())
    }

    /// Every commit in the object database that is not in `reached`.
    fn commits_outside(&self, reached: &HashSet<ObjectId>) -> Result<HashSet<ObjectId>> {
        // A set, as an object in two packs is listed twice. Only commits are remembered: a
        // repository has many times more trees and blobs.
        let mut outside = HashSet::new();
        for id in context(self.git.objects.iter(), "Could not list the objects")? {
            self.go_on()?;
            let id = context(id, "Could not list the objects")?;
            if !reached.contains(&id) && kind_of(self.git, id) == Some(Kind::Commit) {
                outside.insert(id);
            }
        }
        Ok(outside)
    }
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
        let mut roots = Self {
            shown: stashes.collect(),
            logged: reflog_tips(git)?,
            ..Self::default()
        };
        for repo in std::iter::once(git).chain(&other_worktrees(git)) {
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
/// `stop` ends the search with an error.
///
/// History is followed as it is written, not as `git replace` rewrites it, like in
/// [`unreachable_commits`].
pub fn hidden_commits(
    git: &gix::Repository,
    roots: &HiddenRoots,
    stop: &AtomicBool,
) -> Result<HashMap<ObjectId, Holder>> {
    refresh(git);
    let mut git = git.clone();
    git.objects.ignore_replacements = true;
    let walk = Walk {
        git: &git,
        shallow: shallow_boundary(&git),
        stop,
    };

    let mut hidden = HashMap::new();
    let mut reached = HashSet::new();
    walk.reach(roots.shown.clone(), &mut reached, |_| {})?;
    walk.reach(roots.others.clone(), &mut reached, |id| {
        hidden.insert(id, Holder::OtherRef);
    })?;
    walk.reach(roots.bookkeeping.clone(), &mut reached, |_| {})?;

    let unreachable = walk.commits_outside(&reached)?;
    hidden.extend(unreachable.iter().map(|id| (*id, Holder::Nothing)));
    walk.reach(roots.logged.clone(), &mut reached, |id| {
        // One the reflog names although the repository no longer has it is not there to show.
        if let Some(holder) = hidden.get_mut(&id) {
            *holder = Holder::Reflog;
        }
    })?;
    Ok(hidden)
}

/// Whether one of `commits` names a parent the repository does not have. A walk started there
/// cannot finish.
#[must_use]
pub fn has_missing_parent(git: &gix::Repository, commits: &[ObjectId]) -> bool {
    let shallow = shallow_boundary(git);
    commits
        .iter()
        .filter(|id| !shallow.contains(*id))
        .any(|id| {
            git.find_commit(*id).map_or(true, |commit| {
                commit
                    .parent_ids()
                    .any(|parent| kind_of(git, parent.detach()).is_none())
            })
        })
}
