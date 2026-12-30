// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! The data contract shared with the TypeScript extension.
//!
//! Every struct here serialises to exactly the shape the existing webview already consumes (see
//! the shared types in `src/types` in the original extension), so the graph rendering, commit
//! details view and context menus keep working unchanged against this engine.

use serde::{Deserialize, Serialize};

/// The synthetic hash the view uses for the "Uncommitted Changes" row.
pub const UNCOMMITTED: &str = "*";

/* ---------- Commits ---------- */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    /// Seconds since the Unix epoch.
    pub date: i64,
    /// The commit subject (first line of the message).
    pub message: String,
    pub heads: Vec<String>,
    pub tags: Vec<GitCommitTag>,
    pub remotes: Vec<GitCommitRemote>,
    pub stash: Option<GitCommitStash>,
    /// The refs outside heads, tags and remotes that point here, without their leading `refs/`.
    /// Named only when the read asks for other refs.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub others: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitTag {
    pub name: String,
    /// The full ref name the tag was read from: `refs/tags/<tag>` for a local tag, or
    /// `refs/remotes/<remote>/…/tags/<tag>` for a mirrored remote one. `name` alone cannot tell a
    /// local tag called `<remote>/<tag>` from that mirror, and `for-each-ref` orders by this name.
    pub ref_name: String,
    pub annotated: bool,
    /// True when the tag object carries a signature. Only an annotated tag has a tag object, so a
    /// lightweight tag is never signed — not even over a signed commit, which `for-each-ref`'s
    /// `%(contents:signature)` also reports as unsigned.
    pub signed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitRemote {
    pub name: String,
    /// `None` when the ref's remote is not one of the repository's known remotes.
    pub remote: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitStash {
    pub selector: String,
    pub base_hash: String,
    pub untracked_files_hash: Option<String>,
}

/// A commit as read from the object database, before refs and stashes are attached to it.
#[derive(Debug, Clone)]
pub struct CommitRecord {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub date: i64,
    pub author_date: i64,
    pub message: String,
}

/* ---------- Refs ---------- */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRef {
    pub hash: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitTagRef {
    pub hash: String,
    pub name: String,
    /// The full ref name, as `GitCommitTag::ref_name`. Both records of an annotated tag share it.
    pub ref_name: String,
    /// True for the peeled record of an annotated tag, which points at the commit rather than at
    /// the tag object.
    pub annotated: bool,
    /// True when the tag object carries a signature. Both records of an annotated tag carry the
    /// same value, because the signature belongs to the tag, not to either hash.
    pub signed: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRefData {
    /// The commit HEAD resolves to, or `None` when the repository has no commits.
    pub head: Option<String>,
    pub heads: Vec<GitRef>,
    pub tags: Vec<GitTagRef>,
    pub remotes: Vec<GitRef>,
}

/// One pass over the repository's refs, serving both the `loadRepoInfo` and `loadCommits`
/// requests of a single view load.
#[derive(Debug, Clone, Default)]
pub struct RefSnapshot {
    pub ref_data: GitRefData,
    /// Local branch names, in the order the view lists them.
    pub branches: Vec<String>,
    /// The checked-out branch, or `None` when HEAD is detached.
    pub branch_head: Option<String>,
    /// Tag names, excluding the duplicate peeled records of annotated tags.
    pub tag_names: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct RefReadOptions {
    pub show_remote_branches: bool,
    pub show_remote_heads: bool,
    pub hide_remotes: Vec<String>,
    /// Branch name/glob patterns the view hides, locally and on every remote. The checked-out
    /// branch is exempt: the view is sitting on it.
    pub hide_branches: Vec<String>,
}

/* ---------- Deep Search ---------- */

/// What the Deep Search tab asks for.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSearchOptions {
    /// Literal text, in any case, to find in a message, an author or as the start of a hash. Empty
    /// matches every commit.
    pub query: String,
    /// Also find the hidden commits.
    pub include_hidden: bool,
    /// Find nothing but hidden commits.
    pub only_hidden: bool,
    /// How many of the search's commits to skip.
    pub offset: usize,
    pub page_size: usize,
    /// The branches and tags to search, or `None` for all the graph shows. Says nothing about a
    /// hidden commit.
    pub branches: Option<Vec<String>>,
    /// The author filter, which applies to every commit.
    pub authors: Option<Vec<String>>,
    pub show_tags: bool,
    pub show_remote_branches: bool,
    pub hide_remotes: Vec<String>,
    /// Report the author date rather than the committer date. The order does not depend on it.
    pub use_author_date: bool,
    /// Show, and match, names and emails as the repository's mailmap says.
    pub use_mailmap: bool,
}

/// What still holds a hidden commit, one that branches, tags and the configured remotes do not
/// lead to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HiddenKind {
    /// A ref outside heads, tags and the remote-tracking refs of a configured remote.
    OtherRef,
    /// Only a reflog, until the entry expires.
    Reflog,
    /// Nothing: Git may delete the commit.
    Unreachable,
}

/// One commit a Deep Search found.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSearchCommit {
    #[serde(flatten)]
    pub commit: GitCommit,
    /// Set for a hidden commit when the search asked for them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<HiddenKind>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSearchPage {
    pub commits: Vec<DeepSearchCommit>,
    pub has_more: bool,
}

/* ---------- Repository info ---------- */

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoInfo {
    pub branches: Vec<String>,
    /// The checked-out branch's short name, or `None` when HEAD is detached.
    pub head: Option<String>,
    pub remotes: Vec<String>,
    pub stashes: Vec<GitStash>,
    pub tags: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStash {
    pub hash: String,
    pub base_hash: String,
    pub untracked_files_hash: Option<String>,
    pub selector: String,
    pub author: String,
    pub email: String,
    pub date: i64,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitData {
    pub commits: Vec<GitCommit>,
    pub head: Option<String>,
    pub tags: Vec<String>,
    /// The branch name list of the ref scan this page was built from — the same list `loadRepoInfo`
    /// returns, riding along so a deferred view load can complete the branch dropdown without a
    /// second scan. `None` on error (and for callers that did not ask for it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branches: Option<Vec<String>>,
    pub more_commits_available: bool,
    pub error: Option<String>,
    /// Why a page in topological order was read without Git's commit-graph file although there is
    /// one (see [`Refusal`](crate::commit_graph::Refusal)). For the log only: the page is right.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit_graph_refused: Option<String>,
}

/* ---------- File changes ---------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum GitFileStatus {
    #[serde(rename = "A")]
    Added,
    #[serde(rename = "M")]
    Modified,
    #[serde(rename = "D")]
    Deleted,
    #[serde(rename = "R")]
    Renamed,
    /// The path changed between a regular file, a symlink and a gitlink: git's `T`. An
    /// executable-bit change alone stays [`GitFileStatus::Modified`].
    #[serde(rename = "T")]
    TypeChanged,
    #[serde(rename = "U")]
    Untracked,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub old_file_path: String,
    pub new_file_path: String,
    #[serde(rename = "type")]
    pub kind: GitFileStatus,
    /// `None` for binary files, where git reports a dash instead of a line count — and while the
    /// counts of a freshly opened view are still being computed in the background.
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
}

/// The `+N/-M` line counts of one file, as `git diff --numstat` reports them. Both fields are
/// `None` for a binary file.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLineCounts {
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
}

/* ---------- Commit details ---------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum GitSignatureStatus {
    #[serde(rename = "G")]
    GoodAndValid,
    #[serde(rename = "U")]
    GoodWithUnknownValidity,
    #[serde(rename = "X")]
    GoodButExpired,
    #[serde(rename = "Y")]
    GoodButMadeByExpiredKey,
    #[serde(rename = "R")]
    GoodButMadeByRevokedKey,
    #[serde(rename = "E")]
    CannotBeChecked,
    #[serde(rename = "B")]
    Bad,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSignature {
    pub key: String,
    pub signer: String,
    pub status: GitSignatureStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitDetails {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub author_email: String,
    pub author_date: i64,
    pub committer: String,
    pub committer_email: String,
    pub committer_date: i64,
    pub signature: Option<GitSignature>,
    /// The full commit message, including the subject.
    pub body: String,
    pub file_changes: Vec<GitFileChange>,
}

/* ---------- Configuration ---------- */

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigSnapshot {
    pub remotes: Vec<RemoteConfig>,
    pub user_name: Option<String>,
    pub user_email: Option<String>,
    pub push_default: Option<String>,
    pub diff_tool: Option<String>,
    pub diff_gui_tool: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteConfig {
    pub name: String,
    pub url: Option<String>,
    pub push_url: Option<String>,
}

/* ---------- File content at a revision ---------- */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    /// The file's text, or `None` when it is not valid UTF-8.
    pub contents: Option<String>,
    /// True when the blob is binary and `contents` is `None`.
    pub binary: bool,
}

/* ---------- On-demand commit reads ---------- */

/// The fields the Commit Comparison View describes a commit with.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitSummary {
    pub hash: String,
    pub author: String,
    pub email: String,
    /// The author date, which is what `git show --format=%at` reports.
    pub date: i64,
    /// The full commit message, trimmed as `git show --format=%B` output is.
    pub message: String,
}

/// A distinct commit author, as the settings widget's author dropdown lists them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAuthor {
    pub name: String,
    pub email: String,
}

/// Commit count for one author across all refs (branches, tags, remote-tracking, the stash),
/// merge commits excluded - what the Statistics view's author table lists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAuthorStat {
    pub name: String,
    pub email: String,
    pub commits: usize,
}

