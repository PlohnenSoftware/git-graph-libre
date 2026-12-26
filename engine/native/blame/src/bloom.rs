// SPDX-License-Identifier: AGPL-3.0-or-later

//! Clean-room reader for Git commit-graph changed-path Bloom filters (`BIDX` / `BDAT`).
//!
//! Implemented from scratch in pure Rust from Git's documented `commit-graph` binary
//! format specification (chunks `OIDF`, `OIDL`, `BIDX`, `BDAT`) and the public-domain
//! `MurmurHash3` 32-bit hash function (Austin Appleby). Uses no `unsafe` code and no C
//! dependencies.
//!
//! Safety contract: [`BloomIndex::maybe_changed`] returns `false` **only** when a
//! validated commit-graph layer proves that the path (or one of its parent directory
//! prefixes) was NOT modified between the commit and its first parent. On any missing,
//! malformed, truncated, or unsupported layer (including version-1 Bloom filters when a
//! path contains bytes `>= 0x80`), it conservatively returns `true`.

use std::cmp::Ordering;
use std::path::Path;

use smallvec::SmallVec;

const CGPH_MAGIC: &[u8; 4] = b"CGPH";
const CGPH_VERSION: u8 = 1;
const CHUNK_OIDF: [u8; 4] = *b"OIDF";
const CHUNK_OIDL: [u8; 4] = *b"OIDL";
const CHUNK_BIDX: [u8; 4] = *b"BIDX";
const CHUNK_BDAT: [u8; 4] = *b"BDAT";
const FANOUT_LEN: usize = 256 * 4;
const BDAT_HEADER_LEN: usize = 12;

/// First MurmurHash3-32 seed defined by the Git commit-graph changed-path Bloom format.
const BLOOM_SEED0: u32 = 0x293a_e76f;
/// Second MurmurHash3-32 seed defined by the Git commit-graph changed-path Bloom format.
const BLOOM_SEED1: u32 = 0x7e64_6e2c;

/// A double-hashed Bloom probe key for one path or parent-directory prefix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BloomKey {
    hash0: u32,
    hash1: u32,
}

impl BloomKey {
    /// Compute the changed-path Bloom key for a single slash-separated path component prefix.
    pub fn from_bytes(path: &[u8]) -> Self {
        Self {
            hash0: murmur3_32(BLOOM_SEED0, path),
            hash1: murmur3_32(BLOOM_SEED1, path),
        }
    }

    #[inline]
    fn matches(self, filter: &[u8], num_hashes: u32) -> bool {
        let bit_len = (filter.len() as u64) * 8;
        if bit_len == 0 {
            return true;
        }
        for i in 0..num_hashes {
            let h = self.hash0.wrapping_add(i.wrapping_mul(self.hash1));
            let bit = (h as u64 % bit_len) as usize;
            if (filter[bit >> 3] & (1u8 << (bit & 7))) == 0 {
                return false;
            }
        }
        true
    }
}

/// Precomputed Bloom probe keys for a repository-relative file path and every parent directory.
#[derive(Debug, Clone)]
pub struct BloomPathKeys {
    keys: SmallVec<[BloomKey; 8]>,
    has_non_ascii: bool,
}

impl BloomPathKeys {
    /// Build probe keys for `path` and every ancestor directory prefix (`"a/b/c"` -> `"a/b/c"`, `"a/b"`, `"a"`).
    pub fn from_path(path: &[u8]) -> Self {
        let trimmed = trim_slashes(path);
        let has_non_ascii = trimmed.iter().any(|&b| b >= 0x80);
        let mut keys = SmallVec::new();
        if !trimmed.is_empty() {
            let mut cur = trimmed;
            loop {
                keys.push(BloomKey::from_bytes(cur));
                match cur.iter().rposition(|&b| b == b'/') {
                    Some(slash) if slash > 0 => cur = &cur[..slash],
                    _ => break,
                }
            }
        }
        Self {
            keys,
            has_non_ascii,
        }
    }
}

