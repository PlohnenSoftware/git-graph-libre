// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadEngineAddon } from "@/backend/engine/addon";
import {
  type MergedBranchesGate,
  parseMergedRefs,
  readMergedRefs
} from "@/backend/engine/mergedBranches";
import { mergedBranches } from "@/backend/queries/mergedBranches";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

import { git } from "../helpers";
import { clientFor, makeMergedRepo, removeFixtures } from "../mergedFixture";

vi.mock("@/l10n", () => ({ t: (key: string) => key }));

afterEach(removeFixtures);

const main = { name: "refs/heads/main", isHead: true, symref: null };
const good = { refs: [main], merged: ["refs/heads/main"] };

function gate(
  answer: () => Promise<string>,
  overrides: MergedBranchesGate = {}
): MergedBranchesGate {
  const addonProvider = () => ({ mergedBranches: answer });
  return { backend: () => "auto", isVerified: () => true, addonProvider, ...overrides };
}

describe("the engine's answer", () => {
  it("is used when it has the expected shape", async () => {
    const answer = () => Promise.resolve(JSON.stringify(good));
    expect(await readMergedRefs("/r", "main", gate(answer))).toEqual(good);
  });

  it.each([
    ["not JSON", "{"],
    ["no object", "null"],
    ["a ref without its fields", JSON.stringify({ ...good, refs: [{ name: "x" }] })],
    ["a merged name that is no text", JSON.stringify({ ...good, merged: [1] })],
    ["a target that is not listed", JSON.stringify({ ...good, refs: [] })],
    ["a target that is not merged", JSON.stringify({ ...good, merged: [] })]
  ])("is dropped for %s", (_name, payload) => {
    expect(parseMergedRefs(payload, "refs/heads/main")).toBeNull();
  });

  it.each<[string, MergedBranchesGate]>([
    ["the git-cli setting", { backend: () => "git-cli" }],
    ["an unverified repository", { isVerified: () => false }],
    ["no addon", { addonProvider: () => null }],
    ["an older addon", { addonProvider: () => ({}) }]
  ])("is not asked for with %s", async (_name, overrides) => {
    const answer = vi.fn(() => Promise.resolve(JSON.stringify(good)));
    expect(await readMergedRefs("/r", "main", gate(answer, overrides))).toBeNull();
    expect(answer).not.toHaveBeenCalled();
  });

  it("is left to Git when the engine declines or fails", async () => {
    const throwing = (message: string) => gate(() => Promise.reject(new Error(message)));
    expect(await readMergedRefs("/r", "main", throwing("Unsupported: x"))).toBeNull();
    expect(await readMergedRefs("/r", "main", throwing("Io: x"))).toBeNull();
  });
});

const hasExport = typeof loadEngineAddon()?.mergedBranches === "function";

describe.skipIf(!hasExport)("the built engine", () => {
  it("gives the dialog what Git gives it, without a for-each-ref", async () => {
    const repo = makeMergedRepo();
    git(["update-ref", "refs/remotes/origin/feat/two", "main"], repo);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/feat/two"], repo);
    const records: GitCommandRecord[] = [];
    const input = { repo, targetBranch: "main" };

    const fromGit = await mergedBranches(clientFor(repo), input);
    const fromEngine = await mergedBranches(clientFor(repo), {
      ...input,
      recordGitCommand: (record) => records.push(record),
      readMergedRefs: (path, target) =>
        readMergedRefs(path, target, { backend: () => "auto", isVerified: () => true })
    });

    expect(fromEngine).toEqual(fromGit);
    expect(fromEngine.defaultBranches).toEqual(["feat/two"]);
    expect(records.map(({ args }) => args[0])).toEqual(["worktree"]);
  });
});
