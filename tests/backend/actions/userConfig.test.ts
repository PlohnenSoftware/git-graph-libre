// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import type { SimpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { deleteUserDetails, editUserDetails } from "@/backend/actions/userConfig";
import { createSimpleGit } from "@/backend/gitClient";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

function makeGitRecorder() {
  const raw = vi.fn(async (_args: string[]) => "");
  const records: GitCommandRecord[] = [];
  return {
    git: { raw } as unknown as SimpleGit,
    raw,
    records,
    record: (entry: GitCommandRecord) => records.push(entry)
  };
}

describe("user config actions", () => {
  it("sets global user details and clears selected local overrides", async () => {
    const { git, raw, record, records } = makeGitRecorder();

    await editUserDetails(
      git,
      {
        repo: "/repo",
        scope: "global",
        name: "Ada",
        email: "ada@example.test",
        clearLocalName: true,
        clearLocalEmail: false
      },
      record
    );

    expect(raw.mock.calls.map(([args]) => args)).toEqual([
      ["config", "--global", "user.name", "Ada"],
      ["config", "--global", "user.email", "ada@example.test"],
      ["config", "--local", "--unset-all", "user.name"]
    ]);
    expect(records.map((entry) => entry.kind)).toEqual(["action", "action", "action"]);
  });

  it("unsets only selected local user detail keys", async () => {
    const { git, raw, record } = makeGitRecorder();

    await deleteUserDetails(
      git,
      {
        repo: "/repo",
        scope: "local",
        unsetName: false,
        unsetEmail: true
      },
      record
    );

    expect(raw.mock.calls.map(([args]) => args)).toEqual([
      ["config", "--local", "--unset-all", "user.email"]
    ]);
  });

  it("rejects empty user details before running git config", async () => {
    const { git, raw } = makeGitRecorder();

    await expect(
      editUserDetails(git, {
        repo: "/repo",
        scope: "local",
        name: "",
        email: "ada@example.test",
        clearLocalName: false,
        clearLocalEmail: false
      })
    ).rejects.toThrow("User name is required.");
    expect(raw).not.toHaveBeenCalled();
  });

  it("rejects invalid scopes and empty delete selections", async () => {
    const { git, raw } = makeGitRecorder();

    await expect(
      deleteUserDetails(git, {
        repo: "/repo",
        scope: "workspace" as never,
        unsetName: true,
        unsetEmail: false
      })
    ).rejects.toThrow("Git config scope must be local or global.");
    await expect(
      deleteUserDetails(git, {
        repo: "/repo",
        scope: "local",
        unsetName: false,
        unsetEmail: false
      })
    ).rejects.toThrow("At least one user detail must be selected for removal.");
    expect(raw).not.toHaveBeenCalled();
  });

  it("turns an unset exit code 5 into the included-file error, whatever Git's text says", async () => {
    const raw = vi.fn(async (_args: string[]) => {
      throw Object.assign(new Error("kein solcher Schlüssel"), { exitCode: 5 });
    });
    const failingGit = { raw } as unknown as SimpleGit;

    await expect(
      deleteUserDetails(failingGit, {
        repo: "/repo",
        scope: "local",
        unsetName: true,
        unsetEmail: false
      })
    ).rejects.toThrow(
      "The user name is set in a file that the Git config includes, so it cannot be removed here. Change it in that file."
    );
  });

  it("still tries the second unset when the first exits with 5 and names both that stayed", async () => {
    const raw = vi.fn(async (_args: string[]) => {
      throw Object.assign(new Error("exit 5"), { exitCode: 5 });
    });
    const failingGit = { raw } as unknown as SimpleGit;

    await expect(
      deleteUserDetails(failingGit, {
        repo: "/repo",
        scope: "local",
        unsetName: true,
        unsetEmail: true
      })
    ).rejects.toThrow(
      "The user name and user email are set in a file that the Git config includes, so they cannot be removed here. Change them in that file."
    );
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it("leaves every other unset error as it is", async () => {
    const raw = vi.fn(async (_args: string[]) => {
      throw Object.assign(new Error("fatal: boom"), { exitCode: 128 });
    });
    const failingGit = { raw } as unknown as SimpleGit;

    await expect(
      deleteUserDetails(failingGit, {
        repo: "/repo",
        scope: "local",
        unsetName: true,
        unsetEmail: false
      })
    ).rejects.toThrow("fatal: boom");
    expect(raw).toHaveBeenCalledTimes(1);
  });
});

describe("user config actions with an included config file (real Git)", () => {
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
  let configDir: string;
  let globalFile: string;

  beforeAll(() => {
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-cfg-userconfig-"));
    globalFile = path.join(configDir, "global");
    fs.writeFileSync(globalFile, "");
    process.env.GIT_CONFIG_GLOBAL = globalFile;
  });

  afterAll(() => {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  // A repo whose user.name lives only in a file that the local config
  // includes; user.email stays in the local config file itself.
  function makeRepoWithIncludedName(): string {
    const repo = makeRepo();
    git(["config", "--unset", "user.name"], repo);
    const included = path.join(configDir, `included-${path.basename(repo)}`);
    fs.writeFileSync(included, "[user]\n\tname = Included\n");
    // Git reads a backslash in an include path as an escape on Windows.
    fs.appendFileSync(
      path.join(repo, ".git", "config"),
      `[include]\n\tpath = ${included.replaceAll("\\", "/")}\n`
    );
    return repo;
  }

  it("removes the email and names the included name that stayed", async () => {
    const repo = makeRepoWithIncludedName();
    try {
      await expect(
        deleteUserDetails(createSimpleGit(repo), {
          repo,
          scope: "local",
          unsetName: true,
          unsetEmail: true,
          binary: "git"
        })
      ).rejects.toThrow(
        "The user name is set in a file that the Git config includes, so it cannot be removed here. Change it in that file."
      );

      const localConfig = fs.readFileSync(path.join(repo, ".git", "config"), "utf8");
      expect(localConfig).not.toContain("t@t.com");
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("clears the local email and names the included local name that stayed", async () => {
    const repo = makeRepoWithIncludedName();
    try {
      await expect(
        editUserDetails(createSimpleGit(repo), {
          repo,
          scope: "global",
          name: "Global Name",
          email: "global@example.test",
          clearLocalName: true,
          clearLocalEmail: true,
          binary: "git"
        })
      ).rejects.toThrow(
        "The user name is set in a file that the Git config includes, so it cannot be removed here. Change it in that file."
      );

      const localConfig = fs.readFileSync(path.join(repo, ".git", "config"), "utf8");
      expect(localConfig).not.toContain("t@t.com");
      expect(fs.readFileSync(globalFile, "utf8")).toContain("global@example.test");
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
