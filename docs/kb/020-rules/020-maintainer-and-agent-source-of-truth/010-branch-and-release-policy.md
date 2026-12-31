---
summary: >-
  Standing rules: release by fast-forwarding `main` to `AI-dev`; session-start
  reading order; workflow (direct requests in the local checkout, never a new
  worktree; pull requests only for features, fixes, and user-facing changes,
  never KB-only updates; rebase not merge, signing, strict Biome, OKLCH,
  American English; CI runs the full test/lint/website/SonarQube gate on PR
  tips and releases — locally run only tests relevant to the change; agents
  working for the maintainer tick the license boxes in pull requests); handoff
  rules.
always_read: true
---

# Branch and release policy

The AI/agent tooling was deliberately kept off the first `v1.0.0` release. On
`2026-07-27` the maintainer lifted that restriction for `main` and releases
starting with `v1.1.0`:

- `AGENTS.md` and its `CLAUDE.md`, `CODEX.md` and `agents.md` symlinks, the
  knowledge base under `docs/kb/` (`docs/AI_DEV_KNOWLEDGE_BASE.md` until
  `2026-10-18`), and
  `graphify-out/` may be tracked on both `AI-dev` and `main` and included in
  release-tag history. They remain development/maintenance artifacts and do not
  need to be linked from the public README or packaged into the VSIX.
- Supporting configuration such as the `/graphify-out/` ignores in `.gitignore`
  and the `graphify-out/**` Sonar exclusion may also be carried on `main`.
- After the completed `AI-dev` tree passes the full release gates, release by
  fast-forwarding `main` to that exact commit and tagging it. Keep the `AI-dev`
  branch on the remote after publication; do not delete it or rewrite its
  history merely to manufacture a separate release lineage.
- `v1.0.0` remains the historical clean first-release boundary; do not rewrite
  that tag or its history.

At the start of every agent session:

- Read `README.md` first for public project purpose, user-facing features,
  configuration, build notes, and license context.
- Then read this document for the active roadmap, clean-room rules, graphify map,
  implementation phases, current work order, verification expectations, and
  handoff rules.
- Do not infer the next task only from chat memory, private memory, or stale
  branch context. Let the tracked project docs define the current state.
- If `graphify-out/graph.json` exists and the question is about project
  architecture, file relationships, or code flow, use graphify query/explain/path
  as a navigation aid before broad manual scanning.

Workflow rules:

- **A direct request is worked in the local checkout (maintainer,
  `2026-11-08`).** When the maintainer asks an agent to do something itself,
  not as the integrator of a multi-agent release, the agent works in the main
  checkout on the branch checked out there, and commits there. It creates no
  new branch and no new `git worktree` for it. When the task belongs on
  another existing branch, such as a pull request's, it checks that branch
  out in the main checkout. New branches and worktrees are for multi-agent
  releases, which the integrator prepares (Multi-agent releases), or for when
  the maintainer asks for one. If the checkout is busy, with another session
  mid-merge or mid-rebase or with changes the agent did not make, the agent
  stops and asks rather than falling back to a worktree. The rule was written
  after three direct tasks went to new branches in new worktrees; the
  maintainer wants to see and use the result in their own checkout.
- **Pull requests are only for features, fixes, and user-facing changes — never
  for KB-only updates (maintainer, `2026-12-24`).** Because `publish.yml` lets
  GitHub auto-generate release notes from merged pull requests, opening a pull
  request for knowledge-base updates, audit notes, or other internal
  documentation clutters the published release notes (as `#116` did). Commit
  KB-only updates directly on `main` (or the local integration branch) instead
  of opening a pull request.
- Work through the documented phases and slices unless the maintainer changes
  priority.
- Treat slices as the unit of progress. Plan remaining microsteps before coding,
  do core behavior first, then tests, UI, reports, docs, and cleanup.
- Before starting work and before every commit, run `git fetch --all --prune`,
  check whether the branch is behind, and update safely if needed.
