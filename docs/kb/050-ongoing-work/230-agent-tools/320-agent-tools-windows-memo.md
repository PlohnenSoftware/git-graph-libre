---
summary: >-
  Windows field test (`2026-12-31`) of the Insiders dev host launcher and Claude
  Code. The connection worked. PowerShell lost the JSON quotes in
  `ggl.cmd batch`, and setup omitted commit proposals. Includes the working command and
  what an agent should check in a batch, a handoff and a change report.
---

# Agent tools on Windows — test memo (`2026-12-31`)

**I would use `brief` at the start of a task, `changes` when I come back and
`handoff` before passing it on.** For several questions I would use MCP. It
kept the arguments structured and let me use the good answers even when one
question failed. The two things I would fix first are both in the first few
minutes of setup.

## 1. Give PowerShell users a working batch example

I used the launcher from **Set Up Agent Tools** on `agents` at `6c887619`
(Windows, Git 2.56.1, PowerShell 7.6.11 with `Windows` argument passing).
The README's example worked as written with Node. Substituting the installed
command for `node out/ggl.js` gave exit 2, “The questions are not valid JSON.”
These were the three calls in the same shell, with the launcher folder on PATH.

```powershell
node out/ggl.js batch --questions '[{"command":"brief"}]'  # works
ggl batch --questions '[{"command":"brief"}]'              # fails through ggl.cmd
ggl batch --questions '[{\"command\":\"brief\"}]'          # works through ggl.cmd
```

Show the launcher example next to the Node example. Longer term, let
`--questions -` read JSON from stdin, as `--entries -` already does for a
rebase. Pin the example with a test that actually crosses the PowerShell to
`ggl.cmd` boundary. Calling Node directly misses this failure.

## 2. Say what can appear in the window before enabling it

The enable prompt and the last paragraph of the copied setup note mention a
rebase and checkpoints. Both omit `propose-commit`. The setting description,
`ggl instructions` and the live MCP tool list already include it. Update
`agentTools.enable` and `agentTools.text.trust` together in the five bundles.
I would end the note this way.

> ggl reads repositories on your trust list. It can show you a proposed
> commit or rebase in VS Code, or ask you to save or restore a checkpoint.
> Nothing changes in the repository until you approve the action there.

Add `ggl window status` after `ggl brief` for people who want proposals, and
`claude mcp list` after the Claude command. Those checks distinguish three
different things that can go wrong.

## What worked

| Check | What I saw |
| --- | --- |
| PowerShell outside VS Code | The exact quoted Insiders launcher path worked, spaces included. `brief` matched Git on branch, full HEAD, 0 ahead and 0 behind, and a clean tree. With an empty temporary trust list the same call gave `untrusted`, exit 3. |
| Window | `window status --json` and the MCP `window` call found one window on this worktree, version 1.15.2. `checkpoint` listed none. |
| Claude Code 2.1.358 | The copied `claude mcp add` command in a disposable profile followed by `claude mcp list` reported **Connected**. |
| Direct stdio MCP | The launcher negotiated `2025-11-25` and listed 19 tools, all requiring `repo`. Omitting it returned `bad_input`. Only `propose-rebase`, `propose-commit` and `checkpoint` lacked the read-only hint. |
| Mixed batch | `brief`, `diff` and `check commit` answered. A made-up revision failed only its own `show`. Even a checkpoint **list** was refused inside the batch, so ask it separately. |
| Handoff | `handoff --base HEAD~1 --purpose "Test the dev host launcher"` attributed the purpose to me, found one commit and reported `tests/backend/agent/mcp.test.ts` at +24/−22, exactly as `git diff --numstat HEAD~1 HEAD` did. |

**The most useful result was the second `changes` call.** I saved a token
in a temporary cache before writing this memo. An immediate comparison
showed no changes. After `pnpm run kb:index`, the original token found
exactly two paths, this new memo (untracked) and the KB index (unstaged).
`diff` agreed. The next token returned no changes, even with both files
still on disk. Use `brief` to see what is dirty and `changes` to see what
is new since the last look. Keep the token between calls.

**Read the result at each level.** The mixed batch had `ok: true` with two
failed questions. Read each `data.answers[].ok`, then the individual `limits`.
Even the successful `check commit` said `reasons found` because nothing was
staged. Read `verdict`, `reasons` and `policyAllows` before acting. I would
add one sentence about this to `ggl instructions`.

## What this covered

I used the generated launcher with the dev host open. I put its folder on
PATH for one PowerShell process. I did not open a fresh integrated terminal
or inspect VS Code's own tool picker. Claude checked the connection. The
tool calls came from a separate stdio client. The Git index matched byte
for byte before and after the initial reads. I did not change trust or
send a live proposal, save a checkpoint or restore one in this checkout.
