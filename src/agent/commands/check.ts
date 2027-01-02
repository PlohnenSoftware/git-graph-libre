// SPDX-License-Identifier: AGPL-3.0-or-later

import { openTrustedRepo } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { OPERATIONS, type Operation } from "../policy";
import { checkStep, RESET_MODES, type ResetMode, type Step, type StepCheck } from "../policyCheck";
import type { Command, CommandContext, CommandInput } from "./types";

export type CheckData = Omit<StepCheck, "limits">;

/** The options each operation takes; another one is refused, not ignored. */
const OPTIONS: Readonly<Record<Operation, readonly string[]>> = {
  commit: ["amend"],
  push: ["branch", "remote", "to", "force", "force-with-lease", "delete"],
  reset: ["target", "mode"],
  rebase: ["target", "onto", "branch", "root", "force-rebase"]
};

const text = (input: CommandInput, name: string) =>
  typeof input[name] === "string" ? (input[name] as string) : undefined;

function operationOf(input: CommandInput): Operation {
  const given = input.operation;
  const found = OPERATIONS.find((operation) => operation === given);
  if (found === undefined) {
    throw new AgentError("bad_input", `check needs an operation: ${OPERATIONS.join(", ")}.`);
  }
  return found;
}

function validate(input: CommandInput): void {
  const operation = operationOf(input);
  const refused = Object.keys(input).find(
    (name) => name !== "repo" && name !== "operation" && !OPTIONS[operation].includes(name)
  );
  if (refused !== undefined) {
    throw new AgentError("bad_input", `check ${operation} takes no ${refused}.`);
  }
  if (input.mode !== undefined && !RESET_MODES.some((mode) => mode === input.mode)) {
    throw new AgentError("bad_input", `mode is one of ${RESET_MODES.join(", ")}.`);
  }
  if (input.force === true && input["force-with-lease"] === true) {
    throw new AgentError("bad_input", "Give --force or --force-with-lease, not both.");
  }
  if (input.delete === true && (input.force === true || input["force-with-lease"] === true)) {
    throw new AgentError("bad_input", "A delete takes no force option.");
  }
  if (input.root === true && (input.target !== undefined || input.onto !== undefined)) {
    throw new AgentError("bad_input", "A root rebase names no target or onto.");
  }
}

function stepOf(input: CommandInput): Step {
  const operation = operationOf(input);
  if (operation === "commit") return { operation, amend: input.amend === true };
  if (operation === "reset") {
    return {
      operation,
      target: text(input, "target"),
      mode: text(input, "mode") as ResetMode | undefined
    };
  }
  const branch = text(input, "branch");
  if (operation === "rebase") {
    return {
      operation,
      branch,
      target: text(input, "target"),
      onto: text(input, "onto"),
      root: input.root === true,
      forceRebase: input["force-rebase"] === true,
      // The window runs a proposed plan with `rebase.updateRefs` off.
      updateRefs: input["force-rebase"] === true ? false : undefined
    };
  }
  let force: "plain" | "lease" | undefined;
  if (input.force === true) force = "plain";
  else if (input["force-with-lease"] === true) force = "lease";
  return {
    operation,
    branch,
    remote: text(input, "remote"),
    to: text(input, "to"),
    force,
    delete: input.delete === true
  };
}

async function check(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo } = await openTrustedRepo(context, input.repo);
  const { limits, ...data } = await checkStep(context.gitBinary, repo, stepOf(input));
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

const POLICY_TEXT: Readonly<Record<CheckData["policy"]["file"], string>> = {
  none: "none",
  accepted: "accepted",
  differs: "the file differs from the accepted one; both apply",
  removed: "the file is gone; the accepted rules apply",
  "not accepted": "the file is not accepted; its rules apply",
  refused: "the file is refused",
  damaged: "what was accepted can't be read",
  "not read": "no file is read here"
};

function lines(value: unknown): string[] {
  const data = value as CheckData;
  return [
    `check ${data.operation}: ${data.verdict}`,
    ...data.reasons.flatMap((reason) => [
      `  ${reason.level} [${reason.rule}${reason.source === undefined ? "" : `, ${reason.source}`}] ${printable(reason.message)}`,
      ...(reason.files ?? []).map((file) => `    ${printable(file)}`),
      ...(reason.more === undefined ? [] : [`    and ${reason.more} more`])
    ]),
    `policy: ${POLICY_TEXT[data.policy.file]}`
  ];
}

export const checkCommand: Command = {
  name: "check",
  summary:
    "Advice before a commit, push, reset or rebase: what speaks against it, by the policy and the repository",
  input: {
    repo: { type: "string", description: "A folder of the repository (default: here)" },
    operation: { type: "string", description: "commit, push, reset or rebase" },
    amend: { type: "boolean", description: "commit: it replaces the last one" },
    branch: { type: "string", description: "push, rebase: the local branch (default: current)" },
    remote: { type: "string", description: "push: the remote (default: as Git chooses)" },
    to: { type: "string", description: "push: the branch on the remote (default: as Git chooses)" },
    force: { type: "boolean", description: "push: with --force" },
    "force-with-lease": { type: "boolean", description: "push: with --force-with-lease" },
    delete: { type: "boolean", description: "push: it deletes the branch on the remote" },
    target: {
      type: "string",
      description: "reset: where to (default: HEAD); rebase: onto what (default: the upstream)"
    },
    mode: { type: "string", description: "reset: soft, mixed (default), hard, merge or keep" },
    onto: { type: "string", description: "rebase: the --onto commit" },
    root: {
      type: "boolean",
      description: "rebase: the whole history (--root); not with target or onto"
    },
    "force-rebase": {
      type: "boolean",
      description:
        "rebase: it rewrites the commits it replays even in place and moves no other branch along, as a proposed plan does (--force-rebase)"
    }
  },
  positional: "operation",
  mcp: true,
  validate,
  run: check,
  text: lines
};
