// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! Assembling the graph the view renders.
//!
//! This is where the pieces come together: the refs, the commit walk, the stashes and the working
//! tree state become one [`GitCommitData`] with every commit carrying the branch, tag and remote
//! labels that belong on it.
//!
//! The *lane* layout — which column a commit's dot sits in, and how the lines between them curve —
//! deliberately stays in the webview. It is a rendering decision that depends on the viewport, and
//! the engine's job ends at producing the commits and their parent relationships.

use std::collections::{HashMap, HashSet};

use crate::error::{Error, Result};
use crate::log::{self, WalkOptions};
use crate::refs::read_refs;
use crate::repository::Repo;
use crate::stash::read_stashes;
use crate::stats::Mailmap;
use crate::status;
use crate::types::{
    CommitOrdering, CommitRecord, GitCommit, GitCommitData, GitCommitRemote, GitCommitStash,
    GitCommitTag, GitRefData, GitRepoInfo, GitStash, GitTagRef, LogOptions, RefReadOptions,
    UNCOMMITTED,
};

/// Everything the view's `loadRepoInfo` request needs.
///
/// The branches and tags come from the same ref scan that the `loadCommits` request immediately
/// after this one needs, rather than from a `git branch -a` and a `git tag --list` that would each
/// walk the repository's refs all over again.
pub fn repo_info(
    repo: &Repo,
    ref_options: &RefReadOptions,
    show_stashes: bool,
) -> Result<GitRepoInfo> {
    // A failed ref scan is an error, not an empty repository. An unborn HEAD resolves to no
    // commit inside `read_refs` and is not a failure, and a missing stash is handled below.
    let snapshot = read_refs(repo, ref_options)?;
    let stashes = if show_stashes {
        read_stashes(repo).unwrap_or_default()
    } else {
        Vec::new()
    };

    Ok(GitRepoInfo {
        branches: snapshot.branches,
        head: snapshot.branch_head,
        remotes: repo.remote_names(),
        stashes,
        tags: snapshot.tag_names,
        error: None,
    })
}

/// Load a page of the graph.
///
/// With `options.defer_remote_refs` the page is loaded from a local-only ref scan (see
/// `LogOptions::defer_remote_refs`): the walk starts from the local branches and tags alone, and
/// the commits carry no remote labels — the caller sends this page straight away and follows up
/// with a complete one.
pub fn load_commits(repo: &Repo, options: &LogOptions) -> Result<GitCommitData> {
    if searches_hidden_commits(options) {
        // Before the refs are read: right after a `git gc`, the commits they name are in a pack
        // that gix may not have seen yet.
        ggl_fsck::refresh(&repo.borrow());
    }

    let ref_options = RefReadOptions {
        show_remote_branches: options.show_remote_branches && !options.defer_remote_refs,
        show_remote_heads: options.show_remote_heads,
        hide_remotes: options.hide_remotes.clone(),
        hide_branches: options.hide_branches.clone(),
    };
    // A failed ref scan is an error, not an empty graph (see `repo_info`).
    let snapshot = read_refs(repo, &ref_options)?;
    // Hidden stashes are not read at all: an empty list keeps their bases out of the walk
    // tips in `resolve_tips` and their rows out of `insert_stashes`, the two places the CLI
    // load never lets a hidden stash reach.
    let stashes = if options.show_stashes {
        read_stashes(repo).unwrap_or_default()
    } else {
        Vec::new()
    };

    let others = if includes_other_refs(options) {
        other_refs(repo)?
    } else {
        Vec::new()
    };
    let hidden = if searches_hidden_commits(options) {
        hidden_commits(repo, options, &others, &stashes)?
    } else {
        Hidden::default()
    };
    let Tips { walked, held } = resolve_tips(repo, options, &snapshot.ref_data, &stashes, &hidden)?;
    if walked.is_empty() {
        // A repository with no commits yet renders an empty graph rather than an error.
        return Ok(GitCommitData {
            head: snapshot.ref_data.head,
            branches: Some(snapshot.branches),
            ..Default::default()
        });
    }

    // One extra commit is requested so that the view can tell whether a "Load More" button is
    // needed, without a second query to find out. The commits of the stashes are left out below.
    let page = options.max_commits as usize + 1;
    let walk_options = WalkOptions {
        limit: page + hidden.stashed.len(),
        ordering: options.commit_ordering,
        first_parent_only: options.only_follow_first_parent,
        authors: options.authors.clone(),
        filter_paths: options.filter_paths.clone(),
        tips_within_history: !hidden.logged.is_empty() || !hidden.searched.is_empty(),
    };
    let mailmap = Mailmap::for_request(&repo.borrow(), options.use_mailmap)?;
    let records = log::walk_mapped(repo, &walked, &walk_options, mailmap.as_ref())?;
    let mut records = without_stash_commits(records, &hidden.stashed, &held);
    records.truncate(page);

    let more_commits_available = records.len() > options.max_commits as usize;
    if more_commits_available {
        records.pop();
    }
    if let Some(mailmap) = &mailmap {
        for record in &mut records {
            (record.author, record.email) = mailmap.apply(
                std::mem::take(&mut record.author),
                std::mem::take(&mut record.email),
            )?;
        }
    }

    let mut commits: Vec<GitCommit> = records
        .into_iter()
        .map(|record| unlabelled(record, options.use_author_date))
        .collect();

    // Before the stash rows: those carry no ref labels.
    name_other_refs(&others, &mut commits);
    insert_uncommitted_row(repo, options, &snapshot.ref_data, &mut commits)?;
    insert_stashes(&stashes, &mut commits);
    annotate_refs(
        &snapshot.ref_data,
        options.show_tags,
        &options.remotes,
        &mut commits,
    );

    let tags = distinct_tag_names(&snapshot.ref_data.tags);

    Ok(GitCommitData {
        commits,
        head: snapshot.ref_data.head,
        tags,
        branches: Some(snapshot.branches),
        more_commits_available,
        error: None,
        commit_graph_refused: (options.commit_ordering != CommitOrdering::Date
            && !options.only_follow_first_parent)
            .then(|| repo.commit_graph_usage().refusal)
            .flatten()
            .map(|refusal| refusal.as_str().to_string()),
    })
}

