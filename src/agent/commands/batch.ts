// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";

import {
  AgentError,
  ANSWER_LIMIT_BYTES,
  type Answer,
  answerEnvelope,
  type Envelope,
  errorEnvelope,
  printable,
  toJson
} from "../envelope";
import { resolveRepo } from "../repo";
import { isTrusted } from "../trust";
import type { Command, CommandContext, CommandInput } from "./types";

export const MAX_QUESTIONS = 10;
export const QUESTIONS_AT_ONCE = 4;

/** Room kept for the outer answer, its limits and the notes on answers left out. */
const RESERVE_BYTES = 8 * 1024;

/** What `questions` is over MCP; on the command line it is the same list as JSON text. */
export const questionsSchema = {
  type: "array",
  description: `1 to ${MAX_QUESTIONS} questions about the repository, answered in this order`,
  minItems: 1,
  maxItems: MAX_QUESTIONS,
  items: {
    type: "object",
    description: "A tool name as `command`, with that tool's arguments except `repo`",
    properties: { command: { type: "string" } },
    required: ["command"]
  }
} as const;

/** The registry's lookup and input check, handed in so that the two files do not import each other. */
export type Registry = {
  find: (name: string) => Command;
  check: (command: Command, raw: unknown) => CommandInput;
};

export type BatchData = { answers: Envelope[] };

function parseQuestions(text: string): unknown[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new AgentError("bad_input", "The questions are not valid JSON.");
  }
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_QUESTIONS) {
    throw new AgentError("bad_input", `Give a list of 1 to ${MAX_QUESTIONS} questions.`);
  }
  return value;
}

/** Answers one question; whatever goes wrong with it becomes its own answer. */
async function answerOne(
  registry: Registry,
  context: CommandContext,
  root: string,
  question: unknown
): Promise<Envelope> {
  let name = "unknown";
  try {
    if (typeof question !== "object" || question === null || Array.isArray(question)) {
      throw new AgentError("bad_input", "A question must be an object.");
    }
    const { command: asked, ...fields } = question as Record<string, unknown>;
    if (typeof asked !== "string") {
      throw new AgentError("bad_input", "A question needs a command.");
    }
    name = asked.slice(0, 100);
    const command = registry.find(asked);
    // What an MCP client may not ask on its own, it may not ask here either.
    if (!command.mcp || command.asksPerson || command.name === "batch") {
      throw new AgentError("bad_input", `batch cannot run this command: ${command.name}`);
    }
    if (Object.hasOwn(fields, "repo")) {
      throw new AgentError("bad_input", "A batch is about one repository; name it once.");
    }
    const input = registry.check(command, { ...fields, repo: root });
    return answerEnvelope(command.name, await command.run(context, input));
  } catch (error: unknown) {
    return errorEnvelope(name, error);
  }
}

/** Keeps the smallest answers first, so that as many as possible fit the limit. */
function fitAnswers(answers: Envelope[]): Answer & { data: BatchData } {
  const sized = answers
    .map((answer, index) => ({ answer, index, size: Buffer.byteLength(toJson(answer), "utf8") }))
    .sort((a, b) => a.size - b.size);
  const fitted = [...answers];
  const limits: string[] = [];
  let room = ANSWER_LIMIT_BYTES - RESERVE_BYTES;
  for (const { answer, index, size } of sized) {
    if (size <= room) {
      room -= size;
      continue;
    }
    fitted[index] = errorEnvelope(
      answer.command,
      new AgentError("failed", "The answer did not fit; ask this question on its own.")
    );
    limits.push(`answers[${index}]: left out to keep the answer under 64 KiB`);
  }
  return { repo: null, data: { answers: fitted }, limits: limits.sort() };
}

async function batch(
  registry: Registry,
  context: CommandContext,
  start: string,
  questions: unknown[]
): Promise<Answer> {
  // Checked once for the whole request; each question checks again for itself.
  const repo = await resolveRepo(start, context.gitBinary);
  if (!isTrusted(repo.commonDir)) {
    throw new AgentError(
      "untrusted",
      `This repository is not trusted: ${repo.root}. A person can allow it with: ggl trust`
    );
  }
  const answers = new Array<Envelope>(questions.length);
  let next = 0;
  const work = async () => {
    while (next < questions.length) {
      const index = next++;
      answers[index] = await answerOne(registry, context, repo.root, questions[index]);
    }
  };
  await Promise.all(Array.from({ length: QUESTIONS_AT_ONCE }, work));
  return { ...fitAnswers(answers), repo: { root: repo.root, commonDir: repo.commonDir } };
}

function answerLines(registry: Registry, answer: Envelope, index: number): string[] {
  const title = `question ${index + 1}: ${printable(answer.command)}`;
  if (answer.error !== null) return [`${title}: failed: ${printable(answer.error.message)}`];
  return [
    title,
    ...registry
      .find(answer.command)
      .text(answer.data)
      .map((line) => `  ${line}`),
    ...answer.limits.map((limit) => `  limit: ${printable(limit)}`)
  ];
}

export function createBatchCommand(registry: Registry): Command {
  return {
    name: "batch",
    summary: "Several questions about one repository at once, each with its own answer or error",
    input: {
      repo: { type: "string", description: "A folder of the repository (default: here)" },
      questions: {
        type: "string",
        description: `JSON list of 1 to ${MAX_QUESTIONS} questions, such as [{"command":"brief"}]`
      }
    },
    mcp: true,
    validate(input) {
      if (typeof input.questions !== "string") {
        throw new AgentError("bad_input", "batch needs questions.");
      }
      parseQuestions(input.questions);
    },
    run(context, input) {
      const start = typeof input.repo === "string" ? input.repo : ".";
      return batch(
        registry,
        context,
        path.resolve(context.cwd, start),
        parseQuestions(String(input.questions))
      );
    },
    text(data) {
      return (data as BatchData).answers.flatMap((answer, index) =>
        answerLines(registry, answer, index)
      );
    }
  };
}