struct BloomLayerData {
    hash_version: u32,
    num_hashes: u32,
    bidx_start: usize,
    bdat_payload_start: usize,
    bdat_payload_len: usize,
}

struct CommitGraphLayer {
    bytes: Vec<u8>,
    hash_len: usize,
    oidf_start: usize,
    oidl_start: usize,
    num_commits: usize,
    bloom: Option<BloomLayerData>,
}

impl CommitGraphLayer {
    fn parse(bytes: Vec<u8>, expected_hash_kind: gix_hash::Kind) -> Option<Self> {
        let (expected_hash_version, hash_len) = match expected_hash_kind.len_in_bytes() {
            20 => (1u8, 20usize),
            32 => (2u8, 32usize),
            _ => return None,
        };
        if bytes.len() < 8 {
            return None;
        }
        if &bytes[0..4] != CGPH_MAGIC
            || bytes[4] != CGPH_VERSION
            || bytes[5] != expected_hash_version
        {
            return None;
        }
        let chunk_count = bytes[6] as usize;
        // Table of contents has (chunk_count + 1) entries of 12 bytes starting at offset 8.
        let toc_end = 8usize.checked_add(chunk_count.checked_add(1)?.checked_mul(12)?)?;
        if toc_end > bytes.len() {
            return None;
        }

        let mut oidf_range = None;
        let mut oidl_range = None;
        let mut bidx_range = None;
        let mut bdat_range = None;

        for idx in 0..chunk_count {
            let entry_off = 8 + idx * 12;
            let next_off = entry_off + 12;
            let id: [u8; 4] = bytes[entry_off..entry_off + 4].try_into().ok()?;
            let start = read_be_u64(&bytes, entry_off + 4)? as usize;
            let end = read_be_u64(&bytes, next_off + 4)? as usize;
            if start < toc_end || end < start || end > bytes.len() {
                return None;
            }
            match id {
                CHUNK_OIDF => oidf_range = Some((start, end)),
                CHUNK_OIDL => oidl_range = Some((start, end)),
                CHUNK_BIDX => bidx_range = Some((start, end)),
                CHUNK_BDAT => bdat_range = Some((start, end)),
                _ => {}
            }
        }

        let (oidf_start, oidf_end) = oidf_range?;
        let (oidl_start, oidl_end) = oidl_range?;
        if oidf_end - oidf_start != FANOUT_LEN {
            return None;
        }
        let mut prev_fanout = 0u32;
        for i in 0..256 {
            let val = read_be_u32(&bytes, oidf_start + i * 4)?;
            if val < prev_fanout {
                return None;
            }
            prev_fanout = val;
        }
        let num_commits = prev_fanout as usize;
        if oidl_end - oidl_start != num_commits.checked_mul(hash_len)? {
            return None;
        }

        let bloom = parse_bloom_chunks(&bytes, num_commits, bidx_range, bdat_range);
        Some(Self {
            bytes,
            hash_len,
            oidf_start,
            oidl_start,
            num_commits,
            bloom,
        })
    }

    fn find_commit_index(&self, oid_bytes: &[u8]) -> Option<usize> {
        if oid_bytes.len() != self.hash_len || self.num_commits == 0 {
            return None;
        }
        let first = oid_bytes[0] as usize;
        let lo = if first == 0 {
            0usize
        } else {
            read_be_u32(&self.bytes, self.oidf_start + (first - 1) * 4)? as usize
        };
        let hi = read_be_u32(&self.bytes, self.oidf_start + first * 4)? as usize;
        if lo >= hi || hi > self.num_commits {
            return None;
        }
        let mut left = lo;
        let mut right = hi;
        while left < right {
            let mid = left + (right - left) / 2;
            let off = self.oidl_start + mid * self.hash_len;
            match self.bytes[off..off + self.hash_len].cmp(oid_bytes) {
                Ordering::Equal => return Some(mid),
                Ordering::Less => left = mid + 1,
                Ordering::Greater => right = mid,
            }
        }
        None
    }

