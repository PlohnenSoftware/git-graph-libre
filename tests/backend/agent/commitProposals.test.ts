// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendCommitProposal } from "@/agent/channel/client";
import { channelDir, parseRequest, readRegistrations } from "@/agent/channel/protocol";
import type { CommitProposalData } from "@/agent/commands/proposeCommit";
import type { OutcomeData } from "@/agent/commands/window";
import {
  buildPatch,
  type CommitFile,
  type CommitProposal,
  parseCommitFiles,
  parseCommitMessage,
  parseProposalFiles
} from "@/agent/proposal";
import { checkCommitPatch } from "@/backend/actions/commitProposal";
import { canonicalizePath } from "@/backend/utils/git";
import { createWindowChannel } from "@/extension/agentTools/channelServer";
import { createProposals, type ProposalDeps } from "@/extension/agentTools/proposals";
import type { ProposedCommit } from "@/types";

import { git } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

/**
 * A proposed commit from `ggl` to real Git: through the channel, the desk
 * of the window and the person's click. Only the page is a stand-in; the
 * real dialog is tested in `tests/webview/proposalDialog.test.ts`.
 */

vi.mock("@/l10n", () => ({ t: (key: string) => key }));

isolate();

const running: { dispose: () => void }[] = [];

beforeEach(() => {
  vi.stubEnv("GGL_CONFIG_DIR", tempDir("g-"));
});

afterEach(() => {
  for (const item of running.splice(0)) item.dispose();
  vi.useRealTimers();
});

function read(repo: string, ...args: string[]): string {
  return cp.execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
}

function readBytes(repo: string, ...args: string[]): Buffer {
  return cp.execFileSync("git", args, { cwd: repo, stdio: "pipe" });
}

const headOf = (repo: string) => read(repo, "rev-parse", "HEAD");
const blobOf = (repo: string, file: string) =>
  readBytes(repo, "show", `HEAD:${file}`).toString("utf8");
const diskOf = (repo: string, file: string) => fs.readFileSync(path.join(repo, file));

/** HEAD, the refs, the index entries and the status: what a commit would move. */
function stateOf(repo: string): string {
  return [
    read(repo, "for-each-ref"),
    read(repo, "ls-files", "--stage"),
    read(repo, "status", "--porcelain")
  ].join("\n");
}

const LINES = "one\ntwo\nthree\nfour\nfive\n";

function repoWithFile(): { repo: string; head: string } {
  const repo = newRepo();
  commit(repo, "a.txt", LINES, "a");
  return { repo, head: headOf(repo) };
}

async function trustedRepo() {
  const made = repoWithFile();
  await trust(made.repo);
  return made;
}

/** Changes "two" to "TWO" in a.txt, as exact hunks against HEAD. */
const changeTwo = [
  {
    oldPath: "a.txt",
    newPath: "a.txt",
    hunks: [
      {
        header: "@@ -1,3 +1,3 @@",
        lines: [" one", "-two", "+TWO", " three"]
      }
    ]
  }
];

type Page = {
  shown: ProposedCommit[];
  closed: { id: string; reason: string }[];
  focused: string[];
  revealed: number;
  answer: "shown" | "busy" | "nothing" | "startup screen";
};

