---
summary: >-
  Environment facts: Rust via `rustup` (`1.98.1`, conflicts with the distro
  `rust`; use `rustup default stable`), and flaky engine tests that stop with
  "unknown error occurred while reading the configuration files". The cause was
  a race on `GIT_CONFIG_GLOBAL`; fixed `2026-12-23`.
---

# Two environment facts recorded while doing this

- **A Rust toolchain is now installed**: `rustup` from `pacman` with a stable
  toolchain (`rustc`/`cargo` `1.98.1`) in `~/.rustup`. `rustup` and the distro
  `rust` package **conflict** on Arch — `rustup` declares
  `Conflicts With: rust cargo rustfmt` and owns `/usr/bin/cargo` as a shim —
  so `rustup default stable` is the only way to make the installed package
  functional, and it is also the one that keeps `rustup target add` for
  cross-compilation.
- **`tests/backend/utils` has a latent flaky test**, unrelated to any slice
  that happens to hit it. `queries.rs`'s
  `a_bare_repository_has_no_upstream_and_no_submodules` (in the engine
  repository, see the next section) fails intermittently under load with
  `git clone --bare` reporting `fatal: unknown error occurred while reading
  the configuration files`. Cause: the `TestRepo` harness sets
  `.env("HOME", …)` on every git call **except** that one `git clone`, which
  therefore reads the real `~/.gitconfig`. The same shape of bug is worth
  checking for in this repository's own fixtures.

  **Corrected and fixed `2026-12-23`.** Reading the real `~/.gitconfig` makes
  the test depend on the machine, but doesn't make `git` fail. A race does.
  Three test files (`config_and_blob.rs`, `queries.rs`, `untrusted.rs`) point
  `GIT_CONFIG_GLOBAL` at a file in their own temporary folder. The environment
  belongs to the whole process, so a `git` that another test starts at that
  moment takes the variable over, and stops with this message when the folder is
  deleted between its check and its read. It failed the engine check on GitHub
  for the first release commit of 1.12.4, in `untrusted.rs` and on a plain
  `git init`. `TestRepo` and the clone in `queries.rs` now start `git` through
  `fixture_git()` in `engine/native/core/tests/common/mod.rs`, which drops the
  variable. The other test files never set it.
