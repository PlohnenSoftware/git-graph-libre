---
summary: >-
  Binding for every AT slice: the `src/agent/` layout, the JSON envelope, how a
  request is bound to one trusted repository, the hardened read-only Git
  environment, limits, untrusted text, and terminal and VS Code compatibility.
---

# Interface and safety contract

## Layout

- `src/agent/` never imports `vscode`, directly or through another module.
  VS Code glue lives in `src/extension/agentTools/`.
- One bundle, `out/ggl.js`, holds the command and the MCP server (`ggl mcp`).
  It sits in `out/` so the engine loader finds `engine/native/`.
- A command is one entry in `src/agent/commands/index.ts`: name, summary, input
  schema, a validator and `run(context, input)`. The command line and the MCP
  tool list are both built from it, so they can't drift.

## Answers

```text
{ "schema": 1, "ok": true, "command": "brief",
  "repo": { "root": "...", "commonDir": "..." },
  "data": { },
  "limits": [ "shallow clone", "files: 200 of 1240 shown" ],
  "error": null }
```

Object IDs are always full. `limits` names everything that was cut, not searched
or guessed; a guess says "likely". Exit codes: `0` answered, `1` failed, `2`
bad input, `3` repository not trusted. `--json` prints the envelope, the default
is short text with the same facts.

## Rules

1. **Check input at runtime.** Unknown commands, fields and values are refused.
   Revisions are resolved with `rev-parse --verify --end-of-options` and passed
   on as object IDs; paths go after `--` with `--literal-pathspecs`. No input is
   ever a Git option, a command, an editor or an environment variable.
2. **One repository per request.** `--repo <path>` (default: the current
   folder; required over MCP) is resolved to its top level and common dir.
   `gitClient.ts` and its changing current repository are not used.
3. **Trust first (AD1).** Only `rev-parse` runs before the trust check. Git's
   refusal for ownership is passed on, never overridden, and `ggl` never writes
   `safe.directory`.
4. **Reads don't write and don't start programs.** Every Git process gets:
   - no inherited `GIT_*` variables except those `ALLOWED_GIT_ENVIRONMENT`
     lists for config locations;
   - `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C`,
     `GIT_NO_LAZY_FETCH=1`, `GIT_ALLOW_PROTOCOL=none`;
   - `-c core.fsmonitor=false -c core.hooksPath=<null device>
     -c log.showSignature=false --no-pager`;
   - `--no-ext-diff --no-textconv` on every command that can show a diff;
   - no `fetch`, `push` or `ls-remote`.

   Clean filters and merge drivers from the repository's config can still run in
   `status`, work-tree diffs and merges. Trust covers that; AT07 declines where
   a merge driver is set.
5. **Limit time and size.** Every process has a timeout that kills its tree
   (`runGitWithTimeout`), every list and text a maximum, every answer a total
   byte limit with a way to ask for the rest.
6. **Repository text is data, not instructions.** Messages, names, paths and
   file contents stay inside JSON strings. Text output strips control and
   terminal escape characters. URL credentials are redacted (`redactText`).
   Ignored files are never read.
7. **No agent write without the dialog (AD6).** The only files `ggl` writes are
   its own: the trust list, the accepted safety policies (AT10) and snapshots,
   in the user's own config or cache folder with owner-only permissions, never
   inside a repository.
8. **MCP stdout carries protocol messages only.** Logs go to stderr.

## Terminals and VS Code

- The bundle runs with any Node 20.18 or newer, and with VS Code's own program
  through `ELECTRON_RUN_AS_NODE=1`. Minimum VS Code stays 1.101.
- It reads no VS Code setting or storage. Git is `--git <path>`, else the
  `GGL_GIT` variable set by the launcher, else `git` on the path.
- The launcher is a script (`ggl.cmd` and `ggl`), since PowerShell doesn't wait
  for `Code.exe` when it is called directly. Paths with spaces are quoted.
- WSL, SSH and containers: the extension is installed on that side and its
  launcher points there.
- An untrusted workspace: the extension is off, so it registers nothing.
- Never document a path inside the versioned extension folder; updates move it.
