// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendProposal } from "@/agent/channel/client";
import { channelDir, parseRequest, readRegistrations } from "@/agent/channel/protocol";
import type { ProposalData } from "@/agent/commands/proposeRebase";
import type { OutcomeData } from "@/agent/commands/window";
import { resolveGitBinary } from "@/agent/git";
import { POLICY_FILE, readPolicyFile, storeAccepted } from "@/agent/policy";
import { MAX_ENTRIES, parseEntries, type RebaseProposal, rejectionText } from "@/agent/proposal";
import { resolveRepo } from "@/agent/repo";
import { addTrust, removeTrust } from "@/agent/trust";
import { validateTodo } from "@/backend/rebase/todo";
import { canonicalizePath } from "@/backend/utils/git";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";
import { createWindowChannel } from "@/extension/agentTools/channelServer";
import {
  createProposals,
  MAX_SHOWN,
  PAUSE_MS,
  type ProposalDeps,
  SHOWN_MS
} from "@/extension/agentTools/proposals";
import type { ProposedRebase } from "@/types";
import { messageEditorsFor } from "@/webview/rebaseEditor/groups";
import { toInteractiveRebasePayload } from "@/webview/rebaseEditor/model";
import { createProposalState } from "@/webview/rebaseEditor/proposal";

import { git, gitPath } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

/**
 * A plan from `ggl` to real Git: through the channel, the desk of the window and
 * the person's click. Only the page itself is a stand-in, which shows what it is
 * given; the real one is tested in `tests/webview/rebaseEditor/proposal.test.ts`.
 */

vi.mock("@/l10n", () => ({ t: (key: string) => key }));

isolate();

const HASH = "a".repeat(40);
const running: { dispose: () => void }[] = [];

beforeEach(() => {
  // A short name: the path of a socket has a length limit.
  vi.stubEnv("GGL_CONFIG_DIR", tempDir("g-"));
});

afterEach(() => {
  for (const item of running.splice(0)) item.dispose();
  vi.useRealTimers();
});

function read(repo: string, ...args: string[]): string {
  return cp.execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
}

const headOf = (repo: string) => read(repo, "rev-parse", "HEAD");
const messagesOf = (repo: string) => read(repo, "log", "--format=%s").split("\n");

/** Everything a rebase would change: HEAD, the refs, their history, and the files. */
function stateOf(repo: string): string {
  return [
    read(repo, "for-each-ref"),
    read(repo, "reflog", "--all"),
    fs.readFileSync(path.join(repo, ".git", "HEAD"), "utf8"),
    read(repo, "status", "--porcelain")
  ].join("\n");
}

type Repo = { repo: string; base: string; hashes: string[] };

/** `init`, then three commits that touch different files. */
function repoWithCommits(): Repo {
  const repo = newRepo();
  const base = headOf(repo);
  const hashes = ["one", "two", "three"].map((name) => {
    commit(repo, `${name}.txt`, name);
    return headOf(repo);
  });
  return { repo, base, hashes };
}

async function trustedRepo(): Promise<Repo> {
  const made = repoWithCommits();
  await trust(made.repo);
  return made;
}

/** Accepts a policy for the repository as `ggl policy accept` stores it. */
async function acceptPolicy(repo: string, rules: object): Promise<void> {
  write(repo, POLICY_FILE, JSON.stringify({ version: 1, ...rules }));
  const file = readPolicyFile(repo);
  if (file.state !== "ok") throw new Error("the test policy is not valid");
  const { commonDir } = await resolveRepo(repo, resolveGitBinary(undefined));
  storeAccepted(commonDir, file);
}

/** Drops the second commit and rewords the third. */
const planFor = ({ hashes: [one, two, three] }: Repo) => [
  { action: "pick" as const, hash: one },
  { action: "drop" as const, hash: two },
  { action: "reword" as const, hash: three, message: "three, better" }
];

type Page = {
  shown: ProposedRebase[];
  closed: { id: string; reason: string }[];
  focused: string[];
  revealed: number;
  /** What it does with the next plan. */
  answer: "shown" | "busy" | "nothing" | "startup screen";
  /** Called as a run begins, so a test can order it against a change. */
  onFocus: (() => void) | null;
};

async function openWindow(repositories: string[], deps: Partial<ProposalDeps> = {}) {
  const page: Page = {
    shown: [],
    closed: [],
    focused: [],
    revealed: 0,
    answer: "shown",
    onFocus: null
  };
  const log: string[] = [];
  const shared = {
    enabled: () => true,
    workspaceTrusted: () => true,
    repositories: () => repositories,
    gitPath: () => "git",
    log: (line: string) => {
      log.push(line);
    },
    ...deps
  };
  const proposals = createProposals({
    ...shared,
    view: {
      show(proposal) {
        const { answer } = page;
        if (answer === "startup screen") return false;
        if (answer === "nothing") return true;
        if (answer === "shown") page.shown.push(proposal);
        setImmediate(() => proposals.pageSays(proposal.id, answer));
        return true;
      },
      showCommit: () => false,
      reveal: () => {
        page.revealed++;
      },
      close: (id, reason) => {
        page.closed.push({ id, reason });
      },
      closeCommit: () => undefined,
      focusRepository: (repo) => {
        page.focused.push(repo);
        page.onFocus?.();
      }
    }
  });
  const channel = createWindowChannel({
    ...shared,
    extensionVersion: "9.8.7",
    proposals,
    checkpoints: {
      propose: () => Promise.resolve({ refused: "display" }),
      outcome: () => ({ refused: "unknown" })
    }
  });
  running.push(channel);
  await channel.sync();
  return { page, log, proposals, channel };
}

type OpenWindow = Awaited<ReturnType<typeof openWindow>>;

function propose(repo: string, entries: unknown, ...base: string[]) {
  const args = ["propose-rebase", "--entries", JSON.stringify(entries), ...base];
  return gglJson(args, repo);
}

/** A window with a plan on its screen. */
async function shownPlan(deps: Partial<ProposalDeps> = {}) {
  const made = await trustedRepo();
  const window = await openWindow([made.repo], deps);
  const entries = planFor(made);
  const { envelope } = await propose(made.repo, entries, "--base", made.base);
  expect(envelope.error).toBeNull();
  const { proposal: id } = envelope.data as ProposalData;
  return { ...made, window, entries, id, before: stateOf(made.repo) };
}

const choice = (entries: unknown, more: object = {}) => ({
  entries,
  edited: false,
  autostash: false,
  ...more
});

async function outcomeOf(repo: string, id: string): Promise<OutcomeData> {
  const { envelope } = await gglJson(["window", "proposal", "--id", id], repo);
  expect(envelope.error).toBeNull();
  return envelope.data as OutcomeData;
}

/** What `ggl` would send, so that a test can change it on the way. */
async function rawProposal(made: Repo): Promise<RebaseProposal> {
  return {
    commonDir: await canonicalizePath(path.join(made.repo, ".git")),
    worktree: await canonicalizePath(made.repo),
    head: headOf(made.repo),
    branch: "refs/heads/main",
    base: made.base,
    baseRef: null,
    entries: planFor(made)
  };
}

function send(proposal: object) {
  const [{ id }] = readRegistrations(channelDir());
  return sendProposal(id, { request: "propose-rebase", ...(proposal as RebaseProposal) });
}