/// A row for `record`, without the refs that point at it.
pub(crate) fn unlabelled(record: CommitRecord, use_author_date: bool) -> GitCommit {
    GitCommit {
        hash: record.hash,
        parents: record.parents,
        author: record.author,
        email: record.email,
        date: if use_author_date {
            record.author_date
        } else {
            record.date
        },
        message: record.message,
        heads: Vec::new(),
        tags: Vec::new(),
        remotes: Vec::new(),
        stash: None,
        others: Vec::new(),
    }
}

/// The name of every tag, each once, in the order of the refs.
fn distinct_tag_names(tags: &[GitTagRef]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for tag in tags {
        if !names.contains(&tag.name) {
            names.push(tag.name.clone());
        }
    }
    names
}

/// Where the walk of a page starts.
struct Tips {
    walked: Vec<gix::ObjectId>,
    /// Those of them that `HEAD`, a worktree or a branch, tag or remote on screen names.
    held: Vec<gix::ObjectId>,
}

/// A `--glob=` pattern is the caller's spelling of "match these branch names", which the engine
/// cannot expand: resolved literally it would name nothing, and the branches it was meant to show
/// would silently vanish (the same refusal `count_commits_before` makes).
pub(crate) fn refuse_globs(branches: &[String]) -> Result<()> {
    if branches.iter().any(|branch| branch.starts_with("--glob=")) {
        return Err(Error::unsupported(
            "Custom branch glob patterns are not resolved by the engine",
        ));
    }
    Ok(())
}

