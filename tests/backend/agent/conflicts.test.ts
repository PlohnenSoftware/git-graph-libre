// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it, vi } from "vitest";

import {
  type ConflictsData,
  createConflictsCommand,
  REBASE_STEP_LIMIT
} from "@/agent/commands/conflicts";
import { resolveGitBinary } from "@/agent/git";
import { conflictedPaths } from "@/agent/mergeTree";

import { git } from "../helpers";
import { commit, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

const lines = (middle: string) => `a\n${middle}\nc\n`;

/** A trusted repository whose `side` and `main` both moved on from `base`. */
async function diverged(side: (repo: string) => void, main: (repo: string) => void) {
  const repo = newRepo();
  git(["config", "core.autocrlf", "false"], repo);
  // Background maintenance would remove files while `snapshot` walks the folder.
  git(["config", "maintenance.auto", "false"], repo);
  git(["config", "gc.auto", "0"], repo);
  commit(repo, "one", lines("b"));
  commit(repo, "two", "x\n");
  git(["checkout", "-q", "-b", "side"], repo);
  side(repo);
  git(["checkout", "-q", "main"], repo);
  main(repo);
  await trust(repo);
  return repo;
}

const clash = () =>
  diverged(
    (repo) => commit(repo, "one", lines("side")),
    (repo) => commit(repo, "one", lines("main"))
  );

const apart = () =>
  diverged(
    (repo) => commit(repo, "three", "side\n"),
    (repo) => commit(repo, "four", "main\n")
  );

async function ask(cwd: string, argv: string[]) {
  const { code, envelope } = await gglJson(["conflicts", ...argv], cwd);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as ConflictsData, limits: envelope.limits.join("\n") };
}

/** Asks as if Git were 2.`minor`. */
function run(repo: string, minor: number, operation: string) {
  const command = createConflictsCommand(() => Promise.resolve({ major: 2, minor }));
  const context = {
    cwd: repo,
    gitBinary: resolveGitBinary(undefined),
    isTerminal: false,
    ask: () => Promise.resolve("")
  };
  return command.run(context, { revision: "side", operation });
}

const oid = (repo: string, revision: string) =>
  execFileSync("git", ["rev-parse", revision], { cwd: repo, encoding: "utf8" }).trim();

/** Every file under a folder with a digest of its content. */
function snapshot(folder: string): string[] {
  return fs
    .readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => fs.statSync(path.join(folder, name)).isFile())
    .map((name) => {
      const content = fs.readFileSync(path.join(folder, name));
      return `${name} ${crypto.createHash("sha256").update(content).digest("hex")}`;
    })
    .sort();
}

/** Sends the temporary folder somewhere that can be looked at afterwards. */
function watchTemp(): string {
  const folder = tempDir("ggl-scratch-");
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, folder);
  return folder;
}

