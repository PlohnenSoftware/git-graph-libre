// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
//! Walking the commit graph.
//!
//! ## Ordering
//!
//! All three orderings git offers are *topologically constrained*: a commit is never shown before
//! one of its children, and within that constraint the ready commits are ranked by commit date,
//! author date, or by staying on the current line of history.
//!
//! The ordering is done in [`ranked`], which has git's shape: a traversal by committer date, then
//! a Kahn-style topological sort whose ready set is ranked according to the requested ordering.
//! Topological and author-date pages read the whole reachable history's headers, because neither
//! can be decided from a date-ordered prefix (see `walk_ranked`). With git's commit-graph file, a
//! topological or author-date walk ends where its page does (see `walk_with_file`). A committer-date page reads a
//! **window**, a multiple of the requested page, which is what makes the first screen of a
//! million-commit repository affordable: ordering is exact within the window, and commits beyond
//! it are not considered.

use std::collections::{HashMap, HashSet};

use gix::traverse::commit::{topo, Parents};
use gix::ObjectId;

mod author_date;
mod authors;
mod ranked;

pub(crate) use authors::AuthorPatterns;

use crate::commit_graph::Refusal;
use crate::error::{Error, ErrorKind, Result, ResultExt};
use crate::repository::{Repo, Shallow};
use crate::stats::Mailmap;
use crate::text::{self, CommitText};
use crate::types::{CommitOrdering, CommitRecord, GitAuthor};

/// How many commits are read for every commit displayed, so that the topological re-ordering has
/// enough of the graph to be exact over the page it returns.
const WINDOW_FACTOR: usize = 2;

/// A floor on the window, so that small pages still see enough of a branchy history.
const WINDOW_MINIMUM: usize = 256;

/// A ceiling on how far a path-filtered walk searches before giving up on filling the page.
/// Without it, filtering by a path that only a very old commit touched would walk all of history.
const FILTERED_WALK_LIMIT: usize = 250_000;

#[derive(Debug, Clone, Default)]
pub struct WalkOptions {
    /// The maximum number of commits to return.
    pub limit: usize,
    pub ordering: CommitOrdering,
    /// Follow only the first parent of each merge.
    pub first_parent_only: bool,
    /// Keep only commits whose author name matches one of these (case-insensitive substring, as
    /// `git log --author` matches).
    pub authors: Option<Vec<String>>,
    /// Keep only commits that changed one of these repository-relative paths.
    pub filter_paths: Vec<String>,
    /// The tips name commits that are parents of other tips, as a search for lost commits finds
    /// them. A filtered walk in date order then has to rank as well: it could otherwise put a
    /// parent above its child when both are of the same second.
    pub tips_within_history: bool,
}

/// The repository-relative spelling of a filter path: a Windows separator and a leading `./`
/// name the same path git knows (`sub/file`), and taken literally would match nothing. The
/// CLI backend's paths are normalized the same way before they reach `-- <paths>`.
fn normalize_filter_path(path: &str) -> String {
    path.replace('\\', "/").trim_start_matches("./").to_string()
}

/// Walk from `tips` and return the page of commits the view should render.
pub fn walk(repo: &Repo, tips: &[ObjectId], options: &WalkOptions) -> Result<Vec<CommitRecord>> {
    walk_mapped(repo, tips, options, None)
}

