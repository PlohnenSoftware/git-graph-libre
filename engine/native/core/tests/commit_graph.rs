// SPDX-License-Identifier: AGPL-3.0-or-later

//! Git's commit-graph file as a shortcut: whatever is wrong with it, the rows are those `git log`
//! shows without it. `Repo::commit_graph_usage` tells which way a page was read, so a test that
//! means to use the file cannot pass on the normal traversal.

#[macro_use]
mod common;

use std::path::PathBuf;

use ggl_core::blame::read_blame;
use ggl_core::commit_graph::Refusal;
use ggl_core::graph::load_commits;
use ggl_core::log::{self, WalkOptions};
use ggl_core::merged::merged_branches;
use ggl_core::search::search_commits;
use ggl_core::stats::{activity_heatmap, author_stats};
use ggl_core::types::{CommitOrdering, LogOptions, SearchOptions};
use ggl_core::Repo;

use common::TestRepo;

const BASE: i64 = 1_600_000_000;
/// The rows of a small page: the four commits off the trunk and two of the trunk.
const PAGE: usize = 6;
/// Trunk commits, by index. The four others follow: 40 and 41 on the last of them, then 42 on 40
/// and 43 on 41.
const TRUNK: usize = 40;

struct Fixture {
    repo: TestRepo,
    hashes: Vec<String>,
}

/// A trunk that forks into the branches `one` (40, 42) and `two` (41, 43, checked out). The commits
/// 40 and 41 have the same generation, so one can be forged in the place of the other.
fn fixture() -> Fixture {
    fixture_with_dates(|index| BASE + index as i64 * 60)
}

fn fixture_with_dates(date: impl Fn(usize) -> i64) -> Fixture {
    let repo = TestRepo::new();
    let mut stream = String::new();
    for index in 0..TRUNK + 4 {
        let (branch, parent) = match index {
            0 => ("two", None),
            40 => ("one", Some(39)),
            41 => ("two", Some(39)),
            42 => ("one", Some(40)),
            43 => ("two", Some(41)),
            _ => ("two", Some(index - 1)),
        };
        let author = if index % 3 == 0 { "Alice" } else { "Bob" };
        let file = if index % 4 == 0 { "f.txt" } else { "g.txt" };
        let from = parent.map_or(String::new(), |parent| format!("from :{}\n", parent + 1));
        let text = format!("line {index}\nlast\n");
        stream.push_str(&format!(
            "commit refs/heads/{branch}\nmark :{mark}\nauthor {author} <a@example.com> {date} +0000\n\
             committer T <t@example.com> {date} +0000\ndata 1\nm\n{from}M 100644 inline {file}\n\
             data {len}\n{text}\n",
            mark = index + 1,
            date = date(index),
            len = text.len(),
        ));
    }
    repo.git_stdin(
        &["fast-import", "--quiet", "--export-marks=.git/marks.txt"],
        &stream,
    );
    repo.git(&["symbolic-ref", "HEAD", "refs/heads/two"]);
    let marks = std::fs::read_to_string(repo.path().join(".git/marks.txt")).unwrap();
    let mut hashes = vec![String::new(); TRUNK + 4];
    for line in marks.lines() {
        let (mark, hash) = line.split_once(' ').unwrap();
        let mark: usize = mark.trim_start_matches(':').parse().unwrap();
        hashes[mark - 1] = hash.to_string();
    }
    Fixture { repo, hashes }
}

impl Fixture {
    fn with_file() -> Fixture {
        let fixture = fixture();
        fixture.write_file();
        fixture
    }

    fn write_file(&self) {
        self.repo.git(&["commit-graph", "write", "--reachable"]);
    }

    fn file(&self) -> PathBuf {
        self.repo.path().join(".git/objects/info/commit-graph")
    }

    fn open(&self) -> Repo {
        Repo::discover(self.repo.path()).expect("could not open the repository")
    }

    /// What Git shows when it doesn't use the file. It never checks it, so it would show the same
    /// wrong rows.
    fn expected(&self, args: &[&str]) -> Vec<String> {
        let mut all = vec!["-c", "core.commitGraph=false", "log", "--format=%H"];
        all.extend_from_slice(args);
        self.repo.git(&all).lines().map(str::to_string).collect()
    }

    /// A page of each size is right, and read with the file or without it as told.
    #[track_caller]
    fn assert_pages(&self, engine: &Repo, refusal: Option<Refusal>, with_file: bool) {
        self.assert_pages_in_order(
            engine,
            CommitOrdering::Topo,
            "--topo-order",
            refusal,
            with_file,
        );
    }

    /// The same in author-date order.
    #[track_caller]
    fn assert_author_date_pages(&self, engine: &Repo, refusal: Option<Refusal>, with_file: bool) {
        self.assert_pages_in_order(
            engine,
            CommitOrdering::AuthorDate,
            "--author-date-order",
            refusal,
            with_file,
        );
    }

    #[track_caller]
    fn assert_pages_in_order(
        &self,
        engine: &Repo,
        ordering: CommitOrdering,
        flag: &str,
        refusal: Option<Refusal>,
        with_file: bool,
    ) {
        for limit in [PAGE, 1000] {
            let before = engine.commit_graph_usage().pages;
            let options = WalkOptions {
                limit,
                ordering,
                ..Default::default()
            };
            let limit = limit.to_string();
            assert_eq!(
                rows(engine, &options),
                self.expected(&[flag, "--branches", "-n", &limit]),
                "{limit} rows"
            );
            let usage = engine.commit_graph_usage();
            assert_eq!(usage.refusal, refusal, "{limit} rows");
            assert_eq!(usage.pages > before, with_file, "{limit} rows");
        }
    }

    /// Damage the file, and expect right rows without it.
    #[track_caller]
    fn assert_refused(&self, refusal: Refusal, damage: impl FnOnce(&Fixture, &mut GraphFile)) {
        let mut file = GraphFile::read(self.file());
        damage(self, &mut file);
        file.write();
        self.assert_pages(&self.open(), Some(refusal), false);
    }

