---
summary: >-
  AD1 to AD7 for the agent tools: repository trust, no new dependency, off by
  default, no telemetry, writes only after a dialog, checkpoints need a click,
  Git CLI first. Each has the default in force until the maintainer changes it.
---

# Agent tools decisions

The maintainer has not answered these one by one. The planner chose the most
restrictive safe default for each, so no slice waits. The maintainer can change
any of them; agents never do.

| ID | Question | Default in force | Alternative |
| --- | --- | --- | --- |
| AD1 | How does the command trust a repository outside VS Code? | An allow list of our own, keyed by the canonical common Git dir. Added by `ggl trust` after a typed confirmation on a terminal, or by AT04's setup command for repositories of a trusted workspace. No MCP tool can add to it | Rely on Git's `safe.directory` alone (checks ownership, not whether the config is safe) |
| AD2 | MCP library or own code? | Own small stdio JSON-RPC server, no new dependency | Add the official SDK at an exact version |
| AD3 | On by default? | No. `git-graph-libre.agentTools.enabled` is `false`: nothing is put on a terminal's path or registered until the person turns it on | On in trusted workspaces |
| AD4 | Telemetry? | None from `ggl` or the MCP server. Inside VS Code only what exists for settings and commands | Count commands, with its own consent work |
| AD5 | May an agent save a checkpoint without a click (idea 23)? | No. Saving and restoring both open a dialog | Saving without a click |
| AD6 | Which agent interfaces may write? | None writes a repository. Writes happen only in the VS Code window after our dialog | — |
| AD7 | Engine or Git CLI for the command? | Git CLI first in every slice. The engine only where a slice says so, for a trusted repository, with a CLI parity test | Engine first |

Limit of AD1, to say in the README: an agent that has a raw shell can run Git
itself, and could type the confirmation. The gate protects clients that only
have our tools, and stops accidental reads of a repository nobody looked at. It
is not a sandbox.
