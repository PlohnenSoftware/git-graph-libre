---
summary: >-
  Standing rules for a release worked by several agents, one slice each, and
  integrated by a maintainer or one integrator. Each slice gets its own
  worktree and branch, both from the commit that holds the slice files, and is
  handed off by pull request, so that the generated release notes are complete
  (maintainer, `2026-12-22`). Pull requests are only for features, fixes, and
  user-facing changes — never for KB-only updates, which clutter generated
  release notes (maintainer, `2026-12-24`). The agent that submits a pull
  request also writes its changelog entry and docs, not the integrator
  (maintainer, `2026-12-23`).
  The agent protocol: read first, claim one slice,
  work in the workspace the orchestrator prepared, hard safety rules, coding
  rules, slice checks against integration gates, small signed commits that name
  the issue and the pull request, the report template, when to stop. The
  integrator procedure: choosing agent and model cheapest first, preparing and
  recycling worktrees (under `.ggl-wt/`, never `/tmp`), integrating in
  dependency order, landing finished pull requests one by one when the
  maintainer asks (`2026-12-26`), deleting integrated branches, wave gates, the integration
  log, and the never-list. A release names its own branches, ID prefix,
  decisions and integration branch in its own files.
---

# Multi-agent releases

This section holds the lasting, release-independent rules for working a release
through several agents at once. A release does not copy it. Its own overview,
its decisions file, and its own agent protocol and integrator procedure say
"follow Multi-agent releases", then list only what differs: the branch names,
the ID and decision prefixes, the integration branch, the commit suffix, and
the release's own slices, gates and issue mapping. Where a release's files
say something this section does not, they say so explicitly and it applies
for that release only. Where they are silent, this section applies as written.

Placeholders used below:

- `<release-prefix>/<ID>`: a slice's branch, for example `wt-1.10.0/W02`.
- `<ID>`: a slice's ID, which also ends its commit subject.
- `<integration-branch>`: the local branch the release's decisions file names
  for integration.
- *the overview*: the release's overview file. *the decisions file*: its
  maintainer decisions file.

Origin: the 1.9.0 release's protocol and procedure, which the maintainer
instructed on `2026-10-19`. Made standing by decision Y15 (b) of release 1.10.0,
`2026-11-05`.

**Integration targets (maintainer, `2026-12-27`).** The target branch for all
work on GGL4Agents is `agents`. Other work keeps its own designated target.
When a subagent's worktree targets `main`, follow the pull request integration
procedure below. When its target is another branch, rebase the slice branch onto
that target, then fast-forward the target to the rebased slice tip. Integrate
slices one at a time so the target has a linear history. No pull request is needed
for this direct integration. This rule takes precedence over older release-specific
instructions that name a different target.

**Every integration rebase passes `--autosquash` (maintainer, `2026-12-28`).**
Whenever the integrator rebases a slice branch, for any target, it runs
`git rebase --autosquash <target>`, never a plain `git rebase`, so that `fixup!`,
`squash!` and `amend!` commits (for example a reword of an interrupted agent's
"WIP" commit) are applied before the branch lands. Run it even when the branch
already sits on top of the target: a plain fast-forward would keep those commits
as they are. Without `-i` this needs Git 2.44 or later. Check afterwards that
none is left (`git log --format=%s <target>..HEAD`), that every commit shows `G`,
and update the commit hashes that the slice's report lists.

**Slices targeting `main` are handed off by pull request (maintainer,
`2026-12-22`; scoped `2026-12-27`).** The slice
files are written and committed first. Then each slice goes to one agent, in a
worktree and on a branch of its own, both created from that commit. The agent
hands its work off as a pull request, and its commits name the pull request and
the issue. The reason is the release notes: `publish.yml` lets GitHub generate
them from the pull requests merged since the last tag, so work that lands
without one is missing from them. For work targeting `main`, this holds for every agent, whatever its tool
or model. Until then slice agents never pushed, and the files of older releases
still say so.

**Pull requests are only for features, fixes, and user-facing changes — never
for KB-only updates (maintainer, `2026-12-24`).** Because GitHub generates the
release notes from merged pull requests, internal knowledge-base updates and
audit notes must not go through a pull request (doing so clutters the release
notes, as `#116` did). Commit KB-only work directly on `main` or the local
integration branch instead.

**Whoever submits the pull request writes its changelog entry and docs
(maintainer, `2026-12-23`).** That is the slice's agent, not the integrator. See
"Commits and pull request" in the agent protocol.

