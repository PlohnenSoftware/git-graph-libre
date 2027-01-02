---
summary: >-
  AT19, large (ideas 21 and 22): an agent proposes a commit with exact hunks, a
  new dialog shows it, and the person's click makes it with a plain git commit.
---

# AT19 — Propose a commit

Status: integrated on `agents` (`2026-12-30`); the redesigned commit path has had no independent review

Needs: AT18

Branch: `agent/AT19`

Pull request title: `feat(agents): let an agent propose a commit for you to confirm`

## Touch

- new: `src/agent/commands/proposeCommit.ts`,
  `src/backend/actions/commitProposal.ts`, `src/webview/proposalDialog.ts`
- `src/agent/proposal.ts`, `src/agent/channel/protocol.ts`,
  `src/agent/commands/index.ts`, `src/extension/agentTools/proposals.ts`,
  `src/types.ts`, `src/extension/messageHandler.ts`, `src/webview/main.ts`,
  `media/dialogs.css`, `l10n/*.json`
- new tests; `README.md`, `CHANGELOG.md`

## Do

How the commit is made was changed by the third re-review; see the Report.

Split into subslices first (backend, dialog, wiring) and record them here. A
temporary index from HEAD, the shown hunks applied with `apply --cached`, then
an ordinary `git commit`, so hooks and signing run as the person's own. What the
person had staged stays staged. Refuse during a running operation, on a moved
HEAD or a changed file, and for hunks that don't apply. The message and every
hunk are shown before the click.

### Subslices (recorded 2026-12-30)

- **S1 Backend data and command.** `src/agent/proposal.ts` gains the commit
  proposal (`CommitProposal`, per-file hunks against HEAD) with the strict
  parser both sides share, and a patch builder that is the only way hunks
  become Git input. `src/agent/channel/protocol.ts` gains the
  `propose-commit` request (protocol 3). New
  `src/agent/commands/proposeCommit.ts` (`ggl propose-commit`) records HEAD,
  branch and the HEAD entries of the proposed files, refuses during a running
  operation, checks that the patch applies to a scratch index from HEAD, and
  sends it to the one window with the worktree open. Registered in
  `src/agent/commands/index.ts`; `batch` never asks a person, MCP marks it as
  asking one.
- **S2 Commit action** (redesigned in the third re-review). New `src/backend/actions/commitProposal.ts` runs the
  click: a temporary index (`GIT_INDEX_FILE` under the per-worktree Git
  folder) seeded from the recorded HEAD with `read-tree`, the shown patch
  applied with `apply --cached`, the tree compared, then an ordinary
  `git commit` on that index (`-F` file, `--cleanup=verbatim`, no
  `--no-verify`, no signing override), so hooks and signing are the person's
  own. The real index is never the commit's index; after a successful commit,
  entries that held only the old HEAD are moved to the new HEAD, entries with
  staged work keep their blob. Work-tree files are never written.
- **S3 Window desk and policy.** `src/extension/agentTools/proposals.ts`
  takes commit proposals on the same one-at-a-time desk as rebases (busy,
  pause and rate rules shared): on arrival it re-reads HEAD, branch, the
  operation state and the HEAD entries itself, re-checks the patch on a
  scratch index, and applies the AT10 policy through `checkStep`
  (`operation: "commit"`) on arrival and again at the click — an error or
  `policyAllows: false` refuses. The rebase desk's own policy wiring is left
  to its slice. Outcomes reuse `window proposal --id`.
- **S4 Dialog and wiring.** New `src/webview/proposalDialog.ts` renders the
  commit dialog (worktree, branch, full HEAD, editable message, every file
  and hunk in full with hidden characters written out, armed Commit button).
  `src/types.ts`, `src/extension/messageHandler.ts`,
  `src/extension/webviewPanel.ts` and `src/webview/main.ts` carry it like the
  rebase proposal; `media/dialogs.css` styles it; `l10n/*.json` and
  `src/extension/webviewL10n.ts` hold its strings. Hunks come from the desk's
  record at the click, never from the page; the page sends only the id, the
  message as left, and whether it was edited.
