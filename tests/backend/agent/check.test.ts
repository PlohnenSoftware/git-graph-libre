// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { beforeAll, describe, expect, it, vi } from "vitest";
import { nameToType } from "@/agent/commands/policy";
import { resolveGitBinary } from "@/agent/git";
import {
  acceptedFile,
  describeRules,
  matchesBranch,
  POLICY_FILE,
  POLICY_LIMIT_BYTES,
  readAccepted,
  readPolicyFile,
  storeAccepted
} from "@/agent/policy";
import { checkStep, type ResetMode, type Step, type StepCheck } from "@/agent/policyCheck";
import { resolveRepo } from "@/agent/repo";
import { configDir } from "@/agent/trust";
import { MARKED_LIMIT, TARGET_FILE_LIMIT } from "@/agent/workTree";

import { git, gitPath } from "../helpers";
import { commit, ggl, gglJson, isolateFile, newRepo, tempDir, trust, write } from "./fixture";

isolateFile();

const gitBinary = resolveGitBinary(undefined);
const windows = process.platform === "win32";

/** `main` with two commits, tracked by `origin/main`; copied for each test that changes it. */
let template: string;
beforeAll(() => {
  template = tempDir("ggl-check-");
  const repo = gitPath(template, "work");
  fs.cpSync(newRepo(), repo, { recursive: true });
  commit(repo, "a", "one\ntwo\n");
  git(["remote", "add", "origin", "../origin.git"], repo);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"], repo);
  git(["config", "branch.main.remote", "origin"], repo);
  git(["config", "branch.main.merge", "refs/heads/main"], repo);
});

function freshRepo(): string {
  const dir = gitPath(tempDir(), "work");
  fs.cpSync(gitPath(template, "work"), dir, { recursive: true });
  return dir;
}

const policy = (rules: object) => JSON.stringify({ version: 1, ...rules });
const PROTECT_MAIN = { protectedBranches: ["main"] };
const EVERYTHING = {
  protectedBranches: ["main"],
  forbidOnProtected: ["commit", "push"],
  forbidForce: ["push", "reset-hard"],
  requireCleanTree: ["commit", "push", "reset", "rebase"]
};

async function check(dir: string, step: Step): Promise<StepCheck> {
  return checkStep(gitBinary, await resolveRepo(dir, gitBinary), step);
}

/** Accepts the folder's file as `ggl policy accept` stores it, without the question. */
async function accept(dir: string, rules: object): Promise<string> {
  write(dir, POLICY_FILE, policy(rules));
  const file = readPolicyFile(dir);
  if (file.state !== "ok") throw new Error("the test's policy is not valid");
  const { commonDir } = await resolveRepo(dir, gitBinary);
  storeAccepted(commonDir, file);
  return commonDir;
}

const rulesOf = (result: StepCheck) => result.reasons.map((reason) => reason.rule);

/** What Git prints; `input` can hold bytes that no argument can. */
function output(dir: string, args: string[], input?: string | Buffer): string {
  return cp.execFileSync("git", args, { cwd: dir, input, encoding: "utf8" }).trim();
}

describe("the policy file", () => {
  const read = (content: string | Buffer) => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, POLICY_FILE), content);
    return readPolicyFile(dir);
  };

  it("is read with every key, with a byte order mark and CRLF", () => {
    expect(read(policy(EVERYTHING))).toMatchObject({ state: "ok", rules: EVERYTHING });
    const lf = read('{\n"version": 1}');
    const crlf = read('\uFEFF{\r\n"version": 1}');
    expect(crlf).toEqual(lf);
    expect(readPolicyFile(tempDir())).toEqual({ state: "absent" });
  });

  it.each([
    ['{"version":1,"protected":["main"]}', "unknown key"],
    ['{"version":1,"__proto__":{}}', "unknown key"],
    ['{"version":2}', "version must be 1"],
    ['{"version":"1"}', "version must be 1"],
    ["{}", "version must be 1"],
    ["[]", "JSON object"],
    ["null", "JSON object"],
    ['{"version":1,"protectedBranches":"main"}', "must be a list"],
    ['{"version":1,"protectedBranches":null}', "must be a list"],
    ['{"version":1,"protectedBranches":[1]}', "holds only text"],
    ['{"version":1,"forbidForce":["all"]}', "allows only"],
    ['{"version":1,"forbidOnProtected":["merge"]}', "allows only"],
    ['{"version":1,"requireCleanTree":[true]}', "holds only text"],
    ['{"version":1,"protectedBranches":["refs/heads/main"]}', "without refs/"],
    ['{"version":1,"protectedBranches":["remotes/origin/main"]}', "or remotes/"],
    ['{"version":1,"protectedBranches":["HEAD"]}', "no branch name"],
    ['{"version":1,"forbidOnProtected":["push"]}', "without protectedBranches"],
    ['{"version":1,"protectedBranches":["main "]}', "can't hold"],
    ['{"version":1,"protectedBranches":["ma\\u200bin"]}', "can't hold"],
    ['{"version":1,"protectedBranches":[""]}', "characters"],
    ['{"version":1,"protectedBranches":["main/"]}', "no branch"],
    ['{"version":1,"protectedBranches":["a/.b"]}', "no branch"],
    ['{"version":1,"protectedBranches":["main."]}', "no branch"],
    ['{"version":1,"protectedBranches":["a.lock/b"]}', "no branch"],
    ['{"version":1,"forbidCheckpoints":"yes"}', "true or false"],
    ['{"version":1,"forbidCheckpoints":null}', "true or false"],
    ['{"version":1,"expireCheckpointsAfterDays":0}', "whole number"],
    ['{"version":1,"expireCheckpointsAfterDays":1.5}', "whole number"],
    ['{"version":1,"expireCheckpointsAfterDays":"30"}', "whole number"],
    ['{"version":1,"expireCheckpointsAfterDays":null}', "whole number"],
    ['{"version":1,"expireCheckpointsAfterDays":4000}', "whole number"],
    ['{"version":1,"forbidForce":["push"],"forbidForce":[]}', "more than once"],
    ['{"version":1,"forbidForce":["push"],"forbid\\u0046orce":[]}', "more than once"],
    ["{version:1}", "not valid JSON"],
    ['{"version":1,}', "not valid JSON"],
    ["", "not valid JSON"]
  ])("refuses %s", (content, reason) => {
    expect(read(content)).toEqual({ state: "refused", reason: expect.stringContaining(reason) });
  });

  it("has rules about checkpoints, which say nothing when they are left out", () => {
    const rules = { forbidCheckpoints: true, expireCheckpointsAfterDays: 30 };
    const file = read(policy(rules));
    if (file.state !== "ok") throw new Error(file.state);
    expect(file.rules).toMatchObject(rules);
    expect(describeRules(file.rules)).toEqual([
      "Agents may not ask for a checkpoint.",
      expect.stringContaining("Checkpoints older than 30 days are deleted"),
      expect.stringContaining("the file of that worktree says it too")
    ]);
    const none = read(policy({ forbidCheckpoints: false }));
    expect(none).toMatchObject({
      rules: expect.not.objectContaining({ forbidCheckpoints: false })
    });
  });

  it("refuses too many patterns, a large file and bytes that are not UTF-8", () => {
    const many = Array.from({ length: 51 }, (_, i) => `b${i}`);
    expect(read(policy({ protectedBranches: many }))).toMatchObject({ state: "refused" });
    const large = `${policy({})}${" ".repeat(POLICY_LIMIT_BYTES)}`;
    expect(read(large)).toMatchObject({ reason: expect.stringContaining("larger") });
    const latin1 = Buffer.from('{"version":1,"protectedBranches":["\xe9"]}', "latin1");
    expect(read(latin1)).toMatchObject({ reason: expect.stringContaining("UTF-8") });
  });

  it("refuses a folder and a link in its place", () => {
    const folder = tempDir();
    fs.mkdirSync(path.join(folder, POLICY_FILE));
    expect(readPolicyFile(folder)).toMatchObject({ reason: expect.stringContaining("regular") });

    // A junction needs no rights on Windows; elsewhere this is a link to a good file.
    const linked = tempDir();
    const target = path.join(tempDir(), "target");
    if (windows) fs.mkdirSync(target);
    else fs.writeFileSync(target, policy({}));
    fs.symlinkSync(target, path.join(linked, POLICY_FILE), windows ? "junction" : "file");
    expect(readPolicyFile(linked)).toMatchObject({ reason: expect.stringContaining("link") });
  });

  it.runIf(windows)("finds what was accepted under another spelling of the folder", () => {
    const dir = gitPath(tempDir(), "Common");
    fs.mkdirSync(dir);
    storeAccepted(dir, { rules: { version: 1, ...EVERYTHING } as never, hash: "h" });
    expect(readAccepted(dir.toUpperCase())).toMatchObject({ state: "ok" });
    expect(readAccepted(dir.replaceAll("/", "\\"))).toMatchObject({ state: "ok" });
  });

  it("trusts no damaged record of what was accepted", () => {
    const dir = configDir();
    const rules = { version: 1 as const, ...EVERYTHING };
    storeAccepted("/a", { rules: rules as never, hash: "h" });
    expect(readAccepted("/a")).toMatchObject({ state: "ok", rules });
    expect(readAccepted("/b")).toEqual({ state: "none" });
    const good = fs.readFileSync(acceptedFile("/a", dir), "utf8");
    // The record of one repository in the place of another's.
    fs.writeFileSync(acceptedFile("/b", dir), good);
    expect(readAccepted("/b")).toMatchObject({ state: "damaged" });
    for (const bad of ["{", good.replace('"schema": 1', '"schema": 2'), good.replace("1,", "7,")]) {
      fs.writeFileSync(acceptedFile("/a", dir), bad);
      expect(readAccepted("/a")).toMatchObject({ state: "damaged" });
    }
  });
});