## Agent protocol

Read this whole section before touching a slice, every session. Anything it
does not cover follows the rest of the knowledge base, and where the two
conflict, you stop and report.

### 1. Before you start

1. Read `AGENTS.md`, then `docs/kb/README.md` in full, then every section it
   marks *always read*.
2. Read the overview and the decisions file.
3. Pick a slice whose file says `Status: ready`. Every slice named in its
   `Needs:` line must be `integrated`, and every decision it names must be
   answered in the decisions file. If none qualifies, report that and stop.
4. Read the whole slice file, and every file listed under its *Read first*.
5. **Claim it.** In the slice file only, set
   `Status: claimed by <agent name> on <YYYY-MM-DD HH:MM>`. Never claim more
   than one slice, and never touch a slice another agent has claimed. Commit
   the claim on its own at once, then push your branch and open the draft pull
   request (section 6).

### 2. Workspace

- **The orchestrator prepares your workspace.** Before dispatch it creates
  your branch from the integration branch and checks it out in a worktree
  that the dispatch names. One slice, one branch, one worktree: you share
  neither with another agent. Don't create a branch or worktree of your own,
  and don't rebase the one you are given.
- First thing in the session, confirm the starting point:

  ```bash
  cd <the worktree the dispatch names>
  git status --short                 # must be empty
  git log -1 --format='%h %s'        # must equal the dispatch's base commit
  pnpm install --frozen-lockfile
  ```

  If the worktree is dirty or on another base, stop and report.
- Work only in that worktree. Never edit the maintainer's main checkout.
- A slice that changes the native engine builds it before its TypeScript tests
  run, as the release's notes say, or those tests load a stale binary.

### 3. Hard rules

Breaking one of these fails the slice, whatever else it achieved.

1. **Push only your own slice branch, and open only its pull request**
   (maintainer, `2026-12-22`). Never push another branch or a tag, never merge
   or close a pull request, and never comment on an issue. The maintainer
   merges and publishes.
2. **Never commit without a signature.** Every commit shows `G` in
   `git log --format='%h %G? %s' -1`. If signing fails, leave the work
   uncommitted and stop. Never pass `--no-gpg-sign`, `-c commit.gpgsign=false`,
   or `--no-verify`.
3. **Stay inside the slice's *Touch* list.** Its test files, and the
   `## Report` section and `Status:` line of its own slice file, are always
   allowed. So are `CHANGELOG.md` and the docs that describe the change, because
   they are part of the slice (section 6). Anything else means you stop and report.
4. **Never weaken a check to pass it.** Don't skip, disable or loosen a test or
   an assertion. Don't add a suppression comment or a lint exclusion. Don't
   raise a threshold. Don't edit lint, Sonar, test-runner, compiler or CI
   configuration unless the slice says so.
5. **No new dependency unless the slice names it at an exact version.** Never
   run a command that upgrades everything else (`pnpm add` does); edit the
   manifest by hand and install.
6. **No destructive git commands** (`reset --hard`, `clean -fdx`,
   `push --force`, `branch -D`, rebasing anything but your own slice branch),
   and nothing that reaches into another worktree. Never delete a file the
   slice did not create unless the slice says to.
7. **Tests touch only temporary directories.** Build test repositories with the
   project's test helper. Never read or write the user's real global git
   config, their repositories, or anything outside the temporary directory.
   When a test depends on global config, point it at a temporary file.
8. **No secrets** in code, logs, tests, reports or commit messages.
9. **Licensing.** Never read or copy a source the knowledge base forbids. Bring
   in outside code only as the slice describes, with its notice. When unsure
   about a source, stop.
10. **Don't decide what the maintainer decides.** If a choice is in neither the
    slice nor the decisions file, stop.

### 4. Coding rules

These come from this knowledge base's rules and apply to every slice.

- Touched code passes the strict lint configuration. No `var`. American
  English in every identifier, string and new document. Repo-owned colors are
  OKLCH, with the editor theme tokens as the primary source.
- Tests ship in the same slice as the behavior they cover. Code that reads
  through the engine gains a parity test against the reference path, and a
  divergence is a bug to fix, never a test to relax.
- Map engine payloads into the project's own types, never the engine's wire
  shapes. The reference path keeps working, and the engine is an optimization.
- Every user-visible string goes through localization in every bundle, and the
  localization check must report complete. If you can't translate, copy the
  English and say so in the report.
