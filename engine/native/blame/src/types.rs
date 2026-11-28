// SPDX-License-Identifier: AGPL-3.0-or-later AND (MIT OR Apache-2.0)
// Derived from `gix-blame/src/types.rs` (gitoxide 55b8042, MIT OR Apache-2.0).
// Modified for Git Graph Libre (`AGPL-3.0-or-later`): added `previous` and
// `boundary` fields on `BlameEntry` and Bloom statistics on `Statistics`.

use std::num::NonZeroU32;
use std::ops::{AddAssign, Range, RangeInclusive, SubAssign};

use gix_error::{bail, validation, Result};
use gix_hash::ObjectId;
use gix_object::bstr::BString;
use smallvec::SmallVec;

use crate::file::function::tokens_for_diffing;

/// A type to represent one or more line ranges to blame in a file.
///
/// Converts between Git's 1-based inclusive ranges and the internal 0-based
/// exclusive ranges used by the blame algorithm.
#[derive(Debug, Clone, Default)]
pub enum BlameRanges {
    /// Blame the entire file.
    #[default]
    WholeFile,
    /// Blame ranges in 0-based exclusive format.
    PartialFile(Vec<Range<u32>>),
}

impl BlameRanges {
    /// Create from a single 1-based inclusive range.
    pub fn from_one_based_inclusive_range(range: RangeInclusive<u32>) -> Result<Self> {
        let zero_based_range = Self::inclusive_to_zero_based_exclusive(range)?;
        Ok(Self::PartialFile(vec![zero_based_range]))
    }

    /// Create from multiple 1-based inclusive ranges.
    ///
    /// If the input vector is empty, the result will be `WholeFile`.
    pub fn from_one_based_inclusive_ranges(ranges: Vec<RangeInclusive<u32>>) -> Result<Self> {
        if ranges.is_empty() {
            return Ok(Self::WholeFile);
        }

        let zero_based_ranges = ranges
            .into_iter()
            .map(Self::inclusive_to_zero_based_exclusive)
            .collect::<Vec<_>>();
        let mut result = Self::PartialFile(vec![]);
        for range in zero_based_ranges {
            result.merge_zero_based_exclusive_range(range?);
        }
        Ok(result)
    }

    /// Convert a 1-based inclusive range to a 0-based exclusive range.
    fn inclusive_to_zero_based_exclusive(range: RangeInclusive<u32>) -> Result<Range<u32>> {
        if range.start() == &0 {
            bail!(validation(
                "Invalid line range was given, line range is expected to be a 1-based inclusive range in the format '<start>,<end>'"
            ));
        }
        let start = range.start() - 1;
        let end = *range.end();
        Ok(start..end)
    }

    /// Add a single 1-based inclusive range to blame, merging overlaps.
    pub fn add_one_based_inclusive_range(&mut self, new_range: RangeInclusive<u32>) -> Result {
        let zero_based_range = Self::inclusive_to_zero_based_exclusive(new_range)?;
        self.merge_zero_based_exclusive_range(zero_based_range);
        Ok(())
    }

    fn merge_zero_based_exclusive_range(&mut self, new_range: Range<u32>) {
        match self {
            Self::PartialFile(ranges) => {
                let (mut non_overlapping, overlapping): (Vec<_>, Vec<_>) = ranges
                    .drain(..)
                    .partition(|range| new_range.end < range.start || range.end < new_range.start);

                let merged_range = overlapping.into_iter().fold(new_range, |acc, range| {
                    acc.start.min(range.start)..acc.end.max(range.end)
                });

                non_overlapping.push(merged_range);
                *ranges = non_overlapping;
                ranges.sort_by_key(|a| a.start);
            }
            Self::WholeFile => *self = Self::PartialFile(vec![new_range]),
        }
    }

    /// Gets zero-based exclusive ranges clamped to `max_lines`.
    pub fn to_zero_based_exclusive_ranges(&self, max_lines: u32) -> Vec<Range<u32>> {
        match self {
            Self::WholeFile => {
                let full_range = 0..max_lines;
                vec![full_range]
            }
            Self::PartialFile(ranges) => ranges
                .iter()
                .filter_map(|range| {
                    if range.end < max_lines {
                        return Some(range.clone());
                    }
                    if range.start < max_lines {
                        Some(range.start..max_lines)
                    } else {
                        None
                    }
                })
                .collect(),
        }
    }
}

/// Options to be passed to [`file()`](crate::file()) or [`file_with_bloom()`](crate::file_with_bloom()).
#[derive(Default, Debug, Clone)]
pub struct Options {
    /// The algorithm to use for diffing.
    pub diff_algorithm: gix_diff::blob::Algorithm,
    /// The ranges to blame in the file.
    pub ranges: BlameRanges,
    /// Don't consider commits before the given date.
    pub since: Option<gix_date::Time>,
    /// Determine if rename tracking should be performed, and how.
    pub rewrites: Option<gix_diff::Rewrites>,
    /// Collect debug information whenever there's a diff or rename that affects the outcome.
    pub debug_track_path: bool,
}