    fn maybe_changed_at(&self, index: usize, keys: &BloomPathKeys) -> bool {
        let Some(ref bloom) = self.bloom else {
            return true;
        };
        if bloom.hash_version == 1 && keys.has_non_ascii {
            return true;
        }
        if keys.keys.is_empty() {
            return true;
        }
        let Some(filter) = self.filter_at(bloom, index) else {
            return true;
        };
        match filter {
            // An empty filter, or Git's one-byte "too many changes" filter: maybe changed.
            [] | [0xff] => true,
            // Git's one-byte filter for a commit that changed no paths.
            [0x00] => false,
            _ => keys
                .keys
                .iter()
                .all(|key| key.matches(filter, bloom.num_hashes)),
        }
    }

    /// The `BDAT` filter bytes of the commit at `index`, or `None` when `BIDX` is unreadable
    /// or points outside the payload (the caller then treats the path as maybe changed).
    fn filter_at(&self, bloom: &BloomLayerData, index: usize) -> Option<&[u8]> {
        let start = if index == 0 {
            0
        } else {
            read_be_u32(&self.bytes, bloom.bidx_start + (index - 1) * 4)? as usize
        };
        let end = read_be_u32(&self.bytes, bloom.bidx_start + index * 4)? as usize;
        if end < start || end > bloom.bdat_payload_len {
            return None;
        }
        Some(&self.bytes[bloom.bdat_payload_start + start..bloom.bdat_payload_start + end])
    }
}

fn parse_bloom_chunks(
    bytes: &[u8],
    num_commits: usize,
    bidx_range: Option<(usize, usize)>,
    bdat_range: Option<(usize, usize)>,
) -> Option<BloomLayerData> {
    let (bidx_start, bidx_end) = bidx_range?;
    let (bdat_start, bdat_end) = bdat_range?;
    if bidx_end - bidx_start != num_commits.checked_mul(4)? {
        return None;
    }
    if bdat_end - bdat_start < BDAT_HEADER_LEN {
        return None;
    }
    let hash_version = read_be_u32(bytes, bdat_start)?;
    let num_hashes = read_be_u32(bytes, bdat_start + 4)?;
    let _bits_per_entry = read_be_u32(bytes, bdat_start + 8)?;
    if !matches!(hash_version, 1 | 2) || num_hashes == 0 || num_hashes > 32 {
        return None;
    }
    let payload_start = bdat_start + BDAT_HEADER_LEN;
    let payload_len = bdat_end - payload_start;
    if num_commits > 0 {
        let last_end = read_be_u32(bytes, bidx_start + (num_commits - 1) * 4)? as usize;
        if last_end > payload_len {
            return None;
        }
    }
    Some(BloomLayerData {
        hash_version,
        num_hashes,
        bidx_start,
        bdat_payload_start: payload_start,
        bdat_payload_len: payload_len,
    })
}

/// Loaded commit-graph changed-path Bloom filter index (single graph or split chain).
pub struct BloomIndex {
    /// Layers stored newest-first (tip of chain at index 0) so recent commits resolve first.
    layers: Vec<CommitGraphLayer>,
}

impl BloomIndex {
    /// Load changed-path Bloom filters from `<objects_dir>/info/commit-graph` or, without that file,
    /// `<objects_dir>/info/commit-graphs/commit-graph-chain`: the choice Git and gitoxide make, so
    /// that a caller that had gitoxide check the file reads the one that was checked.
    ///
    /// Returns `None` if no valid commit-graph with at least one `BIDX`/`BDAT` layer exists.
    pub fn open(objects_dir: &Path, hash_kind: gix_hash::Kind) -> Option<Self> {
        let info_dir = objects_dir.join("info");
        let single_path = info_dir.join("commit-graph");
        if !single_path.exists() {
            let graphs_dir = info_dir.join("commit-graphs");
            let chain_text = std::fs::read_to_string(graphs_dir.join("commit-graph-chain")).ok()?;
            return Self::load_chain(&graphs_dir, &chain_text, hash_kind);
        }
        let bytes = std::fs::read(&single_path).ok()?;
        let layer = CommitGraphLayer::parse(bytes, hash_kind)?;
        layer.bloom.as_ref()?;
        Some(Self {
            layers: vec![layer],
        })
    }

