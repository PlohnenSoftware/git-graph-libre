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
  Claude Opus 5.6 (review, fixes, docs), 2026-12-28.
- **Branch and commits:** `agent/AT10` — `f4399473 G` claim, `7d359348 G` first
  version (committed unverified), `6542d843 G`, `f852dc6a G`, `41deaca3 G`,
  `c281faa8 G` and `4d42613c G` fixes with tests, `8a85903f G` docs, then this
  report.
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

Each has a test that fails on `7d359348` (15 of the 93 tests do). The first two
groups were first tried by hand with real Git.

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
  as unknown; a loss was not reproduced).
- **A URL as push remote** matched no rule for `origin/main`, and its password was
  printed in `limits`.

### Checks

- **Acceptance:** met. Every rule, every tamper case (loosened, removed, other
  branch, unaccepted, broken file, damaged record, linked worktree, bare) and 26
  broken files are tested; a broken file refuses.
- **Generated work trees** (a script outside the repository, Linux, Git 2.98.0):
  check was compared with what Git then did. 4,507 resets and rebases in 600
  work trees: every lost file, staged version and commit was named, and no step
  that lost something got `no reason found`. 1,560 pushes in 260 repositories
  with random configuration: none that moved a protected branch against its rule
  was allowed. In one, a symbolic ref that points at the pushed branch was not
  among `branches`.
- **Linux,** Git 2.98.0, `tests/backend/agent` and `agentTools.test.ts`: 461
  passed, 1 skipped (Windows only).
- **Windows,** Git 2.56.1, the same tests: 454 passed, 10 skipped.
- `tsc --noEmit` for `src` and `tests`, strict Biome on the touched files,
  `node esbuild.js` and `kb:check`: clean. The built command was run on the
  README's example. `l10n:check` not run (no extension string changed). Sonar:
  integrator.
- **Deviations from the slice:** `policyCheck.ts` and `workTree.ts` are files the
  Touch list does not name, so that AT18 to AT20 can ask without the command.
  `trust.ts` and `targetCheck.ts` each export one existing function for it. A
  file nobody accepted applies too, since it can only restrict.
- **Not tested:** macOS, SHA-256, Git older than 2.56, `ggl policy accept` on a
  real terminal (the tests answer the question themselves), very large work
  trees.
- **Open questions / follow-ups:**
  - `requireCleanTree` can't be met with a checked-out submodule, because
    submodule work trees are not entered.
  - A second remote with the same URL under another name is not seen as
    `origin`; the README says that `main` covers every remote.
  - A push or reset that Git itself refuses is not always predicted.