/// Represents a change during history traversal for blame.
#[derive(Clone, Debug)]
pub struct BlamePathEntry {
    /// The path to the *Source File* in the blob after the change.
    pub source_file_path: BString,
    /// The path to the *Source File* in the blob before the change (`None` for root/additions).
    pub previous_source_file_path: Option<BString>,
    /// The commit id associated with the state after the change.
    pub commit_id: ObjectId,
    /// The blob id associated with the state after the change.
    pub blob_id: ObjectId,
    /// The blob id associated with the state before the change.
    pub previous_blob_id: ObjectId,
    /// Index of the parent commit the change is related to.
    pub parent_index: usize,
}

/// The starting point for [`file()`](crate::file()).
pub enum Start<'a> {
    /// Start from a specific commit.
    Commit(ObjectId),
    /// Start from `contents`, then continue from `first_suspect`.
    ///
    /// Lines that only exist in `contents` are attributed to the null id.
    Contents {
        /// The commit to start from after it has been compared to `contents`.
        first_suspect: ObjectId,
        /// The contents to start the blame from, already converted for diffing.
        contents: std::borrow::Cow<'a, [u8]>,
    },
}

impl std::fmt::Debug for Start<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Start::Commit(id) => f.debug_tuple("Commit").field(id).finish(),
            Start::Contents {
                first_suspect,
                contents,
            } => f
                .debug_struct("Contents")
                .field("first_suspect", first_suspect)
                .field("contents_len", &contents.len())
                .finish(),
        }
    }
}

/// The outcome of [`file()`](crate::file()) / [`file_with_bloom()`](crate::file_with_bloom()).
#[derive(Debug, Default, Clone)]
pub struct Outcome {
    /// Entries in sequential order associating hunks in the blamed file with source commits.
    pub entries: Vec<BlameEntry>,
    /// Buffer with the content of the *Blamed File*, ready for tokenization.
    pub blob: Vec<u8>,
    /// Additional information about the work performed to produce the blame.
    pub statistics: Statistics,
    /// Optional log of changes that affected the outcome of this blame.
    pub blame_path: Option<Vec<BlamePathEntry>>,
}

/// Additional information about the performed operations.
#[derive(Debug, Default, Copy, Clone)]
pub struct Statistics {
    /// The amount of commits traversed until the blame completed.
    pub commits_traversed: usize,
    /// The amount of trees decoded to find the entry of the file to blame.
    pub trees_decoded: usize,
    /// The amount of tree-diffs without rewrites performed.
    pub trees_diffed: usize,
    /// The amount of tree-diffs with rewrite tracking performed.
    pub trees_diffed_with_rewrites: usize,
    /// The amount of blob pairs compared with the line diff algorithm.
    pub blobs_diffed: usize,
    /// The amount of commits skipped via the commit-graph changed-path Bloom filter.
    pub bloom_skips: usize,
    /// The amount of commits where the Bloom filter returned "maybe changed" but the blob was unchanged.
    pub bloom_false_positives: usize,
}

impl Outcome {
    /// Return an iterator over each entry in [`Self::entries`], along with its lines.
    pub fn entries_with_lines(&self) -> impl Iterator<Item = (BlameEntry, Vec<BString>)> + '_ {
        use gix_diff::blob::TokenSource;
        let mut interner = gix_diff::blob::Interner::new(self.blob.len() / 100);
        let lines_as_tokens: Vec<_> = tokens_for_diffing(&self.blob)
            .tokenize()
            .map(|token| interner.intern(token))
            .collect();
        self.entries.iter().map(move |e| {
            (
                e.clone(),
                lines_as_tokens[e.range_in_blamed_file()]
                    .iter()
                    .map(|token| BString::new(interner[*token].into()))
                    .collect(),
            )
        })
    }
}

/// Describes the line offset of a hunk relative to the *Blamed File*.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Offset {
    /// The amount of lines to subtract when shifting into the parent.
    Added(u32),
    /// The amount of lines to add when shifting into the parent.
    Deleted(u32),
}

impl Offset {
    /// Shift `range` according to our offset.
    pub fn shifted_range(&self, range: &Range<u32>) -> Range<u32> {
        match self {
            Offset::Added(added) => {
                debug_assert!(range.start >= *added, "{self:?} {range:?}");
                Range {
                    start: range.start - added,
                    end: range.end - added,
                }
            }
            Offset::Deleted(deleted) => Range {
                start: range.start + deleted,
                end: range.end + deleted,
            },
        }
    }
}

impl AddAssign<u32> for Offset {
    fn add_assign(&mut self, rhs: u32) {
        match self {
            Self::Added(added) => *self = Self::Added(*added + rhs),
            Self::Deleted(deleted) => {
                if rhs > *deleted {
                    *self = Self::Added(rhs - *deleted);
                } else {
                    *self = Self::Deleted(*deleted - rhs);
                }
            }
        }
    }
}