describe("protected branch patterns", () => {
  it.each([
    ["main", "main", true],
    ["main", "Main", true],
    ["MAIN", "main", true],
    ["main", "mainline", false],
    ["main", "origin/main", false],
    ["origin/main", "origin/main", true],
    ["release/*", "release/1", true],
    ["release/*", "release/1/fix", false],
    ["release/*", "release", false],
    ["release/**", "release/1/fix", true],
    ["*", "main", true],
    ["*", "a/b", false],
    ["**", "a/b", true],
    ["a*b*c", "aXXbYYc", true],
    ["a.c", "abc", false],
    ["caf\u00e9", "cafe\u0301", true]
  ])("%s and %s: %s", (pattern, name, expected) => {
    expect(matchesBranch(pattern, name)).toBe(expected);
  });

  it("does not backtrack", () => {
    const start = Date.now();
    expect(matchesBranch(`${"*a".repeat(90)}b`, "a".repeat(2000))).toBe(false);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe.concurrent("check against the accepted rules", () => {
  it("finds no reason without a policy, and never says more than that", async () => {
    const repo = freshRepo();
    await trust(repo);
    const { code, envelope, out } = await gglJson(["check", "push"], repo);
    expect(code).toBe(0);
    expect(envelope.data).toMatchObject({
      verdict: "no reason found",
      policyAllows: true,
      reasons: [],
      branches: ["main", "origin/main"],
      policy: { file: "none" }
    });
    expect(envelope.limits.join("\n")).toMatch(/remote-tracking branches can be old/);
    const text = (await ggl(["check", "push"], repo)).out;
    expect(text).toContain("check push: no reason found");
    expect(`${out}${text}`).not.toMatch(/\bsafe\b/i);
  });

  it("forbids a commit and an amend on a protected branch", async () => {
    const repo = freshRepo();
    await accept(repo, { ...PROTECT_MAIN, forbidOnProtected: ["commit"] });
    const result = await check(repo, { operation: "commit", amend: true });
    expect(result).toMatchObject({ verdict: "refused", policyAllows: false });
    expect(result.reasons.filter((reason) => reason.level === "forbidden")).toEqual([
      expect.objectContaining({ rule: "policy.forbidOnProtected", source: "accepted" }),
      expect.objectContaining({
        rule: "policy.protectedBranches",
        message: expect.stringContaining("amend")
      })
    ]);
    expect(rulesOf(result)).toContain("fact.published");
    git(["switch", "-q", "-c", "topic"], repo);
    expect(await check(repo, { operation: "commit" })).toMatchObject({ policyAllows: true });
  });

  it("holds protected names against every way of writing a push destination", async () => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    git(["switch", "-q", "-c", "topic"], repo);
    for (const to of ["main", "refs/heads/main", "heads/main", "Main"]) {
      const result = await check(repo, { operation: "push", to, force: "lease" });
      expect(result.policyAllows).toBe(false);
    }
    // The same branch name is not the target; a delete of it is.
    expect(await check(repo, { operation: "push", force: "plain" })).toMatchObject({
      policyAllows: true,
      branches: ["topic", "origin/topic"]
    });
    const deleting = await check(repo, { operation: "push", to: "main", delete: true });
    expect(deleting.policyAllows).toBe(false);
    expect(rulesOf(deleting)).toContain("fact.deletes-branch");
    await expect(check(repo, { operation: "push", to: "refs/tags/v1" })).rejects.toThrow(
      "branches only"
    );
    await expect(check(repo, { operation: "push", to: "+main" })).rejects.toThrow("Not a branch");
    await expect(check(repo, { operation: "push", to: ":main" })).rejects.toThrow("Not a branch");
  });

  it("takes no HEAD, no plus sign, and follows a symbolic ref of this repository", async () => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    await expect(check(repo, { operation: "push", to: "HEAD" })).rejects.toThrow("not HEAD");
    await expect(check(repo, { operation: "push", branch: "+main" })).rejects.toThrow("--force");
    git(["symbolic-ref", "refs/heads/alias", "refs/heads/main"], repo);
    const step: Step = { operation: "push", remote: ".", to: "alias", force: "plain" };
    expect((await check(repo, step)).policyAllows).toBe(false);
  });

  it("judges a push of a symbolic ref by the branch that Git pushes to", async () => {
    const repo = freshRepo();
    git(["init", "-q", "--bare", "../origin.git"], repo);
    await accept(repo, PROTECT_MAIN);
    git(["symbolic-ref", "refs/heads/alias", "refs/heads/main"], repo);
    git(["switch", "-q", "-c", "topic"], repo);
    const forced = await check(repo, { operation: "push", branch: "alias", force: "plain" });
    expect(forced.policyAllows).toBe(false);
    expect(forced.branches).toEqual(expect.arrayContaining(["main", "origin/main", "alias"]));
    // What it does to `main` is known, so nothing about `origin/alias` is open.
    expect(rulesOf(forced)).not.toContain("fact.overwritten");
    git(["push", "-q", "origin", "alias"], repo);
    const pushed = output(repo, ["ls-remote", "origin"]);
    expect(pushed).toMatch(/refs\/heads\/main$/);
    // A delete takes the name as it is.
    const deleting = await check(repo, { operation: "push", branch: "alias", delete: true });
    expect(deleting).toMatchObject({ policyAllows: true, branches: ["alias", "origin/alias"] });
  });

  it("protects a branch under the name of a symbolic ref that stands for it", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["trunk"], forbidOnProtected: ["commit", "push"] });
    const steps: Step[] = [
      { operation: "commit" },
      { operation: "reset", mode: "soft", target: "HEAD~1" },
      { operation: "rebase", target: "HEAD~1", onto: "HEAD~1", branch: "main" },
      { operation: "push" }
    ];
    expect((await check(repo, steps[0])).policyAllows).toBe(true);
    git(["commit", "-q", "--amend", "-m", "not on the remote"], repo);
    git(["symbolic-ref", "refs/heads/middle", "refs/heads/main"], repo);
    git(["symbolic-ref", "refs/heads/trunk", "refs/heads/middle"], repo);
    const lost = await check(repo, steps[1]);
    // The other names move along, so they hold nothing.
    expect(lost.reasons).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining("no other ref holds them") })
    );
    for (const head of ["main", "trunk"]) {
      git(["symbolic-ref", "HEAD", `refs/heads/${head}`], repo);
      for (const step of [steps[0], steps[1], steps[3]]) {
        const result = await check(repo, step);
        expect(result.branches).toEqual(expect.arrayContaining(["main", "trunk"]));
        expect(result.policyAllows).toBe(false);
      }
    }
    // Before the first commit no ref can be listed.
    git(["symbolic-ref", "refs/heads/trunk", "refs/heads/unborn"], repo);
    expect((await check(repo, steps[0])).policyAllows).toBe(false);
  });

  it("protects a branch on the remote under the names that stand for it here", async () => {
    const repo = freshRepo();
    git(["init", "-q", "--bare", "../origin.git"], repo);
    await accept(repo, { protectedBranches: ["trunk"] });
    git(["symbolic-ref", "refs/heads/middle", "refs/heads/main"], repo);
    git(["symbolic-ref", "refs/heads/trunk", "refs/heads/middle"], repo);
    // Deleting `main` or `middle` there deletes the branch `trunk` names here.
    for (const to of ["main", "middle", "trunk"]) {
      const result = await check(repo, { operation: "push", to, delete: true });
      expect(result.policyAllows).toBe(false);
      expect(result.branches).toEqual(expect.arrayContaining(["trunk", "origin/trunk"]));
    }
    expect(
      (await check(repo, { operation: "push", to: "main", force: "plain" })).policyAllows
    ).toBe(false);

    // The name of a stand-in is a branch of its own on the remote, not its target.
    await accept(repo, PROTECT_MAIN);
    git(["switch", "-q", "-c", "topic"], repo);
    git(["push", "-q", "origin", "main", "topic:trunk"], repo);
    const pushed = await check(repo, { operation: "push", to: "trunk", force: "plain" });
    expect(pushed).toMatchObject({ policyAllows: true, branches: ["trunk", "origin/trunk"] });
    const deleting = await check(repo, { operation: "push", to: "trunk", delete: true });
    expect(deleting).toMatchObject({ policyAllows: true, branches: ["trunk", "origin/trunk"] });
    git(["push", "-q", "origin", ":trunk"], repo);
    expect(output(repo, ["ls-remote", "origin"])).toMatch(/refs\/heads\/main$/);
    expect(output(repo, ["ls-remote", "origin"])).not.toContain("trunk");
  });

  it("judges a rewrite in a reftable repository by its branches, not as unknown", async (ctx) => {
    const repo = gitPath(tempDir(), "work");
    try {
      git(["init", "-q", "--ref-format=reftable", "-b", "main", repo], tempDir());
    } catch {
      ctx.skip();
      return;
    }
    git(["config", "user.name", "Fixture"], repo);
    git(["config", "user.email", "fixture@example.test"], repo);
    git(["config", "commit.gpgsign", "false"], repo);
    commit(repo, "a", "one\n");
    commit(repo, "b", "two\n");
    const step: Step = { operation: "rebase", target: "HEAD~1", forceRebase: true };
    // Refs live in tables here, not in loose files; the names still read.
    await accept(repo, { protectedBranches: ["release"] });
    await expect(check(repo, step)).resolves.toMatchObject({
      policyAllows: true,
      branches: ["main"]
    });
    await accept(repo, PROTECT_MAIN);
    expect((await check(repo, step)).policyAllows).toBe(false);
    await accept(repo, { protectedBranches: ["trunk"] });
    git(["symbolic-ref", "refs/heads/trunk", "refs/heads/main"], repo);
    const byTrunk = await check(repo, step);
    expect(byTrunk.policyAllows).toBe(false);
    expect(byTrunk.branches).toEqual(expect.arrayContaining(["main", "trunk"]));
  });

  it("protects a branch with no commit yet under a name that stands for it", async () => {
    const repo = gitPath(tempDir(), "work");
    git(["init", "-q", "-b", "main", repo], tempDir());
    await accept(repo, { protectedBranches: ["trunk"], forbidOnProtected: ["commit"] });
    expect((await check(repo, { operation: "commit" })).policyAllows).toBe(true);
    // No ref can be listed before the first commit, the stand-in included.
    git(["symbolic-ref", "refs/heads/trunk", "refs/heads/main"], repo);
    const result = await check(repo, { operation: "commit" });
    expect(result).toMatchObject({ policyAllows: false, branches: ["main", "trunk"] });
  });

  it("knows a remote under its other names", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["origin/main"], forbidOnProtected: ["push"] });
    git(["remote", "add", "second", "../origin"], repo);
    git(["remote", "add", "other", "../other"], repo);
    const allowed = async (remote: string) =>
      (await check(repo, { operation: "push", remote })).policyAllows;
    expect(await allowed("second")).toBe(false);
    expect(await allowed("other")).toBe(true);
    // One of several addresses is enough.
    git(["remote", "set-url", "--add", "--push", "other", "../elsewhere"], repo);
    git(["remote", "set-url", "--add", "--push", "other", "../origin.git/"], repo);
    expect(await allowed("other")).toBe(false);
  });

  it("knows one address under its other spellings", async () => {
    const repo = freshRepo();
    const allowed = async (remote: string) =>
      (await check(repo, { operation: "push", remote })).policyAllows;
    await accept(repo, { protectedBranches: ["origin/main"], forbidOnProtected: ["push"] });
    // The same folder, by a step forth and back and by its file address.
    git(["remote", "add", "around", "./../origin.git"], repo);
    expect(await allowed("around")).toBe(false);
    const byFile = pathToFileURL(path.resolve(repo, "..", "origin.git")).href;
    git(["remote", "add", "byfile", byFile], repo);
    expect(await allowed("byfile")).toBe(false);
    // One server, by the short and the long spelling of its address.
    git(["remote", "add", "short", "git@Example.com:org/repo.git"], repo);
    git(["remote", "add", "long", "ssh://git@example.COM/org/repo"], repo);
    await accept(repo, { protectedBranches: ["short/main"], forbidOnProtected: ["push"] });
    expect(await allowed("long")).toBe(false);
    expect(await allowed("origin")).toBe(true);
  });

  it.runIf(windows)("knows a folder under another case and the other slash", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["origin/main"], forbidOnProtected: ["push"] });
    const spelled = path.resolve(repo, "..", "ORIGIN.GIT").replaceAll("\\", "/");
    git(["remote", "add", "shouting", spelled], repo);
    expect((await check(repo, { operation: "push", remote: "shouting" })).policyAllows).toBe(false);
  });

  it("does not guess what a remote in an old file is pushed", async () => {
    const repo = freshRepo();
    await accept(repo, { ...PROTECT_MAIN, forbidForce: ["push"] });
    git(["switch", "-q", "-c", "topic"], repo);
    expect((await check(repo, { operation: "push" })).policyAllows).toBe(true);
    git(["remote", "remove", "origin"], repo);
    fs.mkdirSync(path.join(repo, ".git", "remotes"));
    write(
      repo,
      ".git/remotes/origin",
      "URL: ../origin.git\nPush: +refs/heads/topic:refs/heads/main\n"
    );
    const result = await check(repo, { operation: "push" });
    expect(result).toMatchObject({ policyAllows: false, branches: null });
    expect(rulesOf(result)).toEqual(
      expect.arrayContaining(["fact.destination", "policy.protectedBranches", "policy.forbidForce"])
    );
  });

  it("does not guess what an old file does with a named branch either", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["origin/main"] });
    git(["remote", "remove", "origin"], repo);
    fs.mkdirSync(path.join(repo, ".git", "remotes"));
    write(repo, ".git/remotes/origin", "URL: ../origin.git\nPush: +refs/heads/*:refs/heads/*\n");
    const steps: Step[] = [
      { operation: "push", to: "main", force: "plain" },
      { operation: "push", remote: "origin", to: "main", force: "plain" },
      { operation: "push", to: "main", delete: true }
    ];
    for (const step of steps) {
      const result = await check(repo, step);
      expect(result).toMatchObject({ policyAllows: false, branches: null });
      expect(rulesOf(result)).toContain("fact.destination");
    }
  });

  it("pushes a named branch to a named remote, whatever push.default says", async () => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    git(["switch", "-q", "-c", "topic"], repo);
    git(["config", "push.default", "matching"], repo);
    expect((await check(repo, { operation: "push" })).branches).toBeNull();
    const named = await check(repo, { operation: "push", branch: "topic", remote: "origin" });
    expect(named).toMatchObject({ policyAllows: true, branches: ["topic", "origin/topic"] });
    const forced = await check(repo, {
      operation: "push",
      branch: "main",
      remote: "origin",
      force: "plain"
    });
    expect(forced.policyAllows).toBe(false);
  });

  it("says when a delete on the remote takes commits that nothing else holds", async () => {
    const repo = freshRepo();
    const step: Step = { operation: "push", to: "topic", delete: true };
    const said = async () => (await check(repo, step)).reasons[0].message;
    expect(await said()).toContain("is not known");
    git(["update-ref", "refs/remotes/origin/topic", "HEAD"], repo);
    expect(await said()).toBe("deletes topic on origin");
    const alone = output(repo, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "alone"]);
    git(["update-ref", "refs/remotes/origin/topic", alone], repo);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/topic"], repo);
    expect(await said()).toContain("no other ref here holds its commits");
  });

  it("matches a remote-tracking name", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["origin/main"], forbidOnProtected: ["push"] });
    expect((await check(repo, { operation: "push" })).policyAllows).toBe(false);
    expect((await check(repo, { operation: "push", to: "other" })).policyAllows).toBe(true);
  });

  it("takes an address for any remote, and does not repeat its password", async () => {
    const repo = freshRepo();
    await trust(repo);
    await accept(repo, { protectedBranches: ["origin/main"] });
    git(["config", "branch.main.pushRemote", "https://me:secret@example.com/x.git"], repo);
    for (const argv of [["--force"], [], ["--delete", "--to", "main"]]) {
      const { out, envelope } = await gglJson(["check", "push", ...argv], repo);
      expect(envelope.data).toMatchObject({
        policyAllows: argv.length === 0,
        branches: ["main", "origin/main"]
      });
      expect(out).not.toContain("secret");
      expect(out).toContain("given by its address");
    }
  });

  it("follows Git's configuration to a branch with another name", async () => {
    const repo = freshRepo();
    await accept(repo, { ...PROTECT_MAIN, forbidOnProtected: ["push"] });
    git(["switch", "-q", "-c", "work", "--track", "origin/main"], repo);
    // `simple`: Git would push `work` only under its own name, and refuses.
    const simple = await check(repo, { operation: "push" });
    expect(simple.branches).toEqual(["work", "origin/work"]);
    expect(rulesOf(simple)).toContain("fact.upstream-name");
    git(["config", "push.default", "upstream"], repo);
    const upstream = await check(repo, { operation: "push" });
    expect(upstream).toMatchObject({ policyAllows: false, branches: ["main", "origin/main"] });
    expect((await check(repo, { operation: "push", branch: "work" })).policyAllows).toBe(false);
  });

  it.each([
    ["push.default", "matching"],
    ["remote.origin.push", "+refs/heads/*:refs/heads/*"],
    ["remote.origin.mirror", "true"]
  ])("does not allow a push whose target %s %s hides", async (key, value) => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    git(["switch", "-q", "-c", "topic"], repo);
    git(["config", key, value], repo);
    const result = await check(repo, { operation: "push" });
    expect(result).toMatchObject({ verdict: "refused", policyAllows: false, branches: null });
    expect(rulesOf(result)).toContain("fact.destination");
  });

  it("forbids forced pushes, apart from a lease when only that is allowed", async () => {
    const repo = freshRepo();
    await accept(repo, { forbidForce: ["push-without-lease"] });
    expect((await check(repo, { operation: "push", force: "lease" })).policyAllows).toBe(true);
    expect((await check(repo, { operation: "push", force: "plain" })).policyAllows).toBe(false);
    await accept(repo, { forbidForce: ["push"] });
    expect((await check(repo, { operation: "push", force: "lease" })).policyAllows).toBe(false);
  });

  it("forbids a hard reset, and a reset that drops commits of a protected branch", async () => {
    const repo = freshRepo();
    await accept(repo, { forbidForce: ["reset-hard"] });
    write(repo, "a", "changed\n");
    const hard = await check(repo, { operation: "reset", mode: "hard" });
    expect(hard.policyAllows).toBe(false);
    expect(hard.reasons).toContainEqual(
      expect.objectContaining({ rule: "fact.loses-changes", files: ["a"] })
    );
    expect((await check(repo, { operation: "reset" })).policyAllows).toBe(true);

    await accept(repo, PROTECT_MAIN);
    expect((await check(repo, { operation: "reset" })).policyAllows).toBe(true);
    const back = await check(repo, { operation: "reset", target: "HEAD~1", mode: "soft" });
    expect(back.policyAllows).toBe(false);
    expect(back.reasons).toContainEqual(
      expect.objectContaining({
        rule: "fact.drops-commits",
        message: expect.stringContaining("1 commit")
      })
    );
    // A replace ref that makes the old commit look like it holds HEAD changes nothing.
    const made = ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "x"];
    const fake = cp.execFileSync("git", made, { cwd: repo, encoding: "utf8" }).trim();
    git(["replace", "HEAD~1", fake], repo);
    expect((await check(repo, { operation: "reset", target: "HEAD~1" })).policyAllows).toBe(false);
  });

  it("forbids a rebase that rewrites a protected branch, not a fast-forward", async () => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    expect((await check(repo, { operation: "rebase" })).policyAllows).toBe(true);
    git(["update-ref", "refs/heads/base", "HEAD~1"], repo);
    expect((await check(repo, { operation: "rebase", target: "base" })).policyAllows).toBe(true);
    // `--onto` leaves the last commit out.
    const onto = await check(repo, { operation: "rebase", target: "HEAD", onto: "base" });
    expect(onto.policyAllows).toBe(false);
    git(["switch", "-q", "-c", "side", "base"], repo);
    commit(repo, "s", "s");
    const other = await check(repo, { operation: "rebase", target: "side", branch: "main" });
    expect(other.policyAllows).toBe(false);
    expect(rulesOf(other)).toContain("fact.rewrites-commits");
    // A fast-forward of the protected branch.
    git(["branch", "-q", "ahead", "main"], repo);
    git(["switch", "-q", "ahead"], repo);
    commit(repo, "t", "t");
    const forward = await check(repo, { operation: "rebase", target: "ahead", branch: "main" });
    expect(forward.policyAllows).toBe(true);
  });

  it("forbids a forced rewrite in place and a root rewrite of a protected branch", async () => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    git(["update-ref", "refs/heads/base", "HEAD~1"], repo);
    // In place the plain step is up to date; a forced one still rewrites.
    expect((await check(repo, { operation: "rebase", target: "base" })).policyAllows).toBe(true);
    const forced = await check(repo, { operation: "rebase", target: "base", forceRebase: true });
    expect(forced.policyAllows).toBe(false);
    expect(rulesOf(forced)).toContain("fact.rewrites-commits");
    // The whole history, rewritten, is judged on the same branch.
    const root = await check(repo, { operation: "rebase", root: true, forceRebase: true });
    expect(root.policyAllows).toBe(false);
    expect(root.branches).toContain("main");
    // A root step that rewrites nothing keeps every commit.
    expect((await check(repo, { operation: "rebase", root: true })).policyAllows).toBe(true);
    await expect(check(repo, { operation: "rebase", root: true, target: "base" })).rejects.toThrow(
      /root/
    );
  });

  it("allows a forced rewrite that no rule forbids, as a caution only", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["release"] });
    git(["update-ref", "refs/heads/base", "HEAD~1"], repo);
    const forced = await check(repo, { operation: "rebase", target: "base", forceRebase: true });
    expect(forced).toMatchObject({ policyAllows: true, verdict: "reasons found" });
    expect(rulesOf(forced)).toContain("fact.rewrites-commits");
  });

  it("judges a root rewrite by the branches it moves along, unless none move", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["release"] });
    git(["branch", "-q", "release", "HEAD~1"], repo);
    const step: Step = { operation: "rebase", root: true, forceRebase: true };
    expect((await check(repo, step)).policyAllows).toBe(true);
    git(["config", "rebase.updateRefs", "true"], repo);
    const moved = await check(repo, step);
    expect(moved.policyAllows).toBe(false);
    expect(moved.branches).toContain("release");
    // A run whose branches stay where they are is judged on its own branch.
    const still = await check(repo, { ...step, updateRefs: false });
    expect(still.policyAllows).toBe(true);
    expect(still.branches).not.toContain("release");
  });

  it("judges the branches that rebase.updateRefs moves along", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["release"] });
    git(["switch", "-q", "-c", "release"], repo);
    commit(repo, "r", "r");
    git(["switch", "-q", "-c", "topic"], repo);
    commit(repo, "t", "t");
    git(["branch", "-q", "base", "main~1"], repo);
    const step: Step = { operation: "rebase", target: "main", onto: "base" };
    expect((await check(repo, step)).policyAllows).toBe(true);
    git(["config", "rebase.updateRefs", "true"], repo);
    const moved = await check(repo, step);
    expect(moved.policyAllows).toBe(false);
    expect(moved.reasons).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining("release is protected") })
    );
    // The same step, run so that no branch moves along, is allowed.
    const still = await check(repo, { ...step, updateRefs: false });
    expect(still.policyAllows).toBe(true);
    expect(still.branches).not.toContain("release");
  });

  it("judges the branch that is being rebased while HEAD is detached", async () => {
    const repo = freshRepo();
    await accept(repo, { ...PROTECT_MAIN, forbidOnProtected: ["commit"] });
    git(["switch", "-q", "--detach"], repo);
    const detached = await check(repo, { operation: "commit" });
    expect(detached).toMatchObject({ policyAllows: true, branches: [] });
    expect(rulesOf(detached)).toContain("fact.detached-head");
    const push = await check(repo, { operation: "push" });
    expect(push).toMatchObject({ policyAllows: false, branches: null });
    expect(
      (await check(repo, { operation: "push", to: "main", force: "plain" })).policyAllows
    ).toBe(false);

    git(["switch", "-q", "main"], repo);
    cp.spawnSync("git", ["rebase", "-q", "--exec", "false", "HEAD~1"], { cwd: repo });
    const stopped = await check(repo, { operation: "commit" });
    expect(stopped).toMatchObject({ policyAllows: false, branches: ["main"] });
    expect(rulesOf(stopped)).toContain("fact.operation-in-progress");
  });

  it("judges the branch that someone checked out in the middle of a rebase", async () => {
    const repo = freshRepo();
    await accept(repo, { ...PROTECT_MAIN, forbidOnProtected: ["commit"] });
    git(["switch", "-q", "-c", "topic"], repo);
    commit(repo, "t", "t");
    cp.spawnSync("git", ["rebase", "-q", "--exec", "false", "HEAD~1"], { cwd: repo });
    const stopped = await check(repo, { operation: "commit" });
    expect(stopped).toMatchObject({ policyAllows: true, branches: ["topic"] });
    git(["checkout", "-q", "main"], repo);
    const moved = await check(repo, { operation: "commit" });
    expect(moved).toMatchObject({ policyAllows: false, branches: ["main"] });
    expect(moved.reasons).toContainEqual(
      expect.objectContaining({ message: "a rebase of topic is stopped here" })
    );
  });

  it("forbids a plain rebase that leaves out what the upstream once held", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["topic"] });
    git(["switch", "-q", "-c", "topic", "--track", "main"], repo);
    commit(repo, "t", "t");
    git(["switch", "-q", "main"], repo);
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    git(["switch", "-q", "topic"], repo);
    // The commit that `main` dropped would go from `topic` too, though `main` is behind it.
    const plain = await check(repo, { operation: "rebase" });
    expect(plain).toMatchObject({ policyAllows: false, verdict: "refused" });
    expect(plain.reasons).toContainEqual(
      expect.objectContaining({
        rule: "fact.drops-commits",
        message: expect.stringContaining("1 commit that the upstream once held")
      })
    );
    // Git looks at the reflog only when nobody names the upstream.
    const named = await check(repo, { operation: "rebase", target: "main" });
    expect(named).toMatchObject({ policyAllows: true, verdict: "no reason found" });
    git(["config", "rebase.forkPoint", "false"], repo);
    expect((await check(repo, { operation: "rebase" })).verdict).toBe("no reason found");
  });

  it("judges the branch a symbolic ref stands for, and a rename that only changes case", async () => {
    const repo = freshRepo();
    await accept(repo, { ...PROTECT_MAIN, forbidOnProtected: ["commit"] });
    git(["symbolic-ref", "refs/heads/alias", "refs/heads/main"], repo);
    const alias = await check(repo, {
      operation: "rebase",
      branch: "alias",
      target: "HEAD~1",
      onto: "HEAD~1"
    });
    expect(alias.branches).toContain("main");
    git(["branch", "-M", "main", "Main"], repo);
    expect((await check(repo, { operation: "commit" })).policyAllows).toBe(false);
  });

  it("asks for a clean work tree where the policy does", async () => {
    const repo = freshRepo();
    await accept(repo, { requireCleanTree: ["commit", "push"] });
    // The policy file itself is an untracked change.
    git(["add", POLICY_FILE], repo);
    expect((await check(repo, { operation: "commit" })).policyAllows).toBe(true);
    expect((await check(repo, { operation: "push" })).policyAllows).toBe(false);
    expect((await check(repo, { operation: "reset" })).policyAllows).toBe(true);
    write(repo, "new", "x");
    expect((await check(repo, { operation: "commit" })).policyAllows).toBe(false);
  });
});

