// SPDX-License-Identifier: AGPL-3.0-or-later

//! Plain revision blame read in process through `ggl-blame`, matching `git blame --porcelain`.
//!
//! Git is the authority, so this module answers only what it can phrase identically to
//! `src/backend/queries/blame.ts`: plain revision blame (no `-w`, `-M`, `-C`, `--contents`,
//! or ignore-revs). Anything where Git's answer could differ declines with
//! [`ErrorKind::Unsupported`](crate::ErrorKind::Unsupported) and the caller falls back to the CLI:
//! shallow clones, replace refs, configured `blame.ignoreRevsFile` or `blame.showRoot`,
//! non-UTF-8 blobs or paths, unverified commit encodings, and unresolvable revisions (so Git
//! formats the canonical error message). What the product refuses on top of what `ggl-blame`
//! can do (symlinks, directories and gitlinks as targets, textconv drivers, and
//! `diff.indentHeuristic=false`) is in `refusals`. Files that count as binary for a diff, by
//! attribute or in an older version, are blamed line by line, as `git blame` does.

mod refusals;

use std::collections::{BTreeMap, BTreeSet};

use gix::bstr::ByteSlice;
use gix::odb::HeaderExt;

use crate::error::{Error, Result};
use crate::repository::{resolve_commit_in, Repo, Shallow};
use crate::stats::Mailmap;
use crate::text::{self, CommitText};

/// The largest file one blame read accepts (mirrors `MAX_BLAME_FILE_BYTES`).
pub const MAX_BLAME_FILE_BYTES: usize = 2 * 1024 * 1024;
/// The most lines one blame read accepts (mirrors `MAX_BLAME_LINES`).
pub const MAX_BLAME_LINES: usize = 25_000;
/// How far into a file the binary check scans for a NUL byte (mirrors `BINARY_SNIFF_BYTES`).
pub const BINARY_SNIFF_BYTES: usize = 8_000;

/// Parent blame target (`previous <hash> <path>` in porcelain output).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlamePrevious {
    pub hash: String,
    pub path: String,
}

/// Commit metadata keyed by hash (matches `GitBlameCommit`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub hash: String,
    pub author: String,
    pub author_mail: String,
    pub author_time: i64,
    pub author_tz: String,
    pub committer: String,
    pub committer_mail: String,
    pub committer_time: i64,
    pub committer_tz: String,
    pub summary: String,
    pub boundary: bool,
    pub uncommitted: bool,
    pub previous: Option<BlamePrevious>,
    pub filename: String,
}

/// One blamed line (matches `GitBlameLine`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub final_line: usize,
    pub orig_line: usize,
    pub content: String,
}

/// One contiguous blame band (matches `GitBlameHunk`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameHunk {
    pub commit_hash: String,
    pub start_line: usize,
    pub line_count: usize,
    pub orig_start_line: usize,
    pub filename: String,
    pub previous: Option<BlamePrevious>,
    pub lines: Vec<BlameLine>,
}

/// The non-error blame states (matches `GitBlameState`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BlameState {
    Lines,
    Empty,
    Binary,
    TooLarge,
    Untracked,
    Unborn,
}

/// Full blame result serialized across the Node-API boundary.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameResult {
    pub state: BlameState,
    pub commits: BTreeMap<String, BlameCommit>,
    pub hunks: Vec<BlameHunk>,
    pub resolved_rev: Option<String>,
    pub total_lines: usize,
}

fn decline(why: impl std::fmt::Display) -> Error {
    Error::unsupported(format!("blame: {why}"))
}

fn state_result(
    state: BlameState,
    resolved_rev: Option<String>,
    total_lines: usize,
) -> BlameResult {
    BlameResult {
        state,
        commits: BTreeMap::new(),
        hunks: Vec::new(),
        resolved_rev,
        total_lines,
    }
}

