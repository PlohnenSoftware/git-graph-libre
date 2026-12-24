// SPDX-License-Identifier: AGPL-3.0-or-later

//! The local branches merged into a target branch, as `git for-each-ref --merged` reports them.
//!
//! Git is the authority, so this module answers only what it can phrase exactly as Git does.
//! Anything else (a missing target, a branch that is broken or names something other than a
//! commit, a symbolic ref to another symbolic one, a name that is not UTF-8, replacement objects)
//! makes the whole call `Unsupported`, and the caller asks the CLI. This module only reads:
//! deleting a branch stays on the CLI, which checks again.

use gix::refs::TargetRef;
use gix::ObjectId;

use crate::error::{Error, Result};

fn decline(why: impl std::fmt::Display) -> Error {
    Error::unsupported(format!("merged branches: {why}"))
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