describe.concurrent("what is not known", () => {
  it("covers a rebase in a history that replace refs change, and a push during one", async () => {
    const repo = freshRepo();
    git(["update-ref", "refs/heads/base", "HEAD~1"], repo);
    const rebase: Step = { operation: "rebase", target: "base" };
    expect((await check(repo, rebase)).verdict).toBe("no reason found");
    // Git no longer sees that HEAD holds `base`, and would rewrite it.
    const made = ["commit-tree", "HEAD^{tree}", "-m", "alone"];
    const alone = cp.execFileSync("git", made, { cwd: repo, encoding: "utf8" }).trim();
    git(["replace", "HEAD", alone], repo);
    const replaced = await check(repo, rebase);
    expect(replaced.verdict).toBe("not known");
    expect(replaced.limits.join()).toContain("replace refs");
    git(["replace", "-d", "HEAD"], repo);

    cp.spawnSync("git", ["rebase", "-q", "--exec", "false", "HEAD~1"], { cwd: repo });
    expect(rulesOf(await check(repo, { operation: "push" }))).toEqual([
      "fact.operation-in-progress"
    ]);
    expect((await check(repo, { operation: "push", branch: "main" })).verdict).toBe(
      "no reason found"
    );
  });

  it("is never presented as no reason, and does not pass a rule", async () => {
    const source = freshRepo();
    const repo = gitPath(tempDir(), "shallow");
    git(["clone", "-q", "--depth", "1", `file://${source}`, repo], tempDir());
    await accept(repo, PROTECT_MAIN);
    // Whether HEAD keeps the remote's commits: here it does, and that is certain.
    expect((await check(repo, { operation: "push" })).policyAllows).toBe(true);
    git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--amend", "-m", "x"], repo);
    const push = await check(repo, { operation: "push" });
    expect(push).toMatchObject({ verdict: "not known" });
    expect(rulesOf(push)).toEqual(["fact.overwritten"]);
    expect(push.limits.join()).toContain("shallow");
    const reset = await check(repo, { operation: "reset", target: "origin/main" });
    expect(reset).toMatchObject({ verdict: "refused", policyAllows: false });
    expect(reset.reasons.map((reason) => reason.level)).toEqual(["unknown", "unknown"]);
  });

  it("covers a forced push without a remote-tracking branch, grafts and submodules", async () => {
    const repo = freshRepo();
    await trust(repo);
    const forced = await check(repo, { operation: "push", to: "fresh", force: "lease" });
    expect(rulesOf(forced)).toContain("fact.overwritten");

    fs.mkdirSync(path.join(repo, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".git", "info", "grafts"), "");
    const grafted = await check(repo, { operation: "reset", target: "HEAD" });
    expect(grafted.verdict).toBe("not known");
    fs.rmSync(path.join(repo, ".git", "info", "grafts"));

    await accept(repo, { requireCleanTree: ["commit"] });
    git(["add", POLICY_FILE], repo);
    const sub = gitPath(repo, "sub");
    fs.cpSync(newRepo(), sub, { recursive: true });
    git(["add", "sub"], repo);
    const committing = await check(repo, { operation: "commit" });
    expect(committing.policyAllows).toBe(false);
    expect(committing.reasons).toContainEqual(
      expect.objectContaining({
        level: "unknown",
        rule: "policy.requireCleanTree",
        files: ["sub"]
      })
    );
  });

  it("covers files in the folder of a submodule that is not checked out", async () => {
    const repo = freshRepo();
    await accept(repo, { requireCleanTree: ["reset"] });
    git(["add", POLICY_FILE], repo);
    git(
      ["update-index", "--add", "--cacheinfo", `160000,${output(repo, ["rev-parse", "HEAD"])},sub`],
      repo
    );
    git(["commit", "-qm", "sub"], repo);
    fs.mkdirSync(path.join(repo, "sub"));
    const step: Step = { operation: "reset", target: "HEAD" };
    expect((await check(repo, step)).policyAllows).toBe(true);
    write(repo, "sub/mine", "mine");
    expect(output(repo, ["status", "--porcelain"])).toBe("");
    expect(rulesOf(await check(repo, step))).toEqual(["policy.requireCleanTree"]);
  });

  it("covers names that are not UTF-8", async () => {
    const repo = freshRepo();
    const blob = output(repo, ["rev-parse", "HEAD:a"]);
    const listed = (mode: string) => Buffer.from(`${mode}\tcaf\xe9\0`, "latin1");
    const tree = output(repo, ["mktree", "-z"], listed(`100644 blob ${blob}`));
    const target = output(repo, ["commit-tree", tree, "-p", "HEAD", "-m", "latin1"]);
    for (const mode of ["hard", "merge", "keep"] as const) {
      const result = await check(repo, { operation: "reset", target, mode });
      expect(rulesOf(result)).toEqual(["fact.untracked"]);
      expect(result.verdict).toBe("not known");
    }
    // One of the commits that a rebase writes out, removed again by the next.
    const removed = output(repo, ["commit-tree", "HEAD^{tree}", "-p", target, "-m", "removed"]);
    git(["update-ref", "refs/heads/topic", removed], repo);
    const onto = output(repo, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "onto"]);
    const rebase = await check(repo, { operation: "rebase", branch: "topic", target: onto });
    expect(rulesOf(rebase)).toEqual(["fact.rewrites-commits", "fact.untracked"]);

    // A staged deletion of one, and one that is marked.
    git(["update-ref", "HEAD", target], repo);
    expect(rulesOf(await check(repo, { operation: "reset" }))).toEqual(["fact.work-tree"]);
    git(["read-tree", "HEAD"], repo);
    const marking = ["update-index", "-z", "--skip-worktree", "--stdin"];
    output(repo, marking, Buffer.from("caf\xe9\0", "latin1"));
    expect(rulesOf(await check(repo, { operation: "reset" }))).toEqual(["fact.work-tree"]);
  });

  it("covers a branch name that is not UTF-8", async () => {
    const repo = freshRepo();
    await accept(repo, { protectedBranches: ["caf\u00e9"], forbidOnProtected: ["commit"] });
    expect((await check(repo, { operation: "commit" })).policyAllows).toBe(true);
    // The protected name with a Latin-1 byte in place of its UTF-8 spelling.
    git(["branch", "caf\u00e9"], repo);
    git(["pack-refs", "--all"], repo);
    git(["symbolic-ref", "HEAD", "refs/heads/caf\u00e9"], repo);
    for (const name of ["packed-refs", "HEAD"]) {
      const file = path.join(repo, ".git", name);
      const latin1 = fs
        .readFileSync(file)
        .toString("latin1")
        .replace("caf\u00c3\u00a9", "caf\u00e9");
      fs.writeFileSync(file, Buffer.from(latin1, "latin1"));
    }
    const result = await check(repo, { operation: "commit" });
    expect(result).toMatchObject({ verdict: "refused", policyAllows: false, branches: null });
    expect(rulesOf(result)).toEqual([
      "fact.nothing-staged",
      "fact.branch-name",
      "policy.protectedBranches"
    ]);
  });
});