/// Blame `file_path` at committed revision `rev`.
pub fn read_blame(repo: &Repo, file_path: &str, rev: &str) -> Result<BlameResult> {
    if file_path.is_empty() || rev.is_empty() || rev.starts_with('-') {
        return Err(decline("invalid blame request arguments"));
    }

    let mut git = repo.borrow_for_blame();
    // Blame reads each tree and blob of its walk about once and keeps what it does reuse itself
    // (directory entries, and the blobs and line tokens of pending parents), so the shared object
    // cache would only add a copy and an eviction to every read.
    git.object_cache_size(0);
    text::ensure_utf8_output(&git)?;

    if has_replace_refs(&git)? {
        return Err(decline("repository has replace refs"));
    }
    if !Shallow::of(&git).is_empty() {
        return Err(decline("repository is a shallow clone"));
    }
    check_blame_config(&git)?;
    refusals::check_diff_config(&git)?;

    if rev == "HEAD" && is_unborn_head(&git)? {
        return Ok(state_result(BlameState::Unborn, None, 0));
    }

    let commit_id =
        resolve_commit_in(&git, rev).map_err(|_| decline(format!("cannot resolve rev '{rev}'")))?;
    let resolved_rev = commit_id.to_string();

    if let Some(early) = precheck_target_blob(&git, commit_id, rev, &resolved_rev, file_path)? {
        return Ok(early);
    }

    // Before the walk, so that none is wasted on a file that is declined anyway.
    refusals::check_text_conversion(&git, &BTreeSet::from([file_path.into()]))?;

    let diff_algorithm = git
        .diff_algorithm()
        .map_err(|e| decline(format!("unsupported diff.algorithm: {e}")))?;

    // Checked before anything is read from it: a wrong changed-path filter would hide the commit
    // that wrote a line, and a wrong parent would skip it.
    let checked = repo.commit_graph.checked(&git);
    let commit_graph = checked.as_ref().map(|(graph, _)| graph);
    let mut graph = git
        .revision_graph_with_commit_graph::<ggl_blame::CommitMetadata>(commit_graph)
        .map_err(|e| decline(format!("could not open revision graph: {e}")))?;
    let mut resource_cache = git
        .diff_resource_cache_for_tree_diff()
        .map_err(|e| decline(format!("could not prepare diff resource cache: {e}")))?;

    let bloom = checked.as_ref().and_then(|(_, stamp)| {
        let bloom = ggl_blame::BloomIndex::open(git.objects.store_ref().path(), git.object_hash())?;
        // Git replaced the file between the check and this read: drop the unchecked filters.
        repo.commit_graph
            .stamp_matches(&git, stamp)
            .then_some(bloom)
    });

    let options = ggl_blame::Options {
        diff_algorithm,
        ranges: ggl_blame::BlameRanges::WholeFile,
        since: None,
        rewrites: Some(gix::diff::Rewrites {
            copies: None,
            percentage: Some(0.5),
            limit: 1000,
            track_empty: false,
        }),
        // Records the names the file is followed to, for `refusals`.
        debug_track_path: true,
    };

    let outcome = ggl_blame::file_with_bloom(
        &git.objects,
        ggl_blame::Start::Commit(commit_id),
        &mut graph,
        &mut resource_cache,
        file_path.as_bytes().as_bstr(),
        options,
        bloom.as_ref(),
    )
    .map_err(|e| decline(format!("ggl-blame failed: {e}")))?;

    let older_names = refusals::older_names(&outcome, file_path.into());
    refusals::check_text_conversion(&git, &older_names)?;

    assemble_result(&git, &resolved_rev, file_path, outcome)
}

fn check_blame_config(git: &gix::Repository) -> Result<()> {
    let config = git.config_snapshot();
    if let Some(ignore_file) = config.string("blame.ignoreRevsFile") {
        if !ignore_file.is_empty() {
            return Err(decline("blame.ignoreRevsFile is configured"));
        }
    }
    if config.boolean("blame.showRoot").unwrap_or(false) {
        return Err(decline("blame.showRoot is enabled"));
    }
    Ok(())
}

