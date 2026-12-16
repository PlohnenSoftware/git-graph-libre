// SPDX-License-Identifier: AGPL-3.0-or-later

//! Parity tests for parallel [`ggl_core::diff::line_counts`] batches against real
//! `git diff --numstat --find-renames -z`.
//!
//! Every fixture crosses the parallel fan-out threshold (`PARALLEL_MIN_ITEMS = 8`) so the scoped
//! worker-thread path is exercised on additions, deletions, modifications, renames, line-ending
//! edge cases, binary files, `.gitattributes` overrides, gitlink type changes, pure gitlinks,
//! root commits, and `core.bigFileThreshold`.

#[macro_use]
mod common;

use std::collections::BTreeMap;

use ggl_core::diff;
use ggl_core::repository::Repo;

use common::TestRepo;

fn open(repo: &TestRepo) -> Repo {
    Repo::discover(repo.path()).expect("could not open the fixture repository")
}

/// Parse `git diff --numstat --find-renames -z` (or `diff-tree --numstat -z`) into a map keyed by
/// destination path. Binary entries (`-`) map to `None`.
fn parse_numstat_z(output: &str) -> BTreeMap<String, (Option<u32>, Option<u32>)> {
    let mut counts = BTreeMap::new();
    let mut tokens = output.split('\0');
    while let Some(entry) = tokens.next() {
        if entry.is_empty() {
            break;
        }
        let mut fields = entry.splitn(3, '\t');
        let added = fields
            .next()
            .expect("missing added count")
            .parse::<u32>()
            .ok();
        let deleted = fields
            .next()
            .expect("missing deleted count")
            .parse::<u32>()
            .ok();
        let path = fields.next().expect("missing path field");
        let key = if path.is_empty() {
            // Under `-z`, renames emit `<added>\t<deleted>\t\0<old_path>\0<new_path>\0`.
            let _old_path = tokens.next().expect("missing rename source path");
            tokens.next().expect("missing rename destination path")
        } else {
            path
        };
        counts.insert(key.to_string(), (added, deleted));
    }
    counts
}

fn git_numstat_diff(
    repo: &TestRepo,
    from: &str,
    to: &str,
) -> BTreeMap<String, (Option<u32>, Option<u32>)> {
    let out = repo.git(&["diff", "--numstat", "--find-renames", "-z", from, to]);
    parse_numstat_z(&out)
}

fn git_numstat_root(repo: &TestRepo, commit: &str) -> BTreeMap<String, (Option<u32>, Option<u32>)> {
    let out = repo.git(&[
        "diff-tree",
        "--root",
        "-r",
        "--no-commit-id",
        "--numstat",
        "--find-renames",
        "-z",
        commit,
    ]);
    parse_numstat_z(&out)
}

fn engine_counts(
    engine: &Repo,
    from: Option<&str>,
    to: &str,
    paths: &[String],
) -> BTreeMap<String, (Option<u32>, Option<u32>)> {
    diff::line_counts(engine, from, to, paths)
        .expect("diff::line_counts should succeed")
        .into_iter()
        .map(|(path, c)| (path, (c.additions, c.deletions)))
        .collect()
}

fn write_raw(repo: &TestRepo, path: &str, bytes: &[u8]) {
    let full = repo.path().join(path);
    if let Some(parent) = full.parent() {
        std::fs::create_dir_all(parent).expect("could not create parent directory");
    }
    std::fs::write(full, bytes).expect("could not write raw bytes");
}

fn write_blob(repo: &TestRepo, contents: &str) -> String {
    repo.git_stdin(&["hash-object", "-w", "--stdin"], contents)
        .trim()
        .to_string()
}

fn write_gitlink_commit(repo: &TestRepo, message: &str) -> String {
    let tree = repo.git_stdin(&["mktree"], "").trim().to_string();
    repo.git(&["commit-tree", &tree, "-m", message])
        .trim()
        .to_string()
}

fn commit_entries(
    repo: &TestRepo,
    entries: &[(&str, &str, &str)],
    remove: &[&str],
    message: &str,
) -> String {
    for path in remove {
        repo.git(&["update-index", "--force-remove", "--", path]);
    }
    for (mode, id, path) in entries {
        let entry = format!("{mode},{id},{path}");
        repo.git(&["update-index", "--add", "--cacheinfo", &entry]);
    }
    repo.git(&["commit", "--quiet", "-m", message]);
    repo.head()
}

/// Ten distinct lines for file `n`; `edited` replaces line 9 so rename similarity stays at 90%.
fn rename_body(n: usize, edited: bool) -> String {
    (0..10)
        .map(|line| {
            if edited && line == 9 {
                format!("parallel rename file {n} line {line} edited\n")
            } else {
                format!("parallel rename file {n} line {line} unique content\n")
            }
        })
        .collect()
}

