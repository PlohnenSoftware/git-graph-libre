// SPDX-License-Identifier: AGPL-3.0-or-later

//! Blame of symlinks, and of paths that change kind across history. As `git blame` does it: a
//! symlink's target is blamed like a file's content, it follows only exact renames, and a path
//! that had something of another kind in a parent is new there, neither passed on nor searched
//! for a rename source. `git blame --porcelain` on the same fixture is the expected answer.
//!
//! Symlinks are written with `git fast-import`, so that no file system has to support them.

#[macro_use]
mod common;

use std::collections::HashMap;

use ggl_core::blame::{read_blame, BlameState};
use ggl_core::repository::Repo;
use ggl_core::ErrorKind;
use gix::bstr::{BString, ByteSlice};

use common::TestRepo;

const FILE: &str = "100644";
const EXECUTABLE: &str = "100755";
const LINK: &str = "120000";
const SUBMODULE: &str = "160000";

const A: &str = "line one\nline two\nline three\nline four\nline five\n";
const B: &str = "line one\nline two\nline 3 changed\nline four\nline five\n";

#[derive(Clone, Copy)]
enum Op {
    /// Mode, path, content.
    Set(&'static str, &'static str, &'static str),
    Delete(&'static str),
}
use Op::{Delete, Set};

/// A history on a branch of its own. Each commit names its parents by index; the last commit is
/// the one blamed.
struct Case {
    name: &'static str,
    commits: Vec<(&'static [usize], Vec<Op>)>,
}

fn linear(name: &'static str, steps: &[&[Op]]) -> Case {
    const PARENT: [&[usize]; 3] = [&[], &[0], &[1]];
    Case {
        name,
        commits: steps
            .iter()
            .enumerate()
            .map(|(i, ops)| (PARENT[i], ops.to_vec()))
            .collect(),
    }
}

/// `p` differs between the two sides of a merge and is set to `result` by it.
fn merge(name: &'static str, first: Op, second: Op, result: Op) -> Case {
    Case {
        name,
        commits: vec![
            (&[], vec![Set(FILE, "p", A)]),
            (&[0], vec![first]),
            (&[0], vec![second]),
            (&[1, 2], vec![result]),
        ],
    }
}

/// The `git fast-import` command of one operation.
fn command(op: &Op) -> String {
    match op {
        Delete(path) => format!("D {path}\n"),
        Set(SUBMODULE, path, id) => format!("M {SUBMODULE} {id} {path}\n"),
        Set(mode, path, data) => {
            format!("M {mode} inline {path}\ndata {}\n{data}\n", data.len())
        }
    }
}

fn build(cases: &[Case]) -> TestRepo {
    let repo = TestRepo::new();
    let mut stream = String::new();
    let mut mark = 0;
    for case in cases {
        let base = mark + 1;
        for (index, (parents, ops)) in case.commits.iter().enumerate() {
            mark += 1;
            let message = format!("{} {index}", case.name);
            stream += &format!(
                "commit refs/heads/{}\nmark :{mark}\ncommitter T <t@example.com> {} +0000\n\
                 data {}\n{message}\n",
                case.name,
                1_600_000_000 + mark * 60,
                message.len()
            );
            for (i, parent) in parents.iter().enumerate() {
                let keyword = if i == 0 { "from" } else { "merge" };
                stream += &format!("{keyword} :{}\n", base + parent);
            }
            for op in ops {
                stream += &command(op);
            }
        }
    }
    repo.git_stdin(&["fast-import", "--quiet"], &stream);
    repo
}

/// Commit, line number there, file name and `previous` of each line.
type Lines = Vec<(String, usize, String, Option<String>)>;

fn git_lines(repo: &TestRepo, rev: &str) -> Lines {
    let porcelain = repo.git(&["blame", "--porcelain", rev, "--", "p"]);
    let mut names: HashMap<String, String> = HashMap::new();
    let mut previous: HashMap<String, String> = HashMap::new();
    let mut lines = Vec::new();
    let mut current: Option<(String, usize)> = None;
    for line in porcelain.lines() {
        if line.starts_with('\t') {
            let (hash, orig) = current.take().expect("content without a header");
            let name = names[&hash].clone();
            let before = previous.get(&hash).cloned();
            lines.push((hash, orig, name, before));
        } else if let Some((hash, _)) = &current {
            if let Some(name) = line.strip_prefix("filename ") {
                names.insert(hash.clone(), name.to_string());
            } else if let Some(before) = line.strip_prefix("previous ") {
                previous.insert(hash.clone(), before.to_string());
            }
        } else {
            let mut fields = line.split(' ');
            let hash = fields.next().unwrap().to_string();
            let orig = fields.next().unwrap().parse().unwrap();
            current = Some((hash, orig));
        }
    }
    lines
}

/// What `ggl-blame` itself answers, which is all there is for a symlink.
fn module_lines(repo: &TestRepo, rev: &str) -> Lines {
    let git = gix::open(repo.path()).unwrap();
    let start = git.rev_parse_single(rev).unwrap().detach();
    let commit_graph = git.commit_graph_if_enabled().unwrap();
    let mut graph = git
        .revision_graph_with_commit_graph(commit_graph.as_ref())
        .unwrap();
    let mut resource_cache = git.diff_resource_cache_for_tree_diff().unwrap();
    let bloom = ggl_blame::BloomIndex::open(git.objects.store_ref().path(), git.object_hash());
    let outcome = ggl_blame::file_with_bloom(
        &git.objects,
        ggl_blame::Start::Commit(start),
        &mut graph,
        &mut resource_cache,
        "p".into(),
        ggl_blame::Options {
            rewrites: Some(gix::diff::Rewrites::default()),
            ..Default::default()
        },
        bloom.as_ref(),
    )
    .unwrap_or_else(|e| panic!("{rev}: {e}"));
    let mut lines = Vec::new();
    for entry in outcome.entries {
        let name: BString = entry.source_file_name.unwrap_or_else(|| "p".into());
        let previous = entry.previous.map(|(id, path)| format!("{id} {path}"));
        for offset in 0..entry.len.get() {
            lines.push((
                entry.commit_id.to_string(),
                (entry.start_in_source_file + offset) as usize + 1,
                name.to_str().unwrap().to_string(),
                previous.clone(),
            ));
        }
    }
    lines
}

fn engine_lines(repo: &TestRepo, rev: &str) -> Lines {
    let engine = Repo::discover(repo.path()).unwrap();
    let blame = read_blame(&engine, "p", rev).unwrap_or_else(|e| panic!("{rev}: {e}"));
    assert_eq!(blame.state, BlameState::Lines);
    blame
        .hunks
        .iter()
        .flat_map(|hunk| {
            let previous = hunk
                .previous
                .as_ref()
                .map(|p| format!("{} {}", p.hash, p.path));
            hunk.lines.iter().map(move |line| {
                (
                    hunk.commit_hash.clone(),
                    line.orig_line,
                    hunk.filename.clone(),
                    previous.clone(),
                )
            })
        })
        .collect()
}

/// Compare every case with Git, without and then with a changed-path commit-graph.
fn check(cases: &[Case], answer: impl Fn(&TestRepo, &str) -> Lines) {
    let repo = build(cases);
    let expected: Vec<Lines> = cases.iter().map(|c| git_lines(&repo, c.name)).collect();
    let compare = |graph: &str| {
        for (case, expected) in cases.iter().zip(&expected) {
            assert_eq!(&answer(&repo, case.name), expected, "{} {graph}", case.name);
        }
    };
    compare("without a commit-graph");
    repo.git(&["commit-graph", "write", "--reachable", "--changed-paths"]);
    compare("with changed-path filters");
}

#[test]
fn symlinks_are_blamed_like_git_does() {
    require_git!();
    let cases = [
        linear(
            "edit",
            &[&[Set(LINK, "p", "some/target")], &[Set(LINK, "p", "other")]],
        ),
        linear("edit-lines", &[&[Set(LINK, "p", A)], &[Set(LINK, "p", B)]]),
        linear(
            "rename",
            &[&[Set(LINK, "q", A)], &[Delete("q"), Set(LINK, "p", A)]],
        ),
        linear(
            "rename-then-edit",
            &[
                &[Set(LINK, "q", A)],
                &[Delete("q"), Set(LINK, "p", A)],
                &[Set(LINK, "p", B)],
            ],
        ),
        // Unlike a file, a symlink is not followed through a rename that also changes it.
        linear(
            "rename-edit",
            &[&[Set(LINK, "q", A)], &[Delete("q"), Set(LINK, "p", B)]],
        ),
        linear("from-file", &[&[Set(FILE, "p", A)], &[Set(LINK, "p", A)]]),
        linear(
            "from-other-file",
            &[&[Set(FILE, "p", A)], &[Set(LINK, "p", B)]],
        ),
        linear(
            "from-file-with-source",
            &[
                &[Set(FILE, "p", "other\n"), Set(LINK, "q", A)],
                &[Delete("q"), Set(LINK, "p", A)],
            ],
        ),
        linear(
            "file-source",
            &[&[Set(FILE, "q", A)], &[Delete("q"), Set(LINK, "p", A)]],
        ),
        linear(
            "back-and-forth",
            &[
                &[Set(LINK, "p", A)],
                &[Set(FILE, "p", A)],
                &[Set(LINK, "p", A)],
            ],
        ),
        linear(
            "from-submodule",
            &[
                &[Set(
                    SUBMODULE,
                    "p",
                    "1111111111111111111111111111111111111111",
                )],
                &[Set(LINK, "p", A)],
            ],
        ),
        linear(
            "from-directory",
            &[
                &[Set(FILE, "p/inner", A)],
                &[Delete("p/inner"), Set(LINK, "p", A)],
            ],
        ),
        merge(
            "merge-second-side",
            Set(FILE, "other", A),
            Set(LINK, "p", A),
            Set(LINK, "p", A),
        ),
        merge(
            "merge-first-side",
            Set(LINK, "p", A),
            Set(FILE, "other", A),
            Set(LINK, "p", A),
        ),
        merge(
            "merge-edited",
            Set(FILE, "other", A),
            Set(LINK, "p", B),
            Set(LINK, "p", A),
        ),
    ];
    check(&cases, module_lines);
}

#[test]
fn a_file_that_was_something_else_before_is_answered_like_git() {
    require_git!();
    let gitlink = Set(SUBMODULE, "p", "1111111111111111111111111111111111111111");
    let cases = [
        linear("from-link", &[&[Set(LINK, "p", A)], &[Set(FILE, "p", A)]]),
        linear(
            "from-other-link",
            &[&[Set(LINK, "p", A)], &[Set(FILE, "p", B)]],
        ),
        linear(
            "file-link-file",
            &[
                &[Set(FILE, "p", A)],
                &[Set(LINK, "p", A)],
                &[Set(FILE, "p", B)],
            ],
        ),
        linear(
            "from-link-with-source",
            &[
                &[Set(LINK, "p", "elsewhere"), Set(FILE, "q", A)],
                &[Delete("q"), Set(FILE, "p", A)],
            ],
        ),
        linear(
            "link-source",
            &[&[Set(LINK, "q", A)], &[Delete("q"), Set(FILE, "p", A)]],
        ),
        linear(
            "mode-only",
            &[&[Set(FILE, "p", A)], &[Set(EXECUTABLE, "p", A)]],
        ),
        linear(
            "mode-and-edit",
            &[&[Set(FILE, "p", A)], &[Set(EXECUTABLE, "p", B)]],
        ),
        linear("from-submodule", &[&[gitlink], &[Set(FILE, "p", A)]]),
        linear(
            "from-submodule-with-source",
            &[
                &[gitlink, Set(FILE, "q", A)],
                &[Delete("q"), Set(FILE, "p", A)],
            ],
        ),
        linear(
            "over-submodule",
            &[&[Set(FILE, "p", A)], &[gitlink], &[Set(FILE, "p", A)]],
        ),
        linear(
            "from-directory",
            &[
                &[Set(FILE, "p/inner", A)],
                &[Delete("p/inner"), Set(FILE, "p", B)],
            ],
        ),
        merge(
            "merge-link-side",
            Set(FILE, "other", A),
            Set(LINK, "p", A),
            Set(FILE, "p", A),
        ),
        merge(
            "merge-link-first",
            Set(LINK, "p", A),
            Set(FILE, "other", A),
            Set(FILE, "p", A),
        ),
        merge(
            "merge-link-edited",
            Set(FILE, "other", A),
            Set(LINK, "p", B),
            Set(FILE, "p", B),
        ),
    ];
    check(&cases, engine_lines);
}

#[test]
fn targets_the_product_does_not_show_decline_and_submodules_cannot_be_blamed() {
    require_git!();
    let cases = [
        linear("link", &[&[Set(LINK, "p", A)]]),
        linear("directory", &[&[Set(FILE, "p/inner", A)]]),
        linear(
            "submodule",
            &[&[Set(
                SUBMODULE,
                "p",
                "1111111111111111111111111111111111111111",
            )]],
        ),
    ];
    let repo = build(&cases);
    let engine = Repo::discover(repo.path()).unwrap();
    for case in &cases {
        let error = read_blame(&engine, "p", case.name).expect_err(case.name);
        assert_eq!(error.kind, ErrorKind::Unsupported, "{}: {error}", case.name);
    }

    let git = gix::open(repo.path()).unwrap();
    let start = git.rev_parse_single("submodule").unwrap().detach();
    let error = ggl_blame::file(
        &git.objects,
        ggl_blame::Start::Commit(start),
        &mut git.revision_graph().unwrap(),
        &mut git.diff_resource_cache_for_tree_diff().unwrap(),
        "p".into(),
        ggl_blame::Options::default(),
    )
    .expect_err("a submodule has no lines");
    assert!(error.to_string().contains("non-blob"), "{error}");
}
