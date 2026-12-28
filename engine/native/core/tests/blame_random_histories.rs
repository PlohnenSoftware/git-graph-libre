// SPDX-License-Identifier: AGPL-3.0-or-later

//! Differential test: the blame engine against `git blame --porcelain` on random histories.
//!
//! Every repository is generated from one seed and built by one `git fast-import` process. For
//! each file at `HEAD`, and some files at older revisions, the commit, original line number,
//! original file name, `boundary` flag, `previous` and text of every line must equal Git's.
//!
//! The engine may decline, but only for the reasons in [`allowed_decline`]. Symlinks, which
//! `ggl-core` refuses on purpose, are also compared by calling `ggl-blame` directly.
//!
//! Environment variables:
//!
//! * `GGL_BLAME_FUZZ_SEEDS`: how many repositories each theme builds.
//! * `GGL_BLAME_FUZZ_FIRST_SEED`: the first seed (default 1).
//! * `GGL_BLAME_FUZZ_KEEP`: if set, repositories with a failure are not deleted.
//!
//! Not generated: non-UTF-8 text or paths, textconv, mailmaps, unusual commit encodings,
//! `diff.algorithm` other than Myers, attributes outside the root `.gitattributes`, unrelated
//! histories, shallow clones, replace refs, grafts, and files near the size limits.

#[macro_use]
mod common;

use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::io::Write as _;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use gix::bstr::ByteSlice;

use ggl_core::blame::{read_blame, BlameState, BINARY_SNIFF_BYTES};
use ggl_core::repository::Repo;
use ggl_core::ErrorKind;

// ---------------------------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------------------------

#[test]
fn random_lines_and_merges() {
    require_git!();
    run_theme(&Theme {
        name: "lines",
        salt: 0x11,
        seeds: 14,
        attributes: false,
        events: &[
            (Event::EditLines, 60),
            (Event::LineEndings, 5),
            (Event::FinalNewline, 5),
            (Event::Rewrite, 4),
            (Event::Create, 3),
            (Event::Delete, 1),
        ],
    });
}

#[test]
fn random_renames() {
    require_git!();
    run_theme(&Theme {
        name: "renames",
        salt: 0x22,
        seeds: 12,
        attributes: false,
        events: &[
            (Event::EditLines, 30),
            (Event::RenameExact, 8),
            (Event::RenameEdit, 12),
            (Event::RenameCrowd, 5),
            (Event::CopyDelete, 5),
            (Event::Swap, 4),
            (Event::Delete, 4),
            (Event::Recreate, 6),
            (Event::Create, 4),
        ],
    });
}

#[test]
fn random_entry_kinds() {
    require_git!();
    run_theme(&Theme {
        name: "kinds",
        salt: 0x33,
        seeds: 12,
        attributes: false,
        events: &[
            (Event::EditLines, 35),
            (Event::Symlink, 14),
            (Event::Executable, 6),
            (Event::Directory, 7),
            (Event::Submodule, 7),
            (Event::RenameExact, 3),
            (Event::RenameEdit, 3),
        ],
    });
}

#[test]
fn random_binary_content_and_attributes() {
    require_git!();
    run_theme(&Theme {
        name: "binary",
        salt: 0x44,
        seeds: 8,
        attributes: true,
        events: &[
            (Event::EditLines, 40),
            (Event::Nul, 12),
            (Event::RenameExact, 3),
            (Event::RenameEdit, 4),
            (Event::Create, 2),
        ],
    });
}

struct Theme {
    name: &'static str,
    salt: u64,
    /// Repositories built by default.
    seeds: u64,
    /// Whether half of the repositories get a `.gitattributes` at `HEAD`.
    attributes: bool,
    events: &'static [(Event, u64)],
}

/// One change a commit makes to its tree.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Event {
    EditLines,
    LineEndings,
    FinalNewline,
    Rewrite,
    Create,
    Delete,
    Recreate,
    RenameExact,
    RenameEdit,
    RenameCrowd,
    CopyDelete,
    Swap,
    Symlink,
    Executable,
    Directory,
    Submodule,
    Nul,
}

/// The only declines that are not failures, in one place: what was requested is not a regular
/// file. Everything else, "binary" included, fails the test.
fn allowed_decline(requested: Kind, message: &str) -> bool {
    matches!(requested, Kind::Link | Kind::Directory | Kind::Module)
        && message.ends_with("blame: target path is not a regular blob")
}

// ---------------------------------------------------------------------------------------------
// Pseudo-random numbers
// ---------------------------------------------------------------------------------------------

