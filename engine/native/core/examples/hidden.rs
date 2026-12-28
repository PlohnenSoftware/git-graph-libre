// SPDX-License-Identifier: AGPL-3.0-or-later
//! PROTOTYPE: times the hidden-commit searches and prints them and the graph, for comparing with Git.

use std::time::Instant;

use ggl_core::types::LogOptions;
use ggl_core::{graph, hidden, RepoManager};

fn main() {
    let path = std::env::args().nth(1).expect("repository path");
    let page: u32 = std::env::args().nth(2).map_or(250, |n| n.parse().unwrap());
    let repo = RepoManager::global().get(&path).unwrap();
    let git = repo.borrow();
    for (tag, name, find) in [
        (
            'U',
            "unreachable",
            Box::new(|| hidden::unreachable_commits(&git, false)) as Box<dyn Fn() -> _>,
        ),
        (
            'L',
            "lost",
            Box::new(|| hidden::unreachable_commits(&git, true)),
        ),
        ('R', "reflog", Box::new(|| hidden::reflog_tips(&git))),
        ('O', "other-refs", Box::new(|| hidden::other_ref_tips(&git))),
    ] {
        let start = Instant::now();
        let ids = find().unwrap();
        println!("T {name} {:.1}", start.elapsed().as_secs_f64() * 1000.0);
        for id in ids {
            println!("{tag} {id}");
        }
    }
    let options = LogOptions {
        max_commits: page,
        show_tags: true,
        show_commits_only_referenced_by_tags: true,
        show_remote_branches: true,
        show_remote_heads: true,
        include_commits_mentioned_by_reflogs: true,
        include_unreachable_commits: true,
        include_other_refs: true,
        use_author_date: true,
        ..Default::default()
    };
    let start = Instant::now();
    let data = graph::load_commits(&repo, &options).unwrap();
    println!("T graph {:.1}", start.elapsed().as_secs_f64() * 1000.0);
    for commit in data.commits {
        println!("G {}:{}", commit.hash, commit.parents.join("+"));
    }
}