describe("conflicts: merge", () => {
  it("answers clean and leaves the object folder, index and work tree alone", async () => {
    const repo = await apart();
    write(repo, "one", "not committed\n");
    write(repo, "new", "untracked\n");
    const before = snapshot(repo);
    const scratch = watchTemp();

    const { data, limits } = await ask(repo, ["side"]);

    expect(data).toMatchObject({
      operation: "merge",
      status: "clean",
      head: { name: "HEAD", oid: oid(repo, "main") },
      revision: { name: "side", oid: oid(repo, "side") },
      files: []
    });
    expect(limits).toContain("commits only");
    expect(snapshot(repo)).toEqual(before);
    expect(fs.readdirSync(scratch)).toEqual([]);
  });

  it("names the conflicted file and leaves the repository alone", async () => {
    const repo = await clash();
    const before = snapshot(repo);
    const scratch = watchTemp();

    const { data } = await ask(repo, ["side"]);

    expect(data.status).toBe("conflict");
    expect(data.files).toEqual([{ path: "one", kinds: ["contents"] }]);
    expect(snapshot(repo)).toEqual(before);
    expect(fs.readdirSync(scratch)).toEqual([]);
  });

  it("reports rename and delete conflicts, which have no hunks", async () => {
    const repo = await diverged(
      (dir) => {
        git(["mv", "one", "moved"], dir);
        git(["rm", "-q", "two"], dir);
        git(["commit", "-qm", "move and delete"], dir);
      },
      (dir) => {
        git(["rm", "-q", "one"], dir);
        write(dir, "two", "changed\n");
        git(["commit", "-qam", "delete and change"], dir);
      }
    );

    const { data } = await ask(repo, ["side"]);

    expect(data.status).toBe("conflict");
    const byPath = Object.fromEntries(data.files.map((file) => [file.path, file.kinds]));
    expect(byPath.moved).toContain("rename/delete");
    expect(byPath.two).toContain("modify/delete");
  });

  it("reports a directory split that leaves a new file without a place", async () => {
    const repo = newRepo();
    fs.mkdirSync(path.join(repo, "d"));
    commit(repo, "d/one", "1\n2\n3\n");
    commit(repo, "d/two", "4\n5\n6\n");
    git(["checkout", "-q", "-b", "side"], repo);
    for (const [folder, name] of [
      ["A", "one"],
      ["B", "two"]
    ]) {
      fs.mkdirSync(path.join(repo, folder));
      git(["mv", `d/${name}`, `${folder}/${name}`], repo);
    }
    git(["commit", "-qm", "split"], repo);
    git(["checkout", "-q", "main"], repo);
    fs.mkdirSync(path.join(repo, "d"), { recursive: true });
    commit(repo, "d/new", "new\n");
    await trust(repo);

    const { data } = await ask(repo, ["side"]);

    expect(data.status).toBe("conflict");
    expect(data.files).toEqual([{ path: "d", kinds: ["directory rename unclear split"] }]);
  });

  it("merges into another revision than HEAD", async () => {
    const repo = await clash();
    git(["checkout", "-q", "-b", "other", "main~1"], repo);
    const { data } = await ask(repo, ["side", "--head", "main"]);
    expect(data).toMatchObject({ status: "conflict", head: { name: "main" } });
  });

  it("works in a bare repository", async () => {
    const source = await clash();
    const bare = tempDir();
    git(["clone", "-q", "--bare", source, "."], bare);
    await trust(bare);
    expect((await ask(bare, ["side", "--head", "main"])).data.status).toBe("conflict");
  });

  it("reads objects through a path that holds the list separator", async () => {
    const source = await clash();
    // Git splits the list of alternate object folders at this character.
    const separator = process.platform === "win32" ? ";" : ":";
    const repo = path.join(tempDir(), `a${separator}b`);
    git(["clone", "-q", source, repo], source);
    await trust(repo);
    expect((await ask(repo, ["origin/side"])).data.status).toBe("conflict");
  });

  it("refuses unrelated histories, as a merge does", async () => {
    const repo = await apart();
    git(["checkout", "-q", "--orphan", "alone"], repo);
    git(["commit", "-qm", "alone"], repo);
    const { code, envelope } = await gglJson(["conflicts", "main"], repo);
    expect(code).toBe(1);
    expect(envelope.error?.message).toContain("No common commit");
  });
});

describe("conflicts: attributes", () => {
  const union = "one merge=union\n";

  it("takes none from the checked-out branch when it is not merged into", async () => {
    const repo = await clash();
    git(["checkout", "-q", "-b", "other", "main~1"], repo);
    commit(repo, ".gitattributes", union);

    const { data } = await ask(repo, ["side", "--head", "main"]);

    expect(data.status).toBe("conflict");
  });

  it("takes none that are not committed", async () => {
    const repo = await clash();
    write(repo, ".gitattributes", union);
    expect((await ask(repo, ["side"])).data.status).toBe("conflict");
    expect((await ask(repo, ["side", "--operation", "cherry-pick"])).data.status).toBe("conflict");
  });

  it("takes those of the side that is merged into", async () => {
    const repo = await diverged(
      (dir) => commit(dir, "one", lines("side")),
      (dir) => {
        commit(dir, ".gitattributes", union);
        commit(dir, "one", lines("main"));
      }
    );
    git(["checkout", "-q", "side"], repo);

    expect((await ask(repo, ["side", "--head", "main"])).data.status).toBe("clean");
    expect(
      (await ask(repo, ["side", "--head", "main", "--operation", "cherry-pick"])).data
    ).toMatchObject({ status: "clean" });
  });

  // Real Git reads them from what is checked out, which is the result so far.
  it("takes those of the step before in a rebase", async () => {
    const added = await diverged(
      (dir) => {
        commit(dir, ".gitattributes", union);
        commit(dir, "one", lines("side"));
      },
      (dir) => commit(dir, "one", lines("main"))
    );
    const dropped = await diverged(
      (dir) => {
        commit(dir, ".gitattributes", union);
        git(["rm", "-q", ".gitattributes"], dir);
        git(["commit", "-qm", "drop"], dir);
        commit(dir, "one", lines("side"));
      },
      (dir) => commit(dir, "one", lines("main"))
    );
    const argv = ["main", "--operation", "rebase", "--head", "side"];

    expect((await ask(added, argv)).data.status).toBe("clean");
    expect((await ask(dropped, argv)).data.status).toBe("conflict");
  });

  it("says so where Git is too old to read them from a commit", async () => {
    const repo = await clash();
    expect((await run(repo, 43, "merge")).limits.join("\n")).not.toContain("attributes");
    expect((await run(repo, 42, "merge")).limits.join("\n")).toContain("attributes");
  });
});