    fn load_chain(graphs_dir: &Path, chain_text: &str, hash_kind: gix_hash::Kind) -> Option<Self> {
        let mut layers = Vec::new();
        for raw_line in chain_text.lines() {
            let hash = raw_line.trim();
            if hash.is_empty() {
                continue;
            }
            if !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            let file_path = graphs_dir.join(format!("graph-{hash}.graph"));
            let bytes = std::fs::read(&file_path).ok()?;
            let layer = CommitGraphLayer::parse(bytes, hash_kind)?;
            layers.push(layer);
        }
        if layers.is_empty() || !layers.iter().any(|l| l.bloom.is_some()) {
            return None;
        }
        // Reverse so tip (most recent) layer is searched first.
        layers.reverse();
        Some(Self { layers })
    }

    /// Return `false` if the commit-graph proves `commit_id` did **not** change `keys`
    /// relative to its first parent; `true` if it may have changed (or is unknown).
    pub fn maybe_changed(&self, commit_id: &gix_hash::oid, keys: &BloomPathKeys) -> bool {
        let oid_bytes = commit_id.as_bytes();
        for layer in &self.layers {
            if let Some(index) = layer.find_commit_index(oid_bytes) {
                return layer.maybe_changed_at(index, keys);
            }
        }
        true
    }
}

fn trim_slashes(mut path: &[u8]) -> &[u8] {
    while let Some(rest) = path.strip_prefix(b"/") {
        path = rest;
    }
    while let Some(rest) = path.strip_suffix(b"/") {
        path = rest;
    }
    path
}

#[inline]
fn read_be_u32(bytes: &[u8], offset: usize) -> Option<u32> {
    let slice: [u8; 4] = bytes.get(offset..offset + 4)?.try_into().ok()?;
    Some(u32::from_be_bytes(slice))
}

#[inline]
fn read_be_u64(bytes: &[u8], offset: usize) -> Option<u64> {
    let slice: [u8; 8] = bytes.get(offset..offset + 8)?.try_into().ok()?;
    Some(u64::from_be_bytes(slice))
}