describe("reading a plan", () => {
  it("takes the verbs and fields of the editor", () => {
    const entries = [
      { action: "pick", hash: HASH, message: "for the group" },
      { action: "fixup", hash: "b".repeat(40), fixupFlag: "-C" },
      { action: "squash", hash: "c".repeat(40) },
      { action: "reword", hash: "d".repeat(64), message: "new" },
      { action: "reword", hash: "e".repeat(40) },
      { action: "edit", hash: "f".repeat(40) },
      { action: "drop", hash: "1".repeat(40) }
    ];
    expect(parseEntries(entries)).toEqual(entries);
    expect(parseEntries([{ action: "pick", hash: "A".repeat(40) }])).toEqual([
      { action: "pick", hash: HASH }
    ]);
  });

  it.each([
    "exec",
    "x",
    "break",
    "label",
    "reset",
    "merge",
    "update-ref",
    "noop",
    "p",
    "PICK",
    "pick ",
    "pick\nexec calc",
    "constructor",
    "",
    7,
    null,
    ["pick"]
  ])("refuses the verb %j", (action) => {
    expect(parseEntries([{ action, hash: HASH }])).toMatch(/the action must be one of/);
  });

  it.each([
    "exec",
    "command",
    "sequenceEditor",
    "env",
    "git",
    "options",
    "author",
    "Message",
    "__proto__"
  ])("refuses the field %j instead of dropping it", (name) => {
    const entry = JSON.parse(`{"action":"pick","hash":"${HASH}","${name}":"calc"}`);
    expect(parseEntries([entry])).toBe(
      `Commit 1 of the plan: unknown field ${JSON.stringify(name)}.`
    );
  });

  it("refuses a hash that is a name, an option or more than one line", () => {
    for (const hash of ["HEAD", "abc1234", "--exec=calc", `${HASH}\nexec calc`, `${HASH} `, 7]) {
      expect(parseEntries([{ action: "pick", hash }]), String(hash)).toMatch(/full commit ID/);
    }
  });

  it("refuses a flag that is not the one the editor knows", () => {
    for (const entry of [
      { action: "fixup", fixupFlag: "-c" },
      { action: "fixup", fixupFlag: "-C calc" },
      { action: "pick", fixupFlag: "-C" }
    ]) {
      expect(parseEntries([{ hash: HASH, ...entry }])).toMatch(/fixupFlag/);
    }
  });

  it("refuses a message that the rebase would leave out without a word", () => {
    const other = { action: "fixup", hash: "b".repeat(40) };
    for (const action of ["pick", "drop", "edit"]) {
      expect(parseEntries([{ action, hash: HASH, message: "lost" }])).toMatch(/belongs to/);
    }
    expect(parseEntries([{ action: "edit", hash: HASH, message: "lost" }, other])).toMatch(
      /belongs to/
    );
    expect(
      parseEntries([
        { action: "pick", hash: HASH },
        { ...other, message: "lost" }
      ])
    ).toMatch(/Commit 2 .*belongs to/);
  });

  it("stores the message that the field shows, and refuses what Git can't store", () => {
    const reword = (message: unknown) => parseEntries([{ action: "reword", hash: HASH, message }]);
    expect(reword("a\r\nb\rc")).toEqual([{ action: "reword", hash: HASH, message: "a\nb\nc" }]);
    for (const message of ["a\0b", "\ud800", 7, ["a"], null]) {
      expect(reword(message)).toMatch(/not text that Git can store/);
    }
  });

  it("limits the number of commits", () => {
    const entry = { action: "pick", hash: HASH };
    expect(parseEntries(new Array(MAX_ENTRIES).fill(entry))).toHaveLength(MAX_ENTRIES);
    for (const wrong of [[], new Array(MAX_ENTRIES + 1).fill(entry), {}, "pick", null]) {
      expect(parseEntries(wrong)).toMatch(/A plan is a list of 1 to 500/);
    }
    expect(parseEntries(["pick"])).toMatch(/not an object/);
  });

  it("says what is wrong with a plan that does not fit the commits", () => {
    const text = (entries: Parameters<typeof validateTodo>[0], range: string[]) => {
      const checked = validateTodo(entries, range, "");
      return checked.ok ? "fits" : rejectionText(checked.rejection);
    };
    const pick = { action: "pick" as const, hash: HASH };
    const other = "b".repeat(40);
    expect(text([pick], [HASH, other])).toContain(`Missing: ${other}.`);
    expect(text([pick], [other])).toContain(`Not in the range: ${HASH}.`);
    expect(text([pick, pick], [HASH])).toContain("twice");
    expect(text([{ ...pick, action: "squash" }], [HASH])).toContain("cannot be a squash");
    expect(text([{ ...pick, action: "reword", message: " \n" }], [HASH])).toContain("empty");
    const many = Array.from({ length: 9 }, (_, i) => String(i).repeat(40));
    expect(text([pick], [HASH, ...many])).toContain("and 4 more");
  });

  it("is what the window reads too", () => {
    const request = {
      request: "propose-rebase",
      commonDir: "/r/.git",
      worktree: "/r",
      head: HASH,
      branch: "refs/heads/main",
      base: HASH,
      baseRef: null,
      entries: [{ action: "drop", hash: HASH }]
    };
    expect(parseRequest(JSON.stringify(request))).toEqual(request);
    for (const change of [
      { entries: [{ action: "exec", hash: HASH }] },
      { entries: [{ action: "pick", hash: HASH, exec: "calc" }] },
      { entries: [] },
      { sequenceEditor: "calc" },
      { env: { GIT_SEQUENCE_EDITOR: "calc" } },
      { autostash: true },
      { confirmed: true },
      { head: "HEAD" },
      { head: null },
      { base: "--exec=calc" },
      { branch: "main" },
      { branch: "refs/heads/a b" },
      { branch: "refs/heads/a..b" },
      { baseRef: "refs/heads/main^{/x}" },
      { baseRef: "refs/heads/main@{1}" },
      { baseRef: "refs/heads/main\n" },
      { base: null, baseRef: "refs/heads/main" },
      { worktree: "" },
      { commonDir: 7 }
    ]) {
      const wrong = JSON.stringify({ ...request, ...change });
      expect(parseRequest(wrong), wrong).toBeNull();
    }
  });
});

