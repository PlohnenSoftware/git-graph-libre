// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadEngineAddon } from "@/backend/engine/addon";
import {
  findStashEntry,
  mapEngineFileChange,
  parseEngineCommitDetails,
  parseEngineCommitFile,
  parseEngineStashEntries,
  stashEntryPayload
} from "@/backend/engine/details";
import {
  createRepoReader,
  didEngineServeRead,
  isEngineFallbackError,
  type LoadCommitsArgs,
  resetEngineServedRead
} from "@/backend/engine/index";
import { readStagedFile } from "@/backend/engine/stagedFile";
import { createSimpleGit } from "@/backend/gitClient";
import { commitComparison } from "@/backend/queries/commitComparison";
import { commitDetails } from "@/backend/queries/commitDetails";
import { loadCommits } from "@/backend/queries/loadCommits";
import { loadRepoInfo } from "@/backend/queries/loadRepoInfo";
import { searchCommits as searchCommitsQuery } from "@/backend/queries/searchCommits";
import type { GitCommitNode } from "@/backend/types";
import { getRemoteUrl } from "@/backend/utils/git";

/**
 * Cross-backend parity, built to grow: every read wired to the engine gains
 * a case here, driven against both implementations over the same real
 * repositories. A divergence is an engine bug, not a test to relax.
 *
 * The engine half runs only when an addon is built (`pnpm run
 * engine:build`); otherwise it skips with a message and the CLI half still
 * verifies. Nothing here may depend on engine-only behavior.
 */

type ParityCase = {
  name: string;
  make: () => string;
  expected: string | null;
};