/// [`walk`], with the author filter matching the identities `mailmap` shows. The records keep
/// the commits' own identities; the caller maps the page it shows.
pub(crate) fn walk_mapped(
    repo: &Repo,
    tips: &[ObjectId],
    options: &WalkOptions,
    mailmap: Option<&Mailmap>,
) -> Result<Vec<CommitRecord>> {
    if options.limit == 0 || tips.is_empty() {
        return Ok(Vec::new());
    }
    // Normalized once, here at the boundary every walk shares: filter paths in the spellings
    // above (an empty one is no path at all), and an empty author list as no author filter —
    // the CLI passes no `--author` for one, where matching against it literally would keep
    // nobody.
    let normalized = WalkOptions {
        filter_paths: options
            .filter_paths
            .iter()
            .map(|path| normalize_filter_path(path))
            .filter(|path| !path.is_empty())
            .collect(),
        authors: match &options.authors {
            Some(authors) if authors.is_empty() => None,
            authors => authors.clone(),
        },
        ..options.clone()
    };
    let options = &normalized;
    let git = repo.borrow();
    text::ensure_utf8_output(&git)?;
    let filtering = !options.filter_paths.is_empty();
    // An author filter has the same problem as a path filter: matches can be sparse, so a fixed
    // window can run dry and silently return fewer commits than asked for (and hide "Load More"
    // even though more matches exist deeper in history) instead of searching until the page is
    // full, the way `git log --author` does.
    let searching = filtering || options.authors.is_some();
    let shallow = Shallow::of(&git);

    // While filtering, the parents of every commit the walk *reads* are kept, not just of the
    // ones it keeps: re-parenting a shown commit means tracing through the hidden commits
    // between it and its nearest shown ancestor, which requires their parents too.
    let mut visited_parents: Vec<(String, Vec<String>)> = Vec::new();
    // The author patterns are prepared once for the whole walk, not per commit judged.
    let patterns = options
        .authors
        .as_deref()
        .map(|authors| AuthorPatterns::new(authors, mailmap));

    let records = if uses_ranked_walk(options, searching) {
        let page = walk_with_file(
            repo,
            &git,
            tips,
            options,
            &shallow,
            patterns.as_ref(),
            &mut visited_parents,
        )?;
        match page {
            Some(records) => records,
            None => walk_ranked(
                &git,
                tips,
                options,
                &shallow,
                patterns.as_ref(),
                &mut visited_parents,
            )?,
        }
    } else {
        collect_window(
            repo,
            &git,
            tips,
            options,
            &shallow,
            patterns.as_ref(),
            &mut visited_parents,
        )?
    };

    let mut records = records;
    if filtering {
        // History simplification: a commit whose parent was filtered out is re-parented onto its
        // nearest shown ancestor, so the graph stays connected instead of breaking into fragments.
        rewrite_parents(&mut records, &visited_parents);
    }
    Ok(records)
}

/// Does a walk go through the git-shaped traversal in [`ranked`]?
///
/// Only the committer-date ordering of a filtered walk does not: it reads commits in commit-time
/// order only as far as the page needs, which is what keeps a sparse filter from paying for the
/// whole history. Topological and author-date order cannot be cut short that way (see
/// [`walk_ranked`]), so every walk in those orderings, filtered or not, is ranked. So is one
/// whose tips hold parents of other tips ([`WalkOptions::tips_within_history`]).
fn uses_ranked_walk(options: &WalkOptions, searching: bool) -> bool {
    match options.ordering {
        CommitOrdering::Date => !searching || options.tips_within_history,
        CommitOrdering::Topo | CommitOrdering::AuthorDate => true,
    }
}

/// One commit in the order a walk with the commit-graph file puts it, with what the file said
/// about it: the page check ([`agrees`]) compares the parents and the committer date with the
/// commit itself, so every such walk reports them the same way. A commit the file does not know
/// is read from the repository instead and has nothing to be checked against (`from_file` is
/// false), as a commit gitoxide's walk read without the file has no generation.
struct PageStep {
    id: ObjectId,
    parent_ids: Vec<ObjectId>,
    commit_time: Option<i64>,
    from_file: bool,
}

/// Why a page was not read with the commit-graph file after all.
enum FileWalkFailure {
    /// The file is at fault and is left alone until it changes.
    Refused(Refusal),
    /// The file cannot answer this order for this history (a generation it cannot bound, a
    /// commit outside it that cannot be read), without being wrong: the normal traversal
    /// answers, and nothing is recorded against the file.
    Unusable,
}

/// Read a page in topological or author-date order with Git's commit-graph file, and only as
/// much history as the page needs: a commit's generation is higher than that of each of its
/// ancestors, so the walk knows when no child of a commit on the page can still turn up.
///
/// `None` when there is no such file, or when it is not to be trusted: the caller takes the normal
/// traversal. The tips come from the refs, so commits the file does not know are read as always.
///
/// Plain orders only, following every parent. Following first parents, git's own topological
/// order depends on whether the file exists, so that case keeps the normal traversal in both
/// orders; in date order, gitoxide breaks ties between equal dates differently from git, and
/// the windowed walk is fast without the file. Topological order runs on gitoxide's walk and
/// author-date order on this project's own ([`author_date`]), because gitoxide has no
/// author-date order; both feed the same [`read_steps`] and page check.
fn walk_with_file(
    repo: &Repo,
    git: &gix::Repository,
    tips: &[ObjectId],
    options: &WalkOptions,
    shallow: &Shallow,
    patterns: Option<&AuthorPatterns>,
    visited_parents: &mut Vec<(String, Vec<String>)>,
) -> Result<Option<Vec<CommitRecord>>> {
    if options.ordering == CommitOrdering::Date || options.first_parent_only {
        return Ok(None);
    }
    let Some((graph, stamp)) = repo.commit_graph.checked(git) else {
        return Ok(None);
    };
    let page = match options.ordering {
        CommitOrdering::Date => unreachable!("returned above"),
        CommitOrdering::Topo => {
            // Reversed: gitoxide sorts the tips by date and takes them from the end, so among
            // equal dates the last one given comes first. git starts with the first.
            let walk = topo::Builder::new(&git.objects)
                .with_tips(tips.iter().rev().copied())
                .sorting(topo::Sorting::TopoOrder)
                .parents(Parents::All)
                .with_commit_graph(Some(graph))
                .build();
            match walk {
                Ok(walk) => {
                    let steps = walk.map(|step| {
                        step.map(|info| PageStep {
                            id: info.id,
                            parent_ids: info.parent_ids.iter().copied().collect(),
                            commit_time: info.commit_time,
                            from_file: info.generation.is_some(),
                        })
                        .map_err(|_| FileWalkFailure::Refused(Refusal::WalkFailed))
                    });
                    read_steps(git, steps, options, shallow, patterns, visited_parents)?
                }
                Err(_) => Err(FileWalkFailure::Refused(Refusal::WalkFailed)),
            }
        }
        CommitOrdering::AuthorDate => match author_date::Walk::new(git, graph, shallow, tips) {
            Ok(mut walk) => {
                let steps = std::iter::from_fn(move || walk.next_step().transpose());
                read_steps(git, steps, options, shallow, patterns, visited_parents)?
            }
            Err(failure) => Err(failure),
        },
    };
    match page {
        Ok(records) => {
            repo.commit_graph.count_page();
            Ok(Some(records))
        }
        Err(FileWalkFailure::Refused(refusal)) => {
            repo.commit_graph.refuse(stamp, refusal);
            visited_parents.clear();
            Ok(None)
        }
        Err(FileWalkFailure::Unusable) => {
            visited_parents.clear();
            Ok(None)
        }
    }
}

