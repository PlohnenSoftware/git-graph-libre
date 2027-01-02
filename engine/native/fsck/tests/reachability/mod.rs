// SPDX-License-Identifier: AGPL-3.0-or-later

use std::convert::Infallible;
use std::sync::atomic::AtomicBool;

use ggl_fsck::CommitReachability;
use gix_error::Result;
use gix_hash::ObjectId;
use gix_hashtable::HashSet;
use gix_object::{Kind, Write as _};

fn memory_db() -> gix_odb::memory::Proxy<gix_object::find::Never> {
    gix_odb::memory::Proxy::new(gix_object::find::Never, gix_testtools::object_hash())
}

fn write_commit(
    db: &gix_odb::memory::Proxy<gix_object::find::Never>,
    parents: &[ObjectId],
    message: &str,
) -> ObjectId {
    let empty_tree = ObjectId::empty_tree(gix_testtools::object_hash());
    let mut raw = format!("tree {empty_tree}\n");
    for parent in parents {
        raw.push_str(&format!("parent {parent}\n"));
    }
    raw.push_str(&format!(
        "author A <a@example.com> 0 +0000\ncommitter A <a@example.com> 0 +0000\n\n{message}\n"
    ));
    db.write_buf(Kind::Commit, raw.as_bytes())
        .expect("write commit")
}

fn ok_ids(
    ids: &[ObjectId],
) -> impl Iterator<Item = std::result::Result<ObjectId, Infallible>> + '_ {
    ids.iter().copied().map(Ok)
}

#[test]
fn finds_unreachable_commits_and_skips_non_commits_and_duplicates() -> gix_error::TestResult {
    let db = memory_db();
    let blob = db.write_buf(Kind::Blob, b"hello\n")?;
    let tree = db.write_buf(Kind::Tree, b"")?;
    let base = write_commit(&db, &[], "base");
    let tip = write_commit(&db, &[base], "tip");
    let lost_parent = write_commit(&db, &[base], "lost parent");
    let lost_child = write_commit(&db, &[lost_parent], "lost child");

    let never = AtomicBool::new(false);
    let mut reach = CommitReachability::new(&db);
    let mut reached = HashSet::default();
    reach.mark_reachable([tip], &never, |id| {
        assert!(reached.insert(*id), "each reached commit is reported once");
    })?;

    assert_eq!(reached, HashSet::from_iter([base, tip]));
    assert!(reach.is_reached(&base));
    assert!(reach.is_reached(&tip));
    assert!(!reach.is_reached(&lost_parent));
    assert!(!reach.is_reached(&lost_child));

    // Include duplicate OIDs as multi-pack iteration can yield, plus non-commits.
    let all = [
        blob,
        tree,
        base,
        tip,
        lost_parent,
        lost_child,
        lost_parent,
        lost_child,
    ];
    let mut unreachable = Vec::new();
    reach.unreachable_commits(ok_ids(&all), &never, |id| unreachable.push(*id))?;

    assert_eq!(unreachable.len(), 2, "duplicates must be suppressed");
    assert_eq!(
        HashSet::from_iter(unreachable),
        HashSet::from_iter([lost_parent, lost_child])
    );
    Ok(())
}

#[test]
fn incremental_batches_only_report_newly_reached_commits() -> gix_error::TestResult {
    let db = memory_db();
    let base = write_commit(&db, &[], "base");
    let main = write_commit(&db, &[base], "main");
    let side = write_commit(&db, &[base], "side");
    let logged = write_commit(&db, &[side], "logged");

    let never = AtomicBool::new(false);
    let mut reach = CommitReachability::new(&db);
    reach.mark_reachable([main], &never, |_| {})?;

    let mut second_batch = Vec::new();
    reach.mark_reachable([side], &never, |id| second_batch.push(*id))?;
    assert_eq!(second_batch, vec![side]);

    let mut third_batch = Vec::new();
    reach.mark_reachable([logged], &never, |id| third_batch.push(*id))?;
    assert_eq!(third_batch, vec![logged]);
    Ok(())
}

