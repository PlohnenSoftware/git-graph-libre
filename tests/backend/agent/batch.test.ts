// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { checkInput, findCommand } from "@/agent/commands";
import { createBatchCommand, QUESTIONS_AT_ONCE, type Registry } from "@/agent/commands/batch";
import type { Command, CommandContext } from "@/agent/commands/types";
import { ANSWER_LIMIT_BYTES, type Envelope, toJson } from "@/agent/envelope";
import { resolveGitBinary } from "@/agent/git";

import { commit, gglJson, isolate, newRepo, tempDir, trust } from "./fixture";

isolate();

function answersOf(envelope: Envelope): Envelope[] {
  return (envelope.data as { answers: Envelope[] }).answers;
}

async function trustedRepo(): Promise<string> {
  const repo = newRepo();
  commit(repo, "a.txt", "a\n", "first");
  await trust(repo);
  return repo;
}

function batch(repo: string, questions: unknown) {
  return gglJson(["batch", "--questions", JSON.stringify(questions)], repo);
}

/** A batch over one made-up command, to watch how it runs and fits its questions. */
function fakeBatch(run: (index: number) => Promise<unknown>) {
  const fake: Command = {
    name: "fake",
    summary: "",
    input: {
      repo: { type: "string", description: "" },
      path: { type: "string", description: "" }
    },
    mcp: true,
    validate() {},
    run: async (_context, input) => ({
      repo: null,
      data: await run(Number(input.path)),
      limits: []
    }),
    text: () => []
  };
  const registry: Registry = { find: () => fake, check: checkInput };
  return createBatchCommand(registry);
}

function context(cwd: string): CommandContext {
  return {
    cwd,
    gitBinary: resolveGitBinary(undefined),
    isTerminal: false,
    ask: () => Promise.resolve("")
  };
}

function questions(count: number): string {
  return JSON.stringify(
    Array.from({ length: count }, (_, index) => ({ command: "fake", path: String(index) }))
  );
}

describe("batch", () => {
  it("answers every question although others fail, in the order asked", async () => {
    const repo = await trustedRepo();
    const result = await batch(repo, [
      { command: "brief" },
      { command: "nonsense" },
      { command: "trust" },
      { command: "batch", questions: "[]" },
      { command: "brief", repo: tempDir() },
      { command: "brief", extra: true },
      "brief",
      {},
      { command: "brief" }
    ]);
    expect(result.code).toBe(0);
    expect(result.envelope).toMatchObject({ ok: true, command: "batch" });
    expect(result.envelope.repo?.root).toBeTruthy();
    const answers = answersOf(result.envelope);
    expect(answers.map((answer) => [answer.command, answer.error?.code ?? "ok"])).toEqual([
      ["brief", "ok"],
      ["nonsense", "bad_input"],
      ["trust", "bad_input"],
      ["batch", "bad_input"],
      ["brief", "bad_input"],
      ["brief", "bad_input"],
      ["unknown", "bad_input"],
      ["unknown", "bad_input"],
      ["brief", "ok"]
    ]);
    expect(answers[0].data).toHaveProperty(["commits", 0, "subject"], "first");
  });

  it("prints each answer as text", async () => {
    const repo = await trustedRepo();
    const { findCommand: find } = await import("@/agent/commands");
    const result = await batch(repo, [{ command: "brief" }, { command: "nonsense" }]);
    const text = find("batch").text(result.envelope.data).join("\n");
    expect(text).toContain("question 1: brief\n  branch: ");
    expect(text).toContain("question 2: nonsense: failed: Unknown command: nonsense");
  });

  it.each([
    ["not json"],
    ["{}"],
    ["[]"],
    [JSON.stringify(Array.from({ length: 11 }, () => ({ command: "brief" })))]
  ])("refuses the whole request for %s", async (text) => {
    const result = await gglJson(["batch", "--questions", text], await trustedRepo());
    expect(result.code).toBe(2);
  });

  it("needs questions", async () => {
    expect((await gglJson(["batch"], await trustedRepo())).code).toBe(2);
  });

  it("refuses an untrusted repository as a whole", async () => {
    const result = await batch(newRepo(), [{ command: "brief" }]);
    expect(result.code).toBe(3);
    expect(result.envelope.data).toBeNull();
  });

  it("runs four questions at a time", async () => {
    const repo = await trustedRepo();
    let active = 0;
    let most = 0;
    const command = fakeBatch(async () => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active--;
      return {};
    });
    await command.run(context(repo), { questions: questions(10) });
    expect(most).toBe(QUESTIONS_AT_ONCE);
  });

  it("leaves out the largest answers and says so", async () => {
    const repo = await trustedRepo();
    const big = Array.from({ length: 35 }, () => "x".repeat(900));
    const command = fakeBatch((index) => Promise.resolve(index === 1 ? ["small"] : big));
    const answer = await command.run(context(repo), { questions: questions(3) });
    const answers = (answer.data as { answers: Envelope[] }).answers;
    expect(answers.map((entry) => entry.ok).filter((ok) => !ok)).toHaveLength(1);
    expect(answers[1].data).toEqual(["small"]);
    const left = answers.findIndex((entry) => !entry.ok);
    expect(answers[left].error?.message).toContain("on its own");
    expect(answer.limits).toEqual([`answers[${left}]: left out to keep the answer under 64 KiB`]);
    const bytes = answers.reduce((sum, entry) => sum + Buffer.byteLength(toJson(entry)), 0);
    expect(bytes).toBeLessThan(ANSWER_LIMIT_BYTES);
  });

  it("is offered beside brief", () => {
    expect(findCommand("batch").mcp).toBe(true);
  });
});
