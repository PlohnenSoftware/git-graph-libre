// SPDX-License-Identifier: AGPL-3.0-or-later
//! The Deep Search tab's search: a repository's whole history, newest first, a page at a time.
//!
//! A search merges two lists of matching commits by commit date:
//!
//! - the **history** the graph's branch, tag and remote filters show, in the order of `git log`;
//! - the **extras** that `git log` does not lead to: the stashes, and on request the hidden commits,
//!   which only a reflog, another ref or nothing at all still holds ([`ggl_fsck::hidden_commits`]).
//!
//! The history is walked only as far as the page needs. Finding the hidden commits means reading
//! every ref's history and listing the object database, so their list is kept with the repository
//! handle until the refs, the reflogs or the objects change ([`HiddenCache`]).
//!
//! The Git command line answers the same search (`src/backend/queries/deepSearch.ts`), in the same
//! order.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use ggl_fsck::{HiddenRoots, Holder};
use gix::ObjectId;

use crate::error::{Error, Result, ResultExt};
use crate::graph;
use crate::log::{self, AuthorPatterns};
use crate::refs::read_refs;
use crate::repository::{Repo, Shallow};
use crate::stash::read_stashes;
use crate::stats::Mailmap;
use crate::text::{self, CommitText};
use crate::types::{
    DeepSearchCommit, DeepSearchOptions, DeepSearchPage, GitCommit, GitRefData, GitStash,
    HiddenKind, RefReadOptions,
};

/// Finds one page. Setting `stop` ends the search with [`Error::cancelled`].
pub fn search(
    repo: &Repo,
    options: &DeepSearchOptions,
    stop: &AtomicBool,
) -> Result<DeepSearchPage> {
    let git = repo.borrow();
    // Right after a `git gc`, the commits the refs name are in a pack gix may not have seen yet.
    ggl_fsck::refresh(&git);
    text::ensure_utf8_output(&git)?;
    let mailmap = Mailmap::for_request(&git, options.use_mailmap)?;
    let query = Query::new(options, mailmap.as_ref());
    let shallow = Shallow::of(&git);
    let ref_data = read_refs(
        repo,
        &RefReadOptions {
            show_remote_branches: options.show_remote_branches,
            show_remote_heads: true,
            hide_remotes: options.hide_remotes.clone(),
            // Hiding a branch is a choice about the graph's display, not about its history.
            hide_branches: Vec::new(),
        },
    )?
    .ref_data;
    let stashes = read_stashes(repo)?;
    let searches_hidden = options.include_hidden || options.only_hidden;
    let hidden = if searches_hidden {
        repo.hidden_commits.read(&git, &stashes, stop)?
    } else {
        Arc::default()
    };

    let mut history = History::new(&git, &shallow, &query, stop);
    let mut extras = hidden.newest_first.clone();
    if !options.only_hidden {
        history.start(&tips(repo, options, &ref_data, &stashes)?)?;
        // Chosen branches are searched alone, and no branch holds a stash.
        if options.branches.is_none() {
            extras.extend(stashes.iter().filter_map(|stash| {
                let id = ObjectId::from_hex(stash.hash.as_bytes()).ok()?;
                Some((stash.date, id))
            }));
            extras.sort_unstable_by_key(|(date, id)| (Reverse(*date), *id));
        }
    }

    let mut matches = Merged {
        history,
        extras: Extras {
            git: &git,
            query: &query,
            stop,
            ids: extras.iter().map(|(_, id)| *id).collect(),
            rest: extras.into_iter(),
            found: HashSet::new(),
        },
        next: None,
    };
    let (found, has_more) = matches.page(options.offset, options.page_size)?;

    let mut commits = Vec::with_capacity(found.len());
    for id in &found {
        let commit = git.find_commit(*id).git_ctx("Could not read a commit")?;
        let mut record = log::read_commit(&commit, &shallow)?;
        if let Some(mailmap) = &mailmap {
            (record.author, record.email) = mailmap.apply(record.author, record.email)?;
        }
        commits.push(graph::unlabelled(record, options.use_author_date));
    }
    name_refs(repo, options, &ref_data, searches_hidden, &mut commits)?;
    Ok(DeepSearchPage {
        commits: commits
            .into_iter()
            .zip(&found)
            .map(|(commit, id)| DeepSearchCommit {
                commit,
                hidden: hidden.holders.get(id).map(|holder| match holder {
                    Holder::OtherRef => HiddenKind::OtherRef,
                    Holder::Reflog => HiddenKind::Reflog,
                    Holder::Nothing => HiddenKind::Unreachable,
                }),
            })
            .collect(),
        has_more,
    })
}