/// Read the page's commits in the order of `steps`, and compare each with what the file said.
fn read_steps(
    git: &gix::Repository,
    steps: impl Iterator<Item = std::result::Result<PageStep, FileWalkFailure>>,
    options: &WalkOptions,
    shallow: &Shallow,
    patterns: Option<&AuthorPatterns>,
    visited_parents: &mut Vec<(String, Vec<String>)>,
) -> Result<std::result::Result<Vec<CommitRecord>, FileWalkFailure>> {
    let searching = !options.filter_paths.is_empty() || patterns.is_some();
    let mut records = Vec::new();
    for (judged, step) in steps.enumerate() {
        // The same bound as in `walk_ranked`.
        if searching && judged >= FILTERED_WALK_LIMIT {
            break;
        }
        let step = match step {
            Ok(step) => step,
            Err(failure) => return Ok(Err(failure)),
        };
        let Ok(commit) = git.find_commit(step.id) else {
            return Ok(Err(FileWalkFailure::Refused(Refusal::Contradicted)));
        };
        if !agrees(&step, &commit) {
            return Ok(Err(FileWalkFailure::Refused(Refusal::Contradicted)));
        }
        if !passes_filters(git, &commit, shallow, options, patterns, visited_parents)? {
            continue;
        }
        records.push(read_commit(&commit, shallow)?);
        if records.len() >= options.limit {
            break;
        }
    }
    Ok(Ok(records))
}

/// Does what the commit-graph file said about a commit agree with the commit itself?
fn agrees(step: &PageStep, commit: &gix::Commit<'_>) -> bool {
    // Without the file the walk read the commit itself, so there is nothing to compare.
    if !step.from_file {
        return true;
    }
    let date = commit
        .committer()
        .ok()
        .and_then(|signature| signature.time().ok())
        .map_or(0, |time| time.seconds);
    step.commit_time == Some(date)
        && commit
            .parent_ids()
            .map(gix::Id::detach)
            .eq(step.parent_ids.iter().copied())
}

/// Visit a window of the history the way git does, rank it, and read the page's commits.
fn walk_ranked(
    git: &gix::Repository,
    tips: &[ObjectId],
    options: &WalkOptions,
    shallow: &Shallow,
    patterns: Option<&AuthorPatterns>,
    visited_parents: &mut Vec<(String, Vec<String>)>,
) -> Result<Vec<CommitRecord>> {
    let searching = !options.filter_paths.is_empty() || patterns.is_some();
    // Topological and author-date order have no safe window.
    //
    // Topological order starts from every tip, newest first, and takes the most recently readied
    // commit next, so a tip with an old date surfaces as soon as the line above it ends, and the
    // commits that follow it are old too.
    //
    // Author-date order ranks the ready commits by author date while the traversal reads them by
    // committer date, so a commit authored recently but committed long ago (a rebase, an import)
    // belongs at the top of the page and is far from the top of a committer-date window. Which
    // commits are ready at all depends on every child having been counted.
    //
    // A window cut by date would drop exactly those commits, so the whole reachable history is
    // visited, as `git log --topo-order` and `--author-date-order` do. Only headers are read for
    // that; full records are read for the page.
    let window = match options.ordering {
        CommitOrdering::Topo | CommitOrdering::AuthorDate => None,
        CommitOrdering::Date => Some(window_size(options.limit, searching)),
    };
    let graph = ranked::discover(git, shallow, tips, options.first_parent_only, window);
    let mut records: Vec<CommitRecord> = Vec::new();
    for (judged, index) in graph.ranked(options.ordering).enumerate() {
        // A walk that searches gives up on filling its page after the same number of commits the
        // unranked search does, so a filter nothing matches cannot judge a huge history in full.
        if searching && judged >= FILTERED_WALK_LIMIT {
            break;
        }
        let Ok(commit) = git.find_commit(graph.id(index)) else {
            continue;
        };
        if !passes_filters(git, &commit, shallow, options, patterns, visited_parents)? {
            continue;
        }
        records.push(read_commit(&commit, shallow)?);
        if records.len() >= options.limit {
            break;
        }
    }
    Ok(records)
}