fn precheck_target_blob(
    git: &gix::Repository,
    commit_id: gix::ObjectId,
    rev: &str,
    resolved_rev: &str,
    file_path: &str,
) -> Result<Option<BlameResult>> {
    let commit = git
        .find_commit(commit_id)
        .map_err(|e| decline(format!("could not load commit: {e}")))?;
    let tree = commit
        .tree()
        .map_err(|e| decline(format!("could not load commit tree: {e}")))?;
    let entry = tree
        .lookup_entry_by_path(file_path)
        .map_err(|e| decline(format!("could not look up path: {e}")))?;

    let Some(entry) = entry else {
        if rev == "HEAD" {
            return Ok(Some(state_result(
                BlameState::Untracked,
                Some(resolved_rev.to_string()),
                0,
            )));
        }
        return Err(decline("path does not exist at requested revision"));
    };

    refusals::check_target_kind(entry.mode().kind())?;

    let blob_id = entry.object_id();
    let header = git
        .objects
        .header(blob_id)
        .map_err(|e| decline(format!("could not inspect blob header: {e}")))?;
    if header.size() > MAX_BLAME_FILE_BYTES as u64 {
        return Ok(Some(state_result(
            BlameState::TooLarge,
            Some(resolved_rev.to_string()),
            0,
        )));
    }

    let object = git
        .find_object(blob_id)
        .map_err(|e| decline(format!("could not read target blob: {e}")))?;
    let bytes = &object.data;
    let total_lines = count_lines(bytes);
    if bytes[..bytes.len().min(BINARY_SNIFF_BYTES)].contains(&0) {
        return Ok(Some(state_result(
            BlameState::Binary,
            Some(resolved_rev.to_string()),
            total_lines,
        )));
    }
    if total_lines > MAX_BLAME_LINES {
        return Ok(Some(state_result(
            BlameState::TooLarge,
            Some(resolved_rev.to_string()),
            total_lines,
        )));
    }
    if total_lines == 0 {
        return Ok(Some(state_result(
            BlameState::Empty,
            Some(resolved_rev.to_string()),
            0,
        )));
    }
    if std::str::from_utf8(bytes).is_err() {
        return Err(decline("target blob is not valid UTF-8"));
    }
    Ok(None)
}

fn assemble_result(
    git: &gix::Repository,
    resolved_rev: &str,
    requested_path: &str,
    outcome: ggl_blame::Outcome,
) -> Result<BlameResult> {
    let raw_lines = split_blob_lines(&outcome.blob)?;
    if raw_lines.is_empty() {
        return Ok(state_result(
            BlameState::Empty,
            Some(resolved_rev.to_string()),
            0,
        ));
    }

    let mailmap = Mailmap::load(git)?;
    let mut commits: BTreeMap<String, BlameCommit> = BTreeMap::new();
    let mut hunks: Vec<BlameHunk> = Vec::with_capacity(outcome.entries.len());

    for entry in outcome.entries {
        let hash = entry.commit_id.to_string();
        let filename = match &entry.source_file_name {
            Some(name) => std::str::from_utf8(name.as_slice())
                .map_err(|_| decline("renamed source path is not UTF-8"))?
                .to_string(),
            None => requested_path.to_string(),
        };
        let previous = match entry.previous {
            Some((prev_oid, prev_path)) => {
                let path = std::str::from_utf8(prev_path.as_slice())
                    .map_err(|_| decline("previous path is not UTF-8"))?
                    .to_string();
                Some(BlamePrevious {
                    hash: prev_oid.to_string(),
                    path,
                })
            }
            None => None,
        };

        if !commits.contains_key(&hash) {
            let record = load_commit_record(
                git,
                entry.commit_id,
                &hash,
                &mailmap,
                entry.boundary,
                previous.clone(),
                filename.clone(),
            )?;
            commits.insert(hash.clone(), record);
        }

        let start = entry.start_in_blamed_file as usize;
        let orig_start = entry.start_in_source_file as usize;
        let count = entry.len.get() as usize;
        if start + count > raw_lines.len() {
            return Err(decline("blame entry extends past blamed blob lines"));
        }

        let mut lines = Vec::with_capacity(count);
        for offset in 0..count {
            lines.push(BlameLine {
                final_line: start + offset + 1,
                orig_line: orig_start + offset + 1,
                content: raw_lines[start + offset].to_string(),
            });
        }

        hunks.push(BlameHunk {
            commit_hash: hash,
            start_line: start + 1,
            line_count: count,
            orig_start_line: orig_start + 1,
            filename,
            previous,
            lines,
        });
    }

    Ok(BlameResult {
        state: BlameState::Lines,
        commits,
        hunks,
        resolved_rev: Some(resolved_rev.to_string()),
        total_lines: raw_lines.len(),
    })
}

