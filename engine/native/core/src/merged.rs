// SPDX-License-Identifier: AGPL-3.0-or-later

//! The local branches merged into a target branch, as `git for-each-ref --merged` reports them.
//!
//! Git is the authority, so this module answers only what it can phrase exactly as Git does.
//! Anything else (a missing target, a branch that is broken or names something other than a
//! commit, a symbolic ref to another symbolic one, a name that is not UTF-8, replacement objects)
//! makes the whole call `Unsupported`, and the caller asks the CLI. This module only reads:
//! deleting a branch stays on the CLI, which checks again.

use std::collections::HashSet;

use gix::refs::TargetRef;
use gix::ObjectId;

use crate::error::{Error, Result};
use crate::reachable::reachable_from;
use crate::repository::Repo;

const BRANCHES: &str = "refs/heads/";
const REMOTES: &str = "refs/remotes/";

/// One ref, with the fields `%(refname)`, `%(HEAD)` and `%(symref)` print.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedRef {
    pub name: String,
    /// Is it the branch that is checked out here?
    pub is_head: bool,
    /// The ref a symbolic one stands for; `None` for any other.
    pub symref: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergedBranches {
    /// Every local branch, then every remote's `HEAD`, each sorted by name.
    pub refs: Vec<ListedRef>,
    /// The full names of the local branches the target contains, itself included, sorted.
    pub merged: Vec<String>,
}

fn decline(why: impl std::fmt::Display) -> Error {
    Error::unsupported(format!("merged branches: {why}"))
}

/// List the branches, and which of them are merged into the local branch `target`.
pub fn merged_branches(repo: &Repo, target: &str) -> Result<MergedBranches> {
    let git = repo.borrow();
    if !list_refs(&git, "refs/replace/")?.is_empty() {
        return Err(decline("the repository replaces objects"));
    }
    let branches = list_refs(&git, BRANCHES)?;
    let remote_heads = list_refs(&git, REMOTES)?
        .into_iter()
        .filter(|(name, _)| name.ends_with("/HEAD"));
    let head = checked_out(&git)?;

    let mut tips = Vec::with_capacity(branches.len());
    for (name, listed) in &branches {
        tips.push((name.as_str(), tip(&git, name, listed)?));
    }
    let target = format!("{BRANCHES}{target}");
    let (_, from) = tips
        .iter()
        .find(|(name, _)| *name == target)
        .ok_or_else(|| decline("no such target"))?;
    let wanted: HashSet<ObjectId> = tips.iter().map(|(_, id)| *id).collect();
    let reached = reachable_from(repo, &git, *from, &wanted)?;
    let merged = tips
        .iter()
        .filter(|(_, id)| reached.contains(id))
        .map(|(name, _)| (*name).to_string())
        .collect();

    let mut refs = Vec::new();
    for (name, listed) in branches.into_iter().chain(remote_heads) {
        let is_head = head.as_deref() == Some(name.as_str());
        let symref = match listed {
            Listed::Direct(_) => None,
            Listed::Symbolic(_) if is_head => return Err(decline("HEAD is on a symbolic branch")),
            Listed::Symbolic(symref) => Some(symref),
        };
        refs.push(ListedRef {
            name,
            is_head,
            symref,
        });
    }
    Ok(MergedBranches { refs, merged })
}

enum Listed {
    Direct(ObjectId),
    Symbolic(String),
}

/// The refs below `prefix`, sorted by name.
fn list_refs(git: &gix::Repository, prefix: &str) -> Result<Vec<(String, Listed)>> {
    let platform = git.references().map_err(decline)?;
    let mut list = Vec::new();
    for reference in platform.prefixed(prefix).map_err(decline)? {
        let reference = reference.map_err(decline)?;
        let name = utf8(reference.name().as_bstr())?;
        let listed = match reference.target() {
            TargetRef::Object(id) => Listed::Direct(id.to_owned()),
            TargetRef::Symbolic(full) => Listed::Symbolic(utf8(full.as_bstr())?),
        };
        list.push((name, listed));
    }
    list.sort_by(|(a, _), (b, _)| a.cmp(b));
    Ok(list)
}

fn utf8(name: &gix::bstr::BStr) -> Result<String> {
    std::str::from_utf8(name)
        .map(str::to_string)
        .map_err(|_| decline("a name is not UTF-8"))
}

/// The commit a branch stands at. A symbolic branch stands where the ref it names does.
fn tip(git: &gix::Repository, name: &str, listed: &Listed) -> Result<ObjectId> {
    let id = match listed {
        Listed::Direct(id) => *id,
        Listed::Symbolic(full) => git
            .find_reference(full.as_str())
            .map_err(decline)?
            .target()
            .try_id()
            .ok_or_else(|| decline(format!("{name} names a symbolic ref")))?
            .to_owned(),
    };
    let kind = git.find_header(id).map_err(decline)?.kind();
    if kind == gix::object::Kind::Commit {
        Ok(id)
    } else {
        Err(decline(format!("{name} is not at a commit")))
    }
}

/// The full name of the branch HEAD is on, or `None` when it is detached.
fn checked_out(git: &gix::Repository) -> Result<Option<String>> {
    let head = git.find_reference("HEAD").map_err(decline)?;
    match head.target() {
        TargetRef::Object(_) => Ok(None),
        TargetRef::Symbolic(full) => utf8(full.as_bstr()).map(Some),
    }
}