    /// The same in author-date order.
    #[track_caller]
    fn assert_author_date_refused(
        &self,
        refusal: Refusal,
        damage: impl FnOnce(&Fixture, &mut GraphFile),
    ) {
        let mut file = GraphFile::read(self.file());
        damage(self, &mut file);
        file.write();
        self.assert_author_date_pages(&self.open(), Some(refusal), false);
    }
}

fn rows(engine: &Repo, options: &WalkOptions) -> Vec<String> {
    let tips = log::all_tips(engine, false, false).expect("could not resolve the tips");
    log::walk(engine, &tips, options)
        .expect("the walk failed")
        .into_iter()
        .map(|record| record.hash)
        .collect()
}

/// A commit-graph file to be damaged: Git's `gitformat-commit-graph`, SHA-1.
struct GraphFile {
    path: PathBuf,
    bytes: Vec<u8>,
}

const HASH: usize = 20;
const HEADER: usize = 8;
/// One commit in the `CDAT` chunk: its tree, two parents, and its generation with its date.
const ENTRY: usize = HASH + 16;

impl GraphFile {
    fn read(path: PathBuf) -> GraphFile {
        let bytes = std::fs::read(&path).expect("no commit-graph file");
        GraphFile { path, bytes }
    }

    fn u32_at(&self, at: usize) -> u32 {
        u32::from_be_bytes(self.bytes[at..at + 4].try_into().unwrap())
    }

    /// The bounds of a chunk, from the table after the header.
    fn chunk(&self, id: &[u8; 4]) -> std::ops::Range<usize> {
        let mut at = HEADER;
        while &self.bytes[at..at + 4] != id {
            assert_ne!(self.u32_at(at), 0, "no such chunk");
            at += 12;
        }
        self.u32_at(at + 8) as usize..self.u32_at(at + 20) as usize
    }

    fn position(&self, hash: &str) -> usize {
        let id = gix::ObjectId::from_hex(hash.as_bytes()).unwrap();
        self.bytes[self.chunk(b"OIDL")]
            .chunks(HASH)
            .position(|entry| entry == id.as_slice())
            .expect("the commit is not in the file")
    }

    /// Where the fields after the tree of a commit start.
    fn fields(&self, hash: &str) -> usize {
        self.chunk(b"CDAT").start + self.position(hash) * ENTRY + HASH
    }

    fn set_first_parent(&mut self, hash: &str, parent: &str) {
        let at = self.fields(hash);
        let parent = u32::try_from(self.position(parent)).unwrap();
        self.bytes[at..at + 4].copy_from_slice(&parent.to_be_bytes());
    }

    /// Give the file the checksum of what is now in it.
    fn reseal(&mut self) {
        let end = self.bytes.len() - HASH;
        let mut hasher = gix::hash::hasher(gix::hash::Kind::Sha1);
        hasher.update(&self.bytes[..end]);
        let sum = hasher.try_finalize().unwrap();
        self.bytes[end..].copy_from_slice(sum.as_slice());
    }

    fn write(&self) {
        // Git makes the file read-only, so its own one is moved away rather than written over.
        let of_git = std::fs::metadata(&self.path).is_ok_and(|meta| meta.permissions().readonly());
        if of_git {
            std::fs::rename(&self.path, self.path.with_extension("old")).unwrap();
        }
        std::fs::write(&self.path, &self.bytes).unwrap();
    }
}

// ---------------------------------------------------------------------------------------------
// A good file, and none
// ---------------------------------------------------------------------------------------------

#[test]
fn every_page_size_is_right_and_the_file_is_checked_once() {
    require_git!();
    let fixture = Fixture::with_file();
    let engine = fixture.open();
    let all = fixture.expected(&["--topo-order", "--branches"]);
    for limit in 1..=all.len() + 1 {
        let options = WalkOptions {
            limit,
            ordering: CommitOrdering::Topo,
            ..Default::default()
        };
        assert_eq!(rows(&engine, &options), all[..limit.min(all.len())]);
    }
    let usage = engine.commit_graph_usage();
    assert_eq!((usage.checks, usage.refusal), (1, None));
    assert_eq!(usage.pages as usize, all.len() + 1);
}

#[test]
fn every_author_date_page_size_is_right_and_the_file_is_checked_once() {
    require_git!();
    let with_file = Fixture::with_file();
    let engine = with_file.open();
    let all = with_file.expected(&["--author-date-order", "--branches"]);
    for limit in 1..=all.len() + 1 {
        let options = WalkOptions {
            limit,
            ordering: CommitOrdering::AuthorDate,
            ..Default::default()
        };
        assert_eq!(rows(&engine, &options), all[..limit.min(all.len())]);
    }
    let usage = engine.commit_graph_usage();
    assert_eq!((usage.checks, usage.refusal), (1, None));
    assert_eq!(usage.pages as usize, all.len() + 1);

    // Without the file the same rows come from the normal traversal.
    let without = fixture();
    without.assert_author_date_pages(&without.open(), None, false);
}

#[test]
fn filtered_pages_match_git() {
    require_git!();
    let fixture = Fixture::with_file();
    let engine = fixture.open();
    for limit in [3, 1000] {
        let count = limit.to_string();
        let by_author = WalkOptions {
            limit,
            ordering: CommitOrdering::Topo,
            authors: Some(vec!["Alice".to_string()]),
            ..Default::default()
        };
        let args = ["--topo-order", "--branches", "-n", &count, "--author=Alice"];
        assert_eq!(rows(&engine, &by_author), fixture.expected(&args));
        let by_path = WalkOptions {
            limit,
            ordering: CommitOrdering::Topo,
            filter_paths: vec!["f.txt".to_string()],
            ..Default::default()
        };
        let args = ["--topo-order", "--branches", "-n", &count, "--", "f.txt"];
        assert_eq!(rows(&engine, &by_path), fixture.expected(&args));
    }
    assert_eq!(engine.commit_graph_usage().pages, 4);
}