impl SubAssign<u32> for Offset {
    fn sub_assign(&mut self, rhs: u32) {
        match self {
            Self::Added(added) => {
                if rhs > *added {
                    *self = Self::Deleted(rhs - *added);
                } else {
                    *self = Self::Added(*added - rhs);
                }
            }
            Self::Deleted(deleted) => *self = Self::Deleted(*deleted + rhs),
        }
    }
}

/// A mapping of a section of the *Blamed File* to the section in a *Source File* that introduced it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BlameEntry {
    /// The 0-based index of the token (line) in the *Blamed File* where this entry begins.
    pub start_in_blamed_file: u32,
    /// The 0-based index of the token (line) in the *Source File* where this entry begins.
    pub start_in_source_file: u32,
    /// The number of lines the hunk spans.
    pub len: NonZeroU32,
    /// The commit that introduced the section into the *Source File*.
    pub commit_id: ObjectId,
    /// The *Source File*'s name when it differs from the *Blamed File*'s name (after a rename).
    pub source_file_name: Option<BString>,
    /// Parent commit and path that held the prior state of this file (`git blame --porcelain`'s `previous`).
    pub previous: Option<(ObjectId, BString)>,
    /// True when blame stopped at a boundary (root commit or `since` cutoff).
    pub boundary: bool,
}

impl BlameEntry {
    /// Create a new instance.
    pub fn new(
        range_in_blamed_file: Range<u32>,
        range_in_source_file: Range<u32>,
        commit_id: ObjectId,
        source_file_name: Option<BString>,
    ) -> Self {
        debug_assert!(
            range_in_blamed_file.end > range_in_blamed_file.start,
            "{range_in_blamed_file:?}"
        );
        debug_assert!(
            range_in_source_file.end > range_in_source_file.start,
            "{range_in_source_file:?}"
        );
        debug_assert_eq!(range_in_source_file.len(), range_in_blamed_file.len());

        Self {
            start_in_blamed_file: range_in_blamed_file.start,
            start_in_source_file: range_in_source_file.start,
            len: NonZeroU32::new(range_in_blamed_file.len() as u32)
                .expect("BUG: hunks are never empty"),
            commit_id,
            source_file_name,
            previous: None,
            boundary: false,
        }
    }

    /// Return the range of tokens this entry spans in the *Blamed File*.
    pub fn range_in_blamed_file(&self) -> Range<usize> {
        let start = self.start_in_blamed_file as usize;
        start..start + self.len.get() as usize
    }

    /// Return the range of tokens this entry spans in the *Source File*.
    pub fn range_in_source_file(&self) -> Range<usize> {
        let start = self.start_in_source_file as usize;
        start..start + self.len.get() as usize
    }
}

pub(crate) trait LineRange {
    fn shift_by(&self, offset: Offset) -> Self;
}

impl LineRange for Range<u32> {
    fn shift_by(&self, offset: Offset) -> Self {
        offset.shifted_range(self)
    }
}

/// Tracks a hunk in the *Blamed File* not yet associated with its originating commit.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct UnblamedHunk {
    /// The range in the file that is being blamed that this hunk represents.
    pub range_in_blamed_file: Range<u32>,
    /// Maps each suspect commit to the corresponding range in its version of the file.
    pub suspects: SmallVec<[(ObjectId, Range<u32>); 1]>,
    /// The *Source File*'s name when renamed relative to the *Blamed File*.
    pub source_file_name: Option<BString>,
}

impl UnblamedHunk {
    pub(crate) fn new(from_range_in_blamed_file: Range<u32>, suspect: ObjectId) -> Self {
        let range_start = from_range_in_blamed_file.start;
        let range_end = from_range_in_blamed_file.end;
        UnblamedHunk {
            range_in_blamed_file: range_start..range_end,
            suspects: [(suspect, range_start..range_end)].into(),
            source_file_name: None,
        }
    }

    pub(crate) fn has_suspect(&self, suspect: &ObjectId) -> bool {
        self.suspects.iter().any(|entry| entry.0 == *suspect)
    }

    pub(crate) fn get_range(&self, suspect: &ObjectId) -> Option<&Range<u32>> {
        self.suspects
            .iter()
            .find(|entry| entry.0 == *suspect)
            .map(|entry| &entry.1)
    }
}

#[derive(Debug)]
pub(crate) enum Either<T, U> {
    Left(T),
    Right(U),
}

/// A single change between two blobs, or an unchanged region.
///
/// Line numbers refer to the `after` (`NewOrDestination`) blob.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Change {
    /// A range of tokens that wasn't changed.
    Unchanged(Range<u32>),
    /// `(added_line_range, num_deleted_in_before)`
    AddedOrReplaced(Range<u32>, u32),
    /// `(line_to_start_deletion_at, num_deleted_in_before)`
    Deleted(u32, u32),
}
