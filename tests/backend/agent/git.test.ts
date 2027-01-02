// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  createAgentGit,
  describeFailure,
  hardenedArgs,
  hardenedEnvironment,
  readOptional,
  resolveGitBinary
} from "@/agent/git";

import { isolate, newRepo, tempDir } from "./fixture";

isolate();

const gitProgram = () => resolveGitBinary(undefined);
const executable = process.platform === "win32" ? "git.exe" : "git";

describe("agent Git options", () => {
  it("turns off the programs a read could start", () => {
    const args = hardenedArgs(["status"]);
    expect(args.join(" ")).toContain("-c core.fsmonitor=false");
    expect(args.join(" ")).toContain("-c log.showSignature=false");
    expect(args.join(" ")).toContain("core.hooksPath=");
    expect(args).toContain("--no-pager");
    expect(args.at(-1)).toBe("status");
  });

  it("adds the no-diff-program flags to commands that can show a diff", () => {
    for (const command of ["diff", "log", "show"]) {
      const args = hardenedArgs([command, "--stat"]);
      expect(args.slice(-4)).toEqual([command, "--no-ext-diff", "--no-textconv", "--stat"]);
    }
  });

  it("removes inherited GIT variables except the config locations", () => {
    const environment = hardenedEnvironment({
      GIT_DIR: "/elsewhere",
      git_work_tree: "/elsewhere",
      GIT_SSH_COMMAND: "program",
      GIT_CONFIG_GLOBAL: "/config",
      PATH: "/bin"
    });
    expect(Object.keys(environment)).toEqual(
      expect.arrayContaining(["GIT_DIR", "git_work_tree", "GIT_SSH_COMMAND"])
    );
    expect(environment.GIT_DIR).toBeUndefined();
    expect(environment.git_work_tree).toBeUndefined();
    expect(environment.GIT_SSH_COMMAND).toBeUndefined();
    expect(environment).not.toHaveProperty("GIT_CONFIG_GLOBAL");
    expect(environment).toMatchObject({
      GIT_OPTIONAL_LOCKS: "0",
      GIT_TERMINAL_PROMPT: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_ALLOW_PROTOCOL: "none",
      LC_ALL: "C"
    });
  });
});

describe("resolveGitBinary", () => {
  it("looks a plain name up in the absolute folders of PATH only", () => {
    const planted = tempDir();
    fs.writeFileSync(path.join(planted, executable), "");
    const real = tempDir();
    fs.writeFileSync(path.join(real, executable), "");
    const relative = path.relative(process.cwd(), planted);
    const env = { PATH: [".", "", relative, real].join(path.delimiter) };
    expect(resolveGitBinary(undefined, env)).toBe(path.join(real, executable));
  });

  it("takes an absolute path, and GGL_GIT before the default", () => {
    const program = path.join(tempDir(), "my git");
    expect(resolveGitBinary(program, {})).toBe(program);
    expect(resolveGitBinary(undefined, { GGL_GIT: program })).toBe(program);
  });

  it("refuses a relative path and reports a missing program", () => {
    expect(() => resolveGitBinary("./git", {})).toThrow("absolute path");
    expect(() => resolveGitBinary(undefined, { PATH: tempDir() })).toThrow("not found");
  });
});

describe("createAgentGit", () => {
  it("reads the repository of its folder, whatever GIT_DIR says", async () => {
    const repo = newRepo();
    vi.stubEnv("GIT_DIR", path.join(newRepo(), ".git"));
    const git = createAgentGit(gitProgram(), repo);
    const answer = await git(["rev-parse", "--show-toplevel"]);
    expect(answer.trim().toLowerCase()).toBe(repo.toLowerCase());
  });

  it("tells an expected 'none' from a failure", async () => {
    const git = createAgentGit(gitProgram(), newRepo());
    expect(await readOptional(git, ["config", "--get", "no.such-key"])).toBeNull();
    const failure = await readOptional(git, ["rev-parse", "--verify", "nothing"]).catch(
      describeFailure
    );
    expect(failure).toContain("fatal:");
    expect(failure).not.toContain("core.fsmonitor");
  });

  it("says when Git does not answer in time", async () => {
    const git = createAgentGit(gitProgram(), newRepo(), 1);
    const failure = await git(["log"]).then(() => "", describeFailure);
    expect(failure).toBe("Git did not answer within 1 ms");
  });
});
