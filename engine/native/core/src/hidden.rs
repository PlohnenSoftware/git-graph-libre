// SPDX-License-Identifier: AGPL-3.0-or-later
//! PROTOTYPE: the commits that branches, tags and remotes do not lead to.

use std::collections::HashSet;

use gix::ObjectId;

use crate::error::{Result, ResultExt};
use crate::repository::Shallow;

fn is_commit(git: &gix::Repository, id: ObjectId) -> bool {
    git.find_header(id)
        .is_ok_and(|header| header.kind() == gix::object::Kind::Commit)
}

/// The repository itself, plus every other worktree, for their `HEAD`s and private refs.
fn worktree_views(git: &gix::Repository) -> Vec<gix::Repository> {
    let mut views = vec![git.clone()];
    if let Ok(main) = git.main_repo() {
        views.push(main);
    }
    if let Ok(worktrees) = git.worktrees() {
        for proxy in worktrees {
            if let Ok(repo) = proxy.into_repo_with_possibly_inaccessible_worktree() {
                views.push(repo);
            }
        }
    }
    views
}

fn peeled_refs(git: &gix::Repository, skip: &[&str], tips: &mut Vec<ObjectId>) -> Result<()> {
    let platform = git.references().git_ctx("Could not read references")?;
    for mut reference in platform
        .all()
        .git_ctx("Could not read references")?
        .filter_map(std::result::Result::ok)
    {
        let name = reference.name().as_bstr();
        if skip
            .iter()
            .any(|prefix| name.starts_with(prefix.as_bytes()))
        {
            continue;
        }
        if let Ok(id) = reference.peel_to_id() {
            let id = id.detach();
            if is_commit(git, id) {
                tips.push(id);
            }
        }
    }
    Ok(())
}

/// Commits named by refs outside heads, tags, remotes and Git's own bookkeeping.
pub fn other_ref_tips(git: &gix::Repository) -> Result<Vec<ObjectId>> {
    let mut tips = Vec::new();
    peeled_refs(
        git,
        &[
            "refs/heads/",
            "refs/tags/",
            "refs/remotes/",
            "refs/stash",
            "refs/notes/",
            "refs/prefetch/",
            "refs/replace/",
        ],
        &mut tips,
    )?;
    Ok(tips)
}

fn take_log(
    git: &gix::Repository,
    reference: &gix::Reference<'_>,
    seen: &mut HashSet<ObjectId>,
    tips: &mut Vec<ObjectId>,
) {
    let mut platform = reference.log_iter();
    let Ok(Some(lines)) = platform.all() else {
        return;
    };
    for line in lines.filter_map(std::result::Result::ok) {
        for id in [line.previous_oid(), line.new_oid()] {
            if !id.is_null() && seen.insert(id) && is_commit(git, id) {
                tips.push(id);
            }
        }
    }
}

/// Every commit any reflog mentions.
pub fn reflog_tips(git: &gix::Repository) -> Result<Vec<ObjectId>> {
    let mut seen = HashSet::new();
    let mut tips = Vec::new();
    for view in worktree_views(git) {
        if let Ok(head) = view.find_reference("HEAD") {
            take_log(&view, &head, &mut seen, &mut tips);
        }
        let platform = view.references().git_ctx("Could not read references")?;
        for reference in platform
            .all()
            .git_ctx("Could not read references")?
            .filter_map(std::result::Result::ok)
        {
            take_log(&view, &reference, &mut seen, &mut tips);
        }
    }
    Ok(tips)
}

/// Every commit in the object database that no ref or `HEAD` leads to, and with
/// `count_reflogs` no reflog either.
pub fn unreachable_commits(git: &gix::Repository, count_reflogs: bool) -> Result<Vec<ObjectId>> {
    let mut roots = Vec::new();
    for view in worktree_views(git) {
        if let Ok(head) = view.head_id() {
            roots.push(head.detach());
        }
        peeled_refs(&view, &[], &mut roots)?;
    }
    if count_reflogs {
        roots.extend(reflog_tips(git)?);
    }

    let shallow = Shallow::of(git);
    let mut reached = HashSet::new();
    while let Some(id) = roots.pop() {
        if !reached.insert(id) {
            continue;
        }
        if let Ok(commit) = git.find_commit(id) {
            roots.extend(shallow.parents(&commit));
        }
    }

    let mut seen = HashSet::new();
    let mut lost = Vec::new();
    let all = git.objects.iter().git_ctx("Could not list the objects")?;
    for id in all {
        let id = id.git_ctx("Could not list the objects")?;
        if !reached.contains(&id) && seen.insert(id) && is_commit(git, id) {
            lost.push(id);
        }
    }
    Ok(lost)
}
