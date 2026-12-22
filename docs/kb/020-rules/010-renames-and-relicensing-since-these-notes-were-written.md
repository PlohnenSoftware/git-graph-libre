---
summary: >-
  Reading note: the project was renamed from the MIT fork `neo-git-graph` to
  Git Graph Libre; `neo-git-graph.*` IDs are now `git-graph-libre.*`, AGPL
  from 1.0.0, Sonar key `git-graph-libre`; since `2026-11-28` the engine
  crates are `ggl-*` and the addon is `git-graph-libre.node`; since
  `2026-12-16` the engine is numbered from `2.0.0`, apart from upstream's
  `1.0.x`; old notes are kept as written.
always_read: true
---

# Renames and relicensing since these notes were written

Most of this document, and all of the dated slice notes below, were written
while the project was still the MIT fork `neo-git-graph`. Those notes are kept
as a historical record and are deliberately not rewritten. When reading them,
apply these facts:

- The project is **Git Graph Libre** (`PlohnenSoftware.git-graph-libre`).
- Every setting and command ID moved from the `neo-git-graph.*` prefix to
  `git-graph-libre.*`. Any `neo-git-graph.<id>` named below is dead; check
  `package.json` for the live ID.
- From version 1.0.0 the project as a whole is `AGPL-3.0-or-later`, not MIT.
- The SonarQube project key is `git-graph-libre`, not `neo-git-graph`.
- The local SonarQube setup recorded below belonged to an earlier machine and
  no longer exists; see the SonarQube bullets under Current Architecture.
- Since `2026-11-28` the engine's Rust crates are named `ggl-*`:
  `git-graph-core` is `ggl-core`, `git-graph-node` is `ggl-node` and
  `git-graph-diff` is `ggl-diff` (Rust paths `ggl_core`, `ggl_node`,
  `ggl_diff`); `ggl-blame` was named that way from the start. The compiled
  addon `engine/native/<platform>/git-graph.node` is now
  `git-graph-libre.node` (napi `binaryName` `git-graph-libre`, the
  `ENGINE_BINARY_NAME` constant). Notes written before that date keep the
  old names.
- Since `2026-12-16` (release 1.12.3) the engine's version is `2.0.0`,
  after `1.0.34`. The major number is a lineage marker, not an API break: the
  Node-API surface did not change. Until then Git Graph Libre's engine and
  upstream `vscode-git-graph-rs`'s engine both counted `1.0.x` (upstream
  was at `1.0.33` while ours was at `1.0.34`), so a bare "engine `1.0.33`"
  could mean either. A `1.0.x` number in these notes is ours unless the note
  says it is upstream's; from `2.0.0` on, a `1.0.x` engine is upstream's.
  When to bump: since `2026-12-22` every change to the binary takes a new
  version (One version, one binary).
