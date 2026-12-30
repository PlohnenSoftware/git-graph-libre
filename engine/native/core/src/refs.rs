// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
//! Reading the references a view load needs, in one pass.
//!
//! Refs dominate the cost of opening the view on a large repository. Two things keep this
//! affordable, and both are about *not* doing work:
//!
//! 1. **Names are filtered before any object is read.** A ref the view is not showing, such as one
//!    on a hidden remote or a `/HEAD` alias when those are off, costs the price of a string
//!    comparison and nothing more.
//! 2. **Remote-tracking refs are never peeled.** Peeling means an object lookup per ref, several
//!    times the cost of the scan itself. Only tags — local ones, and the rare
//!    `refs/remotes/<remote>/tags/*` created by an explicit fetch refspec — are peeled, because
//!    only tags can point at something other than a commit.
//!
//! Every `refs/remotes/<remote>/…` entry of a configured remote is a remote branch, as the CLI shows
//! it, with one exception: a `refs/remotes/<remote>/…/tags/<tag>` entry is a tag, displayed as
//! `<remote>/<tag>` and mirrored under its bare `<tag>` (see `remote_tag_name`). That is what a fetch
//! refspec such as `+refs/tags/*:refs/remotes/<remote>/tags/*` creates, and both backends show it as
//! a tag.
//!
//! An entry no configured remote owns is an "other" ref ([`ggl_fsck::other_refs`]). Only the list of
//! branch names has it, as `git branch --all` does.

use std::collections::HashMap;

use crate::error::{Result, ResultExt};
use crate::repository::Repo;
use crate::types::{GitRef, GitRefData, GitTagRef, RefReadOptions, RefSnapshot};

/// Read every ref the Git Graph View needs.
///
/// The result carries both the raw [`GitRefData`] the graph annotates commits with, and the branch
/// and tag name lists the dropdowns are populated from, so that `loadRepoInfo` and `loadCommits`
/// share a single scan.
pub fn read_refs(repo: &Repo, options: &RefReadOptions) -> Result<RefSnapshot> {
    let git = repo.borrow_uncached();
    let mut ref_data = GitRefData::default();
    let mut branches: Vec<String> = Vec::new();
    let mut tag_names: Vec<String> = Vec::new();
    // Each local tag's own (unpeeled) object id, so a remote-tracking tag ref that merely mirrors
    // one can be told apart from one that differs.
    let mut local_tag_ids: HashMap<String, String> = HashMap::new();

    /* HEAD */
    // A detached HEAD still resolves to a commit; an unborn branch (a fresh repository with no
    // commits) resolves to nothing, and the view renders an empty graph rather than an error.
    ref_data.head = git.head_id().ok().map(|id| id.detach().to_string());
    let branch_head = git.head_name().ok().flatten().and_then(|name| {
        name.as_bstr()
            .strip_prefix(b"refs/heads/".as_slice())
            .map(bstr_to_string)
    });

    read_local_branches(
        &git,
        options,
        branch_head.as_deref(),
        &mut ref_data,
        &mut branches,
    )?;
    read_local_tags(&git, &mut ref_data, &mut tag_names, &mut local_tag_ids)?;

    /* Remote-tracking refs */
    if options.show_remote_branches {
        read_remote_refs(&git, options, &local_tag_ids, &mut ref_data, &mut branches)?;
    }

    if let Some(head) = &branch_head {
        list_checked_out_first(&mut branches, head);
    }

    tag_names.sort();
    Ok(RefSnapshot {
        ref_data,
        branches,
        branch_head,
        tag_names,
    })
}

/// The name of `reference` with `prefix` removed, or `None` if it does not start with it.
fn name_below(reference: &gix::Reference<'_>, prefix: &[u8]) -> Option<String> {
    reference
        .name()
        .as_bstr()
        .strip_prefix(prefix)
        .map(bstr_to_string)
}

