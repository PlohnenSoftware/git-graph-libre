// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendProposal } from "@/agent/channel/client";
import {
  type CheckpointRequest,
  channelDir,
  parseRequest,
  readRegistrations
} from "@/agent/channel/protocol";
import type { CheckpointListData, CheckpointShownData } from "@/agent/commands/checkpoint";
import type { OutcomeData } from "@/agent/commands/window";
import { acceptedFile, POLICY_FILE, readPolicyFile, storeAccepted } from "@/agent/policy";
import { removeTrust } from "@/agent/trust";
import { recordOf } from "@/backend/checkpoint/unfinished";
import { canonicalizePath } from "@/backend/utils/git";
import { createWindowChannel } from "@/extension/agentTools/channelServer";
import {
  type CheckpointDeps,
  type CheckpointUi,
  createCheckpoints,
  type PickItem
} from "@/extension/agentTools/checkpointDialog";
import { MAX_SHOWN, PAUSE_MS } from "@/extension/agentTools/proposals";

import { git, gitPath } from "../helpers";
import { checkpointRefs, gitDirOf, pictureOf, put, read, save } from "./checkpointFixture";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust } from "./fixture";

/**
 * From `ggl` or a command of the palette to real Git, with a stand-in for what
 * VS Code shows. Nothing is written without a click in the modal dialog.
 */

vi.mock("@/l10n", () => ({
  t: (key: string, ...args: unknown[]) => [key.split(".").at(-1), ...args].join(" ")
}));

isolate();

const ID = "0123456789abcdef";
const running: { dispose: () => void }[] = [];

beforeEach(() => {
  // A short name: the path of a socket has a length limit.
  vi.stubEnv("GGL_CONFIG_DIR", tempDir("g-"));
});

afterEach(() => {
  for (const item of running.splice(0)) item.dispose();
  vi.useRealTimers();
});

/** What the person does, and what they were shown. */
type Person = {
  looks: boolean | Promise<boolean>;
  confirms: boolean;
  /** Happens while the dialog is open. */
  meanwhile: () => void | Promise<void>;
  label: string | undefined;
  picks: number | undefined;
  tellFails?: boolean;
  seen: string[];
  items: PickItem<unknown>[];
};

function personUi(person: Person): CheckpointUi {
  const see = (kind: string, ...texts: string[]) => {
    person.seen.push([kind, ...texts].join(": "));
  };
  return {
    notify: async (message) => {
      see("notify", message);
      return person.looks;
    },
    confirm: async (message, detail) => {
      see("confirm", message, detail);
      await person.meanwhile();
      return person.confirms;
    },
    pick: async (items) => {
      person.items = items;
      return person.picks === undefined ? undefined : items[person.picks]?.value;
    },
    askLabel: async (isValid) =>
      person.label === undefined || isValid(person.label) ? person.label : "refused",
    busy: async (_message, work) => work(),
    tell: (message) => {
      if (person.tellFails) throw new Error("no window");
      see("tell", message);
    },
    warn: (message) => see("warn", message)
  };
}

async function openWindow(repositories: string[], deps: Partial<CheckpointDeps> = {}) {
  const person: Person = {
    looks: true,
    confirms: true,
    meanwhile: () => undefined,
    label: "",
    picks: 0,
    seen: [],
    items: []
  };
  const log: string[] = [];
  const shared = {
    enabled: () => true,
    workspaceTrusted: () => true,
    repositories: () => repositories,
    log: (line: string) => {
      log.push(line);
    },
    ...deps
  };
  const desk = createCheckpoints({
    ...shared,
    gitPath: () => "git",
    unsavedFiles: deps.unsavedFiles ?? (() => []),
    ui: personUi(person)
  });
  const channel = createWindowChannel({
    ...shared,
    extensionVersion: "9.8.7",
    proposals: {
      propose: () => Promise.resolve({ refused: "display" }),
      proposeCommit: () => Promise.resolve({ refused: "display" }),
      outcome: () => ({ refused: "unknown" })
    },
    checkpoints: desk
  });
  running.push(channel);
  await channel.sync();
  return { person, log, desk };
}

