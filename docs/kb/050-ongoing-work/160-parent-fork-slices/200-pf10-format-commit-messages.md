---
summary: >-
  PF10, last, medium: an opt-in setting, `commitDetails.formatMessage`, that
  formats the message in commit details: lists, headings, code, bold and links. A
  small formatter of our own, no dependency, and it leaves `*x*`, `_x_` and
  `__x__` alone. Closes the Markdown item of Phase 10. Holds what our own commits
  contain and the safety rules.
---

# PF10 — Format the message in commit details

Status: integrated `7b948e47` (`2026-12-26`, pull request #150)

Needs: PF1 to PF9

Upstream issue: [#53](https://github.com/asispts/neo-git-graph/issues/53)

Branch: `feat/pf10-format-commit-messages`

Pull request title: `feat(details): add a setting that formats commit messages as Markdown`

Read first: the register one level up, above all "A new setting"; "Parent fork
issues", #53 (Future work); Phase 10 (Future work);
`src/webview/utils/linkify.ts`, all of it.

## Touch

- The files of a new setting, listed in the register
- a new `src/webview/utils/commitMessage.ts`
- `src/webview/utils/linkify.ts`: only to share code
- `src/webview/commitDetailsView.ts`: `body` in `renderCommitDetailsSummary()`
  (`:114`)
- `src/webview/main.ts`: the call that renders the details (`:9552`)
- `media/commit-details.css`
- a new `tests/webview/commitMessage.test.ts`,
  `tests/webview/commitDetailsView.test.ts`
- `docs/kb/060-future-work/010-roadmap-open-phases/050-phase-10-advanced-history-text-and-integrations.md`:
  the Markdown item
- `CHANGELOG.md`

## Why

The bodies of our own 2,209 commits have 12,378 lines with text in them. This is
what is in there:

| What | Lines | What to do |
| --- | --- | --- |
| List items (`-`, `*`, `1.`) | 857 | Format |
| `` `code` `` | 750 | Format |
| Trailers such as `Co-Authored-By:` | 2,304 | **Keep each on its own line** |
| `[text](link)`, mostly from Dependabot | 289 | Format |
| Tables, from Dependabot | 50 | Leave as text |
| `**bold**` | 23 | Format |
| `# Heading` | 9 | Format |
| `*text*` | 19 | **Leave as text.** Many are file patterns: `engine/native/*/*.node` |
| `__text__` | 2 | **Leave as text.** Both are code: `__proto__` |

## Why no library

markdown-it and marked follow the full rules, so they turn `__init__` bold and take
the stars out of `src/*.ts lib/*.ts` (tried with markdown-it 14.3.4). They also
join lines, which would run the trailers together. We need seven rules, not all of
them. And the extension has a single dependency today.

## Steps

1. Add the setting `git-graph-libre.commitDetails.formatMessage`, off by default,
   title "Format Commit Messages", in the group `commitsStagingDiff`.
2. Write the formatter as a pure function from text to HTML:
   - **Blocks:** lists, also nested by their indent; headings, from `#` to
     `######`; code between lines with three backticks; and everything else as
     text that keeps its line breaks.
   - **Inside a line:** `` `code` ``, `**bold**`, `[text](link)`, plain links, and
     issue links.
   - An indented line that follows a list item belongs to that item.
   - Nothing is formatted inside code. A sign without its partner stays as it is.
3. Use it for the body when the setting is on. When it is off,
   `linkifyText()` runs as today.
4. Style headings only slightly larger than the text. The panel is small.

## Safety

- Commit messages come from anyone. Escape every piece of text with `escapeHtml()`,
  and never pass HTML from a message through.
- Links only to `http:` and `https:`. Everything else stays text. `isSafeUrl()` in
  `linkify.ts` decides that already. The link needs the class `externalLink` and
  the attributes that `linkifyText()` sets, or a click does nothing.
- Images stay text: the page may not load any, and a picture would tell its server
  that you looked at the commit.
- No regular expression that can take very long on a long line. Try one with
  100,000 stars, brackets or backticks.

## Not in this slice

- The rows of the graph: 15 of our subjects contain a backtick.
- The Blame tab's popover, the tag details and the search.
- Emoji codes such as `:tada:`, and a body in the row itself. Both stay open in
  Phase 10.
- Tables, quotes and italics.

## Acceptance

- With the setting off, the HTML is exactly the same as today.
- With it on, lists, headings, code, bold and links are formatted. `__init__`,
  `src/*.ts lib/*.ts` and `*and*` look as they were written.
- Five trailers in a row show on five lines.
- Issue links and plain links still work, also inside a list item.
- `<script>`, `[x](javascript:alert(1))` and `![x](https://example.com/a.png)` show
  as text or as a harmless link.
- A message without any of these signs looks the same with the setting on and off.
- Turning the setting on or off in Settings changes the open details at once.
- `check-l10n.js` reports everything complete.

## Checks

The commands are in the register.

## Report

- **Agent / date:** GPT-6.2 Sol (codex), 2026-12-26 02:40.
- **Branch and commits:** `feat/pf10-format-commit-messages`.
  - `67f66097` — manager's signed claim.
  - `0003adc8 G feat(details): add a safe commit message formatter (PF10)`.
  - `e140d586 G feat(details): add the Format Commit Messages setting (PF10)`.
  - `70f39a93 G docs(kb): record commit message formatting and checks (PF10)`.
  - The sandbox shows `E` without the key. The commit helper verified
    the implementation and report commits as `G`.
- **Pull request:** [#150](https://github.com/PlohnenSoftware/git-graph-libre/pull/150), ready for review.
- **Changelog and docs:** Added a user entry under Unreleased → Added and a
  configuration table row in `README.md`. Updated the Phase 10 page and
  roadmap and regenerated the knowledge base index.
- **Files changed:** `commitMessage.ts` +189/−0, `linkify.ts` +20/−12,
  `commitDetailsView.ts` +22/−14, `commit-details.css` +19/−0, `main.ts`
  +5/−0, and `config.ts`, `types.ts`, `webviewHtml.ts`, `global.d.ts`,
  and `settingsGroups.ts` +1/−0 each. `package.json` +5/−0, five package
  localization files +2/−0 each, `CHANGELOG.md` +2/−0, and `README.md`
  +1/−0. The 56 test files and fixtures total +308/−0. The remaining
  files are the knowledge base pages and index listed above.
- **Tests added or changed:** `commitMessage` 0 → 16 for parsing, literal
  code, escaping, and long inputs. `commitDetailsView` 43 → 45 for byte-for-byte
  HTML when off and both directions of the live toggle. `config` and
  `manifest` added one setting test each. `webviewHtml` and `settingsWidget`
  gained assertions for the boot value and group. Updated all 50 full
  webview configuration fixtures and the two host mocks.
- **Gates:** All commands ran through `slice-check`.
  - Backend Vitest, two groups of affected suites: 17 files, 376 passed,
    2 skipped.
  - Webview Vitest, five groups of directly affected suites: 76 files,
    1,088 passed, 2 skipped, and 15 known Windows failures listed below.
    `pruneMerged.test.ts` adds 20 passes from the shared boot fixture,
    for 77 files and 1,108 passes. A final details and prune rerun passed
    all 65 tests. The formatter and linkifier run passed all 24. With
    plain linkification in place of the formatter, six regression tests
    failed as expected before the implementation.
  - TypeScript `--noEmit`: all three projects passed.
  - Strict Biome with `--error-on-warnings`: 71 files passed. The CLI
    reported its existing schema version mismatch as informational.
  - `check-l10n.js`: 100% in every language for package and bundle files.
  - `housekeeping.mjs`: rebuilt the index and checked it.
  - Headless visual check unavailable. Starting Python returned
    `uv trampoline failed to spawn Python child process` and
    `permission denied (os error 5)`. The four extension-host suites
    that import the changed types or configuration require VS Code and
    are outside this run. Sonar: integrator. Full suite and coverage:
    integrator.
- **Acceptance:**
  - Off: exact equality to the body from `linkifyText()` is pinned in the
    details renderer test.
  - On: tests cover six heading levels, nested ordered and unordered lists,
    indented continuations, bold, code, and explicit links. Patterns,
    single-marker italics, and unmatched delimiters stay literal.
  - Line breaks: five consecutive trailers remain five lines. An
    unformatted message produces the same HTML as `linkifyText()`.
  - Links and safety: list items still link plain URLs and issue references.
    HTML, image syntax, unsafe URLs, and quote-containing attributes are
    tested, along with lines of 100,000 or more marker characters.
  - Settings: a webview test toggles the setting both ways while details
    remain open, with no second details request.
  - Localization: the setting title and description are complete.
- **Deviations from the slice:** PF8 already created
  `commitDetailsView.test.ts`. PF10 extends it. The shared linkifier now
  counts each kind of closing punctuation once per URL so it also
  handles long lines within the formatter's time budget. Tags, attributes,
  and trimming rules are preserved.
- **Open questions / follow-ups:** No maintainer decisions are pending.
  In VS Code, toggle the setting both ways from Git Graph Libre Settings
  with details open. Check compact headings, list indentation, and
  horizontal scrolling for long fenced code in a narrow pane. Click
  an explicit link, a bare URL, and a configured issue link. Check that
  trailers stay separate and the disabled view shows literal markup.
- **Manager review fix:** Tightened `**` bold delimiters so glob patterns and `2 ** 3` stay literal; formatter (38), details/linkifier (53), strict Biome, and all three type checks passed via `slice-check`.

### Known Windows failures

The failing test files and the command manager, message handler, and Git
test helper match the assigned base and local `main`.

`commandManager.test.ts` (9):

- keeps the last repository if the Source Control root cannot be resolved
- shows a warning when the active editor is not in a git repository
- rejects a selected folder that is not a git repository
- opens a linked and the main worktree through the folder API
- adds a worktree to the workspace, and says when it is already there
- reveals a worktree in the OS file manager
- switches the graph to an unknown worktree by adding and focusing it
- switches the graph to a known worktree without adding it again
- resolves a nested linked worktree to the linked worktree root, never the main worktree (F4-08)

`worktreeHandlers.test.ts` (6):

- a refused creation reports where the branch is checked out, and creates nothing
- removing a worktree closes its engine handle and drops a known repository
- moving a worktree closes its old handle, and the repository list follows the new path
- moving an unknown worktree only closes its old handle
- pruning closes the handles of the entries it removed
- answers the changes query with the files a forced removal would delete
