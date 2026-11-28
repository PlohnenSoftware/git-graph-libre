// SPDX-License-Identifier: AGPL-3.0-or-later

//! A small weight-capped cache keyed by object id, evicting the oldest insertions first.
//!
//! Blame keeps a parent's blob (and its line tokens) around until that parent is visited as a
//! suspect, which is when the same blob becomes the newer side of the next diff. With a single
//! slot, every switch between interleaved branches of history re-reads and re-tokenizes the
//! whole blob; a bounded cache of recent parents makes that the exception.

use std::collections::VecDeque;

use gix_hash::ObjectId;
use hashbrown::HashMap;

/// Values keyed by object id, holding at most `cap` units of caller-defined weight.
///
/// Every [`put`](Self::put) stamps its entry; eviction walks `order` oldest first and skips
/// stamps that no longer match the live entry (taken or put again since).
pub(super) struct OidLru<V> {
    map: HashMap<ObjectId, (V, u64, usize)>,
    order: VecDeque<(ObjectId, u64)>,
    total: usize,
    cap: usize,
    stamp: u64,
}

impl<V> OidLru<V> {
    pub(super) fn new(cap: usize) -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
            total: 0,
            cap,
            stamp: 0,
        }
    }

    pub(super) fn get(&self, id: &ObjectId) -> Option<&V> {
        self.map.get(id).map(|(value, _, _)| value)
    }

    /// Remove and return the entry, to be put back once the caller is done with it.
    pub(super) fn take(&mut self, id: &ObjectId) -> Option<V> {
        let (value, _, weight) = self.map.remove(id)?;
        self.total -= weight;
        Some(value)
    }

    /// Insert `value` as the newest entry, then evict the oldest ones until the weight fits.
    /// A single entry heavier than the cap is evicted right away.
    pub(super) fn put(&mut self, id: ObjectId, value: V, weight: usize) {
        self.stamp += 1;
        if let Some((_, _, old)) = self.map.insert(id, (value, self.stamp, weight)) {
            self.total -= old;
        }
        self.total += weight;
        self.order.push_back((id, self.stamp));
        self.evict_to_cap();
        self.drop_stale_order();
    }

    pub(super) fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
        self.total = 0;
    }

    fn evict_to_cap(&mut self) {
        while self.total > self.cap {
            let Some((id, stamp)) = self.order.pop_front() else {
                break;
            };
            if self.map.get(&id).is_some_and(|(_, s, _)| *s == stamp) {
                if let Some((_, _, weight)) = self.map.remove(&id) {
                    self.total -= weight;
                }
            }
        }
    }

    /// Drop stale order entries so the queue stays proportional to the live entries.
    fn drop_stale_order(&mut self) {
        if self.order.len() > 4 * self.map.len() + 64 {
            let map = &self.map;
            self.order
                .retain(|(id, stamp)| map.get(id).is_some_and(|(_, s, _)| s == stamp));
        }
    }

    #[cfg(test)]
    fn weight(&self) -> usize {
        self.total
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn oid(byte: u8) -> ObjectId {
        ObjectId::from_bytes_or_panic(&[byte; 20])
    }

    #[test]
    fn evicts_the_oldest_insertions_once_over_the_cap() {
        let mut lru = OidLru::new(10);
        lru.put(oid(1), "a", 4);
        lru.put(oid(2), "b", 4);
        lru.put(oid(3), "c", 4);
        assert_eq!(lru.get(&oid(1)), None);
        assert_eq!(lru.get(&oid(2)), Some(&"b"));
        assert_eq!(lru.get(&oid(3)), Some(&"c"));
        assert_eq!(lru.weight(), 8);
    }

    #[test]
    fn take_removes_and_put_back_makes_the_entry_newest() {
        let mut lru = OidLru::new(10);
        lru.put(oid(1), "a", 4);
        lru.put(oid(2), "b", 4);
        assert_eq!(lru.take(&oid(1)), Some("a"));
        assert_eq!(lru.take(&oid(1)), None);
        assert_eq!(lru.weight(), 4);
        lru.put(oid(1), "a", 4);
        // The stale order entry of the first `oid(1)` must not evict the re-inserted one.
        lru.put(oid(3), "c", 4);
        assert_eq!(lru.get(&oid(2)), None);
        assert_eq!(lru.get(&oid(1)), Some(&"a"));
        assert_eq!(lru.get(&oid(3)), Some(&"c"));
    }

    #[test]
    fn putting_an_id_again_replaces_its_value_and_weight() {
        let mut lru = OidLru::new(10);
        lru.put(oid(1), "a", 6);
        lru.put(oid(1), "a2", 2);
        assert_eq!(lru.weight(), 2);
        assert_eq!(lru.get(&oid(1)), Some(&"a2"));
        lru.put(oid(2), "b", 8);
        assert_eq!(lru.get(&oid(1)), Some(&"a2"));
        assert_eq!(lru.weight(), 10);
    }

    #[test]
    fn an_entry_heavier_than_the_cap_is_not_kept() {
        let mut lru = OidLru::new(10);
        lru.put(oid(1), "a", 4);
        lru.put(oid(2), "huge", 11);
        assert_eq!(lru.get(&oid(2)), None);
        assert_eq!(lru.get(&oid(1)), None);
        assert_eq!(lru.weight(), 0);
    }

    #[test]
    fn clear_empties_everything() {
        let mut lru = OidLru::new(10);
        lru.put(oid(1), "a", 4);
        lru.clear();
        assert_eq!(lru.get(&oid(1)), None);
        assert_eq!(lru.weight(), 0);
        lru.put(oid(1), "a", 4);
        assert_eq!(lru.get(&oid(1)), Some(&"a"));
    }

    #[test]
    fn the_order_queue_stays_bounded_under_take_and_put_churn() {
        let mut lru = OidLru::new(1_000);
        for round in 0..10_000u32 {
            let id = oid((round % 3) as u8);
            let _ = lru.take(&id);
            lru.put(id, round, 1);
        }
        assert!(lru.order.len() <= 4 * lru.map.len() + 65);
        assert_eq!(lru.weight(), 3);
    }
}
