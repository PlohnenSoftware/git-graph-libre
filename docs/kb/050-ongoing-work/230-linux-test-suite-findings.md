---
summary: >-
  Record (`2026-12-28`): the first test run on a Linux machine with Git 2.98.0
  and glibc 2.44. Git 2.98 changed three behaviors that the code or the tests
  relied on: blame applies `.git-blame-ignore-revs` on its own (a product bug in
  the Blame tab, fixed), `fsck --connectivity-only` no longer reads a stale
  commit-graph, and a size change that a clean filter hides is no longer
  "modified". One test never made its hook executable, and glibc 2.44's `pow`
  gives another weight table. Holds how to run the tests there and what is
  still open.
---

# Linux test-suite findings (`2026-12-28`)

CachyOS, x86_64, 4 threads, Git `2.98.0`, glibc `2.44`, Node `26.15.1`, rustc
`1.98.1`. Before the fixes, on `16fc058f`, three TypeScript tests and two Rust
tests failed.

| Test | Cause | Fix |
| --- | --- | --- |
| `blameData`, ignore file toggle | Git 2.98 applies `.git-blame-ignore-revs` by default, so "off" changed nothing | Product: `skipRootIgnoreRevsFile` passes `--no-ignore-revs-file` and names the other configured files again |
| `syncBranch`, refusing `pre-push` hook | The hook was never made executable | Test |
| `loadCommits`, stale commit-graph | With `--connectivity-only`, fsck no longer fails on it | Test: the precondition runs a full fsck, and the product's `core.commitGraph=false` is now asserted |
| `worktree_status`, clean filter | Git 2.98 asks the filter before it calls a file of another size modified | Test: expects what each Git version prints |
| `weight_tables_match_v8` | glibc 2.44's `pow` differs in the last bits; Node on the same machine gives the same table as Rust | Test: accepts both of V8's Linux results |

The engine blames a revision without any ignore list, so it now hands a
repository that has `.git-blame-ignore-revs` in its working tree to Git, unless
the request leaves the list out.

## Running the tests there

- Run Vitest and `cargo test` with a `HOME` of their own. Some tests' Git calls
  read `~/.gitconfig` even when `GIT_CONFIG_GLOBAL` is set, and a user's
  `gpg.format` or `user.email` then fails the signing and linked-worktree tests.

## Still open

- **Bare repositories with Git 2.98.** Git applies `HEAD:.git-blame-ignore-revs`
  there. The Blame tab offers no toggle for it, and the engine blames without it,
  so the two backends can differ.
- `commitDetailsFileIcons`, "renders a 1,000-file commit…", can pass 5 s when
  the whole webview project runs. It takes about 3.7 s alone.
- Some tests' Git calls ignore `GIT_CONFIG_GLOBAL` (above).