#[test]
fn filtered_author_date_pages_match_git() {
    require_git!();
    let fixture = Fixture::with_file();
    let engine = fixture.open();
    for limit in [3, 1000] {
        let count = limit.to_string();
        let by_author = WalkOptions {
            limit,
            ordering: CommitOrdering::AuthorDate,
            authors: Some(vec!["Alice".to_string()]),
            ..Default::default()
        };
        let args = [
            "--author-date-order",
            "--branches",
            "-n",
            &count,
            "--author=Alice",
        ];
        assert_eq!(rows(&engine, &by_author), fixture.expected(&args));
        let by_path = WalkOptions {
            limit,
            ordering: CommitOrdering::AuthorDate,
            filter_paths: vec!["f.txt".to_string()],
            ..Default::default()
        };
        let args = [
            "--author-date-order",
            "--branches",
            "-n",
            &count,
            "--",
            "f.txt",
        ];
        assert_eq!(rows(&engine, &by_path), fixture.expected(&args));
    }
    assert_eq!(engine.commit_graph_usage().pages, 4);
}

#[test]
fn the_other_orders_never_use_the_file() {
    require_git!();
    let fixture = Fixture::with_file();
    let engine = fixture.open();
    for (ordering, first_parent_only, flags) in [
        (CommitOrdering::Date, false, vec!["--date-order"]),
        (
            CommitOrdering::AuthorDate,
            true,
            vec!["--author-date-order", "--first-parent"],
        ),
        (
            CommitOrdering::Topo,
            true,
            vec!["--topo-order", "--first-parent"],
        ),
    ] {
        let options = WalkOptions {
            limit: 1000,
            ordering,
            first_parent_only,
            ..Default::default()
        };
        let mut args = flags.clone();
        args.push("--branches");
        assert_eq!(
            rows(&engine, &options),
            fixture.expected(&args),
            "{flags:?}"
        );
    }
    assert_eq!(engine.commit_graph_usage(), Default::default());
}

#[test]
fn without_a_usable_file_the_normal_traversal_answers() {
    require_git!();
    let fixture = fixture();
    fixture.assert_pages(&fixture.open(), None, false);

    fixture.write_file();
    fixture.repo.git(&["config", "core.commitGraph", "false"]);
    fixture.assert_pages(&fixture.open(), None, false);
    fixture.repo.git(&["config", "--unset", "core.commitGraph"]);
    fixture.assert_pages(&fixture.open(), None, true);

    // A replaced commit: 43 is shown as a child of 40.
    let graft = [
        "replace",
        "--graft",
        &fixture.hashes[43],
        &fixture.hashes[40],
    ];
    fixture.repo.git(&graft);
    fixture.assert_pages(&fixture.open(), None, false);
    fixture.repo.git(&["replace", "-d", &fixture.hashes[43]]);

    std::fs::write(
        fixture.repo.path().join(".git/shallow"),
        format!("{}\n", fixture.hashes[20]),
    )
    .unwrap();
    fixture.assert_pages(&fixture.open(), None, false);
}

// ---------------------------------------------------------------------------------------------
// An outdated file
// ---------------------------------------------------------------------------------------------

#[test]
fn an_outdated_file_does_not_show_in_the_rows() {
    require_git!();
    let mut fixture = Fixture::with_file();
    let engine = fixture.open();
    for index in 0..5 {
        fixture.repo.commit(&format!("newer {index}"));
    }
    fixture.repo.git(&["branch", "side", &fixture.hashes[10]]);
    fixture.assert_pages(&engine, None, true);
    // Commits that the file knows but no branch reaches.
    fixture.repo.git(&["branch", "-D", "one"]);
    fixture.assert_pages(&engine, None, true);
    fixture
        .repo
        .update_ref("refs/heads/two", &fixture.hashes[30]);
    fixture.assert_pages(&engine, None, true);
    assert_eq!(engine.commit_graph_usage().checks, 1);
}

#[test]
fn an_outdated_file_does_not_show_in_author_date_rows() {
    require_git!();
    let mut fixture = Fixture::with_file();
    let engine = fixture.open();
    for index in 0..5 {
        fixture.repo.commit(&format!("newer {index}"));
    }
    fixture.repo.git(&["branch", "side", &fixture.hashes[10]]);
    fixture.assert_author_date_pages(&engine, None, true);
    fixture.repo.git(&["branch", "-D", "one"]);
    fixture.assert_author_date_pages(&engine, None, true);
    fixture
        .repo
        .update_ref("refs/heads/two", &fixture.hashes[30]);
    fixture.assert_author_date_pages(&engine, None, true);
    assert_eq!(engine.commit_graph_usage().checks, 1);
}

#[test]
fn a_file_in_several_parts_is_used_and_a_missing_part_is_noticed() {
    require_git!();
    let mut fixture = Fixture::with_file();
    let split = ["commit-graph", "write", "--reachable", "--split=no-merge"];
    fixture.repo.git(&split);
    fixture.repo.commit("newer");
    fixture.repo.git(&split);
    let parts = fixture.repo.path().join(".git/objects/info/commit-graphs");
    let chain = std::fs::read_to_string(parts.join("commit-graph-chain")).unwrap();
    assert_eq!(chain.lines().count(), 2, "two parts");
    let engine = fixture.open();
    fixture.assert_pages(&engine, None, true);
    fixture.assert_author_date_pages(&engine, None, true);

    let part = parts.join(format!("graph-{}.graph", chain.lines().next().unwrap()));
    std::fs::rename(&part, fixture.repo.path().join(".git/away")).unwrap();
    // gitoxide reports a missing part like a missing file.
    fixture.assert_pages(&engine, None, false);
    fixture.assert_author_date_pages(&engine, None, false);
}

// ---------------------------------------------------------------------------------------------
// A damaged file
// ---------------------------------------------------------------------------------------------

#[test]
fn a_file_that_does_not_open_is_not_used() {
    require_git!();
    let fixture = Fixture::with_file();
    fixture.assert_refused(Refusal::Unreadable, |_, file| {
        file.bytes.truncate(file.bytes.len() / 2);
    });
    fixture.assert_refused(Refusal::Unreadable, |_, file| file.bytes.clear());
}

