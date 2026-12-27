// SPDX-License-Identifier: AGPL-3.0-or-later
//! The Find dialogue's commit search, reproducing what the `git` CLI backend does.
//!
//! This is deliberately *not* the engine's original `log::search_history`, which matched a regular
//! expression against commit messages across every ref. This project's search is a different
//! question, and wiring the regex one would have changed what users see, so it was removed instead:
//!
//! | | this search | `log::search_history` (removed) |
//! | --- | --- | --- |
//! | message match | literal substring, case-insensitive | regular expression |
//! | author match | yes, literal substring | no |
//! | hash match | yes, abbreviated hashes resolve | no |
//! | refs searched | the ones the view is showing | every ref, always |
//! | author filter | honoured | ignored |
//! | ordering | position in the graph's own walk | commit date, newest first |
//!
//! The CLI reaches the answer with four `git log` invocations run together — a literal
//! `--fixed-strings --grep`, an `--author`, a hash lookup, and one unbounded walk that numbers
//! every commit. That numbering is the `loadCount` each result carries: "how far into the graph
//! you would have to load to reach this commit". Everything here is one walk instead of four
//! processes, producing the same three match sets and the same numbering.

use std::collections::HashMap;

use crate::error::{Result, ResultExt};
use crate::log;
use crate::refs::read_refs;
use crate::repository::{Repo, Shallow};
use crate::stats::Mailmap;
use crate::text::{self, CommitText};
use crate::types::{GitSearchResult, RefReadOptions, SearchOptions};

/// A query that could be an abbreviated object id. Mirrors the CLI's `/^[0-9a-f]{4,64}$/i`, which
/// is what decides whether the hash lookup runs at all. The upper end is the full length of a
/// SHA-256 object name; SHA-1 names stop at 40.
fn is_hash_like(query: &str) -> bool {
    let length = query.len();
    (4..=64).contains(&length) && query.chars().all(|c| c.is_ascii_hexdigit())
}

/// The tips the search walks, which are the refs the *view is showing* rather than everything.
///
/// The CLI builds these as `--branches`, plus `--tags` and `--remotes` when those are shown, with
/// hidden remotes excluded. Two absences are deliberate and both are the CLI's: `HEAD` is not a
/// tip, so a detached HEAD's own commits are not searched, and neither is the stash.
fn search_tips(repo: &Repo, options: &SearchOptions) -> Result<Vec<gix::ObjectId>> {
    // An explicit selection (branches and/or tags chosen in the dropdowns) replaces the lot, which
    // is what the CLI's `refArgs` does when it has any selected refs.
    if let Some(branches) = &options.branches {
        return log::resolve_tips(repo, branches);
    }

    let ref_options = RefReadOptions {
        show_remote_branches: options.show_remote_branches,
        // `--remotes` lists non-symbolic remote refs; a symbolic `origin/HEAD` aliases a branch
        // that is already a tip in its own right, so including it would only duplicate work.
        show_remote_heads: false,
        hide_remotes: options.hide_remotes.clone(),
        // Search answers for the refs the caller selected, hidden branches included: hiding
        // is a graph-display choice, and the CLI search applies no such filter either.
        hide_branches: Vec::new(),
    };
    let snapshot = read_refs(repo, &ref_options)?;

    let mut revisions: Vec<String> = Vec::new();
    revisions.extend(snapshot.ref_data.heads.iter().map(|head| head.hash.clone()));
    if options.show_tags {
        revisions.extend(snapshot.ref_data.tags.iter().map(|tag| tag.hash.clone()));
    }
    if options.show_remote_branches {
        revisions.extend(
            snapshot
                .ref_data
                .remotes
                .iter()
                .map(|remote| remote.hash.clone()),
        );
    }
    log::resolve_tips(repo, &revisions)
}

/// The commit author's name and email as the view shows them.
fn author_identity(
    text: CommitText,
    author: &gix::actor::SignatureRef<'_>,
    mailmap: Option<&Mailmap>,
) -> Result<(String, String)> {
    let name = text.decode(author.name)?.into_owned();
    let email = text.decode(author.email)?.into_owned();
    match mailmap {
        Some(mailmap) => mailmap.apply(name, email),
        None => Ok((name, email)),
    }
}

