---
summary: >-
  Memorandum (`2027-01-02`) on the YouTube Short "Git 3.0 Is Coming."
  (`UkWIGK4GlwM`, MyCareerFeed, `2026-12-31`): transcript summary of the five
  recommended Git setup lines (`safe.bareRepository=explicit`,
  `push.autoSetupRemote=true`, `merge.conflictStyle=zdiff3`,
  `rerere.enabled=true`, parallel `git worktree add ../agent-1`) and Git 3.0's
  planned SHA-256 default (plus its companion `reftable` default), audited
  against Git Graph Libre's extension, Rust engine, and `ggl` agent tools, with
  concrete accommodation steps.
---

# Git 3.0 defaults and modern setup (`2027-01-02`)

Notes from [Git 3.0 Is Coming.](https://youtube.com/shorts/UkWIGK4GlwM)
(`MyCareerFeed`, published `2026-12-31`, 69 s; audio and metadata fetched via
`yt-dlp`), audited against Git Graph Libre's extension host, Rust engine, and
`ggl` agent tools on `2027-01-02` to record what already works, what breaks,
and how to accommodate each item.

## Source summary

The video highlights Git 3.0's planned default changes (citing LWN's April 2027
target while noting Git's own docs still list no fixed release date) and
recommends five setup commands today plus caution on SHA-256:

1. `git config --global safe.bareRepository explicit` — stops Git from
   implicitly operating inside a bare repository embedded inside another
   working tree (closing the cloned-repo bare-repository trap, tested on
   Windows Git 2.53 where `git status` in a planted folder executed repository
   config). Git 3.0 plans to make `explicit` the default.
2. `git config --global push.autoSetupRemote true` — automatically sets the
   upstream on the first push of a new branch instead of failing with "no
   upstream branch".
3. `git config --global merge.conflictStyle zdiff3` — includes the common
   ancestor (base) block in conflict markers so the user sees what changed on
   each side.
4. `git config --global rerere.enabled true` — records conflict resolutions and
   reapplies them when the same conflict recurs, still stopping for review.
5. `git worktree add ../agent-1 -b fix-login` — gives each AI coding agent its
   own worktree folder and branch so parallel agents do not overwrite each
   other's files.
6. **SHA-256 default in Git 3.0** — new repositories switch to SHA-256 while
   existing repositories keep working; GitHub opened SHA-256 repositories in
   public preview on `2026-12-03` and does not allow converting a repository
   after creation (video advises not rushing).

## Codebase audit and accommodation plan

### 1. `safe.bareRepository = explicit` (high priority — real breakage today)

**Verified behavior** (tested `2027-01-02` with real Git and inspected in
gitoxide `fed0e3ff`):

- `git -C <bare>` without `--git-dir` fails with exit `128`:
  `fatal: cannot use bare repository '<path>' (safe.bareRepository is 'explicit')`.
- `git --git-dir=<bare> ...` exits `0`.
- `git -C <linked-worktree-of-bare> rev-parse --show-toplevel` exits `0`
  (linked worktrees have a `.git` file pointing into `<bare>/worktrees/<id>`).
- `git -C <outer/planted-bare> rev-parse --show-toplevel` exits `128` with the
  same `safe.bareRepository is 'explicit'` message.
- Gitoxide `fed0e3ff` already enforces `safe.bareRepository = explicit` during
  upward discovery (`gix/src/open/repository.rs`:
  `"Cannot use bare repository '{}' with safe.bareRepository=explicit"`).

**Where Git Graph Libre is affected today:**

- **`src/backend/utils/repositoryProbe.ts` (`explainRevParseFailure`):**
  `"cannot use bare repository"` matches neither `isGitTrustError` nor
  `isGitNotRepositoryError`. Probing a planted bare folder inside a workspace
  (or opening a bare repository directly) falls through to `state: "error"`.
  In the Rust engine, `open_error()` in `engine/native/core/src/repository.rs`
  maps gitoxide's bare-repository refusal to `Error::unsupported` rather than
  `NotARepository`, so `engineProbe` also returns `repository: null`.
- **`src/agent/repo.ts` (`resolveRepo`):** runs `git -C <folder> rev-parse ...`
  without `--git-dir`. Under `safe.bareRepository = explicit`, every `ggl` CLI
  and MCP call targeting a bare repository fails outright even when the caller
  explicitly passed `--repo <bare-path>`.
- **Bare-clone + worktrees layout (`W33`, `src/extension/repoLayout.ts`):**
  linked worktrees themselves keep working, and `resolveGitDirs()` reads the
  file system directly, so grouping by common dir survives — but any direct
  Git invocation with `cwd = <bare>` (without `--git-dir`) will fail.

**How to accommodate:**

- **Keep workspace scanning strict.** During automatic repository discovery
  (`PF2`, `inspectRepository`), never bypass `safe.bareRepository = explicit`.
  Teach `repositoryProbe.ts` to recognize `"cannot use bare repository"` so a
  planted bare folder inside a working tree is cleanly ignored / refused rather
  than surfacing as a generic discovery error.
- **Pass explicit `--git-dir` only for intentional bare targets.** When a user
  explicitly selects a bare repository (for example `ggl --repo <bare>` in
  `src/agent/repo.ts` after checking `resolveGitDirs` / bare layout, or a bare
  common dir known from an already-trusted linked worktree), invoke Git with
  `--git-dir=<bare>` and open the Rust engine via `Repo::open` (explicit path)
  rather than upward `Repo::discover`.
- **Test matrix.** Add tests running under a temporary `GIT_CONFIG_GLOBAL` with
  `safe.bareRepository = explicit` covering: (a) a planted bare folder inside a
  worktree (must be refused), (b) a linked worktree of a bare repository (must
  succeed), and (c) an explicitly targeted bare repository in `ggl` and the
  extension.

### 2. `push.autoSetupRemote = true` (medium priority — subtle UX and `check push` mismatch)

**Where Git Graph Libre is affected today:**

- **`src/backend/actions/branchRemote.ts` (`pushBranch`):** runs
  `git push <remote> <branch>` when `input.setUpstream` is `false`. With
  `push.autoSetupRemote = true`, Git still sets upstream on a branch that had
  none, silently overriding an unchecked **Set upstream** checkbox in the Push
  Branch dialog.
- **`src/agent/policyCheck.ts` (`configuredDestination`):** inspects
  `push.default` (`simple`, `current`, `upstream`) and warns when an existing
  upstream name differs, but never reads `push.autoSetupRemote`. With
  `push.default = simple` and `push.autoSetupRemote = true`, a plain `git push`
  on a branch with no upstream now succeeds and pushes to `<remote>/<branch>`
  instead of failing; `ggl check push` should account for that config when
  reporting push behavior and cautions.
- **`src/backend/actions/syncBranch.ts` (`OI2`):** already requires an existing
  upstream (`readSyncUpstream`), so `push.autoSetupRemote` causes no conflict
  there.

**How to accommodate:**

- In `pushBranch`, respect the explicit checkbox state: when `setUpstream` is
  `false`, pass `-c push.autoSetupRemote=false` (so unchecking **Set upstream**
  genuinely avoids setting upstream), and consider pre-checking **Set
  upstream** in the Push Branch dialog when `push.autoSetupRemote = true` and
  the branch has no upstream (extending `W25`'s dialog defaults).
- In `src/agent/policyCheck.ts`, read `push.autoSetupRemote` and reflect it in
  `check push` diagnostics and tests.

### 3. `merge.conflictStyle = zdiff3` (low priority — already compatible)

**Where Git Graph Libre stands today:**

- Codebase audit confirmed zero parsers for conflict markers (`<<<<<<<`,
  `|||||||`, `=======`, `>>>>>>>`) anywhere in `src/`.
- `src/agent/commands/conflictPacket.ts` reads Git index stages 1, 2, and 3
  directly (`base`, `current`, `incoming`), so it is completely independent of
  `merge.conflictStyle`.
- Conflict prediction (`git merge-tree --write-tree` in `rebasePrediction.ts`,
  `branchSyncState.ts`, `src/agent/commands/conflicts.ts`) parses structured
  conflict info records, not conflict markers.

**How to accommodate:**

- Keep the invariant of reading index stages rather than parsing working-tree
  conflict markers.
- Add a focused regression test with `merge.conflictStyle = zdiff3` for
  `conflict-packet` and conflict prediction so future changes cannot break it.

### 4. `rerere.enabled = true` (medium priority — prediction vs execution and conflict UI)

**Where Git Graph Libre stands today:**

- `src/backend/actions/multiMerge.ts` (`runConflictMerge`) already handles a
  recorded `rerere` resolution allowing a predicted-conflict merge to complete
  cleanly.
- **Prediction divergence:** `git merge-tree --write-tree` (used by Rebase
  dialog prediction `OI5`, interactive rebase `F2-08`, `ggl conflicts`, and
  `ggl handoff`) does not consult `.git/rr-cache`. A predicted conflict can
  therefore auto-resolve during the actual rebase/merge via `rerere`.
- **Conflict state with `rerere` / `rerere.autoUpdate = true`:**
  - With `rerere.enabled = true` alone, Git removes conflict markers from the
    working-tree file while leaving stages 1/2/3 unmerged in the index so the
    user can review and stage it.
  - With `rerere.autoUpdate = true`, Git also stages the resolved file, which
    can leave an active `MERGE_HEAD`/`REBASE_HEAD` with zero unmerged index
    entries.

**How to accommodate:**

- Verify `src/agent/commands/conflictPacket.ts` and the in-progress rebase
  banner (`F2-03`) when `rerere.enabled = true` and `rerere.autoUpdate = true`
  (especially the zero-unmerged-files stopped state).
- Note in `ggl conflicts` / `handoff` `limits` (and prediction tooltips when
  relevant) that `merge-tree` prediction does not apply recorded `rerere`
  resolutions.
- Optionally add `-c rerere.enabled=false` to `HARDENED_OPTIONS` in
  `src/agent/git.ts` as defense-in-depth for read-only agent commands.

### 5. Parallel AI agent worktrees (`git worktree add ../agent-1 -b ...`)

**Where Git Graph Libre stands today:**

- Already a core strength: Phase 18 ("The Worktrees"), `WT1–WT3` (uncommitted
  changes of every worktree in the graph), `RM4` (relative worktree paths),
  `repository.worktreesOutsideWorkspace` (default `true`), `AT08`
  (`ggl overlap`), `AT16` (Worktree Board), and `AT17–AT20` (window channel,
  proposals, checkpoints).

**Remaining friction for sibling `../agent-1` folders:**

- **Window channel (`AT17`):** `propose-rebase`, `propose-commit`, and
  `checkpoint` require an open VS Code window that has that specific worktree
  open. An agent working in a sibling `../agent-1` folder outside the current
  VS Code workspace gets a refusal unless the user opens that folder or adds it
  to the workspace. Decide later whether the main worktree's window should ever
  relay proposals for sibling worktrees (needs careful UX/safety design so the
  user never confuses which worktree is targeted).
- **Live updates across sibling worktrees:** Worktree Board watches only the
  open folder; sibling `../agent-1` working-tree edits require Refresh until
  sibling watchers (or targeted polling) are added.

### 6. Git 3.0 default `SHA-256` — and companion default `reftable`

**SHA-256 (already accommodated; small test follow-up):**

- Rust engine `2.0.4+` (`RM1`) and `ggl-fsck` (`2.0.6`) support SHA-256
  natively, with parity tests in `sha256.rs`, `hiddenCommitsParity.test.ts`,
  and `engine/native/fsck/tests/`.
- Every full-hash regex audited across `src/` already accepts both 40-character
  SHA-1 and 64-character SHA-256 object IDs.
- **Follow-up:** add SHA-256 fixture coverage to `tests/agent/` (`brief`,
  `diff`, `lost`, `check`, `checkpoint`, `propose-commit`, `propose-rebase`)
  and spot-check 64-character full-hash display/copy surfaces in the webview.

**`reftable` (Git 3.0's other planned default — high priority ahead of April 2027):**

- Alongside SHA-256 and `safe.bareRepository = explicit`, Git 3.0 plans to make
  `reftable` the default ref storage format for newly initialized repositories.
- **Watcher bug found in audit (`src/repoFileWatcher.ts`):**
  `watchedCommonFiles` only watches `config`, `packed-refs`, `refs/stash`, and
  `refs/{heads,remotes,tags}/`. In a `reftable` repository, Git updates
  `reftable/tables.list` and `reftable/*.ref`, so live auto-refresh on commits,
  checkouts, branch creations, and fetches will not fire. **Fix:** add
  `reftable/tables.list` (or `reftable/`) to `watchedCommonFiles` /
  `watchedCommonRefPrefixes` in `src/repoFileWatcher.ts` with a unit test.
- **Rust engine decline (`engine/native/core/src/repository.rs`):**
  `uses_reftable(&git_dir)` currently declines every `reftable` repository to
  the Git CLI because gitoxide does not yet ship `reftable` read support. Once
  Git 3.0 ships, every newly initialized repository will silently drop off the
  Rust engine (and lose engine-only Statistics) until gitoxide adds `reftable`
  support and we lift the `uses_reftable` decline.

## Suggested implementation order

| Priority | Slice | Scope |
| :--- | :--- | :--- |
| **P0** | `reftable` file watcher fix | Watch `reftable/tables.list` in `src/repoFileWatcher.ts` + test (tiny, prevents silent missed refreshes). |
| **P0** | `safe.bareRepository = explicit` support | Classify bare refusal safely in `repositoryProbe.ts`; use explicit `--git-dir` for intentional bare targets in `src/agent/repo.ts` (and engine explicit open); keep discovery refusing planted nested bare repos; add real-Git tests. |
| **P1** | `push.autoSetupRemote` alignment | Honor unchecked **Set upstream** in `pushBranch`, align Push dialog default (`W25`), and read `push.autoSetupRemote` in `src/agent/policyCheck.ts`. |
| **P1** | `rerere` edge-case hardening | Verify `conflict-packet` & rebase banner under `rerere.enabled` / `rerere.autoUpdate`; note `merge-tree` caveat; optional `-c rerere.enabled=false` in `src/agent/git.ts`. |
| **P2** | `zdiff3` & agent SHA-256 test coverage | Regression tests for `merge.conflictStyle = zdiff3` and SHA-256 agent commands. |
| **P3** | Track gitoxide `reftable` support | Monitor upstream `gix-ref` reftable support ahead of Git 3.0 so the `uses_reftable` engine decline can be lifted before new repos default to it. |
