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
pub(super) mod lru;

/// Whether the last line of `test` lies inside `containing_range`.
fn actual_end_in_range(test: &Range<u32>, containing_range: &Range<u32>) -> bool {
    (test.end - 1) >= containing_range.start && test.end <= containing_range.end
}

/// One pass that hands the hunks of `suspect` to `parent`, change by change.
///
/// It collects the hunks it is done with in `new_hunks_to_blame` and tracks the line
/// `offset` between `suspect` and `parent` accumulated by the changes walked so far.
struct HunkPass<'a> {
    new_hunks_to_blame: &'a mut Vec<UnblamedHunk>,
    offset: Offset,
    suspect: ObjectId,
    parent: ObjectId,
}

impl HunkPass<'_> {
    /// Compare a section from a potential *Source File* (`hunk`) with a change from a diff and
    /// see if there is an intersection with `change`.
    ///
    /// Returns the part of `hunk` still to compare with the next change, and `change` if the
    /// next hunk still has to be compared with it.
    fn process_change(
        &mut self,
        hunk: Option<UnblamedHunk>,
        change: Option<Change>,
    ) -> (Option<UnblamedHunk>, Option<Change>) {
        let Some(hunk) = hunk else {
            self.skip_change(change);
            return (None, None);
        };
        let Some(change) = change else {
            self.pass_to_parent(hunk);
            return (None, None);
        };
        let Some(range_in_suspect) = hunk.get_range(&self.suspect).cloned() else {
            self.new_hunks_to_blame.push(hunk);
            return (None, Some(change));
        };
        match change {
            Change::Unchanged(unchanged) => self.on_unchanged(hunk, &range_in_suspect, unchanged),
            Change::AddedOrReplaced(added, number_of_lines_deleted) => {
                self.on_added(hunk, &range_in_suspect, added, number_of_lines_deleted)
            }
            Change::Deleted(line_number_in_destination, number_of_lines_deleted) => self
                .on_deleted(
                    hunk,
                    &range_in_suspect,
                    line_number_in_destination,
                    number_of_lines_deleted,
                ),
        }
    }

    /// Account for a change that no remaining hunk overlaps.
    fn skip_change(&mut self, change: Option<Change>) {
        match change {
            Some(Change::AddedOrReplaced(added, number_of_lines_deleted)) => {
                self.offset += added.len() as u32;
                self.offset -= number_of_lines_deleted;
            }
            Some(Change::Deleted(_, number_of_lines_deleted)) => {
                self.offset -= number_of_lines_deleted;
            }
            Some(Change::Unchanged(_)) | None => {}
        }
    }

    /// An unchanged region: `hunk` stays for the next change unless the region ends inside it
    /// or lies wholly before it, in which case it passes to `parent`.
    fn on_unchanged(
        &mut self,
        hunk: UnblamedHunk,
        range_in_suspect: &Range<u32>,
        unchanged: Range<u32>,
    ) -> (Option<UnblamedHunk>, Option<Change>) {
        let starts_inside = range_in_suspect.contains(&unchanged.start);
        let ends_inside = actual_end_in_range(&unchanged, range_in_suspect);
        if ends_inside || (!starts_inside && unchanged.end <= range_in_suspect.start) {
            return (Some(hunk), None);
        }
        self.pass_to_parent(hunk);
        (None, Some(Change::Unchanged(unchanged)))
    }

    /// Added or replaced lines: the part of `hunk` they cover stays with `suspect`, the part
    /// before them passes to `parent`, and the part after them waits for the next change.
    fn on_added(
        &mut self,
        hunk: UnblamedHunk,
        range_in_suspect: &Range<u32>,
        added: Range<u32>,
        number_of_lines_deleted: u32,
    ) -> (Option<UnblamedHunk>, Option<Change>) {
        let starts_inside = range_in_suspect.contains(&added.start);
        let ends_inside = actual_end_in_range(&added, range_in_suspect);
        match (starts_inside, ends_inside) {
            (true, true) => {
                let hunk_starting_at_added = self.split_passing_before(hunk, added.start);
                self.shift_offset(&added, number_of_lines_deleted);
                (self.keep_until(hunk_starting_at_added, added.end), None)
            }
            (true, false) => {
                let hunk_starting_at_added = self.split_passing_before(hunk, added.start);
                self.new_hunks_to_blame.push(hunk_starting_at_added);
                (
                    None,
                    Some(Change::AddedOrReplaced(added, number_of_lines_deleted)),
                )
            }
            (false, true) => {
                self.shift_offset(&added, number_of_lines_deleted);
                (self.keep_until(hunk, added.end), None)
            }
            (false, false) => {
                self.on_added_outside(hunk, range_in_suspect, added, number_of_lines_deleted)
            }
        }
    }

    /// Added or replaced lines that neither start nor end inside `hunk`: they lie wholly
    /// before it, wholly after it, or cover it entirely.
    fn on_added_outside(
        &mut self,
        hunk: UnblamedHunk,
        range_in_suspect: &Range<u32>,
        added: Range<u32>,
        number_of_lines_deleted: u32,
    ) -> (Option<UnblamedHunk>, Option<Change>) {
        if added.end <= range_in_suspect.start {
            self.shift_offset(&added, number_of_lines_deleted);
            return (Some(hunk), None);
        }
        if range_in_suspect.end <= added.start {
            self.pass_to_parent(hunk);
        } else {
            self.new_hunks_to_blame.push(hunk);
        }
        (
            None,
            Some(Change::AddedOrReplaced(added, number_of_lines_deleted)),
        )
    }

    /// Deleted lines: the part of `hunk` before the deletion passes to `parent`, and the rest
    /// waits for the next change.
    fn on_deleted(
        &mut self,
        hunk: UnblamedHunk,
        range_in_suspect: &Range<u32>,
        line_number_in_destination: u32,
        number_of_lines_deleted: u32,
    ) -> (Option<UnblamedHunk>, Option<Change>) {
        if line_number_in_destination < range_in_suspect.start {
            self.offset -= number_of_lines_deleted;
            return (Some(hunk), None);
        }
        if line_number_in_destination < range_in_suspect.end {
            let new_hunk = self.split_passing_before(hunk, line_number_in_destination);
            self.offset -= number_of_lines_deleted;
            return (Some(new_hunk), None);
        }
        self.pass_to_parent(hunk);
        (
            None,
            Some(Change::Deleted(
                line_number_in_destination,
                number_of_lines_deleted,
            )),
        )
    }

    /// Move the line offset by the lines `added` and the lines deleted in their place.
    fn shift_offset(&mut self, added: &Range<u32>, number_of_lines_deleted: u32) {
        self.offset += added.end - added.start;
        self.offset -= number_of_lines_deleted;
    }

    /// Hand `hunk` to `parent`, shifted by the current offset.
    fn pass_to_parent(&mut self, hunk: UnblamedHunk) {
        let passed = hunk
            .passed_blame(self.suspect, self.parent)
            .shift_by(self.parent, self.offset);
        self.new_hunks_to_blame.push(passed);
    }

    /// Split `hunk` at `line` in `suspect`, hand the part before it to `parent`, and return
    /// the part starting at `line` (all of `hunk` when there is nothing before it).
    fn split_passing_before(&mut self, hunk: UnblamedHunk, line: u32) -> UnblamedHunk {
        match hunk.split_at(self.suspect, line) {
            Either::Left(hunk) => hunk,
            Either::Right((before, after)) => {
                self.pass_to_parent(before);
                after
            }
        }
    }

    /// Keep the part of `hunk` before `end` with `suspect` and return the part from `end` on,
    /// if any.
    fn keep_until(&mut self, hunk: UnblamedHunk, end: u32) -> Option<UnblamedHunk> {
        match hunk.split_at(self.suspect, end) {
            Either::Left(hunk) => {
                self.new_hunks_to_blame.push(hunk);
                None
            }
            Either::Right((before, after)) => {
                self.new_hunks_to_blame.push(before);
                Some(after)
            }
        }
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
        let index = ChangeIndex::new(changes);
        for hunk in mine {
            pass_hunk_alone(
                &mut new_hunks_to_blame,
                hunk,
                changes,
                &index,
                suspect,
                parent,
            );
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

/// The fallback for overlapping hunks: walk the changes again for this hunk alone.
///
/// Changes that end at or before the hunk's start in `suspect` only shift the offset, so the
/// walk starts at the first change that can touch the hunk (found by binary search in `index`)
/// with the offset accumulated before it, instead of replaying every earlier change.
fn pass_hunk_alone(
    new_hunks_to_blame: &mut Vec<UnblamedHunk>,
    hunk: UnblamedHunk,
    changes: &[Change],
    index: &ChangeIndex,
    suspect: ObjectId,
    parent: ObjectId,
) {
    let hunk_start = hunk.get_range(&suspect).map_or(0, |r| r.start);
    let (first, offset) = index.start_for(hunk_start);
    let mut pass = HunkPass {
        new_hunks_to_blame,
        offset,
        suspect,
        parent,
    };
    let mut changes_iter = changes[first..].iter().cloned();
    let mut change = changes_iter.next();
    let mut hunk = Some(hunk);
    while hunk.is_some() {
        (hunk, change) = pass.process_change(hunk, change);
        change = change.or_else(|| changes_iter.next());
    }
}

/// Where [`pass_hunk_alone()`] can start walking `changes` for a hunk.
///
/// A change that ends at or before a hunk's first line in the suspect (an unchanged or added
/// range ending there, or a deletion at or before it) leaves the hunk whole and only moves the
/// line offset, so it can be skipped as long as its offset is accounted for.
struct ChangeIndex {
    /// Per change, the line at or before which a hunk is unaffected by it but for the offset;
    /// non-decreasing, as changes are ordered by their position in the suspect.
    ends: Vec<u32>,
    /// Per change, the signed line offset all changes before it accumulate, plus the total.
    offsets_before: Vec<i64>,
}

impl ChangeIndex {
    fn new(changes: &[Change]) -> Self {
        let mut ends = Vec::with_capacity(changes.len());
        let mut offsets_before = Vec::with_capacity(changes.len() + 1);
        let mut offset = 0i64;
        offsets_before.push(offset);
        for change in changes {
            let (end, shift) = match change {
                Change::Unchanged(range) => (range.end, 0),
                Change::AddedOrReplaced(range, deleted) => (
                    range.end,
                    i64::from(range.end - range.start) - i64::from(*deleted),
                ),
                Change::Deleted(line, deleted) => (*line, -i64::from(*deleted)),
            };
            ends.push(end);
            offset += shift;
            offsets_before.push(offset);
        }
        Self {
            ends,
            offsets_before,
        }
    }

    /// The index of the first change that can touch a hunk starting at `hunk_start`, and the
    /// offset accumulated before it.
    fn start_for(&self, hunk_start: u32) -> (usize, Offset) {
        let first = self.ends.partition_point(|&end| end <= hunk_start);
        let offset = self.offsets_before[first];
        let magnitude = u32::try_from(offset.unsigned_abs()).expect("line offsets fit in u32");
        let offset = if offset >= 0 {
            Offset::Added(magnitude)
        } else {
            Offset::Deleted(magnitude)
        };
        (first, offset)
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
    let mut pass = HunkPass {
        new_hunks_to_blame,
        offset: Offset::Added(0),
        suspect,
        parent,
    };
    let mut changes_iter = changes.iter().cloned();
    let mut change = changes_iter.next();
    for hunk in hunks {
        let mut hunk = Some(hunk);
        while hunk.is_some() {
            (hunk, change) = pass.process_change(hunk, change);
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