async function openWindow(repositories: string[], deps: Partial<ProposalDeps> = {}) {
  const page: Page = { shown: [], closed: [], focused: [], revealed: 0, answer: "shown" };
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
  const proposals = createProposals({
    ...shared,
    gitPath: () => "git",
    view: {
      show: () => false,
      showCommit(proposal) {
        const { answer } = page;
        if (answer === "startup screen") return false;
        if (answer === "nothing") return true;
        if (answer === "shown") page.shown.push(proposal);
        setImmediate(() => proposals.pageSaysCommit(proposal.id, answer));
        return true;
      },
      reveal: () => {
        page.revealed++;
      },
      close: () => undefined,
      closeCommit: (id, reason) => {
        page.closed.push({ id, reason });
      },
      focusRepository: (repo) => {
        page.focused.push(repo);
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

function propose(repo: string, message: string, files: unknown) {
  return gglJson(["propose-commit", "--message", message, "--files", JSON.stringify(files)], repo);
}

async function shownCommit(deps: Partial<ProposalDeps> = {}) {
  const made = await trustedRepo();
  const window = await openWindow([made.repo], deps);
  write(made.repo, "a.txt", LINES.replace("two", "TWO"));
  const { envelope } = await propose(made.repo, "Shout two", changeTwo);
  expect(envelope.error).toBeNull();
  const { proposal: id } = envelope.data as CommitProposalData;
  return { ...made, window, id, before: stateOf(made.repo) };
}

async function outcomeOf(repo: string, id: string): Promise<OutcomeData> {
  const { envelope } = await gglJson(["window", "proposal", "--id", id], repo);
  expect(envelope.error).toBeNull();
  return envelope.data as OutcomeData;
}

/** What `ggl` would send, so that a test can change it on the way. */
async function rawProposal(repo: string, head: string): Promise<CommitProposal> {
  const oid = read(repo, "rev-parse", "HEAD:a.txt");
  return {
    commonDir: await canonicalizePath(path.join(repo, ".git")),
    worktree: await canonicalizePath(repo),
    head,
    branch: "refs/heads/main",
    message: "Shout two",
    files: [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        oldMode: "100644",
        newMode: "100644",
        baseOid: oid,
        baseMode: "100644",
        hunks: changeTwo[0].hunks
      }
    ]
  };
}

async function sendRaw(proposal: CommitProposal) {
  const [window] = readRegistrations(channelDir());
  return sendCommitProposal(window.id, { request: "propose-commit", ...proposal });
}

describe("the strict parsers", () => {
  it("refuses fields, paths, modes and hunks that are not the plan's", () => {
    const good = changeTwo[0];
    const cases: [string, unknown][] = [
      ["unknown field", [{ ...good, command: "calc" }]],
      ["parent path", [{ ...good, oldPath: "../a.txt" }]],
      ["absolute path", [{ ...good, newPath: "/a.txt" }]],
      ["git folder", [{ ...good, newPath: ".git/config" }]],
      ["both paths null", [{ oldPath: null, newPath: null, hunks: [] }]],
      ["bad mode", [{ ...good, newMode: "100664" }]],
      ["submodule mode", [{ ...good, newMode: "160000" }]],
      ["base from the agent", [{ ...good, baseOid: "a".repeat(40) }]],
      ["no files", []],
      [
        "count mismatch",
        [{ ...good, hunks: [{ header: "@@ -1,9 +1,9 @@", lines: good.hunks[0].lines }] }]
      ],
      [
        "context only",
        [{ ...good, hunks: [{ header: "@@ -1,2 +1,2 @@", lines: [" one", " two"] }] }]
      ],
      [
        "line without a sign",
        [{ ...good, hunks: [{ header: "@@ -1,1 +1,1 @@", lines: ["one"] }] }]
      ],
      ["duplicate path", [good, good]],
      [
        "exec in a header",
        [{ ...good, hunks: [{ header: "exec calc", lines: good.hunks[0].lines }] }]
      ]
    ];
    for (const [name, files] of cases) {
      expect(parseCommitFiles(files), name).toEqual(expect.any(String));
    }
    expect(parseCommitFiles(changeTwo)).not.toEqual(expect.any(String));
  });

  it("settles the channel form only with its HEAD entries", async () => {
    const { repo } = await trustedRepo();
    const proposal = await rawProposal(repo, headOf(repo));
    expect(parseProposalFiles(proposal.files)).toEqual(proposal.files);
    const { baseOid: _dropped, ...withoutBase } = proposal.files[0];
    expect(parseProposalFiles([withoutBase])).toEqual(expect.any(String));
    expect(parseProposalFiles([{ ...proposal.files[0], baseMode: "100755" }])).toEqual(
      expect.any(String)
    );
    expect(parseCommitMessage("")).toBeNull();
    expect(parseCommitMessage("text\0here")).toBeNull();
    expect(parseCommitMessage("a\r\nb")).toBe("a\nb");
  });

  it("builds one patch with new, deleted, renamed and mode headers", () => {
    const file = (more: Partial<CommitFile>): CommitFile => ({
      oldPath: "a.txt",
      newPath: "a.txt",
      oldMode: "100644",
      newMode: "100644",
      baseOid: "a".repeat(40),
      baseMode: "100644",
      hunks: [],
      ...more
    });
    const patch = buildPatch([
      file({
        oldPath: null,
        oldMode: null,
        baseOid: null,
        baseMode: null,
        newPath: "n.txt",
        hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+new"] }]
      }),
      file({
        newPath: null,
        newMode: null,
        hunks: [{ header: "@@ -1,1 +0,0 @@", lines: ["-one"] }]
      }),
      file({ newPath: "b.txt" }),
      file({ oldPath: "c.txt", newPath: "c.txt", newMode: "100755" })
    ]);
    expect(patch).toContain("new file mode 100644");
    expect(patch).toContain("deleted file mode 100644");
    expect(patch).toContain("rename from a.txt\nrename to b.txt");
    expect(patch).toContain("old mode 100644\nnew mode 100755");
    expect(patch).toContain("--- /dev/null");
    expect(patch).toContain("+++ /dev/null");
  });

  it("accepts only the channel requests it knows for a commit", async () => {
    const { repo } = await trustedRepo();
    const proposal = await rawProposal(repo, headOf(repo));
    const request = { request: "propose-commit", ...proposal };
    expect(parseRequest(JSON.stringify(request))).toEqual(request);
    for (const extra of [{ command: "calc" }, { env: {} }, { head: "main" }, { message: "" }]) {
      expect(parseRequest(JSON.stringify({ ...request, ...extra }))).toBeNull();
    }
  });
});

describe("from ggl to the click", () => {
  it("shows the commit and changes nothing until the click", async () => {
    const { repo, head, window, id } = await shownCommit();
    expect(window.page.shown).toHaveLength(1);
    expect(window.page.shown[0]).toMatchObject({ id, head, message: "Shout two" });
    expect(window.page.shown[0].files[0].hunks[0].lines).toContain("+TWO");
    expect(headOf(repo)).toBe(head);
    expect(await outcomeOf(repo, id)).toEqual({
      proposal: id,
      state: "shown",
      reason: null,
      edited: false,
      commit: null
    });
  });

  it("commits exactly the shown hunks and message", async () => {
    const { repo, head, window, id } = await shownCommit();
    const result = await window.proposals.startCommit(id, {
      message: "Shout two",
      edited: false
    });
    expect(result.commit).toBe(headOf(repo));
    expect(read(repo, "rev-parse", "HEAD^")).toBe(head);
    expect(blobOf(repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
    expect(read(repo, "log", "-1", "--format=%B")).toBe("Shout two");
    expect(await outcomeOf(repo, id)).toEqual({
      proposal: id,
      state: "completed",
      reason: null,
      edited: false,
      commit: result.commit
    });
    // The number starts nothing a second time.
    await expect(
      window.proposals.startCommit(id, { message: "Again", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.gone");
  });

  it("keeps staged and unstaged work byte-identical, and commits one hunk of two", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    commit(repo, "b.txt", "bee\n", "b");
    commit(repo, "c.txt", "see\n", "c");
    const head = headOf(repo);
    // Staged work in b, unstaged work in c, and two hunks in a on disk.
    write(repo, "b.txt", "bee staged\n");
    git(["add", "--", "b.txt"], repo);
    write(repo, "c.txt", "see unstaged\n");
    write(repo, "a.txt", "ONE\ntwo\nthree\nfour\nFIVE\n");
    const stagedBefore = read(repo, "ls-files", "--stage");
    const bDisk = diskOf(repo, "b.txt");
    const cDisk = diskOf(repo, "c.txt");
    const aDisk = diskOf(repo, "a.txt");
    const window = await openWindow([repo]);
    const firstHunkOnly = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [{ header: "@@ -1,2 +1,2 @@", lines: ["-one", "+ONE", " two"] }]
      }
    ];
    const { envelope } = await propose(repo, "Shout one", firstHunkOnly);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Shout one", edited: false });
    expect(read(repo, "rev-parse", "HEAD^")).toBe(head);
    expect(blobOf(repo, "a.txt")).toBe("ONE\ntwo\nthree\nfour\nfive\n");
    expect(blobOf(repo, "b.txt")).toBe("bee\n");
    // The staged blob of b and every file on disk are untouched.
    expect(read(repo, "ls-files", "--stage")).toContain(
      stagedBefore.split("\n").find((line) => line.endsWith("\tb.txt")) as string
    );
    expect(diskOf(repo, "b.txt").equals(bDisk)).toBe(true);
    expect(diskOf(repo, "c.txt").equals(cDisk)).toBe(true);
    expect(diskOf(repo, "a.txt").equals(aDisk)).toBe(true);
    // The second hunk is still unstaged work, and b is still staged.
    expect(read(repo, "diff", "--", "a.txt")).toContain("+FIVE");
    expect(read(repo, "diff", "--cached", "--", "b.txt")).toContain("+bee staged");
    expect(read(repo, "diff", "--cached", "--", "a.txt")).toBe("");
  });

  it("creates, deletes, renames and chmods through the same click", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    commit(repo, "gone.txt", "gone\n", "gone");
    commit(repo, "old.txt", "old\n", "old");
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: null,
        newPath: "new.txt",
        hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+fresh"] }]
      },
      {
        oldPath: "gone.txt",
        newPath: null,
        hunks: [{ header: "@@ -1,1 +0,0 @@", lines: ["-gone"] }]
      },
      { oldPath: "old.txt", newPath: "renamed.txt", hunks: [] },
      { oldPath: "a.txt", newPath: "a.txt", newMode: "100755", hunks: [] }
    ];
    const { envelope } = await propose(repo, "Reshape", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Reshape", edited: false });
    expect(blobOf(repo, "new.txt")).toBe("fresh\n");
    expect(blobOf(repo, "renamed.txt")).toBe("old\n");
    const tree = read(repo, "ls-tree", "-r", "HEAD");
    expect(tree).not.toContain("gone.txt");
    expect(tree).not.toContain("old.txt");
    expect(tree).toMatch(/^100755 blob [0-9a-f]+\ta\.txt$/m);
    expect(fs.existsSync(path.join(repo, "new.txt"))).toBe(false);
  });

  it("makes the first commit of a repository with no commit yet", async () => {
    const repo = tempDir("ggl-first-");
    git(["init", "-b", "main"], repo);
    git(["config", "user.email", "t@t.com"], repo);
    git(["config", "user.name", "T"], repo);
    git(["config", "commit.gpgsign", "false"], repo);
    await trust(repo);
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: null,
        newPath: "first.txt",
        hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+first"] }]
      }
    ];
    const { envelope } = await propose(repo, "First", files);
    expect(envelope.error).toBeNull();
    const data = envelope.data as CommitProposalData;
    expect(data.head).toBeNull();
    const result = await window.proposals.startCommit(data.proposal, {
      message: "First",
      edited: false
    });
    expect(blobOf(repo, "first.txt")).toBe("first\n");
    expect(result.commit).toBe(headOf(repo));
  });

  it("stores an edited message verbatim, shell text and comment lines included", async () => {
    const { repo, window, id } = await shownCommit();
    const message = "Subject $(touch pwned) `x`\n\n# not a comment to strip\nbody; rm -rf /";
    await window.proposals.startCommit(id, { message, edited: true });
    expect(read(repo, "log", "-1", "--format=%B")).toBe(message);
    expect(fs.existsSync(path.join(repo, "pwned"))).toBe(false);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "completed", edited: true });
  });

  it("runs the person's hooks, and a refusing hook commits nothing", async () => {
    const { repo, head, window, id } = await shownCommit();
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    fs.writeFileSync(hook, "#!/bin/sh\necho ran > hook-ran.txt\n", { mode: 0o755 });
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(fs.readFileSync(path.join(repo, "hook-ran.txt"), "utf8")).toContain("ran");
    expect(headOf(repo)).not.toBe(head);

    const again = await shownCommit();
    const refusing = path.join(again.repo, ".git", "hooks", "commit-msg");
    fs.writeFileSync(refusing, "#!/bin/sh\necho no-commit-here >&2\nexit 1\n", { mode: 0o755 });
    await expect(
      again.window.proposals.startCommit(again.id, { message: "Shout two", edited: false })
    ).rejects.toThrow(/no-commit-here/);
    expect(headOf(again.repo)).toBe(again.head);
    expect(await outcomeOf(again.repo, again.id)).toMatchObject({ state: "failed" });
  });
});

