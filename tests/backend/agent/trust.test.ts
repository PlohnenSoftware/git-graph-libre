// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { addTrust, configDir, isTrusted, readTrustList, removeTrust } from "@/agent/trust";
import { canonicalizePath } from "@/backend/utils/git";

import { git, gitPath } from "../helpers";
import { ggl, gglJson, isolate, newRepo, tempDir } from "./fixture";

isolate();

const terminal = (typed: string) => ({ isTerminal: true, ask: () => Promise.resolve(typed) });

describe("the trust list", () => {
  it("lives in the user's own config folder", () => {
    const home = path.resolve("/home/u");
    const xdg = path.resolve("/xdg");
    expect(configDir({ APPDATA: "C:/Roaming" }, "win32", home)).toBe(
      path.join("C:/Roaming", "git-graph-libre")
    );
    expect(configDir({ XDG_CONFIG_HOME: xdg }, "linux", home)).toBe(
      path.join(xdg, "git-graph-libre")
    );
    expect(configDir({ XDG_CONFIG_HOME: "relative" }, "linux", home)).toBe(
      path.join(home, ".config", "git-graph-libre")
    );
    expect(configDir({ GGL_CONFIG_DIR: xdg }, "linux", home)).toBe(xdg);
  });

  it("adds, keeps one entry and removes, leaving no temporary file", () => {
    const dir = tempDir();
    addTrust("/b", dir);
    addTrust("/a", dir);
    addTrust("/a", dir);
    expect(readTrustList(dir).repositories).toEqual(["/a", "/b"]);
    expect(fs.readdirSync(dir)).toEqual(["trusted.json"]);
    expect(removeTrust(["/x", "/a"], dir)).toBe("/a");
    expect(removeTrust(["/a"], dir)).toBeNull();
    expect(isTrusted("/a", dir)).toBe(false);
    expect(isTrusted("/b", dir)).toBe(true);
  });

  it.skipIf(process.platform === "win32")("is readable by its owner only", () => {
    const dir = path.join(tempDir(), "config");
    addTrust("/a", dir);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(dir, "trusted.json")).mode & 0o777).toBe(0o600);
  });

  it.each(["{", "[]", '{"schema":2,"repositories":[]}', '{"schema":1,"repositories":["/a",1]}'])(
    "trusts nothing from a damaged file %s and does not overwrite it",
    (content) => {
      const dir = tempDir();
      fs.writeFileSync(path.join(dir, "trusted.json"), content);
      expect(readTrustList(dir)).toMatchObject({ repositories: [], damaged: true });
      expect(isTrusted("/a", dir)).toBe(false);
      expect(() => addTrust("/a", dir)).toThrow("damaged");
      expect(fs.readFileSync(path.join(dir, "trusted.json"), "utf8")).toBe(content);
    }
  );
});

describe("ggl trust", () => {
  it("refuses without a terminal, whatever is piped in", async () => {
    const repo = newRepo();
    const result = await ggl(["trust"], repo, { ask: () => Promise.resolve(path.basename(repo)) });
    expect(result).toMatchObject({ code: 1, err: expect.stringContaining("terminal") });
    expect(readTrustList().repositories).toEqual([]);
  });

  it("refuses a wrong folder name", async () => {
    const result = await ggl(["trust"], newRepo(), terminal("yes"));
    expect(result.code).toBe(1);
    expect(readTrustList().repositories).toEqual([]);
  });

  it("trusts every worktree after the folder name is typed", async () => {
    const repo = newRepo();
    const linked = gitPath(tempDir(), "linked");
    git(["worktree", "add", "-b", "other", linked], repo);
    let question = "";
    const added = await gglJson(["trust", repo], tempDir(), {
      isTerminal: true,
      ask: (asked) => {
        question = asked;
        return Promise.resolve(path.basename(repo));
      }
    });
    expect(added.code).toBe(0);
    expect(question).toContain("can start programs");
    const commonDir = await canonicalizePath(`${repo}/.git`);
    expect(readTrustList().repositories).toEqual([commonDir]);
    expect((await ggl(["brief"], linked)).code).toBe(0);

    const listed = await gglJson(["trust", "--list"], tempDir());
    expect(listed.envelope.data).toEqual({ action: "list", repositories: [commonDir] });
    expect((await ggl(["trust", "--remove", linked], tempDir())).code).toBe(0);
    expect(readTrustList().repositories).toEqual([]);
  });

  it("removes a repository that is gone by the path it had", async () => {
    const gone = gitPath(tempDir(), "gone");
    addTrust(await canonicalizePath(`${gone}/.git`));
    expect((await ggl(["trust", "--remove", gone], tempDir())).code).toBe(0);
    expect(readTrustList().repositories).toEqual([]);
    expect((await ggl(["trust", "--remove", gone], tempDir())).code).toBe(1);
  });

  it("warns that a damaged list trusts nothing", async () => {
    fs.mkdirSync(configDir(), { recursive: true });
    fs.writeFileSync(path.join(configDir(), "trusted.json"), "{");
    const listed = await gglJson(["trust", "--list"], tempDir());
    expect(listed.envelope.limits).toEqual([expect.stringContaining("damaged")]);
  });
});