/// The revisions the walk starts from, in the order the command line gives them to `git log`:
/// among commits of the same second, the one named first is listed first.
fn resolve_tips(
    repo: &Repo,
    options: &LogOptions,
    ref_data: &GitRefData,
    stashes: &[GitStash],
    hidden: &Hidden,
) -> Result<Tips> {
    let mut revisions: Vec<String> = Vec::new();
    // What a load of all refs starts from besides HEAD and those refs.
    let mut worktree_heads: Vec<String> = Vec::new();
    let mut stash_bases: Vec<String> = Vec::new();

    match &options.branches {
        // A specific set of branches is shown.
        Some(branches) => {
            refuse_globs(branches)?;
            revisions.extend(branches.iter().cloned());
        }
        None => {
            // Show all: the local branches always, the tags and remote-tracking branches only when
            // the view is showing them.
            revisions.push("HEAD".to_string());
            revisions.extend(ref_data.heads.iter().map(|head| head.hash.clone()));
            if options.show_tags && options.show_commits_only_referenced_by_tags {
                revisions.extend(ref_data.tags.iter().map(|tag| tag.hash.clone()));
            }
            if options.show_remote_branches {
                revisions.extend(ref_data.remotes.iter().map(|remote| remote.hash.clone()));
            }
            // Stashes hang off commits that may not be reachable from any branch.
            for stash in stashes {
                stash_bases.push(stash.base_hash.clone());
            }
            // The other worktrees' HEADs: one with a detached HEAD on a commit no
            // branch, tag or remote reaches is named by no ref above, so without
            // its HEAD as a tip that commit is never drawn (W12). The CLI passes
            // the detached entries' hashes; here every sibling HEAD is named and
            // the branch ones, already tips, are dropped as duplicates by
            // `log::resolve_tips`, so both backends walk from the same set.
            worktree_heads.extend(other_worktree_head_revisions(repo));
        }
    }

    let mut held = log::resolve_tips(repo, &revisions)?;
    let worktree_heads = log::resolve_tips(repo, &worktree_heads)?;
    let mut walked = held.clone();
    walked.extend(&hidden.logged);
    walked.extend(&worktree_heads);
    walked.extend(log::resolve_tips(repo, &stash_bases)?);
    walked.extend(&hidden.searched);
    let mut seen = HashSet::new();
    walked.retain(|id| seen.insert(*id));
    held.extend(worktree_heads);
    Ok(Tips { walked, held })
}

/// What a load of all refs starts from besides those refs, when asked to.
#[derive(Default)]
struct Hidden {
    /// The commits the reflogs name.
    logged: Vec<gix::ObjectId>,
    /// The unreachable commits, and those of the other refs.
    searched: Vec<gix::ObjectId>,
    /// The stash commits and what Git keeps behind them, which the walk may meet.
    stashed: HashSet<String>,
}

/// Whether this load names the other refs. The option for unreachable commits stands for every
/// hidden commit, those only another ref or a reflog holds included.
fn includes_other_refs(options: &LogOptions) -> bool {
    options.include_other_refs || options.include_unreachable_commits
}

fn includes_reflogs(options: &LogOptions) -> bool {
    options.include_commits_mentioned_by_reflogs || options.include_unreachable_commits
}

/// Whether this load also starts from commits no branch, tag or remote leads to. A load of chosen
/// branches walks from those alone.
fn searches_hidden_commits(options: &LogOptions) -> bool {
    options.branches.is_none() && (includes_reflogs(options) || includes_other_refs(options))
}

pub(crate) fn search_failed(error: impl std::fmt::Display) -> Error {
    Error::unsupported(format!("Could not search for hidden commits: {error}"))
}

/// The full name and commit of every ref outside heads, tags and the configured remotes.
pub(crate) fn other_refs(repo: &Repo) -> Result<Vec<(String, gix::ObjectId)>> {
    ggl_fsck::other_refs(&repo.borrow()).map_err(search_failed)
}

/// Search for the commits no branch, tag or remote leads to.
///
/// Any doubt is Git's to answer (`Unsupported`): the command line shows the graph without what it
/// could not search, and the walk here would stop short at a parent that is not there.
fn hidden_commits(
    repo: &Repo,
    options: &LogOptions,
    others: &[(String, gix::ObjectId)],
    stashes: &[GitStash],
) -> Result<Hidden> {
    let mut hidden = Hidden::default();
    let git = repo.borrow();
    if includes_reflogs(options) {
        hidden.logged = ggl_fsck::reflog_tips(&git).map_err(search_failed)?;
    }
    if options.include_unreachable_commits {
        hidden.searched = ggl_fsck::unreachable_commits(&git, false).map_err(search_failed)?;
    }
    hidden.searched.extend(others.iter().map(|(_, id)| *id));
    // Commits of one second, as a stash and what is behind it are, keep the order of the tips.
    // Neither the object database nor `git fsck` has one, so both backends sort.
    hidden.searched.sort_unstable();
    if [&hidden.logged, &hidden.searched]
        .into_iter()
        .any(|tips| ggl_fsck::has_missing_parent(&git, tips))
    {
        return Err(Error::unsupported("A hidden commit has a missing parent"));
    }

    hidden.stashed = stash_commits(&git, stashes);
    Ok(hidden)
}

