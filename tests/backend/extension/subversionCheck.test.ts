// SPDX-License-Identifier: AGPL-3.0-or-later

import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSimpleGit } from "@/backend/gitClient";
import { createSubversionCheck, type SubversionCheckDeps } from "@/extension/subversionCheck";

/**
 * No Subversion is needed: what `git svn` leaves behind is a config entry and
 * refs under `refs/remotes/`, which plain Git writes.
 */
const repos: string[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) removeDir(repo);
});

function repoWith(refs: string[], config: [string, string][] = [], message?: string): string {
  const repo = makeRepo();
  repos.push(repo);
  if (message !== undefined) git(["commit", "--allow-empty", "-m", message], repo);
  for (const [key, value] of config) git(["config", key, value], repo);
  for (const ref of refs) git(["update-ref", `refs/remotes/${ref}`, "HEAD"], repo);
  return repo;
}

const SVN: [string, string][] = [["svn-remote.svn.url", "file:///svn/project"]];
const STANDARD = ["origin/trunk", "origin/feature", "origin/tags/v1"];

function setup(overrides: Partial<SubversionCheckDeps> = {}) {
  const shown = new Set<string>();
  const deps = {
    createGit: createSimpleGit,
    areOtherRefsShown: vi.fn(() => false),
    wasNoticeShown: (repo: string) => shown.has(repo),
    markNoticeShown: (repo: string) => {
      shown.add(repo);
    },
    askToShowOtherRefs: vi.fn(async () => true),
    showOtherRefs: vi.fn(async () => {}),
    reportTrace: vi.fn(async () => {}),
    ...overrides
  };
  return { deps, check: createSubversionCheck(deps) };
}

describe("the Subversion check", () => {
  it.each([
    ["the standard layout", STANDARD],
    ["a single branch", ["git-svn"]]
  ])("recommends showing other refs for %s", async (_name, refs) => {
    const repo = repoWith(refs, SVN);
    const { deps, check } = setup();
    await check(repo);
    expect(deps.reportTrace).toHaveBeenCalledWith(repo, true);
    expect(deps.askToShowOtherRefs).toHaveBeenCalledTimes(1);
    expect(deps.showOtherRefs).toHaveBeenCalledWith(repo);
  });

  it("asks once, also for loads that overlap, and changes nothing on Not now", async () => {
    const repo = repoWith(STANDARD, SVN);
    const { deps, check } = setup({ askToShowOtherRefs: vi.fn(async () => false) });
    await Promise.all([check(repo), check(repo)]);
    await check(repo);
    expect(deps.askToShowOtherRefs).toHaveBeenCalledTimes(1);
    expect(deps.showOtherRefs).not.toHaveBeenCalled();
  });

  it.each([
    ["pr/* refs without svn-remote", () => repoWith(["pr/171", "pr/172"])],
    [
      "a normal clone of a converted repository",
      () =>
        repoWith(
          ["origin/trunk"],
          [["remote.origin.url", "https://example.test/converted.git"]],
          "Import\n\ngit-svn-id: file:///svn/project/trunk@1 0000"
        )
    ]
  ])("finds no trace in %s", async (_name, make) => {
    const { deps, check } = setup();
    await check(make());
    expect(deps.reportTrace).not.toHaveBeenCalled();
    expect(deps.askToShowOtherRefs).not.toHaveBeenCalled();
  });

  it("does not recommend what is already on", async () => {
    const { deps, check } = setup({ areOtherRefsShown: vi.fn(() => true) });
    await check(repoWith(STANDARD, SVN));
    expect(deps.askToShowOtherRefs).not.toHaveBeenCalled();
  });

  it("does not recommend again after it was dismissed", async () => {
    const { deps, check } = setup({ wasNoticeShown: () => true });
    await check(repoWith(STANDARD, SVN));
    expect(deps.askToShowOtherRefs).not.toHaveBeenCalled();
  });

  it("does not recommend when a configured remote owns every tracking ref", async () => {
    const repo = repoWith(STANDARD, [...SVN, ["remote.origin.url", "https://example.test/a.git"]]);
    const { deps, check } = setup();
    await check(repo);
    expect(deps.askToShowOtherRefs).not.toHaveBeenCalled();
  });

  it("takes the trace back when the entry is gone", async () => {
    const repo = repoWith(STANDARD, SVN);
    const { deps, check } = setup();
    await check(repo);
    git(["config", "--remove-section", "svn-remote.svn"], repo);
    await check(repo);
    expect(deps.reportTrace).toHaveBeenLastCalledWith(repo, false);
  });
});
