// SPDX-License-Identifier: AGPL-3.0-or-later

//! Blame across renames: which file it follows into, and what it reads to find out.
//!
//! Git asks for the source of one file at a time, so a commit that adds several files like a
//! deleted one is followed into it from each of them. The expected answer always comes from
//! `git blame --porcelain` on the same fixture. What a case is about is stated as well, as the
//! file its lines have to come from, so that a fixture that misses its point fails.

#[macro_use]
mod common;

use std::cell::Cell;
use std::fmt::Write;

use ggl_core::blame::read_blame;
use ggl_core::error::ErrorKind;
use ggl_core::repository::Repo;
use gix::bstr::ByteSlice;

use common::TestRepo;

/// What a commit has at a path.
#[derive(Clone)]
enum Entry {
    File(String),
    Link(&'static str),
    Submodule,
}
use Entry::{File, Link, Submodule};

type Files = Vec<(String, Entry)>;

/// A commit: the indices of its parents in the case, and all files it has.
type Commit = (Vec<usize>, Files);

/// A history, and the question asked about its last commit.
struct Case {
    name: &'static str,
    commits: Vec<Commit>,
    blame: &'static str,
    /// The other file that some lines come from, or `None` if all are new in the last commit.
    source: Option<&'static str>,
}

/// One blamed line: its commit, its line number there, and the name the file has there.
type Line = (String, usize, String);

/// `count` lines that no other `prefix` has, starting with number `first`. All are equally long,
/// so that the share of equal lines is the similarity of two files.
fn lines(prefix: char, first: usize, count: usize) -> String {
    (first..first + count).fold(String::new(), |mut text, line| {
        writeln!(text, "{prefix} {line:04}").unwrap();
        text
    })
}

/// The 40 lines most cases rename.
fn original() -> String {
    lines('s', 0, 40)
}

/// 40 lines, of which the first `kept` are the ones of [`original()`].
fn similar(kept: usize, other: char) -> Entry {
    File(lines('s', 0, kept) + &lines(other, 0, 40 - kept))
}

/// [`original()`] with one line added in the middle, and the last `replaced` lines replaced.
fn extended(replaced: usize) -> Entry {
    let kept = lines('s', 20, 20 - replaced);
    File(lines('s', 0, 20) + "added\n" + &kept + &lines('r', 0, replaced))
}

fn files<const N: usize>(entries: [(&str, Entry); N]) -> Files {
    entries
        .into_iter()
        .map(|(path, entry)| (path.to_owned(), entry))
        .collect()
}

/// A case of two commits. The second has nothing but the files in `after`.
fn renamed<const N: usize, const M: usize>(
    name: &'static str,
    before: [(&str, Entry); N],
    after: [(&str, Entry); M],
    blame: &'static str,
    source: Option<&'static str>,
) -> Case {
    Case {
        name,
        commits: vec![(vec![], files(before)), (vec![0], files(after))],
        blame,
        source,
    }
}

/// `new` in a merge of `parents` with one file each, all children of a commit that has `old`.
fn merged(name: &'static str, merge: Entry, parents: Vec<(&str, Entry)>) -> Case {
    let mut commits = vec![(vec![], files([("old", File(original()))]))];
    let merge_parents = (1..=parents.len()).collect();
    commits.extend(parents.into_iter().map(|file| (vec![0], files([file]))));
    commits.push((merge_parents, files([("new", merge)])));
    Case {
        name,
        commits,
        blame: "new",
        source: Some("old"),
    }
}

/// Add the `git fast-import` command that puts `entry` at `path`.
fn add_file(stream: &mut String, path: &str, entry: &Entry) {
    let (mode, content) = match entry {
        File(content) => ("100644", content.as_str()),
        Link(target) => ("120000", *target),
        Submodule => {
            writeln!(stream, "M 160000 {} {path}", "1".repeat(40)).unwrap();
            return;
        }
    };
    let len = content.len();
    write!(stream, "M {mode} inline {path}\ndata {len}\n{content}\n").unwrap();
}

/// Create the history of every case at `refs/heads/<index of the case>`, all in one process.
fn import(cases: &[Case]) -> TestRepo {
    let mut stream = String::new();
    let mut mark = 0;
    for (index, case) in cases.iter().enumerate() {
        let first_mark = mark + 1;
        for (parents, files) in &case.commits {
            mark += 1;
            let time = 1_600_000_000 + mark * 60;
            write!(
                stream,
                "commit refs/heads/{index}\nmark :{mark}\n\
                 committer Test User <test@example.com> {time} +0000\ndata 0\n"
            )
            .unwrap();
            for (nth, parent) in parents.iter().enumerate() {
                let command = if nth == 0 { "from" } else { "merge" };
                writeln!(stream, "{command} :{}", first_mark + parent).unwrap();
            }
            stream.push_str("deleteall\n");
            for (path, entry) in files {
                add_file(&mut stream, path, entry);
            }
        }
    }
    let repo = TestRepo::new();
    repo.git_stdin(&["fast-import", "--quiet"], &stream);
    repo
}

fn git_lines(repo: &TestRepo, rev: &str, path: &str) -> Vec<Line> {
    let porcelain = repo.git(&["blame", "--line-porcelain", rev, "--", path]);
    let mut lines = Vec::new();
    let mut origin = None;
    let mut file = String::new();
    for line in porcelain.lines() {
        if line.starts_with('\t') {
            let (commit, original_line) = origin.take().expect("a header before each line");
            lines.push((commit, original_line, file.clone()));
        } else if origin.is_none() {
            let mut fields = line.split(' ');
            let commit = fields.next().expect("a commit").to_owned();
            let original_line = fields.next().expect("a line number");
            origin = Some((commit, original_line.parse().expect("a line number")));
        } else if let Some(name) = line.strip_prefix("filename ") {
            name.clone_into(&mut file);
        }
    }
    lines
}

/// The engine's answer, or `None` if it leaves the question to Git.
fn engine_lines(engine: &Repo, rev: &str, path: &str) -> Option<Vec<Line>> {
    let blame = match read_blame(engine, path, rev) {
        Ok(blame) => blame,
        Err(err) if err.kind == ErrorKind::Unsupported => return None,
        Err(err) => panic!("blame of {path} failed: {err}"),
    };
    let lines = blame.hunks.into_iter().flat_map(|hunk| {
        let (commit, file) = (hunk.commit_hash, hunk.filename);
        hunk.lines
            .into_iter()
            .map(move |line| (commit.clone(), line.orig_line, file.clone()))
    });
    Some(lines.collect())
}

/// Compare the engine with Git on every case, without and with a commit-graph file.
/// Returns the names of the cases that the engine left to Git.
#[track_caller]
fn assert_matches_git(cases: &[Case]) -> Vec<&'static str> {
    let repo = import(cases);
    let expected: Vec<_> = cases
        .iter()
        .enumerate()
        .map(|(index, case)| git_lines(&repo, &format!("refs/heads/{index}"), case.blame))
        .collect();
    for (case, expected) in cases.iter().zip(&expected) {
        let source = expected.iter().find(|(_, _, file)| file != case.blame);
        assert_eq!(
            source.map(|(_, _, file)| file.as_str()),
            case.source,
            "{}: git follows another file than this case is about",
            case.name
        );
    }