/// `SplitMix64`: small, deterministic and good enough to pick fixtures.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut value = self.0;
        value = (value ^ (value >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        value = (value ^ (value >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        value ^ (value >> 31)
    }

    /// A number in `0..bound`; `bound` must not be zero.
    fn below(&mut self, bound: usize) -> usize {
        (self.next() % bound as u64) as usize
    }

    fn between(&mut self, low: usize, high: usize) -> usize {
        low + self.below(high - low + 1)
    }

    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> Option<&'a T> {
        if items.is_empty() {
            None
        } else {
            items.get(self.below(items.len()))
        }
    }
}

// ---------------------------------------------------------------------------------------------
// The history model
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
struct Text {
    /// Lines without their `\n`; a CRLF line keeps its `\r`.
    lines: Vec<String>,
    final_newline: bool,
    executable: bool,
}

impl Text {
    fn bytes(&self) -> Vec<u8> {
        let mut joined = self.lines.join("\n");
        if self.final_newline && !self.lines.is_empty() {
            joined.push('\n');
        }
        joined.into_bytes()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Node {
    File(Text),
    Link(String),
    Module(u64),
}

/// The files of one commit; directories exist through the `/` in their files' paths.
type Tree = BTreeMap<String, Node>;

struct Commit {
    parents: Vec<usize>,
    tree: Tree,
    date: i64,
}

/// Lines that recur within and across files, as braces and blank lines do in source code.
const COMMON_LINES: [&str; 8] = [
    "",
    "{",
    "}",
    "    }",
    "    return x;",
    "    x += 1;",
    "// note",
    "end",
];
/// How many of 100 generated lines come from [`COMMON_LINES`]; the others are (nearly) unique.
const COMMON_PERCENT: usize = 30;

struct Generator {
    rng: Rng,
    next_line: u64,
    next_path: u64,
    /// Paths that were deleted or renamed away, with what they held.
    graveyard: Vec<(String, Node)>,
}

impl Generator {
    fn line(&mut self) -> String {
        if self.rng.chance(COMMON_PERCENT) {
            (*self.rng.pick(&COMMON_LINES).expect("lines")).to_string()
        } else {
            self.next_line += 1;
            let indent = " ".repeat(4 * self.rng.below(3));
            format!("{indent}value_{} = {};", self.next_line, self.rng.below(10))
        }
    }

    fn lines(&mut self, count: usize) -> Vec<String> {
        (0..count).map(|_| self.line()).collect()
    }

    fn text(&mut self) -> Text {
        let count = self.rng.between(3, 30);
        Text {
            lines: self.lines(count),
            final_newline: !self.rng.chance(10),
            executable: false,
        }
    }

    fn path(&mut self) -> String {
        self.next_path += 1;
        let directory = *self
            .rng
            .pick(&["", "", "src/", "src/deep/"])
            .expect("directories");
        format!("{directory}f{}.txt", self.next_path)
    }

    fn files(tree: &Tree) -> Vec<String> {
        tree.iter()
            .filter(|(path, node)| *path != ".gitattributes" && matches!(node, Node::File(_)))
            .map(|(path, _)| path.clone())
            .collect()
    }

    fn some_file(&mut self, tree: &Tree) -> Option<(String, Text)> {
        let path = self.rng.pick(&Self::files(tree))?.clone();
        match &tree[&path] {
            Node::File(text) => Some((path, text.clone())),
            _ => None,
        }
    }

    /// Replace, insert, delete, move and duplicate a few blocks.
    fn edit(&mut self, text: &mut Text) {
        for _ in 0..self.rng.between(1, 3) {
            let length = text.lines.len();
            let at = self.rng.below(length + 1);
            let span = self.rng.between(1, 5).min(length - at);
            match self.rng.below(6) {
                0 => {
                    let count = self.rng.between(1, 4);
                    let new = self.lines(count);
                    text.lines.splice(at..at + span, new);
                }
                1 => {
                    let count = self.rng.between(1, 4);
                    let new = self.lines(count);
                    text.lines.splice(at..at, new);
                }
                2 => {
                    text.lines.drain(at..at + span);
                }
                3 => {
                    let block: Vec<String> = text.lines.drain(at..at + span).collect();
                    let to = self.rng.below(text.lines.len() + 1);
                    text.lines.splice(to..to, block);
                }
                4 => {
                    let block = text.lines[at..at + span].to_vec();
                    let to = self.rng.below(length + 1);
                    text.lines.splice(to..to, block);
                }
                _ => {
                    if let Some(line) = text.lines.get_mut(at) {
                        *line = self.line();
                    }
                }
            }
        }
        text.lines.truncate(60);
    }

    /// Replace about `percent` of the lines by new ones.
    fn replace_share(&mut self, text: &mut Text, percent: usize) {
        for index in 0..text.lines.len() {
            if self.rng.chance(percent) {
                self.next_line += 1;
                text.lines[index] = format!("changed_{}", self.next_line);
            }
        }
    }

    fn delete(&mut self, tree: &mut Tree, path: &str) {
        if let Some(node) = tree.remove(path) {
            self.graveyard.push((path.to_string(), node));
        }
    }

    fn apply(&mut self, tree: &mut Tree, event: Event) {
        if event == Event::Create || Self::files(tree).len() < 2 {
            let path = self.path();
            let text = self.text();
            tree.insert(path, Node::File(text));
            return;
        }
        let Some((path, mut text)) = self.some_file(tree) else {
            return;
        };
        match event {
            Event::Create => {}
            Event::EditLines
            | Event::LineEndings
            | Event::FinalNewline
            | Event::Rewrite
            | Event::Executable
            | Event::Nul => {
                self.change(&mut text, event);
                tree.insert(path, Node::File(text));
            }
            Event::Delete => self.delete(tree, &path),
            Event::Recreate => self.recreate(tree, &path),
            Event::RenameExact => self.rename(tree, &path, text),
            Event::RenameEdit => {
                let share = self.rng.between(30, 70);
                self.replace_share(&mut text, share);
                self.rename(tree, &path, text);
            }
            Event::RenameCrowd => self.rename_in_a_crowd(tree, &path, text),
            Event::CopyDelete => self.copy_and_delete(tree, &path, &text),
            Event::Swap => self.swap(tree, path, text),
            Event::Symlink => self.toggle_symlink(tree, path, &text),
            Event::Directory => self.toggle_directory(tree, &path, text),
            Event::Submodule => self.toggle_submodule(tree, path, text),
        }
    }

    /// The events that change one file where it is.
    fn change(&mut self, text: &mut Text, event: Event) {
        match event {
            Event::EditLines => self.edit(text),
            Event::LineEndings => self.change_line_endings(text),
            Event::FinalNewline => {
                text.final_newline = !text.final_newline;
                if self.rng.chance(50) {
                    self.edit(text);
                }
            }
            Event::Rewrite => {
                let share = self.rng.between(70, 100);
                self.replace_share(text, share);
            }
            Event::Executable => {
                text.executable = !text.executable;
                if self.rng.chance(30) {
                    self.edit(text);
                }
            }
            Event::Nul => self.toggle_nul(text),
            _ => unreachable!("{event:?} does not change a file in place"),
        }
    }

    /// Switch all or some lines between LF and CRLF.
    fn change_line_endings(&mut self, text: &mut Text) {
        let crlf = !text.lines.iter().any(|line| line.ends_with('\r'));
        let all = self.rng.chance(60);
        for line in &mut text.lines {
            if all || self.rng.chance(30) {
                let bare = line.trim_end_matches('\r').to_string();
                *line = if crlf { bare + "\r" } else { bare };
            }
        }
    }

    /// Bring back a deleted path, or delete `path` if nothing was deleted yet.
    fn recreate(&mut self, tree: &mut Tree, path: &str) {
        let index = self.rng.below(self.graveyard.len().max(1));
        let Some((old, mut node)) = self.graveyard.get(index).cloned() else {
            self.delete(tree, path);
            return;
        };
        match tree.entry(old) {
            Entry::Occupied(occupied) => {
                let (old, node) = occupied.remove_entry();
                self.graveyard.push((old, node));
            }
            Entry::Vacant(vacant) => {
                if self.rng.chance(50) {
                    node = Node::File(self.text());
                }
                vacant.insert(node);
            }
        }
    }

    /// Move `text` from `path` to a new path.
    fn rename(&mut self, tree: &mut Tree, path: &str, text: Text) {
        self.delete(tree, path);
        let new = self.path();
        tree.insert(new, Node::File(text));
    }

    /// Rename a file while other files are deleted and added.
    fn rename_in_a_crowd(&mut self, tree: &mut Tree, path: &str, mut text: Text) {
        if self.rng.chance(60) {
            self.edit(&mut text);
        }
        self.delete(tree, path);
        for _ in 0..self.rng.between(2, 6) {
            if let Some((other, _)) = self.some_file(tree) {
                self.delete(tree, &other);
            }
        }
        for _ in 0..self.rng.between(2, 6) {
            let new = self.path();
            let added = self.text();
            tree.insert(new, Node::File(added));
        }
        let new = self.path();
        tree.insert(new, Node::File(text));
    }

    /// Replace a file by two copies of it, each possibly edited.
    fn copy_and_delete(&mut self, tree: &mut Tree, path: &str, text: &Text) {
        self.delete(tree, path);
        for _ in 0..2 {
            let mut copy = text.clone();
            if self.rng.chance(70) {
                let share = self.rng.between(5, 45);
                self.replace_share(&mut copy, share);
            }
            let new = self.path();
            tree.insert(new, Node::File(copy));
        }
    }

    /// Exchange the content of two files.
    fn swap(&mut self, tree: &mut Tree, path: String, text: Text) {
        if let Some((other, other_text)) = self.some_file(tree) {
            tree.insert(path, Node::File(other_text));
            tree.insert(other, Node::File(text));
        }
    }

    /// Turn a file into a submodule, or a submodule back into a file.
    fn toggle_submodule(&mut self, tree: &mut Tree, path: String, text: Text) {
        let modules: Vec<String> = tree
            .iter()
            .filter(|(_, node)| matches!(node, Node::Module(_)))
            .map(|(path, _)| path.clone())
            .collect();
        match self.rng.pick(&modules).filter(|_| self.rng_coin()) {
            Some(module) => {
                let module = module.clone();
                let back = self.previous_text(&module).unwrap_or(text);
                tree.insert(module, Node::File(back));
            }
            None => {
                self.graveyard.push((path.clone(), Node::File(text)));
                tree.insert(path, Node::Module(self.rng.next()));
            }
        }
    }

    /// Put a NUL byte into a file, or take out those it has.
    fn toggle_nul(&mut self, text: &mut Text) {
        if text.lines.iter().any(|line| line.contains('\0')) {
            for line in &mut text.lines {
                line.retain(|c| c != '\0');
            }
        } else if !text.lines.is_empty() {
            let at = self.rng.below(text.lines.len());
            text.lines[at].insert(0, '\0');
        }
        if self.rng.chance(40) {
            self.edit(text);
        }
    }

    fn rng_coin(&mut self) -> bool {
        self.rng.chance(60)
    }

    /// What `path` held when it last stopped being a regular file.
    fn previous_text(&self, path: &str) -> Option<Text> {
        self.graveyard
            .iter()
            .rev()
            .find_map(|(old, node)| match node {
                Node::File(text) if old == path => Some(text.clone()),
                _ => None,
            })
    }

    /// Turn a file into a symlink, or a symlink back into a file, with the same or another text.
    fn toggle_symlink(&mut self, tree: &mut Tree, path: String, text: &Text) {
        let links: Vec<(String, String)> = tree
            .iter()
            .filter_map(|(path, node)| match node {
                Node::Link(target) => Some((path.clone(), target.clone())),
                _ => None,
            })
            .collect();
        let back = self.rng.chance(50);
        match self.rng.pick(&links).filter(|_| back) {
            Some((link, target)) => {
                let mut restored = Text {
                    lines: target.split('\n').map(str::to_string).collect(),
                    final_newline: false,
                    executable: false,
                };
                if target.ends_with('\n') {
                    restored.lines.pop();
                    restored.final_newline = true;
                }
                if self.rng.chance(50) {
                    self.edit(&mut restored);
                }
                tree.insert(link.clone(), Node::File(restored));
            }
            None => {
                let target = if self.rng.chance(60) {
                    String::from_utf8(text.bytes()).expect("generated text is UTF-8")
                } else {
                    format!("target/{}", self.rng.below(3))
                };
                tree.insert(path, Node::Link(target.replace('\0', "")));
            }
        }
    }

    /// Replace a file by a directory of the same name, or such a directory by a file.
    fn toggle_directory(&mut self, tree: &mut Tree, path: &str, text: Text) {
        let inside: Vec<String> = tree
            .keys()
            .filter(|path| path.ends_with("/inner"))
            .cloned()
            .collect();
        match self.rng.pick(&inside).filter(|_| self.rng.0 & 1 == 0) {
            Some(inner) => {
                let inner = inner.clone();
                let name = inner.trim_end_matches("/inner").to_string();
                if let Some(node) = tree.remove(&inner) {
                    tree.retain(|path, _| !path.starts_with(&format!("{name}/")));
                    tree.insert(name, node);
                }
            }
            None => {
                tree.remove(path);
                let inner = if self.rng.chance(50) {
                    text
                } else {
                    self.text()
                };
                tree.insert(format!("{path}/inner"), Node::File(inner));
            }
        }
    }

    /// The tree of a merge: per path one side, a mixture of the sides' lines, or own edits.
    fn merge(&mut self, sides: &[&Tree]) -> Tree {
        let mut paths: Vec<&String> = sides.iter().flat_map(|tree| tree.keys()).collect();
        paths.sort();
        paths.dedup();
        let mut merged = Tree::new();
        for path in paths {
            if let Some(node) = self.merge_path(sides, path) {
                merged.insert(path.clone(), node);
            }
        }
        // A path cannot be a file and a directory at once.
        let paths: Vec<String> = merged.keys().cloned().collect();
        merged.retain(|path, _| {
            !paths.iter().any(|other| {
                other
                    .strip_prefix(path.as_str())
                    .is_some_and(|rest| rest.starts_with('/'))
            })
        });
        merged
    }

    /// What a merge of `sides` holds at `path`, or `None` if it drops the path.
    fn merge_path(&mut self, sides: &[&Tree], path: &str) -> Option<Node> {
        let nodes: Vec<&Node> = sides.iter().filter_map(|tree| tree.get(path)).collect();
        if nodes.len() < sides.len() && !self.rng.chance(65) {
            return None;
        }
        let &first = nodes.first()?;
        let mut node = first.clone();
        if nodes.iter().any(|&other| other != first) {
            node = (*self.rng.pick(&nodes).expect("a side")).clone();
            if let Node::File(text) = &mut node {
                if self.rng.chance(55) {
                    self.mix(text, &nodes);
                }
            }
        }
        if let Node::File(text) = &mut node {
            if self.rng.chance(8) {
                self.edit(text);
            }
        }
        Some(node)
    }

    /// Take alternating blocks from the sides' versions of one file.
    fn mix(&mut self, text: &mut Text, nodes: &[&Node]) {
        let versions: Vec<&Text> = nodes
            .iter()
            .filter_map(|node| match node {
                Node::File(text) => Some(text),
                _ => None,
            })
            .collect();
        let longest = versions.iter().map(|text| text.lines.len()).max();
        let mut lines = Vec::new();
        let mut at = 0;
        while at < longest.unwrap_or(0) {
            let end = at + self.rng.between(1, 6);
            if let Some(version) = self.rng.pick(&versions) {
                let length = version.lines.len();
                lines.extend_from_slice(&version.lines[at.min(length)..end.min(length)]);
            }
            at = end;
        }
        text.lines = lines;
    }

    fn event(&mut self, events: &[(Event, u64)]) -> Event {
        let total: u64 = events.iter().map(|(_, weight)| weight).sum();
        let mut roll = self.rng.next() % total;
        for &(event, weight) in events {
            if roll < weight {
                return event;
            }
            roll -= weight;
        }
        unreachable!("the weights cover every roll")
    }

    /// A history whose last commit is `HEAD`.
    fn history(&mut self, events: &[(Event, u64)]) -> Vec<Commit> {
        let mut commits = vec![self.root_commit()];
        let mut heads = vec![0];
        let target = self.rng.between(30, 60);
        while commits.len() < target || heads.len() > 1 {
            let finishing = commits.len() >= target;
            let date = commits.last().expect("the root").date
                + *self
                    .rng
                    .pick(&[60, 60, 60, 60, 60, 1, 0, 0, -90, -600])
                    .expect("steps");
            if heads.len() > 1 && (finishing || self.rng.chance(20)) {
                self.merge_step(&mut commits, &mut heads, finishing, date);
            } else if heads.len() < 4 && self.rng.chance(12) {
                let head = *self.rng.pick(&heads).expect("a head");
                heads.push(head);
            } else {
                self.commit_step(events, &mut commits, &mut heads, date);
            }
        }
        // `HEAD` is the last commit; make sure it is the remaining branch.
        if heads[0] != commits.len() - 1 {
            let last = &commits[heads[0]];
            let commit = Commit {
                parents: vec![heads[0]],
                tree: last.tree.clone(),
                date: last.date + 60,
            };
            commits.push(commit);
        }
        commits
    }

    fn root_commit(&mut self) -> Commit {
        let mut root = Tree::new();
        for _ in 0..self.rng.between(4, 8) {
            self.apply(&mut root, Event::Create);
        }
        Commit {
            parents: Vec::new(),
            tree: root,
            date: 1_600_000_000,
        }
    }

    /// Merge one or two of the other branches into one, and often end them there.
    fn merge_step(
        &mut self,
        commits: &mut Vec<Commit>,
        heads: &mut Vec<usize>,
        finishing: bool,
        date: i64,
    ) {
        let into = if finishing {
            0
        } else {
            self.rng.below(heads.len())
        };
        let mut others: Vec<usize> = (0..heads.len()).filter(|&i| i != into).collect();
        let mut parents = vec![heads[into]];
        let wanted = if self.rng.chance(15) { 2 } else { 1 };
        let mut merged_branches = Vec::new();
        while merged_branches.len() < wanted && !others.is_empty() {
            let branch = others.remove(self.rng.below(others.len()));
            if !parents.contains(&heads[branch]) {
                parents.push(heads[branch]);
            }
            merged_branches.push(branch);
        }
        if parents.len() > 1 {
            let sides: Vec<&Tree> = parents.iter().map(|&p| &commits[p].tree).collect();
            let tree = self.merge(&sides);
            heads[into] = commits.len();
            commits.push(Commit {
                parents,
                tree,
                date,
            });
        }
        if finishing || self.rng.chance(60) {
            merged_branches.sort_unstable();
            for branch in merged_branches.into_iter().rev() {
                heads.remove(branch);
            }
        }
    }

    /// Add a commit with a few events to one branch.
    fn commit_step(
        &mut self,
        events: &[(Event, u64)],
        commits: &mut Vec<Commit>,
        heads: &mut [usize],
        date: i64,
    ) {
        let branch = self.rng.below(heads.len());
        let parent = heads[branch];
        let mut tree = commits[parent].tree.clone();
        for _ in 0..self.rng.between(1, 3) {
            let event = self.event(events);
            self.apply(&mut tree, event);
        }
        heads[branch] = commits.len();
        commits.push(Commit {
            parents: vec![parent],
            tree,
            date,
        });
    }

    fn attributes(&mut self, tree: &Tree) -> String {
        let mut attributes = String::new();
        let mut paths = Self::files(tree);
        for _ in 0..self.rng.between(1, 3) {
            if paths.is_empty() {
                break;
            }
            let path = paths.remove(self.rng.below(paths.len()));
            let attribute = if self.rng.chance(50) {
                "-diff"
            } else {
                "binary"
            };
            writeln!(attributes, "{path} {attribute}").expect("writing to a string");
        }
        attributes
    }
}

// ---------------------------------------------------------------------------------------------
// Building the repository
// ---------------------------------------------------------------------------------------------

fn import_stream(commits: &[Commit]) -> Vec<u8> {
    let mut stream = Vec::new();
    for (index, commit) in commits.iter().enumerate() {
        let date = commit.date;
        write!(
            stream,
            "commit refs/heads/main\nmark :{}\n\
             author A U Thor <author@example.com> {date} +0100\n\
             committer C O Mitter <committer@example.com> {date} -0230\n",
            index + 1
        )
        .expect("writing to memory");
        write_data(&mut stream, format!("commit {index}\n").as_bytes());
        for (number, parent) in commit.parents.iter().enumerate() {
            let keyword = if number == 0 { "from" } else { "merge" };
            writeln!(stream, "{keyword} :{}", parent + 1).expect("writing to memory");
        }
        stream.extend_from_slice(b"deleteall\n");
        for (path, node) in &commit.tree {
            write_node(&mut stream, path, node);
        }
        stream.push(b'\n');
    }
    stream
}

fn write_data(stream: &mut Vec<u8>, bytes: &[u8]) {
    writeln!(stream, "data {}", bytes.len()).expect("writing to memory");
    stream.extend_from_slice(bytes);
    stream.push(b'\n');
}

fn write_node(stream: &mut Vec<u8>, path: &str, node: &Node) {
    match node {
        Node::File(text) => {
            let mode = if text.executable { "100755" } else { "100644" };
            writeln!(stream, "M {mode} inline {path}").expect("writing to memory");
            write_data(stream, &text.bytes());
        }
        Node::Link(target) => {
            writeln!(stream, "M 120000 inline {path}").expect("writing to memory");
            write_data(stream, target.as_bytes());
        }
        Node::Module(id) => {
            writeln!(stream, "M 160000 {id:040x} {path}").expect("writing to memory");
        }
    }
}

fn git(directory: &Path, args: &[&str], input: &[u8]) -> Result<Vec<u8>, String> {
    let mut child = common::fixture_git(directory)
        .args(args)
        .current_dir(directory)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("XDG_CONFIG_HOME")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not run git: {e}"))?;
    child
        .stdin
        .take()
        .expect("stdin is piped")
        .write_all(input)
        .map_err(|e| format!("could not write to git: {e}"))?;
    let output = child
        .wait_with_output()
        .map_err(|e| format!("could not wait for git: {e}"))?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(String::from_utf8_lossy(&output.stderr).into_owned())
    }
}

/// Build the repository and return the hash of every commit.
fn build(directory: &Path, commits: &[Commit], commit_graph: bool) -> Vec<String> {
    let run = |args: &[&str], input: &[u8]| {
        git(directory, args, input).unwrap_or_else(|e| panic!("git {args:?} failed: {e}"))
    };
    run(&["init", "--quiet", "--initial-branch=main"], b"");
    // The engine reads the user's configuration in process; the repository's own wins over it.
    let config = directory.join(".git/config");
    let mut settings = std::fs::read_to_string(&config).expect("repository config");
    settings.push_str(
        "[core]\n\tautocrlf = false\n\tattributesFile = no-such-file\n\
         [diff]\n\talgorithm = myers\n\tindentHeuristic = true\n\trenames = true\n\
         [blame]\n\tshowRoot = false\n\tignoreRevsFile =\n",
    );
    std::fs::write(&config, settings).expect("repository config");
    run(
        &["fast-import", "--quiet", "--export-marks=.git/marks"],
        &import_stream(commits),
    );
    let marks = std::fs::read_to_string(directory.join(".git/marks")).expect("marks");
    let mut hashes = vec![String::new(); commits.len()];
    for line in marks.lines() {
        let (mark, hash) = line.split_once(' ').expect("mark line");
        let mark: usize = mark.trim_start_matches(':').parse().expect("mark number");
        hashes[mark - 1] = hash.to_string();
    }
    if let Some(Node::File(attributes)) = commits.last().and_then(|c| c.tree.get(".gitattributes"))
    {
        run(&["read-tree", "HEAD"], b"");
        std::fs::write(directory.join(".gitattributes"), attributes.bytes())
            .expect("attributes file");
    }
    if commit_graph {
        run(
            &["commit-graph", "write", "--reachable", "--changed-paths"],
            b"",
        );
    }
    hashes
}

// ---------------------------------------------------------------------------------------------
// The two answers
// ---------------------------------------------------------------------------------------------

/// What one line of a blame says.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Line {
    commit: String,
    original_line: usize,
    file: String,
    boundary: bool,
    previous: Option<(String, String)>,
    content: String,
}

/// Parse `git blame --porcelain`. Commit details follow only a commit's first group, and a
/// `filename` (with its `previous`) again where the commit is blamed under another name.
fn parse_porcelain(porcelain: &[u8]) -> Vec<Line> {
    #[derive(Default, Clone)]
    struct Origin {
        file: String,
        boundary: bool,
        previous: Option<(String, String)>,
    }
    let mut origins: HashMap<String, Origin> = HashMap::new();
    let mut lines = Vec::new();
    let mut header: Option<(String, usize)> = None;
    let mut previous = None;
    let mut boundary = false;
    for raw in porcelain.split(|&b| b == b'\n') {
        if let Some(content) = raw.strip_prefix(b"\t") {
            let (commit, original_line) = header.take().expect("a header before the content");
            let origin = origins.get(&commit).cloned().unwrap_or_default();
            previous = None;
            boundary = false;
            lines.push(Line {
                commit,
                original_line,
                file: origin.file,
                boundary: origin.boundary,
                previous: origin.previous,
                content: String::from_utf8_lossy(content.strip_suffix(b"\r").unwrap_or(content))
                    .into_owned(),
            });
            continue;
        }
        let text = String::from_utf8_lossy(raw);
        match &header {
            None => {
                let mut fields = text.split(' ');
                if let (Some(commit), Some(original)) = (fields.next(), fields.next()) {
                    header = Some((commit.to_string(), original.parse().expect("line number")));
                }
            }
            Some((commit, _)) => {
                if text == "boundary" {
                    boundary = true;
                } else if let Some(rest) = text.strip_prefix("previous ") {
                    previous = rest
                        .split_once(' ')
                        .map(|(hash, path)| (hash.to_string(), path.to_string()));
                } else if let Some(file) = text.strip_prefix("filename ") {
                    let origin = origins.entry(commit.clone()).or_default();
                    origin.file = file.to_string();
                    origin.previous = previous.clone();
                    origin.boundary |= boundary;
                }
            }
        }
    }
    lines
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    File,
    Link,
    Directory,
    Module,
}

/// The outcome of one comparison.
enum Verdict {
    Equal,
    /// The engine reported a state without lines that the file really is in.
    State(&'static str),
    Declined(String),
    Different(String),
}

fn first_difference(git: &[Line], engine: &[Line]) -> Verdict {
    if git == engine {
        return Verdict::Equal;
    }
    let at = git
        .iter()
        .zip(engine)
        .position(|(g, e)| g != e)
        .unwrap_or(git.len().min(engine.len()));
    Verdict::Different(format!(
        "line {} of {} (engine: {}):\n      git    {:?}\n      engine {:?}",
        at + 1,
        git.len(),
        engine.len(),
        git.get(at),
        engine.get(at),
    ))
}

/// Ask `ggl-core`, and compare with Git where it gives an answer.
fn compare_core(
    directory: &Path,
    repo: &Repo,
    path: &str,
    revision: &str,
    node: Option<&Node>,
) -> Verdict {
    let blame = match read_blame(repo, path, revision) {
        Ok(blame) => blame,
        Err(error) if error.kind == ErrorKind::Unsupported => {
            return Verdict::Declined(error.to_string())
        }
        Err(error) => return Verdict::Different(format!("engine error: {error}")),
    };
    let Some(Node::File(text)) = node else {
        return Verdict::Different(format!("engine answered {:?} for a non-file", blame.state));
    };
    let bytes = text.bytes();
    let is_binary = bytes[..bytes.len().min(BINARY_SNIFF_BYTES)].contains(&0);
    match blame.state {
        BlameState::Binary if is_binary => Verdict::State("binary"),
        BlameState::Empty if bytes.is_empty() => Verdict::State("empty"),
        BlameState::Lines => {
            let engine: Vec<Line> = blame
                .hunks
                .iter()
                .flat_map(|hunk| {
                    let boundary = blame.commits[&hunk.commit_hash].boundary;
                    hunk.lines
                        .iter()
                        .enumerate()
                        .map(move |(offset, line)| Line {
                            commit: hunk.commit_hash.clone(),
                            original_line: hunk.orig_start_line + offset,
                            file: hunk.filename.clone(),
                            boundary,
                            previous: hunk
                                .previous
                                .as_ref()
                                .map(|p| (p.hash.clone(), p.path.clone())),
                            content: line.content.clone(),
                        })
                })
                .collect();
            against_git(directory, path, revision, &engine)
        }
        state => Verdict::Different(format!("engine state {state:?} for this file")),
    }
}

fn against_git(directory: &Path, path: &str, revision: &str, engine: &[Line]) -> Verdict {
    match git(
        directory,
        &["blame", "--porcelain", revision, "--", path],
        b"",
    ) {
        Ok(porcelain) => first_difference(&parse_porcelain(&porcelain), engine),
        Err(error) => Verdict::Different(format!("git blame failed: {error}")),
    }
}

/// Call `ggl-blame` the way `ggl-core` does, for entries `ggl-core` refuses.
fn blame_directly(directory: &Path, path: &str, revision: &str) -> Result<Vec<Line>, String> {
    fn message(error: impl std::fmt::Display) -> String {
        error.to_string()
    }
    let repo = gix::open(directory).map_err(message)?;
    let commit = gix::ObjectId::from_hex(revision.as_bytes()).map_err(message)?;
    let commit_graph = repo.commit_graph_if_enabled().map_err(message)?;
    let mut graph = repo
        .revision_graph_with_commit_graph::<ggl_blame::CommitMetadata>(commit_graph.as_ref())
        .map_err(message)?;
    let mut resource_cache = repo.diff_resource_cache_for_tree_diff().map_err(message)?;
    let bloom = commit_graph.as_ref().and_then(|_| {
        ggl_blame::BloomIndex::open(repo.objects.store_ref().path(), repo.object_hash())
    });
    let outcome = ggl_blame::file_with_bloom(
        &repo.objects,
        ggl_blame::Start::Commit(commit),
        &mut graph,
        &mut resource_cache,
        path.as_bytes().as_bstr(),
        ggl_blame::Options {
            diff_algorithm: gix::diff::blob::Algorithm::Myers,
            ranges: ggl_blame::BlameRanges::WholeFile,
            since: None,
            rewrites: Some(gix::diff::Rewrites {
                copies: None,
                percentage: Some(0.5),
                limit: 1000,
                track_empty: false,
            }),
            debug_track_path: false,
        },
        bloom.as_ref(),
    )
    .map_err(message)?;

    let text = String::from_utf8_lossy(&outcome.blob);
    let contents: Vec<&str> = text
        .split_inclusive('\n')
        .map(|line| {
            let line = line.strip_suffix('\n').unwrap_or(line);
            line.strip_suffix('\r').unwrap_or(line)
        })
        .collect();
    let mut entries = outcome.entries;
    entries.sort_by_key(|entry| entry.start_in_blamed_file);
    let mut lines = Vec::new();
    for entry in entries {
        for offset in 0..entry.len.get() {
            let at = (entry.start_in_blamed_file + offset) as usize;
            lines.push(Line {
                commit: entry.commit_id.to_string(),
                original_line: (entry.start_in_source_file + offset) as usize + 1,
                file: entry
                    .source_file_name
                    .as_ref()
                    .map_or_else(|| path.to_string(), |name| name.to_string()),
                boundary: entry.boundary,
                previous: entry
                    .previous
                    .as_ref()
                    .map(|(hash, path)| (hash.to_string(), path.to_string())),
                content: contents.get(at).copied().unwrap_or("<missing>").to_string(),
            });
        }
    }
    Ok(lines)
}

// ---------------------------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------------------------

#[derive(Default)]
struct Report {
    equal: u64,
    states: BTreeMap<&'static str, u64>,
    allowed_declines: u64,
    forbidden_declines: BTreeMap<String, u64>,
    different: u64,
    /// The seed and description of each failure.
    failures: Vec<(u64, String)>,
}

impl Report {
    fn add(&mut self, seed: u64, what: &str, requested: Kind, verdict: Verdict) -> bool {
        match verdict {
            Verdict::Equal => self.equal += 1,
            Verdict::State(state) => *self.states.entry(state).or_default() += 1,
            Verdict::Declined(message) if allowed_decline(requested, &message) => {
                self.allowed_declines += 1;
            }
            Verdict::Declined(message) => {
                self.failures
                    .push((seed, format!("{what}: declined: {message}")));
                // Count by reason, not by the quoted paths in it.
                let reason: Vec<&str> = message.split('"').step_by(2).collect();
                *self
                    .forbidden_declines
                    .entry(reason.join("\"..\""))
                    .or_default() += 1;
                return false;
            }
            Verdict::Different(difference) => {
                self.different += 1;
                self.failures
                    .push((seed, format!("{what}: different: {difference}")));
                return false;
            }
        }
        true
    }
}

fn environment(name: &str) -> Option<u64> {
    let value = std::env::var(name).ok()?;
    Some(
        value
            .parse()
            .unwrap_or_else(|_| panic!("{name} must be a number, not {value:?}")),
    )
}

/// What the requested `path` is in `tree`.
fn kind_of(tree: &Tree, path: &str) -> Kind {
    match tree.get(path) {
        Some(Node::File(_)) => Kind::File,
        Some(Node::Link(_)) => Kind::Link,
        Some(Node::Module(_)) => Kind::Module,
        None => Kind::Directory,
    }
}

/// An engine panic is a failure of that comparison, reported with its seed like any other.
fn catching(compare: impl FnOnce() -> Verdict) -> Verdict {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(compare))
        .unwrap_or_else(|_| Verdict::Different("the engine panicked (see above)".to_string()))
}

/// Give the last commit a `.gitattributes` that marks some of its files as binary.
fn add_attributes(generator: &mut Generator, commits: &mut [Commit]) {
    let head = commits.last_mut().expect("a history");
    let text = generator.attributes(&head.tree);
    let lines = text.lines().map(str::to_string).collect();
    head.tree.insert(
        ".gitattributes".to_string(),
        Node::File(Text {
            lines,
            final_newline: true,
            executable: false,
        }),
    );
}

/// The files to blame, each as a commit number and a path.
fn requests(generator: &mut Generator, commits: &[Commit]) -> Vec<(usize, String)> {
    // Every path of `HEAD`, then a few paths of some older revisions.
    let head = commits.len() - 1;
    let mut requests: Vec<(usize, String)> = commits[head]
        .tree
        .keys()
        .map(|path| (head, path.clone()))
        .collect();
    for _ in 0..3 {
        let at = generator.rng.below(head);
        let paths: Vec<&String> = commits[at].tree.keys().collect();
        for _ in 0..3 {
            if let Some(&path) = generator.rng.pick(&paths) {
                requests.push((at, path.clone()));
            }
        }
    }
    // Directories, which must be declined.
    for path in commits[head].tree.keys() {
        if let Some(name) = path.strip_suffix("/inner") {
            requests.push((head, name.to_string()));
        }
    }
    requests
}

/// Every verdict on one requested file, each with its description and what was requested.
fn compare(
    directory: &Path,
    repo: &Repo,
    path: &str,
    revision: &str,
    hash: &str,
    node: Option<&Node>,
    (what, kind): (String, Kind),
) -> Vec<(String, Kind, Verdict)> {
    let verdict = catching(|| compare_core(directory, repo, path, revision, node));
    let mut verdicts = vec![(what.clone(), kind, verdict)];
    if kind == Kind::Link {
        let verdict = catching(|| match blame_directly(directory, path, hash) {
            Ok(engine) => against_git(directory, path, revision, &engine),
            Err(error) => Verdict::Declined(format!("ggl-blame: {error}")),
        });
        // Nothing may be declined here: the request goes past the `ggl-core` refusal.
        verdicts.push((format!("ggl-blame directly, {what}"), Kind::File, verdict));
    }
    verdicts
}

fn run_seed(theme: &Theme, seed: u64, report: &Mutex<Report>) {
    let mut generator = Generator {
        rng: Rng(seed.wrapping_mul(0x0001_0000_0001) ^ (theme.salt << 56)),
        next_line: 0,
        next_path: 0,
        graveyard: Vec::new(),
    };
    let mut commits = generator.history(theme.events);
    let commit_graph = generator.rng.chance(35);
    if theme.attributes && generator.rng.chance(50) {
        add_attributes(&mut generator, &mut commits);
    }

    let directory = tempfile::tempdir().expect("temporary directory");
    let hashes = build(directory.path(), &commits, commit_graph);
    let repo = Repo::discover(directory.path()).expect("could not open the fixture repository");

    let head = commits.len() - 1;
    let requests = requests(&mut generator, &commits);

    let mut passed = true;
    for (at, path) in requests {
        let tree = &commits[at].tree;
        let revision = if at == head { "HEAD" } else { &hashes[at] };
        let kind = kind_of(tree, &path);
        let what = format!(
            "path {path} at {revision} (commit {at} of {head}, {kind:?}, commit-graph {commit_graph})"
        );
        let verdicts = compare(
            directory.path(),
            &repo,
            &path,
            revision,
            &hashes[at],
            tree.get(&path),
            (what, kind),
        );
        let mut report = report.lock().expect("report");
        for (what, kind, verdict) in verdicts {
            passed &= report.add(seed, &what, kind, verdict);
        }
    }

    if !passed && std::env::var_os("GGL_BLAME_FUZZ_KEEP").is_some() {
        eprintln!(
            "seed {seed} of theme {} kept in {}",
            theme.name,
            directory.keep().display()
        );
    }
}

fn run_theme(theme: &Theme) {
    let first = environment("GGL_BLAME_FUZZ_FIRST_SEED").unwrap_or(1);
    let count = environment("GGL_BLAME_FUZZ_SEEDS").unwrap_or(theme.seeds);
    let report = Mutex::new(Report::default());
    let next = AtomicU64::new(0);
    std::thread::scope(|scope| {
        for _ in 0..3 {
            scope.spawn(|| loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                if index >= count {
                    break;
                }
                run_seed(theme, first + index, &report);
            });
        }
    });

    let mut report = report.into_inner().expect("report");
    let forbidden: u64 = report.forbidden_declines.values().sum();
    println!(
        "theme {}: seeds {first}..{}: equal {}, states {:?}, declined (allowed) {}, \
         declined (forbidden) {forbidden}, different {}",
        theme.name,
        first + count,
        report.equal,
        report.states,
        report.allowed_declines,
        report.different,
    );
    for (message, times) in &report.forbidden_declines {
        println!("  {times} x {message}");
    }
    report.failures.sort();
    for (seed, failure) in report.failures.iter().take(12) {
        println!("  seed {seed}: {failure}");
    }
    assert!(
        report.failures.is_empty(),
        "{} comparisons of theme {} failed; repeat one with GGL_BLAME_FUZZ_FIRST_SEED=<seed> \
         GGL_BLAME_FUZZ_SEEDS=1 (first: seed {}: {})",
        report.failures.len(),
        theme.name,
        report.failures[0].0,
        report.failures[0].1,
    );
}