#[test]
fn parallel_mixed_batch_matches_git_numstat_byte_for_byte() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.git(&["config", "core.autocrlf", "false"]);
    repo.git(&["config", "diff.drvbin.binary", "true"]);

    repo.write(
        ".gitattributes",
        "*.custom binary\n*.nodiff -diff\n*.drvbin diff=drvbin\n",
    );

    for i in 0..8 {
        repo.write(
            &format!("mod/f{i}.txt"),
            &format!("file {i} line 1\nfile {i} line 2\nfile {i} line 3\n"),
        );
    }
    for i in 0..6 {
        repo.write(&format!("del/f{i}.txt"), &format!("remove {i}\nsecond\n"));
    }
    for i in 0..4 {
        repo.write(&format!("ren/edit_{i}.txt"), &rename_body(i, false));
    }
    for i in 0..3 {
        repo.write(&format!("ren/exact_{i}.txt"), &rename_body(100 + i, false));
    }
    repo.write("ren/empty.txt", "");
    repo.write("endings/nl_gain.txt", "alpha\nbeta");
    repo.write("endings/nl_loss.txt", "alpha\nbeta\n");
    repo.write("endings/crlf_to_lf.txt", "one\r\ntwo\r\nthree\r\n");
    repo.write("endings/lf_to_crlf.txt", "four\nfive\n");

    write_raw(&repo, "bin/mod.dat", &[0x00, 0x01, 0xff, 0xfe, b'\n']);
    write_raw(&repo, "bin/del.dat", &[0x89, b'P', b'N', b'G', 0x00, 0x0a]);

    // Plain ASCII text whose `.gitattributes` rules force binary / non-diff treatment.
    repo.write("attrs/mod.custom", "line one\nline two\n");
    repo.write("attrs/mod.nodiff", "line a\nline b\n");
    repo.write("attrs/mod.drvbin", "driver alpha\ndriver beta\n");
    repo.write("attrs/ren_to_bin.txt", &rename_body(200, false));
    repo.write("attrs/ren_from_bin.custom", &rename_body(201, false));

    let first = repo.commit("base commit with mixed fixtures");

    for i in 0..8 {
        repo.write(
            &format!("mod/f{i}.txt"),
            &format!("file {i} line 1\nfile {i} changed\nfile {i} line 3\nfile {i} extra\n"),
        );
    }
    for i in 0..6 {
        repo.remove(&format!("del/f{i}.txt"));
    }
    for i in 0..4 {
        let old = format!("ren/edit_{i}.txt");
        let new = format!("moved/edit_{i}.txt");
        std::fs::create_dir_all(repo.path().join("moved")).unwrap();
        repo.git(&["mv", &old, &new]);
        repo.write(&new, &rename_body(i, true));
    }
    for i in 0..3 {
        let old = format!("ren/exact_{i}.txt");
        let new = format!("moved/exact_{i}.txt");
        repo.git(&["mv", &old, &new]);
    }
    repo.git(&["mv", "ren/empty.txt", "moved/empty.txt"]);

    for i in 0..8 {
        repo.write(
            &format!("add/f{i}.txt"),
            &format!("added {i} a\nadded {i} b\n"),
        );
    }

    repo.write("endings/nl_gain.txt", "alpha\nbeta\n");
    repo.write("endings/nl_loss.txt", "alpha\nbeta");
    repo.write("endings/crlf_to_lf.txt", "one\ntwo\nthree\n");
    repo.write("endings/lf_to_crlf.txt", "four\r\nfive\r\n");

    write_raw(&repo, "bin/mod.dat", &[0x00, 0x02, 0x03, 0xfe, b'\n']);
    repo.remove("bin/del.dat");
    write_raw(&repo, "bin/add.dat", &[0x00, 0x7f, 0x80, 0xff]);

    repo.write("attrs/mod.custom", "line one\nline two\nline three\n");
    repo.write("attrs/mod.nodiff", "line a\nline changed\n");
    repo.write("attrs/mod.drvbin", "driver alpha\ndriver gamma\n");
    repo.write("attrs/add.custom", "plain text marked binary\n");
    repo.git(&["mv", "attrs/ren_to_bin.txt", "attrs/ren_to_bin.custom"]);
    repo.write("attrs/ren_to_bin.custom", &rename_body(200, true));
    repo.git(&["mv", "attrs/ren_from_bin.custom", "attrs/ren_from_bin.txt"]);
    repo.write("attrs/ren_from_bin.txt", &rename_body(201, true));

    let second = repo.commit("large mixed parallel batch");

    let git_counts = git_numstat_diff(&repo, &first, &second);
    assert!(
        git_counts.len() >= 32,
        "expected >= 32 changed files to exercise parallel workers, got {}",
        git_counts.len()
    );

    // Pin the critical parity edge cases explicitly before checking whole-map equality.
    assert_eq!(git_counts["endings/nl_gain.txt"], (Some(1), Some(1)));
    assert_eq!(git_counts["endings/nl_loss.txt"], (Some(1), Some(1)));
    assert_eq!(git_counts["endings/crlf_to_lf.txt"], (Some(3), Some(3)));
    assert_eq!(git_counts["endings/lf_to_crlf.txt"], (Some(2), Some(2)));
    assert_eq!(git_counts["moved/empty.txt"], (Some(0), Some(0)));
    assert_eq!(git_counts["bin/mod.dat"], (None, None));
    assert_eq!(git_counts["bin/del.dat"], (None, None));
    assert_eq!(git_counts["bin/add.dat"], (None, None));
    assert_eq!(git_counts["attrs/mod.custom"], (None, None));
    assert_eq!(git_counts["attrs/mod.nodiff"], (None, None));
    assert_eq!(git_counts["attrs/mod.drvbin"], (None, None));
    assert_eq!(git_counts["attrs/add.custom"], (None, None));
    assert_eq!(git_counts["attrs/ren_to_bin.custom"], (None, None));
    assert_eq!(git_counts["attrs/ren_from_bin.txt"], (None, None));

    let engine = open(&repo);
    let all_paths: Vec<String> = git_counts.keys().cloned().collect();

    assert_eq!(
        engine_counts(&engine, None, &second, &all_paths),
        git_counts,
        "parallel line_counts (from = None) diverged from git diff --numstat"
    );
    assert_eq!(
        engine_counts(&engine, Some(&first), &second, &all_paths),
        git_counts,
        "parallel line_counts (explicit from) diverged from git diff --numstat"
    );

    // Subset request still crossing PARALLEL_MIN_ITEMS, plus an unrelated path that must not
    // appear in the result map.
    let mut subset: Vec<String> = all_paths.iter().take(12).cloned().collect();
    let expected_subset: BTreeMap<_, _> =
        subset.iter().map(|p| (p.clone(), git_counts[p])).collect();
    subset.push("never-existed.txt".to_string());
    assert_eq!(
        engine_counts(&engine, None, &second, &subset),
        expected_subset
    );
}

