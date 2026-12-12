// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import {
  type MultiMergeStateFile,
  multiMergeStateDir,
  multiMergeStateView,
  parseMultiMergeState,
  readMultiMergeState,
  removeMultiMergeState,
  writeMultiMergeState
} from "@/backend/multiMerge/state";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const tempDirs: string[] = [];

function conflictState(): MultiMergeStateFile {
  return {
    version: 1,
    target: "main",
    targetOld: A,
    origHead: { branch: "main", hash: A },
    sign: true,
    mode: "chain",
    reverseOctopus: false,
    octopus: null,
    phase: "conflict",
    chainHead: B,
    current: { hash: C, kind: "remote", name: "origin/dep" },
    message: "Merge remote-tracking branch 'origin/dep'",
    remaining: [{ hash: A, kind: "commit", name: A }],
    step: 1,
    total: 2
  };
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("multi-merge state record", () => {
  it("round-trips through the git dir and is removed with its directory", () => {
    const gitDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-mm-state-"));
    tempDirs.push(gitDir);
    expect(readMultiMergeState(gitDir)).toBeNull();

    writeMultiMergeState(gitDir, conflictState());
    expect(readMultiMergeState(gitDir)).toEqual(conflictState());
    expect(fs.readdirSync(multiMergeStateDir(gitDir))).toEqual(["state.json"]);

    removeMultiMergeState(gitDir);
    expect(fs.existsSync(multiMergeStateDir(gitDir))).toBe(false);
  });

  it("accepts a finishing record, which carries no current merge", () => {
    const finishing = {
      ...conflictState(),
      phase: "finishing",
      current: null,
      message: "",
      remaining: []
    };
    expect(parseMultiMergeState(JSON.stringify(finishing))).toEqual(finishing);
  });

  it("keeps the octopus merge a chain is scaffolding for (MM5)", () => {
    const octopus = {
      ...conflictState(),
      mode: "octopus" as const,
      octopus: { parents: [A, B, C], message: "Merge" }
    };
    expect(parseMultiMergeState(JSON.stringify(octopus))).toEqual(octopus);
  });

  it("accepts a two-commit octopus conflict record without an octopus payload", () => {
    const twoCommitOctopus = {
      ...conflictState(),
      mode: "octopus" as const,
      reverseOctopus: true,
      octopus: null
    };
    expect(parseMultiMergeState(JSON.stringify(twoCommitOctopus))).toEqual(twoCommitOctopus);
  });

  it("accepts a single-lane conflict record", () => {
    const lane = { ...conflictState(), mode: "lane" as const };
    expect(parseMultiMergeState(JSON.stringify(lane))).toEqual(lane);
  });

  it.each([
    ["not JSON", "{"],
    ["another version", JSON.stringify({ ...conflictState(), version: 2 })],
    ["a short hash", JSON.stringify({ ...conflictState(), chainHead: "abc123" })],
    [
      "an unknown tip kind",
      JSON.stringify({ ...conflictState(), current: { hash: C, kind: "tag", name: "v1" } })
    ],
    ["a conflict without its merge", JSON.stringify({ ...conflictState(), current: null })],
    ["a finish with a merge", JSON.stringify({ ...conflictState(), phase: "finishing" })],
    [
      "an empty branch name",
      JSON.stringify({ ...conflictState(), origHead: { branch: "", hash: A } })
    ],
    ["a negative step", JSON.stringify({ ...conflictState(), step: -1 })],
    ["a bad remaining entry", JSON.stringify({ ...conflictState(), remaining: [{ hash: A }] })],
    ["no mode field", JSON.stringify({ ...conflictState(), mode: undefined })],
    ["an unknown mode", JSON.stringify({ ...conflictState(), mode: "fan" })],
    ["no reverseOctopus field", JSON.stringify({ ...conflictState(), reverseOctopus: undefined })],
    [
      "a chain record with reverseOctopus set",
      JSON.stringify({ ...conflictState(), mode: "chain", reverseOctopus: true })
    ],
    [
      "a lane record with reverseOctopus set",
      JSON.stringify({ ...conflictState(), mode: "lane", reverseOctopus: true })
    ],
    [
      "a chain record with an octopus payload",
      JSON.stringify({
        ...conflictState(),
        mode: "chain",
        octopus: { parents: [A, B, C], message: "M" }
      })
    ],
    [
      "a lane record with an octopus payload",
      JSON.stringify({
        ...conflictState(),
        mode: "lane",
        octopus: { parents: [A, B, C], message: "M" }
      })
    ],
    ["no octopus field", JSON.stringify({ ...conflictState(), octopus: undefined })],
    [
      "an octopus of two parents",
      JSON.stringify({ ...conflictState(), octopus: { parents: [A, B], message: "Merge" } })
    ],
    [
      "an octopus parent that is no hash",
      JSON.stringify({ ...conflictState(), octopus: { parents: [A, B, "main"], message: "M" } })
    ],
    [
      "an octopus without a message",
      JSON.stringify({ ...conflictState(), octopus: { parents: [A, B, C], message: "" } })
    ],
    ["an octopus that is a list", JSON.stringify({ ...conflictState(), octopus: [A, B, C] })],
    ["an array", "[]"]
  ])("reads %s as no record at all", (_label, text) => {
    expect(parseMultiMergeState(text)).toBeNull();
  });

  it("shows the banner names and counts, never the hashes behind them", () => {
    expect(multiMergeStateView(conflictState(), true)).toEqual({
      target: "main",
      phase: "conflict",
      step: 1,
      total: 2,
      merging: { kind: "remote", name: "origin/dep" },
      octopus: false,
      mergeInProgress: true
    });
    const octopus = {
      ...conflictState(),
      mode: "octopus" as const,
      octopus: { parents: [A, B, C], message: "Merge" }
    };
    expect(multiMergeStateView(octopus, false).octopus).toBe(true);
  });
});