/// Label the commits as the graph does. It names the other refs when it shows hidden commits.
fn name_refs(
    repo: &Repo,
    options: &DeepSearchOptions,
    ref_data: &GitRefData,
    with_other_refs: bool,
    commits: &mut [GitCommit],
) -> Result<()> {
    if with_other_refs {
        graph::name_other_refs(&graph::other_refs(repo)?, commits);
    }
    graph::annotate_refs(ref_data, options.show_tags, &[], commits);
    Ok(())
}

/// Where the history starts: as for a graph with the same filters, among commits of one second the
/// tip named first is listed first.
fn tips(
    repo: &Repo,
    options: &DeepSearchOptions,
    ref_data: &GitRefData,
    stashes: &[GitStash],
) -> Result<Vec<ObjectId>> {
    let mut revisions: Vec<String> = Vec::new();
    if let Some(branches) = &options.branches {
        graph::refuse_globs(branches)?;
        revisions.extend(branches.iter().cloned());
    } else {
        revisions.push("HEAD".to_string());
        revisions.extend(ref_data.heads.iter().map(|head| head.hash.clone()));
        if options.show_tags {
            revisions.extend(ref_data.tags.iter().map(|tag| tag.hash.clone()));
        }
        revisions.extend(ref_data.remotes.iter().map(|remote| remote.hash.clone()));
        revisions.extend(graph::other_worktree_head_revisions(repo));
        // What a stash was taken from may be on no branch any more.
        revisions.extend(stashes.iter().map(|stash| stash.base_hash.clone()));
    }
    log::resolve_tips(repo, &revisions)
}

/// What a commit has to match: the text in its message, its author or its hash, and the author
/// filter.
struct Query<'a> {
    /// Lowercase; empty matches every commit.
    text: String,
    /// Whether the text may be the start of a hash.
    is_hash: bool,
    authors: Option<AuthorPatterns<'a>>,
    mailmap: Option<&'a Mailmap>,
}

impl<'a> Query<'a> {
    fn new(options: &DeepSearchOptions, mailmap: Option<&'a Mailmap>) -> Self {
        let text = options.query.trim().to_lowercase();
        let authors = options.authors.as_deref().filter(|list| !list.is_empty());
        Self {
            // The shortest prefix Git takes, up to a whole SHA-256 name.
            is_hash: (4..=64).contains(&text.len())
                && text.bytes().all(|byte| byte.is_ascii_hexdigit()),
            text,
            authors: authors.map(|authors| AuthorPatterns::new(authors, mailmap)),
            mailmap,
        }
    }

    fn matches(&self, commit: &gix::Commit<'_>) -> Result<bool> {
        if let Some(authors) = &self.authors {
            if !authors.matches(commit)? {
                return Ok(false);
            }
        }
        if self.text.is_empty() || (self.is_hash && commit.id.to_string().starts_with(&self.text)) {
            return Ok(true);
        }
        let text = CommitText::of(commit)?;
        if text.message(commit)?.to_lowercase().contains(&self.text) {
            return Ok(true);
        }
        let author = commit
            .author()
            .or_decline("Could not decode the commit author")?;
        let mut name = text.decode(author.name)?.into_owned();
        let mut email = text.decode(author.email)?.into_owned();
        if let Some(mailmap) = self.mailmap {
            (name, email) = mailmap.apply(name, email)?;
        }
        Ok(format!("{name} <{email}>")
            .to_lowercase()
            .contains(&self.text))
    }
}

fn go_on(stop: &AtomicBool) -> Result<()> {
    if stop.load(Ordering::Relaxed) {
        return Err(Error::cancelled());
    }
    Ok(())
}

/// A commit waiting for its turn: by date, and among equal dates the one met first. The number it
/// was met at is unique, so nothing after it is ever compared.
type Waiting = (i64, Reverse<usize>, ObjectId, Vec<ObjectId>, bool);

