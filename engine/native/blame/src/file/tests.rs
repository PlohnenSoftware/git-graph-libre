// SPDX-License-Identifier: AGPL-3.0-or-later

use gix_diff::blob::Algorithm;
use gix_hash::ObjectId;

use super::arena::{common_tail_bytes_to_trim, LineArena};
use super::{process_changes_linear, ChangeIndex};
use crate::types::Offset;
use crate::types::{Change, Statistics, UnblamedHunk};

fn oid(byte: u8) -> ObjectId {
    ObjectId::from_bytes_or_panic(&[byte; 20])
}

#[test]
fn linear_process_changes_matches_expected_splits_and_shifts() {
    let suspect = oid(1);
    let parent = oid(2);

    // Three hunks across a 10-line file where lines 2..4 were added (1 deleted)
    // and line 7 had 2 lines deleted before it.
    let hunks = vec![
        UnblamedHunk::new(0..5, suspect),
        UnblamedHunk::new(6..10, suspect),
    ];
    let changes = vec![
        Change::Unchanged(0..2),
        Change::AddedOrReplaced(2..4, 1),
        Change::Unchanged(4..7),
        Change::Deleted(7, 2),
        Change::Unchanged(7..10),
    ];

    let result = process_changes_linear(hunks, &changes, suspect, parent);
    // 0..2 passed to parent at 0..2
    // 2..4 remains on suspect
    // 4..5 passed to parent shifted by +(2-1)=1 => 3..4
    // 6..7 passed to parent shifted by +1 => 5..6
    // 7..10 passed to parent shifted by +(1-2)=-1 => 8..11
    assert_eq!(result.len(), 5);
    assert_eq!(result[0].range_in_blamed_file, 0..2);
    assert_eq!(result[0].get_range(&parent), Some(&(0..2)));
    assert_eq!(result[1].range_in_blamed_file, 2..4);
    assert_eq!(result[1].get_range(&suspect), Some(&(2..4)));
    assert_eq!(result[2].range_in_blamed_file, 4..5);
    assert_eq!(result[2].get_range(&parent), Some(&(3..4)));
    assert_eq!(result[3].range_in_blamed_file, 6..7);
    assert_eq!(result[3].get_range(&parent), Some(&(5..6)));
    assert_eq!(result[4].range_in_blamed_file, 7..10);
    assert_eq!(result[4].get_range(&parent), Some(&(8..11)));
}

#[test]
fn linear_process_changes_falls_back_when_hunks_overlap_in_suspect() {
    let suspect = oid(1);
    let parent = oid(2);

    let mut h1 = UnblamedHunk::new(0..3, suspect);
    let mut h2 = UnblamedHunk::new(3..6, suspect);
    // Both hunks point to overlapping lines 1..4 in suspect.
    h1.suspects[0].1 = 1..4;
    h2.suspects[0].1 = 2..5;

    let changes = vec![
        Change::Unchanged(0..2),
        Change::AddedOrReplaced(2..3, 0),
        Change::Unchanged(3..6),
    ];
    let result = process_changes_linear(vec![h1, h2], &changes, suspect, parent);
    // Both overlapping hunks should be processed cleanly without panicking.
    assert!(result.iter().any(|h| h.has_suspect(&suspect)));
    assert!(result.iter().any(|h| h.has_suspect(&parent)));
}

#[test]
fn line_arena_prefix_and_tail_cache_matches_fresh_diff_across_chain() {
    // Build a >4 KiB multi-revision chain with edits near start, middle, and without final newline.
    let base: Vec<String> = (0..120)
        .map(|i| format!("line number {i:04} with payload\n"))
        .collect();
    let mut v1 = base.clone();
    v1[5] = "line number 0005 EDITED IN V1\n".into();
    let mut v2 = v1.clone();
    v2.insert(40, "inserted in v2\n".into());
    v2.push("trailing line without newline".into());

    let b0 = base.concat();
    let b1 = v1.concat();
    let b2 = v2.concat();

    let mut arena = LineArena::new();
    let mut stats = Statistics::default();

    for alg in [Algorithm::Myers, Algorithm::Histogram] {
        // Chain: b2 -> b1 -> b0 (reusing cached tokens for b1!)
        let c21_cached = arena.diff_blobs(
            Some(oid(2)),
            Some(oid(1)),
            b1.as_bytes(),
            b2.as_bytes(),
            alg,
            &mut stats,
        );
        let c10_cached = arena.diff_blobs(
            Some(oid(1)),
            Some(oid(0)),
            b0.as_bytes(),
            b1.as_bytes(),
            alg,
            &mut stats,
        );

        // Fresh uncached arena for reference.
        let mut fresh = LineArena::new();
        let c21_fresh = fresh.diff_blobs(None, None, b1.as_bytes(), b2.as_bytes(), alg, &mut stats);
        let c10_fresh = fresh.diff_blobs(None, None, b0.as_bytes(), b1.as_bytes(), alg, &mut stats);

        assert_eq!(c21_cached, c21_fresh);
        assert_eq!(c10_cached, c10_fresh);
    }

    // Identical large tail trims whole 1 KiB blocks past the first newline.
    assert!(common_tail_bytes_to_trim(b0.as_bytes(), b1.as_bytes()) >= 1024);
    assert_eq!(common_tail_bytes_to_trim(b"abc", b"def"), 0);
}

