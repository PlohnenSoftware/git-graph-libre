// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { SimpleGit } from "simple-git";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { loadEngineAddon } from "@/backend/engine/addon";
import {
  WORKTREE_STATUS_ENGINE_CONCURRENCY,
  type WorktreeStatusAddon,
  type WorktreeStatusGate
} from "@/backend/engine/worktreeStatus";
import { readWorktrees } from "@/backend/engine/worktrees";
import { createSimpleGit } from "@/backend/gitClient";
import { WORKTREE_STATUS_CONCURRENCY, worktreeStatus } from "@/backend/queries/worktreeStatus";
import { loadWorktrees, type WorktreeListResult } from "@/backend/queries/worktrees";
import type { GitWorktree } from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";

import { git, gitPath, makeRepo, removeDir, untilQuiet } from "../helpers";

// `@/l10n` needs the `vscode` module, so the backend project gets the English
// bundle in its place.
vi.mock("@/l10n", async () => {
  const bundlePath = path.resolve(__dirname, "../../../l10n/bundle.l10n.json");
  const bundle: Record<string, string> = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
  return {
    t: (key: string, ...args: string[]) =>
      (bundle[key] ?? key).replace(/\{(\d+)\}/g, (_, index) => args[Number(index)] ?? "")
  };
});

const temporaryDirs: string[] = [];

