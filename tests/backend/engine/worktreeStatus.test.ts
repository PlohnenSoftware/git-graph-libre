// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  engineStatusReader,
  parseEngineStatus,
  UNKNOWN_STATUS,
  WORKTREE_STATUS_ENGINE_CONCURRENCY,
  type WorktreeStatusAddon,
  type WorktreeStatusGate
} from "@/backend/engine/worktreeStatus";
import { setOperationLog } from "@/backend/utils/operationLog";

const LIMIT = 20;
const TIMEOUT_MS = 5000;
const WORKTREE = "C:/repo/wt é";

const payload = (count: unknown, truncated: unknown = false) =>
  JSON.stringify({ count, truncated });

describe("parseEngineStatus", () => {
  it("says clean only when there is no change at all", () => {
    expect(parseEngineStatus(payload(0), LIMIT)).toEqual({
      state: "clean",
      count: 0,
      truncated: false
    });
    for (const [count, truncated] of [
      [1, false],
      [LIMIT, false],
      [LIMIT, true]
    ]) {
      const expected = { state: "dirty", count, truncated };
      expect(parseEngineStatus(payload(count, truncated), LIMIT)).toEqual(expected);
    }
    // With a limit of zero, a change is never counted.
    expect(parseEngineStatus(payload(0, true), 0)?.state).toBe("dirty");
  });

  it.each([
    ["no JSON", "{"],
    ["null", "null"],
    ["a number", "3"],
    ["a list", "[]"],
    ["no count", JSON.stringify({ truncated: false })],
    ["no flag", JSON.stringify({ count: 1 })],
    ["a count in a string", payload("1")],
    ["half a change", payload(1.5)],
    ["fewer than none", payload(-1)],
    ["more than the limit", payload(LIMIT + 1)],
    ["a flag that is a number", payload(1, 0)]
  ])("refuses %s", (_name, answer) => {
    expect(parseEngineStatus(answer, LIMIT)).toBeNull();
  });
});

/** An addon that answers every count with `answer`, or fails with it. */
function addonWith(answer: string | Error) {
  const answered = answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  return { worktreeChangeSummary: vi.fn(() => answered) };
}

const open = (addon: WorktreeStatusAddon | null): WorktreeStatusGate => ({
  backend: () => "auto",
  isVerified: () => true,
  addonProvider: () => addon
});

/** What `WORKTREE` reads as behind `gate`, and the routes that were logged for it. */
async function read(gate: WorktreeStatusGate) {
  const routes: string[] = [];
  const log = setOperationLog((line) => routes.push(line.replace(/^.*operation=/, "")));
  try {
    const reader = engineStatusReader("C:/repo", gate);
    const status = reader === null ? "no reader" : await reader(WORKTREE, LIMIT, TIMEOUT_MS);
    return { status, routes };
  } finally {
    log.dispose();
  }
}

describe("engineStatusReader", () => {
  it("answers with the engine's count", async () => {
    const addon = addonWith(payload(3));
    const { status, routes } = await read(open(addon));

    expect(status).toEqual({ state: "dirty", count: 3, truncated: false });
    expect(routes).toEqual(["worktreeStatus backend=engine"]);
    expect(addon.worktreeChangeSummary.mock.calls).toEqual([[WORKTREE, LIMIT, TIMEOUT_MS]]);
  });

  const clean = addonWith(payload(0));
  it.each<[string, WorktreeStatusGate]>([
    ["setting", {}],
    ["setting", { ...open(clean), backend: () => "git-cli" }],
    ["unverified", { ...open(clean), isVerified: undefined }],
    ["unverified", { ...open(clean), isVerified: (repo) => repo !== "C:/repo" }],
    ["engineUnavailable", open(null)],
    ["noWorktreeChangeSummary", open({})]
  ])("leaves every worktree to Git: %s", async (reason, gate) => {
    const routes = [`worktreeStatus backend=cli reason=${reason}`];
    expect(await read(gate)).toEqual({ status: "no reader", routes });
    expect(clean.worktreeChangeSummary).not.toHaveBeenCalled();
  });

  it.each([
    ["declined", new Error("Unsupported: the engine can't read a sparse index")],
    ["declined", new Error("Untrusted: owned by someone else")],
    ["declined", new Error("NotARepository: no .git")],
    ["engineThrew", new Error("Git: a broken index")],
    ["malformedPayload", payload(LIMIT + 1)]
  ])("leaves this worktree to Git: %s, %s", async (reason, answer) => {
    const routes = [`worktreeStatus backend=cli reason=${reason}`];
    expect(await read(open(addonWith(answer)))).toEqual({ status: null, routes });
  });

  it("doesn't ask Git after a timeout, which would take as long again", async () => {
    const timedOut = addonWith(new Error("Cancelled: Worktree status timed out"));
    const routes = ["worktreeStatus backend=engine reason=timedOut"];
    expect(await read(open(timedOut))).toEqual({ status: UNKNOWN_STATUS, routes });
  });
});

describe("the engine's threads", () => {
  afterEach(() => vi.useRealTimers());

  it("are left alone when enough reads hold one, even if nobody waits for those", async () => {
    vi.useFakeTimers();
    const ends: ((answer: string) => void)[] = [];
    const hanging = vi.fn(() => new Promise<string>((resolve) => ends.push(resolve)));
    const stuck = open({ worktreeChangeSummary: hanging });
    const working = open(addonWith(payload(0)));
    const busy = { status: null, routes: ["worktreeStatus backend=cli reason=busy"] };

    // Two requests at once, as when the popup is closed and opened again.
    const slots = Array.from({ length: WORKTREE_STATUS_ENGINE_CONCURRENCY }, () => 0);
    const reads = slots.map(() => engineStatusReader("C:/repo", stuck));
    const answers = Promise.all(reads.map((reader) => reader?.(WORKTREE, LIMIT, TIMEOUT_MS)));
    expect(await read(working)).toEqual(busy);
    expect(hanging).toHaveBeenCalledTimes(2);

    // The engine doesn't end them by itself, so the caller stops waiting.
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 500);
    expect(await answers).toEqual([UNKNOWN_STATUS, UNKNOWN_STATUS]);
    expect(await read(working)).toEqual(busy);

    for (const end of ends) end(payload(0));
    await vi.advanceTimersByTimeAsync(0);
    expect((await read(working)).status).toMatchObject({ state: "clean" });
    expect(vi.getTimerCount()).toBe(0);
  });
});