#[test]
fn one_wrong_bit_is_noticed_wherever_it_is() {
    require_git!();
    for index in [43, 5] {
        let fixture = Fixture::with_file();
        fixture.assert_refused(Refusal::FailedCheck, |fixture, file| {
            let at = file.fields(&fixture.hashes[index]) + 3;
            file.bytes[at] ^= 1;
        });
    }
}

#[test]
fn a_wrong_entry_with_a_right_checksum_is_noticed() {
    require_git!();
    let wrong_parent = Fixture::with_file();
    wrong_parent.assert_refused(Refusal::FailedCheck, |fixture, file| {
        file.set_first_parent(&fixture.hashes[43], &fixture.hashes[20]);
        file.reseal();
    });
    let wrong_date = Fixture::with_file();
    wrong_date.assert_refused(Refusal::FailedCheck, |fixture, file| {
        let at = file.fields(&fixture.hashes[43]) + 12;
        file.bytes[at + 2] ^= 0x10;
        file.reseal();
    });
}

#[test]
fn a_damaged_file_is_not_used_for_author_date_order() {
    require_git!();
    let unopened = Fixture::with_file();
    unopened.assert_author_date_refused(Refusal::Unreadable, |_, file| {
        file.bytes.truncate(file.bytes.len() / 2);
    });
    let empty = Fixture::with_file();
    empty.assert_author_date_refused(Refusal::Unreadable, |_, file| file.bytes.clear());

    // One wrong bit, on the page and far below it.
    for index in [43, 5] {
        let fixture = Fixture::with_file();
        fixture.assert_author_date_refused(Refusal::FailedCheck, |fixture, file| {
            let at = file.fields(&fixture.hashes[index]) + 3;
            file.bytes[at] ^= 1;
        });
    }

    let wrong_parent = Fixture::with_file();
    wrong_parent.assert_author_date_refused(Refusal::FailedCheck, |fixture, file| {
        file.set_first_parent(&fixture.hashes[43], &fixture.hashes[20]);
        file.reseal();
    });
    let wrong_date = Fixture::with_file();
    wrong_date.assert_author_date_refused(Refusal::FailedCheck, |fixture, file| {
        let at = file.fields(&fixture.hashes[43]) + 12;
        file.bytes[at + 2] ^= 0x10;
        file.reseal();
    });
}

#[test]
fn a_forged_file_that_fits_together_is_noticed_on_the_page() {
    require_git!();
    let fixture = Fixture::with_file();
    // 42 as a child of 41, which has the same generation as its real parent 40.
    let mut file = GraphFile::read(fixture.file());
    file.set_first_parent(&fixture.hashes[42], &fixture.hashes[41]);
    file.reseal();
    file.write();
    let engine = fixture.open();
    fixture.assert_pages(&engine, Some(Refusal::Contradicted), false);
    // It was judged once, and left alone after that.
    assert_eq!(engine.commit_graph_usage().checks, 1);
    // The author-date walk notices the same forgery on its own page check.
    fixture.assert_author_date_pages(&fixture.open(), Some(Refusal::Contradicted), false);

    // Git writes a good one, and it is used again.
    std::fs::remove_file(fixture.file()).unwrap();
    fixture.write_file();
    fixture.assert_pages(&engine, None, true);
    assert_eq!(engine.commit_graph_usage().checks, 2);
}

#[test]
fn a_commit_that_only_the_file_still_has_is_noticed() {
    require_git!();
    let mut fixture = fixture();
    let gone = fixture.repo.commit("gone");
    fixture.repo.commit("its child");
    let git_dir = fixture.repo.path().join(".git");
    let object = git_dir.join("objects").join(&gone[..2]).join(&gone[2..]);
    let away = git_dir.join("away");
    std::fs::rename(&object, &away).unwrap();
    // Git stops with an error here, so the traversal without the file says what is right.
    let expected = rows(&fixture.open(), &topo(PAGE));
    assert!(!expected.contains(&gone));
    let expected_author_date = rows(&fixture.open(), &author_date(PAGE));
    assert!(!expected_author_date.contains(&gone));

    std::fs::rename(&away, &object).unwrap();
    fixture.write_file();
    std::fs::rename(&object, &away).unwrap();
    let engine = fixture.open();
    assert_eq!(rows(&engine, &topo(PAGE)), expected);
    let usage = engine.commit_graph_usage();
    assert_eq!(usage.refusal, Some(Refusal::Contradicted));

    // In author-date order the commit is first opened for its author date, and that is
    // where the walk notices that only the file still has it.
    let engine = fixture.open();
    assert_eq!(rows(&engine, &author_date(PAGE)), expected_author_date);
    let usage = engine.commit_graph_usage();
    assert_eq!(usage.refusal, Some(Refusal::Contradicted));
}

#[test]
fn a_commit_outside_the_file_that_cannot_be_read_takes_the_normal_traversal() {
    require_git!();
    let mut fixture = fixture();
    let gone = fixture.repo.commit("gone");
    fixture.repo.commit("its child");
    let git_dir = fixture.repo.path().join(".git");
    let object = git_dir.join("objects").join(&gone[..2]).join(&gone[2..]);
    let away = git_dir.join("away");
    std::fs::rename(&object, &away).unwrap();
    // Without any file, the normal traversal leaves the unreadable commit out.
    let expected = rows(&fixture.open(), &author_date(PAGE));
    assert!(!expected.contains(&gone));

    // A file that knows the older history only: the unreadable commit is outside it, so
    // the author-date walk hands over to the normal traversal without refusing the file.
    std::fs::rename(&away, &object).unwrap();
    fixture.repo.git_stdin(
        &["commit-graph", "write", "--stdin-commits"],
        &fixture.hashes.join("\n"),
    );
    std::fs::rename(&object, &away).unwrap();
    let engine = fixture.open();
    assert_eq!(rows(&engine, &author_date(PAGE)), expected);
    let usage = engine.commit_graph_usage();
    assert_eq!((usage.checks, usage.pages, usage.refusal), (1, 0, None));
}