#[test]
fn parallel_gitlink_type_changes_match_git_numstat() {
    require_git!();
    let repo = TestRepo::new();
    let three = write_blob(&repo, "one\ntwo\nthree\n");
    let four = write_blob(&repo, "one\ntwo\nthree\nfour\n");
    let target = write_blob(&repo, "target/path");
    let retarget = write_blob(&repo, "other/target");
    let binary = write_blob(&repo, "a\0b\n");
    let sub1 = write_gitlink_commit(&repo, "sub one");
    let sub2 = write_gitlink_commit(&repo, "sub two");
    let (file, link, gitlink) = ("100644", "120000", "160000");

    let mut before_entries: Vec<(&str, &str, String)> = (0..10)
        .map(|i| (file, three.as_str(), format!("pad/f{i}.txt")))
        .collect();
    before_entries.extend([
        (file, three.as_str(), "tc/file-to-gitlink".to_string()),
        (gitlink, sub1.as_str(), "tc/gitlink-to-file".to_string()),
        (link, target.as_str(), "tc/link-to-gitlink".to_string()),
        (gitlink, sub1.as_str(), "tc/gitlink-to-link".to_string()),
        (file, binary.as_str(), "tc/binary-to-gitlink".to_string()),
        (gitlink, sub1.as_str(), "tc/gitlink-to-binary".to_string()),
    ]);
    let before_refs: Vec<(&str, &str, &str)> = before_entries
        .iter()
        .map(|(m, id, p)| (*m, *id, p.as_str()))
        .collect();
    let before = commit_entries(&repo, &before_refs, &[], "before type changes");

    let mut after_entries: Vec<(&str, &str, String)> = (0..10)
        .map(|i| (file, four.as_str(), format!("pad/f{i}.txt")))
        .collect();
    after_entries.extend([
        (gitlink, sub1.as_str(), "tc/file-to-gitlink".to_string()),
        (file, four.as_str(), "tc/gitlink-to-file".to_string()),
        (gitlink, sub2.as_str(), "tc/link-to-gitlink".to_string()),
        (link, retarget.as_str(), "tc/gitlink-to-link".to_string()),
        (gitlink, sub1.as_str(), "tc/binary-to-gitlink".to_string()),
        (file, binary.as_str(), "tc/gitlink-to-binary".to_string()),
    ]);
    let after_refs: Vec<(&str, &str, &str)> = after_entries
        .iter()
        .map(|(m, id, p)| (*m, *id, p.as_str()))
        .collect();
    let after = commit_entries(&repo, &after_refs, &[], "after type changes");

    let git_counts = git_numstat_diff(&repo, &before, &after);
    assert_eq!(git_counts.len(), 16);
    assert_eq!(git_counts["tc/file-to-gitlink"], (Some(1), Some(3)));
    assert_eq!(git_counts["tc/gitlink-to-file"], (Some(4), Some(1)));
    assert_eq!(git_counts["tc/link-to-gitlink"], (Some(1), Some(1)));
    assert_eq!(git_counts["tc/gitlink-to-link"], (Some(1), Some(1)));
    assert_eq!(git_counts["tc/binary-to-gitlink"], (None, None));
    assert_eq!(git_counts["tc/gitlink-to-binary"], (None, None));

    let engine = open(&repo);
    let paths: Vec<String> = git_counts.keys().cloned().collect();
    assert_eq!(engine_counts(&engine, None, &after, &paths), git_counts);
    assert_eq!(
        engine_counts(&engine, Some(&before), &after, &paths),
        git_counts
    );
}