- **S5 Tests and docs.** New `tests/backend/agent/commitProposals.test.ts`
  and `tests/webview/proposalDialog.test.ts`, updates to the channel, CLI and
  MCP lists; `README.md` and `CHANGELOG.md`.

## Acceptance

The commit holds exactly the shown hunks; the person's other staged and unstaged
work is byte-identical; line endings and filters are tested.

## Report

Done as the five subslices above say.

- **`ggl propose-commit` and the data.** `src/agent/proposal.ts` holds the
  commit proposal beside the rebase plan: per file `oldPath`/`newPath`
  (null makes or deletes a file), modes (`100644`, `100755`, `120000` only),
  and hunks whose `@@` counts are checked against their lines. Paths that a
  patch header could misread (quotes, backslashes, control characters,
  `.git`, leading or parent parts) are refused, as are binary files
  (there is no hunk form for them), a hunk that changes nothing, and a file
  named by two entries. `buildPatch` is the only way hunks become Git input;
  the check and the commit apply that one text. Limits: 50 files, 50 hunks
  per file, 4000 hunk lines, 512 KiB of patch. `ggl` records HEAD, the
  branch and every file's HEAD blob itself, refuses during a running
  operation, proves the patch on a scratch index outside the repository,
  and only then asks the one window with the worktree open. The channel is
  now protocol 3 with a 768 KiB request limit (a commit's hunks do not fit
  the rebase plan's 64 KiB); over MCP the 64 KiB line limit still bounds a
  proposal, so a large one belongs on the command line from a file.
- **The window and the AT10 policy.** Commit proposals share the rebase
  desk's one-at-a-time, pause and rate rules in
  `src/extension/agentTools/proposals.ts`; the rebase path itself is
  untouched except that it now also answers busy while a commit is on the
  screen and that every outcome carries `commit: null`. On arrival and
  again at the click the window re-reads HEAD, the branch, the operation
  state and the HEAD entries, re-checks the patch on a scratch index, and
  calls `checkStep` for `commit`: an error or `policyAllows: false`
  refuses (channel word `policy`, click reason `policy`). The desk holds
  the hunks; the page sends only the id, the message as left and whether
  it was edited. `window proposal` answers with the new commit's ID.
- **The commit** (as first delivered; redesigned in the third re-review).
  `src/backend/actions/commitProposal.ts` seeds a temporary
  index in a scratch folder from the recorded HEAD (`read-tree`, empty
  before the first commit), applies the shown patch with
  `apply --cached`, and runs an ordinary `git commit` on that index
  (`-F` file, `--cleanup=verbatim`, UTF-8, no `--no-verify` and no signing
  setting touched), so hooks and signing are the person's own. The real
  index is never the commit's index and no work-tree file is written;
  afterwards, entries that held only the old HEAD follow to the new one
  and entries with staged work keep their blob. HEAD is read last before
  the commit; the moment's gap Git leaves stays, as the README says.
- **The dialog.** `src/webview/proposalDialog.ts` renders the worktree,
  branch and full HEAD, the editable message and every file and hunk in
  full, with hidden characters written out as everywhere an agent's text
  is shown. In the graph it opens only when nothing else is open, **Commit**
  is off for the first second and Enter never commits, focus starts on the
  notice, and a refresh leaves it open. New strings are in all five
  languages (bundle and `package.nls`, whose setting text now names a
  proposed commit too); translations are mine and want a native look.
- **Files outside Touch**, each to carry the plan end to end as in AT18:
  the channel client, `channelServer.ts`, `mcp.ts`, `window.ts` with
  `windowNotes.ts`, `instructions.ts`, `extension.ts`, `webviewPanel.ts`,
  `webviewL10n.ts`, `actions.types.ts` and `package.nls*.json`. Nothing
  was pushed, tagged or posted; no version number changed.
- **Left for the maintainer.** The dialog in a running VS Code (the tests
  drive the real graph code in jsdom and the real desk against real Git,
  but no person has clicked it), and a signed proposed commit with a real
  key (hooks are tested; signing is the person's unchanged `git commit`
  configuration and is not exercised in the test repositories).
- **Re-review (`2026-12-30`).** An independent review reproduced nine
  defects and five more; each now has a test that failed first in
  `commitProposals.test.ts` or `proposalDialog.test.ts`. The dialog no
  longer shows the agent's hunks as given: `checkCommitPatch` builds the
  scratch tree and the desk shows Git's own diff of HEAD against it (full
  modes, symbolic links and executables named in the dialog), and the
  click rebuilds and compares that tree. Application is exact
  (`--whitespace=nowarn`, no ignored whitespace) and a
  `\ No newline at end of file` mark is only allowed on the last line of
  its side. Every read, the seed and the commit itself ignore replace
  refs, and the commit runs in the worktree with ambient `GIT_*` variables
  dropped and only `GIT_INDEX_FILE` set, so hooks that change folder or
  make their own repository behave as under an ordinary commit. The real
  index lock is checked before anything is committed; staged work in a
  proposed file (an intent-to-add or a staged folder in the way included)
  refuses with reason `staged`, the index is read again after the hooks
  and only entries that still hold the old HEAD follow (skip-worktree and
  assume-unchanged marks kept), and a commit that exists is always
  returned, with warnings for hook-added files, a hook-changed message or
  an index that could not follow. The caller's checks run once more
  inside the run immediately before `git commit`, together with a fresh
  operation, HEAD and branch read, and refusals there keep their own
  reason. A proposed commit is judged by the policy as its own kind of
  step, so `requireCleanTree` counts staged work for it. Smaller fixes:
  paths that name any `.git` part, a drive, a stream, pathspec magic or a
  DOS device are refused, and the dialog's placeholder filling is one pass
  so a branch holding `{1}` is shown as it is. A rename with heavy edits
  that Git no longer reads as a rename is refused; name it as a deletion
  and a new file instead.