- **Never merge `main` into a pull request branch to bring it up to date.**
  Rebase the branch onto `main` instead. A branch that is going to be merged
  back into `main` gains nothing from having `main` merged into it, and the
  merge commit is not free: GitHub disables **Rebase and merge** on any pull
  request whose branch contains one, so the merge obfuscates the history *and*
  takes away the maintainer's chosen merge button. This is the one place a
  force-push is expected — rebasing a pull request branch and pushing it with
  `--force-with-lease` is normal here and does not need a separate request; the
  no-force rule above is about `main`, release tags, and shared long-lived
  branches.
- Never use destructive remote operations. Never force-push or rewrite shared
  history unless the maintainer explicitly requests that exact operation.
- Prefer small, atomic, reviewable commits and push normally after each coherent
  milestone unless the maintainer says not to push.
- **Every commit must be signed, and an unsigned commit must never be pushed.**
  If signing cannot work — the usual cause is a sandbox with no access to
  `gpg-agent` — stop, push nothing, and hand the decision to the maintainer.
  See Commit signing below.
- **Work on a GitHub issue ends in a commit that closes it.** That commit is
  the final one, made after the gate passes, and its body carries
  `Closes PlohnenSoftware/git-graph-libre#<n>`, as `a109e9a` does. Earlier
  commits only say `Refs …#<n>`. See Closing issues from commits below.
- **Agents working for the maintainer tick the license boxes (maintainer,
  `2026-12-23`).** An agent that opens a pull request on behalf of the main
  maintainer, Zamkorus (`zamkorus` on GitHub), ticks the AGPL agreements in the
  template's *License* section for them: both boxes under *All contributions*,
  and those of the one section that fits. It deletes the other section. The
  maintainer has agreed to these terms in advance, but the statements still have
  to be true. So check where the code comes from first, list third-party code
  with its source and license, and if a statement doesn't hold or you can't
  tell, leave its box empty and tell the maintainer. This covers only work for
  Zamkorus. An agent working for anyone else leaves the boxes to that person.
- **Every dependency update raises the extension's version, and the engine's if
  the engine changed (maintainer, `2026-12-22`, `2026-12-23`).** Each goes up by
  at least a patch. An engine with the same source and pinned crates keeps its
  number. See One version, one binary below.
- On `AI-dev`, include a commit trailer identifying the agent, for example
  `Co-Authored-By: Codex <codex@openai.com>`. When `main` is fast-forwarded for
  a release, retain the validated commits and their trailers unchanged.
- Add or update tests for every feature or behavior change.
- **CI owns the full quality gate; run only relevant checks locally
  (maintainer, `2026-12-31`).** `.github/workflows/ci.yml` runs all Rust,
  TypeScript, Biome, localization, KB, VS Code extension-host, docs website,
  coverage, and SonarQube (`ZAM` gate) checks automatically on every pull
  request tip (required on `main` by ruleset `30940871`) and before every
  release in `.github/workflows/publish.yml`. Agents should **not** run local
  SonarQube scans or full-repository pre-commit gate sequences; run only the
  tests and checks relevant to the specific change being worked on, report
  honestly what ran, and let PR CI run the full suite. Never weaken any test,
  lint rule, threshold, or gate.
- Every agile slice should leave touched files cleaner than it found them:
  address existing Biome, SonarQube, type-safety, and obvious maintainability
  issues in files touched by the slice instead of knowingly carrying local debt
  forward. Keep this scoped to touched files unless the maintainer approves a
  broader cleanup.
- Prefer cohesive, narrowly scoped modules/files for new behavior instead of
  growing large catch-all files. Split code when a new helper, command surface,
  parser, view component, or workflow has its own clear responsibility and can
  be tested in isolation.
- Treat `biome.strict.jsonc` as the target rule set for all new code and any
  existing code touched in a slice. The main `biome.jsonc` is a migration bridge
  for whole-tree checks while older files are cleaned up incrementally.
- Do not use `var` in new code, and remove `var` from files touched in a slice
  by replacing it with `const` or `let`. Keep `var` only when a reviewed,
  documented function-scoped escape behavior is required.
