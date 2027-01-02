// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Sends a commit with exact hunks to the one window that has the worktree
 * open, where a dialog shows the message and every hunk. A person commits
 * it there or closes it; this command commits nothing and does not wait.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import { checkCommitPatch, parseStage } from "@/backend/actions/commitProposal";

import { askWindows, type Survey, sendCommitProposal } from "../channel/client";
import type { StatusAnswer } from "../channel/protocol";
import { openTrustedRepo } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { type AgentGit, describeFailure } from "../git";
import {
  buildPatch,
  type CommitFile,
  type CommitFileInput,
  type CommitProposal,
  commitIndexConflict,
  indexConflictText,
  parseCommitFiles,
  parseCommitMessage,
  readHeadEntries,
  readPlace,
  settleCommitFiles
} from "../proposal";
import type { AgentRepo } from "../repo";
import { readOperation } from "./briefSections";
import type { Command, CommandContext, CommandInput } from "./types";
import { notFound, REFUSAL_TEXTS, unheard } from "./windowNotes";

export type CommitProposalData = {
  /** For `ggl window proposal --id`. */
  proposal: string;
  /** The person sees it. Nothing has been committed. */
  state: "shown";
  worktree: string;
  /** Full ref name, or null for a detached HEAD. */
  branch: string | null;
  /** Null before the first commit. */
  head: string | null;
  files: string[];
  hunks: number;
  uncommittedChanges: boolean;
};

const INPUT_LIMIT_BYTES = 1024 * 1024;

function decodeText(bytes: Buffer, what: string): string {
  const [first, second] = bytes;
  try {
    if (first === 0xfe && second === 0xff) return decodeText(Buffer.from(bytes).swap16(), what);
    const encoding = first === 0xff && second === 0xfe ? "utf-16le" : "utf-8";
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new AgentError("bad_input", `The ${what} is neither UTF-8 nor UTF-16 text.`);
  }
}

async function readSource(
  context: CommandContext,
  direct: unknown,
  fileField: unknown,
  what: string
): Promise<string> {
  if (direct !== undefined && direct !== "-") {
    const text = String(direct);
    if (Buffer.byteLength(text, "utf8") > INPUT_LIMIT_BYTES) {
      throw new AgentError("bad_input", `The ${what} is too long.`);
    }
    return text;
  }
  const file = direct === "-" ? "-" : fileField;
  if (file === "-") {
    if (context.readStdin === undefined) {
      throw new AgentError("bad_input", "Standard input is not available here.");
    }
    return decodeText(await context.readStdin(), what);
  }
  let bytes: Buffer;
  try {
    const full = path.resolve(context.cwd, String(file));
    if (fs.statSync(full).size > INPUT_LIMIT_BYTES) {
      throw new AgentError("bad_input", `The ${what} is too long.`);
    }
    bytes = fs.readFileSync(full);
  } catch (error: unknown) {
    if (error instanceof AgentError) throw error;
    throw new AgentError("bad_input", `The ${what} file could not be read.`);
  }
  return decodeText(bytes, what);
}

function parseFilesText(text: string): CommitFileInput[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new AgentError("bad_input", "The files are not valid JSON.");
  }
  const files = parseCommitFiles(value);
  if (typeof files === "string") throw new AgentError("bad_input", files);
  return files;
}

function checkedMessage(text: string): string {
  const message = parseCommitMessage(text);
  if (message === null) {
    throw new AgentError(
      "bad_input",
      "The message is empty, too long, or not text that Git can store."
    );
  }
  return message;
}

async function buildProposal(
  context: CommandContext,
  repo: AgentRepo,
  git: AgentGit,
  input: CommandInput
): Promise<CommitProposal> {
  const operation = readOperation(repo.gitDir);
  if (operation !== null) {
    throw new AgentError(
      "bad_input",
      `A ${operation.kind} is in progress in this worktree; finish it first.`
    );
  }
  const [messageText, filesText] = await Promise.all([
    readSource(context, input.message, input["message-file"], "message"),
    readSource(context, input.files, input["files-file"], "files")
  ]);
  const message = checkedMessage(messageText);
  const inputs = parseFilesText(filesText);
  // The window and the commit ignore replace refs, so the plan is made
  // against the real objects here too.
  const realGit: AgentGit = (args) => git(["--no-replace-objects", ...args]);
  const { head, branch } = await readPlace(realGit, { commit: null, ref: null });
  const paths = inputs.flatMap((file) =>
    [file.oldPath, file.newPath].filter((name): name is string => name !== null)
  );
  const index = parseStage(await realGit(["ls-files", "-v", "-s", "-z"]));
  const entries = await readHeadEntries(realGit, head, [...paths, ...index.keys()]);
  const settled = settleCommitFiles(inputs, entries);
  if (typeof settled === "string") throw new AgentError("bad_input", settled);
  const conflict = commitIndexConflict(settled, index, entries);
  if (conflict !== null) {
    throw new AgentError("bad_input", indexConflictText(conflict));
  }
  try {
    buildPatch(settled);
  } catch (error: unknown) {
    throw new AgentError("bad_input", error instanceof Error ? error.message : String(error));
  }
  try {
    await checkCommitPatch({ repo: repo.root, binary: context.gitBinary, head, files: settled });
  } catch (error: unknown) {
    const detail = describeFailure(error).replace(/\.+$/, "");
    throw new AgentError(
      "bad_input",
      `The hunks do not apply to HEAD: ${detail}. Make a new plan from diff.`
    );
  }
  const { commonDir, root: worktree } = repo;
  return { commonDir, worktree, head, branch, message, files: settled };
}

