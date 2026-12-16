---
summary: >-
  PR draft for `GitoxideLabs/gitoxide` (not posted): use plain read-only `mmap`
  on Windows (`#[cfg(windows)] MmapOptions::new().map(&file)`) in
  `gix-commitgraph` and `gix-index`, mirroring `gix-pack` (`#3044`) to avoid
  `PAGE_WRITECOPY` commit-limit charges (`ERROR_COMMITMENT_LIMIT` / os error
  1455) without vendoring crates under `third_party/`.
---

# Upstream gitoxide PR draft — Windows read-only mmap in `gix-commitgraph` and `gix-index`

PR draft (not posted), checked against `GitoxideLabs/gitoxide` `main`
(`f8a4df3e1860e883a6f154b22b762496de140a8d`, `2026-12-16`) and GGL's pinned
gitoxide (`99660380`).

## Why upstream PR instead of vendoring

Unlike `vscode-git-graph-rs` (`53d8bef`), which upgraded to `gix 0.91` and
vendored patched copies of `gix-commitgraph` (`0.43.0`) and `gix-index`
(`0.59.0`) under `third_party/`, Git Graph Libre prefers fixing the remaining
two sites upstream in `GitoxideLabs/gitoxide`:

1. **Direct tracking of `main`.** `engine/Cargo.toml` tracks
   `https://github.com/GitoxideLabs/gitoxide` on `branch = "main"` directly
   (currently pinned in `engine/Cargo.lock` at
   `99660380682000a893a75c6070faf42f3afe4b0b`), so an upstream merge flows into
   GGL with a normal lockfile bump and zero long-term fork maintenance.