    let mut wrong = Vec::new();
    let mut declined = Vec::new();
    for with_commit_graph in [false, true] {
        if with_commit_graph {
            repo.git(&["commit-graph", "write", "--reachable", "--changed-paths"]);
        }
        let engine = Repo::discover(repo.path()).expect("could not open the fixture repository");
        for (index, (case, expected)) in cases.iter().zip(&expected).enumerate() {
            let rev = format!("refs/heads/{index}");
            match engine_lines(&engine, &rev, case.blame) {
                Some(lines) if lines == *expected => {}
                Some(_) => wrong.push(case.name),
                None => declined.push(case.name),
            }
        }
    }
    assert_eq!(wrong, Vec::<&str>::new(), "engine and git disagree");
    declined
}

/// Like [`assert_matches_git()`], for cases that the engine has to answer itself.
#[track_caller]
fn assert_answers_like_git(cases: &[Case]) {
    assert_eq!(assert_matches_git(cases), Vec::<&str>::new(), "declined");
}

#[test]
fn every_added_file_is_followed_to_its_own_best_source() {
    require_git!();
    let copies = |name, kept_in_a, kept_in_b, blame| {
        let after = [
            ("a", similar(kept_in_a, 'a')),
            ("b", similar(kept_in_b, 'b')),
        ];
        renamed(name, [("old", File(original()))], after, blame, Some("old"))
    };
    // `b` is more like `s1` than `a` is, and `s2` is only the second best source for `a`.
    let rivals = |blame| {
        let before = [("s1", File(original())), ("s2", similar(24, 't'))];
        let after = [("a", similar(34, 'a')), ("b", similar(39, 'b'))];
        renamed("rivals", before, after, blame, Some("s1"))
    };
    assert_answers_like_git(&[
        copies("two exact copies", 40, 40, "a"),
        copies("two exact copies", 40, 40, "b"),
        copies("two edited copies", 36, 32, "a"),
        copies("two edited copies", 36, 32, "b"),
        copies("an exact and an edited copy", 40, 32, "b"),
        rivals("a"),
        rivals("b"),
    ]);
}