/// Does this commit's author line, as Git prints it, contain the query?
///
/// ### Deviation
///
/// git's `--author` matches the whole `author Name <email> <timestamp> <tz>` header, so a query of
/// bare digits can match a commit's timestamp there and not here. Matching the rendered timestamp
/// would mean reproducing git's date formatting exactly, which is a larger risk than the case it
/// covers: this matches `Name <email>`, which is every realistic author query.
fn author_contains(
    text: CommitText,
    author: &gix::actor::SignatureRef<'_>,
    mailmap: Option<&Mailmap>,
    needle_lower: &str,
) -> Result<bool> {
    let (name, email) = author_identity(text, author, mailmap)?;
    let haystack = format!("{name} <{email}>").to_lowercase();
    Ok(haystack.contains(needle_lower))
}

/// One commit rendered into the result shape, at the position the walk gave it.
fn to_result(
    commit: &gix::Commit<'_>,
    shallow: &Shallow,
    load_count: u32,
    use_author_date: bool,
    mailmap: Option<&Mailmap>,
) -> Result<GitSearchResult> {
    let author = commit
        .author()
        .git_ctx("Could not decode the commit author")?;
    let text = CommitText::of(commit)?;
    let date = if use_author_date {
        author.time().map(|time| time.seconds).unwrap_or(0)
    } else {
        commit
            .committer()
            .git_ctx("Could not decode the commit committer")?
            .time()
            .map(|time| time.seconds)
            .unwrap_or(0)
    };
    let (name, email) = author_identity(text, &author, mailmap)?;
    Ok(GitSearchResult {
        hash: commit.id().detach().to_string(),
        parents: shallow
            .parents(commit)
            .iter()
            .map(ToString::to_string)
            .collect(),
        author: name,
        email,
        date,
        // The subject alone, which is what `%s` prints and what the dialogue lists. The match above
        // ran against the whole message, exactly as `--grep` does.
        message: text.subject(commit)?,
        load_count,
    })
}

/// The match sets and the numbering one walk produces, built up commit by commit.
///
/// These are the three results the CLI produces with separate `git log` runs. Each match set is
/// capped at `max_results` on its own, because each of the CLI's runs carries its own `--max-count`;
/// the merge afterwards re-slices the union.
struct Scan<'a> {
    options: &'a SearchOptions,
    shallow: &'a Shallow,
    needle: &'a str,
    author_patterns: Option<log::AuthorPatterns<'a>>,
    mailmap: Option<&'a Mailmap>,
    limit: usize,
    message_hits: Vec<GitSearchResult>,
    author_hits: Vec<GitSearchResult>,
    positions: HashMap<String, u32>,
    position: u32,
}

impl<'a> Scan<'a> {
    fn new(
        options: &'a SearchOptions,
        shallow: &'a Shallow,
        needle: &'a str,
        limit: usize,
        mailmap: Option<&'a Mailmap>,
    ) -> Self {
        // Prepare the `--author` filter patterns once per walk instead of per commit visited.
        let author_patterns = options
            .authors
            .as_deref()
            .map(|authors| log::AuthorPatterns::new(authors, mailmap));
        Self {
            options,
            shallow,
            needle,
            author_patterns,
            mailmap,
            limit,
            message_hits: Vec::new(),
            author_hits: Vec::new(),
            positions: HashMap::new(),
            position: 0,
        }
    }