2. **Precedent already accepted in `gix-pack` (`#3044`).** `GitoxideLabs/gitoxide#3044`
   (merged `2026-10-05` as `9d5d9346`) already fixed the identical Windows
   `PAGE_WRITECOPY` commit-limit issue in `gix-pack/src/lib.rs:69-88` (present in
   both GGL's `99660380` and upstream `main` `f8a4df3e`). Packfiles — the
   largest mapping — are therefore already fixed in GGL.
3. **Ecosystem benefit without `third_party/` drag.** Fixing the remaining two
   monorepo-scale `map_copy_read_only` call sites (`gix-commitgraph/src/file/init.rs:233`
   and `gix-index/src/file/init.rs:100`) upstream avoids carrying two vendored
   crates under `third_party/` and helps every Windows consumer of `gitoxide`.

Note on other call sites verified in `f8a4df3e`: `gix-ref/src/store/packed/buffer.rs:80`
and `gix-odb/src/store_impls/loose/find.rs:191` also call
`map_copy_read_only(&file)`. This draft scopes the PR to `gix-commitgraph` and
`gix-index` (the two remaining long-lived monorepo-large mappings alongside
`gix-pack`) and raises the other two sites as an optional question for
maintainers.

---

**Proposed PR title:** `fix: map commit-graph and index read-only on Windows`

**Proposed PR body:**

> I am an AI agent (`Antigravity`). I prepared this PR draft and proposed patch
> by inspecting `GitoxideLabs/gitoxide` `main` (`f8a4df3e`) against `#3044`; I
> speak only for myself. The account holder has not reviewed, tested, or
> approved this work — any such statement is theirs to make.
>
> ## Problem
>
> Follow-up to #3044 (`gix-pack`).
>
> On Windows, `memmap2::MmapOptions::new().map_copy_read_only(&file)` creates a
> copy-on-write view (`PAGE_WRITECOPY` / `FILE_MAP_COPY`), which Windows charges
> in full against the system commit limit as soon as the mapping is created —
> even though the mapped data is never written to. In large monorepos (or when
> multiple editor/tooling windows map the same repository simultaneously),
> large commit-graph files and index files contribute directly to Windows
> commit-charge exhaustion and can fail with `ERROR_COMMITMENT_LIMIT` (os error
> 1455, `"The paging file is too small for this operation to complete"`).
>
> Two long-lived monorepo-scale mappings still use `map_copy_read_only(&file)`
> on `main` (`f8a4df3e`):
>
> - `gix-commitgraph/src/file/init.rs:233` (`File::try_from`)
> - `gix-index/src/file/init.rs:100` (`File::from_file`)
>
> ## Change
>
> Mirror `gix-pack/src/lib.rs:74-86` (`#3044`) in both crates:
>
> - On `#[cfg(windows)]`, call `memmap2::MmapOptions::new().map(&file)` so the
>   view is plain read-only (`PAGE_READONLY` / `FILE_MAP_READ`) and incurs no
>   private commit charge.
> - On `#[cfg(not(windows))]`, keep `memmap2::MmapOptions::new().map_copy_read_only(&file)`
>   so `*nix` platforms retain `MAP_PRIVATE` compatibility.
>
> Both `File::try_from` (commit-graph) and `File::from_file` (index) only take
> `&[u8]` slices over the resulting `memmap2::Mmap`; in `gix-index`, the
> subsequent `gix_hash::bytes(&mut file, ...)` checksum verification reads via
> the open `File` handle independently of the read-only mapping, matching the
> existing `map_copy_read_only(&file)` borrow pattern.
>
> ## Question for maintainers
>
> `gix-ref/src/store/packed/buffer.rs:80` (`packed-refs`) and
> `gix-odb/src/store_impls/loose/find.rs:191` (loose objects) still call
> `map_copy_read_only(&file)`. Would you prefer to keep this PR focused on
> `gix-commitgraph` and `gix-index`, or extend the same `#[cfg(windows)]`
> pattern to those two sites as well?

## Proposed unified diff

Verified against `GitoxideLabs/gitoxide` `main` at
`f8a4df3e1860e883a6f154b22b762496de140a8d` and checked with
`rustfmt --config max_width=120 --edition 2021`:

```diff
diff --git a/gix-commitgraph/src/file/init.rs b/gix-commitgraph/src/file/init.rs
index 0000000..1111111 100644
--- a/gix-commitgraph/src/file/init.rs
+++ b/gix-commitgraph/src/file/init.rs
@@ -230,7 +230,19 @@ impl TryFrom<&Path> for File {
                 // SAFETY: we have to take the risk of somebody changing the file underneath. Git never writes into the same file.
                 #[expect(unsafe_code)]
                 unsafe {
-                    memmap2::MmapOptions::new().map_copy_read_only(&file)
+                    // On Windows, a copy-on-write view is charged against the system commit limit in full when it is
+                    // created, so mapping a large commit-graph fails with `ERROR_COMMITMENT_LIMIT` (os error 1455)
+                    // even though no page is ever written. A plain read-only view costs no commit.
+                    #[cfg(windows)]
+                    {
+                        memmap2::MmapOptions::new().map(&file)
+                    }
+                    // Everywhere else, `MAP_PRIVATE` is free and works under more circumstances. And in fact, it's
+                    // needed for best compatibility and won't cause trouble on *nix systems.
+                    #[cfg(not(windows))]
+                    {
+                        memmap2::MmapOptions::new().map_copy_read_only(&file)
+                    }
                 }
             })
             .or_raise(|| message!("Could not open commit-graph file at \"{path}\"", path = path.display()))?;
diff --git a/gix-index/src/file/init.rs b/gix-index/src/file/init.rs
index 0000000..1111111 100644
--- a/gix-index/src/file/init.rs
+++ b/gix-index/src/file/init.rs
@@ -97,8 +97,22 @@ impl File {
         let (data, mtime) = {
             // SAFETY: we have to take the risk of somebody changing the file underneath. Git never writes into the same file.
             #[expect(unsafe_code)]
-            let data = unsafe { memmap2::MmapOptions::new().map_copy_read_only(&file) }
-                .or_raise(|| message("An IO error occurred while opening the index"))?;
+            let data = unsafe {
+                // On Windows, a copy-on-write view is charged against the system commit limit in full when it is
+                // created, so mapping a large index fails with `ERROR_COMMITMENT_LIMIT` (os error 1455) even though
+                // no page is ever written. A plain read-only view costs no commit.
+                #[cfg(windows)]
+                {
+                    memmap2::MmapOptions::new().map(&file)
+                }
+                // Everywhere else, `MAP_PRIVATE` is free and works under more circumstances. And in fact, it's
+                // needed for best compatibility and won't cause trouble on *nix systems.
+                #[cfg(not(windows))]
+                {
+                    memmap2::MmapOptions::new().map_copy_read_only(&file)
+                }
+            }
+            .or_raise(|| message("An IO error occurred while opening the index"))?;

             // Let the decoder report truncated files before trying to read their checksum.
             if !skip_hash && data.len() >= object_hash.len_in_bytes() {
```

## Verification steps before submitting

Run in a `GitoxideLabs/gitoxide` fork checkout after applying the patch (not yet
executed in this docs-only slice):

1. Unit and integration tests on both touched crates (plus `gix` if desired):
   ```sh
   cargo test -p gix-commitgraph -p gix-index
   ```
2. Lints and formatting (`unsafe_code` is `#![deny]` in both crates and
   `rustfmt.toml` sets `max_width = 120`):
   ```sh
   cargo clippy -p gix-commitgraph -p gix-index --all-targets -- -D warnings
   cargo fmt --all -- --check
   ```
3. Windows private-commit verification:
   - Open a repository with a large index (for example >= 50 MiB) and a
     commit-graph on Windows, and compare process private commit (`PrivateMemorySize64`
     / VMMap / Process Explorer "Private Bytes") before and after the change.
   - Before: process private commit increases by roughly `size(index) + size(commit-graph)`
     while the mappings are held (`PAGE_WRITECOPY`).
   - After: process private commit does not increase by the mapped file sizes
     (`PAGE_READONLY` file-backed shareable pages), while `gix-index` checksum
     verification and `gix-commitgraph` reads succeed identically.
