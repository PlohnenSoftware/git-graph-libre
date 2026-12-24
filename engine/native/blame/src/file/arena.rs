// SPDX-License-Identifier: AGPL-3.0-or-later

//! Persistent zero-per-line-allocation line interner and incremental token cache.
//!
//! Across a blame traversal, consecutive diffs compare `(parent_blob, commit_blob)`
//! where `parent_blob` immediately becomes `commit_blob` at the next step and >99% of
//! lines are unchanged. Retaining one arena (`bytes`, `spans`, `indents`, `HashTable`),
//! one reusable `imara_diff::Diff` scratch buffer, and the recently tokenized blobs'
//! `(tokens, line_end_offsets)` eliminates repeated hashing, allocation, and indentation
//! computation on every commit.

use std::hash::BuildHasher;

use gix_diff::blob::{Algorithm, Diff, Hunk, IndentHeuristic, IndentLevel, Token, TokenSource};
use gix_hash::ObjectId;
use gix_object::bstr::ByteSlice;
use hashbrown::{DefaultHashBuilder, HashTable};

use crate::types::{Change, Statistics};

use super::function::tokens_for_diffing;
use super::lru::OidLru;

const MAX_ARENA_TOKENS: usize = 262_144;
const MAX_ARENA_BYTES: usize = 32 * 1024 * 1024;
/// How many line tokens (4 bytes each, plus 4 bytes of line end) the per-blob token cache keeps.
const MAX_CACHED_TOKENS: usize = 1 << 18;

/// A blob's line tokens and the byte offset just past each line.
struct TokenizedBlob {
    tokens: Vec<Token>,
    line_ends: Vec<u32>,
}

/// Match Git's zero-context `xdi_diff()`, which trims whole identical 1 KiB blocks from
/// the end and keeps bytes through the first newline of those blocks to leave a complete
/// line boundary. Applied for Myers, `MyersMinimal`, and Histogram alike.
pub(super) fn common_tail_bytes_to_trim(before: &[u8], after: &[u8]) -> usize {
    const BLOCK_SIZE: usize = 1024;
    let common_len = before
        .rchunks_exact(BLOCK_SIZE)
        .zip(after.rchunks_exact(BLOCK_SIZE))
        .take_while(|(b, a)| b == a)
        .count()
        * BLOCK_SIZE;
    let common_tail = &after[after.len() - common_len..];
    common_tail
        .find_byte(b'\n')
        .map_or(0, |newline| common_len - newline - 1)
}

/// Persistent line interner + recent-blob token cache reused across all diffs of one blame.
pub(super) struct LineArena {
    bytes: Vec<u8>,
    spans: Vec<(u32, u32)>,
    indents: Vec<IndentLevel>,
    table: HashTable<Token>,
    hasher: DefaultHashBuilder,
    /// Line tokens of recently diffed blobs, so a parent's blob is not tokenized again when it
    /// becomes the newer side of a later diff.
    blobs: OidLru<TokenizedBlob>,
    before_tokens: Vec<Token>,
    after_tokens: Vec<Token>,
    diff: Diff,
}

impl LineArena {
    pub(super) fn new() -> Self {
        Self {
            bytes: Vec::with_capacity(256 * 1024),
            spans: Vec::with_capacity(8_192),
            indents: Vec::with_capacity(8_192),
            table: HashTable::with_capacity(16_384),
            hasher: DefaultHashBuilder::default(),
            blobs: OidLru::new(MAX_CACHED_TOKENS),
            before_tokens: Vec::new(),
            after_tokens: Vec::new(),
            diff: Diff::default(),
        }
    }

    fn reset_if_oversized(&mut self) {
        if self.spans.len() > MAX_ARENA_TOKENS || self.bytes.len() > MAX_ARENA_BYTES {
            self.bytes.clear();
            self.spans.clear();
            self.indents.clear();
            self.table.clear();
            self.blobs.clear();
        }
    }