/// Collect the local branches into `ref_data.heads` and `branches`.
fn read_local_branches(
    git: &gix::Repository,
    options: &RefReadOptions,
    branch_head: Option<&str>,
    ref_data: &mut GitRefData,
    branches: &mut Vec<String>,
) -> Result<()> {
    let platform = git.references().git_ctx("Could not read references")?;
    for reference in platform
        .prefixed("refs/heads/")
        .git_ctx("Could not read branches")?
        .filter_map(std::result::Result::ok)
    {
        let Some(name) = name_below(&reference, b"refs/heads/") else {
            continue;
        };
        // A hidden branch is skipped by name alone — except the checked-out one, whose
        // history the walk starts from through HEAD and whose label the view sits on.
        if branch_head != Some(name.as_str()) && is_hidden(&options.hide_branches, &name) {
            continue;
        }
        // Branches point straight at a commit, so the target is the hash: no object read needed.
        if let Some(hash) = direct_target(&reference) {
            ref_data.heads.push(GitRef {
                hash,
                name: name.clone(),
            });
            branches.push(name);
        }
    }
    Ok(())
}

/// Collect the local tags into `ref_data.tags`, `tag_names` and `local_tag_ids`.
///
/// Both records `git show-ref --tags -d` prints are reproduced: the tag ref itself, and — for an
/// annotated tag — the peeled record pointing at the commit. The graph attaches a tag label by
/// matching hashes, so an annotated tag only finds its commit through the peeled record.
fn read_local_tags(
    git: &gix::Repository,
    ref_data: &mut GitRefData,
    tag_names: &mut Vec<String>,
    local_tag_ids: &mut HashMap<String, String>,
) -> Result<()> {
    let platform = git.references().git_ctx("Could not read references")?;
    for mut reference in platform
        .prefixed("refs/tags/")
        .git_ctx("Could not read tags")?
        .filter_map(std::result::Result::ok)
    {
        let Some(name) = name_below(&reference, b"refs/tags/") else {
            continue;
        };
        let Some(id) = direct_target_id(&reference) else {
            continue;
        };
        let hash = id.to_string();
        // The signature belongs to the tag object, so it is read once and carried by both
        // records: the graph attaches the peeled one, but a caller matching by name sees either.
        let signed = tag_signature_present(git, id);
        ref_data.tags.push(GitTagRef {
            hash: hash.clone(),
            name: name.clone(),
            ref_name: format!("refs/tags/{name}"),
            annotated: false,
            signed,
        });
        tag_names.push(name.clone());
        local_tag_ids.insert(name.clone(), hash.clone());
        push_peeled_local_tag(&mut reference, &hash, name, signed, ref_data);
    }
    Ok(())
}

/// For an annotated local tag, push the second record: the one at the commit the tag peels to.
fn push_peeled_local_tag(
    reference: &mut gix::Reference<'_>,
    hash: &str,
    name: String,
    signed: bool,
    ref_data: &mut GitRefData,
) {
    let Ok(peeled) = reference.peel_to_id() else {
        return;
    };
    let peeled = peeled.detach().to_string();
    if peeled != hash {
        ref_data.tags.push(GitTagRef {
            hash: peeled,
            ref_name: format!("refs/tags/{name}"),
            name,
            annotated: true,
            signed,
        });
    }
}

/// List the checked-out branch first, as `git branch` lists it.
fn list_checked_out_first(branches: &mut Vec<String>, head: &str) {
    match branches.iter().position(|branch| branch == head) {
        Some(0) => {}
        Some(index) => {
            let name = branches.remove(index);
            branches.insert(0, name);
        }
        // An unborn branch (a fresh repository, no commits yet): the ref does not exist, but
        // the checked-out name is still listed first — as the CLI backend and `git status`
        // report it, and as the view names the branch the first commit will land on.
        None => branches.insert(0, head.to_string()),
    }
}

