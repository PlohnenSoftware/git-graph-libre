// SPDX-License-Identifier: AGPL-3.0-or-later AND (MIT OR Apache-2.0)
// Derived from `gix-blame/src/file/mod.rs` (gitoxide 55b8042, MIT OR Apache-2.0).
// Modified for Git Graph Libre (`AGPL-3.0-or-later`): added linear single-pass
// `process_changes_linear` with overlap fallback and `previous`/`boundary` propagation.

use std::num::NonZeroU32;
use std::ops::Range;

use gix_hash::ObjectId;
use gix_object::bstr::BString;

use crate::types::{BlameEntry, Change, Either, LineRange, Offset, UnblamedHunk};

pub(super) mod arena;
pub(super) mod function;

/// Compare a section from a potential *Source File* (`hunk`) with a change from a diff and see if
/// there is an intersection with `change`.
fn process_change(
    new_hunks_to_blame: &mut Vec<UnblamedHunk>,
    offset: &mut Offset,
    suspect: ObjectId,
    parent: ObjectId,
    hunk: Option<UnblamedHunk>,
    change: Option<Change>,
) -> (Option<UnblamedHunk>, Option<Change>) {
    fn actual_end_in_range(test: &Range<u32>, containing_range: &Range<u32>) -> bool {
        (test.end - 1) >= containing_range.start && test.end <= containing_range.end
    }

    match (hunk, change) {
        (Some(hunk), Some(Change::Unchanged(unchanged))) => {
            let Some(range_in_suspect) = hunk.get_range(&suspect) else {
                new_hunks_to_blame.push(hunk);
                return (None, Some(Change::Unchanged(unchanged)));
            };

            match (
                range_in_suspect.contains(&unchanged.start),
                actual_end_in_range(&unchanged, range_in_suspect),
            ) {
                (_, true) => (Some(hunk), None),
                (true, false) => {
                    new_hunks_to_blame
                        .push(hunk.passed_blame(suspect, parent).shift_by(parent, *offset));
                    (None, Some(Change::Unchanged(unchanged)))
                }
                (false, false) => {
                    if unchanged.end <= range_in_suspect.start {
                        (Some(hunk), None)
                    } else {
                        new_hunks_to_blame
                            .push(hunk.passed_blame(suspect, parent).shift_by(parent, *offset));
                        (None, Some(Change::Unchanged(unchanged)))
                    }
                }
            }
        }
        (Some(hunk), Some(Change::AddedOrReplaced(added, number_of_lines_deleted))) => {
            let Some(range_in_suspect) = hunk.get_range(&suspect).cloned() else {
                new_hunks_to_blame.push(hunk);
                return (
                    None,
                    Some(Change::AddedOrReplaced(added, number_of_lines_deleted)),
                );
            };

            let suspect_contains_added_start = range_in_suspect.contains(&added.start);
            let suspect_contains_added_end = actual_end_in_range(&added, &range_in_suspect);
            match (suspect_contains_added_start, suspect_contains_added_end) {
                (true, true) => {
                    let hunk_starting_at_added = match hunk.split_at(suspect, added.start) {
                        Either::Left(hunk) => hunk,
                        Either::Right((before, after)) => {
                            new_hunks_to_blame.push(
                                before
                                    .passed_blame(suspect, parent)
                                    .shift_by(parent, *offset),
                            );
                            after
                        }
                    };

                    *offset += added.end - added.start;
                    *offset -= number_of_lines_deleted;

                    match hunk_starting_at_added.split_at(suspect, added.end) {
                        Either::Left(hunk) => {
                            new_hunks_to_blame.push(hunk);
                            (None, None)
                        }
                        Either::Right((hunk, after)) => {
                            new_hunks_to_blame.push(hunk);
                            (Some(after), None)
                        }
                    }
                }
                (true, false) => {
                    let hunk_starting_at_added = match hunk.split_at(suspect, added.start) {
                        Either::Left(hunk) => hunk,
                        Either::Right((before, after)) => {
                            new_hunks_to_blame.push(
                                before
                                    .passed_blame(suspect, parent)
                                    .shift_by(parent, *offset),
                            );
                            after
                        }
                    };

                    new_hunks_to_blame.push(hunk_starting_at_added);
                    (
                        None,
                        Some(Change::AddedOrReplaced(added, number_of_lines_deleted)),
                    )
                }
                (false, true) => {
                    *offset += added.end - added.start;
                    *offset -= number_of_lines_deleted;

                    match hunk.split_at(suspect, added.end) {
                        Either::Left(hunk) => {
                            new_hunks_to_blame.push(hunk);
                            (None, None)
                        }
                        Either::Right((before, after)) => {
                            new_hunks_to_blame.push(before);
                            (Some(after), None)
                        }
                    }
                }
                (false, false) => {
                    if added.end <= range_in_suspect.start {
                        *offset += added.end - added.start;
                        *offset -= number_of_lines_deleted;
                        (Some(hunk), None)
                    } else if range_in_suspect.end <= added.start {
                        new_hunks_to_blame
                            .push(hunk.passed_blame(suspect, parent).shift_by(parent, *offset));
                        (
                            None,
                            Some(Change::AddedOrReplaced(added, number_of_lines_deleted)),
                        )
                    } else {
                        new_hunks_to_blame.push(hunk);
                        (
                            None,
                            Some(Change::AddedOrReplaced(added, number_of_lines_deleted)),
                        )
                    }
                }
            }
        }
        (
            Some(hunk),
            Some(Change::Deleted(line_number_in_destination, number_of_lines_deleted)),
        ) => {
            let Some(range_in_suspect) = hunk.get_range(&suspect) else {
                new_hunks_to_blame.push(hunk);
                return (
                    None,
                    Some(Change::Deleted(
                        line_number_in_destination,
                        number_of_lines_deleted,
                    )),
                );
            };

            if line_number_in_destination < range_in_suspect.start {
                *offset -= number_of_lines_deleted;
                (Some(hunk), None)
            } else if line_number_in_destination < range_in_suspect.end {
                let new_hunk = match hunk.split_at(suspect, line_number_in_destination) {
                    Either::Left(hunk) => hunk,
                    Either::Right((before, after)) => {
                        new_hunks_to_blame.push(
                            before
                                .passed_blame(suspect, parent)
                                .shift_by(parent, *offset),
                        );
                        after
                    }
                };
                *offset -= number_of_lines_deleted;
                (Some(new_hunk), None)
            } else {
                new_hunks_to_blame
                    .push(hunk.passed_blame(suspect, parent).shift_by(parent, *offset));
                (
                    None,
                    Some(Change::Deleted(
                        line_number_in_destination,
                        number_of_lines_deleted,
                    )),
                )
            }
        }
        (Some(hunk), None) => {
            new_hunks_to_blame.push(hunk.passed_blame(suspect, parent).shift_by(parent, *offset));
            (None, None)
        }
        (None, Some(Change::Unchanged(_))) => (None, None),
        (None, Some(Change::AddedOrReplaced(added, number_of_lines_deleted))) => {
            *offset += added.len() as u32;
            *offset -= number_of_lines_deleted;
            (None, None)
        }
        (None, Some(Change::Deleted(_, number_of_lines_deleted))) => {
            *offset -= number_of_lines_deleted;
            (None, None)
        }
        (None, None) => (None, None),
    }
}