#[test]
fn a_parent_listed_twice_matches_git_in_author_date_order() {
    require_git!();
    let fixture = fixture();
    // A commit object listing the same parent twice, which git tolerates and the normal
    // traversal counts twice. Written literally, because no porcelain writes one.
    let date = BASE + 10_000;
    let commit = format!(
        "tree {}\nparent {}\nparent {}\nauthor A <a@example.com> {date} +0000\n\
         committer A <a@example.com> {date} +0000\n\ntwice\n",
        fixture.repo.rev_parse("two^{tree}"),
        fixture.hashes[43],
        fixture.hashes[43],
    );
    let write = [
        "hash-object",
        "-t",
        "commit",
        "-w",
        "--literally",
        "--stdin",
    ];
    let hash = fixture.repo.git_stdin(&write, &commit);
    fixture.repo.update_ref("refs/heads/two", hash.trim());
    let expected = fixture.expected(&["--author-date-order", "--branches"]);
    fixture.write_file();
    let engine = fixture.open();
    assert_eq!(rows(&engine, &author_date(1000)), expected);
    // Either the file lists the parent twice and the walk counts it twice with the
    // file, or it lists it once and the page check refuses it: never a wrong row.
    let usage = engine.commit_graph_usage();
    assert!(
        (usage.pages == 1 && usage.refusal.is_none())
            || (usage.pages == 0 && usage.refusal == Some(Refusal::Contradicted)),
        "unexpected usage {usage:?}"
    );
}

#[test]
fn a_forgery_below_the_page_is_noticed_when_a_page_gets_there() {
    require_git!();
    // Older than the commits on top, so that those fill the page.
    let mut fixture = fixture_with_dates(|index| BASE - 100_000 + index as i64 * 60);
    for index in 0..PAGE {
        fixture.repo.commit(&format!("newer {index}"));
    }
    fixture.write_file();
    let mut file = GraphFile::read(fixture.file());
    file.set_first_parent(&fixture.hashes[42], &fixture.hashes[41]);
    file.reseal();
    file.write();
    let engine = fixture.open();
    let args = ["--topo-order", "--branches", "-n", "6"];
    assert_eq!(rows(&engine, &topo(PAGE)), fixture.expected(&args));
    assert_eq!(engine.commit_graph_usage().refusal, None);
    let args = ["--topo-order", "--branches"];
    assert_eq!(rows(&engine, &topo(1000)), fixture.expected(&args));
    let usage = engine.commit_graph_usage();
    assert_eq!(
        (usage.pages, usage.refusal),
        (1, Some(Refusal::Contradicted))
    );

    // The same in author-date order, on a fresh handle: the newer commits have the
    // newest author dates too, so they fill the first page the same way. This order also
    // compares the commits that wait beside the page, so the forged one has to be further
    // below: not the end of `one`, but the commit under the newer ones, and one row away.
    file.set_first_parent(&fixture.hashes[42], &fixture.hashes[40]);
    file.set_first_parent(&fixture.hashes[43], &fixture.hashes[40]);
    file.reseal();
    file.write();
    let engine = fixture.open();
    let args = ["--author-date-order", "--branches", "-n", "5"];
    assert_eq!(
        rows(&engine, &author_date(PAGE - 1)),
        fixture.expected(&args)
    );
    assert_eq!(engine.commit_graph_usage().refusal, None);
    let args = ["--author-date-order", "--branches"];
    assert_eq!(rows(&engine, &author_date(1000)), fixture.expected(&args));
    let usage = engine.commit_graph_usage();
    assert_eq!(
        (usage.pages, usage.refusal),
        (1, Some(Refusal::Contradicted))
    );
}

#[test]
fn a_date_the_file_cannot_hold_is_noticed() {
    require_git!();
    // The file has 34 bits for a date, so this one comes back smaller. fast-import refuses it on
    // Windows, and `git commit` everywhere.
    let fixture = fixture();
    let date = (1_i64 << 34) + BASE;
    let commit = format!(
        "tree {}\nparent {}\nauthor A <a@example.com> {date} +0000\n\
         committer A <a@example.com> {date} +0000\n\nfar ahead\n",
        fixture.repo.rev_parse("two^{tree}"),
        fixture.hashes[43],
    );
    let write = [
        "hash-object",
        "-t",
        "commit",
        "-w",
        "--literally",
        "--stdin",
    ];
    let hash = fixture.repo.git_stdin(&write, &commit);
    fixture.repo.update_ref("refs/heads/two", hash.trim());
    fixture.write_file();
    fixture.assert_pages(&fixture.open(), Some(Refusal::Contradicted), false);
    fixture.assert_author_date_pages(&fixture.open(), Some(Refusal::Contradicted), false);
}

/// The same date on a starting commit that the page ends before: nothing on the page is wrong
/// then, only the order of the starting commits is, because their author dates are equal.
#[test]
fn a_date_the_file_cannot_hold_is_noticed_beside_an_author_date_page() {
    require_git!();
    let fixture = fixture();
    let tree = fixture.repo.rev_parse("two^{tree}");
    let author = BASE + 1_000_000;
    let committed = [
        ("near", author),
        ("nearer", author + 1),
        ("far", (1_i64 << 34) + 5),
    ];
    for (name, date) in committed {
        let commit = format!(
            "tree {tree}\nparent {}\nauthor A <a@example.com> {author} +0000\n\
             committer A <a@example.com> {date} +0000\n\n{name}\n",
            fixture.hashes[43],
        );
        let write = [
            "hash-object",
            "-t",
            "commit",
            "-w",
            "--literally",
            "--stdin",
        ];
        let hash = fixture.repo.git_stdin(&write, &commit);
        fixture
            .repo
            .update_ref(&format!("refs/heads/{name}"), hash.trim());
    }
    fixture.write_file();
    let far = fixture.repo.rev_parse("far");
    let engine = fixture.open();
    assert_eq!(rows(&engine, &author_date(1)), [far]);
    assert_eq!(
        engine.commit_graph_usage().refusal,
        Some(Refusal::Contradicted)
    );
}

fn topo(limit: usize) -> WalkOptions {
    WalkOptions {
        limit,
        ordering: CommitOrdering::Topo,
        ..Default::default()
    }
}