#[test]
fn change_index_skips_changes_that_end_before_a_hunk() {
    let changes = vec![
        Change::Unchanged(0..2),
        Change::AddedOrReplaced(2..4, 1),
        Change::Unchanged(4..7),
        Change::Deleted(7, 5),
        Change::Unchanged(7..10),
    ];
    let index = ChangeIndex::new(&changes);
    assert_eq!(index.ends, vec![2, 4, 7, 7, 10]);
    assert_eq!(index.offsets_before, vec![0, 0, 1, 1, -4, -4]);
    assert_eq!(index.start_for(0), (0, Offset::Added(0)));
    assert_eq!(index.start_for(2), (1, Offset::Added(0)));
    assert_eq!(index.start_for(5), (2, Offset::Added(1)));
    // A deletion at the hunk's first line only shifts it.
    assert_eq!(index.start_for(7), (4, Offset::Deleted(4)));
    assert_eq!(index.start_for(12), (5, Offset::Deleted(4)));
}

/// Overlapping hunks are each walked alone from where [`ChangeIndex`] says; that must give what
/// walking each of them alone from the first change gives (a single hunk takes the sweep path).
#[test]
fn overlapping_hunks_match_independent_passes_from_the_start() {
    let suspect = oid(1);
    let parent = oid(2);
    let change_sets = [
        vec![
            Change::Unchanged(0..2),
            Change::AddedOrReplaced(2..4, 1),
            Change::Unchanged(4..7),
            Change::Deleted(7, 2),
            Change::Unchanged(7..12),
            Change::AddedOrReplaced(12..13, 0),
            Change::Unchanged(13..20),
        ],
        vec![
            Change::Deleted(0, 3),
            Change::Unchanged(0..5),
            Change::AddedOrReplaced(5..9, 6),
            Change::Unchanged(9..20),
        ],
        vec![Change::AddedOrReplaced(0..20, 4)],
    ];
    for changes in &change_sets {
        for (start_a, start_b, len) in [(1, 2, 4), (0, 3, 6), (6, 7, 5), (11, 12, 8), (3, 3, 2)] {
            let make = |blamed: u32, start: u32| {
                let mut hunk = UnblamedHunk::new(blamed..blamed + len, suspect);
                hunk.suspects[0].1 = start..start + len;
                hunk
            };
            let expected: Vec<UnblamedHunk> = [make(0, start_a), make(len, start_b)]
                .into_iter()
                .flat_map(|hunk| process_changes_linear(vec![hunk], changes, suspect, parent))
                .collect();
            let hunks = vec![make(0, start_a), make(len, start_b)];
            let result = process_changes_linear(hunks, changes, suspect, parent);
            assert_eq!(
                result, expected,
                "changes {changes:?}, starts {start_a}/{start_b}"
            );
        }
    }
}

#[test]
fn token_cache_serves_interleaved_parents_like_a_fresh_arena() {
    let base: Vec<String> = (0..200).map(|i| format!("shared line {i:04}\n")).collect();
    let mut left = base.clone();
    left[10] = "left edit\n".into();
    let mut right = base.clone();
    right[150] = "right edit\n".into();
    let mut merged = left.clone();
    merged[150] = "right edit\n".into();
    let blobs = [
        base.concat(),
        left.concat(),
        right.concat(),
        merged.concat(),
    ];
    // A merge walk: merged against both sides, then each side against the base.
    let steps = [(3u8, 1u8), (3, 2), (1, 0), (2, 0)];

    let mut arena = LineArena::new();
    let mut fresh = LineArena::new();
    let mut stats = Statistics::default();
    for (new, old) in steps {
        let (new_data, old_data) = (
            blobs[new as usize].as_bytes(),
            blobs[old as usize].as_bytes(),
        );
        let cached = arena.diff_blobs(
            Some(oid(new)),
            Some(oid(old)),
            old_data,
            new_data,
            Algorithm::Myers,
            &mut stats,
        );
        let expected =
            fresh.diff_blobs(None, None, old_data, new_data, Algorithm::Myers, &mut stats);
        assert_eq!(cached, expected, "diff {old} -> {new}");
    }
}