/// Pair `hunks_to_blame` against `changes` in O(|H| + |C|) when hunks for `suspect`
/// are non-overlapping (the common case), falling back to independent per-hunk passes
/// if two lines in the blamed file ever map onto overlapping ranges in `suspect`.
pub(super) fn process_changes_linear(
    hunks_to_blame: Vec<UnblamedHunk>,
    changes: &[Change],
    suspect: ObjectId,
    parent: ObjectId,
) -> Vec<UnblamedHunk> {
    let total = hunks_to_blame.len();
    let (mut mine, mut new_hunks_to_blame): (Vec<_>, Vec<_>) = hunks_to_blame
        .into_iter()
        .partition(|hunk| hunk.has_suspect(&suspect));
    if mine.is_empty() {
        return new_hunks_to_blame;
    }
    new_hunks_to_blame.reserve(total - new_hunks_to_blame.len());

    mine.sort_by_key(|h| h.get_range(&suspect).map_or(0, |r| r.start));
    if suspect_ranges_overlap(&mine, &suspect) {
        for hunk in mine {
            pass_hunk_alone(&mut new_hunks_to_blame, hunk, changes, suspect, parent);
        }
    } else {
        pass_hunks_in_one_sweep(&mut new_hunks_to_blame, mine, changes, suspect, parent);
    }
    new_hunks_to_blame
}

/// Whether two of `hunks`, sorted by their start in `suspect`, overlap there.
fn suspect_ranges_overlap(hunks: &[UnblamedHunk], suspect: &ObjectId) -> bool {
    !hunks.windows(2).all(|w| {
        let a = w[0].get_range(suspect).map_or(0, |r| r.end);
        let b = w[1].get_range(suspect).map_or(0, |r| r.start);
        a <= b
    })
}