/// Read up to [`window_size`] commits in commit-time order, keeping the ones that pass the filters.
fn collect_window(
    repo: &Repo,
    git: &gix::Repository,
    tips: &[ObjectId],
    options: &WalkOptions,
    shallow: &Shallow,
    patterns: Option<&AuthorPatterns>,
    visited_parents: &mut Vec<(String, Vec<String>)>,
) -> Result<Vec<CommitRecord>> {
    let searching = !options.filter_paths.is_empty() || patterns.is_some();
    let window = window_size(options.limit, searching);
    let mut platform = repo
        .commit_graph
        .rev_walk(git, tips.iter().copied())
        .sorting(gix::revision::walk::Sorting::ByCommitTime(
            gix::traverse::commit::simple::CommitTimeOrder::NewestFirst,
        ));
    if options.first_parent_only {
        platform = platform.first_parent_only();
    }
    let walk = platform.all().git_ctx("Could not walk the commit graph")?;

    let mut records: Vec<CommitRecord> = Vec::new();
    for info in walk.take(window) {
        // A missing object (a shallow clone's boundary, or a corrupt pack) truncates the walk
        // rather than failing the whole view.
        let Ok(info) = info else { break };
        let Ok(commit) = git.find_commit(info.id) else {
            continue;
        };
        if !passes_filters(git, &commit, shallow, options, patterns, visited_parents)? {
            continue;
        }
        records.push(read_commit(&commit, shallow)?);
        if searching && records.len() >= options.limit {
            break;
        }
    }
    Ok(records)
}

/// How many commits a walk may read for a page of `limit`.
///
/// A searching walk cannot know in advance how deep it must go to fill a page, so it walks until
/// the page is full (or the safety limit is hit) instead of taking a fixed window.
fn window_size(limit: usize, searching: bool) -> usize {
    if searching {
        FILTERED_WALK_LIMIT
    } else {
        (limit * WINDOW_FACTOR).max(WINDOW_MINIMUM)
    }
}

/// Does `commit` pass the walk's author and path filters? A walk without filters keeps every
/// commit. While a path filter is active, the parents of every commit judged are recorded in
/// `visited_parents`, kept or not, for re-parenting afterwards.
///
/// The filters judge a commit on its identity alone — author, parents, the object ids below its
/// tree — so the message and the dates of the commits about to be dropped are never decoded. On a
/// filtered walk through a large repository that is nearly every commit it reads.
fn passes_filters(
    git: &gix::Repository,
    commit: &gix::Commit<'_>,
    shallow: &Shallow,
    options: &WalkOptions,
    patterns: Option<&AuthorPatterns>,
    visited_parents: &mut Vec<(String, Vec<String>)>,
) -> Result<bool> {
    let filtering = !options.filter_paths.is_empty();
    let author_ok = match patterns {
        Some(patterns) => patterns.matches(commit)?,
        None => true,
    };
    if filtering {
        visited_parents.push((
            commit.id().detach().to_string(),
            shallow
                .parents(commit)
                .iter()
                .map(ToString::to_string)
                .collect(),
        ));
    }
    if !author_ok {
        return Ok(false);
    }
    if filtering {
        return touches_paths(
            git,
            commit,
            shallow,
            &options.filter_paths,
            options.first_parent_only,
        );
    }
    Ok(true)
}