- **Second re-review (`2026-12-30`, of `f6c3e17c`).** Five more musts
  and four minors, each with a test that failed first (the 19 tests of
  the second-re-review block in `commitProposals.test.ts`; the older
  hook-repository test now also proves the hook's own commit really
  happened, since it had passed only because that commit failed). The commit's index now
  sits directly in the Git folder, named `.git/ggl-index-<id>` in an
  ordinary worktree and by its full path in a linked one, as Git names
  its own for hooks, so a hook that makes a repository of its own and
  stages there no longer writes into the person's commit. Permission
  (the setting and the trust list) is read last of all, synchronously,
  inside the run right before `git commit` is spawned; the policy and
  every other check that waits for something run before that read. The
  follow-up in the real index now covers every path that differs
  between the old HEAD and the made commit whose entry still holds the
  old HEAD — files a hook added, changed or deleted, and a post-commit
  amend included — so the next ordinary commit no longer carries the
  made one backwards, and it writes with `-c index.sparse=false` so a
  sparse index gains no duplicate folder entry. Git's shown diff is read
  with `-c diff.suppressBlankEmpty=false`, `--no-color`,
  `--src-prefix=a/`, `--dst-prefix=b/`, `--text` and `--no-renames`, so
  the person's `diff.noprefix`, prefixes, colors, blank-line and `-diff`
  settings no longer refuse sound proposals; a rename (or a file that
  becomes a link) arrives as a deletion and a new file and is paired by
  the plan's own names, the line Git adds as context is not counted
  against the agent's limits, and the heavy-edits refusal above no
  longer holds. A change of kind has no patch form Git accepts, so its
  hunks are applied as content and its mode is then set on the blob.
  Minors: staged work in a proposed file is noticed on arrival (in `ggl`
  and again in the window, channel word `staged`), a file that is both
  skip-worktree and assume-unchanged keeps both marks, the made commit
  is named by the branch it was shown on when a post-commit hook points
  HEAD elsewhere, `GIT_AUTHOR_*` and `GIT_COMMITTER_*` stay in the
  commit's environment, and the doubled full stop in the `ggl` refusal
  is gone.