fn author_date(limit: usize) -> WalkOptions {
    WalkOptions {
        limit,
        ordering: CommitOrdering::AuthorDate,
        ..Default::default()
    }
}

/// Bytes changed at random, with a right checksum: no crash, and never a wrong row on the page.
#[test]
fn random_damage_never_reaches_the_page() {
    require_git!();
    let fixture = Fixture::with_file();
    let good = std::fs::read(fixture.file()).unwrap();
    let expected = fixture.expected(&["--topo-order", "--branches", "-n", "6"]);
    let expected_author_date = fixture.expected(&["--author-date-order", "--branches", "-n", "6"]);
    let rounds = std::env::var("GGL_FUZZ_ROUNDS").map_or(60, |rounds| rounds.parse().unwrap());
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    let mut random = |bound: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state % bound as u64) as usize
    };
    let mut wrong = Vec::new();
    for round in 0..rounds {
        let mut file = GraphFile {
            path: fixture.file(),
            bytes: good.clone(),
        };
        for _ in 0..=random(3) {
            let at = random(good.len() - HASH);
            file.bytes[at] = random(256) as u8;
        }
        file.reseal();
        file.write();
        let engine = fixture.open();
        if rows(&engine, &topo(PAGE)) != expected
            || rows(&engine, &author_date(PAGE)) != expected_author_date
        {
            wrong.push(round);
        }
    }
    assert_eq!(wrong, Vec::<usize>::new());
}

// ---------------------------------------------------------------------------------------------
// The other readers, and Git
// ---------------------------------------------------------------------------------------------

#[test]
fn a_damaged_file_does_not_change_the_merged_branches() {
    require_git!();
    let fixture = Fixture::with_file();
    fixture.repo.git(&["branch", "old", &fixture.hashes[20]]);
    let mut file = GraphFile::read(fixture.file());
    // 41 as a child of 5: `old` would no longer be merged into `two`.
    file.set_first_parent(&fixture.hashes[41], &fixture.hashes[5]);
    file.write();
    let engine = fixture.open();
    let answer = merged_branches(&engine, "two").expect("the engine declined");
    assert_eq!(answer.merged, ["refs/heads/old", "refs/heads/two"]);
    let usage = engine.commit_graph_usage();
    assert_eq!(usage.refusal, Some(Refusal::FailedCheck));
}

#[test]
fn a_damaged_file_does_not_change_a_blame() {
    require_git!();
    let fixture = fixture();
    let blame = || {
        let engine = fixture.open();
        let answer = read_blame(&engine, "g.txt", "HEAD").expect("the engine declined");
        (format!("{answer:?}"), engine.commit_graph_usage())
    };
    let (expected, _) = blame();
    fixture
        .repo
        .git(&["commit-graph", "write", "--reachable", "--changed-paths"]);
    let (with_file, usage) = blame();
    assert_eq!(with_file, expected);
    assert_eq!((usage.checks, usage.refusal), (1, None));

    // Every changed-path filter now says "not changed here".
    let mut file = GraphFile::read(fixture.file());
    let filters = file.chunk(b"BDAT");
    file.bytes[filters.start + 12..filters.end].fill(0);
    file.write();
    let (damaged, usage) = blame();
    assert_eq!(usage.refusal, Some(Refusal::FailedCheck));
    assert_eq!(damaged, expected);
}

#[test]
fn git_can_replace_the_file_while_the_repository_is_open() {
    require_git!();
    let mut fixture = Fixture::with_file();
    let engine = fixture.open();
    fixture.assert_pages(&engine, None, true);
    fixture.repo.commit("newer");
    fixture.write_file();
    fixture.assert_pages(&engine, None, true);
    assert_eq!(engine.commit_graph_usage().checks, 2);
}

#[test]
fn a_damaged_file_does_not_affect_filtered_date_walks_authors_search_or_statistics() {
    require_git!();
    let fixture = fixture();
    // Add one commit by a distinct author below the tip so a damaged commit-graph that jumps
    // over it would hide her from `log::authors`.
    fixture.repo.git_in(
        fixture.repo.path(),
        &[
            "commit",
            "--quiet",
            "--allow-empty",
            "-m",
            "by carol",
            "--author=Carol <carol@example.com>",
        ],
        &[],
    );
    fixture.repo.git(&[
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "tip after carol",
    ]);
    let tip_two = fixture.repo.rev_parse("refs/heads/two");
    fixture.write_file();

    let mut file = GraphFile::read(fixture.file());
    // Reparent both branch tips straight onto commit 10 so an unchecked rev_walk drops commits
    // 11..=41 and Carol's commit.
    file.set_first_parent(&fixture.hashes[42], &fixture.hashes[10]);
    file.set_first_parent(&tip_two, &fixture.hashes[10]);
    file.write();
    let engine = fixture.open();

    let by_author = WalkOptions {
        limit: 100,
        ordering: CommitOrdering::Date,
        authors: Some(vec!["Alice".to_string()]),
        ..Default::default()
    };
    assert_eq!(
        rows(&engine, &by_author),
        fixture.expected(&["--date-order", "--branches", "--author=Alice"]),
        "filtered date-order walk must not read an unchecked commit-graph file"
    );

    let by_path = WalkOptions {
        limit: 100,
        ordering: CommitOrdering::Date,
        filter_paths: vec!["f.txt".to_string()],
        ..Default::default()
    };
    assert_eq!(
        rows(&engine, &by_path),
        fixture.expected(&["--date-order", "--branches", "--", "f.txt"]),
        "path-filtered date-order walk must not read an unchecked commit-graph file"
    );

    let authors = log::authors(&engine).expect("authors failed");
    assert!(
        authors.iter().any(|author| author.name == "Carol"),
        "authors must not read an unchecked commit-graph file: {authors:?}"
    );

    let counted = log::count_commits_before(&engine, None, &fixture.hashes[10], false, false)
        .expect("count_commits_before failed");
    assert_eq!(
        counted, 35,
        "count_commits_before must not read an unchecked commit-graph file"
    );

    // The search and the statistics walk the same way.
    let found = search_commits(
        &engine,
        &SearchOptions {
            query: "by carol".to_string(),
            max_results: 10,
            ..Default::default()
        },
    )
    .expect("search failed");
    assert_eq!(found.len(), 1, "search must not read an unchecked file");
    let stats = author_stats(&engine).expect("author stats failed");
    assert!(
        stats.iter().any(|stat| stat.name == "Carol"),
        "author stats must not read an unchecked file: {stats:?}"
    );
    let cells = activity_heatmap(&engine).expect("heatmap failed");

    let usage = engine.commit_graph_usage();
    assert_eq!(usage.refusal, Some(Refusal::FailedCheck));
    assert_eq!(usage.checks, 1, "one check has to do for all of them");

    // With an intact file, every answer is the same, and the file is used: it was checked.
    fixture.write_file();
    let engine = fixture.open();
    assert_eq!(
        rows(&engine, &by_author),
        fixture.expected(&["--date-order", "--branches", "--author=Alice"])
    );
    assert_eq!(
        log::count_commits_before(&engine, None, &fixture.hashes[10], false, false).unwrap(),
        counted
    );
    assert_eq!(log::authors(&engine).unwrap().len(), authors.len());
    assert_eq!(author_stats(&engine).unwrap().len(), stats.len());
    assert_eq!(activity_heatmap(&engine).unwrap().len(), cells.len());
    let usage = engine.commit_graph_usage();
    assert_eq!((usage.checks, usage.refusal), (1, None));
}

