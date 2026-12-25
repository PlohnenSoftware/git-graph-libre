// SPDX-License-Identifier: AGPL-3.0-or-later
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { makeRepo } from "@tests/backend/helpers";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ALLOWED_GIT_ENVIRONMENT, createSimpleGit, gitClientFactory } from "@/backend/gitClient";

function findGitOnPath(): string | null {
  const names = process.platform === "win32" ? ["git.exe", "git"] : ["git"];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir === "") continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

describe("createSimpleGit and gitClientFactory", () => {
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
  const savedNoSystem = process.env.GIT_CONFIG_NOSYSTEM;
  let tempDir: string;
  let repoA: string;
  let repoB: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-git-client-"));
    repoA = makeRepo();
    repoB = makeRepo();
  });

  afterEach(() => {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    if (savedNoSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = savedNoSystem;
  });

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    fs.rmSync(repoA, { recursive: true, force: true });
    fs.rmSync(repoB, { recursive: true, force: true });
  });

  it("forwards ambient GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM through the allowlist", async () => {
    const customGlobal = path.join(tempDir, "custom.gitconfig");
    fs.writeFileSync(customGlobal, "[user]\n\tname = Custom Global User\n");
    process.env.GIT_CONFIG_GLOBAL = customGlobal;
    process.env.GIT_CONFIG_NOSYSTEM = "1";

    const output = await createSimpleGit(repoA).raw(["config", "--global", "--get", "user.name"]);
    expect(output.trim()).toBe("Custom Global User");
  });

  it("keeps unallowed Git environment variables blocked by simple-git", async () => {
    await expect(
      createSimpleGit(repoA).env({ GIT_EDITOR: "true" }).raw(["rev-parse", "--git-dir"])
    ).rejects.toThrow(/GIT_EDITOR/);
  });

  it("blocks top-level -C by default and permits it only with allowWorktreeDirFlag", async () => {
    await expect(
      createSimpleGit(repoA).raw(["-C", repoB, "rev-parse", "--show-toplevel"])
    ).rejects.toThrow(/allowUnsafeConfigPaths/);

    const output = await createSimpleGit({
      baseDir: repoA,
      allowWorktreeDirFlag: true
    }).raw(["-C", repoB, "rev-parse", "--show-toplevel"]);
    expect(fs.realpathSync(output.trim())).toBe(fs.realpathSync(repoB));
  });

  it("merges caller allowEnvironment entries without mutating ALLOWED_GIT_ENVIRONMENT", async () => {
    const before = [...ALLOWED_GIT_ENVIRONMENT];
    const git = createSimpleGit({
      baseDir: repoA,
      allowEnvironment: ["GIT_TRACE"]
    });
    const output = await git.env({ GIT_TRACE: "0" }).raw(["rev-parse", "--is-inside-work-tree"]);
    expect(output.trim()).toBe("true");
    expect([...ALLOWED_GIT_ENVIRONMENT]).toEqual(before);
  });

  it("configures gitClientFactory with -C support and updates repo and git binary cleanly", async () => {
    const factory = gitClientFactory(repoA, "git");
    const initialRoot = await factory.getInstance().raw(["rev-parse", "--show-toplevel"]);
    expect(fs.realpathSync(initialRoot.trim())).toBe(fs.realpathSync(repoA));

    const otherViaFlag = await factory
      .getInstance()
      .raw(["-C", repoB, "rev-parse", "--show-toplevel"]);
    expect(fs.realpathSync(otherViaFlag.trim())).toBe(fs.realpathSync(repoB));

    factory.setRepo(repoB);
    const switchedRoot = await factory.getInstance().raw(["rev-parse", "--show-toplevel"]);
    expect(fs.realpathSync(switchedRoot.trim())).toBe(fs.realpathSync(repoB));

    factory.setGitPath("git");
    const afterGitPath = await factory.getInstance().raw(["rev-parse", "--show-toplevel"]);
    expect(fs.realpathSync(afterGitPath.trim())).toBe(fs.realpathSync(repoB));
  });

  // Paths VS Code accepts for `git.path` but simple-git refuses by default.
  it.each([
    "C:/Program Files (x86)/Git/cmd/git.exe",
    "/opt/[git]/bin/git",
    "/home/jos\u00e9/bin/git",
    "C:\\Users\\Zo\u00eb\\git [portable]\\cmd\\git.exe"
  ])("accepts the unusual Git program path %s", (binary) => {
    expect(() => createSimpleGit({ baseDir: repoA, binary })).not.toThrow();
  });

  it("reports a Git program that is not there on its first command, not at creation", async () => {
    const git = createSimpleGit({ baseDir: repoA, binary: path.join(tempDir, "no [git]", "git") });

    await expect(git.raw(["--version"])).rejects.toThrow();
  });

  it("starts without a repository folder that is gone, and says so once", async () => {
    const lines: string[] = [];
    const gone = path.join(tempDir, "gone");

    const factory = gitClientFactory(gone, "git", (line) => lines.push(line));

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("[git]");
    expect(lines[0]).toContain("gone");
    factory.setRepo(repoB);
    const root = await factory.getInstance().raw(["rev-parse", "--show-toplevel"]);
    expect(fs.realpathSync(root.trim())).toBe(fs.realpathSync(repoB));
    expect(lines).toHaveLength(1);
  });

  it("does not throw when asked for a folder that is gone later", () => {
    const lines: string[] = [];
    const factory = gitClientFactory(repoA, "git", (line) => lines.push(line));
    expect(lines).toHaveLength(0);

    expect(() => factory.setRepo(path.join(tempDir, "moved"))).not.toThrow();
    expect(lines).toHaveLength(1);
    expect(() => factory.setGitPath("C:/Program Files (x86)/Git/cmd/git.exe")).not.toThrow();
    expect(lines).toHaveLength(2);
  });

  it("starts with no folder at all, as on a first run", () => {
    expect(() => gitClientFactory("", "git")).not.toThrow();
  });

  it("switches to and from an unusual Git program path without throwing", async () => {
    const factory = gitClientFactory(repoA, "git");

    expect(() => factory.setGitPath("C:/Program Files (x86)/Git/cmd/git.exe")).not.toThrow();
    factory.setGitPath("git");
    const root = await factory.getInstance().raw(["rev-parse", "--show-toplevel"]);
    expect(fs.realpathSync(root.trim())).toBe(fs.realpathSync(repoA));
  });

  it("runs Git from a path that contains a space", async () => {
    const realGit = findGitOnPath();
    expect(realGit).not.toBeNull();
    if (realGit === null) return;
    let spacedGit = realGit.replaceAll("\\", "/");
    if (!spacedGit.includes(" ")) {
      const spacedDir = path.join(tempDir, "git with space");
      fs.mkdirSync(spacedDir, { recursive: true });
      spacedGit = path.join(spacedDir, path.basename(realGit));
      fs.symlinkSync(realGit, spacedGit);
    }

    const version = await createSimpleGit({ baseDir: repoA, binary: spacedGit }).raw(["--version"]);
    expect(version).toContain("git version");
  });
});