- **Third re-review (`2026-12-30`, of `e081d303`): the commit is redesigned.**
  Every round so far had found its musts in the same two places: hooks that
  run with an index of our own, and the real index that has to follow the
  commit afterwards. Both are gone from the ordinary case.
  - **Why no name for a temporary index is safe.** `GIT_INDEX_FILE` reaches
    every hook, and a hook may work in another repository. The full path makes
    it stage into the person's commit there. The flat relative name of the
    second review read as an empty index there, so `git add; git commit`
    deleted every file of that repository. A relative name in a folder of its
    own (`.git/ggl-<id>/index`) stops staging and committing loudly, but
    `git clean -fdq` still exits 0 and removes every file from the disk,
    unsaved work included. Git has the same trap with `git commit -a` and
    `git commit -- <path>`; a plain `git commit` names `.git/index`, which is
    right in every repository.
  - **Nothing else staged: a plain `git commit`.** The run takes
    `.git/index.lock` as Git does (waiting two seconds for another process),
    repeats all checks under it, sets the shown files in the locked copy of the
    real index, and compares the tree of that copy with the one shown. If they
    are equal the copy becomes the real index and `git commit` runs without
    `GIT_INDEX_FILE`. Nothing has to follow. If it fails, the shown files are
    taken out again under the lock; HEAD is read anew, so that a commit the
    person made meanwhile is not reversed, and an entry staged anew stays and is
    named. What is staged while hooks run enters the commit, as in any commit,
    and the warning says so.
  - **Other work staged, no commit hooks.** Only then is there a temporary
    index, and the lock is held until the prepared index is put in place, as Git
    does for `git commit -- <path>`. Git's own cleanup is off for that one
    process: it would look at the temporary index and delete old staged work
    that only the real index holds.
  - **Other work staged and commit hooks: refused** (word `hooks`), on arrival
    and at the click, before anything changes. Hooks are found in the hooks
    folder, through `core.hooksPath` and in the configuration. **For the
    maintainer to confirm:** this is a limit that the earlier rounds did not
    have; the alternative is to accept the `git clean` loss above.
  - **Copying the index keeps its time.** Git reads files again that are as new
    as the index. A copy with a new time (as on Linux) would count an edit from
    the moment of the last `git add` as clean.
  - **The dialog.** A rename or a change of kind is shown by diffing its two
    blobs under the plan's own pairing (with `--text`, since attributes such as
    `* -diff` match the blob names, too), so one changed line of a large file is
    one short hunk and a pure rename reads no contents. What is sent to the page
    is limited to 8,000 lines and 1,000,000 characters; the refusal names both.
  - **Smaller.** Cleaning up never throws, and a commit that Git made before it
    ended with an error is reported as made. `GIT_AUTHOR_DATE` and
    `GIT_COMMITTER_DATE` from the window's environment are dropped. A file or
    folder of HEAD in the way is refused as such (`plan` on arrival, `file` at
    the click), not as staged work. A change between file and symbolic link
    without hunks is refused in so many words. The reported commit is the
    proposed one when a post-commit hook makes a second.
  - **What still differs from the person's own commit:** the environment has
    `LC_ALL=C`, no terminal prompt, no editor, no replace refs and UTF-8 as the
    commit encoding, as in the earlier rounds.

