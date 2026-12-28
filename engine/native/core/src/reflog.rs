// SPDX-License-Identifier: AGPL-3.0-or-later

//! One ref's reflog, read in process the way `git log -g` reports it.
//!
//! The entries come from the reference store's forward log iterator, oldest
//! first. Git numbers them from the newest end of the whole file
//! (`<ref>@{N}`), and its log walk leaves some counted entries out: an entry
//! whose new value is the null id (a ref deletion recorded inside the `HEAD`
//! log by a branch rename, say) keeps its number but is never shown. The
//! index of every shown entry is therefore its position counted from the end
//! of the full file, gaps included, while paging counts only shown entries.
//!
//! An entry whose commit is missing (Git has cleaned it up) is left out the
//! same way: counted, not shown. A partial clone is the exception, since Git
//! fetches such a commit there.
//!
//! Each entry's object is checked from its header alone, so a commit with a
//! readable header and a damaged body is shown although Git would fail on it.
//!
//! Git is the authority, so this module answers only what it can phrase
//! exactly as the CLI query does. Anything else is `Unsupported` and the
//! caller reads with the CLI instead: a line gix cannot parse (Git silently
//! skips those, with its own idea of what counts), an entry pointing at a
//! non-commit object (a tag object even suppresses Git's whole listing), a
//! ref whose own target is missing, a symbolic ref other than
//! `HEAD` (Git resolves it before choosing a log), replace refs, non-UTF-8
//! identity or message text, and a missing or empty `HEAD` log. That last
//! one is Git's own fallback: with no `logs/HEAD` entries, `git log -g HEAD`
//! on a branch reads the branch's reflog instead, under `HEAD@{N}` selectors.
//! This module only reads: reflog writes stay on the CLI.

use std::collections::HashMap;

use crate::error::{Error, Result};
use crate::repository::Repo;

/// One shown reflog entry, in the fields the CLI query carries.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReflogEntry {
    /// The commit the ref pointed at after the move.
    pub hash: String,
    /// The `N` of `<ref>@{N}`, over the whole file, counted entries included.
    pub index: usize,
    /// When the entry was written, in Unix seconds. Not the commit's date.
    pub time: i64,
    /// Who made the entry (the committer identity Git used at the time).
    pub name: String,
    pub email: String,
    /// The message exactly as Git wrote it.
    pub message: String,
}

/// What a reflog holds, as the CLI query tells the three cases apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReflogState {
    /// The reflog has shown entries (this page may still lie past its end).
    Entries,
    /// A reflog file exists but no entry is shown.
    Empty,
    /// The ref keeps no reflog.
    None,
}

/// One page of a reflog, newest first.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReflogPage {
    pub entries: Vec<ReflogEntry>,
    pub state: ReflogState,
    /// True when older shown entries exist beyond this page.
    pub has_more: bool,
    /// The ref's full name, such as `refs/heads/main`, or `HEAD`.
    #[serde(rename = "ref")]
    pub ref_name: String,
}

/// Why this module cannot answer exactly as Git would.
fn decline(why: impl std::fmt::Display) -> Error {
    Error::unsupported(format!("reflog: {why}"))
}

/// A counted entry: every line gix could parse, shown or not.
struct Counted {
    new_oid: gix::ObjectId,
    time: i64,
    name: Vec<u8>,
    email: Vec<u8>,
    message: Vec<u8>,
}

/// Read one page of `requested`'s reflog: `limit` shown entries after
/// skipping `offset` shown ones, newest first.
pub fn read_reflog(
    repo: &Repo,
    requested: &str,
    limit: usize,
    offset: usize,
) -> Result<ReflogPage> {
    if requested.is_empty() || requested.starts_with('-') {
        return Err(decline("not a ref name the engine resolves"));
    }
    let git = repo.borrow_uncached();
    if has_replace_refs(&git)? {
        return Err(decline("the repository has replace refs"));
    }
    let (full, reference) = resolve(&git, requested)?;
    if full == "HEAD" {
        if let Some(page) = unborn_head_page(&git)? {
            return Ok(page);
        }
    }
    let counted = match read_counted(&reference)? {
        Some(counted) => counted,
        // No reflog file. For `HEAD` Git may fall back to the branch log, so
        // only a plain ref's `none` is the engine's to answer.
        None if full == "HEAD" => return Err(decline("no HEAD reflog file")),
        None => return Ok(page_without_entries(ReflogState::None, full)),
    };
    if counted.is_empty() {
        // An empty `HEAD` file leaves Git's branch fallback open, as above.
        return empty_page(full, "an empty HEAD reflog file");
    }
    // One entry past the page answers `has_more`.
    let wanted = offset.saturating_add(limit).saturating_add(1);
    let (visible, skipped) = visible_entries(&git, &counted, wanted)?;
    if skipped {
        check_skipped(&git, &reference)?;
    }
    if visible.is_empty() {
        return empty_page(full, "no shown HEAD reflog entries");
    }
    let found = visible.len();
    let start = offset.min(found);
    let end = offset.saturating_add(limit).min(found);
    let entries = visible[start..end]
        .iter()
        .map(|(entry, index)| shown_entry(entry, *index))
        .collect::<Result<Vec<_>>>()?;
    Ok(ReflogPage {
        entries,
        state: ReflogState::Entries,
        has_more: end < found,
        ref_name: full,
    })
}