#[test]
fn equally_good_sources_are_ranked_like_git_ranks_them() {
    require_git!();
    let twins = |name, kept, blame, source| {
        let before = [("d1/x", File(original())), ("d2/y", File(original()))];
        renamed(
            name,
            before,
            [(blame, similar(kept, 'n'))],
            blame,
            Some(source),
        )
    };
    let siblings = ["a/b", "a-b", "a.b"].map(|path| (path, File(original())));
    assert_answers_like_git(&[
        twins("exact, name of the first", 40, "n/x", "d1/x"),
        twins("exact, name of the second", 40, "n/y", "d2/y"),
        twins("exact, name of neither", 40, "n/z", "d1/x"),
        twins("edited, name of the second", 24, "n/y", "d2/y"),
        twins("edited, name of neither", 24, "n/z", "d1/x"),
        // `-` and `.` sort before `/`.
        renamed(
            "path order",
            siblings,
            [("n", similar(30, 'n'))],
            "n",
            Some("a-b"),
        ),
    ]);
}

/// A deleted file with the name of the new one is taken from 75 % on, even if another one is
/// more alike, unless more deleted files have that name.
#[test]
fn a_source_with_the_same_file_name_is_preferred_like_git_does() {
    require_git!();
    let better = || ("o/z", similar(38, 'r'));
    let case = |name, kept, other, source| {
        let before = [("o/x", similar(kept, 'q')), better(), other];
        renamed(
            name,
            before,
            [("n/x", File(original()))],
            "n/x",
            Some(source),
        )
    };
    let unrelated = || ("p/u", File(lines('u', 0, 40)));
    assert_answers_like_git(&[
        case("75 % alike", 30, unrelated(), "o/x"),
        case("less than 75 % alike", 29, unrelated(), "o/z"),
        case("beside an exact one", 32, ("p/y", File(original())), "p/y"),
        case("deleted twice", 32, ("p/x", similar(33, 'p')), "o/z"),
        case(
            "deleted twice, once empty",
            32,
            ("p/x", File(String::new())),
            "o/z",
        ),
        // Another added file has no say in it.
        renamed(
            "added twice",
            [("o/x", similar(32, 'q')), better()],
            [("n/x", File(original())), ("m/x", File(lines('u', 0, 40)))],
            "n/x",
            Some("o/x"),
        ),
    ]);
}

#[test]
fn a_source_needs_half_of_the_larger_file() {
    require_git!();
    let first = |count| File(lines('s', 0, count));
    let edited = |kept| File(lines('s', 0, kept) + &lines('n', 0, 100 - kept));
    let case =
        |name, old, new, source| renamed(name, [("old", old)], [("new", new)], "new", source);
    assert_answers_like_git(&[
        case("49 % kept", first(100), edited(49), None),
        case("50 % kept", first(100), edited(50), Some("old")),
        case("grown from 49 %", first(49), first(100), None),
        case("grown from 50 %", first(50), first(100), Some("old")),
        case("cut to 49 %", first(100), first(49), None),
        case("cut to 50 %", first(100), first(50), Some("old")),
        case("one line in many", first(1), first(100), None),
        case("empty source", first(0), first(100), None),
        Case {
            name: "renamed while empty",
            commits: vec![
                (vec![], files([("old", first(100))])),
                (vec![0], files([("old", first(0))])),
                (vec![1], files([("new", first(0))])),
                (vec![2], files([("new", first(100))])),
            ],
            blame: "new",
            source: None,
        },
        renamed(
            "only a changed file is alike",
            [("kept", first(100))],
            [("kept", first(1)), ("new", first(100))],
            "new",
            None,
        ),
    ]);
}