- Add an accurate `SPDX-License-Identifier` header to every source file created
  or touched in a slice (line 1, or line 2 after `#!`), choosing the expression
  from [SPDX license identifiers](../../../030-licensing/010-licensing/050-spdx-license-identifiers.md);
  do not run a dedicated whole-tree header sweep.
- **Every editor tab carries the Git Graph Libre logo (maintainer,
  `2026-11-29`).** A new tab, meaning any `vscode.window.createWebviewPanel`,
  sets `panel.iconPath = tabIconPaths(...)` right after creating its panel and
  gets a row in `TAB_ICON_OWNERS` in `tests/backend/extension/tabIcon.test.ts`,
  which fails for a tab it does not list. See "Every Git Graph Libre tab
  carries the logo" (Reference).
- Use OKLCH for repo-owned visual colors in CSS and webview rendering code.
  Prefer semantic CSS custom properties for repeated colors, preserve VS Code
  theme tokens as the primary source where available, and use OKLCH fallbacks
  instead of hex, RGB, HSL, or named color literals in touched visual code.
  User-supplied colors, validation examples, external assets, and compatibility
  fixtures may keep their required formats, but document why when adding them.
- Use American English spelling in all repo code surfaces: identifiers, CSS
  classes and custom properties, setting keys, localization keys, user-facing
  strings, and new documentation ("color", not "colour"). The webview and
  CSS specs use American spelling, so mixed spellings create split
  identifier families. When touching code that still carries British
  spellings, rename it within the slice. Public setting keys renamed for this
  rule keep a legacy fallback read (see the legacy-surfaces note in the Phase 1
  slice notes) so existing user settings keep working; document every such
  fallback with its removal condition. Historical prose in this document is
  exempt; new prose follows the rule.
- Before committing code changes, run Biome over touched/staged files and fix
  findings (`pnpm run lint:strict:staged` or `biome.strict.jsonc` on the
  touched files). Do not commit with known Biome failures in touched code.
- **SonarQube and full-suite checks run in GitHub Actions (maintainer,
  `2026-12-31`).** `.github/workflows/ci.yml` (which replaced `engine.yml`)
  runs the full Rust (`engine:fmt`, `engine:check`, `engine:lint`, workspace
  tests, `cargo-deny`, diff WASM), TypeScript (`typecheck`, Biome, full Vitest
  coverage, `l10n:check`, `kb:check`), VS Code extension-host, docs website,
  and SonarQube (`ZAM` gate, covering both TypeScript/JS and `engine/native`
  Rust under `Zam` profiles) checks on **PR tips only** (never on normal branch
  pushes) and as a required pre-release gate from `.github/workflows/publish.yml`.
  Locally, run only the tests and checks relevant to the change at hand; do not
  run local SonarQube scans or full-tree gate sweeps unless troubleshooting a
  specific failure.
- SonarQube's main-branch new-code definition is `Previous Version`, so
  `sonar.projectVersion` advances together with `package.json` on each release
  (see One version, one binary).
- Report the exact checks run and any known gaps honestly.
- Update docs in the same slice as behavior changes: roadmap status,
  verification evidence, known limitations, and next steps.
- Keep generated outputs, caches, local scratch folders, and operating-system
  sidecar files out of commits unless they are intentional tracked artifacts.
- When replacing a legacy function, file, workflow, setting, compatibility path,
  or temporary bridge, remove the obsolete surface as soon as the replacement is
  verified. Do not keep parallel legacy code "just in case"; if compatibility
  requires it, document the reason, owner, and removal condition in this
  knowledge base.
- Respect recorded architecture and licensing decisions. Revisit them only when
  new evidence shows they are wrong or the maintainer redirects the plan.

Handoff rules:

- Leave the repo in a resumable state.
- Record changed files, verification commands/results, blockers, non-blocking
  risks, and the exact next slice.
- Keep agent-specific files pointer-only. If a durable rule belongs to future
  agents or maintainers, add it here instead of copying it into `AGENTS.md`,
  `agents.md`, `CLAUDE.md`, `CODEX.md`, or similar files.