/// A page that carries no entries and has none beyond it.
fn page_without_entries(state: ReflogState, ref_name: String) -> ReflogPage {
    ReflogPage {
        entries: Vec::new(),
        state,
        has_more: false,
        ref_name,
    }
}

/// The answer for a reflog file that shows no entry. For `HEAD` Git may fall
/// back to the branch log, so that one declines with `why`.
fn empty_page(full: String, why: &str) -> Result<ReflogPage> {
    if full == "HEAD" {
        return Err(decline(why));
    }
    Ok(page_without_entries(ReflogState::Empty, full))
}

/// Decline the cases in which leaving an entry out would not match Git.
fn check_skipped(git: &gix::Repository, reference: &gix::Reference<'_>) -> Result<()> {
    if has_promisor(git) {
        return Err(decline(
            "Git may fetch a missing commit from a promisor remote",
        ));
    }
    // Git refuses a ref whose own target is gone, so skipping must not hide it.
    // A symbolic `HEAD` was checked by `unborn_head_page`.
    if let Some(tip) = reference.try_id() {
        if !is_stored_commit(git, tip.detach())? {
            return Err(decline("the ref points at a missing object"));
        }
    }
    Ok(())
}

/// A counted entry in the fields the caller carries.
fn shown_entry(entry: &Counted, index: usize) -> Result<ReflogEntry> {
    Ok(ReflogEntry {
        hash: entry.new_oid.to_string(),
        index,
        time: entry.time,
        name: text(&entry.name)?,
        email: text(&entry.email)?,
        message: text(&entry.message)?,
    })
}

/// The CLI's unborn-`HEAD` answer, when `HEAD` resolves to no commit because
/// the branch it names does not exist yet. Declines on any other shape.
fn unborn_head_page(git: &gix::Repository) -> Result<Option<ReflogPage>> {
    match git.head_id() {
        Ok(id) => {
            let id = id.detach();
            match git.find_object(id) {
                Ok(object) if object.kind == gix::object::Kind::Commit => Ok(None),
                _ => Err(decline("HEAD does not resolve to a stored commit")),
            }
        }
        Err(_) => {
            let head = git
                .find_reference("HEAD")
                .map_err(|e| decline(format!("HEAD: {e}")))?;
            let gix::refs::TargetRef::Symbolic(target) = head.target() else {
                return Err(decline("a detached HEAD resolves to no commit"));
            };
            let target = target.as_bstr().to_string();
            match git.try_find_reference(target.as_str()) {
                Ok(None) => Ok(Some(ReflogPage {
                    entries: Vec::new(),
                    state: ReflogState::None,
                    has_more: false,
                    ref_name: "HEAD".to_string(),
                })),
                Ok(Some(_)) => Err(decline("HEAD resolves to no commit")),
                Err(e) => Err(decline(format!("{target}: {e}"))),
            }
        }
    }
}

/// Resolve the requested name the way `rev-parse --symbolic-full-name` does
/// for the names this read serves. `HEAD` stays `HEAD`; anything symbolic,
/// unknown, or outside `refs/` declines so the CLI resolves it.
fn resolve<'a>(git: &'a gix::Repository, requested: &str) -> Result<(String, gix::Reference<'a>)> {
    if requested == "HEAD" {
        let reference = git
            .find_reference("HEAD")
            .map_err(|e| decline(format!("HEAD: {e}")))?;
        return Ok(("HEAD".to_string(), reference));
    }
    for candidate in candidates(requested) {
        let found = git
            .try_find_reference(candidate.as_str())
            .map_err(|e| decline(format!("{candidate}: {e}")))?;
        let Some(reference) = found else { continue };
        if matches!(reference.target(), gix::refs::TargetRef::Symbolic(_)) {
            return Err(decline(format!("{candidate} is a symbolic ref")));
        }
        return Ok((candidate, reference));
    }
    Err(decline(format!(
        "\"{requested}\" resolves to no reference here"
    )))
}

