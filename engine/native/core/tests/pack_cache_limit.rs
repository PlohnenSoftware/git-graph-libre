// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

//! `core.deltaBaseCacheLimit` bounds the per-request pack cache; zero disables it without panicking.

#[macro_use]
mod common;

use ggl_core::blame::read_blame;
use ggl_core::log::WalkOptions;
use ggl_core::repository::Repo;

use common::TestRepo;

fn fixture(limit: &str) -> TestRepo {
    let mut repo = TestRepo::new();
    repo.git(&["config", "core.deltaBaseCacheLimit", limit]);
    let mut text = String::new();
    for i in 0..200 {
        text.push_str(&format!("line {i}\n"));
        repo.commit_file("a.txt", &text, &format!("commit {i}"));
    }
    // Packing turns the history into deltas, which is what the cache serves.
    repo.git(&["gc", "--quiet", "--aggressive"]);
    repo
}

fn exercise(limit: &str) {
    let repo = fixture(limit);
    let engine = Repo::discover(repo.path()).expect("could not open the fixture repository");
    let blame = read_blame(&engine, "a.txt", "HEAD").expect("blame failed");
    assert!(!format!("{blame:?}").is_empty());
    let tips = ggl_core::log::resolve_tips(&engine, &["HEAD".to_string()]).unwrap();
    let records = ggl_core::log::walk(
        &engine,
        &tips,
        &WalkOptions {
            limit: 500,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(records.len(), 200);
}

#[test]
fn a_zero_limit_disables_the_cache_without_panicking() {
    require_git!();
    exercise("0");
}

#[test]
fn a_tiny_limit_works() {
    require_git!();
    exercise("1k");
}

#[test]
fn a_suffixed_limit_works() {
    require_git!();
    exercise("8m");
}
