// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { BriefData } from "@/agent/commands/brief";
import { ANSWER_LIMIT_BYTES } from "@/agent/envelope";
import { setOperationLog } from "@/backend/utils/operationLog";

import { git, gitPath } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

const output = (args: string[], cwd: string) =>
  cp.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function brief(repo: string) {
  const { code, envelope } = await gglJson(["brief"], repo);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as BriefData, limits: envelope.limits };
}

async function trusted(repo: string = newRepo()): Promise<string> {
  await trust(repo);
  return repo;
}

let log: { dispose(): void } | undefined;
afterEach(() => log?.dispose());

describe("ggl brief", () => {
  it("answers exit 3 for an untrusted repository, having run only rev-parse", async () => {
    const lines: string[] = [];
    log = setOperationLog((line) => lines.push(line));
    const { code, envelope } = await gglJson(["brief"], newRepo());
    expect(code).toBe(3);
    expect(envelope).toMatchObject({ ok: false, data: null, error: { code: "untrusted" } });
    const commands = lines.flatMap((line) => line.match(/operation=(\S+)/)?.[1] ?? []);
    expect(new Set(commands)).toEqual(new Set(["agent.rev-parse"]));
  });

  it("reports branch, upstream, changes, stashes, worktrees and commits", async () => {
    const origin = newRepo();
    commit(origin, "keep", "keep\n".repeat(20));
    commit(origin, "both", "base\n");
    const repo = gitPath(tempDir(), "a clone with spaces");
    git(["clone", origin, repo], tempDir());
    git(["config", "user.email", "t@t.com"], repo);
    git(["config", "user.name", "T"], repo);
    git(["config", "commit.gpgsign", "false"], repo);
    commit(origin, "theirs", "1", "their commit");
    git(["fetch"], repo);
    commit(repo, "mine", "1", "my commit");
    write(repo, "both", "stashed\n");
    git(["stash", "push", "-m", "set aside"], repo);
    git(["mv", "keep", "renamed"], repo);
    write(repo, "both", "changed\n");
    write(repo, "new file", "1");
    const linked = gitPath(tempDir(), "linked");
    git(["worktree", "add", "-b", "other", linked], repo);
    git(["worktree", "lock", "--reason", "agent at work", linked], repo);

    const { data, limits } = await brief(await trusted(repo));

    const head = output(["rev-parse", "HEAD"], repo);
    expect(data.head).toEqual({ branch: "main", detached: false, oid: head });
    expect(data.upstream).toEqual({
      ref: "refs/remotes/origin/main",
      oid: output(["rev-parse", "origin/main"], repo),
      ahead: 1,
      behind: 1
    });
    expect(data.operation).toBeNull();
    expect(data.changes).toEqual({
      counts: { staged: 1, unstaged: 1, untracked: 1, conflicted: 0 },
      conflicted: [],
      staged: [{ path: "renamed", status: "R", from: "keep" }],
      unstaged: [{ path: "both", status: "M" }],
      untracked: [{ path: "new file", status: "?" }]
    });
    expect(data.stashes).toMatchObject([
      { index: 0, oid: output(["rev-parse", "stash"], repo), message: "On main: set aside" }
    ]);
    expect(data.worktrees).toMatchObject([
      { branch: "main", current: true, locked: null },
      { branch: "other", current: false, locked: "agent at work" }
    ]);
    expect(data.commits).toMatchObject([
      { oid: head, subject: "my commit", author: "T" },
      {},
      {},
      {}
    ]);
    expect(limits).toEqual([
      expect.stringMatching(/^last fetch: \d{4}-/),
      "submodules: their work trees were not looked into"
    ]);
  });

  it("gives the same facts as short text", async () => {
    const repo = await trusted();
    write(repo, "new", "1");
    const { code, out } = await ggl(["brief"], repo);
    expect(code).toBe(0);
    expect(out).toContain(`branch: main at ${output(["rev-parse", "HEAD"], repo)}`);
    expect(out).toContain("upstream: none\noperation: none\n");
    expect(out).toContain("changes: 0 staged, 0 unstaged, 1 untracked, 0 conflicted");
    expect(out).toContain("untracked ? new");
    expect(out).toContain("last fetch: unknown");
  });

  it("handles a repository with no commits", async () => {
    const repo = tempDir();
    git(["init", "-b", "main"], repo);
    const { data } = await brief(await trusted(repo));
    expect(data.head).toEqual({ branch: "main", detached: false, oid: null });
    expect(data.upstream).toBeNull();
    expect(data.commits).toEqual([]);
    expect(data.stashes).toEqual([]);
  });

  it("handles a detached HEAD", async () => {
    const repo = await trusted();
    git(["checkout", "--detach"], repo);
    const { data } = await brief(repo);
    expect(data.head).toEqual({
      branch: null,
      detached: true,
      oid: output(["rev-parse", "HEAD"], repo)
    });
  });

  it("says that a bare repository has no changes to read, and reads the rest", async () => {
    const bare = gitPath(tempDir(), "bare.git");
    git(["clone", "--bare", newRepo(), bare], tempDir());
    const { data, limits } = await brief(await trusted(bare));
    expect(data.changes).toEqual({ error: "A bare repository has no work tree" });
    expect(data.commits).toMatchObject([{ subject: "init" }]);
    expect(data.worktrees).toMatchObject([{ bare: true, current: true }]);
    expect(limits).toContain("changes: not read");
  });

  it("reports a stopped rebase and its conflicts", async () => {
    const repo = await trusted();
    git(["checkout", "-b", "side"], repo);
    commit(repo, "f", "side", "side");
    git(["checkout", "main"], repo);
    commit(repo, "f", "main", "main");
    git(["checkout", "side"], repo);
    expect(() => git(["rebase", "main"], repo)).toThrow();
    const { data } = await brief(repo);
    expect(data.operation).toEqual({
      kind: "rebase",
      branch: "side",
      onto: output(["rev-parse", "main"], repo),
      step: "1 of 1"
    });
    expect(data.changes).toMatchObject({ conflicted: [{ path: "f", status: "UU" }] });
  });

  it("says that a clone is shallow", async () => {
    const source = newRepo();
    commit(source, "second", "2");
    const shallow = gitPath(tempDir(), "shallow");
    git(["clone", "--depth=1", pathToFileURL(source).href, shallow], tempDir());
    const { data, limits } = await brief(await trusted(shallow));
    expect(limits).toContain("shallow clone: older history is missing");
    expect(data.commits).toHaveLength(1);
  });

  it("fetches nothing in a partial clone", async () => {
    const source = newRepo();
    git(["config", "uploadpack.allowFilter", "true"], source);
    const text = "line\n".repeat(50);
    commit(source, "old", text);
    git(["mv", "old", "new"], source);
    commit(source, "new", `${text}more\n`);
    const partial = gitPath(tempDir(), "partial");
    git(["clone", "--filter=blob:none", pathToFileURL(source).href, partial], tempDir());
    git(["reset", "--soft", "HEAD~1"], partial);
    const missing = () =>
      output(["rev-list", "--objects", "--all", "--missing=print"], partial)
        .split("\n")
        .filter((line) => line.startsWith("?"));
    const before = missing();
    expect(before).not.toEqual([]);

    const { data, limits } = await brief(await trusted(partial));

    expect(missing()).toEqual(before);
    expect(limits).toContainEqual(expect.stringContaining("partial clone"));
    expect(data.changes).toMatchObject({ counts: { staged: 2 } });
  });

  it("starts no program named by the configuration and leaves the index alone", async () => {
    const repo = await trusted();
    const markers = tempDir();
    const marker = (name: string) => `echo x > "${markers}/${name}"; false`;
    commit(repo, ".gitattributes", "*.txt diff=own\n");
    commit(repo, "a.txt", "1\n");
    fs.mkdirSync(path.join(repo, "hooks"));
    for (const hook of ["post-index-change", "pre-commit", "post-checkout"]) {
      write(repo, `hooks/${hook}`, `#!/bin/sh\necho x > "${markers}/${hook}"\n`);
      fs.chmodSync(path.join(repo, "hooks", hook), 0o755);
    }
    git(["config", "core.hooksPath", `${repo}/hooks`], repo);
    git(["config", "core.fsmonitor", marker("fsmonitor")], repo);
    git(["config", "diff.external", marker("external")], repo);
    git(["config", "diff.own.textconv", marker("textconv")], repo);
    git(["config", "log.showSignature", "true"], repo);
    write(repo, "a.txt", "2\n");
    // A file that only looks changed makes a plain `git status` rewrite the index.
    fs.utimesSync(path.join(repo, ".gitattributes"), new Date(0), new Date(0));
    const index = fs.readFileSync(path.join(repo, ".git", "index"));

    await brief(repo);

    expect(fs.readdirSync(markers)).toEqual([]);
    expect(fs.readFileSync(path.join(repo, ".git", "index"))).toEqual(index);
    // The traps are real: plain Git walks into them.
    cp.spawnSync("git", ["status"], { cwd: repo });
    cp.spawnSync("git", ["diff"], { cwd: repo });
    expect(fs.readdirSync(markers)).toEqual(
      expect.arrayContaining(["external", "fsmonitor", "post-index-change"])
    );
  });

  it("does not look into a submodule's work tree", async () => {
    const repo = await trusted();
    const sub = newRepo();
    git(["-c", "protocol.file.allow=always", "submodule", "add", sub, "sub"], repo);
    git(["commit", "-m", "add submodule"], repo);
    const markers = tempDir();
    git(["config", "core.fsmonitor", `echo x > "${markers}/sub"; false`], `${repo}/sub`);
    write(`${repo}/sub`, "f", "changed");
    const { data } = await brief(repo);
    expect(data.changes).toMatchObject({ counts: { unstaged: 0 } });
    expect(fs.readdirSync(markers)).toEqual([]);
  });

  it("ignores an inherited GIT_DIR", async () => {
    const repo = await trusted();
    const other = newRepo();
    commit(other, "g", "1", "elsewhere");
    vi.stubEnv("GIT_DIR", `${other}/.git`);
    vi.stubEnv("GIT_WORK_TREE", other);
    const { data } = await brief(repo);
    expect(data.commits).toMatchObject([{ subject: "init" }]);
  });

  it("shows 200 files and counts them all", async () => {
    const repo = await trusted();
    for (let i = 0; i < 230; i++) write(repo, `file-${i}`, "1");
    const { data, limits } = await brief(repo);
    const changes = data.changes as Exclude<BriefData["changes"], { error: string }>;
    expect(changes.counts.untracked).toBe(230);
    expect(changes.untracked).toHaveLength(200);
    expect(limits).toContain("files: 200 of 230 shown; git status lists the rest");
  });

  it("keeps the answer under 64 KiB and says what it cut", async () => {
    const repo = await trusted();
    const folder = "d".repeat(100);
    fs.mkdirSync(path.join(repo, folder));
    write(repo, `${folder}/tracked`, "1");
    git(["add", "."], repo);
    for (let i = 0; i < 200; i++) write(repo, `${folder}/${"é".repeat(90)}-${i}`, "1");
    for (let i = 0; i < 9; i++) git(["commit", "--allow-empty", "-m", "s".repeat(5000)], repo);
    const { out, code } = await ggl(["brief", "--json"], repo);
    expect(code).toBe(0);
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(ANSWER_LIMIT_BYTES);
    expect(JSON.parse(out).limits).toEqual(
      expect.arrayContaining([
        expect.stringContaining("to keep the answer under 64 KiB"),
        "long texts: cut to 1000 characters"
      ])
    );
  });

  it("lets one section fail on its own", async () => {
    const repo = await trusted();
    fs.writeFileSync(path.join(repo, ".git", "index"), "not an index");
    const { data, limits } = await brief(repo);
    expect(data.changes).toHaveProperty("error");
    expect(data.commits).toMatchObject([{ subject: "init" }]);
    expect(limits).toContain("changes: not read");
  });
});