/// Git's ref lookup order for a short name, as full names only.
fn candidates(requested: &str) -> Vec<String> {
    let mut list: Vec<String> = Vec::new();
    if requested.starts_with("refs/") {
        list.push(requested.to_string());
    }
    for full in [
        format!("refs/{requested}"),
        format!("refs/tags/{requested}"),
        format!("refs/heads/{requested}"),
        format!("refs/remotes/{requested}"),
        format!("refs/remotes/{requested}/HEAD"),
    ] {
        if !list.contains(&full) {
            list.push(full);
        }
    }
    list
}

/// Every parsed line of the ref's reflog file, oldest first, or `None` when
/// there is no file. One line gix cannot parse declines the whole read.
fn read_counted(reference: &gix::Reference<'_>) -> Result<Option<Vec<Counted>>> {
    let mut platform = reference.log_iter();
    let Some(lines) = platform
        .all()
        .map_err(|e| decline(format!("could not read the reflog file: {e}")))?
    else {
        return Ok(None);
    };
    let mut counted = Vec::new();
    for line in lines {
        let line = line.map_err(|e| decline(format!("a reflog line does not parse: {e}")))?;
        let time = line
            .signature
            .time()
            .map_err(|e| decline(format!("a reflog time does not parse: {e}")))?;
        counted.push(Counted {
            new_oid: line.new_oid(),
            time: time.seconds,
            name: line.signature.name.to_vec(),
            email: line.signature.email.to_vec(),
            message: line.message.to_vec(),
        });
    }
    Ok(Some(counted))
}

/// The newest `wanted` entries `git log -g` shows, each with its selector
/// index over the whole file, and whether a missing commit was skipped on the
/// way. Older entries are not looked at.
fn visible_entries<'a>(
    git: &gix::Repository,
    counted: &'a [Counted],
    wanted: usize,
) -> Result<(Vec<(&'a Counted, usize)>, bool)> {
    let total = counted.len();
    let mut checked: HashMap<gix::ObjectId, bool> = HashMap::new();
    let mut visible: Vec<(&Counted, usize)> = Vec::new();
    let mut skipped = false;
    for (position, entry) in counted.iter().enumerate().rev() {
        if visible.len() == wanted {
            break;
        }
        if entry.new_oid.is_null() {
            continue;
        }
        let stored = match checked.get(&entry.new_oid) {
            Some(&stored) => stored,
            None => {
                let stored = is_stored_commit(git, entry.new_oid)?;
                checked.insert(entry.new_oid, stored);
                stored
            }
        };
        if stored {
            visible.push((entry, total - 1 - position));
        } else {
            skipped = true;
        }
    }
    Ok((visible, skipped))
}

/// Whether `id` is a commit in the object database, read from its header.
/// `false` when the object is missing; any other object, or one that cannot
/// be read, declines.
fn is_stored_commit(git: &gix::Repository, id: gix::ObjectId) -> Result<bool> {
    match git.try_find_header(id) {
        Ok(Some(header)) if header.kind() == gix::object::Kind::Commit => Ok(true),
        Ok(Some(_)) => Err(decline("a reflog entry points at a non-commit object")),
        Ok(None) => Ok(false),
        Err(e) => Err(decline(format!("could not read a reflog object: {e}"))),
    }
}

/// Whether this is a partial clone, where a "missing" object may only be one
/// Git has not fetched yet. Any mention of a promisor counts.
fn has_promisor(git: &gix::Repository) -> bool {
    let config = git.config_snapshot();
    config.string("extensions.partialclone").is_some()
        || config
            .sections_by_name("remote")
            .into_iter()
            .flatten()
            .any(|section| {
                section.contains_value_name("promisor")
                    || section.contains_value_name("partialclonefilter")
            })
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

/// Identity and message text exactly as written. Non-UTF-8 declines rather
/// than guessing at the replacement the CLI's decoding would produce.
fn text(bytes: &[u8]) -> Result<String> {
    std::str::from_utf8(bytes)
        .map(str::to_string)
        .map_err(|_| decline("reflog text is not UTF-8"))
}