function deleteRefs(repo: string): void {
  for (const id of checkpointRefs(repo))
    read(repo, "update-ref", "-d", `refs/ggl/checkpoints/${id}`);
}

type Changes = { enabled: boolean; repositories: string[]; unsaved: string[] };

async function workingRepo(): Promise<string> {
  const repo = newRepo();
  commit(repo, "a.txt", "one\n");
  put(repo, "a.txt", "one, changed\n");
  put(repo, "new.txt", "untracked\n");
  await trust(repo);
  return repo;
}

async function outcomeOf(repo: string, id: string): Promise<OutcomeData> {
  const { envelope } = await gglJson(["window", "proposal", "--id", id], repo);
  expect(envelope.error).toBeNull();
  return envelope.data as OutcomeData;
}

/** Waits until the request is settled, as an agent that asks again would. */
async function settled(repo: string, id: string): Promise<OutcomeData> {
  return vi.waitFor(
    async () => {
      const outcome = await outcomeOf(repo, id);
      expect(["shown", "started"]).not.toContain(outcome.state);
      return outcome;
    },
    { timeout: 30_000, interval: 600 }
  );
}

async function asked(repo: string, ...args: string[]): Promise<string> {
  const { envelope } = await gglJson(["checkpoint", ...args], repo);
  expect(envelope.error).toBeNull();
  const data = envelope.data as CheckpointShownData;
  expect(data.state).toBe("shown");
  return data.proposal;
}

async function listOf(repo: string): Promise<CheckpointListData> {
  const { envelope } = await gglJson(["checkpoint"], repo);
  expect(envelope.error).toBeNull();
  return envelope.data as CheckpointListData;
}

describe("ggl checkpoint", () => {
  it("lists nothing, then what was saved, without a window", async () => {
    const repo = await workingRepo();
    expect((await ggl(["checkpoint"], repo)).out).toContain("checkpoints: none");
    const linked = gitPath(tempDir(), "linked");
    git(["worktree", "add", "-q", "--detach", linked], repo);
    const [other, id] = [await save(linked), await save(repo, "before the change")];
    git(["update-ref", `refs/ggl/checkpoints/${ID}`, "HEAD"], repo);
    const { checkpoints, damaged } = await listOf(repo);
    expect(checkpoints.map((item) => [item.id, item.thisWorktree]).sort()).toEqual(
      [
        [id, true],
        [other, false]
      ].sort()
    );
    expect(damaged).toEqual([ID]);
    expect(checkpoints.find((item) => item.id === id)).toEqual({
      id,
      createdAt: expect.stringMatching(/^20\d\d-.*Z$/),
      origin: "person",
      label: "before the change",
      head: read(repo, "rev-parse", "HEAD").trim(),
      branch: "refs/heads/main",
      staged: 0,
      unstaged: 1,
      untracked: 1,
      thisWorktree: true
    });
    const { out } = await ggl(["checkpoint", "list"], repo);
    expect(out).toContain("before the change (saved for the person)");
    expect(out).toContain("of another worktree");
  });

  it("wants what belongs together, and a trusted repository", async () => {
    const repo = await workingRepo();
    for (const args of [
      ["delete"],
      ["list", "--label", "x"],
      ["save", "--id", ID],
      ["restore"],
      ["restore", "--id", "HEAD"],
      ["restore", "--id", ID, "--label", "x"],
      ["save", "--label", "two\nlines"],
      ["save", "--label", "x".repeat(101)],
      ["save", "--label", "turned \u202e round"]
    ]) {
      expect((await ggl(["checkpoint", ...args], repo)).code, args.join(" ")).toBe(2);
    }
    const stranger = newRepo();
    expect((await ggl(["checkpoint"], stranger)).code).toBe(3);
    expect((await ggl(["checkpoint", "save"], stranger)).code).toBe(3);
  });

  it("sends nothing when no window has the worktree open", async () => {
    const repo = await workingRepo();
    await openWindow([]);
    const { envelope } = await gglJson(["checkpoint", "save"], repo);
    expect(envelope.error?.message).toContain("No open window shows this worktree");
    expect(checkpointRefs(repo)).toEqual([]);
  });
});