#[test]
fn load_commits_reports_commit_graph_refusal_only_for_orders_that_use_the_file() {
    require_git!();
    let fixture = Fixture::with_file();
    let mut file = GraphFile::read(fixture.file());
    let at = file.fields(&fixture.hashes[43]) + 3;
    file.bytes[at] ^= 1;
    file.write();
    let engine = fixture.open();

    let base = LogOptions {
        max_commits: PAGE as u32,
        commit_ordering: CommitOrdering::Topo,
        show_tags: false,
        show_stashes: false,
        show_uncommitted_changes: false,
        ..Default::default()
    };
    let topo_page = load_commits(&engine, &base).expect("topo load failed");
    assert_eq!(
        topo_page.commit_graph_refused.as_deref(),
        Some("failedCheck")
    );

    // Plain author-date order consults the file as plain topological order does, so it
    // reports the refusal too.
    let author_date_page = load_commits(
        &engine,
        &LogOptions {
            commit_ordering: CommitOrdering::AuthorDate,
            ..base.clone()
        },
    )
    .expect("author-date load failed");
    assert_eq!(
        author_date_page.commit_graph_refused.as_deref(),
        Some("failedCheck")
    );

    // First-parent loads and date order never consult the commit-graph file for their
    // page, so they must not report the earlier refusal.
    for ordering in [CommitOrdering::Topo, CommitOrdering::AuthorDate] {
        let first_parent_page = load_commits(
            &engine,
            &LogOptions {
                commit_ordering: ordering,
                only_follow_first_parent: true,
                ..base.clone()
            },
        )
        .expect("first-parent load failed");
        assert_eq!(
            first_parent_page.commit_graph_refused, None,
            "{ordering:?} first-parent"
        );
    }

    let date_page = load_commits(
        &engine,
        &LogOptions {
            commit_ordering: CommitOrdering::Date,
            ..base.clone()
        },
    )
    .expect("date load failed");
    assert_eq!(date_page.commit_graph_refused, None);

    // Removing the damaged file clears the refusal on the next topological load.
    std::fs::remove_file(fixture.file()).unwrap();
    let without_file = load_commits(&engine, &base).expect("topo load without file failed");
    assert_eq!(without_file.commit_graph_refused, None);
}

#[test]
fn a_damaged_split_layer_is_refused() {
    require_git!();
    let mut fixture = Fixture::with_file();
    let split = ["commit-graph", "write", "--reachable", "--split=no-merge"];
    fixture.repo.git(&split);
    fixture.repo.commit("newer");
    fixture.repo.git(&split);
    let parts = fixture.repo.path().join(".git/objects/info/commit-graphs");
    let chain = std::fs::read_to_string(parts.join("commit-graph-chain")).unwrap();
    let first_hash = chain.lines().next().expect("split chain must have a base");
    let part = parts.join(format!("graph-{first_hash}.graph"));

    let mut file = GraphFile::read(part);
    let at = file.fields(&fixture.hashes[5]) + 3;
    file.bytes[at] ^= 1;
    file.write();

    let engine = fixture.open();
    fixture.assert_pages(&engine, Some(Refusal::FailedCheck), false);
    fixture.assert_author_date_pages(&fixture.open(), Some(Refusal::FailedCheck), false);
}

#[test]
fn a_file_without_generations_is_refused() {
    require_git!();
    let fixture = Fixture::with_file();
    let mut file = GraphFile::read(fixture.file());
    let cdat = file.chunk(b"CDAT");
    let count = (cdat.end - cdat.start) / ENTRY;
    // Clear the top 30 bits (v1 topological generation) of every CDAT entry to 0 (uncomputed),
    // keeping the 34-bit committer timestamp intact, and recompute the trailer checksum.
    for idx in 0..count {
        let gen_date_at = cdat.start + idx * ENTRY + HASH + 8;
        let raw = u64::from_be_bytes(file.bytes[gen_date_at..gen_date_at + 8].try_into().unwrap());
        let without_gen = raw & ((1_u64 << 34) - 1);
        file.bytes[gen_date_at..gen_date_at + 8].copy_from_slice(&without_gen.to_be_bytes());
    }
    file.reseal();
    file.write();

    fixture.assert_pages(&fixture.open(), Some(Refusal::FailedCheck), false);
    fixture.assert_author_date_pages(&fixture.open(), Some(Refusal::FailedCheck), false);
}