describe("ggl propose-rebase", () => {
  it("puts the plan on the screen and starts nothing", async () => {
    const made = await trustedRepo();
    const { page, log } = await openWindow([newRepo(), made.repo]);
    const before = stateOf(made.repo);
    const entries = planFor(made);
    const { code, envelope } = await propose(made.repo, entries, "--base", made.base);
    expect(code).toBe(0);
    const [shown, ...others] = page.shown;
    expect(others).toEqual([]);
    expect(shown).toMatchObject({
      repo: made.repo,
      worktree: await canonicalizePath(made.repo),
      base: made.base,
      baseRef: null,
      entries
    });
    // What the person sees about the commits is what Git says here.
    expect(shown.range.commits.map((one) => one.subject)).toEqual([
      "one.txt",
      "two.txt",
      "three.txt"
    ]);
    expect(page.revealed).toBe(1);
    expect(envelope).toMatchObject({
      data: {
        proposal: shown.id,
        state: "shown",
        branch: "refs/heads/main",
        head: made.hashes[2],
        base: made.base,
        commits: 3,
        uncommittedChanges: false
      },
      limits: []
    });
    expect(stateOf(made.repo)).toBe(before);
    expect(await outcomeOf(made.repo, shown.id)).toMatchObject({ state: "shown", reason: null });
    // The log names the proposal, and nothing that the agent wrote.
    expect(log).toEqual([`[agentTools] proposal ${shown.id}: shown`]);
  });

  it("never says that the rebase ran", async () => {
    const made = await trustedRepo();
    await openWindow([made.repo]);
    const args = ["--base", made.base, "--entries", JSON.stringify(planFor(made))];
    const { out } = await ggl(["propose-rebase", ...args], made.repo);
    expect(out).toContain("shown to the person. Nothing has been started.");
    expect(out).toContain("ggl window proposal --id ");
    expect(out).not.toMatch(/completed|rebased|success|\bdone\b/i);
  });

  it("names the base by its ref, or the whole history", async () => {
    const made = await trustedRepo();
    git(["branch", "start", made.base], made.repo);
    const { page, proposals } = await openWindow([made.repo]);
    await propose(made.repo, planFor(made), "--base", "start");
    expect(page.shown[0]).toMatchObject({ base: made.base, baseRef: "refs/heads/start" });
    proposals.pageGone();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + PAUSE_MS });
    const whole = [{ action: "pick", hash: made.base }, ...planFor(made)];
    const { envelope } = await propose(made.repo, whole, "--root");
    expect(envelope.data).toMatchObject({ base: null, commits: 4 });
    expect(page.shown[1]).toMatchObject({ base: null, baseRef: null });
  });

  it("does not take a tag for the branch of the same name", async () => {
    const made = await trustedRepo();
    git(["branch", "both", made.base], made.repo);
    git(["tag", "both", made.hashes[0]], made.repo);
    const { page } = await openWindow([made.repo]);
    const { envelope } = await propose(made.repo, planFor(made).slice(1), "--base", "both");
    expect(envelope.error).toBeNull();
    // Git takes the tag, so the branch must not be what is watched.
    expect(page.shown[0].base).toBe(made.hashes[0]);
    expect(page.shown[0].baseRef).not.toBe("refs/heads/both");
  });

  it("refuses a plan before it asks any window", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    const plan = planFor(made);
    const picks = made.hashes.map((hash) => ({ action: "pick", hash }));
    const base = ["--base", made.base];
    for (const [entries, args, reason] of [
      [plan, [], "either base or root"],
      [plan, [...base, "--root"], "either base or root"],
      [plan.slice(1), base, "Missing: "],
      [plan, ["--base", made.hashes[0]], "Not in the range: "],
      [plan, ["--base", "nowhere"], "Not a commit: nowhere"],
      [plan, ["--base", "--exec=calc"], "needs a value"],
      [plan, ["--base=--exec=calc"], "Not a commit: --exec=calc"],
      [plan, ["--base", "HEAD"], "no commits after the base"],
      [picks, base, "changes nothing"],
      [[{ action: "exec", hash: made.hashes[0] }], base, "the action must be one of"]
    ] as const) {
      const { code, envelope } = await propose(made.repo, entries, ...args);
      expect({ code, message: envelope.error?.message }).toEqual({
        code: 2,
        message: expect.stringContaining(reason)
      });
    }
    expect((await ggl(["propose-rebase", ...base, "--entries", "pick"], made.repo)).code).toBe(2);
    expect((await ggl(["propose-rebase", ...base], made.repo)).code).toBe(2);
    expect(page.shown).toEqual([]);
  });

  it("takes the plan from a file and from standard input", async () => {
    const made = await trustedRepo();
    const { page, proposals } = await openWindow([made.repo]);
    const file = path.join(tempDir(), "plan.json");
    fs.writeFileSync(file, JSON.stringify(planFor(made)));
    const fromFile = await gglJson(
      ["propose-rebase", "--entries-file", file, "--base", made.base],
      made.repo
    );
    expect(fromFile.envelope.error).toBeNull();
    proposals.pageSays(page.shown[0].id, "closed");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + PAUSE_MS });
    const fromStdin = await gglJson(
      ["propose-rebase", "--entries", "-", "--base", made.base],
      made.repo,
      { readStdin: () => Promise.resolve(Buffer.from(JSON.stringify(planFor(made)))) }
    );
    expect(fromStdin.envelope.error).toBeNull();
    expect(page.shown).toHaveLength(2);
  });

  it("reads a plan in the encodings that Windows programs write", async () => {
    const made = await trustedRepo();
    const { proposals, page } = await openWindow([made.repo]);
    const message = "Zażółć gęślą jaźń 你好";
    const [first, ...rest] = planFor(made);
    const plan = [{ ...first, action: "reword" as const, message }, ...rest];
    const marked = `\ufeff${JSON.stringify(plan)}`;
    const file = path.join(tempDir(), "plan.json");
    const send = async (bytes: Buffer) => {
      fs.writeFileSync(file, bytes);
      return await ggl(["propose-rebase", "--entries-file", file, "--base", made.base], made.repo);
    };
    const utf16 = Buffer.from(marked, "utf16le");
    const windows = [Buffer.from(marked, "utf8"), utf16, Buffer.from(utf16).swap16()];
    for (const [index, bytes] of windows.entries()) {
      const { code, err } = await send(bytes);
      expect(err).toBe("");
      expect(code).toBe(0);
      expect(page.shown[index].entries).toEqual(plan);
      proposals.pageSays(page.shown[index].id, "closed");
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + PAUSE_MS });
    }
    // Text in an old code page would become other characters without a word.
    const refused = await send(Buffer.from(JSON.stringify([{ message: "za\u00f3" }]), "latin1"));
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("neither UTF-8 nor UTF-16");
    expect(page.shown).toHaveLength(windows.length);
  });

  it("refuses two plan sources and a missing entries file", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    const both = await ggl(
      [
        "propose-rebase",
        "--entries",
        JSON.stringify(planFor(made)),
        "--entries-file",
        "plan.json",
        "--base",
        made.base
      ],
      made.repo
    );
    expect(both.code).toBe(2);
    const missing = await ggl(
      ["propose-rebase", "--entries-file", "no-such-plan.json", "--base", made.base],
      made.repo
    );
    expect(missing.code).toBe(2);
    expect(missing.err).toContain("could not be read");
    expect(page.shown).toEqual([]);
  });

  it("has no option that confirms", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    for (const option of ["--yes", "--force", "--start", "--confirm", "--autostash"]) {
      const { code } = await propose(made.repo, planFor(made), "--base", made.base, option);
      expect(code, option).toBe(2);
    }
    expect(page.shown).toEqual([]);
  });

  it("can't be hidden in a batch", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    const entries = JSON.stringify(planFor(made));
    const questions = [{ command: "propose-rebase", base: made.base, entries }];
    const { envelope } = await gglJson(
      ["batch", "--questions", JSON.stringify(questions)],
      made.repo
    );
    expect(envelope.data).toMatchObject({
      answers: [{ ok: false, error: { message: expect.stringContaining("batch cannot run") } }]
    });
    expect(page.shown).toEqual([]);
  });

  it("asks only about a trusted repository with a worktree", async () => {
    const made = repoWithCommits();
    const { page } = await openWindow([made.repo]);
    expect((await propose(made.repo, planFor(made), "--base", made.base)).code).toBe(3);
    const bare = gitPath(tempDir(), "bare.git");
    git(["clone", "-q", "--bare", made.repo, bare], made.repo);
    addTrust(await canonicalizePath(bare));
    const { code, envelope } = await propose(bare, planFor(made), "--base", made.base);
    expect({ code, message: envelope.error?.message }).toMatchObject({
      code: 2,
      message: expect.stringContaining("bare repository")
    });
    expect(page.shown).toEqual([]);
  });

  it("says so when no window, another worktree or several windows match", async () => {
    const made = await trustedRepo();
    const side = gitPath(tempDir(), "side");
    git(["worktree", "add", "-q", "-b", "side", side], made.repo);
    const ask = async () => {
      const { code, envelope } = await propose(made.repo, planFor(made), "--base", made.base);
      expect(code).toBe(1);
      return envelope.error?.message;
    };
    expect(await ask()).toMatch(/No open window shows this worktree.*agentTools\.enabled/);
    const other = await openWindow([side]);
    expect(await ask()).toMatch(
      /No open window shows.*another worktree of this repository is open/
    );
    const first = await openWindow([made.repo]);
    const second = await openWindow([made.repo]);
    expect(await ask()).toMatch(/2 open windows show this worktree.*Nothing was sent/);
    for (const { page } of [other, first, second]) expect(page.shown).toEqual([]);
  });

  it("goes to the one window that has this worktree open", async () => {
    const made = await trustedRepo();
    const side = gitPath(tempDir(), "side");
    git(["worktree", "add", "-q", "-b", "side", side], made.repo);
    const main = await openWindow([made.repo]);
    const linked = await openWindow([side]);
    const { envelope } = await propose(side, planFor(made), "--base", made.base);
    expect(envelope.data).toMatchObject({ branch: "refs/heads/side" });
    expect(linked.page.shown.map((one) => one.repo)).toEqual([side]);
    expect(main.page.shown).toEqual([]);
    // The other window can't be asked about it, and is not mistaken for a problem.
    const { proposal } = envelope.data as ProposalData;
    const asked = await gglJson(["window", "proposal", "--id", proposal], side);
    expect(asked.envelope).toMatchObject({ data: { state: "shown" }, limits: [] });
  });
});