#[test]
fn parallel_pure_gitlinks_match_git_numstat() {
    require_git!();
    let repo = TestRepo::new();
    let old_blob = write_blob(&repo, "line 1\nline 2\n");
    let new_blob = write_blob(&repo, "line 1\nline 2\nline 3\n");
    let sub_mod_old = write_gitlink_commit(&repo, "sub mod old");
    let sub_mod_new = write_gitlink_commit(&repo, "sub mod new");
    let sub_del_0 = write_gitlink_commit(&repo, "sub del 0");
    let sub_del_1 = write_gitlink_commit(&repo, "sub del 1");
    let sub_add_0 = write_gitlink_commit(&repo, "sub add 0");
    let sub_add_1 = write_gitlink_commit(&repo, "sub add 1");
    let sub_ren = write_gitlink_commit(&repo, "sub ren");
    let (file, gitlink) = ("100644", "160000");

    let mut before_entries: Vec<(&str, &str, String)> = (0..10)
        .map(|i| (file, old_blob.as_str(), format!("files/f{i}.txt")))
        .collect();
    before_entries.extend([
        (gitlink, sub_mod_old.as_str(), "subs/mod_0".to_string()),
        (gitlink, sub_mod_old.as_str(), "subs/mod_1".to_string()),
        (gitlink, sub_del_0.as_str(), "subs/del_0".to_string()),
        (gitlink, sub_del_1.as_str(), "subs/del_1".to_string()),
        (gitlink, sub_ren.as_str(), "subs/ren_old".to_string()),
    ]);
    let before_refs: Vec<(&str, &str, &str)> = before_entries
        .iter()
        .map(|(m, id, p)| (*m, *id, p.as_str()))
        .collect();
    let before = commit_entries(&repo, &before_refs, &[], "base with gitlinks");

    let mut after_entries: Vec<(&str, &str, String)> = (0..10)
        .map(|i| (file, new_blob.as_str(), format!("files/f{i}.txt")))
        .collect();
    after_entries.extend([
        (gitlink, sub_mod_new.as_str(), "subs/mod_0".to_string()),
        (gitlink, sub_mod_new.as_str(), "subs/mod_1".to_string()),
        (gitlink, sub_add_0.as_str(), "subs/add_0".to_string()),
        (gitlink, sub_add_1.as_str(), "subs/add_1".to_string()),
        (gitlink, sub_ren.as_str(), "subs/ren_new".to_string()),
    ]);
    let after_refs: Vec<(&str, &str, &str)> = after_entries
        .iter()
        .map(|(m, id, p)| (*m, *id, p.as_str()))
        .collect();
    let after = commit_entries(
        &repo,
        &after_refs,
        &["subs/del_0", "subs/del_1", "subs/ren_old"],
        "mixed parallel batch with pure gitlinks",
    );

    let git_counts = git_numstat_diff(&repo, &before, &after);
    assert_eq!(git_counts["subs/add_0"], (Some(1), Some(0)));
    assert_eq!(git_counts["subs/add_1"], (Some(1), Some(0)));
    assert_eq!(git_counts["subs/mod_0"], (Some(1), Some(1)));
    assert_eq!(git_counts["subs/mod_1"], (Some(1), Some(1)));
    assert_eq!(git_counts["subs/del_0"], (Some(0), Some(1)));
    assert_eq!(git_counts["subs/del_1"], (Some(0), Some(1)));
    assert_eq!(git_counts["subs/ren_new"], (Some(0), Some(0)));

    let engine = open(&repo);
    let paths: Vec<String> = git_counts.keys().cloned().collect();
    assert_eq!(engine_counts(&engine, None, &after, &paths), git_counts);

    // Follow-up commit touching ONLY pure gitlinks (12 items, zero blob work) exercises the
    // all-Settled fast path without spawning threads or building a diff resource cache.
    let only_gitlinks: Vec<(&str, &str, String)> = (0..12)
        .map(|i| (gitlink, sub_add_0.as_str(), format!("subs/only_{i}")))
        .collect();
    let only_refs: Vec<(&str, &str, &str)> = only_gitlinks
        .iter()
        .map(|(m, id, p)| (*m, *id, p.as_str()))
        .collect();
    let third = commit_entries(&repo, &only_refs, &[], "pure gitlink batch");
    let third_git = git_numstat_diff(&repo, &after, &third);
    let third_paths: Vec<String> = third_git.keys().cloned().collect();
    assert_eq!(third_git.len(), 12);
    assert_eq!(
        engine_counts(&engine, None, &third, &third_paths),
        third_git
    );
}