- Fixed terms: in zh-tw, "repository" is **存放庫** (VS Code's own zh-hant
  term; maintainer-requested research, slice L2 of release 1.11.0), never
  儲存庫 or 版本庫.
- Size is a guide, not a limit. A slice's budget ("~N") is a hint, never a pass
  or fail. Don't stop or split because you went over, and don't game it. Judge
  by cognitive complexity and every other quality rule, speed, reliability,
  coupling and cohesion. Report the line count honestly.

### 5. Slice checks and integration gates

- **Slice checks are focused.** Run the checks that fit the change, record each
  command and its numbers honestly, and commit small completed increments. A
  slice commit never claims that the integration gate has passed.
- **The integration gate belongs to the integrator**, and runs on the combined
  result:

  ```bash
  npx biome check --config-path biome.strict.jsonc --error-on-warnings <every touched .ts/.mjs/.json file>
  pnpm run typecheck
  pnpm run test                       # both projects; record the counts
  pnpm run l10n:check                 # when l10n or user-visible text changed
  pnpm run kb:check                   # when anything under docs/kb changed
  # native arm, only when engine/** changed:
  pnpm run engine:fmt && pnpm run engine:lint && pnpm run engine:check && pnpm run engine:test
  ```

  Coverage and the SonarQube scan run at integration too (see Wave gates).
- Every slice report says `Sonar: integrator`.
- If a gate fails outside the slice's area on a clean integration branch, it
  is pre-existing: record it and don't fix it. If your change causes it, fix it.

### 6. Commits and pull request

- One branch per slice.
- **Commit every change as soon as it is made**, however small (maintainer
  instruction, `2026-10-19`). The claim, each small fix, each test added, the
  report and the final status each get their own signed commit. Don't save
  small edits up for one commit at the end.
- Message: `<type>(<area>): <what> (<ID>)`. The body says why, and what was
  checked.
- **Every commit names its issue and its pull request** (maintainer,
  `2026-12-22`), in the body, one line each:

  ```text
  Refs <owner>/<repo>#<issue>
  PR <owner>/<repo>#<pull request>
  ```

  The claim commit is older than the pull request, so it names the issue only.
  A slice without an issue names the pull request only. A slice agent never
  writes a closing keyword (`Closes`, `Fixes`, `Resolves` and their forms) in a
  commit, even in the slice's last one. The closing line belongs in the pull
  request's description, below.
- End the message with `Co-Authored-By: <agent name> <address>` when your
  environment provides one.
- Before handing back, verify the signatures:
  `git log --format='%h %G? %s' <integration-branch>..HEAD`. Every line starts
  with `G`.
- **Changelog and docs are yours, not the integrator's** (maintainer,
  `2026-12-23`). Before the pull request is marked ready, it contains:
  - an entry under `[Unreleased]` in `CHANGELOG.md`, written for users, if they
    can notice the change. If they can't, say so in the pull request;
  - every doc that the change makes incomplete or wrong: `README.md` (a new
    setting goes into its configuration table) and the knowledge base sections
    about the changed behavior, with `pnpm run kb:index` run afterwards.

  The overview, the decisions file and the integration log stay the
  integrator's.
- **The pull request** (maintainer, `2026-12-22`):
  1. Push the branch right after the claim commit and open a **draft** pull
     request, so that every later commit can name it. Its base is the branch
     the release names, or `main` if it names none.
  2. The title becomes a line of the release notes. Write it for users, as
     `<type>(<area>): <what>`, with `(#<issue>)` at the end if there is one. No
     slice ID.
  3. Fill in the repository's pull request template, and tick only what you
     ran. If you work on behalf of the maintainer, Zamkorus, tick the license
     agreements too, as "Branch and release policy" describes.
  4. Write `Closes #<issue>` in the description if the slice file says that
     this pull request completes the issue, and `Refs #<issue>` if not.
  5. Once the report is committed and pushed, mark the pull request ready for
     review. Never merge or close it. A pull request that is closed before its
     commits land is missing from the release notes, as #86 is from
     `v1.12.3`'s.

### 7. Report

When the work is done, append this to the end of your slice file, replacing the
"not started" line if the slice has one. Set the status line to
`Status: done — awaiting integration`, or to `Status: blocked — <one-line reason>`.