/** The only window that has this worktree open. It is never picked from several. */
function pickWindow(found: Survey<StatusAnswer>, worktree: string): string {
  const matching = found.answers.filter(({ answer }) => answer.worktree);
  const notes = [
    ...unheard(found),
    ...(found.answers.some(({ answer }) => answer.total > 0)
      ? ["another worktree of this repository is open in a window"]
      : notFound(found.passedOver))
  ];
  if (matching.length === 0) {
    throw new AgentError(
      "failed",
      `No open window shows this worktree: ${worktree}. Nothing was sent. (${notes.join("; ")})`
    );
  }
  if (matching.length > 1) {
    throw new AgentError(
      "failed",
      `${matching.length} open windows show this worktree: ${worktree}. Nothing was sent; the person has to close it in all but one.`
    );
  }
  return matching[0].window;
}

async function propose(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  if (repo.bare)
    throw new AgentError("bad_input", "A bare repository has no worktree to commit in.");
  const proposal = await buildProposal(context, repo, git, input);
  const { commonDir, worktree, branch, head, files } = proposal;
  const found = await askWindows({ request: "status", commonDir, worktree });
  const reply = await sendCommitProposal(pickWindow(found, worktree), {
    request: "propose-commit",
    ...proposal
  });
  if (reply === "silent" || reply === "nobody") {
    throw new AgentError(
      "failed",
      "The window did not answer. The commit may still be on its screen; ask the person."
    );
  }
  if ("refused" in reply) {
    throw new AgentError(
      "failed",
      `The window did not show the commit: ${REFUSAL_TEXTS[reply.refused]}.`
    );
  }
  const data: CommitProposalData = {
    proposal: reply.id,
    state: "shown",
    worktree,
    branch,
    head,
    files: files.map((file: CommitFile) => file.newPath ?? file.oldPath ?? ""),
    hunks: files.reduce((total, file) => total + file.hunks.length, 0),
    uncommittedChanges: reply.uncommittedChanges
  };
  return { repo: { root: repo.root, commonDir }, data, limits: unheard(found) };
}

export const proposeCommitCommand: Command = {
  name: "propose-commit",
  summary:
    "Show a commit with exact hunks against HEAD to the person in the open VS Code window with this worktree; only they can commit it, so the answer never means that it ran",
  input: {
    repo: { type: "string", description: "A folder of the worktree (default: here)" },
    message: {
      type: "string",
      description: "The whole commit message; - reads it from standard input"
    },
    "message-file": {
      type: "string",
      description:
        "Read the commit message from this file instead of message (- for standard input)"
    },
    files: {
      type: "string",
      description:
        'JSON list of files with exact hunks against HEAD, such as [{"oldPath":"a.txt","newPath":"a.txt","hunks":[{"header":"@@ -1,3 +1,3 @@","lines":[" one","-two","+TWO"," three"]}]}]; - reads the list from standard input'
    },
    "files-file": {
      type: "string",
      description: "Read the files JSON list from this file instead of files (- for standard input)"
    }
  },
  mcp: true,
  asksPerson: true,
  validate(input) {
    const messages =
      (input.message === undefined ? 0 : 1) + (input["message-file"] === undefined ? 0 : 1);
    if (messages !== 1) {
      throw new AgentError("bad_input", "Give message, or message-file for a file or -.");
    }
    const sources =
      (input.files === undefined ? 0 : 1) + (input["files-file"] === undefined ? 0 : 1);
    if (sources !== 1) {
      throw new AgentError("bad_input", "Give files, or files-file for a file or -.");
    }
    const fromStdin = (direct: unknown, file: unknown) => direct === "-" || file === "-";
    if (
      fromStdin(input.message, input["message-file"]) &&
      fromStdin(input.files, input["files-file"])
    ) {
      throw new AgentError(
        "bad_input",
        "Only one of message and files can come from standard input."
      );
    }
    if (input.message !== undefined && input.message !== "-") checkedMessage(String(input.message));
    if (input.files !== undefined && input.files !== "-") parseFilesText(String(input.files));
  },
  run: propose,
  text(value) {
    const data = value as CommitProposalData;
    return [
      `proposal ${data.proposal}: shown to the person. Nothing has been committed.`,
      `worktree: ${printable(data.worktree)}`,
      `branch: ${data.branch === null ? "detached HEAD" : printable(data.branch)}`,
      `files: ${data.files.map(printable).join(", ")} (${data.hunks} hunks)`,
      ...(data.uncommittedChanges
        ? ["uncommitted changes: they stay as they are; only the shown hunks would be committed"]
        : []),
      `What became of it: ggl window proposal --id ${data.proposal}`
    ];
  }
};