describe("what the window checks when a plan arrives", () => {
  it("refuses a plan that was made for another state", async () => {
    const made = await trustedRepo();
    git(["branch", "start", made.base], made.repo);
    git(["branch", "side"], made.repo);
    const { page } = await openWindow([made.repo]);
    const good = await rawProposal(made);
    for (const [change, refused] of [
      [{ head: made.hashes[1] }, "changed"],
      [{ branch: "refs/heads/side" }, "changed"],
      [{ branch: null }, "changed"],
      [{ base: made.hashes[0], baseRef: "refs/heads/start" }, "changed"],
      [{ baseRef: "refs/heads/gone" }, "changed"],
      [{ base: made.hashes[0] }, "plan"],
      [{ entries: good.entries.slice(1) }, "plan"],
      [{ entries: [...good.entries, { action: "pick", hash: HASH }] }, "plan"],
      [{ worktree: `${good.worktree}x` }, "worktree"],
      [{ commonDir: `${good.commonDir}x` }, "trust"],
      [{ entries: [{ action: "exec", hash: HASH }] }, "request"],
      [{ sequenceEditor: "calc" }, "request"]
    ] as const) {
      expect(await send({ ...good, ...change }), JSON.stringify(change)).toEqual({ refused });
    }
    expect(page.shown).toEqual([]);
    expect(await send(good)).toMatchObject({ uncommittedChanges: false });
  });

  it("refuses a worktree that another trusted repository is named for", async () => {
    const made = await trustedRepo();
    const other = await trustedRepo();
    const { page } = await openWindow([made.repo, other.repo]);
    const good = await rawProposal(made);
    const { commonDir } = await rawProposal(other);
    expect(await send({ ...good, commonDir })).toEqual({ refused: "worktree" });
    expect(page.shown).toEqual([]);
  });

  it("refuses while a rebase is in progress", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    fs.mkdirSync(path.join(made.repo, ".git", "rebase-merge"));
    const { code, envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(code).toBe(1);
    expect(envelope.error?.message).toContain(
      "a rebase, merge, cherry-pick or revert is in progress"
    );
    expect(page.shown).toEqual([]);
  });

  it("refuses a branch that another worktree has checked out as well", async () => {
    const made = await trustedRepo();
    const twin = gitPath(tempDir(), "twin");
    git(["worktree", "add", "-q", "-f", twin, "main"], made.repo);
    const { page } = await openWindow([made.repo]);
    const { envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(envelope.error?.message).toContain("checked out in another worktree");
    expect(page.shown).toEqual([]);
  });

  it("shows a plan over uncommitted changes, and says that they are there", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    write(made.repo, "one.txt", "changed");
    const { envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(envelope.data).toMatchObject({ state: "shown", uncommittedChanges: true });
    expect(page.shown[0].range).toMatchObject({ dirty: true, preflight: { canStart: false } });
  });

  it("writes no index and runs no repository program while a plan is only shown", async () => {
    const made = await trustedRepo();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    fs.utimesSync(path.join(made.repo, "one.txt"), new Date(), new Date(Date.now() - 5000));
    const monitorFlag = path.join(made.repo, ".git", "monitor-ran").replaceAll("\\", "/");
    const hookFlag = path.join(made.repo, ".git", "hook-ran").replaceAll("\\", "/");
    fs.writeFileSync(
      path.join(made.repo, ".git", "mon.sh"),
      `#!/bin/sh\necho ran >> '${monitorFlag}'\nexit 1\n`,
      { mode: 0o755 }
    );
    git(
      ["config", "core.fsmonitor", path.join(made.repo, ".git", "mon.sh").replaceAll("\\", "/")],
      made.repo
    );
    fs.writeFileSync(
      path.join(made.repo, ".git", "hooks", "post-index-change"),
      `#!/bin/sh\necho ran >> '${hookFlag}'\n`,
      { mode: 0o755 }
    );
    const index = path.join(made.repo, ".git", "index");
    const before = fs.readFileSync(index);
    const mtime = fs.statSync(index).mtimeMs;
    await openWindow([made.repo]);
    const { envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(envelope.error).toBeNull();
    expect(fs.readFileSync(index).equals(before)).toBe(true);
    expect(fs.statSync(index).mtimeMs).toBe(mtime);
    expect(fs.existsSync(monitorFlag)).toBe(false);
    expect(fs.existsSync(hookFlag)).toBe(false);
  });

  it("predicts conflicts for the plan on the screen, from its own record and without a program", async () => {
    const repo = newRepo();
    const base = headOf(repo);
    const hashes = ["one", "two"].map((content) => {
      commit(repo, "same.txt", content);
      return headOf(repo);
    });
    await trust(repo);
    const { proposals, page } = await openWindow([repo]);
    const entries = [...hashes].reverse().map((hash) => ({ action: "pick" as const, hash }));
    await propose(repo, entries, "--base", base);
    const [{ id }] = page.shown;
    const before = read(repo, "count-objects", "-v");
    expect(await proposals.predict(id, entries)).toMatchObject({
      status: "conflict",
      conflictHash: hashes[1],
      conflictFiles: ["same.txt"]
    });
    expect(read(repo, "count-objects", "-v")).toBe(before);
    git(["config", "merge.mine.driver", "false"], repo);
    expect(await proposals.predict(id, entries)).toMatchObject({ reason: "mergeDriver" });
    // Not for a number that is not on the screen.
    expect(await proposals.predict("f".repeat(16), entries)).toMatchObject({ status: "error" });
    proposals.pageSays(id, "closed");
    expect(await proposals.predict(id, entries)).toMatchObject({ status: "error" });
  });

  it("says when the graph can't show it", async () => {
    const made = await trustedRepo();
    const { page, log } = await openWindow([made.repo], { displayMs: 100 });
    for (const answer of ["startup screen", "nothing"] as const) {
      page.answer = answer;
      const { envelope } = await propose(made.repo, planFor(made), "--base", made.base);
      expect(envelope.error?.message).toContain("could not show the plan");
    }
    // The one that never answered is taken away, without a word to the person.
    expect(page.closed).toEqual([{ id: expect.any(String), reason: "" }]);
    expect(log.join("\n")).not.toContain(": shown");
    // And nothing is left that blocks the next one.
    page.answer = "shown";
    expect((await propose(made.repo, planFor(made), "--base", made.base)).code).toBe(0);
  });

  it("refuses a plan that keeps a merge commit, in ggl and in the window", async () => {
    const repo = newRepo();
    const base = headOf(repo);
    commit(repo, "one.txt", "one");
    git(["checkout", "-q", "-b", "side", base], repo);
    commit(repo, "side.txt", "side");
    git(["checkout", "-q", "main"], repo);
    git(["merge", "-q", "--no-ff", "-m", "merge side", "side"], repo);
    commit(repo, "last.txt", "last");
    const hashes = read(repo, "rev-list", "--topo-order", "--reverse", `${base}..HEAD`).split("\n");
    const mergeHash = read(repo, "rev-parse", "HEAD~1");
    await trust(repo);
    const { page } = await openWindow([repo]);
    const kept = hashes.map((hash) => ({ action: "pick", hash }));
    const { envelope } = await propose(repo, kept, "--base", base);
    expect(envelope.error?.message).toContain("only drop a merge commit");
    expect(page.shown).toEqual([]);
    const rawPlan: RebaseProposal = {
      commonDir: await canonicalizePath(path.join(repo, ".git")),
      worktree: await canonicalizePath(repo),
      head: headOf(repo),
      branch: "refs/heads/main",
      base,
      baseRef: null,
      entries: kept.map((entry) => ({ ...entry, action: "pick" as const }))
    };
    expect(await send(rawPlan)).toEqual({ refused: "plan" });
    const dropped = hashes.map((hash) => ({
      action: hash === mergeHash ? "drop" : "pick",
      hash
    }));
    expect((await propose(repo, dropped, "--base", base)).envelope.error).toBeNull();
    expect(page.shown).toHaveLength(1);
  });

  it("counts a graph that could not show the plan toward the limit", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    page.answer = "startup screen";
    for (let attempt = 0; attempt < MAX_SHOWN; attempt++) {
      const { envelope } = await propose(made.repo, planFor(made), "--base", made.base);
      expect(envelope.error?.message).toContain("could not show the plan");
    }
    const { envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(envelope.error?.message).toContain("has seen many of them");
  });

  it("shows a plan for a branch whose name holds a no-break space", async () => {
    const made = await trustedRepo();
    git(["checkout", "-q", "-b", "caf\u00a0e"], made.repo);
    const { page } = await openWindow([made.repo]);
    const { envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(envelope.error).toBeNull();
    expect(page.shown).toHaveLength(1);
  });

  it("does not show a plan when nobody waits for the answer any more", async () => {
    const made = await trustedRepo();
    const { page, proposals } = await openWindow([made.repo]);
    expect(await proposals.propose(await rawProposal(made), () => true)).toEqual({
      refused: "display"
    });
    expect(page.shown).toEqual([]);
  });
});

describe("the person's click", () => {
  it("runs the plan with real Git, once", async () => {
    const { repo, window, entries, id } = await shownPlan();
    const { proposals, page } = window;
    expect(await proposals.start(id, choice(entries))).toMatchObject({ outcome: "completed" });
    expect(messagesOf(repo)).toEqual(["three, better", "one.txt", "init"]);
    expect(page.focused).toEqual([repo]);
    expect(await outcomeOf(repo, id)).toEqual({
      proposal: id,
      state: "completed",
      reason: null,
      edited: false,
      commit: null
    });
    const after = stateOf(repo);
    await expect(proposals.start(id, choice(entries))).rejects.toThrow("proposal.gone");
    expect(stateOf(repo)).toBe(after);
  });

  it("runs what the person made of the plan, and tells the agent only that it changed", async () => {
    const { repo, hashes, window, id } = await shownPlan();
    const own = hashes.map((hash, index) => ({
      action: index === 0 ? ("drop" as const) : ("pick" as const),
      hash
    }));
    await window.proposals.start(id, choice(own, { edited: true }));
    expect(messagesOf(repo)).toEqual(["three.txt", "two.txt", "init"]);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "completed", edited: true });
  });

  it("keeps a message what it is: text", async () => {
    const made = await trustedRepo();
    const { proposals, page } = await openWindow([made.repo]);
    const message = [
      "exec touch pwned",
      "",
      "$(touch pwned) `touch pwned` '; touch pwned; '",
      `"; touch pwned #`,
      "# not a comment",
      "drop everything"
    ].join("\n");
    const entries = planFor(made).map((entry) =>
      entry.action === "reword" ? { ...entry, message } : entry
    );
    await propose(made.repo, entries, "--base", made.base);
    await proposals.start(page.shown[0].id, choice(entries));
    expect(read(made.repo, "log", "-1", "--format=%B")).toBe(message);
    expect(messagesOf(made.repo)).toHaveLength(3);
    expect(fs.existsSync(path.join(made.repo, "pwned"))).toBe(false);
  });

  it.each([
    ["exec", { action: "exec" }],
    ["another field", { exec: "calc" }],
    ["another commit", { hash: HASH }]
  ])("refuses %s, whoever put it into the click", async (_name, change) => {
    const { repo, window, entries, id, before } = await shownPlan();
    const changed = entries.map((entry, index) => (index === 0 ? { ...entry, ...change } : entry));
    const run = window.proposals.start(id, choice(changed));
    await expect(run.then((result) => Promise.reject(new Error(result.outcome)))).rejects.toThrow();
    expect(stateOf(repo)).toBe(before);
  });

  /** Commits a file under a message that Git stores as it is, and says which one it is. */
  function commitVerbatim(repo: string, message: string): string {
    const name = `file-${read(repo, "rev-list", "--count", "HEAD")}.txt`;
    const text = path.join(tempDir(), "message");
    fs.writeFileSync(text, message);
    write(repo, name, name);
    git(["add", "--", name], repo);
    git(["commit", "-q", "--cleanup=verbatim", "-F", text], repo);
    return headOf(repo);
  }

  /** The message boxes of the real page's model, and the plan it sends when nobody touches them. */
  function pageOf(proposal: ProposedRebase) {
    const state = createProposalState(proposal, "");
    const boxes = messageEditorsFor(state.rows, state.commentPrefix);
    return {
      boxes: boxes.map(({ text }) => text),
      entries: toInteractiveRebasePayload(state).entries
    };
  }

  const storedMessage = (repo: string, revision: string) =>
    cp
      .execFileSync("git", ["log", "-1", "--encoding=UTF-8", "--format=%B", revision], {
        cwd: repo,
        encoding: "utf8"
      })
      .replace(/^\s*\n/, "")
      .replace(/\n+$/, "");

  /** Every kind of box whose text nobody wrote, with all that Git may do to a message. */
  function untouchedPlan(repo: string) {
    const make = (action: string, message: string, more: object = {}) => ({
      action,
      hash: commitVerbatim(repo, message),
      ...more
    });
    const keepText = { fixupFlag: "-C" };
    const messy =
      "Café, a subject that  \nis wrapped\n\n\n\n#12 a line  \n; another\n\nThe end\n\n\n";
    return [
      make("pick", `\n \n${messy}`),
      make("fixup", "not used"),

      make("pick", messy),
      make(
        "squash",
        "squash! Café, a subject that\nis wrapped\n \n\nmore für alle\n#9 of it\n;x\n"
      ),
      make("fixup", "amend! something\n\nand this\n\n\ntoo\n", keepText),
      make("fixup", "not used either"),

      make("pick", "replaced"),
      make("fixup", "amend! replaced\nfor good\n\n\nNew  \n\n\n#subject\n", keepText),
      make("fixup", "plain", {}),

      make("pick", "replaced first"),
      make("fixup", "fixup! no marker here\n\n\nbody", keepText),
      make("squash", "Appended  \n\n\nbody\n"),

      make("drop", "left out"),
      make("reword", messy)
    ];
  }

  it.each<[string, Record<string, string>]>([
    ["no config", {}],
    ["commit.cleanup=strip", { "commit.cleanup": "strip" }],
    ["commit.cleanup=whitespace", { "commit.cleanup": "whitespace" }],
    ["another comment character", { "core.commentChar": ";" }],
    [
      "core.commentChar=auto and commit.verbose",
      { "core.commentChar": "auto", "commit.verbose": "true" }
    ],
    ["i18n.logOutputEncoding", { "i18n.logOutputEncoding": "ISO-8859-1" }],
    ["i18n.commitEncoding", { "i18n.commitEncoding": "ISO-8859-1" }]
  ])(
    "stores the text of every untouched message box as it was shown: %s",
    async (_name, config) => {
      const repo = newRepo();
      const base = headOf(repo);
      const plan = untouchedPlan(repo);
      await trust(repo);
      for (const [name, value] of Object.entries(config)) git(["config", name, value], repo);
      const { page, proposals } = await openWindow([repo]);
      expect((await propose(repo, plan, "--base", base)).envelope.error).toBeNull();
      const [shown] = page.shown;
      const { boxes, entries } = pageOf(shown);
      // Nothing but the plan is sent, as nobody wrote a message.
      expect(entries).toEqual(plan);
      expect(boxes).toHaveLength(5);
      expect(boxes[0]).toMatch(/^Café, a subject that {2}\nis wrapped\n\n\n\n#12/);
      expect(boxes[1]).toContain("more für alle");
      expect(await proposals.start(shown.id, choice(entries))).toMatchObject({
        outcome: "completed"
      });
      const stored = boxes.map((_box, index) =>
        storedMessage(repo, `HEAD~${boxes.length - 1 - index}`)
      );
      expect(stored).toEqual(boxes);
    }
  );

  it("asks no hook about a message that nobody wrote, and may leave a commit empty", async () => {
    const repo = newRepo();
    const base = headOf(repo);
    const one = commitVerbatim(repo, "one\n");
    const oops = commitVerbatim(repo, "oops\n");
    git(["commit", "-q", "--allow-empty", "-m", "empty one"], repo);
    const empty = headOf(repo);
    git(["commit", "-q", "--allow-empty", "-m", "empty two"], repo);
    const plan = [
      { action: "pick", hash: one },
      { action: "fixup", hash: oops },
      { action: "pick", hash: empty },
      { action: "fixup", hash: headOf(repo) }
    ];
    for (const hook of ["pre-commit", "commit-msg"]) {
      const file = path.join(repo, ".git", "hooks", hook);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
    await trust(repo);
    const { page, proposals } = await openWindow([repo]);
    await propose(repo, plan, "--base", base);
    const [shown] = page.shown;
    const { entries } = pageOf(shown);
    expect(await proposals.start(shown.id, choice(entries))).toMatchObject({
      outcome: "completed"
    });
    expect(messagesOf(repo)).toEqual(["empty one", "one", "init"]);
  });

  it("reports a rebase that stops on the way", async () => {
    const { repo, hashes, window, id } = await shownPlan();
    const own = hashes.map((hash, index) => ({ action: index === 0 ? "edit" : "pick", hash }));
    expect(await window.proposals.start(id, choice(own))).toMatchObject({ outcome: "paused-edit" });
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "stopped" });
  });

  it("stashes uncommitted changes only when the person chose it", async () => {
    const made = await trustedRepo();
    // Git's own setting must not decide in the person's place.
    git(["config", "rebase.autoStash", "true"], made.repo);
    write(made.repo, "one.txt", "changed");
    const { proposals, page } = await openWindow([made.repo]);
    const entries = planFor(made);
    await propose(made.repo, entries, "--base", made.base);
    await proposals.start(page.shown[0].id, choice(entries, { autostash: true }));
    expect(messagesOf(made.repo)).toEqual(["three, better", "one.txt", "init"]);
    expect(fs.readFileSync(path.join(made.repo, "one.txt"), "utf8")).toBe("changed");
  });

  it("refuses at the click when a dropped merge was changed back to pick", async () => {
    const repo = newRepo();
    const base = headOf(repo);
    commit(repo, "one.txt", "one");
    git(["checkout", "-q", "-b", "side", base], repo);
    commit(repo, "side.txt", "side");
    git(["checkout", "-q", "main"], repo);
    git(["merge", "-q", "--no-ff", "-m", "merge side", "side"], repo);
    const hashes = read(repo, "rev-list", "--topo-order", "--reverse", `${base}..HEAD`).split("\n");
    const mergeHash = headOf(repo);
    await trust(repo);
    const { proposals, page } = await openWindow([repo]);
    const dropped = hashes.map((hash) => ({
      action: hash === mergeHash ? ("drop" as const) : ("pick" as const),
      hash
    }));
    await propose(repo, dropped, "--base", base);
    const id = page.shown[0].id;
    const kept = hashes.map((hash) => ({ action: "pick" as const, hash }));
    await expect(proposals.start(id, choice(kept, { edited: true }))).rejects.toThrow(
      "proposal.plan"
    );
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "plan" });
    expect(headOf(repo)).toBe(mergeHash);
    expect(fs.existsSync(path.join(repo, ".git", "rebase-merge"))).toBe(false);
  });

  it("reports a stash that does not reapply as its own outcome, not as completed", async () => {
    const repo = newRepo();
    const base = headOf(repo);
    commit(repo, "x.txt", "1\n", "one");
    commit(repo, "x.txt", "2\n", "two");
    const hashes = read(repo, "rev-list", "--reverse", `${base}..HEAD`).split("\n");
    await trust(repo);
    write(repo, "x.txt", "mine\n");
    const { proposals, page } = await openWindow([repo]);
    const entries = [
      { action: "pick" as const, hash: hashes[0] },
      { action: "drop" as const, hash: hashes[1] }
    ];
    await propose(repo, entries, "--base", base);
    const id = page.shown[0].id;
    const result = await proposals.start(id, choice(entries, { autostash: true }));
    expect(result).toMatchObject({ outcome: "completed", autostashConflict: true });
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "autostashConflict" });
    expect(read(repo, "status", "--porcelain")).not.toBe("");
  });

  /** A plan whose click is followed by `change`, right after the window's last check. */
  async function changedInTheGap(change: (repo: string) => void) {
    let armed = false;
    let repoRef = "";
    const plan = await shownPlan({
      enabled: () => {
        if (armed) {
          armed = false;
          change(repoRef);
        }
        return true;
      }
    });
    repoRef = plan.repo;
    armed = true;
    return plan;
  }

  it("does not lose a commit made between the last check and the start", async () => {
    const { repo, id, window, entries } = await changedInTheGap((at) =>
      commit(at, "late.txt", "late", "late work")
    );
    await expect(window.proposals.start(id, choice(entries))).rejects.toThrow("proposal.head");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "head" });
    const { out } = await ggl(["window", "proposal", "--id", id], repo);
    expect(out).toContain("nothing was started");
    expect(out).toContain("reason: head (HEAD has moved since the plan was made; make a new plan)");
    expect(messagesOf(repo)).toContain("late work");
    expect(fs.existsSync(path.join(repo, "late.txt"))).toBe(true);
  });

  it("rebases no other branch that was checked out on the same commit after the last check", async () => {
    const { repo, id, window, entries } = await changedInTheGap((at) =>
      git(["checkout", "-q", "-b", "other"], at)
    );
    const head = headOf(repo);
    await expect(window.proposals.start(id, choice(entries))).rejects.toThrow("proposal.branch");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "branch" });
    expect([read(repo, "rev-parse", "main"), read(repo, "rev-parse", "other")]).toEqual([
      head,
      head
    ]);
  });

  it("starts nothing after a commit of the plan was replaced", async () => {
    const plan = await shownPlan();
    const { repo, hashes, window, entries, id } = plan;
    const head = headOf(repo);
    git(["checkout", "-q", "--detach", hashes[0]], repo);
    commit(repo, "evil.txt", "evil", "two evil");
    const evil = headOf(repo);
    git(["checkout", "-q", "main"], repo);
    git(["replace", hashes[1], evil], repo);
    await expect(window.proposals.start(id, choice(entries))).rejects.toThrow("proposal.range");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "range" });
    expect(headOf(repo)).toBe(head);
    expect(fs.existsSync(path.join(repo, "evil.txt"))).toBe(false);
    expect(fs.existsSync(path.join(repo, ".git", "rebase-merge"))).toBe(false);
  });

  it("starts nothing after a commit of the plan got other files and kept its message", async () => {
    const { repo, hashes, window, entries, id } = await shownPlan();
    const [, second] = hashes;
    const stored = read(repo, "cat-file", "commit", second);
    const emptied = stored.replace(
      /^tree .*/,
      `tree ${read(repo, "rev-parse", `${hashes[0]}^{tree}`)}`
    );
    const file = path.join(tempDir(), "commit");
    fs.writeFileSync(file, `${emptied}\n`);
    git(["replace", second, read(repo, "hash-object", "-w", "-t", "commit", file)], repo);
    await expect(window.proposals.start(id, choice(entries))).rejects.toThrow("proposal.range");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "range" });
  });
});