describe("refusals", () => {
  it("refuses hunks that do not apply, at ggl and again in the window", async () => {
    const { repo, head } = await trustedRepo();
    const window = await openWindow([repo]);
    const wrong = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [{ header: "@@ -1,3 +1,3 @@", lines: [" one", "-nope", "+NOPE", " three"] }]
      }
    ];
    const { envelope } = await propose(repo, "Wrong", wrong);
    expect(envelope).toMatchObject({ ok: false, error: { code: "bad_input" } });
    expect(window.page.shown).toHaveLength(0);
    const raw = await rawProposal(repo, head);
    raw.files[0].hunks = wrong[0].hunks;
    expect(await sendRaw(raw)).toEqual({ refused: "plan" });
    expect(headOf(repo)).toBe(head);
  });

  it("refuses a moved HEAD and another branch at the click", async () => {
    const moved = await shownCommit();
    commit(moved.repo, "other.txt", "other\n", "other");
    const afterMove = headOf(moved.repo);
    await expect(
      moved.window.proposals.startCommit(moved.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.head");
    expect(headOf(moved.repo)).toBe(afterMove);
    expect(await outcomeOf(moved.repo, moved.id)).toMatchObject({
      state: "refused",
      reason: "head"
    });

    const switched = await shownCommit();
    git(["checkout", "-b", "side"], switched.repo);
    await expect(
      switched.window.proposals.startCommit(switched.id, {
        message: "Shout two",
        edited: false
      })
    ).rejects.toThrow("agentTools.commitProposal.branch");
    expect(await outcomeOf(switched.repo, switched.id)).toMatchObject({
      state: "refused",
      reason: "branch"
    });
  });

  it("refuses during a running operation, before and after showing", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    git(["checkout", "-b", "side"], repo);
    commit(repo, "a.txt", LINES.replace("two", "side"), "side");
    git(["checkout", "main"], repo);
    commit(repo, "a.txt", LINES.replace("two", "TWO"), "main two");
    try {
      git(["cherry-pick", "side"], repo);
    } catch {
      // The conflict is the point: the cherry-pick is stopped.
    }
    expect(fs.existsSync(path.join(repo, ".git", "CHERRY_PICK_HEAD"))).toBe(true);
    await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope).toMatchObject({ ok: false });
    git(["cherry-pick", "--abort"], repo);

    const shown = await shownCommit();
    fs.writeFileSync(path.join(shown.repo, ".git", "MERGE_HEAD"), `${shown.head}\n`);
    await expect(
      shown.window.proposals.startCommit(shown.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("rebase.preflightInProgress");
    expect(headOf(shown.repo)).toBe(shown.head);
  });

  it("takes one proposal at a time and starts nothing for a closed one", async () => {
    const { repo, window, id } = await shownCommit();
    const second = await propose(repo, "Again", changeTwo);
    expect(second.envelope).toMatchObject({ ok: false });
    expect(second.envelope.error?.message).toContain("dialog is open");
    window.proposals.pageSaysCommit(id, "closed");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "closed" });
    await expect(
      window.proposals.startCommit(id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.gone");
    // Straight after a close, the desk pauses instead of showing another.
    const paused = await propose(repo, "Again", changeTwo);
    expect(paused.envelope.ok).toBe(false);
  });

  it("refuses an empty edited message at the click", async () => {
    const { repo, head, window, id } = await shownCommit();
    await expect(
      window.proposals.startCommit(id, { message: "  \n", edited: true })
    ).rejects.toThrow("agentTools.commitProposal.message");
    expect(headOf(repo)).toBe(head);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "message" });
  });

  it("obeys the safety policy on arrival and again at the click", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    write(
      repo,
      ".ggl-policy.json",
      JSON.stringify({
        version: 1,
        protectedBranches: ["main"],
        forbidOnProtected: ["commit"]
      })
    );
    await openWindow([repo]);
    const refused = await propose(repo, "Shout two", changeTwo);
    expect(refused.envelope).toMatchObject({ ok: false });
    expect(refused.envelope.error?.message).toContain("safety policy forbids");

    const shown = await shownCommit();
    write(
      shown.repo,
      ".ggl-policy.json",
      JSON.stringify({
        version: 1,
        protectedBranches: ["main"],
        forbidOnProtected: ["commit"]
      })
    );
    await expect(
      shown.window.proposals.startCommit(shown.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.policy");
    expect(headOf(shown.repo)).toBe(shown.head);
    expect(await outcomeOf(shown.repo, shown.id)).toMatchObject({
      state: "refused",
      reason: "policy"
    });
  });

  it("refuses when the policy file is broken, never allows", async () => {
    const { repo, window, id } = await shownCommit();
    write(repo, ".ggl-policy.json", "{ not json");
    await expect(
      window.proposals.startCommit(id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.policy");
  });

  it("sends nothing when no window has the worktree open", async () => {
    const { repo } = await trustedRepo();
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope).toMatchObject({ ok: false, error: { code: "failed" } });
    expect(envelope.error?.message).toContain("Nothing was sent");
  });

  it("checks a patch on a scratch index without moving HEAD or the real index", async () => {
    const { repo, head } = await trustedRepo();
    const proposal = await rawProposal(repo, head);
    const before = stateOf(repo);
    await checkCommitPatch({ repo, binary: "git", head, files: proposal.files });
    expect(stateOf(repo)).toBe(before);
    const wrong = structuredClone(proposal.files);
    wrong[0].hunks = [{ header: "@@ -1,3 +1,3 @@", lines: [" one", "-nope", "+NOPE", " three"] }];
    await expect(checkCommitPatch({ repo, binary: "git", head, files: wrong })).rejects.toThrow();
    expect(stateOf(repo)).toBe(before);
  });
});