fn load_commit_record(
    git: &gix::Repository,
    commit_id: gix::ObjectId,
    hash: &str,
    mailmap: &Mailmap,
    boundary: bool,
    previous: Option<BlamePrevious>,
    filename: String,
) -> Result<BlameCommit> {
    let commit = git
        .find_commit(commit_id)
        .map_err(|e| decline(format!("could not read blamed commit {hash}: {e}")))?;
    let text = CommitText::of(&commit)?;

    let author_sig = commit
        .author()
        .map_err(|e| decline(format!("could not decode author for {hash}: {e}")))?;
    let committer_sig = commit
        .committer()
        .map_err(|e| decline(format!("could not decode committer for {hash}: {e}")))?;

    let (author, author_mail) = mailmap.apply(
        text.decode(author_sig.name)?.into_owned(),
        text.decode(author_sig.email)?.into_owned(),
    )?;
    let (committer, committer_mail) = mailmap.apply(
        text.decode(committer_sig.name)?.into_owned(),
        text.decode(committer_sig.email)?.into_owned(),
    )?;

    let (author_time, author_tz) = parse_signature_time(&author_sig)?;
    let (committer_time, committer_tz) = parse_signature_time(&committer_sig)?;

    let raw_summary = blame_summary(commit.message_raw_sloppy(), hash);
    let summary = text.decode(&raw_summary)?.into_owned();

    Ok(BlameCommit {
        hash: hash.to_string(),
        author,
        author_mail,
        author_time,
        author_tz,
        committer,
        committer_mail,
        committer_time,
        committer_tz,
        summary,
        boundary,
        uncommitted: commit_id.is_null(),
        previous,
        filename,
    })
}

fn parse_signature_time(sig: &gix::actor::SignatureRef<'_>) -> Result<(i64, String)> {
    let parsed = sig
        .time()
        .map_err(|e| decline(format!("invalid commit signature time: {e}")))?;
    let raw = sig.time.trim();
    if let Some((_, tz)) = raw.split_once(' ') {
        let tz = tz.trim();
        if is_valid_tz(tz) {
            return Ok((parsed.seconds, tz.to_string()));
        }
    }
    Ok((parsed.seconds, format_tz_offset(parsed.offset)))
}

fn is_valid_tz(tz: &str) -> bool {
    let bytes = tz.as_bytes();
    bytes.len() == 5 && matches!(bytes[0], b'+' | b'-') && bytes[1..].iter().all(u8::is_ascii_digit)
}

fn format_tz_offset(offset_seconds: i32) -> String {
    let sign = if offset_seconds < 0 { '-' } else { '+' };
    let abs = offset_seconds.unsigned_abs();
    let hours = abs / 3600;
    let minutes = (abs % 3600) / 60;
    format!("{sign}{hours:02}{minutes:02}")
}