/// Every parent but the unrelated ones has the line that [`extended()`] adds, so the commit of
/// that line tells which parent was asked first.
#[test]
fn a_merge_follows_renames_from_every_parent() {
    require_git!();
    let old = |replaced| ("old", extended(replaced));
    let new = |replaced| ("new", extended(replaced));
    let other = || ("other", File(lines('t', 0, 40)));
    let unrelated = || ("unrelated", File(lines('u', 0, 40)));
    let half_other = File(lines('s', 0, 30) + &lines('t', 0, 30));
    let below = || ("new/below", extended(1));
    let merge = |name, parents| merged(name, extended(0), parents);
    assert_answers_like_git(&[
        merged(
            "a source in each",
            half_other,
            vec![("old", File(original())), other()],
        ),
        merge("both renamed", vec![old(1), old(2)]),
        merge("renamed in the first", vec![old(1), new(2)]),
        merge("renamed in the second", vec![new(1), old(2)]),
        merge("no source in the first", vec![unrelated(), old(1)]),
        // The very same file wins over any other, and most of all under the same name.
        merge("same file in the second", vec![new(1), old(0)]),
        merge("both renamed, second same", vec![old(1), old(0)]),
        merge("both renamed, both same", vec![old(0), old(0)]),
        merge("same file, then with its name", vec![old(0), new(0)]),
        merge("a directory, then the same file", vec![below(), old(0)]),
        merge("same file in the third", vec![new(1), old(2), old(0)]),
    ]);
}

#[test]
fn a_file_that_takes_the_place_of_a_directory_is_followed() {
    require_git!();
    let original = || File(original());
    let edited = || similar(36, 'n');
    let other = || File(lines('u', 0, 40));
    // `f-g` sorts between the file `f` and the directory `f`.
    let neighbor = || ("f-g", other());
    let elsewhere = [("f/in", other()), ("old", original()), neighbor()];
    let inside = [("f/in", original()), neighbor()];
    let nowhere = [("f/in", other()), neighbor()];
    assert_answers_like_git(&[
        renamed(
            "source elsewhere",
            elsewhere,
            [("f", edited()), neighbor()],
            "f",
            Some("old"),
        ),
        renamed(
            "source in it",
            inside,
            [("f", edited()), neighbor()],
            "f",
            Some("f/in"),
        ),
        renamed(
            "no source",
            nowhere,
            [("f", original()), neighbor()],
            "f",
            None,
        ),
        renamed(
            "into a directory of its name",
            [("f", original())],
            [("f/in", edited())],
            "f/in",
            Some("f"),
        ),
        renamed(
            "away from a new directory",
            [("f", original())],
            [("f/in", other()), ("g", edited())],
            "g",
            Some("f"),
        ),
    ]);
}

#[test]
fn symlinks_and_submodules_are_no_sources() {
    require_git!();
    let case = |name, old, new| renamed(name, [("old", old)], [("new", new)], "new", None);
    // The file did not go away here: its path is a symlink or a submodule now.
    let replaced = |name, by| {
        let after = [("old", by), ("new", similar(36, 'n'))];
        renamed(name, [("old", File(original()))], after, "new", None)
    };
    assert_answers_like_git(&[
        case("symlink, same content", Link("text"), File("text".into())),
        case("submodule", Submodule, File(original())),
        replaced("a symlink took its place", Link("target")),
        replaced("a submodule took its place", Submodule),
    ]);
}

/// To Git, a path that was a symlink or a submodule has a changed type. It is not new, so there
/// is no search for a source, even if there is a good one.
#[test]
fn a_file_that_takes_the_place_of_a_symlink_or_submodule_is_not_followed() {
    require_git!();
    let case = |name, was, is: Entry| {
        let before = [("f", was), ("old", File(original()))];
        renamed(name, before, [("f", is)], "f", None)
    };
    assert_answers_like_git(&[
        case("symlink, exact source", Link("t"), File(original())),
        case("symlink, edited source", Link("t"), similar(36, 'n')),
        case("symlink, same content", Link("text"), File("text".into())),
        case("submodule, exact source", Submodule, File(original())),
        case("submodule, edited source", Submodule, similar(36, 'n')),
    ]);
}

