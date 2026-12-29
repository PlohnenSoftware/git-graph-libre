---
summary: >-
  In progress as of `2026-10-20`: slices 16.1–16.9 shipped in `v1.8.0`, Author
  Date and the status indicator in `1.8.1`, type changes and numstat parity in
  `1.9.0`; topo seeding, encoding and the `/changes/` remote-ref case
  integrated as engine `1.0.32` (`2026-11-08`, unreleased); the upstream gix
  PR open. Since then engine `1.0.33` (1.12.0), `1.0.34` (1.12.2) and `2.0.0`
  (1.12.3, `2026-12-16`, leaner runtime and caches, parallel line counts,
  renumbered apart from upstream); `2.0.1` (1.12.4, `2026-12-23`, gix
  `1535906`). Wires the `engine/` Rust addon into the hot reads
  with CLI fallback; goal and speed numbers.
---

# Phase 16: Rust Engine Backend

**Status: in progress (`2026-10-20`) — slices 16.1–16.9 all done and shipped
in `v1.8.0`; `1.8.1` serves Author Date from the engine and adds the status
indicator popup; the upstream review's candidates 1–4 and 8 landed the same
day, as did signatures leaving the graph load, the Hidden menu's one-off
CLI reload and engine-failure telemetry. `1.9.0` shipped type changes,
numstat parity, the gix `0a49d46` upgrade, staged-file export and diff-read
route logging. On `2026-11-08` the Engine upstream integration (History
work) brought topo seeding with the topo decline lifted, encoding-aware
commit text, the `/changes/` remote-ref fix, bounded reads, gitlink content
and ref-error reporting to `main` as engine `1.0.32`, unreleased. The
upstream gix PR posting (D30) remains open.** Later releases carried engine
`1.0.33` (1.12.0: `ggl-blame`, the bounded pack cache), `1.0.34` (1.12.2:
the `2026-11-28` upstream candidates, hidden branches) and `2.0.0` (1.12.3,
`2026-12-16`: the `2026-12-16` upstream takes and parallel line counts,
numbered `2.0.0` to read apart from upstream's `1.0.x`; see "Upstream engine
review, first pass"). Release 1.12.4 (`2026-12-23`) carries `2.0.1` on
gix `1535906`. Engine `2.0.5` (`2026-12-29`, unreleased) also serves graphs that
include reflog or unreachable commits, until then a permanent non-goal. The
engine's source and its
52-commit history live on `rusty` under `engine/`; see "Evaluating the Rust
engine of `vscode-git-graph-rs`" for what it is, what was excluded, and why it
was not adopted wholesale. The extension reads it for the hot reads and falls
back to the CLI where the engine declines. This phase is the wiring, cut so
that every slice leaves a shippable extension and can be abandoned without
unwinding the ones before it.

Goal: serve the hot repository reads in process from the engine where it is
available *and* correct to do so, and from the `git` CLI everywhere else, with
no user-visible change except speed. Their measured numbers on a
10,000-commit repository are a `4.5×` view load and one to two orders of
magnitude on single-object reads, because a `git` spawn costs ~40–70 ms on
Windows before it does any work.