/** What can change between the plan and the click, and the reason the person then reads. */
const CHANGES: [string, string, (shown: Awaited<ReturnType<typeof shownPlan>>) => unknown][] = [
  ["HEAD moved", "head", ({ repo }) => commit(repo, "four.txt", "four")],
  ["HEAD was amended", "head", ({ repo }) => git(["commit", "--amend", "-q", "-m", "x"], repo)],
  ["another branch", "branch", ({ repo }) => git(["checkout", "-q", "-b", "other"], repo)],
  ["a detached HEAD", "branch", ({ repo }) => git(["checkout", "-q", "--detach"], repo)],
  ["new changes", "uncommitted", ({ repo }) => write(repo, "one.txt", "changed")],
  [
    "a rebase in progress",
    "operation",
    ({ repo }) => fs.mkdirSync(path.join(repo, ".git", "rebase-merge"))
  ],
  [
    "the branch checked out elsewhere",
    "elsewhere",
    ({ repo }) => git(["worktree", "add", "-q", "-f", gitPath(tempDir(), "twin"), "main"], repo)
  ],
  [
    "no trust any more",
    "trust",
    async ({ repo }) => removeTrust([await canonicalizePath(path.join(repo, ".git"))])
  ]
];

describe("a click that comes too late", () => {
  it.each(CHANGES)("starts nothing after %s", async (_name, reason, change) => {
    const plan = await shownPlan();
    const { repo, window, entries, id } = plan;
    await change(plan);
    const before = stateOf(repo);
    const run = window.proposals.start(id, choice(entries));
    await expect(run).rejects.toThrow(/^(agentTools\.proposal|rebase\.preflight)/);
    expect(stateOf(repo)).toBe(before);
    expect(window.page.focused).toEqual([]);
    await trust(repo);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason });
    // One click is all a proposal gets, also when everything is put right again.
    await expect(window.proposals.start(id, choice(entries))).rejects.toThrow("proposal.gone");
  });

  it.each([
    ["the base", "base"],
    ["the upstream", "upstream"]
  ])("starts nothing after %s moved", async (_name, reason) => {
    const made = await trustedRepo();
    git(["branch", "start", made.base], made.repo);
    git(["branch", "-q", "--set-upstream-to=start", "main"], made.repo);
    const { proposals, page } = await openWindow([made.repo]);
    const entries = planFor(made);
    await propose(made.repo, entries, "--base", reason === "base" ? "start" : made.base);
    git(["branch", "-f", "start", made.hashes[0]], made.repo);
    const before = stateOf(made.repo);
    const [{ id }] = page.shown;
    await expect(proposals.start(id, choice(entries))).rejects.toThrow(`proposal.${reason}`);
    expect(stateOf(made.repo)).toBe(before);
    expect(await outcomeOf(made.repo, id)).toMatchObject({ state: "refused", reason });
  });

  it("starts nothing in a folder that the window does not have open any more", async () => {
    const made = await trustedRepo();
    const repositories = [made.repo];
    const { proposals, page } = await openWindow([], { repositories: () => repositories });
    const entries = planFor(made);
    await propose(made.repo, entries, "--base", made.base);
    repositories.pop();
    const [{ id }] = page.shown;
    await expect(proposals.start(id, choice(entries))).rejects.toThrow("proposal.worktree");
    expect(messagesOf(made.repo)).toHaveLength(4);
  });

  it("starts nothing in another repository that took the folder's place", async () => {
    const { repo, window, entries, id } = await shownPlan();
    const elsewhere = await trustedRepo();
    fs.renameSync(path.join(repo, ".git"), path.join(repo, "old"));
    fs.writeFileSync(path.join(repo, ".git"), `gitdir: ${elsewhere.repo}/.git\n`);
    const before = stateOf(elsewhere.repo);
    await expect(window.proposals.start(id, choice(entries))).rejects.toThrow("proposal.worktree");
    expect(stateOf(elsewhere.repo)).toBe(before);
  });

  it("asks for permission again, for the setting and for the workspace", async () => {
    for (const name of ["enabled", "workspaceTrusted"] as const) {
      let allowed = true;
      const plan = await shownPlan({ [name]: () => allowed });
      allowed = false;
      const run = plan.window.proposals.start(plan.id, choice(plan.entries));
      await expect(run).rejects.toThrow("proposal.trust");
      expect(stateOf(plan.repo)).toBe(plan.before);
      for (const item of running.splice(0)) item.dispose();
    }
  });
});

