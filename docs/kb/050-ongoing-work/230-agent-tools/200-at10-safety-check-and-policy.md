---
summary: >-
  AT10, medium (ideas 9 and 11): advice before a commit, push, reset or rebase,
  with a policy file that binds our tools only and can't change unnoticed.
---

# AT10 — Safety check and policy

Status: done — awaiting integration

Needs: AT09

Branch: `agent/AT10`

Pull request title: `feat(agents): check risky Git steps against a safety policy`

## Touch

- new: `src/agent/policy.ts`, `src/agent/commands/{check,policy}.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/check.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`.ggl-policy.json` at the top level: protected branches, forbidden force
operations, dirty-tree rules; a strict schema that only restricts. The person
accepts its hash with `ggl policy accept` (terminal confirmation, stored beside
the trust list). A changed or removed file keeps the accepted rules and says so.
`check` answers with reasons and warns when staged lines differ from the disk.
It never says "safe", only "no reason found". Making AT18 to AT20 obey the
policy belongs to those slices.

## Acceptance

Each rule and each tamper case is tested; a broken file refuses, not allows.

## Report

- **Agent / date:** Claude Sonnet 5.6 (claim and first version, interrupted),
  Claude Opus 5.6 (review, fixes, docs), Muse Code Wonder-Full (second review,
  fixes), 2026-12-28 and 2026-12-29.
- **Branch and commits:** `agent/AT10` — `f4399473 G` claim, `7d359348 G` first
  version (committed unverified), `6542d843 G`, `f852dc6a G`, `41deaca3 G`,
  `c281faa8 G` and `4d42613c G` fixes with tests, `8a85903f G` docs, `90091c0c G`
  report. After the review: `7cfa4419 G`, `c385d34e G`, `d5f2cbed G` and
  `4031ae3b G`, report `9997ab23 G`. After the second review: `d347c9d5 G`,
  `fa4f85d2 G`, `cc635271 G`, `02a1840c G` and `8744ab32 G`, then this report.
  `7877c63b G` is an empty `amend!` commit for the integrator's `--autosquash`.
- **Pull request:** none; an `agents` target is integrated directly.
- **Changelog and docs:** `[Unreleased]` entry; README, "Command line for coding
  agents", new "Safety policy" and the MCP tool list; the contract page names the
  accepted policies among the files `ggl` writes.
- **Files changed:** new `src/agent/policy.ts` (file, schema, what was accepted,
  patterns), `policyCheck.ts` (`checkStep`), `workTree.ts`, `commands/check.ts`,
  `commands/policy.ts`, `tests/backend/agent/check.test.ts`; changed
  `commands/index.ts`, `trust.ts`, `targetCheck.ts`, `fixture.ts`, `cli.test.ts`,
  `mcp.test.ts` (15 tools).
- **What `check` answers:** `refused`, `reasons found`, `not known` or `no reason
  found`, and `policyAllows`. Reasons are `forbidden` (policy), `caution` (fact)
  or `unknown`; an unknown that a rule depends on refuses.
- **For AT18 to AT20:** call `checkStep` before a write and go on only when
  `policyAllows` is true; an error is a refusal. It uses synchronous file reads.

### Wrong answers in the first version

Each has a test that fails on `7d359348` (15 of the 93 tests of that time do). The
first two groups were first tried by hand with real Git.

- **Policy allowed it:** a commit on a protected branch that someone checked out
  in the middle of a rebase; a plain `git rebase` that leaves out commits the
  upstream's reflog once held.
- **No reason found although work is lost:** `reset --merge` with staged work;
  `reset --keep` with a staged version unlike the disk; a hard reset over an
  untracked folder where the target has a file, or the reverse; ignored files
  overwritten by `reset --hard`, `--merge`, `--keep` and a rebase; a staged
  version hidden by assume-unchanged; staged files that `reset --keep` deletes
  where HEAD or the target has a file in place of their folder.
- **Not mentioned:** conflicts without a stopped operation (`stash pop`), replace
  refs in a rebase, a push in the middle of a rebase, `submodule.recurse` (answered
  as unknown; the review showed that a hard reset then loses changes in a
  submodule).
- **A URL as push remote** matched no rule for `origin/main`, and its password was
  printed in `limits`.

### What the review found

An independent review of `90091c0c` found these. 20 of the now 110 tests fail on
its sources, and with each of 24 parts of the fixes taken out one at a time, a
test failed.

- **Policy allowed it:** a push of a local symbolic ref (`master` that stands for
  `main`), which Git carries out on `main`; a commit or reset of `main` with a
  protected `trunk` that stands for it. Now every name of the moved branch counts.
- **No reason found although work is lost:** a file or folder at the path of a
  submodule, in either direction; an ignored file that one replayed commit of a
  rebase adds and a later one removes; a staged file that a sparse checkout keeps
  off the disk. File names that are not UTF-8 are now answered with `not known`.
- **Smaller ones, fixed:** remotes in the old files `.git/remotes` and
  `.git/branches` (`not known`); a second remote with one of the same addresses;
  a staged executable bit with `core.fileMode=false`; Git variables in the
  environment, which `check` ignores, are named in `limits`; a delete says when no
  other ref holds the commits; a damaged record is shown as one; the
  `requireCleanTree` answer names the submodules; Enter alone accepts no policy at
  the root of a drive.
- **Files with rules that never apply are refused:** `forbidOnProtected` without
  `protectedBranches`, and the patterns `remotes/…`, `HEAD` and `@`.
- **Found while checking the fixes:** a file in the place of a submodule that the
  index has, which `reset --merge` and `--keep` overwrite; an ignored file in the
  way of a conflicted one, which `reset --merge` overwrites.

### What the second review found

A second independent review of `9997ab23`, again with real Git. Each item has a
test; all 8 new tests fail on the sources of `9997ab23` (checked by running
them against those sources) and pass now.

- **Policy allowed it:** deleting `main` on a remote while a protected `trunk`
  stands for it here, also through a chain (`trunk` → `middle` → `main`, for
  `main` and for `middle`). A name given for a remote, or deleted there, now
  counts under its own name and every name that stands for it here, through as
  many symbolic refs as there are — never under what it stands for here, since
  that ref on the remote is a branch of its own. The symbolic refs are read
  from their loose files as well as from the listing, because the listing
  omits one whose branch has no commit and names only what it stands for in
  the end; a protected stand-in of a branch with no commit yet counts too.
- **Policy allowed it:** a remote set up in `.git/remotes` or `.git/branches`
  with a named `--to`: the old file was never consulted and `origin/main` was
  held against `main` alone. Such a remote is now always "not known", named
  with `--remote` too.
- **Policy allowed it:** one address under another spelling — a relative path
  that steps forth and back, a `file:` address, the other slash or case of a
  folder on Windows, and `git@server:org/repo` beside `ssh://git@server/org/repo`.
  Addresses are read in one spelling before they are compared.
