// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `ggl policy`: what applies, and accepting the file. Accepting is what can
 * loosen the rules, so only a person on a terminal does it: no MCP client is
 * offered this command, and no option or piped input answers for the person.
 */

import * as path from "node:path";

import { openTrustedRepo } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import {
  describeRules,
  POLICY_FILE,
  type PolicyRules,
  readAccepted,
  readPolicyFile,
  storeAccepted,
  visible
} from "../policy";
import type { AgentRepo } from "../repo";
import type { Command, CommandContext } from "./types";

type PolicyData = {
  action: "show" | "accepted";
  file: "absent" | "ok" | "refused";
  fileProblem: string | null;
  fileRules: PolicyRules | null;
  accepted: PolicyRules | null;
  /** Something was accepted, but can't be read. */
  acceptedDamaged: boolean;
  acceptedAt: string | null;
  differs: boolean;
};

function show(repo: AgentRepo): Answer {
  const accepted = readAccepted(repo.commonDir);
  const file = repo.bare ? ({ state: "absent" } as const) : readPolicyFile(repo.root);
  const limits = repo.bare ? ["bare repository: no policy file is read"] : [];
  if (accepted.state === "damaged") {
    limits.push(`what was accepted can't be read, so every check refuses: ${accepted.file}`);
  }
  const data: PolicyData = {
    action: "show",
    file: file.state,
    fileProblem: file.state === "refused" ? file.reason : null,
    fileRules: file.state === "ok" ? file.rules : null,
    accepted: accepted.state === "ok" ? accepted.rules : null,
    acceptedDamaged: accepted.state === "damaged",
    acceptedAt: accepted.state === "ok" ? accepted.acceptedAt : null,
    differs: accepted.state === "ok" && (file.state !== "ok" || file.hash !== accepted.hash)
  };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

/** What a person types to accept: at the root of a drive the folder has no name. */
export function nameToType(root: string): string {
  return path.basename(root) || root;
}

function question(repo: AgentRepo, rules: PolicyRules): string {
  const accepted = readAccepted(repo.commonDir);
  if (accepted.state === "damaged") {
    throw new AgentError(
      "failed",
      `What was accepted before can't be read: ${accepted.file}. Fix or delete it first.`
    );
  }
  const listed = (of: PolicyRules) => describeRules(of).map((line) => `  ${visible(line)}`);
  return [
    `Repository: ${visible(repo.root)}`,
    ...(accepted.state === "ok" ? ["Accepted until now:", ...listed(accepted.rules)] : []),
    `Rules of ${POLICY_FILE}:`,
    ...listed(rules),
    "They replace what was accepted, and apply to every worktree of this repository.",
    `Type the folder name (${visible(nameToType(repo.root))}) to accept them: `
  ].join("\n");
}

async function accept(context: CommandContext, start: unknown): Promise<Answer> {
  if (!context.isTerminal) {
    throw new AgentError("failed", "A policy can only be accepted by a person on a terminal.");
  }
  const { repo } = await openTrustedRepo(context, start);
  if (repo.bare) {
    throw new AgentError("failed", "A bare repository has no file to accept; use a worktree.");
  }
  // Read once: what is shown is what is stored.
  const file = readPolicyFile(repo.root);
  if (file.state === "absent") throw new AgentError("failed", `There is no ${POLICY_FILE} here.`);
  if (file.state === "refused") throw new AgentError("failed", visible(file.reason));
  const typed = await context.ask(question(repo, file.rules));
  if (typed.trim() !== nameToType(repo.root)) {
    throw new AgentError("failed", "The name does not match. Nothing was accepted.");
  }
  storeAccepted(repo.commonDir, file);
  const shown = show(repo);
  return { ...shown, data: { ...(shown.data as PolicyData), action: "accepted" } };
}

function lines(value: unknown): string[] {
  const data = value as PolicyData;
  const listed = (title: string, rules: PolicyRules | null) =>
    rules === null ? [] : [title, ...describeRules(rules).map((line) => `  ${visible(line)}`)];
  let file = data.file === "ok" ? "present" : "absent";
  if (data.fileProblem !== null) file = `refused: ${printable(data.fileProblem)}`;
  return [
    ...(data.action === "accepted" ? ["accepted"] : []),
    `file: ${file}${data.differs ? ", differs from the accepted one" : ""}`,
    ...(data.accepted === null
      ? [data.acceptedDamaged ? "accepted: can't be read" : "accepted: nothing"]
      : []),
    ...listed(`accepted (${data.acceptedAt}):`, data.accepted),
    ...(data.differs || data.accepted === null ? listed("in the file:", data.fileRules) : [])
  ];
}

export const policyCommand: Command = {
  name: "policy",
  summary: "Show the safety policy, or accept the repository's policy file (on a terminal)",
  input: {
    repo: { type: "string", description: "A folder of the repository (default: here)" },
    action: { type: "string", description: "show (default) or accept" }
  },
  positional: "action",
  mcp: false,
  validate(input) {
    if (input.action !== undefined && input.action !== "show" && input.action !== "accept") {
      throw new AgentError("bad_input", "policy takes show or accept.");
    }
  },
  async run(context, input) {
    if (input.action === "accept") return accept(context, input.repo);
    return show((await openTrustedRepo(context, input.repo)).repo);
  },
  text: lines
};