    /// Number one commit of the walk and record it in whichever match sets it belongs to.
    fn visit(&mut self, commit: &gix::Commit<'_>) -> Result<()> {
        // The author filter applies to the numbering walk as well as to the matches, because the
        // CLI passes `--author` to its positions run too. A commit it hides is not merely
        // unmatched, it has no position at all, and an otherwise-matching commit without a
        // position is dropped by the merge.
        if let Some(patterns) = &self.author_patterns {
            if !patterns.matches(commit)? {
                return Ok(());
            }
        }

        let hash = commit.id().detach().to_string();
        self.position += 1;
        self.positions.entry(hash).or_insert(self.position);
        let load_count = self.position;

        let text = CommitText::of(commit)?;
        let full_message_matches = self.message_hits.len() < self.limit
            && text.message(commit)?.to_lowercase().contains(self.needle);
        if full_message_matches {
            let result = self.render(commit, load_count)?;
            self.message_hits.push(result);
        }

        if self.author_hits.len() < self.limit {
            let author = commit
                .author()
                .git_ctx("Could not decode the commit author")?;
            if author_contains(text, &author, self.mailmap, self.needle)? {
                let result = self.render(commit, load_count)?;
                self.author_hits.push(result);
            }
        }
        Ok(())
    }

    fn render(&self, commit: &gix::Commit<'_>, load_count: u32) -> Result<GitSearchResult> {
        to_result(
            commit,
            self.shallow,
            load_count,
            self.options.use_author_date,
            self.mailmap,
        )
    }
}

/// The hash lookup, which the CLI runs without any ref or author constraint and then discards if
/// the commit turns out to have no position — so an unreachable or filtered-out commit is not a
/// result even when its hash is typed in full.
fn hash_result(
    git: &gix::Repository,
    scan: &Scan<'_>,
    query: &str,
) -> Result<Option<GitSearchResult>> {
    if !is_hash_like(query) {
        return Ok(None);
    }
    let Some(found) = git
        .rev_parse_single(format!("{query}^{{commit}}").as_str())
        .ok()
        .and_then(|id| git.find_commit(id).ok())
    else {
        return Ok(None);
    };
    let hash = found.id().detach().to_string();
    match scan.positions.get(&hash) {
        Some(&load_count) => scan.render(&found, load_count).map(Some),
        None => Ok(None),
    }
}

/// Merge in the CLI's order — hash, then message, then author — keeping the first record of any
/// commit, then order the union by position and cut it to the page.
fn merge_results(
    mut results: Vec<GitSearchResult>,
    message_hits: Vec<GitSearchResult>,
    author_hits: Vec<GitSearchResult>,
    limit: usize,
) -> Vec<GitSearchResult> {
    results.extend(message_hits);
    results.extend(author_hits);
    let mut seen: Vec<String> = Vec::with_capacity(results.len());
    results.retain(|result| {
        if seen.contains(&result.hash) {
            return false;
        }
        seen.push(result.hash.clone());
        true
    });
    results.sort_by_key(|result| result.load_count);
    results.truncate(limit);
    results
}

/// Search the commits the view is showing, as the `git` CLI backend searches them.
pub fn search_commits(repo: &Repo, options: &SearchOptions) -> Result<Vec<GitSearchResult>> {
    let query = options.query.trim();
    if query.is_empty() || options.max_results == 0 {
        return Ok(Vec::new());
    }
    let needle = query.to_lowercase();
    let limit = options.max_results as usize;
    let tips = search_tips(repo, options)?;
    if tips.is_empty() {
        return Ok(Vec::new());
    }

    let git = repo.borrow();
    text::ensure_utf8_output(&git)?;
    let shallow = Shallow::of(&git);
    let walk = repo
        .commit_graph
        .rev_walk(&git, tips.iter().copied())
        .sorting(gix::revision::walk::Sorting::ByCommitTime(
            gix::traverse::commit::simple::CommitTimeOrder::NewestFirst,
        ))
        .all()
        .git_ctx("Could not walk the commit graph")?;

    let mailmap = Mailmap::for_request(&git, options.use_mailmap)?;
    let mut scan = Scan::new(options, &shallow, &needle, limit, mailmap.as_ref());
    for info in walk {
        // A missing object truncates the search rather than failing it, as it truncates the
        // graph walk.
        let Ok(info) = info else { break };
        let Ok(commit) = git.find_commit(info.id) else {
            continue;
        };
        scan.visit(&commit)?;
    }

    let results: Vec<GitSearchResult> = hash_result(&git, &scan, query)?.into_iter().collect();
    Ok(merge_results(
        results,
        scan.message_hits,
        scan.author_hits,
        limit,
    ))
}