```markdown
## Report

- **Agent / date:** <name and model>, <YYYY-MM-DD HH:MM>
- **Branch and commits:** `<release-prefix>/<ID>` — `<hash> G <subject>` (one line each)
- **Pull request:** #<n>, <draft, or ready for review>
- **Changelog and docs:** <the entry and the files updated, or why none>
- **Files changed:** <list, with +/− line counts from `git diff --stat`>
- **Tests added or changed:** <names; the count before and after>
- **Gates:** <each check run, with its result>; Sonar: integrator
- **Acceptance:** <each acceptance item: met / not met, with the evidence>
- **Deviations from the slice:** <none, or what and why>
- **Open questions / follow-ups:** <none, or the list>
```

Report facts only. Never claim a check you didn't run, and never claim that the
maintainer reviewed or approved anything.

### 8. When to stop

Stop and report with `Status: blocked — …` when any of these happens:

- a decision lies outside the slice and the decisions file;
- a file you need is outside the *Touch* list;
- a hard rule would have to bend (signing fails, a dependency is needed, a
  check would have to be weakened);
- the slice's facts no longer match the code: report the difference;
- any licensing doubt.

Leave the worktree as it is, committed or not, so the integrator can see it.

## Integrator procedure

### Who integrates

The integrator is the maintainer, or one agent the maintainer names. Only this
role edits the overview, merges slice branches, or runs SonarQube. The agent
protocol's hard rules still apply, except that the integrator works on the
integration branch.

### Choosing who works a slice

- When more than one agent type or model is available, the integrator asks the
  maintainer before the first dispatch of a release, unless the decisions file
  already records the choice for those dispatches. It never picks silently. A
  recorded choice covers only the dispatches it names. When in doubt, ask.
- Record each choice in the slice's report ("Agent / date") and in the
  integration log.
- Defaults a maintainer may choose: a general-purpose agent type, with a model
  by difficulty. Haiku for easy slices (docs, measurement, mechanical edits),
  Sonnet for most slices, Opus only for hard work that needs judgment rather
  than writing.
- **Cheapest first, then escalate.** Start a slice on the cheaper model. When it
  fails or stops blocked on difficulty, the next model up (Haiku → Sonnet →
  Opus) takes the cleanup in the same worktree, with the first agent's report.
- Ask for a rewrite only when the implementation is too complex or overthought,
  and give it to the next model up. Line counts are never the reason.

### Preparing a slice worktree (before dispatch)

Agents don't branch on their own, because the integration branch moves on while
they work. Prepare each starting point immediately before dispatch:

1. In the main checkout, on the integration branch, make sure it is clean and
   holds everything integrated so far, and the commit with the slice files.
   That is the newest base. Every worktree starts from it, so every agent has
   its instructions. If the remote does not have it yet, each pull request also
   lists its commits until the maintainer pushes it.
2. Create the slice branch there: `git branch <release-prefix>/<ID> <integration-branch>`.
3. Check it out in a worktree. **Recycle a finished one** when it is free: its
   branch must be fully integrated (`git merge-base --is-ancestor <old branch> <integration-branch>`)
   and its `git status` must be empty. Then
   `git worktree move ../ggl-<old> ../ggl-<ID>` and
   `git -C ../ggl-<ID> switch <release-prefix>/<ID>`. A recycled worktree keeps
   its dependencies and build output, so setup and builds are faster. Otherwise
   `git worktree add ../ggl-<ID> <release-prefix>/<ID>`.
4. Dispatch with the worktree path and the base commit
   (`git rev-parse --short <integration-branch>`), so the agent can confirm it.

**Worktrees live under `/home/zam/Desktop/prog/_GGL/.ggl-wt/` (maintainer,
`2026-11-23`).** That is the `../ggl-<ID>` above, made explicit: one
directory per slice, `.ggl-wt/ggl-<prefix>-<id>`, beside the repository and
outside it. Never under `/tmp`, which a reboot empties. On `2026-11-23` a
reboot wiped every `/tmp/ggl-*` worktree of the Blame, Reflog and Git
Graph+ slices mid-run; the committed work survived on the slice branches,
but the worktrees had to be recreated and `git worktree prune`d. A release
file that still names `/tmp/ggl-*` paths reads as this directory. Each
worktree gets a `node_modules` symlink to the main checkout's and a copy of
the built addon (`engine/native/linux-x64/git-graph-libre.node`); agents never
run `pnpm install` in it.

Slices dispatched in parallel share one base. Integrate them in dependency
order; the later one is rebased onto the earlier one. Slices that change shared
manifest or translation files conflict textually, so the release names them and
they run one after another, never in parallel.

### Integrating a slice

Apply the pull request procedure when the target is `main`. For any other
target, rebase the slice branch onto that target and fast-forward the target to
the rebased tip, as the integration-target rule above says.

