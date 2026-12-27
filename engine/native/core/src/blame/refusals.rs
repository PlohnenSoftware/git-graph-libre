// SPDX-License-Identifier: AGPL-3.0-or-later

//! What Git Graph Libre declines on top of what `ggl-blame` itself rejects. GGL only: none of
//! this belongs in the module.
//!
//! - A symlink as the requested file: the module blames its target text as Git does, but the
//!   product reads and shows regular files only. Directories and submodules have no lines.
//!   History in which a regular file once was a symlink is answered.
//! - Text conversion: `git blame` compares, and prints, what `diff.<driver>.textconv` makes of
//!   each blob. That runs a configured program, which the engine never does.
//! - `diff.indentHeuristic=false`: `git blame` follows it, while the module's line diff always
//!   applies the heuristic, and would give some lines to another commit.

use std::collections::BTreeSet;

use gix::bstr::{BStr, BString, ByteSlice};
use gix::object::tree::EntryKind;
use gix::worktree::stack::state::attributes::Source;

use super::decline;
use crate::error::Result;

/// Decline a setting under which `git blame` compares lines differently than the module.
pub(super) fn check_diff_config(git: &gix::Repository) -> Result<()> {
    match git.config_snapshot().boolean("diff.indentHeuristic") {
        Some(false) => Err(decline("diff.indentHeuristic is disabled")),
        _ => Ok(()),
    }
}

/// Decline a requested path that is not a regular file.
pub(super) fn check_target_kind(kind: EntryKind) -> Result<()> {
    match kind {
        EntryKind::Blob | EntryKind::BlobExecutable => Ok(()),
        _ => Err(decline("target path is not a regular blob")),
    }
}

/// Decline when `git blame` would convert the text of any of `paths`.
///
/// Git picks the driver by each path's `diff` attribute, read from the worktree's
/// `.gitattributes` files, `info/attributes` and the global files. The index's copies are
/// consulted as well, so that any doubt about which of them Git reads ends in a decline.
pub(super) fn check_text_conversion(
    git: &gix::Repository,
    paths: &BTreeSet<BString>,
) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let config = git.config_snapshot();
    let converts = |driver: &BStr| {
        config
            .plumbing()
            .string_by("diff", Some(driver), "textconv")
            .is_some()
    };
    // Spares reading the index and attribute files where no driver converts anything.
    let any_textconv = config
        .plumbing()
        .sections_by_name("diff")
        .is_some_and(|mut sections| {
            sections.any(|section| section.contains_value_name("textconv"))
        });
    if !any_textconv {
        return Ok(());
    }
    if config.string("attr.tree").is_some() || std::env::var_os("GIT_ATTR_SOURCE").is_some() {
        return Err(decline(
            "attributes come from a tree, and textconv is configured",
        ));
    }

    let index = git
        .index_or_load_from_head_or_empty()
        .map_err(|e| decline(format!("could not read the index: {e}")))?;
    let no_index = gix::index::State::new(git.object_hash());
    for index in [&no_index, &**index] {
        let mut stack = git
            .attributes_only(index, Source::WorktreeThenIdMapping)
            .map_err(|e| decline(format!("could not read attributes: {e}")))?;
        let mut matches = stack.selected_attribute_matches(["diff"]);
        for path in paths {
            stack
                .at_entry(path.as_bstr(), None)
                .map_err(|e| decline(format!("could not read attributes of {path}: {e}")))?
                .matching_attributes(&mut matches);
            let Some(attribute) = matches.iter_selected().next() else {
                continue;
            };
            // A path without a `diff` attribute uses the driver called `default`; one with the
            // attribute merely set or unset uses no configured driver.
            let driver: &BStr = match attribute.assignment.state {
                gix::attrs::StateRef::Value(name) => name.as_bstr(),
                gix::attrs::StateRef::Unspecified => "default".into(),
                gix::attrs::StateRef::Set | gix::attrs::StateRef::Unset => continue,
            };
            if converts(driver) {
                return Err(decline(format!("{path} has a textconv diff driver")));
            }
        }
    }
    Ok(())
}

/// Every other name than `requested` that the walk followed the blamed file to, as far as its
/// outcome tells.
pub(super) fn older_names(outcome: &ggl_blame::Outcome, requested: &BStr) -> BTreeSet<BString> {
    let mut names = BTreeSet::new();
    for entry in &outcome.entries {
        names.extend(entry.source_file_name.clone());
        names.extend(entry.previous.as_ref().map(|(_, path)| path.clone()));
    }
    // A name the lines only passed through shows up in no entry.
    for step in outcome.blame_path.iter().flatten() {
        names.insert(step.source_file_path.clone());
        names.extend(step.previous_source_file_path.clone());
    }
    names.remove(requested);
    names
}