describe("an agent's request", () => {
  it("saves only after the click, under the number it was given", async () => {
    const repo = await workingRepo();
    const before = pictureOf(repo);
    let look: (value: boolean) => void = () => undefined;
    const { person } = await openWindow([repo]);
    person.looks = new Promise((resolve) => {
      look = resolve;
    });
    const id = await asked(repo, "save", "--label", "before the [big](command:x) change");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "shown", edited: false });
    expect(checkpointRefs(repo)).toEqual([]);
    expect(person.seen).toEqual([`notify: saveAsk ${path.basename(repo)}`]);
    look(true);
    expect(await settled(repo, id)).toMatchObject({ state: "completed", reason: null });
    expect(checkpointRefs(repo)).toEqual([id]);
    expect(pictureOf(repo)).toEqual(before);
    const [, dialog, done] = person.seen;
    // Written so that nothing in it is a link.
    expect(dialog).toContain("askedFor before the [big] (command:x) change");
    expect(dialog).toContain("counts 0 1 1");
    expect(dialog).toContain("mirror");
    expect(done).toBe("tell: saved");
    expect((await listOf(repo)).checkpoints[0]).toMatchObject({ id, origin: "agent" });
  });

  it("can't pass its description off as the dialog's own words", async () => {
    const repo = await workingRepo();
    const { person, desk } = await openWindow([repo]);
    const label = 'x” 「y」 "z" Only README.md is put back.';
    const shown = "x' 'y' 'z' Only README.md is put back.";
    const id = await asked(repo, "save", "--label", label);
    await settled(repo, id);
    expect(person.seen[1]).toContain(`askedFor ${shown}`);
    // Later too, when the person chooses it or an agent asks for it.
    await desk.restore();
    expect(person.items[0]).toMatchObject({ description: `byAgent ${shown}` });
    expect(person.items[0].detail).toContain(id);
    expect(person.seen.at(-2)).toContain(`byAgent ${shown}\n`);
    person.picks = 1;
    await desk.remove();
    expect(person.seen.at(-2)).toContain(`, byAgent ${shown}\n`);
  });

  it("is not called a failure when only the message about it fails", async () => {
    const repo = await workingRepo();
    const { person, log } = await openWindow([repo]);
    person.tellFails = true;
    const id = await asked(repo, "save");
    expect(await settled(repo, id)).toMatchObject({ state: "completed", reason: null });
    expect(checkpointRefs(repo)).toEqual([id]);
    expect(log.join("\n")).toContain("could not be shown");
  });

  it("restores after the click, and keeps what was there under its number", async () => {
    const repo = await workingRepo();
    const before = pictureOf(repo);
    const id = await save(repo);
    put(repo, "a.txt", "something else\n");
    fs.rmSync(path.join(repo, "new.txt"));
    const { person } = await openWindow([repo]);
    const proposal = await asked(repo, "restore", "--id", id);
    expect(await settled(repo, proposal)).toMatchObject({ state: "completed" });
    expect(pictureOf(repo)).toEqual(before);
    expect(checkpointRefs(repo).sort()).toEqual([id, proposal].sort());
    for (const text of ["restoreTitle", "asked\n", "changes 2 0 0", "safety"]) {
      expect(person.seen[1]).toContain(text);
    }
    const { out } = await ggl(["window", "proposal", "--id", proposal], repo);
    expect(out).toContain("it is done");
  });

  it("changes nothing when the person closes the message or the dialog", async () => {
    for (const answer of [{ looks: false }, { confirms: false }]) {
      const repo = await workingRepo();
      const { person } = await openWindow([repo]);
      Object.assign(person, answer);
      const id = await asked(repo, "save");
      expect(await settled(repo, id)).toMatchObject({ state: "closed", reason: null });
      expect(checkpointRefs(repo)).toEqual([]);
      const { envelope } = await gglJson(["checkpoint", "save"], repo);
      expect(envelope.error?.message).toContain("just closed a proposal");
      for (const item of running.splice(0)) item.dispose();
    }
  });

  it("is refused before anybody is asked when it can't be done", async () => {
    const repo = await workingRepo();
    const id = await save(repo);
    let unsaved: string[] = [];
    const { person } = await openWindow([repo], { unsavedFiles: () => unsaved });
    const refusal = async (...args: string[]) =>
      (await gglJson(["checkpoint", ...args], repo)).envelope.error?.message;
    expect(await refusal("restore", "--id", ID)).toContain("no such checkpoint");
    unsaved = ["a.txt"];
    expect(await refusal("restore", "--id", id)).toContain("only in an editor");
    unsaved = [];
    fs.writeFileSync(path.join(gitDirOf(repo), "index.lock"), "");
    expect(await refusal("restore", "--id", id)).toContain("another Git command");
    fs.rmSync(path.join(gitDirOf(repo), "index.lock"));
    git(["update-index", "--assume-unchanged", "a.txt"], repo);
    expect(await refusal("save")).toContain("assume-unchanged");
    expect(person.seen).toEqual([]);
    expect(checkpointRefs(repo)).toEqual([id]);
  });

  it.each<[string, (state: { repo: string; change: Changes }) => void]>([
    ["trust", ({ change }) => (change.enabled = false)],
    ["worktree", ({ change }) => (change.repositories = [])],
    ["unsaved", ({ change }) => (change.unsaved = ["a.txt"])],
    ["changed", ({ repo }) => put(repo, "a.txt", "edited meanwhile\n")],
    ["locked", ({ repo }) => fs.writeFileSync(path.join(gitDirOf(repo), "index.lock"), "")],
    ["missing", ({ repo }) => deleteRefs(repo)]
  ])("is checked again after the click: %s", async (reason, act) => {
    const repo = await workingRepo();
    const id = await save(repo);
    put(repo, "a.txt", "later\n");
    const change: Changes = { enabled: true, repositories: [repo], unsaved: [] };
    const { person } = await openWindow([repo], {
      enabled: () => change.enabled,
      repositories: () => change.repositories,
      unsavedFiles: () => change.unsaved
    });
    let now = pictureOf(repo);
    person.meanwhile = () => {
      act({ repo, change });
      now = pictureOf(repo);
    };
    const proposal = await asked(repo, "restore", "--id", id);
    await vi.waitFor(() => expect(person.seen.at(-1)).toMatch(/^warn/), 30_000);
    expect(person.seen.at(-1)).toContain("nothingChanged");
    expect(pictureOf(repo)).toEqual(now);
    change.enabled = true;
    change.repositories = [repo];
    expect(await outcomeOf(repo, proposal)).toMatchObject({ state: "refused", reason });
    expect(checkpointRefs(repo)).not.toContain(proposal);
  });

  it("is taken back when the agent tools are turned off, also from an open dialog", async () => {
    const repo = await workingRepo();
    const change = { enabled: true };
    const { person, desk } = await openWindow([repo], { enabled: () => change.enabled });
    person.meanwhile = () => {
      change.enabled = false;
      desk.sync();
      change.enabled = true;
    };
    const id = await asked(repo, "save");
    await vi.waitFor(() => expect(person.seen.at(-1)).toMatch(/^warn: gone/), 30_000);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "withdrawn" });
    expect(checkpointRefs(repo)).toEqual([]);
  });

  it("does not wait for ever, and a late click starts nothing", async () => {
    const repo = await workingRepo();
    let look: (value: boolean) => void = () => undefined;
    const { person } = await openWindow([repo], { waitMs: 300 });
    person.looks = new Promise((resolve) => {
      look = resolve;
    });
    const id = await asked(repo, "save");
    expect(await settled(repo, id)).toMatchObject({ state: "closed", reason: "expired" });
    look(true);
    await vi.waitFor(() => expect(person.seen.at(-1)).toMatch(/^warn: gone/));
    expect(checkpointRefs(repo)).toEqual([]);
  });

  it("comes one at a time, and not without end", async () => {
    const repo = await workingRepo();
    const { person, desk } = await openWindow([repo]);
    const request: CheckpointRequest = {
      request: "save-checkpoint",
      commonDir: await canonicalizePath(path.join(repo, ".git")),
      worktree: await canonicalizePath(repo),
      label: null
    };
    const ask = () => desk.propose(request, () => false);
    person.looks = new Promise(() => undefined);
    expect(await ask()).toMatchObject({ uncommittedChanges: true });
    expect(await ask()).toEqual({ refused: "busy" });

    vi.useFakeTimers({ toFake: ["Date"] });
    const other = await openWindow([repo]);
    other.person.confirms = false;
    const askOther = () => other.desk.propose(request, () => false);
    for (let i = 0; i < MAX_SHOWN; i++) {
      expect(await askOther()).toMatchObject({ uncommittedChanges: true });
      await vi.waitFor(async () => expect(await askOther()).toEqual({ refused: "pause" }), 30_000);
      vi.setSystemTime(Date.now() + PAUSE_MS + 1);
    }
    expect(await askOther()).toEqual({ refused: "pause" });
  });

  it("shows nothing when nobody waits for the answer, or the repository is not trusted", async () => {
    const repo = await workingRepo();
    const { person, desk } = await openWindow([repo]);
    const [{ id }] = readRegistrations(channelDir());
    const request: CheckpointRequest = {
      request: "save-checkpoint",
      commonDir: await canonicalizePath(path.join(repo, ".git")),
      worktree: await canonicalizePath(repo),
      label: null
    };
    expect(await desk.propose(request, () => true)).toEqual({ refused: "display" });
    expect(await sendProposal(id, { ...request, commonDir: "/elsewhere" })).toEqual({
      refused: "trust"
    });
    removeTrust([request.commonDir]);
    expect(await sendProposal(id, request)).toEqual({ refused: "trust" });
    expect(person.seen).toEqual([]);
  });

  it("has only the fields that belong to it", () => {
    const place = { commonDir: "/r/.git", worktree: "/r" };
    const good = [
      { request: "save-checkpoint", ...place, label: null },
      { request: "save-checkpoint", ...place, label: "why" },
      { request: "restore-checkpoint", ...place, id: ID }
    ];
    for (const request of good) expect(parseRequest(JSON.stringify(request))).toEqual(request);
    const bad = [
      { request: "save-checkpoint", ...place },
      { request: "save-checkpoint", ...place, label: "" },
      { request: "save-checkpoint", ...place, label: "a\nb" },
      { request: "save-checkpoint", ...place, label: null, force: true },
      { request: "restore-checkpoint", ...place, id: "../heads/main" },
      { request: "restore-checkpoint", ...place, id: ID, label: null },
      { request: "restore-checkpoint", commonDir: "/r/.git", id: ID },
      { request: "delete-checkpoint", ...place, id: ID }
    ];
    for (const request of bad) expect(parseRequest(JSON.stringify(request))).toBeNull();
  });
});