/// Scan `refs/remotes/`, the one unavoidably broad pass, and classify each ref.
fn read_remote_refs(
    git: &gix::Repository,
    options: &RefReadOptions,
    local_tag_ids: &HashMap<String, String>,
    ref_data: &mut GitRefData,
    branches: &mut Vec<String>,
) -> Result<()> {
    // Refs that need peeling are collected and peeled at the end, so the common case — a
    // repository with no remote tag refs at all — pays nothing for them.
    let mut remote_tags_to_peel: Vec<(usize, String)> = Vec::new();
    // The hidden-branch patterns as they apply on a remote: through the remote's name, the
    // same spelling `git log --exclude` takes for `--remotes`. Built once, not per ref.
    let remote_hide_patterns: Vec<String> = options
        .hide_branches
        .iter()
        .map(|pattern| format!("*/{pattern}"))
        .collect();

    let configured = ggl_fsck::Remotes::of(git);

    let platform = git.references().git_ctx("Could not read references")?;
    for mut reference in platform
        .prefixed("refs/remotes/")
        .git_ctx("Could not read remote branches")?
        .filter_map(std::result::Result::ok)
    {
        let full_name = reference.name().as_bstr().to_string();
        let Some(remote_ref) = full_name.strip_prefix("refs/remotes/") else {
            continue;
        };
        if !remote_ref_shown(options, &remote_hide_patterns, remote_ref) {
            continue;
        }
        let Some(hash) = remote_ref_hash(&mut reference) else {
            continue;
        };
        if !configured.own(remote_ref.as_bytes()) {
            branches.push(format!("remotes/{remote_ref}"));
            continue;
        }

        if let Some((name, tag)) = remote_tag_name(remote_ref) {
            // A refspec such as `+refs/tags/*:refs/remotes/<remote>/tags/*` mirrors every tag. The
            // mirror of a local tag that is the very same object adds nothing but a second badge
            // on the same commit, so it is dropped; one that differs, or has no local tag, stays.
            if local_tag_ids.get(tag) == Some(&hash) {
                continue;
            }
            remote_tags_to_peel.push((ref_data.tags.len(), full_name.clone()));
            ref_data.tags.push(GitTagRef {
                hash,
                name,
                ref_name: full_name.clone(),
                annotated: false,
                signed: false,
            });
        } else {
            ref_data.remotes.push(GitRef {
                hash,
                name: remote_ref.to_string(),
            });
            branches.push(format!("remotes/{remote_ref}"));
        }
    }

    peel_remote_tags(git, remote_tags_to_peel, ref_data);
    Ok(())
}

/// Does the view show this `<remote>/…` ref? Decided on the name alone, before any object is read.
fn remote_ref_shown(
    options: &RefReadOptions,
    remote_hide_patterns: &[String],
    remote_ref: &str,
) -> bool {
    // A hidden remote is one whose name is followed by `/` in the ref. Comparing without
    // formatting `<remote>/` per ref keeps this check allocation-free.
    let hidden = options.hide_remotes.iter().any(|remote| {
        remote_ref
            .strip_prefix(remote.as_str())
            .is_some_and(|rest| rest.starts_with('/'))
    });
    !hidden
        && !is_hidden(remote_hide_patterns, remote_ref)
        && (options.show_remote_heads || !remote_ref.ends_with("/HEAD"))
}

/// Matches `name` against `patterns` using git's `--exclude` wildmatch rules (`*` matches `/`).
fn is_hidden(patterns: &[String], name: &str) -> bool {
    patterns.iter().any(|pattern| {
        gix::glob::wildmatch(
            pattern.as_str().into(),
            name.into(),
            gix::glob::wildmatch::Mode::empty(),
        )
    })
}

