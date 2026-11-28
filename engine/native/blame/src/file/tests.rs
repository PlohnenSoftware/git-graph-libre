// SPDX-License-Identifier: AGPL-3.0-or-later

use gix_diff::blob::Algorithm;
use gix_hash::ObjectId;

use super::arena::{common_tail_bytes_to_trim, LineArena};
use super::process_changes_linear;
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