/// One non-zero cell of the Statistics view's commit-activity heatmap, binned by each commit's
/// AUTHOR-LOCAL weekday/hour (not the viewer's timezone - see `stats::activity_heatmap`). Sparse:
/// a cell with no commits is omitted rather than sent as an explicit zero.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActivityCell {
    /// 0 = Sunday, matching JavaScript's `Date.getUTCDay()`.
    pub weekday: u8,
    pub hour: u8,
    pub count: usize,
}

/* ---------- Tag details ---------- */

/// An annotated tag in full, or the fields a lightweight tag can fill in.
///
/// A lightweight tag has no tagger and no message of its own: the tagger fields are empty and the
/// message is the tagged commit's, which is what `for-each-ref %(contents)` reports for one.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitTagDetails {
    /// The tag object for an annotated tag, the commit for a lightweight one.
    pub hash: String,
    pub tagger_name: String,
    pub tagger_email: String,
    pub tagger_date: i64,
    pub message: String,
    /// Present when the tag carries a signature; the host may replace status E after Git verifies it.
    pub signature: Option<GitSignature>,
}

/* ---------- Working tree status ---------- */

#[derive(Debug, Clone, Default)]
pub struct GitStatusFiles {
    pub deleted: Vec<String>,
    pub untracked: Vec<String>,
}