    #[inline]
    fn intern(&mut self, line: &[u8]) -> Token {
        let hash = self.hasher.hash_one(line);
        let bytes = &self.bytes;
        let spans = &self.spans;
        if let Some(&token) = self.table.find(hash, |&t| {
            let (s, e) = spans[t.0 as usize];
            &bytes[s as usize..e as usize] == line
        }) {
            return token;
        }
        let token = Token(self.spans.len() as u32);
        let start = self.bytes.len() as u32;
        self.bytes.extend_from_slice(line);
        let end = self.bytes.len() as u32;
        self.spans.push((start, end));
        self.indents
            .push(IndentLevel::for_ascii_line(line.iter().copied(), 8));
        let bytes = &self.bytes;
        let spans = &self.spans;
        let hasher = &self.hasher;
        self.table.insert_unique(hash, token, |&t| {
            let (s, e) = spans[t.0 as usize];
            hasher.hash_one(&bytes[s as usize..e as usize])
        });
        token
    }

    /// The tokens of `new_data` (blob `oid`), from the cache when an earlier diff produced them.
    fn take_tokenized(&mut self, oid: Option<ObjectId>, new_data: &[u8]) -> TokenizedBlob {
        if let Some(cached) = oid.and_then(|oid| self.blobs.take(&oid)) {
            return cached;
        }
        let mut blob = TokenizedBlob {
            tokens: Vec::new(),
            line_ends: Vec::new(),
        };
        let mut pos = 0u32;
        for line in tokens_for_diffing(new_data).tokenize() {
            let tok = self.intern(line);
            blob.tokens.push(tok);
            pos += line.len() as u32;
            blob.line_ends.push(pos);
        }
        blob
    }

    /// Cache `blob` as the tokens of `oid`, when there is one.
    fn keep_tokenized(&mut self, oid: Option<ObjectId>, blob: TokenizedBlob) {
        if let Some(oid) = oid {
            let weight = blob.tokens.len().max(1);
            self.blobs.put(oid, blob, weight);
        }
    }