const cases: ParityCase[] = (() => {
  const dirs: string[] = [];
  const track = (dir: string): string => {
    dirs.push(dir);
    return dir;
  };

  return [
    {
      name: "origin with an https fetch url",
      make: () =>
        track(
          (() => {
            const dir = makeRepo();
            git(["remote", "add", "origin", "https://github.com/some/repo.git"], dir);
            return dir;
          })()
        ),
      expected: "https://github.com/some/repo.git"
    },
    {
      name: "origin with a separate push url still reports the fetch url",
      make: () =>
        track(
          (() => {
            const dir = makeRepo();
            git(["remote", "add", "origin", "https://github.com/some/repo.git"], dir);
            git(["remote", "set-url", "--push", "origin", "git@github.com:some/repo.git"], dir);
            return dir;
          })()
        ),
      expected: "https://github.com/some/repo.git"
    },
    {
      name: "repository with no remotes",
      make: () => track(makeRepo()),
      expected: null
    },
    {
      name: "directory that is not a repository",
      make: () => track(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-plain-"))),
      expected: null
    }
  ];
})();

const built: { dir: string; expected: string | null }[] = [];

beforeAll(() => {
  for (const parityCase of cases)
    built.push({ dir: parityCase.make(), expected: parityCase.expected });
});

afterAll(() => {
  for (const { dir } of built) fs.rmSync(dir, { recursive: true, force: true });
});

describe("engine/CLI parity: remoteUrl", () => {
  it("the CLI arm matches the recorded expectation on every case", async () => {
    for (const { dir, expected } of built) {
      expect(await getRemoteUrl(dir, "git")).toBe(expected);
    }
  });

  it("the engine agrees with the CLI on every case", async (context) => {
    const addon = loadEngineAddon();
    if (addon === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    for (const { dir, expected } of built) {
      const cli = await getRemoteUrl(dir, "git");
      // The engine contract is URL-or-null-or-decline: a decline is not a
      // divergence, it is the reader's cue to serve the CLI value — which the
      // CLI half above pins. Anything else must equal the CLI byte for byte.
      let served: string | null | undefined;
      try {
        const url = await addon.remoteUrl(dir, "origin");
        served = (url ?? "").trim() || null;
      } catch (error: unknown) {
        expect(isEngineFallbackError(error)).toBe(true);
      }
      if (served !== undefined) expect(served).toBe(cli);
      expect(cli).toBe(expected);
    }
  });

  it("the reader serves the CLI value on either preference", async () => {
    for (const preference of ["auto", "git-cli"] as const) {
      const reader = createRepoReader({ preference, gitPath: "git" });
      for (const { dir, expected } of built) {
        expect(await reader.getRemoteUrl(dir)).toBe(expected);
      }
    }
  });
});

describe("engine/CLI parity: repoInfo", () => {
  // One engine call against several CLI invocations: the reader serves head,
  // tags and stashes from the engine and fills the rest from the CLI pieces.
  // The table asserts the composed shape equals the CLI read byte for byte,
  // so a divergence is an engine or mapping bug — never a test to relax.
  // loadBranches is untouched by this slice: branch filtering (hidden
  // remotes, remote-head toggles) travels on its own message, so the
  // multi-remote case below pins names with URLs, not branch visibility.
  type RepoFixture = { name: string; dir: string; showStashes: boolean };
  const fixtures: RepoFixture[] = [];

  beforeAll(() => {
    const plain = makeRepo();

    const featured = makeRepo();
    git(["checkout", "-b", "feature"], featured);
    fs.writeFileSync(path.join(featured, "g"), "y");
    git(["add", "."], featured);
    git(["commit", "-m", "feat"], featured);
    git(["checkout", "main"], featured);
    git(["remote", "add", "origin", "https://github.com/some/repo.git"], featured);
    git(["remote", "set-url", "--push", "origin", "git@github.com:some/repo.git"], featured);
    git(["remote", "add", "upstream", "https://github.com/up/repo.git"], featured);
    git(["tag", "v2.0.0"], featured);
    git(["tag", "-a", "v10.0.0", "-m", "annotated"], featured);
    fs.writeFileSync(path.join(featured, "f"), "one");
    git(["stash", "push", "-m", "one"], featured);
    fs.writeFileSync(path.join(featured, "f"), "two");
    git(["stash", "push", "-m", "two"], featured);

    const detached = makeRepo();
    const headCommit = cp
      .execFileSync("git", ["rev-parse", "HEAD"], { cwd: detached, encoding: "utf8" })
      .trim();
    git(["checkout", headCommit], detached);

    // Unborn and commitless: initialised, configured, never committed.
    const unborn = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-unborn-"));
    git(["init", "-b", "main"], unborn);
    git(["config", "user.email", "t@t.com"], unborn);
    git(["config", "user.name", "T"], unborn);

    fixtures.push(
      { name: "plain repository", dir: plain, showStashes: true },
      { name: "featured repository", dir: featured, showStashes: true },
      { name: "featured repository with stashes off", dir: featured, showStashes: false },
      { name: "detached HEAD", dir: detached, showStashes: true },
      { name: "unborn branch", dir: unborn, showStashes: true }
    );
  });

  afterAll(() => {
    for (const { dir } of fixtures) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("the reader agrees with the CLI on every fixture", async (context) => {
    const addon = loadEngineAddon();
    if (addon === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    for (const { name, dir, showStashes } of fixtures) {
      resetEngineServedRead();
      const [viaAuto, viaCli, direct] = await Promise.all([
        createRepoReader({ preference: "auto", gitPath: "git" }).loadRepoInfo({
          repoPath: dir,
          showStashes,
          git: createSimpleGit(dir)
        }),
        createRepoReader({ preference: "git-cli", gitPath: "git" }).loadRepoInfo({
          repoPath: dir,
          showStashes,
          git: createSimpleGit(dir)
        }),
        loadRepoInfo(createSimpleGit(dir), { repo: dir, showStashes })
      ]);
      expect(viaAuto, name).toEqual(direct);
      expect(viaCli, name).toEqual(direct);
      expect(didEngineServeRead(), name).toBe(true);
    }
  });
});

describe("engine/CLI parity: loadCommits", () => {
  // Every read wired to the engine gains a cross-backend parity case that
  // drives both against the same real repository and asserts identical
  // output — a divergence is an engine or mapping bug, never a test to
  // relax, with two documented exceptions below.
  //
  // The `*` row carries "now" from whichever backend ran first, so its date
  // is masked on both sides; everything else compares byte for byte,
  // including the served flag (reroutes must attribute the CLI).
  //
  // Known CLI quirk, normalized only in the author cases: the detached-HEAD
  // recovery query re-applies the author filter against HEAD alone (not the
  // selected refs), so when HEAD is filtered out the CLI prepends a match
  // that already appears below — adjacently or pages apart. The engine is
  // provably correct there (its walk has no such fix-up), and the loader
  // keeps that bug until its own behavior slice — the collapse below is
  // scoped to those cases so nothing else can hide behind it.
  type CommitsFixture = { name: string; dir: string };

  const fixtures: Record<string, CommitsFixture> = {};
  const dirs: string[] = [];

  const EPOCH = 1700000000;

  function commitAt(
    dir: string,
    file: string,
    content: string,
    message: string,
    epoch: number,
    author?: string
  ): void {
    fs.writeFileSync(path.join(dir, file), content);
    git(["add", file], dir);
    cp.execFileSync("git", ["commit", "-m", message], {
      cwd: dir,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: `${epoch} +0000`,
        GIT_COMMITTER_DATE: `${epoch} +0000`,
        ...(author === undefined
          ? {}
          : { GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: `${author.toLowerCase()}@x.com` })
      }
    });
  }

  function initBare(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-commits-"));
    dirs.push(dir);
    git(["init", "-b", "main"], dir);
    git(["config", "user.email", "ada@x.com"], dir);
    git(["config", "user.name", "Ada"], dir);
    git(["config", "commit.gpgsign", "false"], dir);
    git(["config", "tag.gpgsign", "false"], dir);
    return dir;
  }

  function mergeAt(dir: string, branch: string, message: string, epoch: number): void {
    cp.execFileSync("git", ["merge", "-q", "--no-ff", branch, "-m", message], {
      cwd: dir,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: `${epoch} +0000`,
        GIT_COMMITTER_DATE: `${epoch} +0000`
      }
    });
  }

  /** Branchy history with two authors, a merge, tags and a stash. */
  function makeBranchy(dirty: boolean): string {
    const dir = initBare();
    let epoch = EPOCH;
    const next = (): number => {
      epoch += 600;
      return epoch;
    };
    commitAt(dir, "a.txt", "a", "first", next());
    commitAt(dir, "b.txt", "b", "second", next());
    git(["checkout", "-qb", "feature"], dir);
    commitAt(dir, "f.txt", "f", "feature one", next());
    commitAt(dir, "g.txt", "g", "feature two", next(), "Bob");
    git(["checkout", "-q", "main"], dir);
    commitAt(dir, "c.txt", "c", "third", next());
    mergeAt(dir, "feature", "merge feature", next());
    git(["tag", "-a", "-m", "release", "v1.0.0"], dir);
    git(["tag", "light"], dir);
    // A signed tag without keys: the block below is exactly what
    // `%(contents:signature)` reports, so the CLI badges it and the fill
    // must agree (probed against the built addon in slice 16.5d).
    const head = cp
      .execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" })
      .trim();
    const tagObject = [
      `object ${head}`,
      "type commit",
      "tag faketag",
      `tagger Ada <ada@x.com> ${next()} +0000`,
      "",
      "signed release",
      "",
      "-----BEGIN PGP SIGNATURE-----",
      "",
      "faketag",
      "-----END PGP SIGNATURE-----",
      ""
    ].join("\n");
    const tagHash = cp
      .execFileSync("git", ["hash-object", "-t", "tag", "-w", "--stdin"], {
        cwd: dir,
        input: tagObject,
        encoding: "utf8"
      })
      .trim();
    git(["update-ref", "refs/tags/faketag", tagHash], dir);
    fs.writeFileSync(path.join(dir, "s.txt"), "stashme");
    git(["add", "s.txt"], dir);
    git(["stash", "push", "-m", "wip"], dir);
    if (dirty) {
      fs.appendFileSync(path.join(dir, "a.txt"), "dirty");
      fs.writeFileSync(path.join(dir, "u.txt"), "untracked");
    }
    return dir;
  }

  /**
   * Author dates that disagree with committer dates in both directions: a
   * rebased branch (authored early, committed late) and a commit authored
   * after it was committed. Every other fixture writes the two dates equal,
   * so only this one can tell `%at` from `%ct` — and the two orderings apart.
   */
  function makeSkewed(): string {
    const dir = initBare();
    const commitDated = (file: string, message: string, authored: number, committed: number) => {
      fs.writeFileSync(path.join(dir, file), message);
      git(["add", file], dir);
      cp.execFileSync("git", ["commit", "-m", message], {
        cwd: dir,
        stdio: "pipe",
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: `${authored} +0000`,
          GIT_COMMITTER_DATE: `${committed} +0000`
        }
      });
    };
    commitDated("a.txt", "base", EPOCH, EPOCH);
    git(["checkout", "-qb", "feature"], dir);
    commitDated("f.txt", "rebased one", EPOCH + 100, EPOCH + 5000);
    commitDated("g.txt", "rebased two", EPOCH + 200, EPOCH + 5100);
    git(["checkout", "-q", "main"], dir);
    commitDated("m.txt", "authored later", EPOCH + 9000, EPOCH + 3000);
    mergeAt(dir, "feature", "merge feature", EPOCH + 6000);
    fs.writeFileSync(path.join(dir, "s.txt"), "stashme");
    git(["add", "s.txt"], dir);
    git(["stash", "push", "-m", "wip"], dir);
    fs.appendFileSync(path.join(dir, "a.txt"), "dirty");
    return dir;
  }

  /** Three branches with interleaved dates and merges, for ordering exactness. */
  function makeRoomy(): string {
    const dir = initBare();
    let epoch = EPOCH;
    commitAt(dir, "m.txt", "0\n", "seed", epoch);
    git(["checkout", "-qb", "feature"], dir);
    git(["checkout", "-qb", "side"], dir);
    git(["checkout", "-q", "main"], dir);
    for (let i = 1; i <= 30; i++) {
      const branch = i % 3 === 0 ? "main" : i % 3 === 1 ? "feature" : "side";
      const file = branch === "main" ? "m.txt" : branch === "feature" ? "f.txt" : "s.txt";
      git(["checkout", "-q", branch], dir);
      epoch += 300;
      const prior = fs.existsSync(path.join(dir, file))
        ? fs.readFileSync(path.join(dir, file), "utf8")
        : "";
      commitAt(dir, file, `${prior}${i}\n`, `commit ${i}`, epoch, i % 7 === 0 ? "Bob" : undefined);
      if (i === 15) {
        git(["checkout", "-q", "main"], dir);
        epoch += 300;
        mergeAt(dir, "feature", "merge feature", epoch);
      }
    }
    git(["checkout", "-q", "main"], dir);
    epoch += 300;
    mergeAt(dir, "side", "merge side", epoch);
    return dir;
  }

  beforeAll(() => {
    const branchy = makeBranchy(false);
    const dirty = makeBranchy(true);
    const clone = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-clone-"));
    dirs.push(clone);
    cp.execFileSync("git", ["clone", "-q", branchy, clone], { stdio: "pipe" });
    const deep = makeBranchy(false);
    git(["checkout", "-q", "HEAD~3"], deep);
    const tip = makeRepo();
    dirs.push(tip);
    git(
      [
        "checkout",
        "-q",
        cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: tip, encoding: "utf8" }).trim()
      ],
      tip
    );
    const unborn = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-unborn-"));
    dirs.push(unborn);
    git(["init", "-b", "main"], unborn);
    git(["config", "user.email", "t@t.com"], unborn);
    Object.assign(fixtures, {
      branchy: { name: "branchy", dir: branchy },
      dirty: { name: "dirty with stash", dir: dirty },
      clone: { name: "clone with origin/HEAD", dir: clone },
      deep: { name: "detached below the page", dir: deep },
      tip: { name: "detached at the tip", dir: tip },
      unborn: { name: "unborn", dir: unborn },
      roomy: { name: "roomy", dir: makeRoomy() },
      skewed: { name: "skewed author dates", dir: makeSkewed() }
    });
  }, 180000);

  afterAll(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  function maskVolatile(nodes: GitCommitNode[]): GitCommitNode[] {
    return nodes.map((node) => (node.hash === "*" ? { ...node, date: 0 } : node));
  }

  function collapseCliDuplicates(nodes: GitCommitNode[]): GitCommitNode[] {
    // The loader annotates the last same-hash row (its lookup overwrites per
    // occurrence), so the collapse keeps the last occurrence of each hash.
    const seen = new Set<string>();
    const kept: GitCommitNode[] = [];
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index];
      if (node === undefined || seen.has(node.hash)) continue;
      seen.add(node.hash);
      kept.unshift(node);
    }
    return kept;
  }

  function baseArgs(dir: string): LoadCommitsArgs {
    return {
      branchName: "",
      branches: null,
      authors: null,
      tags: null,
      maxCommits: 100,
      showRemoteBranches: true,
      hiddenRemotes: [],
      showTags: true,
      includeReflog: false,
      includeUnreachableCommits: false,
      onlyFollowFirstParent: false,
      commitOrdering: "date",
      showStashes: false,
      dateType: "Commit Date",
      showUncommittedChanges: true,
      repoPath: dir,
      git: createSimpleGit(dir),
      hard: false
    };
  }

  async function expectCommitsParity(
    fixture: CommitsFixture,
    label: string,
    overrides: Partial<LoadCommitsArgs>,
    expectedServed: boolean,
    collapseDuplicates = false
  ): Promise<void> {
    const args = { ...baseArgs(fixture.dir), ...overrides };
    const { repoPath, git: _git, ...input } = args;
    resetEngineServedRead();
    const [viaAuto, direct] = await Promise.all([
      createRepoReader({ preference: "auto", gitPath: "git" }).loadCommits({
        ...args,
        git: createSimpleGit(fixture.dir)
      }),
      loadCommits(createSimpleGit(fixture.dir), { ...input, repo: repoPath })
    ]);
    expect(didEngineServeRead(), `${fixture.name} ${label} served`).toBe(expectedServed);
    const expectedCommits = maskVolatile(
      collapseDuplicates ? collapseCliDuplicates(direct.commits) : direct.commits
    );
    expect(maskVolatile(viaAuto.commits), `${fixture.name} ${label} commits`).toEqual(
      expectedCommits
    );
    expect(
      { head: viaAuto.head, more: viaAuto.moreCommitsAvailable, error: viaAuto.error },
      `${fixture.name} ${label} meta`
    ).toEqual({ head: direct.head, more: direct.moreCommitsAvailable, error: direct.error });
  }

  it("agrees across orderings, filters, pages and stash display", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    const branchy = fixtures.branchy;
    for (const commitOrdering of ["date", "author-date"] as const) {
      await expectCommitsParity(branchy, `ordering=${commitOrdering}`, { commitOrdering }, true);
    }
    // Topo is served by the engine and identical to `git log --topo-order`.
    await expectCommitsParity(branchy, "ordering=topo", { commitOrdering: "topo" }, true);
    // Hidden branches lose their labels and their walk tips on both backends; the
    // checked-out branch keeps both even when a pattern names it.
    await expectCommitsParity(
      branchy,
      "hiddenBranches=feature",
      { hiddenBranches: ["feature"] },
      true
    );
    await expectCommitsParity(
      branchy,
      "hiddenBranches=main (checked out)",
      { hiddenBranches: ["main", "feat*"] },
      true
    );
    await expectCommitsParity(
      branchy,
      "ordering=topo branches",
      { commitOrdering: "topo", branches: ["feature"] },
      true
    );
    await expectCommitsParity(
      branchy,
      "ordering=topo authors",
      { commitOrdering: "topo", authors: ["Ada"] },
      true
    );
    await expectCommitsParity(
      branchy,
      "ordering=topo maxCommits",
      { commitOrdering: "topo", maxCommits: 3 },
      true
    );
    await expectCommitsParity(branchy, "showStashes", { showStashes: true }, true);
    await expectCommitsParity(branchy, "maxCommits", { maxCommits: 1 }, true);
    await expectCommitsParity(branchy, "maxCommits", { maxCommits: 3 }, true);
    await expectCommitsParity(branchy, "branches", { branches: ["main"] }, true);
    await expectCommitsParity(branchy, "branches", { branches: ["feature"] }, true);
    await expectCommitsParity(branchy, "tags", { tags: ["v1.0.0"] }, true);
    await expectCommitsParity(branchy, "authors", { authors: ["Ada"] }, true);
    await expectCommitsParity(branchy, "authors", { authors: ["Bob"] }, true, true);
    await expectCommitsParity(branchy, "showTags", { showTags: false }, true);
    await expectCommitsParity(branchy, "showTags", { showTags: false, tags: ["v1.0.0"] }, true);
    await expectCommitsParity(
      branchy,
      "onlyFollowFirstParent",
      { onlyFollowFirstParent: true },
      true
    );
  }, 180000);

  it("agrees with uncommitted changes and stashes on screen", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    await expectCommitsParity(fixtures.dirty, "case", {}, true);
    await expectCommitsParity(fixtures.dirty, "showStashes", { showStashes: true }, true);
  }, 120000);

  it("agrees on clones, including origin/HEAD and hidden remotes", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    await expectCommitsParity(fixtures.clone, "case", {}, true);
    await expectCommitsParity(fixtures.clone, "showStashes", { showStashes: true }, true);
    await expectCommitsParity(fixtures.clone, "maxCommits", { maxCommits: 2 }, true);
    await expectCommitsParity(fixtures.clone, "hiddenRemotes", { hiddenRemotes: ["origin"] }, true);
    await expectCommitsParity(
      fixtures.clone,
      "showRemoteBranches",
      { showRemoteBranches: false },
      true
    );
  }, 120000);

  it("agrees on refs with changes segments, and on a hidden remote", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    // A `changes` segment is an ordinary remote branch on both backends, and the hidden remote
    // `dev` shows nothing. No remote tag is in this fixture: a tag mirror that shares a commit
    // with a remote branch hits a label-order difference that predates this case (handed over as
    // R07), and remoteTagParity covers the tag mirror on its own commits.
    const dir = initBare();
    commitAt(dir, "a.txt", "1", "first", EPOCH);
    commitAt(dir, "b.txt", "2", "second", EPOCH + 60);
    const revParse = (revision: string): string =>
      cp.execFileSync("git", ["rev-parse", revision], { cwd: dir, encoding: "utf8" }).trim();
    const head = revParse("HEAD");
    const first = revParse("HEAD~1");
    git(["remote", "add", "origin", "https://example.invalid/repo.git"], dir);
    git(["remote", "add", "dev", "https://example.invalid/dev.git"], dir);
    git(["update-ref", "refs/remotes/origin/main", head], dir);
    git(["update-ref", "refs/remotes/origin/changes/foo", first], dir);
    git(["update-ref", "refs/remotes/origin/feature/changes", head], dir);
    git(["update-ref", "refs/remotes/dev/changes/x", first], dir);
    const fixture: CommitsFixture = { name: "changes segments", dir };
    await expectCommitsParity(fixture, "case", {}, true);
    await expectCommitsParity(fixture, "hiddenRemotes", { hiddenRemotes: ["dev"] }, true);
  }, 120000);

  it("keeps HEAD visible and honors unborn on the CLI", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    // Detached below the page: the engine page cannot substitute, so the
    // reader reroutes — still identical, served by the CLI.
    await expectCommitsParity(fixtures.deep, "maxCommits", { maxCommits: 2 }, false);
    await expectCommitsParity(fixtures.deep, "case", {}, true);
    await expectCommitsParity(fixtures.tip, "case", {}, true);
    await expectCommitsParity(fixtures.unborn, "case", {}, false);
  }, 120000);

  it("orders a roomy history exactly on all three orderings", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    for (const commitOrdering of ["date", "author-date"] as const) {
      await expectCommitsParity(
        fixtures.roomy,
        `ordering=${commitOrdering}`,
        { commitOrdering },
        true
      );
    }
    await expectCommitsParity(fixtures.roomy, "ordering=topo", { commitOrdering: "topo" }, true);
    await expectCommitsParity(
      fixtures.roomy,
      "ordering=topo authors",
      { commitOrdering: "topo", authors: ["Bob"] },
      true,
      true
    );
    await expectCommitsParity(fixtures.roomy, "maxCommits", { maxCommits: 15 }, true);
    await expectCommitsParity(fixtures.roomy, "authors", { authors: ["Bob"] }, true, true);
  }, 180000);

  it("agrees on Author Date, where author and committer dates differ", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    const skewed = fixtures.skewed;
    // The fixture has to disagree with itself, or every case below would
    // pass with the engine still answering committer dates.
    async function cliDates(dateType: "Author Date" | "Commit Date"): Promise<number[]> {
      const { repoPath, git: _git, ...input } = { ...baseArgs(skewed.dir), dateType };
      const result = await loadCommits(createSimpleGit(skewed.dir), { ...input, repo: repoPath });
      return result.commits.filter((node) => node.hash !== "*").map((node) => node.date);
    }
    expect(await cliDates("Author Date")).not.toEqual(await cliDates("Commit Date"));

    for (const dateType of ["Author Date", "Commit Date"] as const) {
      for (const commitOrdering of ["date", "author-date", "topo"] as const) {
        await expectCommitsParity(
          skewed,
          `${dateType} ordering=${commitOrdering}`,
          { dateType, commitOrdering },
          true
        );
      }
    }
    // Stash rows keep their committer date under either setting, on both sides.
    await expectCommitsParity(
      skewed,
      "Author Date showStashes",
      { dateType: "Author Date", showStashes: true },
      true
    );
    await expectCommitsParity(
      skewed,
      "Author Date maxCommits",
      { dateType: "Author Date", maxCommits: 2 },
      true
    );
    await expectCommitsParity(
      skewed,
      "Author Date branches",
      { dateType: "Author Date", branches: ["feature"] },
      true
    );
  }, 180000);
});