describe("line endings and filters", () => {
  it("commits LF hunks to an LF blob while the file on disk stays CRLF", async () => {
    const repo = newRepo();
    commit(repo, ".gitattributes", "*.txt text eol=crlf\n", "attrs");
    commit(repo, "a.txt", LINES, "a");
    await trust(repo);
    const crlf = Buffer.from(LINES.replace("two", "TWO").replaceAll("\n", "\r\n"));
    fs.writeFileSync(path.join(repo, "a.txt"), crlf);
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    const blob = readBytes(repo, "show", "HEAD:a.txt");
    expect(blob.includes("\r")).toBe(false);
    expect(blob.toString("utf8")).toBe(LINES.replace("two", "TWO"));
    expect(diskOf(repo, "a.txt").equals(crlf)).toBe(true);
  });

  it("commits hunks in blob form under a clean filter, work tree untouched", async () => {
    const repo = newRepo();
    const script = path.join(repo, "upper.cjs");
    fs.writeFileSync(
      script,
      "process.stdin.on('data', (c) => process.stdout.write(c.toString().toUpperCase()));\n"
    );
    const command = `node ${script.replaceAll("\\", "/")}`;
    git(["config", "filter.upper.clean", command], repo);
    commit(repo, ".gitattributes", "*.txt filter=upper\n", "attrs");
    write(repo, "a.txt", "hello\n");
    git(["add", "--", "a.txt"], repo);
    git(["commit", "-m", "a"], repo);
    expect(blobOf(repo, "a.txt")).toBe("HELLO\n");
    await trust(repo);
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [{ header: "@@ -1,1 +1,1 @@", lines: ["-HELLO", "+HELLO WORLD"] }]
      }
    ];
    const { envelope } = await propose(repo, "Greet", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Greet", edited: false });
    expect(blobOf(repo, "a.txt")).toBe("HELLO WORLD\n");
    expect(diskOf(repo, "a.txt").toString("utf8")).toBe("hello\n");
    fs.rmSync(script, { force: true });
  });

  it("keeps a file without a final newline exact", async () => {
    const repo = newRepo();
    fs.writeFileSync(path.join(repo, "a.txt"), "one\ntwo");
    git(["add", "--", "a.txt"], repo);
    git(["commit", "-m", "a"], repo);
    await trust(repo);
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [
          {
            header: "@@ -1,2 +1,2 @@",
            lines: [
              " one",
              "-two",
              "\\ No newline at end of file",
              "+TWO",
              "\\ No newline at end of file"
            ]
          }
        ]
      }
    ];
    const { envelope } = await propose(repo, "Shout two", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(readBytes(repo, "show", "HEAD:a.txt").toString("utf8")).toBe("one\nTWO");
  });

  it("commits a file whose name holds a space", async () => {
    const repo = newRepo();
    commit(repo, "a file.txt", "one\ntwo\n", "spaced");
    await trust(repo);
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: "a file.txt",
        newPath: "a file.txt",
        hunks: [{ header: "@@ -1,2 +1,2 @@", lines: [" one", "-two", "+TWO"] }]
      }
    ];
    const { envelope } = await propose(repo, "Spaced", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Spaced", edited: false });
    expect(blobOf(repo, "a file.txt")).toBe("one\nTWO\n");
  });

  it("answers through the command line as text, and refuses bad input", async () => {
    const { repo } = await shownCommit();
    const text = await ggl(["window", "status"], repo);
    expect(text.out).toContain("window:");
    const bad = await ggl(["propose-commit", "--message", "x"], repo);
    expect(bad.code).toBe(2);
    const unknown = await gglJson(["window", "proposal", "--id", "0".repeat(16)], repo);
    expect(unknown.envelope.ok).toBe(false);
  });
});