#[test]
fn an_octopus_merge_matches_git_and_catches_a_forged_extra_parent() {
    require_git!();
    let repo = TestRepo::new();
    // Root commit plus four sibling commits (same generation = 2), then a 3-parent octopus merge
    // of the first three (which writes an EDGE chunk in the commit-graph).
    let stream = "\
commit refs/heads/p1\nmark :1\nauthor A <a@example.com> 1600000000 +0000\ncommitter T <t@example.com> 1600000000 +0000\ndata 4\nroot\nM 100644 inline a.txt\ndata 2\n0\n\n\
commit refs/heads/p1\nmark :2\nauthor A <a@example.com> 1600000060 +0000\ncommitter T <t@example.com> 1600000060 +0000\ndata 2\np1\nfrom :1\nM 100644 inline p1.txt\ndata 2\n1\n\n\
commit refs/heads/p2\nmark :3\nauthor A <a@example.com> 1600000120 +0000\ncommitter T <t@example.com> 1600000120 +0000\ndata 2\np2\nfrom :1\nM 100644 inline p2.txt\ndata 2\n2\n\n\
commit refs/heads/p3\nmark :4\nauthor A <a@example.com> 1600000180 +0000\ncommitter T <t@example.com> 1600000180 +0000\ndata 2\np3\nfrom :1\nM 100644 inline p3.txt\ndata 2\n3\n\n\
commit refs/heads/p4\nmark :5\nauthor A <a@example.com> 1600000240 +0000\ncommitter T <t@example.com> 1600000240 +0000\ndata 2\np4\nfrom :1\nM 100644 inline p4.txt\ndata 2\n4\n\n\
commit refs/heads/main\nmark :6\nauthor A <a@example.com> 1600000300 +0000\ncommitter T <t@example.com> 1600000300 +0000\ndata 7\noctopus\nfrom :2\nmerge :3\nmerge :4\nM 100644 inline m.txt\ndata 2\nm\n\n";
    repo.git_stdin(
        &["fast-import", "--quiet", "--export-marks=.git/marks.txt"],
        stream,
    );
    repo.git(&["symbolic-ref", "HEAD", "refs/heads/main"]);
    let marks = std::fs::read_to_string(repo.path().join(".git/marks.txt")).unwrap();
    let mut hashes = vec![String::new(); 6];
    for line in marks.lines() {
        let (mark, hash) = line.split_once(' ').unwrap();
        let mark: usize = mark.trim_start_matches(':').parse().unwrap();
        hashes[mark - 1] = hash.to_string();
    }
    repo.git(&["commit-graph", "write", "--reachable"]);

    let expected: Vec<String> = repo
        .git(&[
            "-c",
            "core.commitGraph=false",
            "log",
            "--format=%H",
            "--topo-order",
            "--branches",
        ])
        .lines()
        .map(str::to_string)
        .collect();
    let expected_author_date: Vec<String> = repo
        .git(&[
            "-c",
            "core.commitGraph=false",
            "log",
            "--format=%H",
            "--author-date-order",
            "--branches",
        ])
        .lines()
        .map(str::to_string)
        .collect();
    let engine = Repo::discover(repo.path()).unwrap();
    assert_eq!(rows(&engine, &topo(100)), expected);
    assert_eq!(rows(&engine, &author_date(100)), expected_author_date);
    assert_eq!(engine.commit_graph_usage().pages, 2);
    assert_eq!(engine.commit_graph_usage().refusal, None);

    // Forge the 3rd parent in the EDGE chunk: replace p3 with p4 (same generation = 2) and reseal.
    let mut file = GraphFile::read(repo.path().join(".git/objects/info/commit-graph"));
    let edge = file.chunk(b"EDGE");
    let p3_pos = u32::try_from(file.position(&hashes[3])).unwrap();
    let p4_pos = u32::try_from(file.position(&hashes[4])).unwrap();
    let mut replaced = false;
    for at in (edge.start..edge.end).step_by(4) {
        let raw = file.u32_at(at);
        if (raw & 0x7FFF_FFFF) == p3_pos {
            let forged = (raw & 0x8000_0000) | p4_pos;
            file.bytes[at..at + 4].copy_from_slice(&forged.to_be_bytes());
            replaced = true;
            break;
        }
    }
    assert!(replaced, "p3 must appear in the EDGE chunk");
    file.reseal();
    file.write();

    let engine = Repo::discover(repo.path()).unwrap();
    assert_eq!(rows(&engine, &topo(100)), expected);
    assert_eq!(
        engine.commit_graph_usage().refusal,
        Some(Refusal::Contradicted)
    );

    // The author-date walk reads its parents from the same EDGE chunk, and its page
    // check catches the forged third parent the same way.
    let engine = Repo::discover(repo.path()).unwrap();
    assert_eq!(rows(&engine, &author_date(100)), expected_author_date);
    assert_eq!(
        engine.commit_graph_usage().refusal,
        Some(Refusal::Contradicted)
    );
}

#[test]
fn blame_ignores_a_poisoned_split_chain_when_a_single_file_exists() {
    require_git!();
    let fixture = fixture();
    let blame = || {
        let engine = fixture.open();
        let answer = read_blame(&engine, "g.txt", "HEAD").expect("the engine declined");
        format!("{answer:?}")
    };
    let expected = blame();

    // Build a split commit-graph with Bloom filters and zero out its BDAT filters (without
    // resealing — if BloomIndex read it instead of the single file, blame would miss edits).
    fixture.repo.git(&[
        "commit-graph",
        "write",
        "--reachable",
        "--changed-paths",
        "--split=no-merge",
    ]);
    let parts = fixture.repo.path().join(".git/objects/info/commit-graphs");
    let chain = std::fs::read_to_string(parts.join("commit-graph-chain")).unwrap();
    let part = parts.join(format!("graph-{}.graph", chain.lines().next().unwrap()));
    let mut split_file = GraphFile::read(part);
    let filters = split_file.chunk(b"BDAT");
    split_file.bytes[filters.start + 12..filters.end].fill(0);
    split_file.write();

    // Keep the poisoned split chain beside a valid single file that has no Bloom chunks.
    let saved = fixture
        .repo
        .path()
        .join(".git/objects/info/commit-graphs-saved");
    std::fs::rename(&parts, &saved).unwrap();
    fixture.write_file();
    std::fs::rename(&saved, &parts).unwrap();

    assert_eq!(blame(), expected);
}