// No real global or system Git configuration reaches these fixtures.
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-gitconfig-"));
fs.writeFileSync(path.join(configHome, "gitconfig"), "");
process.env.GIT_CONFIG_GLOBAL = path.join(configHome, "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";

afterEach(() => {
  vi.unstubAllEnvs();
  // A read given up at its timeout leaves its Git process running for a moment.
  for (const dir of temporaryDirs.splice(0)) removeDir(dir);
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

/**
 * A repository with `feat` and `other` in linked worktrees whose paths hold a
 * space and a non-ASCII letter, plus `spare`, `extra` and `more` for the
 * concurrency case. Everything lives under the test's own temporary directories.
 */
function makeFixture() {
  const repo = makeRepo();
  temporaryDirs.push(repo);
  const parent = tempDir("ngg-wt-");
  const paths: Record<string, string> = {};
  for (const name of ["feat", "other", "spare", "extra", "more"]) {
    git(["branch", name], repo);
    paths[name] = gitPath(parent, name === "feat" ? "wt feat é" : `wt ${name}`);
    git(["worktree", "add", paths[name], name], repo);
  }
  return {
    repo,
    parent,
    paths,
    client: createSimpleGit({ baseDir: repo, allowWorktreeDirFlag: true })
  };
}

/** A client whose `raw` calls can be intercepted; every other call passes through. */
function interceptRaw(
  client: SimpleGit,
  read: (args: string[], real: () => Promise<string>) => Promise<string>
): SimpleGit {
  const wrapped = Object.create(client) as SimpleGit;
  wrapped.raw = ((args: string[]) =>
    read(args, () => client.raw(args))) as unknown as SimpleGit["raw"];
  return wrapped;
}

const isStatus = (args: string[]) => args.includes("status");
const isList = (args: string[]) => args[0] === "worktree" && args[1] === "list";

describe("worktreeStatus", () => {
  it("marks a worktree with changes dirty, and one without changes clean", async () => {
    const { repo, paths, client } = makeFixture();
    fs.writeFileSync(path.join(paths.feat, "untracked é.txt"), "work");
    fs.writeFileSync(path.join(paths.feat, "f"), "edited");

    const result = await worktreeStatus(client, {
      repo,
      paths: [paths.feat, paths.other]
    });

    expect(result.statuses[paths.feat]).toEqual({ state: "dirty", count: 2, truncated: false });
    expect(result.statuses[paths.other]).toEqual({ state: "clean", count: 0, truncated: false });
  });

  it("lists the worktrees once, however many it reads", async () => {
    const { repo, paths, client } = makeFixture();
    const calls: string[][] = [];
    const spy = interceptRaw(client, (args, real) => {
      calls.push(args);
      return real();
    });

    const result = await worktreeStatus(spy, { repo, paths: Object.values(paths) });

    expect(Object.values(result.statuses).map(({ state }) => state)).toEqual(
      Array.from({ length: 5 }, () => "clean")
    );
    expect(calls.filter(isList)).toHaveLength(1);
    expect(calls.filter(isStatus)).toHaveLength(5);
  });

  it("takes the list from the reader it is given, and reads nothing when that fails", async () => {
    const { repo, paths, client } = makeFixture();
    const calls: string[][] = [];
    const spy = interceptRaw(client, (args, real) => {
      calls.push(args);
      return real();
    });
    const { value } = await loadWorktrees(client, repo);
    const requested = { repo, paths: [paths.feat, paths.other] };
    const states = async (listing: WorktreeListResult) => {
      const readWorktrees = async () => listing;
      const { statuses } = await worktreeStatus(spy, { ...requested, readWorktrees });
      return requested.paths.map((worktree) => statuses[worktree]?.state);
    };

    const withoutOther = value.filter((worktree) => worktree.branch !== "other");
    expect(await states({ value: withoutOther, error: null })).toEqual(["clean", "unknown"]);
    const error = { message: "no list", stderr: null, exitCode: 128, task: null };
    expect(await states({ value, error })).toEqual(["unknown", "unknown"]);
    expect(calls.map((args) => args[1])).toEqual([paths.feat]);
  });

  it("counts at most the path limit and says when there are more", async () => {
    const { repo, paths, client } = makeFixture();
    for (let index = 0; index < 25; index++) {
      fs.writeFileSync(path.join(paths.feat, `new-${index}.txt`), "x");
    }

    const result = await worktreeStatus(client, { repo, paths: [paths.feat] });

    expect(result.statuses[paths.feat]).toEqual({ state: "dirty", count: 20, truncated: true });
  });

  it.each(["no", "all"])("counts untracked files when Git shows %s of them", async (value) => {
    const { repo, paths, client } = makeFixture();
    git(["config", "status.showUntrackedFiles", value], repo);
    const folder = path.join(paths.feat, "node_modules", "pkg é");
    fs.mkdirSync(folder, { recursive: true });
    for (let index = 0; index < 50; index++) {
      fs.writeFileSync(path.join(folder, `${index}.js`), "x");
    }
    fs.writeFileSync(path.join(paths.feat, "new.txt"), "x");

    const result = await worktreeStatus(client, { repo, paths: [paths.feat, paths.other] });

    // The folder is one entry, however many files it holds.
    expect(result.statuses[paths.feat]).toEqual({ state: "dirty", count: 2, truncated: false });
    expect(result.statuses[paths.other]?.state).toBe("clean");
  });

  it("reads nothing for a path Git does not list, and says unknown rather than clean", async () => {
    const { repo, parent, client } = makeFixture();
    const outside = path.join(parent, "not a worktree");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "secret"), "x");
    const reads: string[][] = [];
    const spy = interceptRaw(client, async (args, real) => {
      reads.push(args);
      return real();
    });

    const result = await worktreeStatus(spy, { repo, paths: [outside] });

    expect(result.statuses[outside]).toEqual({ state: "unknown", count: 0, truncated: false });
    expect(reads.filter(isStatus)).toEqual([]);
  });

  it("says unknown for a stale entry whose folder is gone", async () => {
    const { repo, paths, client } = makeFixture();
    fs.rmSync(paths.spare, { recursive: true, force: true });

    const result = await worktreeStatus(client, { repo, paths: [paths.spare] });

    expect(result.statuses[paths.spare]?.state).toBe("unknown");
  });

  it("says unknown when the read fails, never clean", async () => {
    const { repo, paths, client } = makeFixture();
    const failing = interceptRaw(client, async (args, real) => {
      if (isStatus(args)) throw new Error("status failed");
      return real();
    });

    const result = await worktreeStatus(failing, { repo, paths: [paths.feat] });

    expect(result.statuses[paths.feat]?.state).toBe("unknown");
  });

  it("says unknown when the read has not finished by the timeout", async () => {
    const { repo, paths, client } = makeFixture();
    const hanging = interceptRaw(client, (args, real) =>
      isStatus(args) ? new Promise<string>(() => undefined) : real()
    );

    const result = await worktreeStatus(hanging, {
      repo,
      paths: [paths.feat],
      timeoutMs: 50
    });

    expect(result.statuses[paths.feat]?.state).toBe("unknown");
  });

  it("keeps the other rows when one read times out", async () => {
    const { repo, paths, client } = makeFixture();
    fs.writeFileSync(path.join(paths.other, "f"), "edited");
    const hanging = interceptRaw(client, (args, real) =>
      args.includes(paths.feat) && isStatus(args) ? new Promise<string>(() => undefined) : real()
    );

    const result = await worktreeStatus(hanging, {
      repo,
      paths: [paths.feat, paths.other],
      // Long enough for the real read beside it.
      timeoutMs: 2000
    });

    expect(result.statuses[paths.feat]?.state).toBe("unknown");
    expect(result.statuses[paths.other]?.state).toBe("dirty");
  });

  it("reads with the Git binary it is given, whatever repository the environment names", async () => {
    const { repo, paths, client } = makeFixture();
    fs.writeFileSync(path.join(paths.feat, "f"), "edited");
    const listOnly = interceptRaw(client, (args, real) =>
      isList(args) ? real() : Promise.reject(new Error("the shared client ran a status"))
    );
    vi.stubEnv("GIT_DIR", path.join(repo, "elsewhere"));

    const result = await worktreeStatus(listOnly, {
      repo,
      paths: [paths.feat, paths.other],
      binary: "git"
    });

    expect(result.statuses[paths.feat]).toEqual({ state: "dirty", count: 1, truncated: false });
    expect(result.statuses[paths.other]).toEqual({ state: "clean", count: 0, truncated: false });
  });

  it("ends a hung read at the timeout, with the processes Git started for it", async () => {
    const { repo, parent, paths, client } = makeFixture();
    fs.writeFileSync(path.join(paths.other, "f"), "edited");
    // Git asks this hook what changed in `feat`, and it answers only after a minute.
    const beats = gitPath(parent, "beats");
    const hook = gitPath(parent, "hook");
    const wait = `i=0; while [ $i -lt 600 ]; do echo x >> '${beats}'; sleep 0.1; i=$((i+1)); done`;
    fs.writeFileSync(hook, `#!/bin/sh\n${wait}\n`, { mode: 0o755 });
    git(["config", "extensions.worktreeConfig", "true"], repo);
    git(["config", "--worktree", "core.fsmonitor", hook], paths.feat);

    const result = await worktreeStatus(client, {
      repo,
      paths: [paths.feat, paths.other],
      binary: "git",
      timeoutMs: 2000
    });

    expect(result.statuses[paths.feat]?.state).toBe("unknown");
    expect(result.statuses[paths.other]?.state).toBe("dirty");
    await untilQuiet(beats);
  }, 60_000);

  it("reads at most a few worktrees at once", async () => {
    const { repo, paths, client } = makeFixture();
    let inFlight = 0;
    let peak = 0;
    const counted = interceptRaw(client, async (args, real) => {
      if (!isStatus(args)) return real();
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      const output = await real();
      inFlight--;
      return output;
    });
    const requested = [paths.feat, paths.other, paths.spare, paths.extra, paths.more];

    const result = await worktreeStatus(counted, { repo, paths: requested });

    expect(Object.keys(result.statuses).toSorted()).toEqual(requested.toSorted());
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(WORKTREE_STATUS_CONCURRENCY);
  });

  it("reads the other worktrees while a slow one holds its slot", async () => {
    const { repo, paths, client } = makeFixture();
    const others = [paths.other, paths.spare, paths.extra, paths.more];
    let finished = 0;
    let release: () => void = () => undefined;
    const othersDone = new Promise<void>((resolve) => {
      release = resolve;
    });
    // `feat` is asked for first and answers only after every other read has.
    const staged = interceptRaw(client, async (args, real) => {
      if (!isStatus(args)) return real();
      if (args.includes(paths.feat)) await othersDone;
      const output = await real();
      finished++;
      if (finished === others.length) release();
      return output;
    });

    const result = await worktreeStatus(staged, { repo, paths: [paths.feat, ...others] });

    expect(Object.values(result.statuses).map(({ state }) => state)).toEqual(
      Array.from({ length: 5 }, () => "clean")
    );
    expect(Object.keys(result.statuses)).toEqual([paths.feat, ...others]);
  });

  it("answers a requested path as it was sent, when it differs from Git's spelling", async () => {
    const { repo, paths, client } = makeFixture();
    const spelled = paths.other + path.sep;

    const result = await worktreeStatus(client, { repo, paths: [spelled] });

    expect(Object.keys(result.statuses)).toEqual([spelled]);
    expect(result.statuses[spelled]?.state).toBe("clean");
    expect(await canonicalizePath(spelled)).toBe(await canonicalizePath(paths.other));
  });
});

/** Five worktrees that only the list knows, so that nothing is read from disk. */
const listed: GitWorktree[] = ["one", "two é", "three", "four", "five"].map((name, index) => ({
  path: `/nowhere/${name}`,
  head: null,
  branch: name,
  detached: false,
  bare: false,
  isMain: index === 0,
  isCurrent: index === 0,
  locked: null,
  prunable: null
}));
const paths = listed.map((worktree) => worktree.path);

/** Wraps a read that takes a moment, and says how many of them ran at the same time at most. */
function counted(answerFor: (worktree: string) => string) {
  let running = 0;
  const seen = { peak: 0 };
  const read = async (worktree: string) => {
    running++;
    seen.peak = Math.max(seen.peak, running);
    // Long enough to overlap with the next read on a busy machine as well.
    await new Promise((resolve) => setTimeout(resolve, 25));
    running--;
    return answerFor(worktree);
  };
  return { read, seen };
}

/** Reads the statuses behind `gate`. Git finds two changes in every worktree, and is counted. */
async function readBehind(gate: WorktreeStatusGate) {
  const gitReads: string[] = [];
  const { read, seen } = counted(() => " M changed.txt\0?? new.txt\0");
  const raw = (args: string[]) => {
    gitReads.push(args[1]);
    return read(args[1]);
  };
  const { statuses } = await worktreeStatus({ raw } as unknown as SimpleGit, {
    ...gate,
    repo: "/nowhere/one",
    paths,
    readWorktrees: async () => ({ value: listed, error: null })
  });
  return { statuses: paths.map((worktree) => statuses[worktree]), gitReads, gitPeak: seen.peak };
}

const answer = (count: number, truncated = false) => JSON.stringify({ count, truncated });

function openGate(count: WorktreeStatusAddon["worktreeChangeSummary"]): WorktreeStatusGate {
  const addonProvider = () => ({ worktreeChangeSummary: count });
  return { backend: () => "auto", isVerified: () => true, addonProvider };
}

describe("worktreeStatus through the engine", () => {
  it("starts no Git process for a worktree the engine has read", async () => {
    const calls: unknown[][] = [];
    const counts = [answer(0), answer(3), answer(20), answer(20, true), answer(1)];
    const engine = openGate(async (...args) => {
      calls.push(args);
      return counts[paths.indexOf(args[0])];
    });

    const { statuses, gitReads } = await readBehind(engine);

    expect(gitReads).toEqual([]);
    // In any order: two reads start at the same time.
    expect(calls).toHaveLength(paths.length);
    expect(calls).toEqual(expect.arrayContaining(paths.map((worktree) => [worktree, 20, 5000])));
    expect(statuses).toEqual([
      { state: "clean", count: 0, truncated: false },
      { state: "dirty", count: 3, truncated: false },
      { state: "dirty", count: 20, truncated: false },
      { state: "dirty", count: 20, truncated: true },
      { state: "dirty", count: 1, truncated: false }
    ]);
  });

  const fromGit = { state: "dirty", count: 2, truncated: false };
  const failing = (message: string) => openGate(() => Promise.reject(new Error(message)));
  const working = openGate(async () => answer(9));

  it.each<[string, WorktreeStatusGate]>([
    ["with the git-cli setting", { ...working, backend: () => "git-cli" }],
    ["in an unverified repository", { ...working, isVerified: () => false }],
    ["without an addon", { ...working, addonProvider: () => null }],
    ["with an addon that can't count changes", openGate(undefined)],
    ["the engine declines", failing("Unsupported: a sparse index")],
    ["the engine doesn't trust", failing("Untrusted: owned by someone else")],
    ["the engine fails to read", failing("Git: a broken index")],
    ["the engine answers without a count for", openGate(async () => "{}")]
  ])("has Git read every worktree %s", async (_case, gate) => {
    const { statuses, gitReads } = await readBehind(gate);

    expect(gitReads.toSorted()).toEqual(paths.toSorted());
    expect(statuses).toEqual(paths.map(() => fromGit));
  });

  it("asks Git about one worktree only, and never after a timeout", async () => {
    const engine = openGate(async (worktree) => {
      if (worktree === paths[1]) throw new Error("Unsupported: a sparse index");
      if (worktree === paths[2]) throw new Error("Cancelled: Worktree status timed out");
      return answer(0);
    });

    const { statuses, gitReads } = await readBehind(engine);

    expect(gitReads).toEqual([paths[1]]);
    expect(statuses[1]).toEqual(fromGit);
    expect(statuses[2]).toEqual({ state: "unknown", count: 0, truncated: false });
    expect([0, 3, 4].map((index) => statuses[index]?.state)).toEqual(["clean", "clean", "clean"]);
  });

  it("reads two worktrees at a time in all requests together, where Git reads three", async () => {
    const { read, seen } = counted(() => answer(0));
    const alone = await readBehind(openGate(read));
    expect(alone.statuses.map((status) => status?.state)).toEqual(paths.map(() => "clean"));
    expect(seen.peak).toBe(WORKTREE_STATUS_ENGINE_CONCURRENCY);

    const both = await Promise.all([readBehind(openGate(read)), readBehind(openGate(read))]);
    expect(both.flatMap(({ statuses }) => statuses)).not.toContain(undefined);
    expect(seen.peak).toBe(WORKTREE_STATUS_ENGINE_CONCURRENCY);

    expect((await readBehind({})).gitPeak).toBe(WORKTREE_STATUS_CONCURRENCY);
  });
});

describe("worktreeStatus through the built engine", () => {
  // One repository for most cases: adding its worktrees takes longer than reading them.
  let root: string;
  let repo: string;
  const at = (name: string) => gitPath(root, `wt ${name} é`);
  const addFiles = (dir: string, count: number) => {
    fs.mkdirSync(dir, { recursive: true });
    for (let index = 0; index < count; index++) fs.writeFileSync(path.join(dir, `é${index}`), "");
  };

  beforeAll(() => {
    if (loadEngineAddon()?.worktreeChangeSummary === undefined) {
      throw new Error("Engine addon not built, or an old one: run pnpm run engine:build.");
    }
    root = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-wt-built-"));
    repo = makeRepo();
    for (const name of ["clean", "mixed", "limit", "over", "folder", "moved"]) {
      git(["worktree", "add", "--detach", at(name)], repo);
    }
    // `D  f`, `?? f` and `AM both`
    git(["rm", "--cached", "f"], at("mixed"));
    fs.writeFileSync(path.join(at("mixed"), "both"), "staged");
    git(["add", "both"], at("mixed"));
    fs.writeFileSync(path.join(at("mixed"), "both"), "edited again");
    addFiles(at("limit"), 20);
    addFiles(at("over"), 21);
    addFiles(gitPath(at("folder"), "new"), 50);
    fs.renameSync(path.join(at("moved"), "f"), path.join(at("moved"), "g"));
    git(["add", "--intent-to-add", "g"], at("moved"));
  });

  afterAll(() => {
    for (const dir of [repo, root]) removeDir(dir);
  });

  /** The engine's answer, which must be Git's own, and the Git commands that it took. */
  async function readBoth(main: string, worktrees: string[], timeoutMs = 5000) {
    const client = createSimpleGit({ baseDir: main, allowWorktreeDirFlag: true });
    const request = { repo: main, paths: worktrees, binary: "git", timeoutMs };
    const gate = { backend: () => "auto" as const, isVerified: () => true };
    const commands: string[] = [];
    const { statuses } = await worktreeStatus(client, {
      ...request,
      ...gate,
      recordGitCommand: ({ label }) => commands.push(label),
      readWorktrees: (git_, listed_, record) => readWorktrees(git_, listed_, gate, record)
    });
    expect(statuses).toEqual((await worktreeStatus(client, request)).statuses);
    return { statuses: worktrees.map((worktree) => statuses[worktree]), commands };
  }

  const status = (state: string, count = 0, truncated = false) => ({ state, count, truncated });

  it.each(["normal", "no", "all"])(
    "agrees with Git, which shows %s untracked files",
    async (value) => {
      git(["config", "status.showUntrackedFiles", value], repo);
      const names = ["clean", "mixed", "limit", "over", "folder"];

      const { statuses, commands } = await readBoth(repo, [repo, ...names.map(at)]);

      expect(statuses).toEqual([
        status("clean"),
        status("clean"),
        status("dirty", 3),
        status("dirty", 20),
        status("dirty", 20, true),
        status("dirty", 1)
      ]);
      expect(commands).toEqual([]);
    }
  );

  it("leaves the one worktree to Git that the engine declines", async () => {
    // Git finds that `f` was renamed to `g`, which the engine can't.
    const { statuses, commands } = await readBoth(repo, [at("moved"), at("clean")]);

    expect(statuses).toEqual([status("dirty", 1), status("clean")]);
    expect(commands).toEqual(["worktree.changes"]);
  });

  it("knows no status of a bare repository, nor of a worktree that is gone", async () => {
    const bare = gitPath(root, "bare.git");
    git(["clone", "--bare", repo, bare], root);
    git(["worktree", "add", "--detach", at("linked")], bare);
    git(["worktree", "add", "--detach", at("gone")], bare);
    addFiles(at("linked"), 2);

    const both = await readBoth(bare, [bare, at("linked")]);
    expect(both).toEqual({ statuses: [status("unknown"), status("dirty", 2)], commands: [] });

    // The engine leaves the list to Git now, which knows why a worktree is stale.
    removeDir(at("gone"));
    const { statuses, commands } = await readBoth(bare, [at("gone"), at("linked")]);
    expect(statuses).toEqual([status("unknown"), status("dirty", 2)]);
    expect(commands).toEqual(["worktrees.list"]);
  });

  it("gives up on a read that hangs, and starts no Git that would hang as well", async () => {
    const hung = makeRepo();
    temporaryDirs.push(hung);
    // Both run this program to compare `f` with the index, because its size is the same.
    git(["config", "filter.slow.clean", "sleep 1; cat"], hung);
    fs.writeFileSync(path.join(hung, ".gitattributes"), "f filter=slow\n");
    fs.writeFileSync(path.join(hung, "f"), "y");

    const { statuses, commands } = await readBoth(hung, [hung], 200);

    expect(statuses).toEqual([status("unknown")]);
    expect(commands).toEqual([]);
  });
});