/// Public-domain `MurmurHash3` 32-bit (Austin Appleby), unsigned byte input.
#[inline]
fn murmur3_32(seed: u32, data: &[u8]) -> u32 {
    const C1: u32 = 0xcc9e_2d51;
    const C2: u32 = 0x1b87_3593;
    const R1: u32 = 15;
    const R2: u32 = 13;
    const M: u32 = 5;
    const N: u32 = 0xe654_6b64;

    let mut hash = seed;
    let (chunks, remainder) = data.as_chunks::<4>();

    for &chunk in chunks {
        let mut k = u32::from_le_bytes(chunk);
        k = k.wrapping_mul(C1);
        k = k.rotate_left(R1);
        k = k.wrapping_mul(C2);

        hash ^= k;
        hash = hash.rotate_left(R2);
        hash = hash.wrapping_mul(M).wrapping_add(N);
    }

    let mut tail = 0u32;
    if remainder.len() >= 3 {
        tail ^= (remainder[2] as u32) << 16;
    }
    if remainder.len() >= 2 {
        tail ^= (remainder[1] as u32) << 8;
    }
    if !remainder.is_empty() {
        tail ^= remainder[0] as u32;
        tail = tail.wrapping_mul(C1);
        tail = tail.rotate_left(R1);
        tail = tail.wrapping_mul(C2);
        hash ^= tail;
    }

    hash ^= data.len() as u32;
    hash ^= hash >> 16;
    hash = hash.wrapping_mul(0x85eb_ca6b);
    hash ^= hash >> 13;
    hash = hash.wrapping_mul(0xc2b2_ae35);
    hash ^= hash >> 16;
    hash
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn murmur3_32_matches_reference_vectors() {
        // Standard MurmurHash3 x86_32 test vectors.
        assert_eq!(murmur3_32(0, b""), 0x0000_0000);
        assert_eq!(murmur3_32(1, b""), 0x514e_28b7);
        assert_eq!(murmur3_32(0, b"a"), 0x3c25_69b2);
        assert_eq!(murmur3_32(0, b"ab"), 0x9bbf_d75f);
        assert_eq!(murmur3_32(0, b"abc"), 0xb3dd_93fa);
        assert_eq!(murmur3_32(0, b"abcd"), 0x43ed_676a);
        assert_eq!(murmur3_32(0, b"hello"), 0x248b_fa47);
        assert_eq!(murmur3_32(0x9747_b28c, b"hello"), 0x5d7f_56e8);
    }

    #[test]
    fn bloom_path_keys_collect_every_prefix() {
        let keys = BloomPathKeys::from_path(b"src/webview/main.ts");
        assert!(!keys.has_non_ascii);
        assert_eq!(keys.keys.len(), 3);
        assert_eq!(keys.keys[0], BloomKey::from_bytes(b"src/webview/main.ts"));
        assert_eq!(keys.keys[1], BloomKey::from_bytes(b"src/webview"));
        assert_eq!(keys.keys[2], BloomKey::from_bytes(b"src"));

        let non_ascii = BloomPathKeys::from_path("dïr/fïle.txt".as_bytes());
        assert!(non_ascii.has_non_ascii);
        assert_eq!(non_ascii.keys.len(), 2);
    }

    #[test]
    fn real_git_commit_graph_single_and_split_filters_work() {
        let dir = tempfile::tempdir().unwrap();
        let run = |args: &[&str]| {
            let out = Command::new("git")
                .args(args)
                .current_dir(dir.path())
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "test@example.com")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_COMMITTER_EMAIL", "test@example.com")
                .output()
                .expect("git must be available");
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8(out.stdout).unwrap().trim().to_string()
        };

        run(&["init", "-q", "-b", "main"]);
        run(&["config", "commit.gpgsign", "false"]);

        std::fs::create_dir_all(dir.path().join("a/b")).unwrap();
        std::fs::write(dir.path().join("a/b/target.txt"), "one\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "c1"]);
        let c1 = gix_hash::ObjectId::from_hex(run(&["rev-parse", "HEAD"]).as_bytes()).unwrap();

        // Unrelated commit in a completely different directory.
        std::fs::write(dir.path().join("unrelated.txt"), "u1\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "c2"]);
        let c2 = gix_hash::ObjectId::from_hex(run(&["rev-parse", "HEAD"]).as_bytes()).unwrap();

        // Commit modifying target.txt.
        std::fs::write(dir.path().join("a/b/target.txt"), "one\ntwo\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "c3"]);
        let c3 = gix_hash::ObjectId::from_hex(run(&["rev-parse", "HEAD"]).as_bytes()).unwrap();

        // Single commit-graph with --changed-paths.
        run(&["commit-graph", "write", "--reachable", "--changed-paths"]);
        let objects_dir = dir.path().join(".git/objects");
        let idx = BloomIndex::open(&objects_dir, gix_hash::Kind::Sha1)
            .expect("single commit-graph with changed-paths must load");
        let target_keys = BloomPathKeys::from_path(b"a/b/target.txt");
        let unrelated_keys = BloomPathKeys::from_path(b"unrelated.txt");

        // c3 changed target.txt, did NOT change unrelated.txt.
        assert!(idx.maybe_changed(&c3, &target_keys));
        assert!(!idx.maybe_changed(&c3, &unrelated_keys));
        // c2 changed unrelated.txt, did NOT change target.txt.
        assert!(!idx.maybe_changed(&c2, &target_keys));
        assert!(idx.maybe_changed(&c2, &unrelated_keys));
        // c1 is root (changed target.txt).
        assert!(idx.maybe_changed(&c1, &target_keys));

        // Now add another commit and write a split commit-graph chain.
        std::fs::write(dir.path().join("unrelated.txt"), "u1\nu2\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "c4"]);
        let c4 = gix_hash::ObjectId::from_hex(run(&["rev-parse", "HEAD"]).as_bytes()).unwrap();
        run(&[
            "commit-graph",
            "write",
            "--reachable",
            "--changed-paths",
            "--split=no-merge",
        ]);
        let split_idx = BloomIndex::open(&objects_dir, gix_hash::Kind::Sha1)
            .expect("split commit-graph chain must load");
        assert!(!split_idx.maybe_changed(&c4, &target_keys));
        assert!(split_idx.maybe_changed(&c4, &unrelated_keys));
        assert!(split_idx.maybe_changed(&c3, &target_keys));
        assert!(!split_idx.maybe_changed(&c2, &target_keys));

        // When both a single commit-graph file (without Bloom chunks) and a split chain (with
        // Bloom chunks) are present, `BloomIndex::open` must prefer the single file and return
        // `None`, matching Git and gitoxide rather than reading an unchecked split chain.
        let graphs_dir = objects_dir.join("info/commit-graphs");
        let saved_dir = objects_dir.join("info/commit-graphs-saved");
        std::fs::rename(&graphs_dir, &saved_dir).unwrap();
        run(&["commit-graph", "write", "--reachable"]);
        std::fs::rename(&saved_dir, &graphs_dir).unwrap();
        assert!(
            BloomIndex::open(&objects_dir, gix_hash::Kind::Sha1).is_none(),
            "single commit-graph without Bloom must not fall through to split chain"
        );
    }

    #[test]
    #[cfg(feature = "sha256")]
    fn sha256_commit_graph_filters_work_and_other_kinds_decline() {
        let dir = tempfile::tempdir().unwrap();
        let run = |args: &[&str]| {
            let out = Command::new("git")
                .args(args)
                .current_dir(dir.path())
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "test@example.com")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_COMMITTER_EMAIL", "test@example.com")
                .output()
                .expect("git must be available");
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8(out.stdout).unwrap().trim().to_string()
        };

        // A git without SHA-256 repositories cannot build this fixture; skip rather than fail.
        let probe = Command::new("git")
            .args(["init", "-q", "-b", "main", "--object-format=sha256"])
            .current_dir(dir.path())
            .output()
            .expect("git must be available");
        if !probe.status.success() {
            eprintln!("skipping: this git does not support --object-format=sha256");
            return;
        }
        run(&["config", "commit.gpgsign", "false"]);

        std::fs::write(dir.path().join("target.txt"), "one\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "c1"]);

        std::fs::write(dir.path().join("unrelated.txt"), "u1\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "c2"]);
        let c2 = gix_hash::ObjectId::from_hex(run(&["rev-parse", "HEAD"]).as_bytes()).unwrap();
        assert_eq!(c2.to_string().len(), 64, "the fixture really is SHA-256");

        run(&["commit-graph", "write", "--reachable", "--changed-paths"]);
        let objects_dir = dir.path().join(".git/objects");
        let idx = BloomIndex::open(&objects_dir, gix_hash::Kind::Sha256)
            .expect("a SHA-256 commit-graph with changed-paths must load");
        let target_keys = BloomPathKeys::from_path(b"target.txt");
        let unrelated_keys = BloomPathKeys::from_path(b"unrelated.txt");
        assert!(!idx.maybe_changed(&c2, &target_keys));
        assert!(idx.maybe_changed(&c2, &unrelated_keys));

        // The same file under the other hash kind is a version this reader must not guess at:
        // it declines (`None`), so blame falls back to reading the commits themselves.
        assert!(
            BloomIndex::open(&objects_dir, gix_hash::Kind::Sha1).is_none(),
            "a SHA-256 commit-graph must decline under the SHA-1 kind"
        );
    }
}