describe("the commands of the palette", () => {
  it("save, restore and delete, without the agent tools or a trust list", async () => {
    const repo = newRepo();
    put(repo, "f", "changed");
    const before = pictureOf(repo);
    const { person, desk } = await openWindow([repo], { enabled: () => false });
    person.label = "  mine ";
    await desk.save();
    expect(person.seen.at(-1)).toBe("tell: saved");
    put(repo, "f", "changed again");
    await desk.restore();
    expect(person.items).toHaveLength(1);
    expect(person.items[0]).toMatchObject({
      description: "mine",
      detail: expect.stringMatching(/^counts 0 1 0 · main · [0-9a-f]{16}$/)
    });
    expect(pictureOf(repo)).toEqual(before);

    // The newest is the one that was saved before the restore.
    await desk.restore();
    expect(person.items[0]).toMatchObject({ description: "beforeRestore" });
    expect(fs.readFileSync(path.join(repo, "f"), "utf8")).toBe("changed again");
    expect(checkpointRefs(repo)).toHaveLength(3);

    person.confirms = false;
    await desk.remove();
    expect(checkpointRefs(repo)).toHaveLength(3);
    person.confirms = true;
    await desk.remove();
    expect(person.seen.at(-1)).toBe("tell: deleted");
    expect(checkpointRefs(repo)).toHaveLength(2);
  });

  it("offer only this worktree's checkpoints to restore, and every one to delete", async () => {
    const repo = newRepo();
    const linked = gitPath(tempDir(), "linked");
    git(["worktree", "add", "-q", "--detach", linked], repo);
    await save(linked);
    git(["update-ref", `refs/ggl/checkpoints/${ID}`, "HEAD"], repo);
    const { person, desk } = await openWindow([repo]);
    await desk.restore();
    expect(person.seen).toEqual(["tell: none"]);
    person.picks = 1;
    await desk.remove();
    expect(person.items.map((item) => item.detail ?? item.label)).toEqual([
      expect.stringContaining("elsewhere"),
      ID
    ]);
    expect(checkpointRefs(repo)).not.toContain(ID);
  });

  it("say why they did nothing", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", "a");
    git(["update-index", "--skip-worktree", "a.txt"], repo);
    const { person, desk } = await openWindow([repo]);
    await desk.save();
    expect(person.seen).toEqual(["warn: flags (a.txt) nothingChanged"]);
    const none = await openWindow([]);
    await none.desk.save();
    expect(none.person.seen).toEqual(["warn: noRepository"]);
    const untrusted = await openWindow([repo], { workspaceTrusted: () => false });
    await untrusted.desk.restore();
    expect(untrusted.person.seen).toEqual(["warn: untrusted"]);
    person.label = undefined;
    await desk.save();
    expect(person.seen).toHaveLength(1);
  });

  it("report a broken Git as a failure and not as a success", async () => {
    const repo = newRepo();
    put(repo, "f", "changed");
    const { person, desk, log } = await openWindow([repo]);
    person.meanwhile = () => {
      // Every new object needs this folder, and Git can't make it.
      const objects = path.join(repo, ".git", "objects");
      fs.renameSync(objects, `${objects}-away`);
      fs.writeFileSync(objects, "");
    };
    await desk.save();
    expect(person.seen.at(-1)).toMatch(/^warn: failed nothingChanged$/);
    expect(log.at(-1)).toContain("checkpoint");
  });
});