/// Every stash commit, with the commits behind it other than the one it was taken from.
fn stash_commits(git: &gix::Repository, stashes: &[GitStash]) -> HashSet<String> {
    let mut stashed = HashSet::new();
    for stash in stashes {
        let Ok(id) = gix::ObjectId::from_hex(stash.hash.as_bytes()) else {
            continue;
        };
        stashed.insert(id.to_string());
        if let Ok(commit) = git.find_commit(id) {
            stashed.extend(commit.parent_ids().skip(1).map(|parent| parent.to_string()));
        }
    }
    stashed
}

/// The page without the stash commits and what is behind them: a stash has a row of its own, and
/// walked as commits they would be drawn a second time. One that a `held` tip or a commit that
/// stays leads to stays too. Every order lists a commit before its parents, so one pass settles it.
///
/// They are walked rather than left out of the tips because the command line walks them, and among
/// commits of the same second the base of a stash comes after the stash.
fn without_stash_commits(
    records: Vec<CommitRecord>,
    stashed: &HashSet<String>,
    held: &[gix::ObjectId],
) -> Vec<CommitRecord> {
    if stashed.is_empty() {
        return records;
    }
    let mut held: HashSet<String> = held.iter().map(ToString::to_string).collect();
    records
        .into_iter()
        .filter(|record| {
            if stashed.contains(&record.hash) && !held.contains(&record.hash) {
                return false;
            }
            held.extend(record.parents.iter().cloned());
            true
        })
        .collect()
}

/// Name each ref of `others` on the commit it points at. A remote-tracking ref stays one, though no
/// remote owns it: the page offers to delete it locally.
pub(crate) fn name_other_refs(others: &[(String, gix::ObjectId)], commits: &mut [GitCommit]) {
    if others.is_empty() {
        return;
    }
    let lookup: HashMap<String, usize> = commits
        .iter()
        .enumerate()
        .map(|(index, commit)| (commit.hash.clone(), index))
        .collect();
    for (name, id) in others {
        if let Some(&index) = lookup.get(&id.to_string()) {
            let commit = &mut commits[index];
            if let Some(tracking) = name.strip_prefix("refs/remotes/") {
                commit.remotes.push(GitCommitRemote {
                    name: tracking.to_string(),
                    remote: None,
                });
            } else {
                let short = name.strip_prefix("refs/").unwrap_or(name);
                commit.others.push(short.to_string());
            }
        }
    }
}

/// Every other worktree's HEAD, named as a revision: `worktrees/<id>/HEAD` for each
/// linked worktree's admin directory, plus `main-worktree/HEAD` when this repository
/// is itself a linked worktree. Unresolvable names (an unborn HEAD, a vanished
/// worktree) are skipped by `log::resolve_tips`. The same enumeration backs the
/// authors and stats walks (`log::other_worktree_heads`); no sibling worktree is
/// ever opened, so a sibling that fails the trust check costs nothing here.
pub(crate) fn other_worktree_head_revisions(repo: &Repo) -> Vec<String> {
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
}

/// Add the "Uncommitted Changes" row above HEAD, when there is anything uncommitted.
///
/// The row is only added when HEAD is actually on screen: it is drawn as a child of HEAD, and a
/// child with no parent in the graph would render as a disconnected dot.
fn insert_uncommitted_row(
    repo: &Repo,
    options: &LogOptions,
    ref_data: &GitRefData,
    commits: &mut Vec<GitCommit>,
) -> Result<()> {
    if !options.show_uncommitted_changes || options.defer_uncommitted_changes {
        return Ok(());
    }
    let Some(head) = &ref_data.head else {
        return Ok(());
    };
    if !commits.iter().any(|commit| &commit.hash == head) {
        return Ok(());
    }

    let count = status::count_changes(repo, options.show_untracked_files)?;
    if count == 0 {
        return Ok(());
    }

    commits.insert(
        0,
        GitCommit {
            hash: UNCOMMITTED.to_string(),
            parents: vec![head.clone()],
            author: "*".to_string(),
            email: String::new(),
            date: now_seconds(),
            message: format!("Uncommitted Changes ({count})"),
            heads: Vec::new(),
            tags: Vec::new(),
            remotes: Vec::new(),
            stash: None,
            others: Vec::new(),
        },
    );
    Ok(())
}