/// The matching commits of the history, in the order `git log` lists them.
struct History<'a> {
    git: &'a gix::Repository,
    shallow: &'a Shallow,
    query: &'a Query<'a>,
    stop: &'a AtomicBool,
    met: HashSet<ObjectId>,
    waiting: BinaryHeap<Waiting>,
}

impl<'a> History<'a> {
    fn new(
        git: &'a gix::Repository,
        shallow: &'a Shallow,
        query: &'a Query<'a>,
        stop: &'a AtomicBool,
    ) -> Self {
        Self {
            git,
            shallow,
            query,
            stop,
            met: HashSet::new(),
            waiting: BinaryHeap::new(),
        }
    }

    fn start(&mut self, tips: &[ObjectId]) -> Result<()> {
        tips.iter().try_for_each(|tip| self.meet(*tip))
    }

    /// Queue a commit the first time it is met. Its text is judged right away, so that each commit
    /// is read from the object database once.
    fn meet(&mut self, id: ObjectId) -> Result<()> {
        if !self.met.insert(id) {
            return Ok(());
        }
        // Git says which part of a damaged history it could read, so the answer is left to it.
        let commit = self
            .git
            .find_commit(id)
            .map_err(|error| Error::unsupported(format!("Could not read a commit: {error}")))?;
        self.waiting.push((
            commit_date(&commit),
            Reverse(self.met.len()),
            id,
            self.shallow.parents(&commit),
            self.query.matches(&commit)?,
        ));
        Ok(())
    }

    fn next_match(&mut self) -> Result<Option<(i64, ObjectId)>> {
        while let Some((date, _, id, parents, matches)) = self.waiting.pop() {
            go_on(self.stop)?;
            for parent in parents {
                self.meet(parent)?;
            }
            if matches {
                return Ok(Some((date, id)));
            }
        }
        Ok(None)
    }
}

/// The matching commits outside the history, newest first.
struct Extras<'a> {
    git: &'a gix::Repository,
    query: &'a Query<'a>,
    stop: &'a AtomicBool,
    ids: HashSet<ObjectId>,
    rest: std::vec::IntoIter<(i64, ObjectId)>,
    /// Those already listed: a chosen branch or a skewed date can put one into the history too.
    found: HashSet<ObjectId>,
}

impl Extras<'_> {
    /// Whether `id`, found in the history, is new to the list.
    fn is_new(&mut self, id: ObjectId) -> bool {
        !self.ids.contains(&id) || self.found.insert(id)
    }

    /// The next match newer than `date`.
    fn next_match_after(&mut self, date: Option<i64>) -> Result<Option<ObjectId>> {
        while let Some((_, id)) = self
            .rest
            .as_slice()
            .first()
            .copied()
            .filter(|(own, _)| date.is_none_or(|date| *own > date))
        {
            go_on(self.stop)?;
            self.rest.next();
            let commit = self
                .git
                .find_commit(id)
                .git_ctx("Could not read a commit")?;
            if self.query.matches(&commit)? && self.found.insert(id) {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }
}

/// Both lists as one. On equal dates the history goes first.
struct Merged<'a> {
    history: History<'a>,
    extras: Extras<'a>,
    /// The match of the history that waits for the newer extras.
    next: Option<(i64, ObjectId)>,
}

impl Merged<'_> {
    fn next_match(&mut self) -> Result<Option<ObjectId>> {
        loop {
            if self.next.is_none() {
                self.next = self.history.next_match()?;
            }
            let date = self.next.map(|(date, _)| date);
            if let Some(extra) = self.extras.next_match_after(date)? {
                return Ok(Some(extra));
            }
            let Some((_, id)) = self.next.take() else {
                return Ok(None);
            };
            if self.extras.is_new(id) {
                return Ok(Some(id));
            }
        }
    }

    /// The `size` matches after the first `offset`, and whether another one follows them.
    fn page(&mut self, offset: usize, size: usize) -> Result<(Vec<ObjectId>, bool)> {
        for _ in 0..offset {
            if self.next_match()?.is_none() {
                return Ok((Vec::new(), false));
            }
        }
        let mut page = Vec::new();
        while let Some(id) = self.next_match()? {
            if page.len() == size {
                return Ok((page, true));
            }
            page.push(id);
        }
        Ok((page, false))
    }
}