    /// Diff `old_data` (`prev_oid`) -> `new_data` (`oid`), reusing `oid`'s tokens when an earlier
    /// diff produced them, and building `prev_oid`'s tokens from them by copying the common
    /// prefix and tail and interning only the lines in between. Both stay cached afterwards.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn diff_blobs(
        &mut self,
        oid: Option<ObjectId>,
        prev_oid: Option<ObjectId>,
        old_data: &[u8],
        new_data: &[u8],
        algorithm: Algorithm,
        stats: &mut Statistics,
    ) -> Vec<Change> {
        self.reset_if_oversized();

        if old_data == new_data {
            return self.identical_blob_changes(oid, new_data, stats);
        }

        let trimmed = common_tail_bytes_to_trim(old_data, new_data);
        let old_keep = old_data.len() - trimmed;
        let new_keep = new_data.len() - trimmed;

        let after_blob = self.take_tokenized(oid, new_data);

        let after_len = if new_keep == 0 {
            0
        } else {
            after_blob
                .line_ends
                .partition_point(|&end| (end as usize) < new_keep)
                + 1
        };
        debug_assert!(after_len <= after_blob.tokens.len());
        debug_assert!(after_len == 0 || after_blob.line_ends[after_len - 1] as usize == new_keep);
        let total_after_lines = after_blob.tokens.len() as u32;

        self.after_tokens.clear();
        self.after_tokens
            .extend_from_slice(&after_blob.tokens[..after_len]);

        // Copy common-prefix tokens directly without re-hashing while keeping the full
        // untrimmed prefix in `before`/`after` so Myers cleanup record counts match Git.
        let prefix_bytes = common_prefix_line_bytes(&old_data[..old_keep], &new_data[..new_keep]);
        let prefix_lines = if prefix_bytes == 0 {
            0
        } else {
            after_blob.line_ends[..after_len].partition_point(|&end| (end as usize) < prefix_bytes)
                + 1
        };
        debug_assert!(
            prefix_lines == 0 || after_blob.line_ends[prefix_lines - 1] as usize == prefix_bytes
        );

        let tail_count = after_blob.tokens.len() - after_len;
        let mut new_ends = Vec::with_capacity(after_blob.line_ends.len());
        self.before_tokens.clear();
        self.before_tokens
            .extend_from_slice(&after_blob.tokens[..prefix_lines]);
        new_ends.extend_from_slice(&after_blob.line_ends[..prefix_lines]);

        let mut pos = prefix_bytes as u32;
        for line in tokens_for_diffing(&old_data[prefix_bytes..old_keep]).tokenize() {
            let tok = self.intern(line);
            self.before_tokens.push(tok);
            pos += line.len() as u32;
            new_ends.push(pos);
        }
        let before_len = self.before_tokens.len();

        // Splice the unchanged tail onto `prev_oid`'s token array without hashing it.
        if prev_oid.is_some() {
            let delta = old_keep as i64 - new_keep as i64;
            let mut before_blob_tokens = Vec::with_capacity(before_len + tail_count);
            before_blob_tokens.extend_from_slice(&self.before_tokens);
            before_blob_tokens.extend_from_slice(&after_blob.tokens[after_len..]);
            for &end in &after_blob.line_ends[after_len..] {
                new_ends.push((end as i64 + delta) as u32);
            }
            // The parent's tokens go in last, as the parent is usually diffed next.
            self.keep_tokenized(oid, after_blob);
            self.keep_tokenized(
                prev_oid,
                TokenizedBlob {
                    tokens: before_blob_tokens,
                    line_ends: new_ends,
                },
            );
        } else {
            self.keep_tokenized(oid, after_blob);
        }

        let before = &self.before_tokens[..before_len];
        let after = &self.after_tokens[..after_len];
        let num_tokens = self.spans.len() as u32;
        self.diff.compute_with(algorithm, before, after, num_tokens);
        let indents = &self.indents;
        self.diff.postprocess_with(
            before,
            after,
            IndentHeuristic::new(|t: Token| indents[t.0 as usize]),
        );

        let changes = collect_changes(&self.diff, total_after_lines);
        stats.blobs_diffed += 1;
        changes
    }

    /// The whole file unchanged, for byte-identical blobs. Those share one object id, so the
    /// token cache needs no update; it only saves counting the lines again.
    fn identical_blob_changes(
        &self,
        oid: Option<ObjectId>,
        new_data: &[u8],
        stats: &mut Statistics,
    ) -> Vec<Change> {
        let total_lines = match oid.and_then(|oid| self.blobs.get(&oid)) {
            Some(cached) => cached.tokens.len() as u32,
            None => tokens_for_diffing(new_data).tokenize().count() as u32,
        };
        stats.blobs_diffed += 1;
        if total_lines > 0 {
            vec![Change::Unchanged(0..total_lines)]
        } else {
            Vec::new()
        }
    }
}

fn common_prefix_line_bytes(old_slice: &[u8], new_slice: &[u8]) -> usize {
    let min_len = old_slice.len().min(new_slice.len());
    let mut eq = 0usize;
    while eq + 64 <= min_len && old_slice[eq..eq + 64] == new_slice[eq..eq + 64] {
        eq += 64;
    }
    while eq < min_len && old_slice[eq] == new_slice[eq] {
        eq += 1;
    }
    old_slice[..eq].rfind_byte(b'\n').map_or(0, |nl| nl + 1)
}

fn collect_changes(diff: &Diff, total_after_lines: u32) -> Vec<Change> {
    let mut last_seen_after_end = 0u32;
    let mut changes = Vec::new();
    for Hunk { before, after } in diff.hunks() {
        if after.start > last_seen_after_end {
            changes.push(Change::Unchanged(last_seen_after_end..after.start));
        }
        if !after.is_empty() {
            changes.push(Change::AddedOrReplaced(
                after.start..after.end,
                before.end - before.start,
            ));
        } else {
            changes.push(Change::Deleted(after.start, before.end - before.start));
        }
        last_seen_after_end = after.end;
    }
    if total_after_lines > last_seen_after_end {
        changes.push(Change::Unchanged(last_seen_after_end..total_after_lines));
    }
    changes
}