describe("conflicts: shallow clone", () => {
  const clone = async (source: string) => {
    const repo = tempDir();
    const url = pathToFileURL(source).href;
    git(["clone", "-q", "--depth", "1", "--no-single-branch", url, "."], repo);
    await trust(repo);
    return repo;
  };

  it("is named where history seems unrelated", async () => {
    const repo = await clone(await clash());
    const { code, envelope } = await gglJson(["conflicts", "origin/side"], repo);
    expect(code).toBe(1);
    expect(envelope.error?.message).toContain("No common commit");
    expect(envelope.error?.message).toContain("shallow clone: older history is missing");
  });

  it("is named in the limits of an answer", async () => {
    const repo = await clone(await apart());
    const { limits } = await ask(repo, ["origin/side", "--operation", "rebase"]);
    expect(limits).toContain("shallow clone: older history is missing");
  });
});

describe("conflicts: programs of the repository", () => {
  it("declines when a merge driver is set, and does not run it", async () => {
    const repo = await clash();
    const mark = path.join(tempDir(), "ran").replaceAll("\\", "/");
    write(repo, ".gitattributes", "one merge=mine\n");
    git(["config", "merge.mine.driver", `touch "${mark}"`], repo);

    const { data } = await ask(repo, ["side"]);

    expect(data.status).toBe("unavailable");
    expect(data.reason).toContain("merge.mine.driver");
    expect(fs.existsSync(mark)).toBe(false);
  });

  it("runs no filter, even where merge.renormalize asks for it", async () => {
    const repo = await clash();
    const mark = path.join(tempDir(), "ran").replaceAll("\\", "/");
    write(repo, ".gitattributes", "one filter=mine\n");
    git(["config", "merge.renormalize", "true"], repo);
    git(["config", "filter.mine.clean", `touch "${mark}"; cat`], repo);
    git(["config", "filter.mine.smudge", `touch "${mark}"; cat`], repo);

    const { data, limits } = await ask(repo, ["side"]);

    expect(data.status).toBe("conflict");
    expect(limits).toContain("merge.renormalize: ignored");
    expect(fs.existsSync(mark)).toBe(false);
  });
});

describe("conflicts: cherry-pick", () => {
  it("picks cleanly, or names the file that stops it", async () => {
    const clean = await apart();
    expect((await ask(clean, ["side", "--operation", "cherry-pick"])).data.status).toBe("clean");

    const repo = await clash();
    const before = snapshot(repo);
    const { data } = await ask(repo, ["side", "--operation", "cherry-pick"]);
    expect(data).toMatchObject({
      status: "conflict",
      commit: oid(repo, "side"),
      files: [{ path: "one", kinds: ["contents"] }]
    });
    expect(snapshot(repo)).toEqual(before);
  });

  it("takes a root commit and refuses a merge commit", async () => {
    const repo = await apart();
    git(["checkout", "-q", "--orphan", "alone"], repo);
    git(["rm", "-rfq", "."], repo);
    commit(repo, "one", "another\n");
    git(["checkout", "-q", "main"], repo);
    const root = await ask(repo, ["alone", "--operation", "cherry-pick"]);
    expect(root.data.files).toEqual([{ path: "one", kinds: ["contents"] }]);

    git(["merge", "-q", "--no-ff", "-m", "both", "side"], repo);
    const { code, envelope } = await gglJson(
      ["conflicts", "HEAD", "--operation", "cherry-pick"],
      repo
    );
    expect(code).toBe(2);
    expect(envelope.error?.message).toContain("mainline");
  });
});