/** Writes a policy file, and accepts it as `ggl policy accept` does, without the question. */
async function putPolicy(repo: string, rules: object, isAccepted: boolean): Promise<string> {
  put(repo, POLICY_FILE, JSON.stringify({ version: 1, ...rules }));
  const commonDir = await canonicalizePath(path.join(repo, ".git"));
  const file = readPolicyFile(repo);
  if (file.state !== "ok") throw new Error("the test policy is not valid");
  if (isAccepted) storeAccepted(commonDir, file);
  return acceptedFile(commonDir);
}

describe("the safety policy (AT10)", () => {
  const FORBID = { forbidCheckpoints: true };

  it.each<[string, (repo: string) => Promise<void>]>([
    [
      "an accepted one, also when its file is gone",
      async (repo) => {
        await putPolicy(repo, FORBID, true);
        fs.rmSync(path.join(repo, POLICY_FILE));
      }
    ],
    [
      "a file that nobody has accepted",
      async (repo) => void (await putPolicy(repo, FORBID, false))
    ],
    ["a file that can't be read", async (repo) => put(repo, POLICY_FILE, "{")],
    [
      "a damaged record of what was accepted",
      async (repo) => fs.writeFileSync(await putPolicy(repo, {}, true), "{")
    ]
  ])("keeps agents from asking, and not the person: %s", async (_name, forbid) => {
    const repo = await workingRepo();
    const id = await save(repo);
    await forbid(repo);
    const { person, desk } = await openWindow([repo]);
    for (const args of [["save"], ["restore", "--id", id]]) {
      const { envelope } = await gglJson(["checkpoint", ...args], repo);
      expect(envelope.error?.message).toContain("the safety policy forbids this");
    }
    expect(person.seen).toEqual([]);
    expect(checkpointRefs(repo)).toEqual([id]);
    await desk.save();
    expect(person.seen.at(-1)).toBe("tell: saved");
  });

  it("is asked again at the click", async () => {
    const repo = await workingRepo();
    const { person } = await openWindow([repo]);
    person.meanwhile = async () => void (await putPolicy(repo, FORBID, true));
    const id = await asked(repo, "save");
    expect(await settled(repo, id)).toMatchObject({ state: "refused", reason: "policy" });
    expect(person.seen.at(-1)).toBe("warn: policy nothingChanged");
    expect(checkpointRefs(repo)).toEqual([]);
  });

  /** Goes on for some days. The clock of Git itself does not matter here. */
  const later = (days: number) =>
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + days * 24 * 60 * 60 * 1000 });

  it("without a rule, or without anybody's consent, lets nothing expire", async () => {
    const repo = await workingRepo();
    const id = await save(repo);
    const { person, desk } = await openWindow([repo]);
    later(5000);
    await desk.save();
    expect(person.seen[0]).toContain("\nstays\n");
    expect(checkpointRefs(repo)).toContain(id);
    await putPolicy(repo, { expireCheckpointsAfterDays: 1 }, false);
    person.picks = undefined;
    await desk.restore();
    await desk.save();
    expect(checkpointRefs(repo)).toHaveLength(3);
  });

  it("deletes old checkpoints once a person has accepted that", async () => {
    const repo = await workingRepo();
    const old = await save(repo);
    await putPolicy(repo, { expireCheckpointsAfterDays: 30 }, true);
    const { person, desk, log } = await openWindow([repo]);
    later(29);
    await desk.save();
    expect(person.seen[0]).toContain("\nstaysDays 30\n");
    expect(checkpointRefs(repo)).toContain(old);
    later(2);
    await desk.save();
    expect(checkpointRefs(repo)).toHaveLength(2);
    expect(checkpointRefs(repo)).not.toContain(old);
    expect(log.join("\n")).toContain(`checkpoint ${old}: older than 30 days`);
  });

  it("deletes nothing for a list that is only looked at, nor for a dialog that is closed", async () => {
    const repo = await workingRepo();
    const old = await save(repo);
    await putPolicy(repo, { expireCheckpointsAfterDays: 1 }, true);
    const { person, desk } = await openWindow([repo]);
    later(2);
    for (const picks of [undefined, 0]) {
      Object.assign(person, { picks, confirms: false });
      for (const look of [desk.restore, desk.remove]) {
        person.items = [];
        await look();
        expect(person.items).toHaveLength(1);
      }
    }
    await desk.save();
    expect(checkpointRefs(repo)).toEqual([old]);
  });

  it("never deletes what was just saved, restored or left, however long that took", async () => {
    const repo = await workingRepo();
    await putPolicy(repo, { expireCheckpointsAfterDays: 1 }, true);
    // As when the computer sleeps, or gets the right time.
    const record: CheckpointDeps["record"] = ({ label }) => {
      if (label === "checkpoint.update-ref") later(5);
    };
    const { person, desk } = await openWindow([repo], { record });
    await desk.save();
    expect(person.seen.at(-1)).toBe("tell: saved");
    const [saved] = checkpointRefs(repo);
    expect(saved).toBeDefined();
    put(repo, "a.txt", "the only copy\n");
    await desk.restore();
    expect(person.seen.at(-1)).toBe("tell: restored");
    expect(checkpointRefs(repo)).toHaveLength(2);
    expect(checkpointRefs(repo)).toContain(saved);
    // The newest is the first in the list.
    await desk.restore();
    expect(fs.readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("the only copy\n");
  });

  const EXPIRE_30 = { expireCheckpointsAfterDays: 30 };
  it.each<[string, (repo: string) => unknown, number | null]>([
    [
      "another repository in the same folder",
      (repo) => {
        fs.rmSync(path.join(repo, ".git"), { recursive: true, force: true });
        fs.rmSync(path.join(repo, POLICY_FILE));
        fs.cpSync(path.join(newRepo(), ".git"), path.join(repo, ".git"), { recursive: true });
        commit(repo, "a.txt", "of another one\n");
      },
      null
    ],
    ["a file without the rule", (repo) => putPolicy(repo, {}, false), null],
    ["a file that can't be read", (repo) => put(repo, POLICY_FILE, "{"), null],
    [
      "a file with a longer time",
      (repo) => putPolicy(repo, { expireCheckpointsAfterDays: 90 }, false),
      90
    ],
    [
      "a file with a shorter time",
      (repo) => putPolicy(repo, { expireCheckpointsAfterDays: 1 }, false),
      30
    ]
  ])("takes both the consent and the worktree's own file: %s", async (_name, change, days) => {
    const repo = await workingRepo();
    await putPolicy(repo, EXPIRE_30, true);
    await change(repo);
    const old = await save(repo);
    const { person, desk } = await openWindow([repo]);
    later((days ?? 5000) - 1);
    await desk.save();
    expect(person.seen[0]).toContain(days === null ? "\nstays\n" : `\nstaysDays ${days}\n`);
    expect(checkpointRefs(repo)).toContain(old);
    later(2);
    await desk.save();
    expect(checkpointRefs(repo).includes(old)).toBe(days === null);
  });

  it("says in the dialog of a restore how long the way back stays, and keeps to it", async () => {
    const repo = await workingRepo();
    await putPolicy(repo, EXPIRE_30, true);
    const old = await save(repo);
    const { person, desk } = await openWindow([repo]);
    await putPolicy(repo, { expireCheckpointsAfterDays: 90 }, false);
    // Shorter again by the time of the click.
    person.meanwhile = async () => void (await putPolicy(repo, EXPIRE_30, false));
    later(60);
    await desk.save();
    expect(checkpointRefs(repo)).toContain(old);
    person.meanwhile = () => undefined;
    await desk.restore();
    expect(person.seen.at(-2)).toMatch(/\nsafety\nsafetyDays 30$/);
    fs.rmSync(path.join(repo, POLICY_FILE));
    await desk.restore();
    expect(person.seen.at(-2)).toMatch(/\nsafety$/);
  });

  it("deletes nothing while a restore has not ended, and shows what leads back", async () => {
    const repo = await workingRepo();
    await putPolicy(repo, { expireCheckpointsAfterDays: 1 }, true);
    const [other, wayBack] = [await save(repo), await save(repo)];
    // The restore was cut off, and index.lock has been deleted since.
    const record = recordOf(gitDirOf(repo));
    fs.writeFileSync(record, `${wayBack}\n`);
    const { person, desk, log } = await openWindow([repo]);
    later(2);
    await desk.save();
    expect(person.seen.at(-1)).toBe("tell: saved");
    expect(checkpointRefs(repo)).toHaveLength(3);
    expect(log.join("\n")).toContain(path.basename(record));

    person.picks = undefined;
    await desk.restore();
    const marked = person.items.filter(({ detail }) => detail?.endsWith(" · wayBack"));
    expect(marked).toEqual([
      expect.objectContaining({ value: expect.objectContaining({ id: wayBack }) })
    ]);
    person.picks = person.items.indexOf(marked[0]);
    await desk.restore();
    expect(person.seen.at(-1)).toBe("tell: restored");
    expect(checkpointRefs(repo)).not.toContain(other);
    expect(checkpointRefs(repo)).toContain(wayBack);
  });

  it("does not turn a save into a failure when an old one can't be deleted", async () => {
    const repo = await workingRepo();
    const old = await save(repo);
    await putPolicy(repo, { expireCheckpointsAfterDays: 1 }, true);
    const lock = path.join(repo, ".git/refs/ggl/checkpoints", `${old}.lock`);
    fs.writeFileSync(lock, "");
    const { person, desk, log } = await openWindow([repo]);
    later(2);
    await desk.save();
    expect(person.seen.at(-1)).toBe("tell: saved");
    expect(checkpointRefs(repo)).toHaveLength(2);
    expect(log.join("\n")).toContain(`could not be deleted: ${old}`);
  });
});

it("a restore that was cut off is named with the checkpoint that leads back", async () => {
  const repo = await workingRepo();
  const id = await save(repo);
  fs.writeFileSync(path.join(gitDirOf(repo), "index.lock"), `ggl checkpoint ${ID}\n`);
  const { person, desk } = await openWindow([repo]);
  await desk.restore();
  expect(person.seen).toEqual([`warn: interrupted ${ID}`]);
  const { envelope } = await gglJson(["checkpoint", "restore", "--id", id], repo);
  expect(envelope.error?.message).toContain("was cut off");
});