describe("engine/CLI parity: commit details, comparison and files", () => {
  // The 16.6 parity table: renames, copies, binary files, a root commit, an
  // unborn branch, and a file that is modified but unstaged. Every case
  // drives the reader (engine) and the query (CLI) against the same real
  // repository and asserts identical output — a divergence is an engine or
  // mapping bug, never a test to relax. Merges diff against the first
  // parent on both backends, so the engine serves them too. Unborn
  // errors in different words on each side, so only the error shape is
  // pinned there.
  type DetailsFixture = {
    dir: string;
    unborn: string;
    root: string;
    binary: string;
    edit: string;
    rename: string;
    copy: string;
    merge: string;
  };

  const fixture: { current?: DetailsFixture } = {};
  const dirs: string[] = [];
  const EPOCH = 1700000000;

  function commitAt(dir: string, message: string, epoch: number): void {
    cp.execFileSync("git", ["commit", "-m", message], {
      cwd: dir,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: `${epoch} +0000`,
        GIT_COMMITTER_DATE: `${epoch} +0000`
      }
    });
  }

  function revParse(dir: string, rev: string): string {
    return cp.execFileSync("git", ["rev-parse", rev], { cwd: dir, encoding: "utf8" }).trim();
  }

  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-details-"));
    dirs.push(dir);
    git(["init", "-b", "main"], dir);
    git(["config", "user.email", "ada@x.com"], dir);
    git(["config", "user.name", "Ada"], dir);
    git(["config", "commit.gpgsign", "false"], dir);
    let epoch = EPOCH;
    const next = (): number => {
      epoch += 600;
      return epoch;
    };

    const rootLines = Array.from({ length: 10 }, (_, index) => `line ${index}`);
    fs.writeFileSync(path.join(dir, "root.txt"), `${rootLines.join("\n")}\n`);
    git(["add", "root.txt"], dir);
    commitAt(dir, "root", next());
    const root = revParse(dir, "HEAD");

    fs.writeFileSync(
      path.join(dir, "blob.bin"),
      Buffer.from([0, 1, 2, 3, 0, 255, 254, 65, 66, 67])
    );
    git(["add", "blob.bin"], dir);
    commitAt(dir, "binary", next());
    const binary = revParse(dir, "HEAD");

    fs.writeFileSync(
      path.join(dir, "root.txt"),
      `${[...rootLines.slice(0, 9), "changed"].join("\n")}\n`
    );
    git(["add", "root.txt"], dir);
    commitAt(dir, "edit", next());
    const edit = revParse(dir, "HEAD");

    git(["mv", "root.txt", "renamed.txt"], dir);
    fs.writeFileSync(
      path.join(dir, "renamed.txt"),
      `${[...rootLines.slice(0, 8), "line eight", "changed"].join("\n")}\n`
    );
    git(["add", "renamed.txt"], dir);
    commitAt(dir, "rename", next());
    const rename = revParse(dir, "HEAD");

    fs.copyFileSync(path.join(dir, "renamed.txt"), path.join(dir, "copied.txt"));
    git(["add", "copied.txt"], dir);
    commitAt(dir, "copy", next());
    const copy = revParse(dir, "HEAD");

    git(["checkout", "-qb", "side"], dir);
    fs.writeFileSync(path.join(dir, "side.txt"), "side\n");
    git(["add", "side.txt"], dir);
    commitAt(dir, "side work", next());
    git(["checkout", "-q", "main"], dir);
    cp.execFileSync("git", ["merge", "-q", "--no-ff", "side", "-m", "merge side"], {
      cwd: dir,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: `${next()} +0000`,
        GIT_COMMITTER_DATE: `${epoch} +0000`
      }
    });
    const merge = revParse(dir, "HEAD");

    // Modified but unstaged: the worktree is dirty while every query below
    // reads committed content, so nothing here may leak into the answers.
    fs.appendFileSync(path.join(dir, "renamed.txt"), "dirty\n");

    const unborn = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-details-unborn-"));
    dirs.push(unborn);
    git(["init", "-b", "main"], unborn);
    git(["config", "user.email", "t@t.com"], unborn);

    fixture.current = { dir, unborn, root, binary, edit, rename, copy, merge };
  }, 180000);

  afterAll(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  function requireAddon(context: { skip: (message?: string) => never }) {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
    }
  }

  async function expectDetailsParity(
    dir: string,
    commitHash: string,
    label: string,
    expectedServed: boolean
  ): Promise<Awaited<ReturnType<typeof commitDetails>>> {
    resetEngineServedRead();
    const [viaAuto, direct] = await Promise.all([
      createRepoReader({ preference: "auto", gitPath: "git" }).loadCommitDetails({
        repoPath: dir,
        git: createSimpleGit(dir),
        commitHash,
        dateType: "Commit Date"
      }),
      commitDetails(createSimpleGit(dir), { commitHash, dateType: "Commit Date", repo: dir })
    ]);
    expect(didEngineServeRead(), `${label} served`).toBe(expectedServed);
    expect(viaAuto, `${label} result`).toEqual(direct);
    return direct;
  }

  async function expectComparisonParity(
    dir: string,
    commitHash: string,
    baseRef: string,
    compareRef: string,
    label: string
  ): Promise<void> {
    resetEngineServedRead();
    const [viaAuto, direct] = await Promise.all([
      createRepoReader({ preference: "auto", gitPath: "git" }).loadCommitComparison({
        repoPath: dir,
        git: createSimpleGit(dir),
        commitHash,
        baseRef,
        compareRef,
        dateType: "Commit Date"
      }),
      commitComparison(createSimpleGit(dir), {
        commitHash,
        baseRef,
        compareRef,
        dateType: "Commit Date",
        repo: dir
      })
    ]);
    expect(didEngineServeRead(), `${label} served`).toBe(true);
    expect(viaAuto, `${label} result`).toEqual(direct);
  }

  it("agrees on root, binary, rename and copy commits with a dirty worktree", async (context) => {
    requireAddon(context);
    const current = fixture.current;
    if (current === undefined) throw new Error("details fixture not built");
    await expectDetailsParity(current.dir, current.root, "root", true);
    const binaryResult = await expectDetailsParity(current.dir, current.binary, "binary", true);
    const renameResult = await expectDetailsParity(current.dir, current.rename, "rename", true);
    const copyResult = await expectDetailsParity(current.dir, current.copy, "copy", true);
    await expectDetailsParity(current.dir, current.edit, "edit", true);
    // The fixture must actually exercise the shapes it names: a rename row
    // with settled counts, a copy reported as an addition (neither side
    // passes `-C`), and null counts on the binary row.
    expect(renameResult.commitDetails?.fileChanges).toContainEqual({
      oldFilePath: "root.txt",
      newFilePath: "renamed.txt",
      type: "R",
      additions: 1,
      deletions: 1
    });
    expect(copyResult.commitDetails?.fileChanges).toContainEqual({
      oldFilePath: "copied.txt",
      newFilePath: "copied.txt",
      type: "A",
      additions: 10,
      deletions: 0
    });
    expect(binaryResult.commitDetails?.fileChanges).toContainEqual({
      oldFilePath: "blob.bin",
      newFilePath: "blob.bin",
      type: "A",
      additions: null,
      deletions: null
    });
  }, 120000);

  it("serves merges from the engine and errors unborn on both sides", async (context) => {
    requireAddon(context);
    const current = fixture.current;
    if (current === undefined) throw new Error("details fixture not built");
    const mergeResult = await expectDetailsParity(current.dir, current.merge, "merge", true);
    // Against the first parent the merge brings in only the side
    // branch's file, on both backends.
    expect(mergeResult.commitDetails?.fileChanges).toEqual([
      { oldFilePath: "side.txt", newFilePath: "side.txt", type: "A", additions: 1, deletions: 0 }
    ]);

    resetEngineServedRead();
    const [viaAuto, direct] = await Promise.all([
      createRepoReader({ preference: "auto", gitPath: "git" }).loadCommitDetails({
        repoPath: current.unborn,
        git: createSimpleGit(current.unborn),
        commitHash: "HEAD",
        dateType: "Commit Date"
      }),
      commitDetails(createSimpleGit(current.unborn), {
        commitHash: "HEAD",
        dateType: "Commit Date",
        repo: current.unborn
      })
    ]);
    expect(didEngineServeRead(), "unborn served").toBe(false);
    expect(viaAuto.commitDetails, "unborn engine details").toBeNull();
    expect(direct.commitDetails, "unborn CLI details").toBeNull();
    expect(viaAuto.error, "unborn engine error").not.toBeNull();
    expect(direct.error, "unborn CLI error").not.toBeNull();
  }, 120000);

  it("agrees on a stash with untracked files", async (context) => {
    requireAddon(context);
    const dir = makeRepo();
    try {
      fs.writeFileSync(path.join(dir, "feature.txt"), "feature\n");
      fs.writeFileSync(path.join(dir, "shared.txt"), "shared\n");
      git(["add", "."], dir);
      git(["commit", "-m", "base files"], dir);
      fs.writeFileSync(path.join(dir, "shared.txt"), "shared\nstaged\n");
      git(["add", "shared.txt"], dir);
      fs.writeFileSync(path.join(dir, "feature.txt"), "feature\nunstaged\n");
      fs.writeFileSync(path.join(dir, "untracked.txt"), "untracked\n");
      git(["stash", "push", "-u", "-m", "wip"], dir);
      const stashHash = revParse(dir, "stash@{0}");

      resetEngineServedRead();
      const [viaAuto, direct] = await Promise.all([
        createRepoReader({ preference: "auto", gitPath: "git" }).loadCommitDetails({
          repoPath: dir,
          git: createSimpleGit(dir),
          commitHash: stashHash,
          dateType: "Commit Date"
        }),
        commitDetails(createSimpleGit(dir), {
          commitHash: stashHash,
          dateType: "Commit Date",
          repo: dir
        })
      ]);

      type DetailsResult = Awaited<ReturnType<typeof commitDetails>>;
      const summary = (result: DetailsResult) =>
        result.commitDetails?.fileChanges.map((change) => ({
          oldFilePath: change.oldFilePath,
          newFilePath: change.newFilePath,
          type: change.type
        }));

      expect(summary(direct), "stash CLI file list").toEqual([
        { oldFilePath: "feature.txt", newFilePath: "feature.txt", type: "M" },
        { oldFilePath: "shared.txt", newFilePath: "shared.txt", type: "M" },
        { oldFilePath: "untracked.txt", newFilePath: "untracked.txt", type: "A" }
      ]);
      expect(summary(viaAuto), "stash reader file list").toEqual(summary(direct));

      // Also compare the engine's own stash details against the CLI directly.
      const addon = loadEngineAddon();
      if (addon === null) throw new Error("stash fixture addon missing");
      const entries = parseEngineStashEntries(await addon.loadStashes(dir));
      const entry = entries === null ? undefined : findStashEntry(entries, stashHash);
      if (entry === undefined) throw new Error("engine did not list the stash");
      const engineDetails = parseEngineCommitDetails(
        await addon.loadStashDetails(dir, stashHash, stashEntryPayload(entry))
      );
      const engineSummary = engineDetails?.fileChanges.map(mapEngineFileChange).map((change) => ({
        oldFilePath: change.oldFilePath,
        newFilePath: change.newFilePath,
        type: change.type
      }));
      expect(engineSummary, "stash engine file list").toEqual(summary(direct));
      expect(didEngineServeRead(), "stash served by the engine").toBe(true);
      expect(viaAuto.commitDetails?.fileChanges, "stash files with counts").toEqual(
        direct.commitDetails?.fileChanges
      );
      expect(direct.commitDetails?.fileChanges, "stash counts").toEqual([
        {
          oldFilePath: "feature.txt",
          newFilePath: "feature.txt",
          type: "M",
          additions: 1,
          deletions: 0
        },
        {
          oldFilePath: "shared.txt",
          newFilePath: "shared.txt",
          type: "M",
          additions: 1,
          deletions: 0
        },
        {
          oldFilePath: "untracked.txt",
          newFilePath: "untracked.txt",
          type: "A",
          additions: 1,
          deletions: 0,
          untracked: true
        }
      ]);
      // The webview opens an untracked file at `<W>^3`; both arms behind
      // DiffDocProvider resolve that revision to the file's text.
      expect(
        cp.execFileSync("git", ["show", `${stashHash}^3:untracked.txt`], {
          cwd: dir,
          encoding: "utf8"
        }),
        "CLI file at the third parent"
      ).toBe("untracked\n");
      const engineFile = parseEngineCommitFile(
        await addon.loadCommitFile(dir, `${stashHash}^3`, "untracked.txt")
      );
      expect(engineFile?.contents, "engine file at the third parent").toBe("untracked\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("agrees on type changes in commits, comparisons, merges and stashes", async (context) => {
    requireAddon(context);
    // Modes are staged through plumbing (`--cacheinfo`, `commit-tree`), so no working-tree
    // symlink or submodule checkout is needed and global/system config stays untouched.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-typechange-"));
    try {
      git(["init", "-b", "main"], dir);
      git(["config", "user.email", "ada@x.com"], dir);
      git(["config", "user.name", "Ada"], dir);
      git(["config", "commit.gpgsign", "false"], dir);
      const gitOut = (args: string[], input?: string): string =>
        cp.execFileSync("git", args, { cwd: dir, encoding: "utf8", input }).trim();
      const blob = (contents: string): string => gitOut(["hash-object", "-w", "--stdin"], contents);
      const three = blob("one\ntwo\nthree\n");
      const target = blob("target/path");
      const subCommit = gitOut(["commit-tree", gitOut(["mktree"], ""), "-m", "sub"]);
      const [file, link, gitlink] = ["100644", "120000", "160000"];
      const commitEntries = (entries: [string, string, string][], message: string): string => {
        for (const [mode, id, filePath] of entries) {
          git(["update-index", "--add", "--cacheinfo", `${mode},${id},${filePath}`], dir);
        }
        git(["commit", "--quiet", "-m", message], dir);
        return gitOut(["rev-parse", "HEAD"]);
      };

      const base = commitEntries(
        [
          [file, three, "flip file.txt"],
          [link, target, "link-to-file"],
          [file, three, "file-to-gitlink"]
        ],
        "base"
      );
      const changed = commitEntries(
        [
          [link, target, "flip file.txt"],
          [file, three, "link-to-file"],
          [gitlink, subCommit, "file-to-gitlink"]
        ],
        "change every type"
      );
      const typeRows = [
        {
          oldFilePath: "file-to-gitlink",
          newFilePath: "file-to-gitlink",
          type: "T",
          additions: 1,
          deletions: 3
        },
        {
          oldFilePath: "flip file.txt",
          newFilePath: "flip file.txt",
          type: "T",
          additions: 1,
          deletions: 3
        },
        {
          oldFilePath: "link-to-file",
          newFilePath: "link-to-file",
          type: "T",
          additions: 3,
          deletions: 1
        }
      ];

      const commitResult = await expectDetailsParity(dir, changed, "type-change commit", true);
      expect(commitResult.commitDetails?.fileChanges, "type-change commit rows").toEqual(typeRows);
      await expectComparisonParity(dir, changed, base, changed, "type-change comparison");
      await expectComparisonParity(dir, base, changed, base, "type-change comparison reversed");

      // A merge whose tree carries the type changes, diffed against its first parent.
      const changedTree = gitOut(["rev-parse", `${changed}^{tree}`]);
      const merge = gitOut([
        "commit-tree",
        changedTree,
        "-p",
        base,
        "-p",
        changed,
        "-m",
        "merge type changes"
      ]);
      const mergeResult = await expectDetailsParity(dir, merge, "type-change merge", true);
      expect(mergeResult.commitDetails?.fileChanges, "type-change merge rows").toEqual(typeRows);

      // A stash built the way `git stash create` builds one: worktree tree over the base,
      // an index commit, and an untracked-files root commit as the third parent.
      const baseTree = gitOut(["rev-parse", `${base}^{tree}`]);
      const indexCommit = gitOut(["commit-tree", baseTree, "-p", base, "-m", "index on main"]);
      const untrackedTree = gitOut(
        ["mktree"],
        `100644 blob ${blob("untracked\n")}\tuntracked.txt\n`
      );
      const untrackedCommit = gitOut(["commit-tree", untrackedTree, "-m", "untracked on main"]);
      const stash = gitOut([
        "commit-tree",
        changedTree,
        "-p",
        base,
        "-p",
        indexCommit,
        "-p",
        untrackedCommit,
        "-m",
        "WIP on main: type changes"
      ]);
      git(["stash", "store", "-m", "WIP on main: type changes", stash], dir);
      const stashResult = await expectDetailsParity(dir, stash, "type-change stash", true);
      expect(stashResult.commitDetails?.fileChanges, "type-change stash rows").toEqual([
        ...typeRows,
        {
          oldFilePath: "untracked.txt",
          newFilePath: "untracked.txt",
          type: "A",
          additions: 1,
          deletions: 0,
          untracked: true
        }
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("agrees on rename and binary comparisons", async (context) => {
    requireAddon(context);
    const current = fixture.current;
    if (current === undefined) throw new Error("details fixture not built");
    await expectComparisonParity(
      current.dir,
      current.rename,
      current.edit,
      current.rename,
      "rename"
    );
    await expectComparisonParity(current.dir, current.copy, current.rename, current.copy, "copy");
    await expectComparisonParity(
      current.dir,
      current.binary,
      current.root,
      current.binary,
      "binary"
    );
  }, 120000);

  it("reads the same file bytes as git show, and fails the same missing ones", async (context) => {
    requireAddon(context);
    const current = fixture.current;
    if (current === undefined) throw new Error("details fixture not built");
    const addon = loadEngineAddon();
    if (addon === null) throw new Error("details fixture addon missing");

    const textCases = [
      { hash: "HEAD", file: "renamed.txt" },
      { hash: current.rename, file: "renamed.txt" },
      { hash: current.root, file: "root.txt" },
      { hash: current.copy, file: "copied.txt" }
    ];
    for (const { hash, file } of textCases) {
      const parsed = parseEngineCommitFile(await addon.loadCommitFile(current.dir, hash, file));
      const shown = cp.execFileSync("git", ["show", `${hash}:${file}`], { cwd: current.dir });
      expect(parsed?.binary, `${hash}:${file} binary`).toBe(false);
      expect(parsed?.contents, `${hash}:${file} contents`).toBe(shown.toString("utf8"));
    }

    const binary = parseEngineCommitFile(
      await addon.loadCommitFile(current.dir, current.binary, "blob.bin")
    );
    expect(binary).toEqual({ contents: null, binary: true });

    await expect(addon.loadCommitFile(current.dir, "HEAD", "nope.txt")).rejects.toThrow();
    expect(() =>
      cp.execFileSync("git", ["show", "HEAD:nope.txt"], { cwd: current.dir, stdio: "pipe" })
    ).toThrow();
  }, 120000);
});

describe("engine/CLI parity: repoInfo config", () => {
  // The 16.7 parity table for the user-config fill: a plain repository
  // served from the engine, an include directive (local and global) that
  // declines to the CLI which resolves it, and a missing global file that
  // stays CLI with the CLI's own error shape. The global file is fully
  // controlled through `GIT_CONFIG_GLOBAL`, which both sides honor, so no
  // case depends on the machine's own configuration.
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
  const dirs: string[] = [];
  let dir: string;
  let globalFile: string;

  beforeAll(() => {
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-config-"));
    dirs.push(globalDir);
    globalFile = path.join(globalDir, "gitconfig");
    fs.writeFileSync(globalFile, "[user]\n\tname = Grace\n\temail = grace@x.com\n");
    dir = makeRepo();
    dirs.push(dir);
    git(["config", "user.name", "Ada"], dir);
    git(["config", "user.email", "ada@x.com"], dir);
  }, 180000);

  afterAll(() => {
    for (const candidate of dirs) fs.rmSync(candidate, { recursive: true, force: true });
  });

  afterEach(() => {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
  });

  function requireAddon(context: { skip: (message?: string) => never }) {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
    }
  }

  /** An include line. Git reads a backslash in a config value as an escape, so no Windows path. */
  function includeOf(file: string): string {
    return `[include]\n\tpath = ${file.replaceAll("\\", "/")}\n`;
  }

  async function expectRepoInfoParity(
    repo: string,
    label: string,
    expectedServed: boolean
  ): Promise<void> {
    resetEngineServedRead();
    const [viaAuto, direct] = await Promise.all([
      createRepoReader({ preference: "auto", gitPath: "git" }).loadRepoInfo({
        repoPath: repo,
        git: createSimpleGit(repo),
        showStashes: true
      }),
      loadRepoInfo(createSimpleGit(repo), { repo })
    ]);
    expect(didEngineServeRead(), `${label} served`).toBe(expectedServed);
    // Two equal errors would pass the comparison below.
    expect(direct.error, `${label} error`).toBeNull();
    expect(viaAuto, `${label} result`).toEqual(direct);
  }

  it("serves user identity from the engine on a plain repository", async (context) => {
    requireAddon(context);
    process.env.GIT_CONFIG_GLOBAL = globalFile;
    await expectRepoInfoParity(dir, "plain", true);
  }, 120000);

  it("stays on the CLI when the local config carries includes", async (context) => {
    requireAddon(context);
    const included = path.join(dir, "included-config");
    fs.writeFileSync(included, "[user]\n\tname = Included\n");
    const localConfig = path.join(dir, ".git", "config");
    const original = fs.readFileSync(localConfig, "utf8");
    fs.appendFileSync(localConfig, includeOf(included));
    try {
      process.env.GIT_CONFIG_GLOBAL = globalFile;
      await expectRepoInfoParity(dir, "local include", false);
    } finally {
      fs.writeFileSync(localConfig, original);
      fs.rmSync(included, { force: true });
    }
  }, 120000);

  it("stays on the CLI when the global config carries includes", async (context) => {
    requireAddon(context);
    const withInclude = `${globalFile}-include`;
    const included = `${globalFile}-included`;
    fs.writeFileSync(included, "[user]\n\temail = included@x.com\n");
    fs.writeFileSync(withInclude, includeOf(included));
    try {
      process.env.GIT_CONFIG_GLOBAL = withInclude;
      await expectRepoInfoParity(dir, "global include", false);
    } finally {
      fs.rmSync(withInclude, { force: true });
      fs.rmSync(included, { force: true });
    }
  }, 120000);

  it("serves from the engine and agrees with the CLI when the global file is absent", async (context) => {
    requireAddon(context);
    process.env.GIT_CONFIG_GLOBAL = `${globalFile}-absent`;
    await expectRepoInfoParity(dir, "absent global", true);
  }, 120000);

  it("reports a linked worktree's local identity like the CLI, from the common dir", async (context) => {
    requireAddon(context);
    process.env.GIT_CONFIG_GLOBAL = globalFile;
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-linked-"));
    dirs.push(parent);
    const linked = path.join(parent, "linked tree ünï");
    git(["worktree", "add", "-b", "linked-config", linked], dir);
    const info = await createRepoReader({ preference: "auto", gitPath: "git" }).loadRepoInfo({
      repoPath: linked,
      git: createSimpleGit(linked),
      showStashes: true
    });
    expect(info.repoInfo.config.userName.local).toBe("Ada");
    expect(info.repoInfo.config.userEmail.local).toBe("ada@x.com");
    await expectRepoInfoParity(linked, "linked worktree", true);
  }, 120000);

  it("keeps a submodule's own local config", async (context) => {
    requireAddon(context);
    process.env.GIT_CONFIG_GLOBAL = globalFile;
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-submodule-"));
    dirs.push(parent);
    const inner = path.join(parent, "inner");
    fs.mkdirSync(inner);
    git(["init", "-b", "main"], inner);
    git(["config", "user.name", "Inner"], inner);
    git(["config", "user.email", "inner@x.com"], inner);
    git(["config", "commit.gpgsign", "false"], inner);
    fs.writeFileSync(path.join(inner, "f"), "x");
    git(["add", "."], inner);
    git(["commit", "-m", "inner"], inner);
    const outer = path.join(parent, "outer");
    fs.mkdirSync(outer);
    git(["init", "-b", "main"], outer);
    git(["-c", "protocol.file.allow=always", "submodule", "add", inner, "sub"], outer);
    const sub = path.join(outer, "sub");
    git(["config", "user.name", "Sub Local"], sub);
    git(["config", "user.email", "sub@x.com"], sub);
    const info = await createRepoReader({ preference: "auto", gitPath: "git" }).loadRepoInfo({
      repoPath: sub,
      git: createSimpleGit(sub),
      showStashes: true
    });
    expect(info.repoInfo.config.userName.local).toBe("Sub Local");
    await expectRepoInfoParity(sub, "submodule", true);
  }, 120000);
});

describe("engine/CLI parity: searchCommits", () => {
  // The Find dialogue is the one read where a wrong backend is *silently*
  // wrong: a regex engine and a fixed-string CLI both return results, just
  // different ones. Every case here is a query shape that would diverge if
  // the engine's own `search_history` had been wired instead.
  const dirs: string[] = [];
  let dir: string;

  beforeAll(() => {
    dir = makeRepo();
    dirs.push(dir);
    // Message shapes: a literal dot, regex metacharacters, mixed case, and a
    // body-only term that `--grep` reaches but `%s` does not show.
    fs.writeFileSync(path.join(dir, "a.txt"), "1");
    git(["add", "-A"], dir);
    git(["commit", "-m", "release a.c shipped"], dir);
    fs.writeFileSync(path.join(dir, "b.txt"), "2");
    git(["add", "-A"], dir);
    git(["commit", "-m", "release abc shipped"], dir);
    fs.writeFileSync(path.join(dir, "c.txt"), "3");
    git(["add", "-A"], dir);
    git(["commit", "-m", "Fix The Thing", "-m", "body mentioning windmills"], dir);
    fs.writeFileSync(path.join(dir, "d.txt"), "4");
    git(["add", "-A"], dir);
    git(
      [
        "-c",
        "user.name=Ada Lovelace",
        "-c",
        "user.email=ada@example.invalid",
        "commit",
        "-m",
        "an unrelated subject"
      ],
      dir
    );
    fs.writeFileSync(path.join(dir, "e.txt"), "5");
    git(["add", "-A"], dir);
    git(["commit", "-m", "parsing of (unbalanced"], dir);
  }, 180000);

  afterAll(() => {
    for (const candidate of dirs) fs.rmSync(candidate, { recursive: true, force: true });
  });

  function requireAddon(context: { skip: (message?: string) => never }) {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
    }
  }

  async function expectSearchParity(
    query: string,
    label: string,
    expectedServed: boolean
  ): Promise<void> {
    const args = {
      repoPath: dir,
      git: createSimpleGit(dir),
      query,
      maxResults: 50,
      showRemoteBranches: true,
      showTags: true,
      branches: null,
      authors: null,
      tags: null,
      dateType: "Commit Date" as const
    };
    resetEngineServedRead();
    const viaAuto = await createRepoReader({ preference: "auto", gitPath: "git" }).searchCommits(
      args
    );
    const served = didEngineServeRead();
    const viaCli = await createRepoReader({ preference: "git-cli", gitPath: "git" }).searchCommits(
      args
    );
    const direct = await searchCommitsQuery(createSimpleGit(dir), {
      query,
      maxResults: 50,
      showRemoteBranches: true,
      showTags: true,
      branches: null,
      authors: null,
      tags: null,
      dateType: "Commit Date",
      repo: dir
    });
    expect(served, `${label} served`).toBe(expectedServed);
    expect(viaAuto, `${label} auto`).toEqual(direct);
    expect(viaCli, `${label} git-cli`).toEqual(direct);
  }

  it("matches a literal dot rather than any character", async (context) => {
    requireAddon(context);
    await expectSearchParity("a.c", "literal dot", true);
  }, 120000);

  it("searches a query that is not valid regex", async (context) => {
    requireAddon(context);
    await expectSearchParity("(", "invalid regex", true);
  }, 120000);

  it("matches regardless of case", async (context) => {
    requireAddon(context);
    await expectSearchParity("fix the thing", "case", true);
  }, 120000);

  it("reaches the body but reports the subject", async (context) => {
    requireAddon(context);
    await expectSearchParity("windmills", "body", true);
  }, 120000);

  it("matches the author as well as the message", async (context) => {
    requireAddon(context);
    await expectSearchParity("lovelace", "author", true);
  }, 120000);

  it("finds nothing for a term that is absent", async (context) => {
    requireAddon(context);
    await expectSearchParity("nothingmatchesthis", "absent", true);
  }, 120000);

  it("resolves an abbreviated hash", async (context) => {
    requireAddon(context);
    const head = cp
      .execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" })
      .trim();
    await expectSearchParity(head.slice(0, 8), "hash prefix", true);
  }, 120000);

  it("declines a glob ref pattern to the CLI", async (context) => {
    requireAddon(context);
    const args = {
      repoPath: dir,
      git: createSimpleGit(dir),
      query: "release",
      maxResults: 50,
      showRemoteBranches: true,
      showTags: true,
      branches: ["--glob=refs/heads/*"],
      authors: null,
      tags: null,
      dateType: "Commit Date" as const
    };
    resetEngineServedRead();
    const viaAuto = await createRepoReader({ preference: "auto", gitPath: "git" }).searchCommits(
      args
    );
    expect(didEngineServeRead(), "glob served").toBe(false);
    const direct = await searchCommitsQuery(createSimpleGit(dir), {
      query: "release",
      maxResults: 50,
      showRemoteBranches: true,
      showTags: true,
      branches: ["--glob=refs/heads/*"],
      authors: null,
      tags: null,
      dateType: "Commit Date",
      repo: dir
    });
    expect(viaAuto, "glob result").toEqual(direct);
  }, 120000);
});

describe("engine/CLI parity: stagedFile", () => {
  // The staged copy of a file (slice D43): the engine's `load_index_file`
  // and the CLI's `git show :<path>` must agree on text, binary and missing.
  // The addon is called directly as well as through `readStagedFile`, so a
  // binary without the export fails here instead of hiding behind the
  // seam's CLI fallback.
  const dirs: string[] = [];
  let dir: string;

  beforeAll(() => {
    dir = makeRepo();
    dirs.push(dir);
    // A staged modification, edited again afterwards so only the index
    // still holds "staged text".
    fs.writeFileSync(path.join(dir, "f"), "staged text\n");
    git(["add", "f"], dir);
    fs.writeFileSync(path.join(dir, "f"), "working text\n");
    // A newly staged file, and a staged binary file.
    fs.writeFileSync(path.join(dir, "new.txt"), "newly staged\n");
    fs.writeFileSync(path.join(dir, "blob.bin"), Buffer.from([0, 1, 2, 3, 0, 255, 254, 65]));
    git(["add", "new.txt", "blob.bin"], dir);
  }, 180000);

  afterAll(() => {
    for (const candidate of dirs) fs.rmSync(candidate, { recursive: true, force: true });
  });

  it("the engine and the CLI agree on the staged copy", async (context) => {
    const addon = loadEngineAddon();
    if (addon === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
      return;
    }
    expect(addon.loadIndexFile, "loadIndexFile export").toBeTypeOf("function");

    const engineDeps = {
      gitPath: "git",
      backend: () => "auto" as const,
      addonProvider: () => addon,
      isVerified: () => true
    };
    const cliDeps = { gitPath: "git", backend: () => "git-cli" as const };

    for (const [file, expected] of [
      ["f", { text: "staged text\n" }],
      ["new.txt", { text: "newly staged\n" }],
      ["blob.bin", { binary: true }],
      ["no-such.txt", { missing: true }]
    ] as const) {
      const viaEngine = await readStagedFile(dir, file, engineDeps);
      const viaCli = await readStagedFile(dir, file, cliDeps);
      expect(viaEngine, `${file} engine`).toEqual(expected);
      expect(viaCli, `${file} cli`).toEqual(expected);
    }

    // The addon itself, without the seam: the payload matches `git show`
    // byte for byte, and a path outside the index is `NotFound` there too.
    for (const file of ["f", "new.txt"]) {
      const parsed = parseEngineCommitFile((await addon.loadIndexFile?.(dir, file)) ?? "");
      const shown = cp.execFileSync("git", ["show", `:${file}`], { cwd: dir });
      expect(parsed?.binary, `${file} binary`).toBe(false);
      expect(parsed?.contents, `${file} contents`).toBe(shown.toString("utf8"));
    }
    const binary = parseEngineCommitFile((await addon.loadIndexFile?.(dir, "blob.bin")) ?? "");
    expect(binary, "staged binary").toEqual({ contents: null, binary: true });
    await expect(addon.loadIndexFile?.(dir, "no-such.txt")).rejects.toThrow(/NotFound/);
    expect(() =>
      cp.execFileSync("git", ["show", ":no-such.txt"], { cwd: dir, stdio: "pipe" })
    ).toThrow();
  }, 120000);
});