Re-review checks (same machine, after the fixes above): the new tests failed
first on the reviewed code (23 of 50 in `commitProposals.test.ts`, 2 of 10 in
`proposalDialog.test.ts`), then passed: `commitProposals.test.ts` 50,
`proposalDialog.test.ts` 10, and `proposals`, `check`, `channel`, `cli` and
`mcp` together 302 passed with 6 skipped; `tsc` for `src`, the webview and
the tests, strict Biome and format on the changed files, `esbuild.js`,
`l10n:check` (1391 bundle keys, 185 package keys) and `kb:check` are clean.
The full backend and webview suites were not rerun for the re-review; the
comparison against the branch base below is from the first delivery.

Second re-review checks (same machine): the new tests failed first on
`f6c3e17c` (19 failed in the first run; the symbolic-link case was
added next and failed first too), then passed:
`commitProposals.test.ts` 69, `proposalDialog.test.ts` 10,
`proposals`, `check` and `channel` together 271 passed with 6 skipped,
and `cli` and `mcp` together 31. The full backend and webview suites
were not rerun for this fix either; Sonar: integrator.

Third re-review checks (same machine): of the 28 new or changed tests, 19
failed first on `e081d303` and 15 on an unfinished fix that kept a private
index. The nine others on `e081d303` are the two hook-repository tests, which
that unfinished fix had broken, and seven guards: work staged while a hook runs,
a refusing hook, an unmerged file, a split index, no false index warning, and
the two for an edit in the same second, which can only fail where a copied file
gets a new time (not on Windows). Then all passed: `commitProposals.test.ts` 94,
`proposals`, `check`, `channel`, `cli`, `mcp` and `noVscode` together 304 with 6
skipped, and `proposalDialog.test.ts` 10. The reviewer's scripts of this and
the earlier rounds give what a plain commit gives. `tsc` for `src`, the webview
and the tests, strict Biome and format on the changed files, `esbuild.js`,
`l10n:check` and `kb:check` are clean. On Linux, `77e418d0`: the same backend files
without `noVscode`, 399 passed with 3 skipped; the two same-second tests fail
there when the line that keeps the index's time is taken out. The full backend
and webview suites were not run; Sonar: integrator.

Checks (on Windows, Git 2.56.1, in this worktree only):

- `tsc` for `src`, the webview and the tests; strict Biome
  (`lint:strict:changed`) and `format:changed` clean; `esbuild.js` builds;
  `l10n:check` complete (1384 bundle keys, 185 package keys, five
  languages). There is no `test:template` script in this checkout.
- New tests: `commitProposals.test.ts`, 25 passed (parsers; shown versus
  clicked; exactly the shown hunks; one hunk of two with staged and
  unstaged work byte-identical; new, deleted, renamed and mode-only
  files; the first commit; an edited message stored verbatim; hooks
  running and refusing; moved HEAD, another branch, a running operation,
  busy and closed; the policy on arrival, at the click and broken; CRLF
  under `eol=crlf`; blob-form hunks under a clean filter; no final
  newline; a spaced file name), and `proposalDialog.test.ts`, 8 passed
  (full text and hidden characters; shown, armed Commit, no Enter, busy,
  refresh, close both ways). The rebase desk still passes:
  `proposals.test.ts` 106, `cli`/`mcp`/`channel` 78.
- Full suites compared with the branch base `c09f3d85`. Backend: AT19 had
  36 failures in 10 files; the same files on the base fail 31 of them
  (the engine parity files, `ancestry`, `rebasePrediction`,
  `remoteTags`, `worktreeStatus`, part of `gitPathRescan`), and the five
  seen only in the AT19 full run (one `conflict-packet`, one rebase
  `i18n.commitEncoding`, three `gitPathRescan`) all pass when run again
  on their own on AT19, so they are load flakes, not regressions.
  Webview: AT19 had 34 failures in 9 files; the base fails 31 of them in
  the same files (tab panels, command manager, worktree handlers and
  friends), and the three seen only in the AT19 full run pass in a
  file-wise rerun on AT19.