const files = (result: StepCheck, rule: string) =>
  result.reasons.find((reason) => reason.rule === rule)?.files?.sort();

describe.concurrent("what a reset or rebase would destroy", () => {
  const reset = (mode: ResetMode, target?: string): Step => ({ operation: "reset", mode, target });

  const writeIn = (dir: string, folder: string, name: string, content: string) => {
    fs.mkdirSync(path.join(dir, folder));
    write(dir, `${folder}/${name}`, content);
  };

  /** `HEAD~1` tracks `file` and `folder/x`, `HEAD` neither. */
  function removedInHead(): string {
    const repo = freshRepo();
    write(repo, "file", "tracked\n");
    writeIn(repo, "folder", "x", "tracked\n");
    git(["add", "."], repo);
    git(["commit", "-qm", "with"], repo);
    git(["rm", "-rq", "file", "folder"], repo);
    git(["commit", "-qm", "without"], repo);
    return repo;
  }

  it("names untracked files and folders where the target has files", async () => {
    const repo = removedInHead();
    writeIn(repo, "file", "mine", "mine");
    write(repo, "folder", "mine");
    write(repo, "elsewhere", "mine");
    const hard = await check(repo, reset("hard", "HEAD~1"));
    expect(files(hard, "fact.overwrites-untracked")).toEqual(["file/mine", "folder"]);
    // The target of a plain reset has neither.
    expect((await check(repo, reset("hard"))).verdict).toBe("no reason found");
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    expect(fs.statSync(path.join(repo, "file")).isFile()).toBe(true);
    expect(fs.statSync(path.join(repo, "folder")).isDirectory()).toBe(true);
  });

  it("names ignored files, which every reset that writes files and a rebase overwrite", async () => {
    const repo = removedInHead();
    fs.writeFileSync(path.join(repo, ".git", "info", "exclude"), "file\n");
    write(repo, "file", "mine");
    for (const mode of ["hard", "merge", "keep"] as const) {
      const result = await check(repo, reset(mode, "HEAD~1"));
      expect(files(result, "fact.overwrites-untracked")).toEqual(["file"]);
    }
    const mixed = await check(repo, reset("mixed", "HEAD~1"));
    expect(rulesOf(mixed)).toEqual(["fact.drops-commits"]);

    git(["branch", "-q", "with", "HEAD~1"], repo);
    git(["branch", "-q", "before", "HEAD~2"], repo);
    const onto = await check(repo, { operation: "rebase", target: "HEAD", onto: "with" });
    expect(files(onto, "fact.overwrites-untracked")).toEqual(["file"]);
    // Nothing to rebase, but naming the branch switches to it.
    const named = await check(repo, { operation: "rebase", target: "before", branch: "with" });
    expect(rulesOf(named)).toEqual(["fact.overwrites-untracked"]);
    expect((await check(repo, { operation: "rebase", target: "with" })).verdict).toBe(
      "no reason found"
    );
    // A fast-forward writes files too.
    git(["switch", "-q", "before"], repo);
    write(repo, "file", "mine");
    const forward = await check(repo, { operation: "rebase", target: "with" });
    expect(rulesOf(forward)).toEqual(["fact.overwrites-untracked"]);
    git(["rebase", "-q", "with"], repo);
    expect(fs.readFileSync(path.join(repo, "file"), "utf8")).toBe("tracked\n");
  });

  it("names files that a replayed commit writes, although a later one removes them", async () => {
    const repo = freshRepo();
    git(["branch", "-q", "onto"], repo);
    commit(repo, "config", "tracked\n");
    git(["rm", "-q", "config"], repo);
    git(["commit", "-qm", "without"], repo);
    git(["switch", "-q", "onto"], repo);
    commit(repo, "b", "b\n");
    git(["switch", "-q", "main"], repo);
    fs.writeFileSync(path.join(repo, ".git", "info", "exclude"), "config\n");
    write(repo, "config", "mine");
    const result = await check(repo, { operation: "rebase", target: "onto" });
    expect(files(result, "fact.overwrites-untracked")).toEqual(["config"]);
    git(["rebase", "-q", "onto"], repo);
    expect(fs.existsSync(path.join(repo, "config"))).toBe(false);
  });

  it("finds what a first commit and a merge add, whatever the configuration shows", async () => {
    const repo = freshRepo();
    git(["config", "log.showRoot", "false"], repo);
    git(["config", "log.diffMerges", "off"], repo);
    const blob = output(repo, ["rev-parse", "HEAD:a"]);
    const made = (name: string, ...parents: string[]) => {
      const tree = output(repo, ["mktree"], `100644 blob ${blob}\t${name}\n`);
      return output(repo, [
        "commit-tree",
        tree,
        ...parents.flatMap((of) => ["-p", of]),
        "-m",
        name
      ]);
    };
    const first = made("first");
    const merge = made("merged", made("x", first), made("y", first));
    git(["update-ref", "refs/heads/topic", made("x", merge)], repo);
    fs.writeFileSync(path.join(repo, ".git", "info", "exclude"), "*\n");
    for (const name of ["first", "merged"]) write(repo, name, "mine");
    const result = await check(repo, { operation: "rebase", branch: "topic", target: "main" });
    expect(files(result, "fact.overwrites-untracked")).toEqual(["first", "merged"]);
  });

  /** A commit on top of `HEAD` that adds a submodule `lib`, of which nothing is to be shown. */
  function withSubmodule(repo: string): string {
    const settings = '[submodule "lib"]\n\tpath = lib\n\turl = ../lib\n\tignore = all\n';
    commit(repo, ".gitmodules", settings);
    git(
      ["update-index", "--add", "--cacheinfo", `160000,${output(repo, ["rev-parse", "HEAD"])},lib`],
      repo
    );
    const tree = output(repo, ["write-tree"]);
    git(["read-tree", "HEAD"], repo);
    return output(repo, ["commit-tree", tree, "-p", "HEAD", "-m", "lib"]);
  }

  it("names a file where the target has a submodule", async () => {
    const repo = freshRepo();
    const target = withSubmodule(repo);
    fs.writeFileSync(path.join(repo, ".git", "info", "exclude"), "lib\n");
    write(repo, "lib", "mine");
    for (const mode of ["hard", "merge", "keep"] as const) {
      const result = await check(repo, reset(mode, target));
      expect(files(result, "fact.overwrites-untracked")).toEqual(["lib"]);
    }
    const forward = await check(repo, { operation: "rebase", target });
    expect(files(forward, "fact.overwrites-untracked")).toEqual(["lib"]);
    git(["reset", "-q", "--keep", target], repo);
    expect(fs.statSync(path.join(repo, "lib")).isDirectory()).toBe(true);
    // A folder is all that a submodule needs.
    write(repo, "lib/mine", "mine");
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    expect((await check(repo, reset("hard", target))).verdict).toBe("no reason found");
    git(["reset", "-q", "--hard", target], repo);
    expect(fs.existsSync(path.join(repo, "lib", "mine"))).toBe(true);
    // Git writes another version of the submodule over a file in its place.
    const oid = output(repo, ["rev-parse", "HEAD"]);
    git(["update-index", "--cacheinfo", `160000,${oid},lib`], repo);
    const newer = output(repo, [
      "commit-tree",
      output(repo, ["write-tree"]),
      "-p",
      "HEAD",
      "-m",
      "x"
    ]);
    git(["read-tree", "HEAD"], repo);
    fs.rmSync(path.join(repo, "lib"), { recursive: true });
    write(repo, "lib", "mine");
    const keep = await check(repo, reset("keep", newer));
    expect(files(keep, "fact.overwrites-untracked")).toEqual(["lib"]);
    expect((await check(repo, reset("keep"))).verdict).toBe("no reason found");
    // Neither the target nor `git status` shows a marked one that a file replaced.
    git(["update-index", "--assume-unchanged", "lib"], repo);
    expect(files(await check(repo, reset("hard")), "fact.hidden-changes")).toEqual(["lib"]);
  });

  it("names the folder of a submodule where the target has a file", async () => {
    const repo = freshRepo();
    git(["branch", "-q", "file"], repo);
    git(["reset", "-q", "--hard", withSubmodule(repo)], repo);
    git(["switch", "-q", "file"], repo);
    fs.rmSync(path.join(repo, "lib"), { recursive: true, force: true });
    commit(repo, "lib", "a file\n");
    git(["switch", "-q", "main"], repo);
    write(repo, "lib/notes", "mine");
    for (const mode of ["hard", "merge", "keep"] as const) {
      const result = await check(repo, reset(mode, "file"));
      expect(files(result, "fact.overwrites-untracked")).toEqual(["lib/notes"]);
    }
    const onto = await check(repo, { operation: "rebase", target: "HEAD", onto: "file" });
    expect(files(onto, "fact.overwrites-untracked")).toEqual(["lib/notes"]);
    // Checked out, it is named as one.
    git(["init", "-q", "lib"], repo);
    const keep = await check(repo, reset("keep", "file"));
    expect(files(keep, "fact.overwrites-untracked")).toEqual(["lib/"]);
    git(["reset", "-q", "--keep", "file"], repo);
    expect(fs.statSync(path.join(repo, "lib")).isFile()).toBe(true);
    // A file that took its place is overwritten too.
    git(["reset", "-q", "--hard", "HEAD@{1}"], repo);
    fs.rmSync(path.join(repo, "lib"), { recursive: true });
    write(repo, "lib", "mine");
    const replaced = await check(repo, reset("keep", "file"));
    expect(files(replaced, "fact.overwrites-untracked")).toEqual(["lib"]);
    git(["reset", "-q", "--keep", "file"], repo);
    expect(fs.readFileSync(path.join(repo, "lib"), "utf8")).toBe("a file\n");
  });

  it("names a staged version that is not on disk, or that the disk can't show", async () => {
    const repo = freshRepo();
    const blob = output(repo, ["hash-object", "-w", "--stdin"], "only staged\n");
    git(["update-index", "--cacheinfo", `100644,${blob},a`], repo);
    git(["update-index", "--skip-worktree", "a"], repo);
    fs.rmSync(path.join(repo, "a"));
    expect(output(repo, ["status", "--porcelain"])).toBe("M  a");
    for (const mode of ["mixed", "keep"] as const) {
      expect(files(await check(repo, reset(mode)), "fact.loses-staged")).toEqual(["a"]);
    }
    const sparse = await check(repo, { operation: "commit" });
    expect(files(sparse, "fact.staged-differs-from-disk")).toEqual(["a"]);

    const other = freshRepo();
    git(["config", "core.fileMode", "false"], other);
    write(other, "new", "new\n");
    git(["add", "new"], other);
    expect((await check(other, reset("mixed"))).verdict).toBe("no reason found");
    git(["update-index", "--chmod=+x", "a", "new"], other);
    for (const mode of ["mixed", "keep"] as const) {
      expect(files(await check(other, reset(mode)), "fact.loses-staged")).toEqual(["a", "new"]);
    }
  });

  it("names what took the place of a deleted file, not a file whose case changed", async () => {
    const repo = freshRepo();
    fs.rmSync(path.join(repo, "a"));
    writeIn(repo, "a", "mine", "mine");
    const replaced = await check(repo, reset("hard"));
    expect(files(replaced, "fact.overwrites-untracked")).toEqual(["a/mine"]);
    git(["update-index", "--assume-unchanged", "a"], repo);
    const marked = await check(repo, reset("hard"));
    expect(files(marked, "fact.overwrites-untracked")).toEqual(["a/mine"]);
    git(["update-index", "--no-assume-unchanged", "a"], repo);

    fs.rmSync(path.join(repo, "a"), { recursive: true });
    git(["checkout", "-q", "--", "a"], repo);
    git(["mv", "-f", "a", "A"], repo);
    git(["commit", "-qm", "case"], repo);
    expect(rulesOf(await check(repo, reset("hard", "HEAD~1")))).toEqual(["fact.drops-commits"]);
  });

  it("names a file where the folder of a changed file belongs", async () => {
    const repo = freshRepo();
    fs.mkdirSync(path.join(repo, "x", "b", "c"), { recursive: true });
    write(repo, "x/b/c/d", "tracked\n");
    git(["add", "."], repo);
    git(["commit", "-qm", "deep"], repo);
    git(["branch", "-q", "before"], repo);
    write(repo, "x/b/c/d", "changed\n");
    git(["commit", "-qam", "changed"], repo);
    git(["switch", "-q", "before"], repo);
    const deep = output(repo, ["rev-parse", "HEAD"]);
    fs.rmSync(path.join(repo, "x", "b"), { recursive: true });
    write(repo, "x/b", "mine");
    for (const mode of ["hard", "merge", "keep"] as const) {
      const result = await check(repo, reset(mode, "main"));
      expect(files(result, "fact.overwrites-untracked")).toEqual(["x/b"]);
    }
    git(["reset", "-q", "--hard", "main"], repo);
    expect(fs.readFileSync(path.join(repo, "x", "b", "c", "d"), "utf8")).toBe("changed\n");

    // Ignored, it is just as much in the way.
    git(["switch", "-q", "-c", "again", deep], repo);
    fs.writeFileSync(path.join(repo, ".git", "info", "exclude"), "x/b\n");
    fs.rmSync(path.join(repo, "x", "b"), { recursive: true });
    write(repo, "x/b", "mine");
    const ignored = await check(repo, reset("keep", "main"));
    expect(files(ignored, "fact.overwrites-untracked")).toEqual(["x/b"]);
    git(["reset", "-q", "--hard", "main"], repo);
    expect(fs.readFileSync(path.join(repo, "x", "b", "c", "d"), "utf8")).toBe("changed\n");
  });

  it("names staged work that a reset gives up", async () => {
    const repo = freshRepo();
    write(repo, "a", "staged\n");
    git(["add", "a"], repo);
    expect(files(await check(repo, reset("merge")), "fact.loses-changes")).toEqual(["a"]);
    for (const mode of ["soft", "mixed", "keep"] as const) {
      expect((await check(repo, reset(mode))).verdict).toBe("no reason found");
    }
    write(repo, "a", "on disk\n");
    for (const mode of ["mixed", "keep"] as const) {
      expect(files(await check(repo, reset(mode)), "fact.loses-staged")).toEqual(["a"]);
    }
    // Then `git status` no longer says that the two differ.
    git(["update-index", "--assume-unchanged", "a"], repo);
    expect(files(await check(repo, reset("mixed")), "fact.loses-staged")).toEqual(["a"]);
    const staged = await check(repo, { operation: "commit" });
    expect(files(staged, "fact.staged-differs-from-disk")).toEqual(["a"]);
  });

  it("names staged files that reset --keep deletes for a file or folder of the target", async () => {
    const repo = removedInHead();
    git(["branch", "-q", "with", "HEAD~1"], repo);
    writeIn(repo, "file", "mine", "mine");
    write(repo, "folder", "mine");
    write(repo, "elsewhere", "mine");
    git(["add", "."], repo);
    const keep = await check(repo, reset("keep", "with"));
    expect(files(keep, "fact.loses-changes")).toEqual(["file/mine", "folder"]);
    expect((await check(repo, reset("keep"))).verdict).toBe("no reason found");
    // Newer versions of Git refuse for `folder`, but not for `file/mine`.
    git(["rm", "-qf", "folder"], repo);
    git(["reset", "-q", "--keep", "with"], repo);
    expect(fs.statSync(path.join(repo, "file")).isFile()).toBe(true);
    expect(fs.existsSync(path.join(repo, "elsewhere"))).toBe(true);

    // The target holds HEAD, and has nothing at all where HEAD has `file`.
    git(["reset", "-q", "--hard", "with"], repo);
    const later = cp.execFileSync(
      "git",
      ["commit-tree", "HEAD~1^{tree}", "-p", "HEAD", "-m", "x"],
      {
        cwd: repo,
        encoding: "utf8"
      }
    );
    git(["rm", "-q", "file"], repo);
    writeIn(repo, "file", "mine", "mine");
    git(["add", "."], repo);
    const removed = await check(repo, reset("keep", later.trim()));
    expect(rulesOf(removed)).toEqual(["fact.loses-changes"]);
    expect(files(removed, "fact.loses-changes")).toEqual(["file/mine"]);
    git(["reset", "-q", "--keep", later.trim()], repo);
    expect(fs.existsSync(path.join(repo, "file"))).toBe(false);
  });

  it("names conflicts that no stopped operation explains", async () => {
    const repo = freshRepo();
    write(repo, "a", "stashed\n");
    git(["stash", "-q"], repo);
    commit(repo, "a", "other\n");
    cp.spawnSync("git", ["stash", "pop", "-q"], { cwd: repo });
    for (const mode of ["soft", "mixed", "hard", "merge", "keep"] as const) {
      expect(files(await check(repo, reset(mode)), "fact.conflicts")).toEqual(["a"]);
    }
    // Ending the conflict writes the file over whatever took its place.
    fs.writeFileSync(path.join(repo, ".git", "info", "exclude"), "mine\n");
    fs.rmSync(path.join(repo, "a"));
    writeIn(repo, "a", "mine", "mine");
    const merge = await check(repo, reset("merge"));
    expect(files(merge, "fact.overwrites-untracked")).toEqual(["a/mine"]);
    git(["reset", "-q", "--merge"], repo);
    expect(fs.readFileSync(path.join(repo, "a"), "utf8")).toBe("other\n");
  });

  it("says so when it can't look for files in the way", async () => {
    const repo = freshRepo();
    const blob = cp.execFileSync("git", ["rev-parse", "HEAD:a"], { cwd: repo, encoding: "utf8" });
    const input = Array.from(
      { length: TARGET_FILE_LIMIT + 1 },
      (_, i) => `100644 blob ${blob.trim()}\tn${String(i).padStart(6, "0")}\n`
    ).join("");
    const tree = cp.execFileSync("git", ["mktree"], { cwd: repo, input, encoding: "utf8" }).trim();
    const made = ["commit-tree", tree, "-p", "HEAD", "-m", "many"];
    const many = cp.execFileSync("git", made, { cwd: repo, encoding: "utf8" }).trim();
    const tooMany = await check(repo, reset("hard", many));
    expect(tooMany.verdict).toBe("not known");
    expect(rulesOf(tooMany)).toEqual(["fact.untracked"]);

    // As in a partial clone that did not fetch the tree.
    fs.rmSync(path.join(repo, ".git", "objects", tree.slice(0, 2), tree.slice(2)), { force: true });
    expect(rulesOf(await check(repo, reset("hard", many)))).toEqual(["fact.untracked"]);
  });

  it("does not vouch for submodules that a reset goes into", async () => {
    const repo = freshRepo();
    fs.cpSync(newRepo(), gitPath(repo, "sub"), { recursive: true });
    git(["add", "sub"], repo);
    git(["commit", "-qm", "sub"], repo);
    expect((await check(repo, reset("hard"))).verdict).toBe("no reason found");
    git(["config", "submodule.recurse", "true"], repo);
    expect(rulesOf(await check(repo, reset("hard")))).toEqual(["fact.submodules"]);
  });
});