/// First non-blank line of the commit message verbatim (minus trailing `\r`), or `(<hash>)`
/// when the message has no non-whitespace line — matching `git blame --porcelain`'s `summary`.
fn blame_summary(message: &[u8], hash: &str) -> Vec<u8> {
    for raw_line in message.split(|&b| b == b'\n') {
        let line = raw_line.strip_suffix(b"\r").unwrap_or(raw_line);
        if line.iter().any(|&b| !matches!(b, b' ' | b'\t' | b'\r')) {
            return line.to_vec();
        }
    }
    format!("({hash})").into_bytes()
}

fn count_lines(bytes: &[u8]) -> usize {
    if bytes.is_empty() {
        return 0;
    }
    let newlines = bytes.iter().filter(|&&b| b == b'\n').count();
    if bytes.last() == Some(&b'\n') {
        newlines
    } else {
        newlines + 1
    }
}

fn split_blob_lines(bytes: &[u8]) -> Result<Vec<&str>> {
    let text = std::str::from_utf8(bytes).map_err(|_| decline("blob is not valid UTF-8"))?;
    if text.is_empty() {
        return Ok(Vec::new());
    }
    let mut lines = Vec::new();
    let mut start = 0usize;
    for (idx, b) in text.bytes().enumerate() {
        if b == b'\n' {
            let line = &text[start..idx];
            lines.push(line.strip_suffix('\r').unwrap_or(line));
            start = idx + 1;
        }
    }
    if start < text.len() {
        let line = &text[start..];
        lines.push(line.strip_suffix('\r').unwrap_or(line));
    }
    Ok(lines)
}

fn is_unborn_head(git: &gix::Repository) -> Result<bool> {
    if git.head_id().is_ok() {
        return Ok(false);
    }
    let head = git
        .find_reference("HEAD")
        .map_err(|e| decline(format!("HEAD: {e}")))?;
    let gix::refs::TargetRef::Symbolic(target) = head.target() else {
        return Err(decline("detached HEAD resolves to no commit"));
    };
    let target = target.as_bstr().to_string();
    match git.try_find_reference(target.as_str()) {
        Ok(None) => Ok(true),
        Ok(Some(_)) => Err(decline("HEAD resolves to no commit")),
        Err(e) => Err(decline(format!("{target}: {e}"))),
    }
}

fn has_replace_refs(git: &gix::Repository) -> Result<bool> {
    let platform = git
        .references()
        .map_err(|e| decline(format!("could not read references: {e}")))?;
    let mut iter = platform
        .prefixed("refs/replace/")
        .map_err(|e| decline(format!("could not read replace refs: {e}")))?;
    match iter.next() {
        None => Ok(false),
        Some(Ok(_)) => Ok(true),
        Some(Err(e)) => Err(decline(format!("could not read replace refs: {e}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blame_summary_matches_git_porcelain() {
        let hash = "a".repeat(40);
        assert_eq!(blame_summary(b"", &hash), format!("({hash})").into_bytes());
        assert_eq!(
            blame_summary(b"   \t\n  \r\n", &hash),
            format!("({hash})").into_bytes()
        );
        assert_eq!(
            blame_summary(b"\n\nfirst line\nsecond line\n\nbody", &hash),
            b"first line"
        );
        assert_eq!(blame_summary(b"   \nfirst\r\nsecond", &hash), b"first");
        assert_eq!(
            blame_summary(b"  leading spaces  \nsecond", &hash),
            b"  leading spaces  "
        );
    }

    #[test]
    fn count_and_split_lines_handle_lf_crlf_and_no_trailing_newline() {
        assert_eq!(count_lines(b""), 0);
        assert_eq!(count_lines(b"one"), 1);
        assert_eq!(count_lines(b"one\n"), 1);
        assert_eq!(count_lines(b"one\ntwo"), 2);
        assert_eq!(count_lines(b"one\r\ntwo\r\n"), 2);

        assert_eq!(split_blob_lines(b"").unwrap(), Vec::<&str>::new());
        assert_eq!(
            split_blob_lines(b"one\r\ntwo\nthree").unwrap(),
            vec!["one", "two", "three"]
        );
    }
}