/// The date both lists are ordered by, whichever date the page shows.
fn commit_date(commit: &gix::Commit<'_>) -> i64 {
    commit.time().map_or(0, |time| time.seconds)
}

/// The hidden commits of a repository.
#[derive(Default)]
struct Hidden {
    newest_first: Vec<(i64, ObjectId)>,
    holders: HashMap<ObjectId, Holder>,
}

/// A list of hidden commits and what it was made from.
struct Known {
    roots: HiddenRoots,
    shallow: Shallow,
    objects: ObjectsStamp,
    hidden: Arc<Hidden>,
}

/// The last list of hidden commits, which stands while its input does.
#[derive(Default)]
pub(crate) struct HiddenCache(Mutex<Option<Known>>);

impl HiddenCache {
    fn read(
        &self,
        git: &gix::Repository,
        stashes: &[GitStash],
        stop: &AtomicBool,
    ) -> Result<Arc<Hidden>> {
        // Taken before the search, so that whatever is written meanwhile asks for a new one.
        let objects = ObjectsStamp::of(git);
        let shallow = Shallow::of(git);
        let stashes = stashes
            .iter()
            .filter_map(|stash| ObjectId::from_hex(stash.hash.as_bytes()).ok());
        let roots = HiddenRoots::read(git, stashes).map_err(graph::search_failed)?;
        if let Some(known) = &*self.0.lock().unwrap_or_else(PoisonError::into_inner) {
            if known.objects == objects && known.shallow == shallow && known.roots == roots {
                return Ok(Arc::clone(&known.hidden));
            }
        }

        let found = ggl_fsck::hidden_commits(git, &roots, stop);
        go_on(stop)?;
        let mut hidden = Hidden::default();
        for (id, holder) in found.map_err(graph::search_failed)? {
            // A ref's history may name a commit the repository does not have.
            if let Ok(commit) = git.find_commit(id) {
                hidden.newest_first.push((commit_date(&commit), id));
                hidden.holders.insert(id, holder);
            }
        }
        hidden
            .newest_first
            .sort_unstable_by_key(|(date, id)| (Reverse(*date), *id));
        let hidden = Arc::new(hidden);
        let known = objects.is_settled().then(|| Known {
            roots,
            shallow,
            objects,
            hidden: Arc::clone(&hidden),
        });
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = known;
        Ok(hidden)
    }
}

/// When a directory of the object database was last written to. Every new object or pack is a new
/// entry in one of them.
#[derive(PartialEq, Eq)]
struct ObjectsStamp(Vec<(PathBuf, Option<SystemTime>)>);

impl ObjectsStamp {
    fn of(git: &gix::Repository) -> Self {
        let store = git.objects.store_ref();
        let mut databases = vec![store.path().to_path_buf()];
        databases.extend(store.alternate_db_paths().unwrap_or_default());
        let mut directories = Vec::new();
        for database in databases {
            directories.push(database.join("pack"));
            directories.extend((0..=u8::MAX).map(|first| database.join(format!("{first:02x}"))));
        }
        Self(
            directories
                .into_iter()
                .map(|directory| {
                    let written = std::fs::metadata(&directory).and_then(|meta| meta.modified());
                    (directory, written.ok())
                })
                .collect(),
        )
    }

    /// Whether the newest write is old enough that a later one would show: file systems keep the
    /// time only so exactly.
    fn is_settled(&self) -> bool {
        const RESOLUTION: Duration = Duration::from_secs(2);
        self.0
            .iter()
            .filter_map(|(_, written)| *written)
            .max()
            .is_none_or(|newest| newest.elapsed().is_ok_and(|age| age >= RESOLUTION))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hidden_commits_are_searched_for_once_while_nothing_changes() {
        let dir = tempfile::tempdir().expect("could not create a temporary directory");
        let git = gix::init(dir.path()).expect("could not create a repository");
        let cache = HiddenCache::default();
        let read = || {
            cache
                .read(&git, &[], &AtomicBool::new(false))
                .expect("the search failed")
        };
        // Written to just now, so another write could go unnoticed.
        assert!(!Arc::ptr_eq(&read(), &read()));
        std::thread::sleep(Duration::from_millis(2100));
        assert!(Arc::ptr_eq(&read(), &read()));
    }
}