describe("conflicts: rebase", () => {
  const rebase = (repo: string) => ask(repo, ["main", "--operation", "rebase", "--head", "side"]);

  it("stops at the first commit that conflicts", async () => {
    const repo = await diverged(
      (dir) => {
        commit(dir, "three", "fine\n");
        commit(dir, "one", lines("side"));
        commit(dir, "two", "later\n");
      },
      (dir) => commit(dir, "one", lines("main"))
    );
    const before = snapshot(repo);

    const { data } = await rebase(repo);

    expect(data).toMatchObject({
      status: "conflict",
      commit: oid(repo, "side~1"),
      steps: { checked: 2, total: 3 },
      files: [{ path: "one", kinds: ["contents"] }]
    });
    expect(snapshot(repo)).toEqual(before);
  });

  it("builds each step on the one before", async () => {
    const repo = await diverged(
      (dir) => {
        commit(dir, "one", lines("first"));
        commit(dir, "one", lines("second"));
      },
      (dir) => commit(dir, "four", "main\n")
    );
    expect((await rebase(repo)).data).toMatchObject({
      status: "clean",
      steps: { checked: 2, total: 2 }
    });
  });

  it("leaves out patches that are already there, and merges", async () => {
    const repo = await diverged(
      (dir) => {
        commit(dir, "one", lines("same"));
        git(["checkout", "-q", "-b", "topic"], dir);
        commit(dir, "three", "topic\n");
        git(["checkout", "-q", "side"], dir);
        git(["merge", "-q", "--no-ff", "-m", "topic", "topic"], dir);
      },
      (dir) => {
        commit(dir, "four", "main\n");
        git(["cherry-pick", "side~1"], dir);
      }
    );
    // `side~1` is the change that `main` has already picked.
    const { data, limits } = await rebase(repo);
    expect(data).toMatchObject({ status: "clean", steps: { checked: 1, total: 1 } });
    expect(limits).toContain("merge commits: 1 left out");
  });

  it("replays nothing when the branch is already up to date", async () => {
    const repo = await diverged(
      (dir) => {
        for (let i = 0; i <= REBASE_STEP_LIMIT; i++) commit(dir, "three", `${i}\n`);
      },
      () => {}
    );
    const { data } = await rebase(repo);
    expect(data).toMatchObject({ status: "clean", steps: { checked: 0, total: 0 } });
  });

  it("says that rebase.rebaseMerges would keep the merges", async () => {
    const repo = await diverged(
      (dir) => {
        git(["checkout", "-q", "-b", "topic"], dir);
        commit(dir, "three", "topic\n");
        git(["checkout", "-q", "side"], dir);
        git(["merge", "-q", "--no-ff", "-m", "topic", "topic"], dir);
      },
      (dir) => commit(dir, "four", "main\n")
    );
    git(["config", "rebase.rebaseMerges", "true"], repo);
    const { limits } = await rebase(repo);
    expect(limits).toContain("rebase.rebaseMerges");
    expect(limits).not.toContain("as a plain rebase does");
  });

  it(`checks ${REBASE_STEP_LIMIT} commits at most`, async () => {
    const repo = await diverged(
      (dir) => {
        for (let i = 0; i <= REBASE_STEP_LIMIT; i++) commit(dir, "three", `${i}\n`);
      },
      (dir) => commit(dir, "four", "main\n")
    );
    const { data, limits } = await rebase(repo);
    expect(data).toMatchObject({
      status: "capped",
      steps: { checked: REBASE_STEP_LIMIT, total: REBASE_STEP_LIMIT + 1 }
    });
    expect(limits).toContain("20 of 21 commits checked");
    expect(limits).toContain("a real rebase can differ");
  });
});

describe("conflicts: refusals", () => {
  it("refuses a revision that excludes commits, without naming a Git command", async () => {
    const repo = await apart();

    for (const argv of [
      ["conflicts", "^side"],
      ["conflicts", "side", "--head", "^main"],
      ["show", "^side"]
    ]) {
      const { code, envelope } = await gglJson(argv, repo);
      expect(code, argv.join(" ")).toBe(2);
      expect(envelope.error?.message).toMatch(/^Not a commit: \^/);
    }
  });

  const ofAge = async (minor: number, operation: string) =>
    (await run(await clash(), minor, operation)).data as ConflictsData;

  it.each([
    ["merge", 37, "2.38"],
    ["cherry-pick", 39, "2.40"],
    ["rebase", 44, "2.45"]
  ])("answers unavailable for a %s with Git 2.%i", async (operation, minor, needed) => {
    const data = await ofAge(minor, operation);
    expect(data.status).toBe("unavailable");
    expect(data.reason).toContain(needed);
  });

  it("answers from the minimum on", async () => {
    expect((await ofAge(38, "merge")).status).toBe("conflict");
    expect((await ofAge(40, "cherry-pick")).status).toBe("conflict");
    expect((await ofAge(45, "rebase")).status).toBe("conflict");
  });

  it("refuses an untrusted repository and bad input", async () => {
    const repo = newRepo();
    const untrusted = await gglJson(["conflicts", "HEAD"], repo);
    expect(untrusted.code).toBe(3);

    await trust(repo);
    for (const argv of [
      [],
      ["no-such"],
      ["--revision=--output=x"],
      ["HEAD", "--operation", "squash"],
      ["HEAD", "--head", "no-such"]
    ]) {
      expect((await gglJson(["conflicts", ...argv], repo)).code).toBe(2);
    }
  });
});

describe("conflict messages", () => {
  const record = (kind: string, ...paths: string[]) =>
    [String(paths.length), ...paths, kind, "text\n", ""].join("\0");

  it("gives each listed file its conflict types, and keeps one that lists none", () => {
    const output = `${"a".repeat(40)}\0new\0\0${record("Auto-merging", "new")}${record(
      "CONFLICT (rename/delete)",
      "new",
      "old"
    )}${record("CONFLICT (submodule)", "sub")}`;
    expect(conflictedPaths(output, ["new"])).toEqual([
      { path: "new", kinds: ["rename/delete"] },
      { path: "sub", kinds: ["submodule"] }
    ]);
  });
});