**Land each pull request so that GitHub marks it merged**, because the release
notes list only those: its commits must reach its base unchanged. The
maintainer's merge on GitHub does that, and so does a local
`git merge --no-ff` that the maintainer pushes. A rebase gives the commits new
hashes, so push the rebased branch to its pull request (`--force-with-lease`)
before it lands.

For each slice marked `done — awaiting integration`, in dependency order:

1. **Read its report.** Every acceptance item must be met with evidence, every
   commit must show `G` and name its issue and pull request, and
   `git diff --stat` must stay inside the *Touch* list, plus changelog and docs.
   Check that the changelog entry and the docs are there and correct. If anything
   fails, set the slice back to `ready` with the reason added under its report,
   and stop. Don't write a missing entry yourself: the slice's agent does.
2. **Rebase it** onto the integration branch:
   `git -C ../ggl-<ID> rebase --autosquash <integration-branch>`. Resolve conflicts only
   where both sides belong to slices. In `CHANGELOG.md` keep both entries, and
   rebuild `docs/kb/README.md` with `pnpm run kb:index`. Never re-sign someone else's commit.
   When a rebase conflicts in too many commits to resolve one by one, **merge
   instead**: in the slice worktree, `git merge <integration-branch>` (one
   signed merge commit that resolves the conflicts once, an agent may do it),
   then fast-forward the integration branch to the slice branch as in step 3.
   **Never squash-merge** (standing rule, maintainer, `2026-11-23`): no
   `git merge --squash`, no `git cherry-pick` of a branch's work onto the
   integration branch, no new branch rebuilt from a slice's tree. Each of
   those puts the slice's work on the integration branch as new commits, so
   the slice branch's own commits never become ancestors of it:
   `git branch -d` then refuses the branch, the graph keeps showing it, and
   the per-commit history (and its signatures) is lost. Every commit an
   agent made must reach the integration branch as itself, through a rebase
   or a merge.
3. **Fast-forward** the integration branch to it, and rerun every gate from the
   agent protocol on the result.
4. **Record it.** Set the overview's row to `integrated <hash>`, and the slice's
   own status line too. Flip any slice whose `Needs:` are now all integrated to
   `ready`.
5. **Delete the slice branch** once nothing needs it (below).

### Landing finished pull requests one by one

**Standing procedure (maintainer, `2026-12-26`), used when the maintainer asks
to integrate the open pull requests.** They land on `main` one after another.
The history stays a straight line, every commit an agent made is kept, and
GitHub marks each pull request as merged by itself.

1. **Choose and review.** Take one finished pull request; start with the one
   that other branches build on. Review its code and run the checks. If it
   doesn't meet the standards, send it back to its agent and take another one.
   Wait until its agent has ended. On `2026-12-26`, an agent pushed one more
   commit after the merge, and that created the deleted remote branch again.
2. **Rebase** its branch onto `main`, in its own worktree:
   `git rebase --autosquash main`. Skip steps 2 and 3 when the branch already
   sits on top of `main`, as the first one often does, and holds no `fixup!`,
   `squash!` or `amend!` commit.
   - Author dates stay as they were, and committer dates are the real time of
     the rebase (maintainer, `2026-12-26`). Git does this by default, so never
     pass `--committer-date-is-author-date` or `--reset-author-date`. Compare
     `git log --format='%h %G? %an %aI %cI %s'` before and after. Every commit
     must still show `G`.
   - Run the checks again on the rebased branch. Two slices can merge without a
     text conflict and still not fit: a test that lists the whole configuration
     doesn't know the other slice's new setting. Such a repair is a commit of
     its own on the branch.
3. **Force-push that branch**, so that the pull request shows the rebased
   commits: `git push --force-with-lease=<branch>:<old tip> origin <branch>`.
   Wait until GitHub shows the new tip.
4. **Fast-forward `main`** to it in the main checkout
   (`git merge --ff-only <branch>`) and push `main` normally, never forced.
   GitHub closes the pull request as merged and deletes its remote branch.
   Check both.
5. **Repeat** with the next one: review, rebase, checks, force-push the branch,
   fast-forward `main`, push `main`.

The maintainer's request covers pushing `main` and force-pushing the branches
of exactly these pull requests. It covers no tag, no release and no other
branch. A repository rule forbids force pushes on every branch; they work here
only because the maintainer's account may bypass that rule.

### Deleting integrated branches

