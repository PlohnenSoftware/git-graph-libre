// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";

import { canonicalizePath } from "@/backend/utils/git";

import { AgentError, type Answer, printable } from "../envelope";
import { type AgentRepo, resolveRepo } from "../repo";
import { addTrust, readTrustList, removeTrust } from "../trust";
import type { Command, CommandContext, CommandInput } from "./types";

type TrustData = {
  action: "list" | "added" | "removed";
  repositories: string[];
};

function list(): Answer {
  const { file, repositories, damaged } = readTrustList();
  const limits = damaged ? [`the trust list is damaged and trusts nothing: ${file}`] : [];
  const data: TrustData = { action: "list", repositories };
  return { repo: null, data, limits };
}

async function add(context: CommandContext, start: string): Promise<Answer> {
  if (!context.isTerminal) {
    throw new AgentError("failed", "Trust can only be given by a person on a terminal.");
  }
  const repo: AgentRepo = await resolveRepo(start, context.gitBinary);
  const name = path.basename(repo.root);
  const typed = await context.ask(
    [
      `Repository: ${printable(repo.root)}`,
      `Git folder: ${printable(repo.commonDir)}`,
      "Its Git configuration can start programs. Trusting it covers all its worktrees.",
      `Type the folder name (${printable(name)}) to trust it: `
    ].join("\n")
  );
  if (typed.trim() !== name) {
    throw new AgentError("failed", "The name does not match. Nothing was trusted.");
  }
  addTrust(repo.commonDir);
  const data: TrustData = { action: "added", repositories: [repo.commonDir] };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits: [] };
}

/** A repository that is gone can still be removed by the path it had. */
async function removalCandidates(context: CommandContext, start: string): Promise<string[]> {
  try {
    const repo = await resolveRepo(start, context.gitBinary);
    return [repo.commonDir];
  } catch (error: unknown) {
    if (!(error instanceof AgentError)) throw error;
    return [await canonicalizePath(start), await canonicalizePath(path.join(start, ".git"))];
  }
}

async function remove(context: CommandContext, start: string): Promise<Answer> {
  const removed = removeTrust(await removalCandidates(context, start));
  if (removed === null) throw new AgentError("failed", "That repository is not on the trust list.");
  const data: TrustData = { action: "removed", repositories: [removed] };
  return { repo: null, data, limits: [] };
}

export const trustCommand: Command = {
  name: "trust",
  summary: "Allow ggl to read a repository, list the allowed ones, or remove one",
  input: {
    path: { type: "string", description: "A folder of the repository (default: here)" },
    list: { type: "boolean", description: "List the trusted repositories" },
    remove: { type: "boolean", description: "Remove the repository from the list" }
  },
  positional: "path",
  mcp: false,
  validate(input: CommandInput) {
    if (input.list && (input.remove || input.path !== undefined)) {
      throw new AgentError("bad_input", "--list takes no other argument.");
    }
  },
  run(context, input) {
    if (input.list) return Promise.resolve(list());
    const start = path.resolve(context.cwd, typeof input.path === "string" ? input.path : ".");
    return input.remove ? remove(context, start) : add(context, start);
  },
  text(data) {
    const { action, repositories } = data as TrustData;
    if (action !== "list") {
      return repositories.map((entry) => `${action}: ${printable(entry)}`);
    }
    return repositories.length === 0 ? ["No trusted repositories."] : repositories.map(printable);
  }
};