describe.concurrent("staged lines and the disk", () => {
  it("warns about partly staged, renamed, deleted and intent-to-add files", async () => {
    const repo = freshRepo();
    await trust(repo);
    for (const name of ["part", "old", "kept", "same"]) write(repo, name, `${name}\n1\n2\n3\n`);
    git(["add", "."], repo);
    git(["commit", "-qm", "files"], repo);
    write(repo, "part", "staged\n");
    git(["add", "part"], repo);
    write(repo, "part", "on disk\n");
    git(["mv", "old", "new"], repo);
    write(repo, "new", "old\n1\n2\n3\nmore\n");
    git(["rm", "-q", "--cached", "kept"], repo);
    write(repo, "same", "x\n");
    git(["mv", "-f", "a", "A"], repo);
    write(repo, "ita", "x\n");
    git(["add", "-N", "ita"], repo);
    const result = await check(repo, { operation: "commit" });
    expect(files(result, "fact.staged-differs-from-disk")).toEqual(["kept", "new", "part"]);
    expect(files(result, "fact.not-staged")).toEqual(["same"]);
    expect(files(result, "fact.intent-to-add")).toEqual(["ita"]);
    expect(result.verdict).toBe("reasons found");
    const mixed = await check(repo, { operation: "reset" });
    expect(files(mixed, "fact.loses-staged")).toEqual(["kept", "new", "part"]);
  });

  it("names few enough files in a reason to keep every reason in the answer", async () => {
    const repo = freshRepo();
    for (let i = 0; i < 25; i++) write(repo, `${"n".repeat(180)}${i}`, "x");
    git(["add", "-N", "."], repo);
    const result = await check(repo, { operation: "commit" });
    const reason = result.reasons.find((found) => found.rule === "fact.intent-to-add");
    expect(reason?.files?.join("").length).toBeLessThanOrEqual(2000);
    expect((reason?.files?.length ?? 0) + (reason?.more ?? 0)).toBe(25);
  });

  it("sees the files that status is told to hide", async () => {
    const repo = freshRepo();
    git(["config", "core.autocrlf", "true"], repo);
    for (const name of ["assumed", "skipped", "gone", "crlf", "sparse"])
      write(repo, name, `${name}\n`);
    git(["add", "."], repo);
    git(["commit", "-qm", "files"], repo);
    git(["update-index", "--assume-unchanged", "assumed", "gone", "crlf"], repo);
    git(["update-index", "--skip-worktree", "skipped", "sparse"], repo);
    write(repo, "assumed", "other\n");
    write(repo, "skipped", "other\n");
    write(repo, "crlf", "crlf\r\n");
    fs.rmSync(path.join(repo, "gone"));
    fs.rmSync(path.join(repo, "sparse"));
    await accept(repo, { requireCleanTree: ["reset"] });
    git(["add", POLICY_FILE], repo);
    git(["commit", "-qm", "policy"], repo);
    const result = await check(repo, { operation: "commit" });
    expect(files(result, "fact.hidden-changes")).toEqual(["assumed", "gone", "skipped"]);
    const hard = await check(repo, { operation: "reset", mode: "hard" });
    expect(hard.policyAllows).toBe(false);
  });

  it("says so when there are too many marked files to compare", async () => {
    const repo = freshRepo();
    await trust(repo);
    const names = Array.from({ length: MARKED_LIMIT + 1 }, (_, i) => `f${i}`);
    for (const name of names) write(repo, name, "x");
    git(["add", "."], repo);
    git(["update-index", "--assume-unchanged", ...names], repo);
    const result = await check(repo, { operation: "commit" });
    expect(rulesOf(result)).toContain("fact.work-tree");
  });
});