/// Attach the stashes to the graph.
///
/// A stash whose own commit is on screen is marked in place. One whose commit is not, but whose
/// base commit is, gets a row of its own inserted directly above that base — which is where the
/// user expects to see it, hanging off the commit it was taken from.
fn insert_stashes(stashes: &[GitStash], commits: &mut Vec<GitCommit>) {
    let lookup: HashMap<String, usize> = commits
        .iter()
        .enumerate()
        .map(|(index, commit)| (commit.hash.clone(), index))
        .collect();

    let mut to_insert: Vec<(usize, &GitStash)> = Vec::new();
    for stash in stashes {
        if let Some(&index) = lookup.get(&stash.hash) {
            commits[index].stash = Some(GitCommitStash {
                selector: stash.selector.clone(),
                base_hash: stash.base_hash.clone(),
                untracked_files_hash: stash.untracked_files_hash.clone(),
            });
        } else if let Some(&index) = lookup.get(&stash.base_hash) {
            to_insert.push((index, stash));
        }
    }

    // Several stashes can share a base commit; the newest is listed first, as git does. Inserting
    // from the bottom up keeps the earlier indices valid as the list grows.
    to_insert.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.date.cmp(&a.1.date)));
    for (index, stash) in to_insert.into_iter().rev() {
        commits.insert(
            index,
            GitCommit {
                hash: stash.hash.clone(),
                parents: vec![stash.base_hash.clone()],
                author: stash.author.clone(),
                email: stash.email.clone(),
                date: stash.date,
                message: stash.message.clone(),
                heads: Vec::new(),
                tags: Vec::new(),
                remotes: Vec::new(),
                stash: Some(GitCommitStash {
                    selector: stash.selector.clone(),
                    base_hash: stash.base_hash.clone(),
                    untracked_files_hash: stash.untracked_files_hash.clone(),
                }),
                others: Vec::new(),
            },
        );
    }
}

/// Hang the branch, tag and remote labels on the commits they point at.
pub(crate) fn annotate_refs(
    ref_data: &GitRefData,
    show_tags: bool,
    remotes: &[String],
    commits: &mut [GitCommit],
) {
    // One lookup, owning its keys: the loops below borrow `commits` mutably, which a map borrowing
    // the hashes from `commits` would forbid.
    let lookup: HashMap<String, usize> = commits
        .iter()
        .enumerate()
        .map(|(index, commit)| (commit.hash.clone(), index))
        .collect();

    for head in &ref_data.heads {
        if let Some(&index) = lookup.get(&head.hash) {
            commits[index].heads.push(head.name.clone());
        }
    }

    if show_tags {
        for tag in &ref_data.tags {
            if let Some(&index) = lookup.get(&tag.hash) {
                commits[index].tags.push(GitCommitTag {
                    name: tag.name.clone(),
                    ref_name: tag.ref_name.clone(),
                    annotated: tag.annotated,
                    signed: tag.signed,
                });
            }
        }
    }

    for remote in &ref_data.remotes {
        if let Some(&index) = lookup.get(&remote.hash) {
            // The ref name starts with the remote it belongs to, unless that remote has since been
            // removed and only its tracking refs are left behind.
            // Compared without formatting `<name>/` per ref, as the hidden-remote check does.
            let owner = remotes
                .iter()
                .find(|name| {
                    remote
                        .name
                        .strip_prefix(name.as_str())
                        .is_some_and(|rest| rest.starts_with('/'))
                })
                .cloned();
            commits[index].remotes.push(GitCommitRemote {
                name: remote.name.clone(),
                remote: owner,
            });
        }
    }
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}