- **Policy allowed it:** a branch name that is not UTF-8 reads back with a
  replacement character and matched nothing. It is now "not known", which a
  protected-branches rule turns into a refusal.
- **No reason found although work is lost:** `reset --merge` and `--keep` over
  a file that stands where the folder of a merely changed file belongs, two
  levels deep (`x/b` for `x/b/c/d`), untracked or ignored. Changed files are
  now looked at on disk like missing ones.
- **Smaller ones, fixed:** naming the branch and the remote of a push names
  what goes where, whatever `push.default` says (it refused before); a push
  `--to` a name that stands for a protected branch here is no longer judged
  under that branch, since Git keeps it apart on the remote.
- **Not fixed:** `requireCleanTree` still can't be met with a checked-out
  submodule (documented behavior, below).

### Checks

- **Acceptance:** met. Every rule, every tamper case (loosened, removed, other
  branch, unaccepted, broken file, damaged record, linked worktree, bare) and 29
  broken files are tested; a broken file refuses.
- **The review's scripts,** run on the fixed code (Linux, Git 2.98.0): every loss
  and every wrong `policyAllows` they show is now named, refused or `not known`,
  apart from a push that Git variables in the environment redirect (only
  `limits` names them).
- **Generated repositories,** compared with what Git then did (scripts outside the
  repository, Linux, Git 2.98.0, code of `4031ae3b`):
  - The review's script, with submodules, other versions of them and sparse
    checkouts: 2,650 resets and rebases in 530 work trees. Every loss was named,
    apart from two steps that ended in an error, which counts as a refusal. The
    machine was overloaded then; the same seed later ran 255 steps without one.
  - The review's histories: 1,474 steps in 134 repositories, about half of them
    rich in symbolic refs. No step was allowed that moved a protected branch
    against its rule.
  - My own, from before the review: 2,248 resets and rebases in 300 work trees and
    1,200 pushes in 200 repositories, with nothing lost unnamed and nothing
    wrongly allowed. They had found none of the above, because they made no
    submodules, sparse checkouts or commits that are undone within a rebase.
- **Linux,** Git 2.98.0, `tests/backend/agent` and `agentTools.test.ts`: 478
  passed, 1 skipped (Windows only). After the second review the Linux run is
  the coordinator's; not run again here.
- **Windows,** Git 2.56.1, the same tests at `d5f2cbed`: 471 passed, 10 skipped;
  `check.test.ts` at `4031ae3b`: 110 passed. After the second review, at
  `8744ab32`: 479 passed, 10 skipped; `check.test.ts` holds 118 tests.
- `tsc --noEmit` for `src` and `tests`, strict Biome on the touched files,
  `node esbuild.js` and `kb:check`: clean. The built command was run on the
  README's example. After the second review: `tsc --noEmit` for `src`,
  `src/webview` and `tests`, strict Biome on the touched files and
  `node esbuild.js` clean; the built command answers (this worktree is not
  trusted, exit 3). `l10n:check` not run (no extension string changed). Sonar:
  integrator.
- **Deviations from the slice:** `policyCheck.ts` and `workTree.ts` are files the
  Touch list does not name, so that AT18 to AT20 can ask without the command.
  `trust.ts` and `targetCheck.ts` each export one existing function for it. A
  file nobody accepted applies too, since it can only restrict.
- **Not tested:** macOS, SHA-256, Git older than 2.56, `ggl policy accept` on a
  real terminal (the tests answer the question themselves), very large work
  trees.
- **Open questions / follow-ups:**
  - `ggl trust` at the root of a drive takes Enter for the folder's name, which is
    empty there. Not changed, as the review asked.
  - `requireCleanTree` can't be met with a checked-out submodule, because
    submodule work trees are not entered.
  - In a rebase, a file that a conflict or a renamed folder puts under a new name
    is not looked for; `limits` says so.
  - A symbolic ref on the server itself can't be seen from here.
  - Symbolic refs whose branch has no commit are read from their loose files;
    a repository that keeps its refs elsewhere (reftable) shows only the born
    ones, so a stand-in of an unborn branch can still be missed there. More
    than 10,000 loose branch refs answer "not known" instead.
  - Two spellings of one server address with different users, or a `~` in a
    path, are still read as two remotes.
  - With Git variables such as `GIT_CONFIG_COUNT` set, a Git command can do
    something else than what `check` judged. AT18 to AT20 should start Git without
    them, as `ggl` does.
  - A push or reset that Git itself refuses is not always predicted.
