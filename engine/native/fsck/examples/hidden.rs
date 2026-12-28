// SPDX-License-Identifier: AGPL-3.0-or-later
//! PROTOTYPE: times the hidden-commit searches and prints what they find, for comparing with Git.

use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).expect("repository path");
    let git = gix::discover(path).unwrap();
    for (tag, name, find) in [
        (
            'U',
            "unreachable",
            Box::new(|| ggl_fsck::unreachable_commits(&git, false)) as Box<dyn Fn() -> _>,
        ),
        (
            'L',
            "lost",
            Box::new(|| ggl_fsck::unreachable_commits(&git, true)),
        ),
        ('R', "reflog", Box::new(|| ggl_fsck::reflog_tips(&git))),
        (
            'O',
            "other-refs",
            Box::new(|| {
                ggl_fsck::other_refs(&git).map(|refs| refs.into_iter().map(|(_, id)| id).collect())
            }),
        ),
    ] {
        let start = Instant::now();
        let ids = find().unwrap();
        println!("T {name} {:.1}", start.elapsed().as_secs_f64() * 1000.0);
        for id in ids {
            println!("{tag} {id}");
        }
    }
}