#[test]
fn parallel_root_commit_matches_git_numstat() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.git(&["config", "core.autocrlf", "false"]);

    repo.write(".gitattributes", "*.custom binary\n");
    for i in 0..14 {
        let lines = (0..=(i % 5))
            .map(|l| format!("root file {i} line {l}\n"))
            .collect::<String>();
        repo.write(&format!("src/root_{i}.txt"), &lines);
    }
    repo.write("src/empty.txt", "");
    repo.write("src/no_trailing_nl.txt", "first\nsecond");
    write_raw(&repo, "bin/root_0.dat", &[0x00, 0x01, 0x02]);
    write_raw(&repo, "bin/root_1.dat", &[b'x', 0x00, b'y', b'\n']);
    repo.write("attrs/root.custom", "text treated as binary\n");

    let root = repo.commit("initial root commit with >= 16 files");

    let git_counts = git_numstat_root(&repo, &root);
    assert!(
        git_counts.len() >= 16,
        "expected >= 16 files in root commit, got {}",
        git_counts.len()
    );
    assert_eq!(git_counts["src/empty.txt"], (Some(0), Some(0)));
    assert_eq!(git_counts["src/no_trailing_nl.txt"], (Some(2), Some(0)));
    assert_eq!(git_counts["bin/root_0.dat"], (None, None));
    assert_eq!(git_counts["bin/root_1.dat"], (None, None));
    assert_eq!(git_counts["attrs/root.custom"], (None, None));

    let engine = open(&repo);
    let paths: Vec<String> = git_counts.keys().cloned().collect();
    assert_eq!(engine_counts(&engine, None, &root, &paths), git_counts);
}

#[test]
fn parallel_big_file_threshold_matches_git_numstat() {
    require_git!();
    let mut repo = TestRepo::new();
    repo.git(&["config", "core.autocrlf", "false"]);
    repo.git(&["config", "core.bigFileThreshold", "1024"]);

    for i in 0..10 {
        repo.write(&format!("small/f{i}.txt"), &format!("small {i} a\n"));
    }
    let big_before = "a".repeat(1500) + "\n";
    repo.write("big/mod.txt", &big_before);
    let first = repo.commit("base with small and large text files");

    for i in 0..10 {
        repo.write(
            &format!("small/f{i}.txt"),
            &format!("small {i} a\nsmall {i} b\n"),
        );
    }
    let big_after = "b".repeat(1600) + "\n";
    repo.write("big/mod.txt", &big_after);
    repo.write("big/add.txt", &("c".repeat(1500) + "\n"));
    let second = repo.commit("modify and add oversized files in parallel batch");

    let git_counts = git_numstat_diff(&repo, &first, &second);
    assert_eq!(git_counts.len(), 12);
    assert_eq!(git_counts["big/mod.txt"], (None, None));
    assert_eq!(git_counts["big/add.txt"], (None, None));

    let engine = open(&repo);
    let paths: Vec<String> = git_counts.keys().cloned().collect();
    assert_eq!(engine_counts(&engine, None, &second, &paths), git_counts);
    assert_eq!(
        engine_counts(&engine, Some(&first), &second, &paths),
        git_counts
    );
}
