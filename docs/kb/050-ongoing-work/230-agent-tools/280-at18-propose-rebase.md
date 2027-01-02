---
summary: >-
  AT18, medium (ideas 21 and 22): an agent proposes a rebase list, our editor
  opens it, the person starts it, and a moved HEAD or ref refuses the plan.
---

# AT18 — Propose a rebase

Status: integrated on `agents`

Needs: AT17

Branch: `agent/AT18`

Pull request title: `feat(agents): let an agent propose a rebase for you to confirm`

## Touch

- new: `src/agent/commands/proposeRebase.ts`, `src/agent/proposal.ts`,
  `src/extension/agentTools/proposals.ts`
- `src/agent/channel/protocol.ts`, `src/agent/commands/index.ts`,
  `src/types.ts`, `src/extension/messageHandler.ts`, the rebase editor's files
  under `src/webview/`, `l10n/*.json`
- new tests under `tests/backend/agent/` and `tests/webview/`; `README.md`,
  `CHANGELOG.md`

## Do

The proposal is the data of `src/backend/rebase/todo.ts`, checked with
`validateTodo`. It can't set `sequenceEditor`, a command or an `exec` line;
message text goes only where the editor already puts it. The dialog says an
agent proposed it and shows every field. HEAD, base and refs are recorded and
checked again at Start; the README says Git can't lock files, so a gap stays.
An accepted policy (AT10) applies. Nothing starts without the click.

## Acceptance

A moved HEAD, a changed ref, a closed dialog, a second proposal and injected
verbs are each refused and tested.

## Design

Written before the code.

**The way of a proposal.**

1. `ggl propose-rebase` reads the plan with the strict parser of
   `src/agent/proposal.ts` (known verbs and fields only), records HEAD, the
   branch and the base with Git, and checks the plan with `validateTodo`.
2. It asks every open window whether it has this very worktree open. None or
   several: it says so and sends nothing.
3. The one window gets the plan as data. `src/extension/agentTools/proposals.ts`
   parses it again, looks the worktree up among its own, reads HEAD, branch, base,
   upstream and the commits itself, and compares. Nothing the sender claims is
   used as a fact.
4. The graph shows our rebase editor with the plan, unless a dialog is open there.
   The window answers "shown" with a number for the proposal, and hangs up.
5. The click sends the number and the plan as the person left it. The window
   checks everything again, and only then runs the existing rebase. Base and range
   come from its own record, not from the page.
6. `ggl window proposal --id <id>` asks later what became of it.

**What happens to a proposal when...**

| ... | Result |
| --- | --- |
| another one is shown, checked or running | the second is refused as busy; none waits in a queue |
| any dialog is open in the graph, such as the person's own rebase | refused as busy; the dialog is not touched, and the tab doesn't come to the front |
| a rebase, merge, cherry-pick or revert is in progress | refused |
| there are uncommitted changes | shown; Start waits for the person's choice to stash them, as in their own rebase. Changes that appear later refuse the click |
| the person closed one | a pause of 30 seconds; at most 5 are shown in 10 minutes |
| the graph refreshes while it is shown | it stays |
| the tab is closed, the window reloads or the graph's page is rebuilt | closed, and its number starts nothing any more |
| the setting is turned off | it is taken off the screen, and says why |

**No start by accident.** The dialog can appear while the person types. It takes
no focus from another part of VS Code, Start is off for the first second, and
Ctrl+Enter and the letter keys do nothing until the person is in the list.

**What the review added.** Showing a plan writes nothing and runs no program
of the repository: the conflict prediction writes its trial trees to a
scratch object folder and is unavailable when a merge driver is configured,
and the window reads a proposed range by count first and then with the
hardened, time-limited Git of the agent reads. A proposed plan can only
`drop` a merge commit. The text of every message box is what is stored
(the runner amends with `--cleanup=verbatim`), the range is compared with
the recorded one at the click, tree included, so a later `git replace` is
noticed even when it keeps the message, and the sequence editor checks
HEAD and the branch before it copies the todo, so a commit made in the
last gap is not lost and no other branch is rebased; the agent then hears
`refused` with the reason `head` or `branch`, in words. An outcome whose
stash did not reapply reads
`autostashConflict`, and an invalid todo that left rebase state behind reads
`stopped`. The range log is read as a fixed count of NUL-separated fields.
`propose-rebase` also takes the list from `--entries-file` or from standard
input (`--entries -`), in UTF-8 or UTF-16; under Windows PowerShell 5.1
the file is the reliable way, since its standard input is ASCII by
default (the README says so).