describe.concurrent("tampering with the file", () => {
  const forced: Step = { operation: "push", to: "main", force: "plain" };

  it("keeps the accepted rules when the file is loosened, removed or replaced", async () => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    expect((await check(repo, forced)).policy.file).toBe("accepted");

    write(repo, POLICY_FILE, policy({}));
    const loosened = await check(repo, forced);
    expect(loosened).toMatchObject({ policyAllows: false, policy: { file: "differs" } });
    expect(loosened.reasons).toContainEqual(expect.objectContaining({ source: "accepted" }));
    expect(loosened.limits.join()).toContain("differs from the accepted one");

    fs.rmSync(path.join(repo, POLICY_FILE));
    const removed = await check(repo, forced);
    expect(removed).toMatchObject({ policyAllows: false, policy: { file: "removed" } });

    // Another branch with its own, weaker file.
    git(["switch", "-q", "-c", "weak"], repo);
    write(repo, POLICY_FILE, policy({ protectedBranches: ["other"] }));
    git(["add", POLICY_FILE], repo);
    git(["commit", "-qm", "weak"], repo);
    expect((await check(repo, forced)).policyAllows).toBe(false);
  });

  it("applies a file nobody accepted, and what a changed file adds", async () => {
    const repo = freshRepo();
    await trust(repo);
    write(repo, POLICY_FILE, policy(PROTECT_MAIN));
    const unaccepted = await check(repo, forced);
    expect(unaccepted).toMatchObject({ policyAllows: false, policy: { file: "not accepted" } });
    expect(unaccepted.reasons).toContainEqual(expect.objectContaining({ source: "not accepted" }));
    expect(unaccepted.limits.join()).toContain("is not accepted");

    await accept(repo, { forbidForce: ["reset-hard"] });
    write(repo, POLICY_FILE, policy(PROTECT_MAIN));
    expect((await check(repo, forced)).policyAllows).toBe(false);
    expect((await check(repo, { operation: "reset", mode: "hard" })).policyAllows).toBe(false);
  });

  it("refuses with a broken file or a damaged record, whatever else holds", async () => {
    const repo = freshRepo();
    const commonDir = await accept(repo, {});
    write(repo, POLICY_FILE, "{");
    const broken = await check(repo, { operation: "commit" });
    expect(broken).toMatchObject({ verdict: "refused", policy: { file: "refused" } });
    expect(rulesOf(broken)).toContain("policy.file");

    fs.rmSync(path.join(repo, POLICY_FILE));
    fs.writeFileSync(acceptedFile(commonDir), "{");
    const damaged = await check(repo, { operation: "commit" });
    expect(damaged.policyAllows).toBe(false);
    expect(rulesOf(damaged)).toContain("policy.accepted");
    expect(damaged.policy.file).toBe("damaged");
    await trust(repo);
    expect((await ggl(["check", "commit"], repo)).out).toContain(
      "policy: what was accepted can't be read"
    );
    expect((await ggl(["policy"], repo)).out).toContain("accepted: can't be read");
  });

  it("shares the accepted rules with linked worktrees and a bare repository", async () => {
    const repo = freshRepo();
    await accept(repo, PROTECT_MAIN);
    const linked = gitPath(tempDir(), "linked");
    git(["worktree", "add", "-q", "-b", "other", linked], repo);
    const inLinked = await check(linked, forced);
    expect(inLinked).toMatchObject({ policyAllows: false, policy: { file: "removed" } });

    const bare = gitPath(tempDir(), "bare.git");
    git(["clone", "-q", "--bare", repo, bare], tempDir());
    const tree = gitPath(tempDir(), "tree");
    git(["worktree", "add", "-q", tree, "main"], bare);
    await accept(tree, PROTECT_MAIN);
    const inBare = await check(bare, { operation: "push", force: "plain" });
    expect(inBare).toMatchObject({ policyAllows: false, policy: { file: "not read" } });
    await expect(check(bare, { operation: "commit" })).rejects.toThrow("no work tree");
    await expect(check(bare, { operation: "rebase" })).rejects.toThrow("no work tree");
    await expect(check(bare, { operation: "reset" })).rejects.toThrow("no work tree");
  });
});

