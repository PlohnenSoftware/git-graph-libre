---
summary: >-
  AT04, medium: an off-by-default setting that writes the launcher, puts `ggl`
  on the path of VS Code's terminals and registers the MCP server with VS Code.
---

# AT04 — Set up in VS Code

Status: done — awaiting integration

Needs: AT03

Branch: `agent/AT04`

Pull request title: `feat(agents): set up ggl for coding agents from VS Code`

Read first: Interface and safety contract; AD1, AD3; the `vscode.d.ts` entries
for `registerMcpServerDefinitionProvider`, `McpStdioServerDefinition` and
`environmentVariableCollection`; "Settings reach the webview twice"

## Touch

- new: `src/extension/agentTools/{launcher,register,setup}.ts`
- `src/extension.ts`, `src/config.ts`, `src/extension/commandManager.ts`
- `package.json` (setting, command, `mcpServerDefinitionProviders`), the five
  `package.nls*.json` and, for messages, the five `l10n` bundles
- new: `tests/backend/extension/agentTools.test.ts`; `README.md`, `CHANGELOG.md`

## Do

Launcher scripts in `globalStorageUri`, rewritten at each activation (the
extension and Node paths change with updates), that set
`ELECTRON_RUN_AS_NODE=1` and `GGL_GIT`. Turning the setting off removes the path
entry and the registration. A command **Set Up Agent Tools** lists the
repositories of the trusted workspace with checkboxes, adds only the ticked ones
to the trust list, and shows the text to copy for terminal agents. Say in the
README that a running MCP server can keep the old extension folder on Windows.

## Acceptance

Off: nothing is written, set or registered. On: `ggl brief` works in a new
terminal and, after VS Code is closed, by the launcher's path from PowerShell,
cmd and Git Bash. VS Code's agent lists the tools. A folder with spaces works.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28 03:55
- **Branch and commits:** `agent/AT04`, from `eac76d5b`
  - `29700954 G` feat(agents): set up ggl for coding agents from VS Code
  - `5f6aa09e G` docs(agents): describe setting up ggl from VS Code
  - and the commit of this report
- **Pull request:** none; the target is `agents`, and nothing was pushed
- **Changelog and docs:** `[Unreleased]` "Set up `ggl` from VS Code"; README
  "Set it up from VS Code" and the configuration table; Current Architecture
  layer map
- **Choices made here:**
  - The setting has `machine` scope, so a repository's
    `.vscode/settings.json` can't turn it on.
  - Turning it off also deletes the two launcher files.
  - The `ggl` folder goes in front of `PATH`, so no entry follows a trailing
    separator.
  - The setup offers only repositories that are not trusted yet, one entry for
    all worktrees of a repository. Unticking never removes trust.
  - VS Code starts the MCP server with its own program directly, not through
    the launcher.
  - `ggl.cmd` switches the console to UTF-8 only when a path in it is not
    ASCII; the console keeps that code page afterwards.
  - The text to copy is for Claude Code; on Windows it starts the server with
    `cmd /c` and is meant for PowerShell or cmd (Git Bash rewrites `/c`).
- **Files changed:** `src/extension/agentTools/{launcher,register,setup}.ts`
  and `setupUi.ts` (new, 395 lines); `extension.ts`, `config.ts`,
  `commandManager.ts`; `package.json`, the `package.nls*` and `l10n`
  bundles; `README.md`, `CHANGELOG.md`
- **Tests added or changed:** `tests/backend/extension/agentTools.test.ts`,
  new, 15 test definitions. It runs the written launcher from cmd, Windows
  PowerShell and Git Bash against the built bundle
- **Gates:** `tsc` for `src`, `src/webview` and `tests`, passes; strict
  Biome on touched files, clean; `biome lint .`, clean; `l10n:check`,
  complete; `kb:check`, passes; `node esbuild.js --production`, builds.
  `vsce ls` lists `out/ggl.js`. Vitest on `tests/backend/{extension,agent}`,
  `config`, `manifest`, `l10n`, `kbHousekeeping` and three webview files:
  682 passed, 11 failed, 3 skipped. The failures are Windows path and timing
  cases in `commandManager.test.ts` and `gitPathRescan.test.ts`; a wider
  run of `tests/webview` and the affected backend files on an export of
  `eac76d5b` failed every test that failed here. The engine addon is not
  built in this worktree, so the engine parity tests fail on both. Not run:
  coverage, the engine arm (no engine change). Sonar: integrator
- **Acceptance:**
  - Off: nothing is written, set or registered: met (unit test). Off still
    clears the terminals' path entry and deletes launchers left from earlier.
  - On: `ggl brief` in a new terminal: **not tried** by hand in a VS Code
    terminal. In a VS Code Insiders 1.152 window with a throwaway profile,
    activation wrote both scripts and registered the command, turning the
    setting off removed them, and the log held no error
  - By the launcher's path from PowerShell, cmd and Git Bash: met. The scripts
    ran with `Code - Insiders.exe` from a folder with a space and `Ł`, and
    passed exit codes through; the test gets a full answer from all three.
    Whether another VS Code window was open at the time was not controlled
  - VS Code's agent lists the tools: **not tried**. The definition is tested
    with a stand-in, and `ggl.cmd mcp` answered `initialize`
  - A folder with spaces works: met
- **Deviations from the slice:**
  - `src/extension/agentTools/setupUi.ts` holds the VS Code calls, apart from
    the three files named.
  - `extension.ts` loads the setup on demand: a static import broke the
    activation tests' `gitClient` mock.
  - Three tests outside the Touch list list every command or setting and needed
    the new ones: `commandManager`, `gitPathRescan`, `webviewHtml`.
  - No separate claim commit.
  - The setting is not in `settingsGroups.ts`; the Settings popup puts it in
    its last group, with the engine and telemetry settings.
- **Open questions / follow-ups:**
  - Try by hand: `ggl brief` in a VS Code terminal, and the tool list in VS
    Code's agent. Try Linux (`mbp`) and macOS; both are untried.
  - Set Up Agent Tools run while the setting is off turns it on in the user's
    settings, after a question.