#[test]
fn shallow_boundary_stops_parent_expansion() -> gix_error::TestResult {
    let db = memory_db();
    let beyond = write_commit(&db, &[], "beyond shallow");
    let boundary = write_commit(&db, &[beyond], "shallow boundary");
    let tip = write_commit(&db, &[boundary], "tip");

    let never = AtomicBool::new(false);
    let mut reach = CommitReachability::with_shallow(&db, [boundary]);
    let mut reached = HashSet::default();
    reach.mark_reachable([tip], &never, |id| {
        reached.insert(*id);
    })?;

    assert_eq!(reached, HashSet::from_iter([tip, boundary]));
    assert!(!reach.is_reached(&beyond));

    let mut unreachable = Vec::new();
    reach.unreachable_commits(ok_ids(&[beyond, boundary, tip]), &never, |id| {
        unreachable.push(*id);
    })?;
    assert_eq!(unreachable, vec![beyond]);
    Ok(())
}

#[test]
fn missing_roots_and_parents_are_skipped_without_failing() -> gix_error::TestResult {
    let db = memory_db();
    let missing =
        gix_object::compute_hash(gix_testtools::object_hash(), Kind::Commit, b"missing\n")?;
    let child = write_commit(&db, &[missing], "child of missing");

    let never = AtomicBool::new(false);
    let mut reach = CommitReachability::new(&db);
    let mut reached = Vec::new();
    reach.mark_reachable([child, missing], &never, |id| reached.push(*id))?;
    assert_eq!(reached, vec![child]);
    Ok(())
}

#[test]
fn lookup_and_listing_errors_are_propagated() -> gix_error::TestResult {
    struct CorruptDb;

    impl gix_object::Find for CorruptDb {
        fn try_find<'a>(
            &self,
            _id: &gix_hash::oid,
            _buffer: &'a mut Vec<u8>,
        ) -> Result<Option<gix_object::Data<'a>>> {
            Err(gix_error::message("corrupt object data").corrupted_error())
        }
    }

    impl gix_object::FindHeader for CorruptDb {
        fn try_header(&self, _id: &gix_hash::oid) -> Result<Option<gix_object::Header>> {
            Err(gix_error::message("corrupt object header").corrupted_error())
        }
    }

    let id = gix_object::compute_hash(gix_testtools::object_hash(), Kind::Commit, b"any\n")?;
    let never = AtomicBool::new(false);
    let mut reach = CommitReachability::new(CorruptDb);

    let find_err = reach
        .mark_reachable([id], &never, |_| panic!("must not report failed read"))
        .expect_err("corrupt find must error");
    assert!(find_err.is_corrupted());
    assert!(
        !reach.is_reached(&id),
        "failed read must not mark the object as reached"
    );

    let header_err = reach
        .unreachable_commits(ok_ids(&[id]), &never, |_| {
            panic!("must not report failed header read")
        })
        .expect_err("corrupt header must error");
    assert!(header_err.is_corrupted());

    let list_err = reach
        .unreachable_commits(
            [Err::<ObjectId, _>(std::io::Error::other(
                "disk read failed",
            ))],
            &never,
            |_| panic!("must not report failed listing"),
        )
        .expect_err("iterator failure must error");
    assert!(list_err.to_string().contains("Could not list objects"));
    Ok(())
}

#[test]
fn interrupt_flag_cancels_reach_and_scan() -> gix_error::TestResult {
    let db = memory_db();
    let commit = write_commit(&db, &[], "commit");
    let stopped = AtomicBool::new(true);

    let mut reach = CommitReachability::new(&db);
    let err = reach
        .mark_reachable([commit], &stopped, |_| panic!("must stop before visiting"))
        .expect_err("mark_reachable must cancel");
    assert!(err.is_cancelled());

    let err = reach
        .unreachable_commits(ok_ids(&[commit]), &stopped, |_| {
            panic!("must stop before scanning")
        })
        .expect_err("unreachable_commits must cancel");
    assert!(err.is_cancelled());
    Ok(())
}