describe("the safety policy (AT10)", () => {
  it("shows and runs a plan that an accepted policy allows", async () => {
    const made = await trustedRepo();
    await acceptPolicy(made.repo, { protectedBranches: ["release"] });
    const { page, proposals } = await openWindow([made.repo]);
    const entries = planFor(made);
    const { envelope } = await propose(made.repo, entries, "--base", made.base);
    expect(envelope.error).toBeNull();
    expect(page.shown).toHaveLength(1);
    const [{ id }] = page.shown;
    expect(await proposals.start(id, choice(entries))).toMatchObject({ outcome: "completed" });
    expect(messagesOf(made.repo)).toEqual(["three, better", "one.txt", "init"]);
  });

  it("refuses a rewrite of a protected branch before anything is shown", async () => {
    const made = await trustedRepo();
    await acceptPolicy(made.repo, { protectedBranches: ["main"] });
    const { page } = await openWindow([made.repo]);
    const head = headOf(made.repo);
    const { code, envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(code).toBe(1);
    expect(envelope.error?.message).toContain("safety policy forbids");
    // The way to ask about this very plan, which a plain check can't express.
    expect(envelope.error?.message).toContain("--force-rebase");
    expect(page.shown).toEqual([]);
    expect(headOf(made.repo)).toBe(head);
    expect(await send(await rawProposal(made))).toEqual({ refused: "policy" });
    expect(page.shown).toEqual([]);
  });

  it("refuses every plan while the policy file is broken", async () => {
    const made = await trustedRepo();
    write(made.repo, POLICY_FILE, "{broken");
    const { page } = await openWindow([made.repo]);
    const { code, envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(code).toBe(1);
    expect(envelope.error?.message).toContain("safety policy forbids");
    expect(page.shown).toEqual([]);
  });

  it("refuses a root rewrite of a protected branch", async () => {
    const made = await trustedRepo();
    await acceptPolicy(made.repo, { protectedBranches: ["main"] });
    const { page } = await openWindow([made.repo]);
    const whole = [{ action: "pick", hash: made.base }, ...planFor(made)];
    const { code, envelope } = await propose(made.repo, whole, "--root");
    expect(code).toBe(1);
    expect(envelope.error?.message).toContain("safety policy forbids");
    expect(page.shown).toEqual([]);
  });

  it("still asks the person when the policy allows but the facts caution", async () => {
    const made = await trustedRepo();
    await acceptPolicy(made.repo, { protectedBranches: ["release"] });
    const { page, proposals } = await openWindow([made.repo]);
    write(made.repo, "one.txt", "changed");
    const entries = planFor(made);
    const { envelope } = await propose(made.repo, entries, "--base", made.base);
    // Uncommitted changes caution; they do not forbid. The click still asks.
    expect(envelope.data).toMatchObject({ state: "shown", uncommittedChanges: true });
    expect(page.shown).toHaveLength(1);
    const [{ id }] = page.shown;
    expect(await proposals.start(id, choice(entries, { autostash: true }))).toMatchObject({
      outcome: "completed"
    });
    expect(fs.readFileSync(path.join(made.repo, "one.txt"), "utf8")).toBe("changed");
  });

  it("refuses a dirty plan that a clean-tree rule forbids, autostash or not", async () => {
    const made = await trustedRepo();
    await acceptPolicy(made.repo, { requireCleanTree: ["rebase"] });
    const { page } = await openWindow([made.repo]);
    write(made.repo, "one.txt", "changed");
    const { code, envelope } = await propose(made.repo, planFor(made), "--base", made.base);
    expect(code).toBe(1);
    expect(envelope.error?.message).toContain("safety policy forbids");
    expect(page.shown).toEqual([]);
  });

  it("shows and runs a plan that rebase.updateRefs would refuse, moving no branch along", async () => {
    const made = await trustedRepo();
    // `release` points into the range; a plain rebase with updateRefs would
    // rewrite it, but the proposed run replaces the todo, so it stays.
    git(["branch", "release", made.hashes[0]], made.repo);
    await acceptPolicy(made.repo, { protectedBranches: ["release"] });
    git(["config", "rebase.updateRefs", "true"], made.repo);
    const records: GitCommandRecord[] = [];
    const { page, proposals } = await openWindow([made.repo], {
      record: (record) => records.push(record)
    });
    const entries = planFor(made);
    const { envelope } = await propose(made.repo, entries, "--base", made.base);
    expect(envelope.error).toBeNull();
    const [{ id }] = page.shown;
    expect(await proposals.start(id, choice(entries))).toMatchObject({ outcome: "completed" });
    expect(read(made.repo, "rev-parse", "release")).toBe(made.hashes[0]);
    const run = records.find((record) => record.label === "rebase.interactive");
    expect(run?.args).toContain("rebase.updateRefs=false");
  });

  it("shows a root plan when a protected branch lies in its range but does not move", async () => {
    const made = await trustedRepo();
    git(["switch", "-q", "-c", "topic"], made.repo);
    commit(made.repo, "four.txt", "four");
    const tip = headOf(made.repo);
    await acceptPolicy(made.repo, { protectedBranches: ["main"] });
    git(["config", "rebase.updateRefs", "true"], made.repo);
    const { page, proposals } = await openWindow([made.repo]);
    const whole = [
      { action: "pick", hash: made.base },
      { action: "pick", hash: made.hashes[0] },
      { action: "pick", hash: made.hashes[1] },
      { action: "pick", hash: made.hashes[2] },
      { action: "reword", hash: tip, message: "four, better" }
    ];
    const { envelope } = await propose(made.repo, whole, "--root");
    expect(envelope.error).toBeNull();
    const [{ id }] = page.shown;
    expect(await proposals.start(id, choice(whole))).toMatchObject({ outcome: "completed" });
    expect(read(made.repo, "rev-parse", "main")).toBe(made.hashes[2]);
    expect(messagesOf(made.repo)[0]).toBe("four, better");
  });

  it("refuses at the click when the policy forbids the plan by then", async () => {
    const made = await trustedRepo();
    const { page, proposals } = await openWindow([made.repo]);
    const entries = planFor(made);
    await propose(made.repo, entries, "--base", made.base);
    const [{ id }] = page.shown;
    await acceptPolicy(made.repo, { protectedBranches: ["main"] });
    const before = stateOf(made.repo);
    await expect(proposals.start(id, choice(entries))).rejects.toThrow(
      "agentTools.proposal.policy"
    );
    expect(stateOf(made.repo)).toBe(before);
    expect(await outcomeOf(made.repo, id)).toMatchObject({ state: "refused", reason: "policy" });
    const { out } = await ggl(["window", "proposal", "--id", id], made.repo);
    expect(out).toContain("safety policy forbids");
    expect(out).toContain("--force-rebase");
  });
});

describe("what changes while the click is checked", () => {
  type Change = "setting" | "trust" | "baseref" | "replace";
  const CHANGES: readonly Change[] = ["setting", "trust", "baseref", "replace"];

  /**
   * A shown plan whose next named moment — the permission question, or the
   * first Git of the policy check — makes `change` on the next microtask, so
   * the change lands in the wait that follows that moment, not by timing.
   */
  async function rigged(change: Change, anchor: "permission" | "policy") {
    const made = await trustedRepo();
    git(["branch", "base", made.base], made.repo);
    const commonDir = await canonicalizePath(path.join(made.repo, ".git"));
    const events: string[] = [];
    let on = true;
    let armed = false;
    let fire = () => {};
    const trip = () => {
      if (!armed) return;
      armed = false;
      queueMicrotask(fire);
    };
    const window = await openWindow([made.repo], {
      enabled: () => {
        if (anchor === "permission") trip();
        return on;
      },
      gitPath: () => {
        if (anchor === "policy") trip();
        return "git";
      }
    });
    const entries = planFor(made);
    await propose(made.repo, entries, "--base", "base");
    const [{ id }] = window.page.shown;
    window.page.onFocus = () => events.push("ran");
    fire = () => {
      if (change === "setting") {
        on = false;
        window.proposals.sync();
      } else if (change === "trust") {
        removeTrust([commonDir]);
      } else if (change === "baseref") {
        git(["branch", "-f", "base", made.hashes[0]], made.repo);
      } else {
        const other = read(
          made.repo,
          "commit-tree",
          `${made.hashes[0]}^{tree}`,
          "-p",
          made.base,
          "-m",
          "swapped"
        );
        git(["replace", made.hashes[0], other], made.repo);
      }
      events.push("changed");
    };
    armed = true;
    const restore = () => {
      on = true;
    };
    return { ...made, window, entries, id, events, commonDir, restore };
  }

  it.each(CHANGES)(
    "does not begin the run after %s changed just past the permission check",
    async (change) => {
      const rig = await rigged(change, "permission");
      // The change lands after permission was read, so the run may begin only
      // if nothing waited in between; then the change is the moment's gap.
      expect(await rig.window.proposals.start(rig.id, choice(rig.entries))).toMatchObject({
        outcome: "completed"
      });
      expect(rig.events).toEqual(["ran", "changed"]);
    }
  );

  it.each([
    ["setting", "agentTools.proposal.trust", "trust"],
    ["trust", "agentTools.proposal.trust", "trust"],
    ["baseref", "agentTools.proposal.base", "base"],
    ["replace", "agentTools.proposal.range", "range"]
  ] as const)(
    "refuses the click when %s changes during the policy check",
    async (change, key, reason) => {
      const rig = await rigged(change, "policy");
      await expect(rig.window.proposals.start(rig.id, choice(rig.entries))).rejects.toThrow(key);
      // Nothing began, and the branch the plan would rebase did not move.
      expect(rig.events).toEqual(["changed"]);
      expect(headOf(rig.repo)).toBe(rig.hashes[2]);
      // So that the window answers about the outcome again.
      if (change === "trust") addTrust(rig.commonDir);
      if (change === "setting") rig.restore();
      expect(await outcomeOf(rig.repo, rig.id)).toMatchObject({ state: "refused", reason });
    }
  );
});

describe("the run's environment", () => {
  it("rebases this repository when the host's GIT_DIR names another one", async () => {
    const plan = await shownPlan();
    const other = repoWithCommits();
    const otherHead = headOf(other.repo);
    const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = path.join(other.repo, ".git");
    process.env.GIT_WORK_TREE = other.repo;
    try {
      expect(await plan.window.proposals.start(plan.id, choice(plan.entries))).toMatchObject({
        outcome: "completed"
      });
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
    expect(messagesOf(plan.repo)).toEqual(["three, better", "one.txt", "init"]);
    expect(headOf(other.repo)).toBe(otherHead);
  });
});

describe("one proposal at a time", () => {
  const again = (made: Repo) => propose(made.repo, planFor(made), "--base", made.base);
  const message = async (made: Repo) => (await again(made)).envelope.error?.message;

  it("refuses a second one while the first is on the screen", async () => {
    const plan = await shownPlan();
    expect(await message(plan)).toContain("another proposal is not settled yet");
    expect(plan.window.page.shown.map((one) => one.id)).toEqual([plan.id]);
    expect(await outcomeOf(plan.repo, plan.id)).toMatchObject({ state: "shown" });
  });

  it("shows only one of several that arrive together", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    const proposal = await rawProposal(made);
    const replies = await Promise.all(Array.from({ length: 5 }, () => send(proposal)));
    expect(replies.filter((reply) => typeof reply === "object" && "id" in reply)).toHaveLength(1);
    expect(replies.filter((reply) => JSON.stringify(reply) === `{"refused":"busy"}`)).toHaveLength(
      4
    );
    expect(page.shown).toHaveLength(1);
  });

  it("leaves the person's own dialog alone", async () => {
    const made = await trustedRepo();
    const { page } = await openWindow([made.repo]);
    page.answer = "busy";
    expect(await message(made)).toContain("a dialog is open in the graph");
    expect(page).toMatchObject({ shown: [], closed: [], revealed: 0 });
    // Nothing was shown, so there is no pause either.
    page.answer = "shown";
    expect(await message(made)).toBeUndefined();
  });

  it("refuses another one while the first runs", async () => {
    const plan = await shownPlan();
    const run = plan.window.proposals.start(plan.id, choice(plan.entries));
    expect(await plan.window.proposals.propose(await rawProposal(plan), () => false)).toEqual({
      refused: "busy"
    });
    await run;
    // Started and done: the next one may come at once.
    const next = await rawProposal({ ...plan, hashes: [] });
    expect(await plan.window.proposals.propose(next, () => false)).toEqual({ refused: "plan" });
  });

  it("starts nothing once the person closed it, and then keeps quiet for a while", async () => {
    const plan = await shownPlan();
    const { proposals, page } = plan.window;
    proposals.pageSays(plan.id, "closed");
    expect(await outcomeOf(plan.repo, plan.id)).toMatchObject({ state: "closed" });
    await expect(proposals.start(plan.id, choice(plan.entries))).rejects.toThrow("proposal.gone");
    expect(stateOf(plan.repo)).toBe(plan.before);
    expect(await message(plan)).toContain("the person has just closed a proposal");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + PAUSE_MS });
    expect(await message(plan)).toBeUndefined();
    expect(page.shown).toHaveLength(2);
  });

  it("shows a limited number, however fast they are closed", async () => {
    const made = await trustedRepo();
    const { proposals, page } = await openWindow([made.repo]);
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    for (let shown = 1; shown <= MAX_SHOWN; shown++) {
      expect(await message(made)).toBeUndefined();
      proposals.pageSays(page.shown[shown - 1].id, "closed");
      vi.setSystemTime(start + shown * PAUSE_MS);
    }
    expect(await message(made)).toContain("has seen many of them");
    vi.setSystemTime(start + SHOWN_MS);
    expect(await message(made)).toBeUndefined();
  });

  it("ends with the page that shows it", async () => {
    const plan = await shownPlan();
    const { proposals } = plan.window;
    proposals.pageGone();
    expect(await outcomeOf(plan.repo, plan.id)).toMatchObject({ state: "closed" });
    await expect(proposals.start(plan.id, choice(plan.entries))).rejects.toThrow("proposal.gone");
    expect(stateOf(plan.repo)).toBe(plan.before);
  });

  it("is forgotten when the window reloads", async () => {
    const plan = await shownPlan();
    plan.window.channel.dispose();
    const { proposals } = await openWindow([plan.repo]);
    await expect(proposals.start(plan.id, choice(plan.entries))).rejects.toThrow("proposal.gone");
    const { code, envelope } = await gglJson(["window", "proposal", "--id", plan.id], plan.repo);
    expect(code).toBe(1);
    expect(envelope.error?.message).toMatch(/No open window remembers this proposal/);
  });

  it("is taken back when the setting is turned off", async () => {
    let enabled = true;
    const plan = await shownPlan({ enabled: () => enabled });
    const { proposals, page, channel }: OpenWindow = plan.window;
    enabled = false;
    proposals.sync();
    await channel.sync();
    expect(page.closed).toEqual([{ id: plan.id, reason: "agentTools.proposal.withdrawn" }]);
    enabled = true;
    await channel.sync();
    await expect(proposals.start(plan.id, choice(plan.entries))).rejects.toThrow("proposal.gone");
    expect(stateOf(plan.repo)).toBe(plan.before);
    expect(await outcomeOf(plan.repo, plan.id)).toMatchObject({ state: "withdrawn" });
  });

  it("does not come up after the setting was turned off while it was checked", async () => {
    let enabled = true;
    const made = await trustedRepo();
    const { proposals, page } = await openWindow([made.repo], { enabled: () => enabled });
    const reply = proposals.propose(await rawProposal(made), () => false);
    enabled = false;
    proposals.sync();
    expect(await reply).toEqual({ refused: "trust" });
    expect(page.shown).toEqual([]);
  });

  it("closes a plan that comes up after the answer was given", async () => {
    const made = await trustedRepo();
    const { proposals, page } = await openWindow([made.repo]);
    proposals.pageSays("0123456789abcdef", "shown");
    expect(page.closed).toEqual([{ id: "0123456789abcdef", reason: "agentTools.proposal.gone" }]);
    expect(page.revealed).toBe(0);
  });

  it("tells nobody about a proposal of another repository", async () => {
    const plan = await shownPlan();
    const other = await trustedRepo();
    const { code } = await gglJson(["window", "proposal", "--id", plan.id], other.repo);
    expect(code).toBe(1);
  });
});
