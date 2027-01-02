// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import * as esbuild from "esbuild";
import { describe, expect, it } from "vitest";

import { checkInput, commands, findCommand } from "@/agent/commands";

import { git } from "../helpers";
import { ggl, gglJson, isolate, newRepo, tempDir, trust } from "./fixture";

isolate();

describe("the command line", () => {
  it.each([
    [["nonsense"]],
    [["brief", "--upload-pack=x"]],
    [["brief", "HEAD"]],
    [["brief", "--repo"]],
    [["brief", "--repo", "--json"]],
    [["brief", "--repo=a", "--repo=b"]],
    [["trust", "--list=yes"]],
    [["trust", "--list", "--remove"]],
    [["brief", "--git", "./git"]]
  ])("refuses %j as bad input", async (argv) => {
    const result = await gglJson(argv, tempDir());
    expect(result.code).toBe(2);
    expect(result.envelope).toMatchObject({
      schema: 1,
      ok: false,
      command: argv[0],
      data: null,
      error: { code: "bad_input" }
    });
  });

  it("checks field names and types at runtime", () => {
    const brief = findCommand("brief");
    expect(() => checkInput(brief, { repo: 1 })).toThrow("Not a valid value");
    expect(() => checkInput(brief, { toString: "x" })).toThrow("Unknown field");
    expect(() => checkInput(brief, ["x"])).toThrow("must be an object");
    expect(() => checkInput(brief, { repo: "a\0b" })).toThrow("Not a valid value");
  });

  it("never offers trust or policy to an MCP client", () => {
    expect(commands.filter((command) => command.mcp).map((command) => command.name)).toEqual([
      "brief",
      "diff",
      "show",
      "batch",
      "conflict-packet",
      "conflicts",
      "overlap",
      "ancestry",
      "contribution",
      "handoff",
      "changes",
      "search",
      "why",
      "lost",
      "check",
      "window",
      "propose-rebase",
      "propose-commit",
      "checkpoint"
    ]);
  });

  it("prints usage", async () => {
    expect(await ggl(["--help"], tempDir())).toMatchObject({
      code: 0,
      out: expect.stringContaining("brief")
    });
    expect((await ggl([], tempDir())).code).toBe(2);
  });

  it("keeps terminal escapes and URL credentials out of what it prints", async () => {
    const repo = newRepo();
    await trust(repo);
    const subject = "red\u001b[31m \u009b2J \u202eback https://user:secret@example.com/x";
    git(["commit", "--allow-empty", "-m", subject], repo);
    const text = (await ggl(["brief"], repo)).out;
    const json = (await ggl(["brief", "--json"], repo)).out;
    for (const printed of [text, json]) {
      for (const unsafe of ["\u001b", "\u009b", "\u202e"]) {
        expect(printed).not.toContain(unsafe);
      }
      expect(printed).not.toContain("secret");
      expect(printed).toContain("<redacted>@example.com");
    }
    expect(JSON.parse(json).data.commits[0].subject).toContain("\u001b[31m");
  });
});

describe("the built bundle", () => {
  it("does not load vscode and runs with node", async () => {
    const bundle = path.join(tempDir(), "ggl.js");
    await esbuild.build({
      entryPoints: [path.resolve(__dirname, "../../../src/agent/cli.ts")],
      bundle: true,
      format: "cjs",
      platform: "node",
      target: "node20.18",
      outfile: bundle,
      logLevel: "silent"
    });
    expect(fs.readFileSync(bundle, "utf8")).not.toMatch(/require\(["']vscode["']\)/);
    const repo = newRepo();
    const run = (args: string[]) =>
      cp.spawnSync(process.execPath, [bundle, ...args], {
        cwd: repo,
        encoding: "utf8",
        input: `${path.basename(repo)}\n`
      });

    expect(run(["brief"]).status).toBe(3);
    // Piped input is not a terminal, even with the right name in it.
    expect(run(["trust"]).status).toBe(1);
    await trust(repo);
    const answer = run(["brief", "--json"]);
    expect(answer.stderr).toBe("");
    expect(answer.status).toBe(0);
    expect(JSON.parse(answer.stdout)).toMatchObject({ ok: true, command: "brief" });
  });
});