**Standing rule (maintainer, `2026-11-23`): the integrator deletes every local
branch that is already integrated and no longer used.** Old slice branches
show as labels in the graph, this extension's own included, and clutter it:
before this rule, more than sixty `wt-1.10.0/*`, `engine-review/*` and
`reflog/*` branches stayed behind after their releases.

- **When:** right after a slice is integrated and its worktree is recycled
  for the next slice or removed, and at every wave gate for anything left
  over. A branch still checked out in a worktree is freed first by
  recycling or removing that worktree (only when its `git status` is empty).
- **What:** a branch whose tip is an ancestor of the integration branch
  (`git branch --merged <integration-branch>`), or of `main` for branches
  that reached a release. That includes old release branches, merged
  pull-request branches and finished experiments, not only slice branches.
- **How:** `git branch -d <branch>` only. It refuses a branch that is not
  merged, which is the safety check; never `-D`, never `--force`. A branch
  `-d` refuses is reported to the maintainer, not forced. (It refuses
  squash-merged branches too, which is one reason squash merges are
  forbidden: on `2026-11-23` the squash-merged `reflog/F1-06` and
  `blame/F4-05` had to be force-deleted by the maintainer's word.)
- **Keep:** `main`, `AI-dev`, every active integration branch (for example
  `gg-plus/next`), and any branch the maintainer names.
- **Remote branches are not the integrator's to delete.** Deleting one on
  `origin` is a push; list merged remote branches in the handoff for the
  maintainer instead. Dependabot removes its own when its pull request
  closes.

### Wave gates

After each wave of slices, and before the release is packaged, run:

```bash
pnpm run package && pnpm run test && pnpm run l10n:check && pnpm run test:coverage
pnpm run sonar:scan      # then poll the task and the quality gate until it reads OK
pnpm run kb:index && pnpm run kb:check && pnpm run kb:graph
```

A wave passes only when the SonarQube quality gate reads `OK`. A release may
add gates of its own in its integrator file, such as a rebuild of every
platform binary after a dependency refresh. A dependency refresh also raises
the extension's version, and the engine's if the engine changed (One version,
one binary).

Append one line to the overview's integration log: the date, the slices, the
HEAD commit, the test counts, the coverage, the Sonar task id with the gate
verdict, and the agent and model choices made in that wave.

### Release slice: credits

**Standing rule (maintainer, `2026-11-23`).** The release slice checks every
contributor credit before its release commit, because the lists drift: at
1.11.0, Raphaël Balet's three merged commits of 1.10.0 had reached none of
them, and the Settings tab's AI agents list had no Gemini.

- People: compare every human git author since the last tag (and, once a
  release, all refs: `git log --all --format='%an <%ae>'`, bots left out)
  with the AGPL roster in `NOTICE.md`, the MIT rosters in `LICENSE.mit`, the
  `people` lists in `src/webview/contributors.ts` (the Settings popup's
  Contributors tab) and `package.json`'s `contributors`. A person who wrote
  code after `2026-07-01` belongs in `NOTICE.md`, the tab's Git Graph Libre
  era and `package.json`. The smaller MIT-era authors stay out of
  `package.json` by the maintainer's choice; the tab and `LICENSE.mit`
  credit them.
- Agents: run `pnpm run contributors:agents` and add any new agent or model
  variant to `COAUTHOR_AGENTS` in `src/webview/contributors.ts`.
- Pull requests: their authors are also thanked by name in the release's
  `CHANGELOG.md` section (`NOTICE.md` says so).

### Closing issues

The pull request of the slice that completes an issue says `Closes #<n>` in its
description, so the issue closes when it merges. When no pull request carries
that line, the integrator writes `Closes <owner>/<repo>#<n>` into the commit
that records the integration, after the gate has passed on the result. The
release's files say which slice completes each issue. A slice deferred by its
decision leaves its issue open: write no closing line for it, and record the
gap. See Closing issues from commits.

### Never

- squash-merge a slice, or rebuild its work as new commits on another branch
  (see *Integrating a slice*, step 2): rebase or merge it;
- push or publish without the maintainer, or tag a release before the
  maintainer says so;
- merge a slice's pull request without the maintainer, or close one whose
  commits are going to land;
- integrate a slice whose decision is still open, or whose report is not
  `done — awaiting integration`;
- fold a fix for another slice into the one being integrated: open a follow-up
  line in that slice's report instead;
- answer a decision on the maintainer's behalf;
- remove or prune a slice worktree that still holds work, or whose branch is
  not yet integrated.