describe.concurrent("ggl policy and check as commands", () => {
  const terminal = (typed: string) => ({ isTerminal: true, ask: () => Promise.resolve(typed) });

  it("accepts only a folder name typed on a terminal", async () => {
    const repo = freshRepo();
    await trust(repo);
    write(repo, POLICY_FILE, policy(PROTECT_MAIN));
    const piped = await ggl(["policy", "accept"], repo, { ask: () => Promise.resolve("work") });
    expect(piped).toMatchObject({ code: 1, err: expect.stringContaining("terminal") });
    expect((await ggl(["policy", "accept"], repo, terminal("yes"))).code).toBe(1);
    for (const argv of [
      ["policy", "accept", "--yes"],
      ["policy", "forget"]
    ]) {
      expect((await ggl(argv, repo, terminal("work"))).code).toBe(2);
    }
    const { commonDir } = await resolveRepo(repo, gitBinary);
    expect(readAccepted(commonDir)).toEqual({ state: "none" });
  });

  it("asks for more than Enter at the root of a drive, which has no name", () => {
    expect(nameToType(path.parse(tempDir()).root)).toBe(path.parse(tempDir()).root);
    expect(nameToType(path.join(tempDir(), "work"))).toBe("work");
  });

  it("shows the rules with hidden characters visible and stores what it showed", async () => {
    const repo = freshRepo();
    await trust(repo);
    write(repo, POLICY_FILE, policy({ protectedBranches: ["m\u0430in"] }));
    let asked = "";
    const result = await gglJson(["policy", "accept"], repo, {
      isTerminal: true,
      ask: (question) => {
        asked = question;
        // Changed while the person reads.
        write(repo, POLICY_FILE, policy({}));
        return Promise.resolve("work");
      }
    });
    expect(asked).toContain(
      "Protected branches: m\u0430in (holds characters outside ASCII: U+430)"
    );
    expect(result.envelope.data).toMatchObject({
      action: "accepted",
      accepted: { protectedBranches: ["m\u0430in"] },
      differs: true
    });
    // The second time, what is replaced is shown too.
    await ggl(["policy", "accept"], repo, {
      isTerminal: true,
      ask: (question) => {
        asked = question;
        return Promise.resolve("no");
      }
    });
    expect(asked).toMatch(
      /Accepted until now:\n {2}Protected branches: m.*\n.*\nRules of .*\n {2}No restrictions/
    );
    expect((await ggl(["policy"], repo)).out).toContain("differs from the accepted one");
  });

  it("revokes what was accepted, also when it can't be read", async () => {
    const repo = freshRepo();
    await trust(repo);
    const { commonDir } = await resolveRepo(repo, gitBinary);
    const nothing = await ggl(["policy", "revoke"], repo, terminal("work"));
    expect(nothing).toMatchObject({
      code: 1,
      err: expect.stringContaining("Nothing was accepted")
    });

    write(repo, POLICY_FILE, policy(PROTECT_MAIN));
    await ggl(["policy", "accept"], repo, terminal("work"));
    fs.rmSync(path.join(repo, POLICY_FILE));
    const accepted = readAccepted(commonDir);
    expect(accepted.state).toBe("ok");
    const piped = await ggl(["policy", "revoke"], repo, { ask: () => Promise.resolve("work") });
    expect(piped).toMatchObject({ code: 1, err: expect.stringContaining("terminal") });
    expect((await ggl(["policy", "revoke"], repo, terminal("yes"))).code).toBe(1);
    expect(readAccepted(commonDir)).toEqual(accepted);

    let asked = "";
    const { envelope } = await gglJson(["policy", "revoke"], repo, {
      isTerminal: true,
      ask: (question) => {
        asked = question;
        return Promise.resolve("work");
      }
    });
    expect(asked).toContain("Accepted until now:\n  Protected branches: main\n");
    expect(envelope.data).toMatchObject({ action: "revoked", accepted: null });
    expect(readAccepted(commonDir)).toEqual({ state: "none" });

    fs.writeFileSync(acceptedFile(commonDir), "{");
    const damaged = await ggl(["policy", "revoke"], repo, terminal("work"));
    expect(damaged).toMatchObject({ code: 0, out: expect.stringContaining("\nrevoked\n") });
    expect(fs.existsSync(acceptedFile(commonDir))).toBe(false);
  });

  it("revokes without trust, and then reads no file of the repository", async () => {
    const repo = freshRepo();
    const { commonDir } = await resolveRepo(repo, gitBinary);
    await accept(repo, PROTECT_MAIN);
    write(repo, POLICY_FILE, "{");
    const { envelope } = await gglJson(["policy", "revoke"], repo, terminal("work"));
    expect(envelope).toMatchObject({
      data: { action: "revoked", accepted: null, file: "absent", fileProblem: null },
      limits: [expect.stringContaining("not trusted")]
    });
    expect(readAccepted(commonDir)).toEqual({ state: "none" });
    expect((await ggl(["policy", "revoke"], repo, terminal("work"))).code).toBe(1);
  });

  it("revokes only what the person was shown", async () => {
    const repo = freshRepo();
    await trust(repo);
    const { commonDir } = await resolveRepo(repo, gitBinary);
    await accept(repo, PROTECT_MAIN);
    const result = await ggl(["policy", "revoke"], repo, {
      isTerminal: true,
      ask: async () => {
        await accept(repo, EVERYTHING);
        return "work";
      }
    });
    expect(result).toMatchObject({ code: 1, err: expect.stringContaining("just changed") });
    expect(readAccepted(commonDir)).toMatchObject({ rules: EVERYTHING });
  });

  it("accepts nothing from a broken or missing file", async () => {
    const repo = freshRepo();
    await trust(repo);
    const ask = () => Promise.reject(new Error("must not ask"));
    const missing = await ggl(["policy", "accept"], repo, { isTerminal: true, ask });
    expect(missing.err).toContain("There is no");
    write(repo, POLICY_FILE, '{"version":1,"x\u202e":1}');
    const broken = await ggl(["policy", "accept"], repo, { isTerminal: true, ask });
    expect(broken.err).toContain("unknown key");
    expect(broken.err).not.toContain("\u202e");
  });

  it("can't be reached through a batch", async () => {
    const repo = freshRepo();
    await trust(repo);
    const questions = [
      { command: "policy", action: "accept" },
      { command: "policy", action: "revoke" },
      { command: "check", operation: "push" }
    ];
    const argv = ["batch", "--questions", JSON.stringify(questions)];
    const { envelope } = await gglJson(argv, repo);
    expect(envelope.data).toMatchObject({
      answers: [
        { ok: false, error: { code: "bad_input" } },
        { ok: false, error: { code: "bad_input" } },
        { ok: true, command: "check" }
      ]
    });
  });

  it("reads nothing of a repository that is not trusted", async () => {
    const repo = freshRepo();
    write(repo, POLICY_FILE, policy(PROTECT_MAIN));
    for (const argv of [["check", "push"], ["policy"], ["policy", "accept"]]) {
      expect((await ggl(argv, repo, terminal("work"))).code).toBe(3);
    }
  });

  it("refuses options that the operation does not take", async () => {
    for (const argv of [
      ["check"],
      ["check", "merge"],
      ["check", "commit", "--force"],
      ["check", "push", "--force", "--force-with-lease"],
      ["check", "push", "--delete", "--force"],
      ["check", "push", "--mirror"],
      ["check", "reset", "--hard"],
      ["check", "reset", "--mode", "harder"],
      ["check", "reset", "--onto", "x"],
      ["check", "push", "--root"],
      ["check", "commit", "--force-rebase"],
      ["check", "rebase", "--root", "--target", "x"]
    ]) {
      expect((await ggl(argv, tempDir())).code).toBe(2);
    }
    const repo = freshRepo();
    await trust(repo);
    for (const argv of [
      ["check", "reset", "--target=--hard"],
      ["check", "rebase", "--branch", "nope"],
      ["check", "push", "--remote", "nope"]
    ]) {
      expect((await ggl(argv, repo)).code).toBe(2);
    }
  });

  it("asks about a proposed rebase with --force-rebase and --root", async () => {
    const repo = freshRepo();
    await trust(repo);
    await accept(repo, PROTECT_MAIN);
    git(["update-ref", "refs/heads/base", "HEAD~1"], repo);
    const answer = async (...argv: string[]) =>
      (await gglJson(["check", "rebase", ...argv], repo)).envelope.data;
    // The plain step is up to date on its base; a proposed plan rewrites there.
    await expect(answer("--target", "base")).resolves.toMatchObject({ policyAllows: true });
    await expect(answer("--target", "base", "--force-rebase")).resolves.toMatchObject({
      policyAllows: false,
      verdict: "refused"
    });
    await expect(answer("--root")).resolves.toMatchObject({ policyAllows: true });
    await expect(answer("--root", "--force-rebase")).resolves.toMatchObject({
      policyAllows: false
    });
    const text = (await ggl(["check", "rebase", "--root", "--force-rebase"], repo)).out;
    expect(text).toContain("main is protected");
  });

  it("judges --force-rebase with no branch moving along, as the window does", async () => {
    const repo = freshRepo();
    await trust(repo);
    await accept(repo, { protectedBranches: ["release"] });
    git(["branch", "-q", "release", "HEAD~1"], repo);
    git(["config", "rebase.updateRefs", "true"], repo);
    const { envelope } = await gglJson(["check", "rebase", "--root", "--force-rebase"], repo);
    expect(envelope.data).toMatchObject({ policyAllows: true, branches: ["main"] });
  });

  it("changes nothing in the repository", async () => {
    const repo = freshRepo();
    await trust(repo);
    git(["update-index", "--assume-unchanged", "f"], repo);
    write(repo, "f", "changed");
    // A stale time, which a plain `git status` would write into the index.
    fs.utimesSync(path.join(repo, "a"), new Date(0), new Date(0));
    const snapshot = () =>
      fs
        .readdirSync(repo, { recursive: true, encoding: "utf8" })
        .sort()
        .map((name) => {
          const stat = fs.statSync(path.join(repo, name));
          return `${name} ${stat.isFile() ? fs.readFileSync(path.join(repo, name), "base64") : ""}`;
        });
    const before = snapshot();
    for (const argv of [["commit"], ["push", "--force"], ["reset", "--mode", "hard"], ["rebase"]]) {
      expect((await ggl(["check", ...argv], repo)).code).toBe(0);
    }
    expect(snapshot()).toEqual(before);
  });
});

// Not beside other tests: the environment belongs to all of them.
describe("variables that point Git elsewhere", () => {
  it("are not followed, and named", async () => {
    const repo = freshRepo();
    vi.stubEnv("GIT_INDEX_FILE", path.join(tempDir(), "index"));
    vi.stubEnv("GIT_ASKPASS", "x");
    try {
      const { limits, verdict } = await check(repo, { operation: "push" });
      expect(verdict).toBe("no reason found");
      expect(limits.join("\n")).toMatch(/ignored here.*: GIT_INDEX_FILE$/m);
    } finally {
      // Not all of them: the others keep the user's configuration out.
      vi.stubEnv("GIT_INDEX_FILE", undefined);
      vi.stubEnv("GIT_ASKPASS", undefined);
    }
    expect((await check(repo, { operation: "push" })).limits.join()).not.toContain("GIT_");
  });
});