/// Read the fields the graph renders out of a commit object.
///
/// `shallow` is the repository's shallow boundary: a boundary commit is reported without parents,
/// as git reports it, rather than with parents that were never fetched.
///
/// A commit whose author or committer line cannot be split is left to Git, which prints it with
/// the fields it can read.
pub fn read_commit(commit: &gix::Commit<'_>, shallow: &Shallow) -> Result<CommitRecord> {
    let author = commit
        .author()
        .or_decline("Could not decode the commit author")?;
    let committer = commit
        .committer()
        .or_decline("Could not decode the commit committer")?;
    let text = CommitText::of(commit)?;

    Ok(CommitRecord {
        hash: commit.id().detach().to_string(),
        parents: shallow
            .parents(commit)
            .iter()
            .map(ToString::to_string)
            .collect(),
        author: text.decode(author.name)?.into_owned(),
        email: text.decode(author.email)?.into_owned(),
        // The graph's date column follows git's default and shows the *committer* date, unless
        // the view asks for the author date (`LogOptions::use_author_date`).
        date: committer.time().map(|time| time.seconds).unwrap_or(0),
        author_date: author.time().map(|time| time.seconds).unwrap_or(0),
        message: text.subject(commit)?,
    })
}

/// Did this commit change anything below one of `paths`?
///
/// `git log -- <paths>` default history simplification judges a commit by the *filtered* tree: it
/// is shown only when it is not treesame to **any** parent. A merge that merely carries a branch's
/// changes in is treesame against that branch's side and stays out of the log, which is why the
/// comparison here runs against every parent rather than just the first — except under
/// `first_parent_only`, where the walk never follows the other parents and git judges the commit
/// against the first one alone (a merge that kept the second parent's version of a filtered path
/// still shows when its first parent changed it).
///
/// A root commit is compared against the empty tree, which is what makes the commit that first
/// added a file show up in its filtered history.
fn touches_paths(
    git: &gix::Repository,
    commit: &gix::Commit<'_>,
    shallow: &Shallow,
    paths: &[String],
    first_parent_only: bool,
) -> Result<bool> {
    let tree = commit.tree().git_ctx("Could not read the commit tree")?;
    let mut parents = shallow.parents(commit);
    if parents.is_empty() {
        return changes_paths(git, None, &tree, paths);
    }
    if first_parent_only {
        parents.truncate(1);
    }
    for parent in parents {
        let parent_tree = git.find_commit(parent).ok().and_then(|c| c.tree().ok());
        if !changes_paths(git, parent_tree.as_ref(), &tree, paths)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Does `tree` differ from `parent_tree` (nothing, when `None`) below any of `paths`?
fn changes_paths(
    git: &gix::Repository,
    parent_tree: Option<&gix::Tree<'_>>,
    tree: &gix::Tree<'_>,
    paths: &[String],
) -> Result<bool> {
    for path in paths {
        if changes_path(git, parent_tree, tree, path.trim_end_matches('/'))? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// An entry of a tree, as far as comparing two of them goes: the mode and the object id are the
/// whole of a tree entry's content.
type PathEntry = (gix::object::tree::EntryMode, ObjectId);

/// The entry named `component` in `tree`, if there is one.
fn entry_named(tree: &gix::Tree<'_>, component: &str) -> Option<PathEntry> {
    tree.find_entry(component)
        .map(|entry| (entry.mode(), entry.oid().to_owned()))
}

/// Does `tree` differ from `parent_tree` (nothing, when `None`) below `path`?
///
/// Trees are content-addressed: two entries with the same mode and object id are identical, and
/// for a directory that reaches all the way down — a matching subtree means everything below the
/// path is unchanged. Walking the two trees down the path's components and comparing entries
/// therefore answers the question without diffing them, and stops at the first component whose
/// entries agree, which for the commits a filtered walk drops — nearly all of them on a large
/// repository — is the first component. A per-commit tree diff instead touches every tree the
/// commit changed anywhere in the repository, which is what made filtered history unaffordable
/// there.
fn changes_path(
    git: &gix::Repository,
    parent_tree: Option<&gix::Tree<'_>>,
    tree: &gix::Tree<'_>,
    path: &str,
) -> Result<bool> {
    let mut components = path
        .split('/')
        .filter(|component| !component.is_empty())
        .peekable();
    if components.peek().is_none() {
        // An empty pathspec matches every location, so the question collapses to whether the trees
        // differ at all: identical root trees cannot hide a change below them.
        return Ok(parent_tree.map(|tree| tree.id) != Some(tree.id));
    }

    // The tree to keep looking the path up in on each side. `None` also covers "the path passes
    // through a file here, or through a directory that does not exist": in every one of those
    // cases the path itself cannot exist on that side, so lookups there simply stay empty.
    let mut here = Some(tree.clone());
    let mut there = parent_tree.cloned();

    let descend = |entry: Option<PathEntry>| -> Result<Option<gix::Tree<'_>>> {
        match entry {
            Some((mode, oid)) if mode.is_tree() => git
                .find_tree(oid)
                .git_ctx("Could not read the commit tree")
                .map(Some),
            _ => Ok(None),
        }
    };

    while let Some(component) = components.next() {
        let here_entry = here.as_ref().and_then(|tree| entry_named(tree, component));
        let there_entry = there.as_ref().and_then(|tree| entry_named(tree, component));

        // The entries below this component are identical — or equally absent — so nothing under
        // the path can differ, however different the rest of the repository is.
        if here_entry == there_entry {
            return Ok(false);
        }
        // The path's final component differs from its counterpart: the path itself changed.
        if components.peek().is_none() {
            return Ok(true);
        }
        here = descend(here_entry)?;
        there = descend(there_entry)?;
    }
    unreachable!("the loop returns on the final component")
}

/// Re-parent each commit onto its nearest ancestor that survived filtering.
///
/// This is what `git log --simplify-merges` does: without it, git prints the *original* parent
/// hashes of every shown commit, which point at commits that are themselves hidden, and the graph
/// renders as disconnected fragments.
///
/// `visited` holds the parents of every commit the walk read, in walk order, so that a chain of
/// several hidden commits can be traced through rather than just a single one.
fn rewrite_parents(records: &mut [CommitRecord], visited: &[(String, Vec<String>)]) {
    let shown: HashSet<&str> = records.iter().map(|record| record.hash.as_str()).collect();

    // The walk is newest-first, so a commit's ancestors are always read after it. Resolving from
    // the oldest backwards means every lookup a commit needs is already resolved.
    let mut nearest: HashMap<&str, Vec<String>> = HashMap::new();
    for (hash, parents) in visited.iter().rev() {
        let resolved = nearest_shown_parents(parents, &shown, &nearest);
        nearest.insert(hash.as_str(), resolved);
    }

    for record in records.iter_mut() {
        if let Some(parents) = nearest.get(record.hash.as_str()) {
            record.parents = parents.clone();
        }
    }
}

/// The shown commits one commit's parents stand for, in parent order and without repeats.
///
/// A shown parent stands for itself; a hidden one is replaced by the nearest shown ancestors that
/// were already resolved for it (`nearest`). A hidden parent with no entry there, because the walk
/// never read it, contributes nothing.
fn nearest_shown_parents(
    parents: &[String],
    shown: &HashSet<&str>,
    nearest: &HashMap<&str, Vec<String>>,
) -> Vec<String> {
    let mut resolved: Vec<String> = Vec::new();
    for parent in parents {
        if shown.contains(parent.as_str()) {
            push_unique(&mut resolved, parent);
        } else if let Some(ancestors) = nearest.get(parent.as_str()) {
            // The hidden parent's own nearest shown ancestors take its place.
            for ancestor in ancestors {
                push_unique(&mut resolved, ancestor);
            }
        }
    }
    resolved
}

/// Append `hash` to `list` unless it is already there.
fn push_unique(list: &mut Vec<String>, hash: &str) {
    if !list.iter().any(|existing| existing == hash) {
        list.push(hash.to_owned());
    }
}

/// Resolve the revisions a view load starts its walk from.
///
/// Anything that does not resolve is skipped rather than failing the load: a stale branch name in
/// the view's saved state should not stop the graph from rendering.
pub fn resolve_tips(repo: &Repo, revisions: &[String]) -> Result<Vec<ObjectId>> {
    // Borrowed once for the whole list: a repository with a few hundred tags resolves a few
    // hundred revisions per view load, and each borrow would rebuild the object cache.
    let git = repo.borrow();
    let mut tips = Vec::new();
    let mut seen = HashSet::new();
    // An annotated tag contributes two revisions (the tag object and the commit it peels to), and
    // a branch and its remote-tracking counterpart usually contribute the same hash twice, so the
    // list is deduplicated before anything is resolved rather than after.
    let mut requested = HashSet::new();
    for revision in revisions {
        if !requested.insert(revision.as_str()) {
            continue;
        }
        if let Ok(id) = crate::repository::resolve_commit_in(&git, revision) {
            if seen.insert(id) {
                tips.push(id);
            }
        }
    }
    Ok(tips)
}

/// Every ref the graph walks from when the view is showing all branches.
pub fn all_tips(repo: &Repo, include_tags: bool, include_remotes: bool) -> Result<Vec<ObjectId>> {
    let git = repo.borrow();
    let mut tips = Vec::new();
    let mut seen = HashSet::new();

    let add = |id: ObjectId, tips: &mut Vec<ObjectId>, seen: &mut HashSet<ObjectId>| {
        if seen.insert(id) {
            tips.push(id);
        }
    };

    if let Ok(head) = git.head_id() {
        add(head.detach(), &mut tips, &mut seen);
    }

    let prefixes: &[&str] = match (include_tags, include_remotes) {
        (true, true) => &["refs/heads/", "refs/tags/", "refs/remotes/"],
        (true, false) => &["refs/heads/", "refs/tags/"],
        (false, true) => &["refs/heads/", "refs/remotes/"],
        (false, false) => &["refs/heads/"],
    };

    for prefix in prefixes {
        let platform = git.references().git_ctx("Could not read references")?;
        for mut reference in platform
            .prefixed(*prefix)
            .git_ctx("Could not read references")?
            .filter_map(std::result::Result::ok)
        {
            // Tags are peeled because a tag object is not a commit and cannot be walked from. A tag
            // can also name a tree or a blob (git.git and linux both carry one), which
            // `git log --all` passes over; handed to the walk, it would end the walk early, and
            // every caller would silently see only part of the history.
            if let Ok(id) = reference.peel_to_id() {
                let id = id.detach();
                let is_commit = git
                    .find_header(id)
                    .is_ok_and(|header| header.kind() == gix::object::Kind::Commit);
                if is_commit {
                    add(id, &mut tips, &mut seen);
                }
            }
        }
    }

    if tips.is_empty() {
        return Err(Error::not_found("The repository has no commits"));
    }
    Ok(tips)
}

/// The commits the other worktrees' HEADs point at, which `git log --all` includes.
///
/// Each is read as `worktrees/<id>/HEAD` (and `main-worktree/HEAD` from a linked worktree)
/// through the reference store: no sibling worktree is ever opened, so a sibling that fails the
/// trust check, or has vanished, costs nothing here. An unborn HEAD names no commit and is left
/// out. The current worktree's own HEAD is already part of [`all_tips`].
fn other_worktree_heads(repo: &Repo) -> Vec<ObjectId> {
    let git = repo.borrow();
    let mut names = Vec::new();
    if git.git_dir() != git.common_dir() {
        names.push("main-worktree/HEAD".to_string());
    }
    let own = git.git_dir().file_name().map(|name| name.to_owned());
    if let Ok(entries) = std::fs::read_dir(git.common_dir().join("worktrees")) {
        for entry in entries.filter_map(std::result::Result::ok) {
            let admin = entry.file_name();
            if git.git_dir() != git.common_dir() && Some(&admin) == own.as_ref() {
                continue;
            }
            if let Some(id) = admin.to_str() {
                names.push(format!("worktrees/{id}/HEAD"));
            }
        }
    }
    names
        .iter()
        .filter_map(|name| git.try_find_reference(name.as_str()).ok().flatten())
        .filter_map(|mut head| head.peel_to_id().ok())
        .map(|id| id.detach())
        .collect()
}

/// Every tip `git log --all` walks from: all branches, tags and remote-tracking refs, HEAD, the
/// stash (`refs/stash` is a plain ref under `refs/`, which [`all_tips`] does not enumerate), and
/// the HEADs of the other worktrees. Deduplicated, and never empty.
pub(crate) fn every_tip(repo: &Repo) -> Result<Vec<ObjectId>> {
    every_tip_from(repo, all_tips(repo, true, true)?)
}

/// [`every_tip`] for a reader whose empty answer is a valid one: a repository with no commits
/// at all yields no tips instead of failing. The stash and the other worktrees' HEADs still
/// count, so a repository whose only commit is stashed or checked out elsewhere is not empty.
/// [`all_tips`] keeps its refusal for its other callers, whose empty answer would be a lie
/// (the author list behind `loadRepoInfo` among them).
pub(crate) fn every_tip_or_empty(repo: &Repo) -> Result<Vec<ObjectId>> {
    let base = match all_tips(repo, true, true) {
        Ok(tips) => tips,
        Err(error) if error.kind == ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(error),
    };
    every_tip_from(repo, base)
}

fn every_tip_from(repo: &Repo, mut tips: Vec<ObjectId>) -> Result<Vec<ObjectId>> {
    let extra = stash_tip(repo)
        .into_iter()
        .chain(other_worktree_heads(repo));
    for tip in extra {
        if !tips.contains(&tip) {
            tips.push(tip);
        }
    }
    Ok(tips)
}

/* ---------- History search ---------- */

/// The commit `refs/stash` points at, if a stash exists.
pub(crate) fn stash_tip(repo: &Repo) -> Option<ObjectId> {
    let git = repo.borrow();
    git.try_find_reference("refs/stash")
        .ok()
        .flatten()
        .and_then(|mut reference| reference.peel_to_id().ok())
        .map(|id| id.detach())
}

/* ---------- Commit counting ---------- */

/// Count the commits reachable from the given tips but not from `hash` — `git rev-list --count
/// <tips> ^<hash>` — which is how the view jumps straight to a pinned commit without paging.
///
/// A starting point that does not resolve fails the call (as the command line fails), because a
/// silently smaller count would jump the view to the wrong place.
///
/// ### Deviation
///
/// Reflog tips and `--glob=` patterns are not understood; asking for either is reported as
/// unsupported so the call reaches the `git` CLI instead.
pub fn count_commits_before(
    repo: &Repo,
    branches: Option<&[String]>,
    hash: &str,
    show_remote_branches: bool,
    include_reflogs: bool,
) -> Result<u64> {
    if include_reflogs {
        return Err(Error::unsupported(
            "Commits mentioned by reflogs are not counted by the engine",
        ));
    }
    if let Some(branches) = branches {
        if branches.iter().any(|branch| branch.starts_with("--glob=")) {
            return Err(Error::unsupported(
                "Custom branch glob patterns are not resolved by the engine",
            ));
        }
        // An empty branch list is what `git rev-list --count ^<hash>` with no refs is: a count
        // from HEAD. Rather than silently reimplement that different default, the call is
        // declined and the fallback runs the command line this replaces.
        if branches.is_empty() {
            return Err(Error::unsupported(
                "An empty branch list counts from HEAD; the engine does not guess that",
            ));
        }
    }

    let excluded_id = repo.resolve_commit(hash)?;
    let tips = match branches {
        Some(branches) => {
            let git = repo.borrow();
            let mut tips = Vec::with_capacity(branches.len());
            for branch in branches {
                // Strict, unlike the view's own tip resolution: the command line this replaces
                // fails on a stale branch name, and the caller treats a failure as "no count".
                tips.push(crate::repository::resolve_commit_in(&git, branch)?);
            }
            tips
        }
        None => all_tips(repo, true, show_remote_branches)?,
    };

    let git = repo.borrow();

    // Everything reachable from the excluded commit is crossed out first, so that the counting
    // walk is a single pass that only tests set membership.
    let mut excluded: HashSet<ObjectId> = HashSet::new();
    for info in repo
        .commit_graph
        .rev_walk(&git, [excluded_id])
        .all()
        .git_ctx("Could not walk the commit graph")?
    {
        match info {
            Ok(info) => {
                excluded.insert(info.id);
            }
            Err(_) => break,
        }
    }

    let mut count = 0u64;
    for info in repo
        .commit_graph
        .rev_walk(&git, tips.iter().copied())
        .all()
        .git_ctx("Could not walk the commit graph")?
    {
        match info {
            Ok(info) if !excluded.contains(&info.id) => count += 1,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    Ok(count)
}

/* ---------- Authors ---------- */

/// The distinct commit authors of the current branch's history — what `git shortlog -s -n -e`
/// is parsed into: aggregated per (name, email), ordered by commit count (most first), then
/// de-duplicated by name (the first, most-prolific spelling wins) and sorted by name.
pub fn authors(repo: &Repo) -> Result<Vec<GitAuthor>> {
    authors_with(repo, false)
}

/// [`authors`], under the names the repository's mailmap shows when `use_mailmap` is set, as
/// `git log --format=%aN --all` lists them.
pub fn authors_with(repo: &Repo, use_mailmap: bool) -> Result<Vec<GitAuthor>> {
    // Every ref, not just HEAD: the view fills its author filter from this and the CLI fills it
    // from `git log --format=%an --all`, so anything short of `--all`'s coverage silently drops
    // authors. See `every_tip`.
    let tips = every_tip(repo)?;

    let git = repo.borrow();
    text::ensure_utf8_output(&git)?;
    let mut counts: HashMap<(String, String), usize> = HashMap::new();
    for info in repo
        .commit_graph
        .rev_walk(&git, tips.iter().copied())
        .all()
        .git_ctx("Could not walk the commit graph")?
    {
        let info = match info {
            Ok(info) => info,
            Err(_) => break,
        };
        let Ok(commit) = git.find_commit(info.id) else {
            continue;
        };
        let Ok(author) = commit.author() else {
            continue;
        };
        // A commit this read cannot show as Git does fails the whole read, never one name.
        let text = CommitText::of(&commit)?;
        *counts
            .entry((
                text.decode(author.name)?.into_owned(),
                text.decode(author.email)?.into_owned(),
            ))
            .or_insert(0) += 1;
    }

    if let Some(mailmap) = Mailmap::for_request(&git, use_mailmap)? {
        let mut mapped = HashMap::new();
        for ((name, email), count) in counts {
            *mapped.entry(mailmap.apply(name, email)?).or_insert(0) += count;
        }
        counts = mapped;
    }

    let mut ordered: Vec<((String, String), usize)> = counts.into_iter().collect();
    ordered.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let mut seen: HashSet<String> = HashSet::new();
    let mut authors: Vec<GitAuthor> = Vec::new();
    for ((name, email), _count) in ordered {
        if seen.insert(name.clone()) {
            authors.push(GitAuthor { name, email });
        }
    }
    authors.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(authors)
}