/* ---------- Log options ---------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CommitOrdering {
    #[default]
    Date,
    AuthorDate,
    Topo,
}

/// Everything `loadCommits` needs, in the shape the TypeScript side sends it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LogOptions {
    /// The branch heads to show, or `None` to show all refs.
    pub branches: Option<Vec<String>>,
    /// Only show commits whose author matches one of these names.
    pub authors: Option<Vec<String>>,
    pub max_commits: u32,
    /// Defaults to true: `git log --decorate` always names tags, so a caller that does not say
    /// otherwise must not lose them.
    #[serde(default = "default_true")]
    pub show_tags: bool,
    pub show_remote_branches: bool,
    pub show_remote_heads: bool,
    /// Skip the `refs/remotes/` scan in this load: the response carries the local refs (and the
    /// tags) only, and the caller follows up with a complete load. The remote pass dominates the
    /// scan time on repositories with many remote-tracking refs.
    pub defer_remote_refs: bool,
    /// Also start from every commit a reflog mentions (`git log --reflog`). Ignored when
    /// `branches` is set.
    pub include_commits_mentioned_by_reflogs: bool,
    /// Name the other refs on their commits, those outside heads, tags and the configured remotes,
    /// and also start from them unless `branches` is set.
    pub include_other_refs: bool,
    /// Also start from the commits no ref leads to, ignored when `branches` is set. Together with
    /// the two options above, which this one implies, that is every commit a graph hides.
    pub include_unreachable_commits: bool,
    pub only_follow_first_parent: bool,
    pub commit_ordering: CommitOrdering,
    pub remotes: Vec<String>,
    pub hide_remotes: Vec<String>,
    /// Branch name/glob patterns the view hides (see [`RefReadOptions::hide_branches`]).
    pub hide_branches: Vec<String>,
    /// Only show commits touching these repository-relative paths.
    pub filter_paths: Vec<String>,
    /// Skip the working-tree scan that produces the "Uncommitted Changes" row.
    pub defer_uncommitted_changes: bool,
    pub show_uncommitted_changes: bool,
    pub show_untracked_files: bool,
    /// Include commits that are only referenced by a tag.
    pub show_commits_only_referenced_by_tags: bool,
    /// Show author names and emails as the repository's mailmap says, and match the author
    /// filter against them. A mailmap entry the engine cannot show as Git does declines the
    /// load (`Unsupported`), so the CLI backend serves it.
    pub use_mailmap: bool,
    /// Splice a row for each stash above the commit it was taken from, and walk from the
    /// stash bases on a show-all load. Defaults to true, which is `git log`'s own behavior
    /// for the stash rows this project draws; a caller that hides stashes gets neither the
    /// rows nor the bases as walk tips, exactly as the CLI load answers there.
    #[serde(default = "default_true")]
    pub show_stashes: bool,
    /// Report the author date rather than the committer date, for `dateType: "Author Date"` —
    /// the CLI backend formats `%at` there and `%ct` otherwise. Only the date each commit row
    /// carries changes: the walk still ranks by `commit_ordering`, as `git log --date-order` does
    /// whatever it prints, and stash rows keep their committer date, which is what the CLI's
    /// `git stash list --format=%ct` gives them under either setting.
    pub use_author_date: bool,
}

/// The serde default of `LogOptions::show_tags` and `LogOptions::show_stashes`.
fn default_true() -> bool {
    true
}