/// The fallback for overlapping hunks: walk every change again for this hunk alone.
fn pass_hunk_alone(
    new_hunks_to_blame: &mut Vec<UnblamedHunk>,
    hunk: UnblamedHunk,
    changes: &[Change],
    suspect: ObjectId,
    parent: ObjectId,
) {
    let mut offset = Offset::Added(0);
    let mut changes_iter = changes.iter().cloned();
    let mut change = changes_iter.next();
    let mut hunk = Some(hunk);
    while hunk.is_some() {
        (hunk, change) = process_change(
            new_hunks_to_blame,
            &mut offset,
            suspect,
            parent,
            hunk,
            change,
        );
        change = change.or_else(|| changes_iter.next());
    }
}

/// The common case: non-overlapping hunks sorted by start, paired with `changes` in one
/// pass that carries the change cursor and offset from hunk to hunk.
fn pass_hunks_in_one_sweep(
    new_hunks_to_blame: &mut Vec<UnblamedHunk>,
    hunks: Vec<UnblamedHunk>,
    changes: &[Change],
    suspect: ObjectId,
    parent: ObjectId,
) {
    let mut offset = Offset::Added(0);
    let mut changes_iter = changes.iter().cloned();
    let mut change = changes_iter.next();
    for hunk in hunks {
        let mut hunk = Some(hunk);
        while hunk.is_some() {
            (hunk, change) = process_change(
                new_hunks_to_blame,
                &mut offset,
                suspect,
                parent,
                hunk,
                change,
            );
            change = change.or_else(|| changes_iter.next());
        }
    }
}

impl UnblamedHunk {
    fn shift_by(mut self, suspect: ObjectId, offset: Offset) -> Self {
        if let Some(entry) = self.suspects.iter_mut().find(|entry| entry.0 == suspect) {
            entry.1 = entry.1.shift_by(offset);
        }
        self
    }

    fn split_at(
        self,
        suspect: ObjectId,
        line_number_in_destination: u32,
    ) -> Either<Self, (Self, Self)> {
        match self.get_range(&suspect) {
            None => Either::Left(self),
            Some(range_in_suspect) => {
                if !range_in_suspect.contains(&line_number_in_destination) {
                    return Either::Left(self);
                }

                let split_at_from_start = line_number_in_destination - range_in_suspect.start;
                if split_at_from_start > 0 {
                    let new_suspects_before = self
                        .suspects
                        .iter()
                        .map(|(s, range)| (*s, range.start..(range.start + split_at_from_start)));

                    let new_suspects_after = self
                        .suspects
                        .iter()
                        .map(|(s, range)| (*s, (range.start + split_at_from_start)..range.end));

                    let new_hunk_before = Self {
                        range_in_blamed_file: self.range_in_blamed_file.start
                            ..(self.range_in_blamed_file.start + split_at_from_start),
                        suspects: new_suspects_before.collect(),
                        source_file_name: self.source_file_name.clone(),
                    };
                    let new_hunk_after = Self {
                        range_in_blamed_file: (self.range_in_blamed_file.start
                            + split_at_from_start)
                            ..self.range_in_blamed_file.end,
                        suspects: new_suspects_after.collect(),
                        source_file_name: self.source_file_name,
                    };

                    Either::Right((new_hunk_before, new_hunk_after))
                } else {
                    Either::Left(self)
                }
            }
        }
    }

    fn passed_blame(mut self, from: ObjectId, to: ObjectId) -> Self {
        if let Some(entry) = self.suspects.iter_mut().find(|entry| entry.0 == from) {
            entry.0 = to;
        }
        self
    }

    pub(super) fn pass_blame(&mut self, from: ObjectId, to: ObjectId) {
        if let Some(entry) = self.suspects.iter_mut().find(|entry| entry.0 == from) {
            entry.0 = to;
        }
    }

    pub(super) fn clone_blame(&mut self, from: ObjectId, to: ObjectId) {
        if let Some(range_in_suspect) = self.get_range(&from) {
            self.suspects.push((to, range_in_suspect.clone()));
        }
    }

    pub(super) fn remove_blame(&mut self, suspect: ObjectId) {
        self.suspects.retain(|entry| entry.0 != suspect);
    }
}

impl BlameEntry {
    pub(super) fn from_unblamed_hunk(
        unblamed_hunk: &UnblamedHunk,
        commit_id: ObjectId,
        previous: Option<(ObjectId, BString)>,
        boundary: bool,
    ) -> Option<Self> {
        let range_in_source_file = unblamed_hunk.get_range(&commit_id)?;
        Some(Self {
            start_in_blamed_file: unblamed_hunk.range_in_blamed_file.start,
            start_in_source_file: range_in_source_file.start,
            len: force_non_zero(range_in_source_file.len() as u32),
            commit_id,
            source_file_name: unblamed_hunk.source_file_name.clone(),
            previous,
            boundary,
        })
    }
}

fn force_non_zero(n: u32) -> NonZeroU32 {
    NonZeroU32::new(n).expect("BUG: hunks are never empty")
}

#[cfg(test)]
mod tests;