## Report

- **Agent / date:** Claude Opus 5.6 (claim, design and the implementation in
  `a14c9b47`, interrupted), finished and verified by Muse Code Wonder-Full
  (`muse-wonder-full-1.0`), 2026-12-28 21:58
- **Branch and commits:** `agent/AT18`
  - `3e078785 G` docs(kb): claim the propose-rebase slice (AT18)
  - `1a6631f4 G` docs(kb): write down how a proposed rebase travels (AT18)
  - `a14c9b47 G` WIP interupted session (the implementation; kept as it was)
  - `685015d2 G` test(agents): give the proposed-rebase commits a change each (AT18)
  - `57bc0d8c G` docs(agents): describe the proposed rebase in the README (AT18)
  - `9e8d5fbe G` docs(changelog): note the proposed rebase for agents (AT18)
  - `cab9734f G` docs(kb): name the proposal desk in the layer map (AT18)
  - the commit with this report
- **Pull request:** none; the target is `agents`, and nothing was pushed
- **Changelog and docs:** `CHANGELOG.md` `[Unreleased]` "An agent can propose
  a rebase for you to confirm"; README: the `ggl` introduction, "Reach an open
  window", the `propose-rebase` bullet under "Run it from source" (including
  that Git cannot lock HEAD and the refs between the last check and the
  start, so a gap of a moment stays), and the MCP tool list; Current
  Architecture names `proposals.ts`. The description of
  `agentTools.enabled` and the setup question now mention the window channel
  and the proposal, as the overview's note before an AT17 release asked
- **Files changed:** 49 files, +4,242/−298 before this report. New:
  `src/agent/proposal.ts`, `src/agent/commands/proposeRebase.ts`,
  `src/agent/commands/windowNotes.ts`,
  `src/extension/agentTools/proposals.ts`,
  `src/extension/agentTools/worktreeFolders.ts`,
  `src/webview/rebaseEditor/proposal.ts`,
  `tests/backend/agent/proposals.test.ts`,
  `tests/webview/rebaseEditor/proposal.test.ts`. Changed: the channel
  (`protocol.ts` to version 2, `client.ts`, `channelServer.ts`), `window`
  (the `proposal` question), the command list, `batch` (never asks a person),
  MCP (the entries schema; `propose-rebase` is not marked a read), the agent
  instructions, `src/types.ts`, `messageHandler.ts`, `extension.ts`,
  `webviewPanel.ts`, `webviewL10n.ts`, the rebase editor
  (`main.ts`, `model.ts`, `view.ts`, `index.ts`), the action payload's
  `proposal` marker, `media/rebase-editor.css`, the five `l10n` bundles and
  the five `package.nls` files, `README.md`, `CHANGELOG.md`, Current
  Architecture, this page, and the test files below
