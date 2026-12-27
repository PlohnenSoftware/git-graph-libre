---
summary: >-
  AT04, medium: an off-by-default setting that writes the launcher, puts `ggl`
  on the path of VS Code's terminals and registers the MCP server with VS Code.
---

# AT04 — Set up in VS Code

Status: waiting on AT03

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

Not started.
