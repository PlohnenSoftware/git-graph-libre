// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `ggl policy`: what applies, accepting the file, and revoking that. Both can
 * loosen the rules, so only a person on a terminal does them: no MCP client is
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
  removeAccepted,
  storeAccepted,
  visible
} from "../policy";
import { type AgentRepo, resolveRepo } from "../repo";
import { isTrusted } from "../trust";
import type { Command, CommandContext } from "./types";

type PolicyData = {
  action: "show" | "accepted" | "revoked";
  file: "absent" | "ok" | "refused";
  fileProblem: string | null;
  fileRules: PolicyRules | null;
  accepted: PolicyRules | null;
  /** Something was accepted, but can't be read. */
  acceptedDamaged: boolean;
  acceptedAt: string | null;
  differs: boolean;
};

/** Why the repository's policy file is not read, or null when it is. */
function unreadFile(repo: AgentRepo): string | null {
  if (repo.bare) return "bare repository: no policy file is read";
  return isTrusted(repo.commonDir) ? null : "not trusted: no policy file is read";
}

function show(repo: AgentRepo): Answer {
  const accepted = readAccepted(repo.commonDir);
  const unread = unreadFile(repo);
  const file = unread === null ? readPolicyFile(repo.root) : ({ state: "absent" } as const);
  const limits = unread === null ? [] : [unread];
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

/** What a person types to agree: at the root of a drive the folder has no name. */
export function nameToType(root: string): string {
  return path.basename(root) || root;
}

const listed = (rules: PolicyRules) => describeRules(rules).map((line) => `  ${visible(line)}`);

function question(repo: AgentRepo, rules: PolicyRules): string {
  const accepted = readAccepted(repo.commonDir);
  if (accepted.state === "damaged") {
    throw new AgentError(
      "failed",
      `What was accepted before can't be read: ${accepted.file}. Fix it, or use ggl policy revoke first.`
    );
  }
  return [
    `Repository: ${visible(repo.root)}`,
    ...(accepted.state === "ok" ? ["Accepted until now:", ...listed(accepted.rules)] : []),
    `Rules of ${POLICY_FILE}:`,
    ...listed(rules),
    "They replace what was accepted, and apply to every worktree of this repository.",
    `Type the folder name (${visible(nameToType(repo.root))}) to accept them: `
  ].join("\n");
}

function needsPerson(context: CommandContext, done: string): void {
  if (context.isTerminal) return;
  throw new AgentError("failed", `A policy can only be ${done} by a person on a terminal.`);
}

const answer = (repo: AgentRepo, action: PolicyData["action"]): Answer => {
  const shown = show(repo);
  return { ...shown, data: { ...(shown.data as PolicyData), action } };
};

async function accept(context: CommandContext, start: unknown): Promise<Answer> {
  needsPerson(context, "accepted");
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
  return answer(repo, "accepted");
}

/**
 * The way back from accepting that needs no other file: also from a record that
 * is damaged, and also when the repository is no longer trusted, since only our
 * own record is read and deleted.
 */
async function revoke(context: CommandContext, start: unknown): Promise<Answer> {
  needsPerson(context, "revoked");
  const folder = path.resolve(context.cwd, typeof start === "string" ? start : ".");
  const repo = await resolveRepo(folder, context.gitBinary);
  const accepted = readAccepted(repo.commonDir);
  if (accepted.state === "none") throw new AgentError("failed", "Nothing was accepted here.");
  const typed = await context.ask(
    [
      `Repository: ${visible(repo.root)}`,
      ...(accepted.state === "ok"
        ? ["Accepted until now:", ...listed(accepted.rules)]
        : [`What was accepted can't be read: ${visible(accepted.file)}`]),
      `That ends for every worktree of this repository. The rules in a ${POLICY_FILE} still apply to its worktree.`,
      `Type the folder name (${visible(nameToType(repo.root))}) to revoke it: `
    ].join("\n")
  );
  if (typed.trim() !== nameToType(repo.root)) {
    throw new AgentError("failed", "The name does not match. Nothing was revoked.");
  }
  // Only what was shown.
  if (JSON.stringify(readAccepted(repo.commonDir)) !== JSON.stringify(accepted)) {
    throw new AgentError("failed", "What was accepted has just changed. Nothing was revoked.");
  }
  removeAccepted(repo.commonDir);
  return answer(repo, "revoked");
}

function lines(value: unknown): string[] {
  const data = value as PolicyData;
  const titled = (title: string, rules: PolicyRules | null) =>
    rules === null ? [] : [title, ...listed(rules)];
  let file = data.file === "ok" ? "present" : "absent";
  if (data.fileProblem !== null) file = `refused: ${printable(data.fileProblem)}`;
  return [
    ...(data.action === "show" ? [] : [data.action]),
    `file: ${file}${data.differs ? ", differs from the accepted one" : ""}`,
    ...(data.accepted === null
      ? [data.acceptedDamaged ? "accepted: can't be read" : "accepted: nothing"]
      : []),
    ...titled(`accepted (${data.acceptedAt}):`, data.accepted),
    ...(data.differs || data.accepted === null ? titled("in the file:", data.fileRules) : [])
  ];
}

export const policyCommand: Command = {
  name: "policy",
  summary:
    "Show the safety policy, or accept the repository's policy file or revoke that (on a terminal)",
  input: {
    repo: { type: "string", description: "A folder of the repository (default: here)" },
    action: { type: "string", description: "show (default), accept or revoke" }
  },
  positional: "action",
  mcp: false,
  validate(input) {
    if (!["show", "accept", "revoke", undefined].includes(input.action as string | undefined)) {
      throw new AgentError("bad_input", "policy takes show, accept or revoke.");
    }
  },
  async run(context, input) {
    if (input.action === "accept") return accept(context, input.repo);
    if (input.action === "revoke") return revoke(context, input.repo);
    return show((await openTrustedRepo(context, input.repo)).repo);
  },
  text: lines
};