/// The hash a remote ref points at, or `None` for a symbolic ref that resolves to nothing.
///
/// `refs/remotes/<remote>/HEAD` is symbolic, and `for-each-ref %(objectname)` reports the object it
/// resolves to rather than skipping it — so it is resolved here too. Resolving costs one lookup and
/// only ever applies to the handful of `/HEAD` refs a remote has; a symbolic ref that resolves to
/// nothing is dropped, as the CLI drops an unborn one.
fn remote_ref_hash(reference: &mut gix::Reference<'_>) -> Option<String> {
    match reference.target() {
        gix::refs::TargetRef::Object(id) => Some(id.to_string()),
        gix::refs::TargetRef::Symbolic(_) => reference
            .peel_to_id()
            .ok()
            .map(|id| id.detach().to_string()),
    }
}

/// Peel the (rare) remote tag refs, so that their commits carry the tag label.
///
/// Each entry is the index of the tag's unpeeled record in `ref_data.tags` and its full ref name.
fn peel_remote_tags(
    git: &gix::Repository,
    remote_tags_to_peel: Vec<(usize, String)>,
    ref_data: &mut GitRefData,
) {
    for (index, full_name) in remote_tags_to_peel {
        let Ok(Some(mut reference)) = git.try_find_reference(full_name.as_str()) else {
            continue;
        };
        // The ref's own target, captured before the peel rewrites it: that is the tag object,
        // and the signature belongs to it rather than to the commit it peels to.
        let tag_object = direct_target_id(&reference);
        let Ok(peeled) = reference.peel_to_id() else {
            continue;
        };
        let peeled = peeled.detach().to_string();
        if peeled != ref_data.tags[index].hash {
            let name = ref_data.tags[index].name.clone();
            let ref_name = ref_data.tags[index].ref_name.clone();
            // Recorded on the unpeeled record too, so both records of one tag agree.
            let signed = tag_object.is_some_and(|id| tag_signature_present(git, id));
            ref_data.tags[index].signed = signed;
            ref_data.tags.push(GitTagRef {
                hash: peeled,
                name,
                ref_name,
                annotated: true,
                signed,
            });
        }
    }
}

/// For `<remote>/tags/<tag>`, the displayed tag name `<remote>/<tag>` and the bare `<tag>`.
fn remote_tag_name(remote_ref: &str) -> Option<(String, &str)> {
    let tags_index = remote_ref.find("/tags/")?;
    let tag = &remote_ref[tags_index + 6..];
    Some((format!("{}/{}", &remote_ref[..tags_index], tag), tag))
}

/// The object a ref points at, without following symbolic refs or reading any object.
///
/// Symbolic refs (`refs/remotes/<remote>/HEAD` is the common one) return `None`: the view shows
/// them only for the sake of the label, and the branch they alias is already listed in its own
/// right.
fn direct_target(reference: &gix::Reference<'_>) -> Option<String> {
    direct_target_id(reference).map(|id| id.to_string())
}

/// The same, as an id, for callers that go on to read the object.
fn direct_target_id(reference: &gix::Reference<'_>) -> Option<gix::ObjectId> {
    match reference.target() {
        gix::refs::TargetRef::Object(id) => Some(id.to_owned()),
        gix::refs::TargetRef::Symbolic(_) => None,
    }
}

/// Whether a tag ref's own target is a tag object carrying a signature.
///
/// This is `for-each-ref`'s `%(contents:signature)`, which is non-empty only for an annotated
/// tag that was signed: a lightweight tag reports nothing even when the commit it points at is
/// itself signed (verified against git directly, not assumed).
///
/// The header settles the object kind before anything is decoded, so a lightweight tag costs a
/// header lookup rather than a commit read.
fn tag_signature_present(git: &gix::Repository, id: gix::ObjectId) -> bool {
    match git.find_header(id) {
        Ok(header) if header.kind() == gix::object::Kind::Tag => {}
        _ => return false,
    }
    let Ok(object) = git.find_object(id) else {
        return false;
    };
    let Ok(tag) = object.try_into_tag() else {
        return false;
    };
    matches!(tag.decode(), Ok(decoded) if decoded.signature.is_some())
}

fn bstr_to_string(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}