/// `count` one-line files that resemble nothing.
fn unrelated(prefix: &str, count: usize) -> Files {
    (0..count)
        .map(|index| {
            let path = format!("{prefix}{index:04}");
            let content = File(format!("{path}\n"));
            (path, content)
        })
        .collect()
}

#[test]
fn a_rename_is_followed_among_more_than_a_thousand_others() {
    require_git!();
    let mut before = unrelated("deleted", 1_100);
    before.extend(files([("old", File(original()))]));
    let mut after = unrelated("added", 1_100);
    after.extend(files([("new", similar(36, 'n'))]));
    assert_answers_like_git(&[Case {
        name: "above the default rename limit",
        commits: vec![(vec![], before), (vec![0], after)],
        blame: "new",
        source: Some("old"),
    }]);
}

/// An object database that counts how often blobs are looked at.
struct CountingOdb<'a> {
    objects: &'a gix::OdbHandle,
    blob_reads: Cell<usize>,
}

impl CountingOdb<'_> {
    fn count(&self, kind: gix::objs::Kind) {
        if kind == gix::objs::Kind::Blob {
            self.blob_reads.set(self.blob_reads.get() + 1);
        }
    }
}

impl gix::objs::Find for CountingOdb<'_> {
    fn try_find<'b>(
        &self,
        id: &gix::hash::oid,
        buffer: &'b mut Vec<u8>,
    ) -> gix::Result<Option<gix::objs::Data<'b>>> {
        let found = gix::objs::Find::try_find(self.objects, id, buffer)?;
        if let Some(object) = &found {
            self.count(object.kind);
        }
        Ok(found)
    }
}

impl gix::objs::FindHeader for CountingOdb<'_> {
    fn try_header(&self, id: &gix::hash::oid) -> gix::Result<Option<gix::objs::Header>> {
        let found = gix::objs::FindHeader::try_header(self.objects, id)?;
        if let Some(header) = &found {
            self.count(header.kind);
        }
        Ok(found)
    }
}

/// How many blobs or blob headers blame reads to follow `new` to `old`, when the same commit
/// deletes ten files of the same size and adds `added` ones.
fn blob_reads(added: usize) -> usize {
    let similar_size = |prefix: &str, count: usize| {
        (0..count)
            .map(|index| {
                let content = original().replace('s', &format!("{prefix}{index:03}"));
                (format!("{prefix}{index}"), File(content))
            })
            .collect::<Files>()
    };
    let mut before = similar_size("d", 10);
    before.extend(files([("old", File(original()))]));
    let mut after = similar_size("a", added);
    after.extend(files([("new", similar(36, 'n'))]));
    let repo = import(&[Case {
        name: "a rename among others",
        commits: vec![(vec![], before), (vec![0], after)],
        blame: "new",
        source: Some("old"),
    }]);

    let git = Repo::discover(repo.path())
        .expect("could not open the fixture repository")
        .borrow_for_blame();
    let odb = CountingOdb {
        objects: &git.objects,
        blob_reads: Cell::new(0),
    };
    let start = gix::ObjectId::from_hex(repo.rev_parse("refs/heads/0").as_bytes()).unwrap();
    let outcome = ggl_blame::file(
        &odb,
        ggl_blame::Start::Commit(start),
        &mut git.revision_graph().unwrap(),
        &mut git.diff_resource_cache_for_tree_diff().unwrap(),
        b"new".as_bstr(),
        ggl_blame::Options {
            rewrites: Some(gix::diff::Rewrites::default()),
            ..Default::default()
        },
    )
    .expect("blame failed");

    assert_eq!(outcome.statistics.trees_diffed_with_rewrites, 1);
    let first = &outcome.entries[0];
    assert_eq!(first.source_file_name, Some("old".into()), "not followed");
    assert_eq!(first.len.get(), 36);
    odb.blob_reads.get()
}

#[test]
fn files_added_beside_a_renamed_one_cost_no_blob_reads() {
    require_git!();
    assert_eq!(blob_reads(0), blob_reads(40));
}