- **Tests added or changed:** new `tests/backend/agent/proposals.test.ts`
  (84 tests: the strict parser, `ggl propose-rebase`, what the window checks
  on arrival, the click against real Git, every late click, one at a time)
  and `tests/webview/rebaseEditor/proposal.test.ts` (39: written-out hidden
  characters, the armed Start, keys, focus, the graph's reports). Changed:
  `channel.test.ts` (53 total; refusals, the worktree in `status`, version
  2), `cli.test.ts` and `mcp.test.ts` (the new command and its schema),
  `gitPathRescan.test.ts` (+3 end-to-end through real activation: shown and
  run, taken back with the setting, ended with the tab; 24 total),
  `rebaseEditorHandler.test.ts` (+1; 4 total), `webviewPanel.test.ts`
  (+5; 37 total)
- **Gates:** `tsc` for `src`, `src/webview` and `tests`, clean; strict
  Biome (`biome.strict.jsonc`, `--error-on-warnings`) on the touched files,
  clean; `node scripts/check-l10n.js`, complete (1,352 bundle keys and 185
  package keys at 100% in every language; the new strings are translated in
  all five bundles); `docs/kb/housekeeping.mjs --check`, passes;
  `node esbuild.js`, builds. Not run: coverage (the integrator's wave gate),
  the engine arm (no engine change). Sonar: integrator
  - Linux laptop, at `cab9734f`: `tests/backend/agent`, 442 passed
    (20 files); `tests/webview/rebaseEditor`,
    `tests/webview/webviewPanel.test.ts`,
    `tests/backend/extension/rebaseEditorHandler.test.ts` and
    `gitPathRescan.test.ts`, 169 passed (9 files)
  - The same laptop, broader (`tests/webview`, `agentTools.test.ts`,
    `tests/backend/rebase`, `tests/backend/actions`): 2,473 passed,
    4 skipped, 7 failed. Six expect the Rust engine and got
    `engineUnavailable`: that laptop checkout of this branch holds no engine
    binary (`engine/native/linux-x64/` is absent there; the `agents`
    checkout beside it has one, and the same six tests pass on `agents`).
    One, the 1,000-file file-icons test, ran into the 5-second limit; it
    fails on `agents` in the same way and is listed as a known failure in
    the overview. This slice changes no engine code
  - First run of the interrupted work: the end-to-end click test failed
    because its commits were empty and the runner's message amend refuses a
    commit that would be empty (reproduced with plain Git); fixed by
    `685015d2`, see Deviations
- **Acceptance:** "A moved HEAD, a changed ref, a closed dialog, a second
  proposal and injected verbs are each refused and tested."
  - Moved HEAD: met — refused on arrival (`changed`) and at the click
    (`head`, also amended HEAD), with HEAD, refs, reflog and files compared
    before and after in `proposals.test.ts`
  - Changed ref: met — another branch or a detached HEAD (`branch`), a
    moved base ref (`base`), a moved upstream (`upstream`), each refused at
    the click and named in the outcome
  - Closed dialog: met — a closed proposal starts nothing any more
    (`pageSays closed`, the tab's end in `gitPathRescan.test.ts`, the page
    rebuilt), and the outcome reads `closed`
  - Second proposal: met — `busy` while one is checked, shown or running,
    for five at once, and while any dialog or menu of the person's is open;
    the open dialog is left alone and the tab does not come to the front
  - Injected verbs: met — 17 wrong verbs and 9 wrong fields refused by the
    parser on both sides, injected into the click too, and a message full of
    shell text stays a message (real Git, no file created)
  - Also from "Do": the plan is `todo.ts` data checked with `validateTodo`
    on both sides; it cannot set `sequenceEditor`, a command or an `exec`
    line; a message is refused where the rebase would silently drop it; the
    dialog says an agent proposed it and shows worktree, branch, full base,
    moved commits, agent messages (with hidden characters written out) and
    the editor's own protections; HEAD, base and refs are recorded and
    checked again at Start; the README names the gap Git leaves; nothing
    starts without the click. Not met: an accepted policy — see Deviations
- **Deviations from the slice:**
  - **An accepted policy (AT10) does not apply yet.** There is no policy
    code on this base: AT10 is `ready`, not integrated. The one place it
    belongs is marked and ready, `permitted()` in
    `src/extension/agentTools/proposals.ts`, which today checks the setting,
    the workspace's trust and the trust list, on arrival and again at the
    click. Wiring the accepted policy in there is owed when AT10 lands
    (wave 4, before this slice's wave 5)
  - The interrupted commit `a14c9b47` touches files outside the *Touch*
    list, and was kept as it was: the channel's client and server, the
    `window` command and its new `windowNotes.ts`, `batch` and the command
    type (`asksPerson`), `mcp.ts`, the agent instructions, `extension.ts`,
    `webviewPanel.ts`, `webviewL10n.ts`, the extracted
    `worktreeFolders.ts`, the action payload and its runner type,
    `media/rebase-editor.css`, the five `package.nls` files (the setting's
    text, owed since AT17), `src/webview/main.ts`, and three test files
    outside `tests/backend/agent/` and `tests/webview/rebaseEditor/`. Each
    is part of carrying a plan from `ggl` to the click or of saying so; the
    finishing commits added only the test fix above and documents
  - `gitPathRescan.test.ts` now gives its two commits a file each instead of
    `--allow-empty`, because the runner's `exec git commit --amend` refuses
    a commit that would be empty and the rebase then stops instead of
    rewording. The assertion is unchanged. That refusal is older than this
    slice and also meets a person's own reword of an empty commit in the
    editor; whether the amend should carry `--allow-empty` is left below
  - The WIP commit's subject follows no slice format; the commits were to
    stay as they are
- **Review round (after `09e4cc48`):** fixed by Muse Code Wonder-Full in
  `90f64991`, `1d33970d`, `b5b80b75`, `34da96d6`, `4b5e244d`, `e076eb13` and
  the formatting in `c544e7a5` (29 files, +1,046/−107 over the session's
  starting commit, this page and `CHANGELOG.md` excluded). The five must-fix
  findings and minors 6 to 14 are addressed as described under Design, each
  with a test that fails without it; no listed minor was left unfixed.
  Verified in this round: the laptop's `tests/backend/agent` and the touched
  query files (501 passed), the runner and proposal files (158 passed), and
  `tests/webview/rebaseEditor` (106 passed, then 109 and 112 as tests were
  added); locally on Windows, `tsc` for `src`, `src/webview` and `tests`,
  strict Biome lint and format on the changed files,
  `node scripts/check-l10n.js` (1,355 bundle keys, 100% in every language;
  the three new strings are translated in all five bundles),
  `node docs/kb/housekeeping.mjs`, the backend agent, runner and query files
  (534 passed, 10 skipped of 544) and `tests/webview/rebaseEditor`
  (112 passed). The last two commits before this page were verified locally
  only; their laptop run is still owed
- **Re-review round (after `08271354`, `2026-12-29`):** Muse Code
  Wonder-Full took over the minor findings from uncommitted work in this
  worktree, checked it, finished it and committed it as `0b63a64f`,
  `58946277`, `cface9b3`, `690684cc` and `26ae8b2d` (22 files, +251/−69,
  this page excluded), each `G`. Fixed: the click compares the tree and
  the stored message of every range commit; plan files and standard
  input accept UTF-8 or UTF-16 with their byte order mark and refuse
  other text, and the README tells Windows PowerShell 5.1 users to
  prefer the file; the guarded sequence editor holds the branch as well
  as HEAD; a commit or checkout in the gap now reaches the agent as
  `refused` with reason `head` or `branch`, explained in words, and the
  person reads the matching refusal. Not fixed in code, because
  `08271354` had already done them: the merge-driver refusal, the
  scratch object folder and the no-fetch rule are scoped to proposed
  plans, so the person's own prediction merges as the rebase would, with
  the right text instead of "requires Git 2.45", and a partial clone
  fetches what it lacks once and keeps it. This round only adds the
  used-driver test for the person's own prediction and corrects the
  changelog sentence that still described every prediction as scratch
  work. Each new test was seen failing with its fix taken out: tree
  dropped from the comparison, UTF-16 not decoded, branch test removed
  from the editor, gap move not named, and the driver refusal applied
  to every plan. Verified on Windows: `tsc` for `src`, `src/webview`
  and `tests`, clean; strict Biome (`biome.strict.jsonc`,
  `--error-on-warnings`, lint and format) on the touched files, clean;
  `node scripts/check-l10n.js`, complete (1,356 bundle keys and 185
  package keys at 100%, unchanged in this round);
  `node docs/kb/housekeeping.mjs --check`, passes; `node esbuild.js`,
  builds; `tests/backend/agent`, `tests/backend/queries/rebaseRange.test.ts`,
  `rebasePrediction.test.ts` and `rebaseReplay.test.ts`,
  `tests/backend/actions/rebaseInteractive.test.ts` and
  `tests/backend/extension/rebaseEditorHandler.test.ts`: 562 passed, 10
  skipped, 1 failed of 573; `tests/webview/rebaseEditor`: 113 passed.
  The one failure is this sandbox, not the code: "starts no fetch in a
  partial clone for a proposed plan" counts fetches through the test
  repository's `core.sshCommand`, which the sandbox's
  `GIT_SSH_COMMAND` environment overrides, so the person's fetch it
  then expects never reaches the test's flag; its proposal half (no
  fetch, an error) passes, and that test and the code it drives did
  not change in this round (its file only gained the used-driver
  test). The Linux run is the coordinator's; the engine arm
  did not run (no engine change), and full coverage stays with the
  integrator. Sonar: integrator. Left as they are: a UTF-16 list
  without its byte order mark is refused as not JSON (the Windows
  programs in question write the mark), and everything under Open
  questions below
- **Open questions / follow-ups:**
  - Wire AT10's accepted policy into `permitted()` when AT10 is integrated,
    and test a refused proposal against it there
  - Decide the empty-commit amend above (`--allow-empty` in
    `rebaseInteractive.ts`), which changes the person's own editor too
  - **To try by hand,** since no test opens VS Code: turn the setting on,
    trust a repository, and propose from a terminal in the window and from
    one outside it; start it, close it, propose over an open dialog and
    over uncommitted changes, move HEAD before clicking, turn the setting
    off while one is shown, and ask `ggl window proposal --id` after each;
    also through VS Code's agent with the `propose-rebase` tool. macOS,
    WSL, Remote-SSH and a container: untried
  - The channel is now protocol 2: a `ggl` and a window of different
    versions count each other as another version and do not speak, as AT17
    left it. Both ship together, so nothing is owed, but a launcher left
    over from before an update says only that no window was found
- **Policy follow-up (`2026-12-30`, branch `agent/AT18-policy`):** Muse Code
  (`muse-wonder-full-1.0`), 2026-12-30 01:44. Commits `389eca80 G` and
  `81a682f1 G` on base `c09f3d85`; no pull request (`agents` target), nothing
  pushed. The desk now asks AT10's `checkStep` when a plan arrives and again
  at the click, with the entries as the person left them, and goes on only
  when `policyAllows` is true; an error refuses (`failed`). Cautions still go
  to the person. `checkStep` learned `root` and `forceRebase`, because a plain
  step calls an in-place rewrite up to date and cannot name the whole
  history; `keepsCommits` in `proposal.ts` says whether a plan rewrites. New
  refusal `policy` on the channel and at the click, with
  `agentTools.proposal.policy` in all five bundles. Tests: `check.test.ts`
  +3 (forced, root, moved-along), `proposals.test.ts` +7 (allowed, protected,
  broken file, root, dirty ask-first, clean-tree refused, click refused);
  the 5 refused cases failed on the old code first. Gates on Windows
  (Git 2.56.1): typecheck, strict Biome (`pnpm exec`, no `npx` here),
  `l10n:check` complete (1,357 bundle keys), `node esbuild.js`;
  `proposals`+`check` 234 passed (base 224); agent suite with
  `agentTools`, `rebaseEditorHandler`, `gitPathRescan` 664 passed, 10
  skipped, 3 failed in `gitPathRescan` startup under load — that file alone
  passes 24/24 on the base and here, so no regression; rebase editor 113
  passed. Sonar: integrator. No `README.md`/`CHANGELOG.md` change: the
  feature entry is already in `[Unreleased]`, and the safety-policy section
  already says the policy binds the agent tools. The overview's other owed
  note is done and needed no edit: `config.agentTools.enabled` in all five
  `package.nls` files and `agentTools.enable` in all five bundles already
  say that open windows listen for `ggl`, which can ask about a repository
  and propose a rebase that runs only after the click. Deviations:
  `policyCheck.ts` is outside this slice's *Touch* list, touched only to say
  root and forced; `ggl check` does not expose the two facts. Still open: the
  hand test above, now also with a policy file (protected, broken,
  clean-tree); the runner still starts Git with the host's `GIT_*`
  variables, which AT10's report already names.
- **Review fixes after `a10064a0` (`2026-12-30`, branch `agent/AT18-policy`):**
  Muse Code (`muse-wonder-full-1.0`), 2026-12-30 05:18; no pull request
  (`agents` target), nothing pushed. The review round was cut off after five
  signed commits (10 files, +391/−30 against `a10064a0`): `caf25103 G` reads
  permission last at the click, so nothing that changes during the policy
  check's second — the setting, trust, a base ref, a replace ref — still
  starts the run; `78e170c4 G` judges a proposed plan with no branch moving
  along (`updateRefs: false` in the step, `-c rebase.updateRefs=false` in
  the run), so `rebase.updateRefs=true` no longer refuses allowed plans;
  `b9cc4b94 G` runs a proposed rebase over the guarded environment instead
  of the host's, so an ambient `GIT_DIR` or `GIT_WORK_TREE` cannot point it
  at another repository (the item left open above; the person's own run
  keeps the host environment); `60e4f180 G` lets `ggl check rebase` ask
  about a proposed plan (`--root`, `--force-rebase`, named in both policy
  refusal texts and the README); `96ec2a3c G` (AT10) reads branch names in
  reftable repositories, where `.git/refs/heads` is a plain file and every
  name came back unknown (a stand-in of an unborn branch can still be
  missed there). One regression rode along in `caf25103`: with the policy
  asked before the place is read again, a folder that another repository
  had taken over was refused as `failed` instead of `worktree`, because
  `resolveRepo` in that folder resolves to the other repository and
  `policyRefusal`'s common-dir guard answers `failed` before the worktree
  check in `changedSince` runs — the plan was judged in a foreign folder,
  and only the generic reason reached the person and the agent. Proven on
  Windows: the swapped-folder test passes at `a10064a0` (scratch-worktree
  run) and fails at `96ec2a3c`, and the reorder is the only one of the five
  that can reach that guard — the other four change the step built after
  it, the run after every check, the `check` command's own parsing, and a
  read inside `checkStep`, which a mismatched folder never reaches. The commit
  with this note fixes the cause, not the test: `start()` now asks
  `worktreeGone()` — the identity half of `changedSince`, extracted —
  before the policy is judged in the folder, and `changedSince` asks again
  after the policy wait; permission stays last (`proposals.ts` only,
  +21/−6). Slice checks on Windows (Git 2.56.1): strict Biome on the round's
  9 TypeScript files, clean; typecheck (src, webview, tests), clean;
  `node esbuild.js` builds; `l10n:check` complete (1,357 bundle keys and
  185 package keys at 100%, no string changed in this fix); `kb:check`
  passes. Tests: the swapped-folder test alone fails before the fix
  (`agentTools.proposal.failed`) and passes after; `tests/backend/agent`
  with `rebaseInteractive`, `agentTools`, `rebaseEditorHandler` and
  `gitPathRescan` together: 712 passed, 10 skipped, 7 failed — three 60 s
  timeouts in `check.test.ts` and four startup waits in
  `gitPathRescan.test.ts`, all under parallel load; alone, the three pass
  in 9 s and `gitPathRescan` passes 24/24 in 14 s (the proposal end-to-end
  included), as in the round above, so no regression; `proposals.test.ts`
  passed in full within the combined run, the four during-policy and four
  just-past-permission tests of `caf25103` included;
  `tests/webview/rebaseEditor` 113 passed. Sonar: integrator. No engine
  change, no `CHANGELOG.md` change (no user-visible behavior moves: a
  swapped folder started nothing before, and now says so by its own
  reason again). Still open: the hand test above, now also the reftable
  and `updateRefs` cases.
- **Integration (`2026-12-30`):** Claude Sonnet 5.6. `agent/AT18-policy` went
  onto `agents` by fast-forward, tip `14e11c3f`; nothing pushed. A second
  independent review passed it with no must-fix findings. One of its minor
  points is fixed in `14e11c3f`: `ggl check rebase --force-rebase` disagreed
  with the window under `rebase.updateRefs=true`, refusing for branches the
  window's run never moves. The new test failed without the fix.
  - **Open, minor:** in a reftable repository, the policy check can miss a
    stand-in (symbolic ref) of an unborn branch (also noted at `symrefs` in
    `policyCheck.ts`).
  - **Open, minor:** `requireCleanTree` together with autostash. A dirty plan
    is refused by the rule whether or not the person would stash.
  - **Open, minor:** a `git replace` made about 100 ms before the start is not
    noticed.
