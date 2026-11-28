import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { makeRepo } from "@tests/backend/helpers";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ALLOWED_GIT_ENVIRONMENT, createSimpleGit, gitClientFactory } from "@/backend/gitClient";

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
});
