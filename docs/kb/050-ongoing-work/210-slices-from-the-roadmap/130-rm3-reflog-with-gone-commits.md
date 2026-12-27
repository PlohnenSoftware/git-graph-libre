---
summary: >-
  RM3, medium: one commit in a reflog that Git has cleaned up already sends
  every page of that reflog to the Git CLI. The engine then skips such an
  entry, as Git does, and reads less to check the others.
---

# RM3 — A reflog with commits that are gone

Status: claimed by Claude Sonnet 5.6 on 2026-12-27 21:22

Needs: —

Branch: `perf/engine-reflog`

Pull request title: `perf(engine): read a reflog although some of its commits are gone`

Read first: Engine gaps (`030-implementation-roadmap/010-phase-16-rust-engine-backend/30
0-engine-gaps-recent-features-and-architecture.md`), section 1

## Touch

- `engine/native/core/src/reflog.rs`: `visible_entries`, `has_replace_refs` and its caller
- `engine/native/core/tests/`, `tests/backend/engine/`; `CHANGELOG.md`

## Chosen

- **A missing commit is skipped**, and the entries after it keep their numbers (`HEAD@{5}` stays
  `HEAD@{5}`). First check what Git really does, with real repositories: `git log -g` with a missing
  commit at the start, in the middle and at the end, for `HEAD` and for a branch, with and without a
  commit-graph file. Copy that exactly. In every case where Git fails or stops, the engine still
  steps aside.
- **Checking reads the header only** (`find_header`), not the whole commit.
- **Only entries up to the end of the page are checked**, if the answer stays the same. If the
  answer needs a total count, say so in the report and leave it.
- **Replace refs**: gitoxide knows them. Take the check out only if a parity test with
  `git replace` shows the same rows as Git. If it doesn't, the check stays.

Everything else that makes the engine step aside today stays.

## Measure and report

A reflog of 20,000 entries: the first page before and after, with the engine and with Git.

## The engine's version

Leave `2.0.3` as it is. It isn't released yet, so it may still change.

## Report

Not started. The implementer fills in the report template from the slice protocol.
