// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import { createHash } from "node:crypto";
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
  parseProposalFiles,
  parseShownCommitFiles
} from "@/agent/proposal";
import { removeTrust } from "@/agent/trust";
import { checkCommitPatch, runCommitProposal } from "@/backend/actions/commitProposal";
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

/** A read of the real objects, as Git sees them without replace refs. */
function readReal(repo: string, ...args: string[]): string {
  return cp
    .execFileSync("git", ["--no-replace-objects", ...args], {
      cwd: repo,
      encoding: "utf8",
      stdio: "pipe"
    })
    .trim();
}

function readRealBytes(repo: string, ...args: string[]): Buffer {
  return cp.execFileSync("git", ["--no-replace-objects", ...args], { cwd: repo, stdio: "pipe" });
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
  warnings: string[];
  answer: "shown" | "busy" | "nothing" | "startup screen";
};

async function openWindow(repositories: string[], deps: Partial<ProposalDeps> = {}) {
  const page: Page = {
    shown: [],
    closed: [],
    focused: [],
    revealed: 0,
    warnings: [],
    answer: "shown"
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
      },
      warnCommit: (message: string) => {
        page.warnings.push(message);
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
      ],
      ["nested git folder", [{ ...good, newPath: "a/.git/config" }]],
      ["git folder with a trailing dot", [{ ...good, newPath: ".git./config" }]],
      ["git folder with a trailing space", [{ ...good, newPath: ".git /config" }]],
      ["short name of the git folder", [{ ...good, newPath: "git~1/config" }]],
      [
        "drive path",
        [
          {
            oldPath: null,
            newPath: "C:/Windows/x",
            hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }]
          }
        ]
      ],
      [
        "colon in a path",
        [{ oldPath: null, newPath: "a:b", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }] }]
      ],
      [
        "pathspec magic",
        [
          {
            oldPath: null,
            newPath: ":(top)x",
            hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }]
          }
        ]
      ],
      [
        "a DOS device name",
        [{ oldPath: null, newPath: "nul", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }] }]
      ],
      [
        "no-newline mark in the middle of a hunk",
        [
          {
            ...good,
            hunks: [
              {
                header: "@@ -1,2 +1,4 @@",
                lines: [
                  " one",
                  "+// see the issue",
                  "\\ No newline at end of file",
                  "+verify();",
                  " three"
                ]
              }
            ]
          }
        ]
      ]
    ];
    for (const [name, files] of cases) {
      expect(parseCommitFiles(files), name).toEqual(expect.any(String));
    }
    expect(parseCommitFiles(changeTwo)).not.toEqual(expect.any(String));
    expect(
      parseCommitFiles([
        { oldPath: null, newPath: "p b/q c", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }] }
      ])
    ).not.toEqual(expect.any(String));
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

describe("the re-review fixes", () => {
  it("keeps trailing spaces under apply.whitespace=fix", async () => {
    const { repo } = await trustedRepo();
    git(["config", "apply.whitespace", "fix"], repo);
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [{ header: "@@ -1,3 +1,3 @@", lines: [" one", "-two", "+hard break  ", " three"] }]
      }
    ];
    const { envelope } = await propose(repo, "Break", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Break", edited: false });
    expect(readBytes(repo, "show", "HEAD:a.txt").toString("utf8")).toBe(
      "one\nhard break  \nthree\nfour\nfive\n"
    );
  });

  it("refuses hunks that only apply by ignoring whitespace", async () => {
    const repo = newRepo();
    commit(repo, "a.py", "if x:\n    one\n    two\n    three\n", "a");
    await trust(repo);
    git(["config", "apply.ignoreWhitespace", "change"], repo);
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: "a.py",
        newPath: "a.py",
        hunks: [
          { header: "@@ -1,4 +1,4 @@", lines: [" if x:", "  one", "-  two", "+  TWO", "  three"] }
        ]
      }
    ];
    const { envelope } = await propose(repo, "Indent", files);
    expect(envelope).toMatchObject({ ok: false, error: { code: "bad_input" } });
    expect(window.page.shown).toHaveLength(0);
  });

  it("shows where a hunk lands, not where its header claims", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", "x\ntarget\ny\np\ntarget\nq\n", "a");
    await trust(repo);
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [{ header: "@@ -5,3 +5,2 @@", lines: [" x", "-target", " y"] }]
      }
    ];
    const { envelope } = await propose(repo, "Drop one", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    expect(window.page.shown[0].files[0].hunks[0].header).toMatch(/^@@ -1,/);
    await window.proposals.startCommit(id, { message: "Drop one", edited: false });
    expect(blobOf(repo, "a.txt")).toBe("x\ny\np\ntarget\nq\n");
  });

  it("refuses a new file in the place of a folder of HEAD, and one under a file", async () => {
    const over = newRepo();
    fs.mkdirSync(path.join(over, "src"));
    commit(over, "src/a", "a\n", "a");
    commit(over, "src/b", "b\n", "b");
    commit(over, "z", "z\n", "z");
    await trust(over);
    const overHead = headOf(over);
    const overWindow = await openWindow([over]);
    const overFiles = [
      { oldPath: null, newPath: "src", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }] }
    ];
    expect((await propose(over, "Over", overFiles)).envelope.ok).toBe(false);
    expect(overWindow.page.shown).toHaveLength(0);
    expect(headOf(over)).toBe(overHead);

    const under = newRepo();
    commit(under, "z", "z\n", "z");
    await trust(under);
    const underWindow = await openWindow([under]);
    const underFiles = [
      { oldPath: null, newPath: "z/y", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }] }
    ];
    expect((await propose(under, "Under", underFiles)).envelope.ok).toBe(false);
    expect(underWindow.page.shown).toHaveLength(0);
  });

  it("commits a new symlink and a new executable with their modes", async () => {
    const { repo } = await trustedRepo();
    const window = await openWindow([repo]);
    const files = [
      {
        oldPath: null,
        newPath: "docs/notes.txt",
        newMode: "120000",
        hunks: [{ header: "@@ -0,0 +1 @@", lines: ["+../target", "\\ No newline at end of file"] }]
      },
      {
        oldPath: null,
        newPath: "tool",
        newMode: "100755",
        hunks: [{ header: "@@ -0,0 +1 @@", lines: ["+echo hi"] }]
      }
    ];
    const { envelope } = await propose(repo, "Link and tool", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Link and tool", edited: false });
    const tree = read(repo, "ls-tree", "-r", "HEAD");
    expect(tree).toMatch(/^120000 blob [0-9a-f]+\tdocs\/notes\.txt$/m);
    expect(tree).toMatch(/^100755 blob [0-9a-f]+\ttool$/m);
    expect(readBytes(repo, "show", "HEAD:docs/notes.txt").toString("utf8")).toBe("../target");
    expect(blobOf(repo, "tool")).toBe("echo hi\n");
  });

  it("commits the real HEAD files when a replace ref stands in for the commit", async () => {
    const { repo, head } = await trustedRepo();
    commit(repo, "auth.js", "check();\n", "auth");
    const realHead = headOf(repo);
    expect(realHead).not.toBe(head);
    write(repo, "auth.js", "// check removed\n");
    git(["add", "--", "auth.js"], repo);
    const evilTree = read(repo, "write-tree");
    const evil = read(repo, "commit-tree", evilTree, "-m", "c");
    git(["reset", "-q", "--hard", realHead], repo);
    git(["replace", realHead, evil], repo);
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(readRealBytes(repo, "show", "HEAD:auth.js").toString("utf8")).toBe("check();\n");
    expect(readRealBytes(repo, "show", "HEAD:a.txt").toString("utf8")).toBe(
      LINES.replace("two", "TWO")
    );
    expect(readReal(repo, "rev-parse", "HEAD^")).toBe(realHead);
  });

  it("commits the real blob when a replace ref stands in for the file", async () => {
    const { repo } = await trustedRepo();
    const blob = read(repo, "rev-parse", "HEAD:a.txt");
    write(repo, "evil.txt", "one\ntwo\nthree\nfour\nBACKDOOR\n");
    const evilBlob = read(repo, "hash-object", "-w", "evil.txt");
    fs.rmSync(path.join(repo, "evil.txt"));
    git(["replace", blob, evilBlob], repo);
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(readRealBytes(repo, "show", "HEAD:a.txt").toString("utf8")).toBe(
      LINES.replace("two", "TWO")
    );
  });

  it("commits nothing while the real index is locked", async () => {
    const { repo, head, window, id } = await shownCommit();
    fs.writeFileSync(path.join(repo, ".git", "index.lock"), "");
    try {
      await expect(
        window.proposals.startCommit(id, { message: "Shout two", edited: false })
      ).rejects.toThrow(/index\.lock|locked/);
    } finally {
      fs.rmSync(path.join(repo, ".git", "index.lock"), { force: true });
    }
    expect(headOf(repo)).toBe(head);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "failed", commit: null });
  });

  it("refuses at the click when the same file holds staged work", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    const head = headOf(repo);
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    write(repo, "a.txt", LINES.replace("five", "FIVE"));
    git(["add", "--", "a.txt"], repo);
    write(repo, "a.txt", LINES.replace("five", "FIVE").replace("two", "TWO"));
    await expect(
      window.proposals.startCommit(id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.staged");
    expect(headOf(repo)).toBe(head);
    expect(read(repo, "diff", "--cached", "--", "a.txt")).toContain("+FIVE");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "staged" });
  });

  it("refuses a new file that the index only intends to add", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    write(repo, "n.txt", "new\n");
    const head = headOf(repo);
    const window = await openWindow([repo]);
    const files = [
      { oldPath: null, newPath: "n.txt", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+new"] }] }
    ];
    const { envelope } = await propose(repo, "Add n", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    git(["add", "-N", "n.txt"], repo);
    await expect(
      window.proposals.startCommit(id, { message: "Add n", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.staged");
    expect(headOf(repo)).toBe(head);
    expect(read(repo, "status", "--porcelain")).toContain("n.txt");
  });

  it("refuses a new file where staged work holds a folder of that name", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    fs.mkdirSync(path.join(repo, "conf"));
    write(repo, "conf/x", "x\n");
    const head = headOf(repo);
    const window = await openWindow([repo]);
    const files = [
      { oldPath: null, newPath: "conf", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+new"] }] },
      ...changeTwo
    ];
    const { envelope } = await propose(repo, "Conf", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    git(["add", "--", "conf/x"], repo);
    await expect(
      window.proposals.startCommit(id, { message: "Conf", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.staged");
    expect(headOf(repo)).toBe(head);
    expect(read(repo, "ls-files", "--stage")).toContain("conf/x");
  });

  it("takes in work staged while a hook runs, as a plain commit does, and says so", async () => {
    const { repo, window, id } = await shownCommit();
    const staged = LINES.replace("two", "TWO").replace("five", "PERSON");
    write(repo, "a.txt", staged);
    fs.writeFileSync(path.join(repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\ngit add a.txt\n", {
      mode: 0o755
    });
    const result = await window.proposals.startCommit(id, {
      message: "Shout two",
      edited: false
    });
    expect(result.commit).toBe(headOf(repo));
    expect(blobOf(repo, "a.txt")).toBe(staged);
    expect(result.hookFiles).toEqual(["a.txt"]);
    expect(window.page.warnings).toEqual(["agentTools.commitProposal.hookChanged"]);
    expect(read(repo, "status", "--porcelain")).toBe("");
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "completed" });
  });

  it("reports what a pre-commit hook added to the commit", async () => {
    const made = await trustedRepo();
    const { repo } = made;
    commit(repo, "s.txt", "s\n", "s");
    write(repo, "s.txt", "unfinished secret work\n");
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    fs.writeFileSync(hook, "#!/bin/sh\ngit add -u\n", { mode: 0o755 });
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    const result = await window.proposals.startCommit(id, {
      message: "Shout two",
      edited: false
    });
    expect(blobOf(repo, "s.txt")).toBe("unfinished secret work\n");
    expect(result.hookFiles).toContain("s.txt");
    expect(result.tree).toBe(read(repo, "rev-parse", "HEAD^{tree}"));
    expect(window.page.warnings.length).toBeGreaterThan(0);
  });

  it("lets a hook stage only the subfolder it changed to", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", LINES, "a");
    fs.mkdirSync(path.join(repo, "sub"));
    commit(repo, "sub/x.js", "x\n", "x");
    commit(repo, "b.txt", "b\n", "b");
    await trust(repo);
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    fs.writeFileSync(hook, "#!/bin/sh\ncd sub && git add -u .\n", { mode: 0o755 });
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    const names = read(repo, "ls-tree", "-r", "--name-only", "HEAD").split("\n").sort();
    expect(names).toEqual(["a.txt", "b.txt", "f", "sub/x.js"]);
    expect(blobOf(repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
  });

  it("keeps a hook's own repository out of the person's history", async () => {
    const { repo, window, id } = await shownCommit();
    const inner = tempDir("inner-").replaceAll("\\", "/");
    const hook = path.join(repo, ".git", "hooks", "post-commit");
    fs.writeFileSync(
      hook,
      `#!/bin/sh\n[ -n "$INNER" ] && exit 0\nexport INNER=1\ncd "${inner}" && git init -q . && echo hi > inner.txt && git add inner.txt && git -c user.name=x -c user.email=x@x commit -qm "inner test commit"\n`,
      { mode: 0o755 }
    );
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    const subjects = read(repo, "log", "--format=%s").split("\n");
    expect(subjects).not.toContain("inner test commit");
    expect(subjects[0]).toBe("Shout two");
    // The hook's own commit really happened there, with only its own file.
    expect(read(inner, "log", "--format=%s")).toBe("inner test commit");
    expect(read(inner, "ls-tree", "-r", "--name-only", "HEAD")).toBe("inner.txt");
    expect(read(inner, "show", "HEAD:inner.txt")).toBe("hi");
  });

  it("ignores ambient Git variables that point at another repository", async () => {
    const other = newRepo();
    commit(other, "q.txt", "q\n", "q");
    const otherHead = headOf(other);
    const { repo, window, id } = await shownCommit();
    const before = {
      dir: process.env.GIT_OBJECT_DIRECTORY,
      alt: process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES,
      ns: process.env.GIT_NAMESPACE
    };
    process.env.GIT_OBJECT_DIRECTORY = path.join(other, ".git", "objects");
    process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES = path.join(repo, ".git", "objects");
    process.env.GIT_NAMESPACE = "ns";
    let result: Awaited<ReturnType<typeof window.proposals.startCommit>>;
    try {
      result = await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    } finally {
      for (const [key, value] of [
        ["GIT_OBJECT_DIRECTORY", before.dir],
        ["GIT_ALTERNATE_OBJECT_DIRECTORIES", before.alt],
        ["GIT_NAMESPACE", before.ns]
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    expect(result.commit).toBe(headOf(repo));
    expect(blobOf(repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
    expect(headOf(other)).toBe(otherHead);
  });

  it("commits nothing when the tools are turned off after the click's checks", async () => {
    let enabled = true;
    let armed = false;
    const shown = await shownCommit({
      enabled: () => enabled,
      record: (rec) => {
        if (armed && rec.label === "commitProposal.check") enabled = false;
      }
    });
    armed = true;
    await expect(
      shown.window.proposals.startCommit(shown.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.trust");
    expect(headOf(shown.repo)).toBe(shown.head);
    enabled = true;
    expect(await outcomeOf(shown.repo, shown.id)).toMatchObject({
      state: "refused",
      reason: "trust"
    });
  });

  it("commits nothing when trust is taken back after the click's checks", async () => {
    let commonDir = "";
    let armed = false;
    const shown = await shownCommit({
      record: (rec) => {
        if (armed && rec.label === "commitProposal.check" && commonDir !== "") {
          removeTrust([commonDir]);
        }
      }
    });
    commonDir = await canonicalizePath(path.join(shown.repo, ".git"));
    armed = true;
    await expect(
      shown.window.proposals.startCommit(shown.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.trust");
    expect(headOf(shown.repo)).toBe(shown.head);
    await trust(shown.repo);
    expect(await outcomeOf(shown.repo, shown.id)).toMatchObject({
      state: "refused",
      reason: "trust"
    });
  });

  it("reports a HEAD that moves during the commit as a moved HEAD", async () => {
    let armed = false;
    let moved = false;
    let shownRepo = "";
    const shown = await shownCommit({
      record: (rec) => {
        if (!armed || moved || rec.label !== "commitProposal.realIndex") return;
        moved = true;
        try {
          commit(shownRepo, "z.txt", "z\n", "z");
        } catch {
          // The assertions below say whether the move happened.
        }
      }
    });
    shownRepo = shown.repo;
    armed = true;
    await expect(
      shown.window.proposals.startCommit(shown.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.head");
    expect(read(shown.repo, "log", "--format=%s").split("\n")[0]).toBe("z");
    expect(await outcomeOf(shown.repo, shown.id)).toMatchObject({
      state: "refused",
      reason: "head"
    });
  });

  it("commits nothing when another branch is checked out during the commit", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", LINES, "a");
    git(["checkout", "-q", "-b", "feature"], repo);
    await trust(repo);
    write(
      repo,
      ".ggl-policy.json",
      JSON.stringify({ version: 1, protectedBranches: ["main"], forbidOnProtected: ["commit"] })
    );
    const onMain = read(repo, "rev-parse", "main");
    let armed = false;
    let switched = false;
    const window = await openWindow([repo], {
      record: (rec) => {
        if (!armed || switched || rec.label !== "commitProposal.realIndex") return;
        switched = true;
        try {
          git(["checkout", "-q", "main"], repo);
        } catch {
          // The assertions below say whether the switch happened.
        }
      }
    });
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    armed = true;
    await expect(
      window.proposals.startCommit(id, { message: "Shout two", edited: false })
    ).rejects.toThrow(/commitProposal\.(branch|policy)/);
    expect(read(repo, "rev-parse", "main")).toBe(onMain);
    expect(read(repo, "rev-parse", "feature")).toBe(onMain);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused" });
  });

  it("commits nothing when a merge begins during the commit", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", LINES, "a");
    git(["checkout", "-q", "-b", "other"], repo);
    commit(repo, "other.txt", "their work\n", "their work");
    git(["checkout", "-q", "main"], repo);
    await trust(repo);
    const head = headOf(repo);
    let armed = false;
    let merging = false;
    const window = await openWindow([repo], {
      record: (rec) => {
        if (!armed || merging || rec.label !== "commitProposal.realIndex") return;
        merging = true;
        try {
          git(["merge", "--no-commit", "--no-ff", "other"], repo);
        } catch {
          // The assertions below say whether the merge began.
        }
      }
    });
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    armed = true;
    await expect(
      window.proposals.startCommit(id, { message: "Shout two", edited: false })
    ).rejects.toThrow("rebase.preflightInProgress");
    expect(headOf(repo)).toBe(head);
    expect(fs.existsSync(path.join(repo, ".git", "MERGE_HEAD"))).toBe(true);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "refused", reason: "operation" });
  });

  it("judges a clean tree for a proposed commit by work staged elsewhere", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", LINES, "a");
    commit(repo, "s.txt", "s\n", "s");
    await trust(repo);
    write(repo, ".ggl-policy.json", JSON.stringify({ version: 1, requireCleanTree: ["commit"] }));
    write(repo, "s.txt", "staged elsewhere\n");
    git(["add", "--", "s.txt"], repo);
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.message).toContain("safety policy forbids");
    expect(window.page.shown).toHaveLength(0);
  });

  it("keeps the skip-worktree mark of a file it commits", async () => {
    const { repo } = await trustedRepo();
    git(["update-index", "--skip-worktree", "a.txt"], repo);
    fs.rmSync(path.join(repo, "a.txt"));
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(blobOf(repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
    expect(read(repo, "ls-files", "-v")).toMatch(/^S a\.txt$/m);
    expect(read(repo, "status", "--porcelain")).toBe("");
  });

  it("commits in a linked worktree on its own branch only", async () => {
    const { repo, head } = repoWithFile();
    const linked = path.join(tempDir("wt-"), "w");
    git(["worktree", "add", "-q", "-b", "side", linked], repo);
    write(linked, "a.txt", LINES.replace("two", "TWO"));
    const oid = read(linked, "rev-parse", "HEAD:a.txt");
    const result = await runCommitProposal({
      repo: linked,
      binary: "git",
      head,
      message: "Side",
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
    });
    expect(result.commit).toBe(headOf(linked));
    expect(read(repo, "rev-parse", "main")).toBe(head);
    expect(read(linked, "status", "--porcelain")).toBe("");
  });

  it("handles a case rename, a spaced mode change and an empty spaced file", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", LINES, "a");
    fs.mkdirSync(path.join(repo, "p b"));
    commit(repo, "p b/p", "x\n", "p");
    await trust(repo);
    git(["config", "commit.verbose", "true"], repo);
    fs.writeFileSync(path.join(repo, ".git", "tpl"), "TEMPLATE\n");
    git(["config", "commit.template", path.join(repo, ".git", "tpl")], repo);
    const window = await openWindow([repo]);
    const first = await propose(repo, "msg", changeTwo);
    expect(first.envelope.error).toBeNull();
    const firstId = (first.envelope.data as CommitProposalData).proposal;
    await window.proposals.startCommit(firstId, { message: "msg", edited: false });
    expect(read(repo, "log", "-1", "--format=%B")).toBe("msg");

    const files = [
      { oldPath: "a.txt", newPath: "A.txt", hunks: [] },
      { oldPath: "p b/p", newPath: "p b/p", newMode: "100755", hunks: [] },
      { oldPath: null, newPath: "q b/q", newMode: "100644", hunks: [] }
    ];
    const second = await propose(repo, "Names", files);
    expect(second.envelope.error).toBeNull();
    const secondId = (second.envelope.data as CommitProposalData).proposal;
    await window.proposals.startCommit(secondId, { message: "Names", edited: false });
    const tree = read(repo, "ls-tree", "-r", "HEAD");
    expect(tree).toContain("\tA.txt");
    expect(tree).not.toMatch(/\ta\.txt$/m);
    expect(tree).toMatch(/^100755 blob [0-9a-f]+\tp b\/p$/m);
    expect(tree).toContain("q b/q");
    expect(read(repo, "ls-files", "--stage")).toContain("A.txt");
  });
});

describe("the second re-review fixes", () => {
  async function clickProposal(repo: string, files: unknown, message = "Change") {
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, message, files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    const result = await window.proposals.startCommit(id, { message, edited: false });
    return { window, id, result };
  }

  it("does not let a hook's own git add -A stage deletions into the person's commit", async () => {
    const { repo } = await trustedRepo();
    fs.mkdirSync(path.join(repo, "test", "fixture"), { recursive: true });
    commit(repo, "test/fixture/f.txt", "fixture\n", "fixture");
    fs.mkdirSync(path.join(repo, "src"));
    commit(repo, "src/x.js", "x\n", "x");
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    const inner = tempDir("inner-");
    const seen = `${inner}.seen`;
    fs.writeFileSync(
      path.join(repo, ".git", "hooks", "pre-commit"),
      `#!/bin/sh\nset -e\ncp -r test/fixture/. "${inner}/"\ncd "${inner}"\ngit init -q .\ngit add -A\ngit ls-files > "${seen}"\n`,
      { mode: 0o755 }
    );
    await clickProposal(repo, changeTwo, "Shout two");
    expect(read(repo, "show", "--format=", "--name-status", "HEAD").trim()).toBe("M\ta.txt");
    expect(blobOf(repo, "test/fixture/f.txt")).toBe("fixture\n");
    expect(blobOf(repo, "src/x.js")).toBe("x\n");
    expect(read(repo, "status", "--porcelain")).toBe("");
    expect(fs.readFileSync(seen, "utf8").trim()).toBe("f.txt");
    expect(
      fs.readdirSync(path.join(repo, ".git")).filter((name) => name.startsWith("ggl-index-"))
    ).toEqual([]);
  });

  it("commits nothing when the tools are turned off while HEAD is read last", async () => {
    let enabled = true;
    let armed = false;
    const shown = await shownCommit({
      enabled: () => enabled,
      record: (rec) => {
        if (armed && rec.label === "commitProposal.head") enabled = false;
      }
    });
    armed = true;
    await expect(
      shown.window.proposals.startCommit(shown.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.trust");
    expect(headOf(shown.repo)).toBe(shown.head);
    enabled = true;
    expect(await outcomeOf(shown.repo, shown.id)).toMatchObject({
      state: "refused",
      reason: "trust"
    });
  });

  it("commits nothing when trust is taken back while HEAD is read last", async () => {
    let commonDir = "";
    let armed = false;
    const shown = await shownCommit({
      record: (rec) => {
        if (armed && rec.label === "commitProposal.head" && commonDir !== "") {
          removeTrust([commonDir]);
        }
      }
    });
    commonDir = await canonicalizePath(path.join(shown.repo, ".git"));
    armed = true;
    await expect(
      shown.window.proposals.startCommit(shown.id, { message: "Shout two", edited: false })
    ).rejects.toThrow("agentTools.commitProposal.trust");
    expect(headOf(shown.repo)).toBe(shown.head);
    await trust(shown.repo);
    expect(await outcomeOf(shown.repo, shown.id)).toMatchObject({
      state: "refused",
      reason: "trust"
    });
  });

  it("follows files a hook adds, changes and deletes beyond the proposal", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "VERSION", "1\n", "version");
    commit(repo, "obsolete.txt", "gone soon\n", "obsolete");
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    fs.writeFileSync(
      path.join(repo, ".git", "hooks", "pre-commit"),
      "#!/bin/sh\n[ -f .git/skip ] && exit 0\necho 2 > VERSION\necho generated > GENERATED.md\nrm obsolete.txt\ngit add VERSION GENERATED.md obsolete.txt\n",
      { mode: 0o755 }
    );
    const { result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(result.hookFiles).toEqual(
      expect.arrayContaining(["VERSION", "GENERATED.md", "obsolete.txt"])
    );
    expect(result.indexFiles).toEqual([]);
    expect(blobOf(repo, "VERSION")).toBe("2\n");
    expect(blobOf(repo, "GENERATED.md")).toBe("generated\n");
    expect(read(repo, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("obsolete.txt");
    expect(read(repo, "status", "--porcelain")).toBe("");
    fs.writeFileSync(path.join(repo, ".git", "skip"), "");
    commit(repo, "mine.txt", "mine\n", "mine");
    expect(read(repo, "show", "--format=", "--name-status", "HEAD").trim()).toBe("A\tmine.txt");
    expect(blobOf(repo, "VERSION")).toBe("2\n");
    expect(blobOf(repo, "GENERATED.md")).toBe("generated\n");
  });

  it("follows a post-commit amend in the index", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "V", "1\n", "v");
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    fs.writeFileSync(
      path.join(repo, ".git", "hooks", "post-commit"),
      '#!/bin/sh\n[ -n "$AGAIN" ] && exit 0\nexport AGAIN=1\necho 2 > V\ngit add V\ngit commit -q --amend --no-edit\n',
      { mode: 0o755 }
    );
    const { result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(result.commit).toBe(headOf(repo));
    expect(result.hookFiles).toContain("V");
    expect(result.indexFiles).toEqual([]);
    expect(blobOf(repo, "V")).toBe("2\n");
    expect(read(repo, "status", "--porcelain")).toBe("");
  });

  it("shows Git's diff under the person's diff configuration", async () => {
    const configs: [string, string][] = [
      ["diff.noprefix", "true"],
      ["diff.srcPrefix", "x/"],
      ["diff.dstPrefix", "y/"],
      ["color.diff", "always"],
      ["diff.suppressBlankEmpty", "true"]
    ];
    for (const [key, value] of configs) {
      const repo = newRepo();
      commit(repo, "a.txt", "one\ntwo\nthree\n\nfive\nsix\n", "a");
      git(["config", key, value], repo);
      const proposal = await rawProposal(repo, headOf(repo));
      const checked = await checkCommitPatch({
        repo,
        binary: "git",
        head: proposal.head,
        files: proposal.files
      });
      const lines = checked.files[0].hunks.flatMap((hunk) => hunk.lines);
      expect(lines, `${key}=${value}`).toContain("+TWO");
      expect(lines.some((line) => line.includes(String.fromCharCode(27)))).toBe(false);
    }
  });

  it("commits a move named as a deletion and a new file", async () => {
    const repo = newRepo();
    const body = Array.from({ length: 20 }, (_, at) => `line ${at} of the module`);
    fs.mkdirSync(path.join(repo, "old"));
    commit(repo, "old/index.ts", `${body.join("\n")}\n`, "module");
    await trust(repo);
    const files = [
      {
        oldPath: "old/index.ts",
        newPath: null,
        hunks: [{ header: "@@ -1,20 +0,0 @@", lines: body.map((line) => `-${line}`) }]
      },
      {
        oldPath: null,
        newPath: "new/index.ts",
        hunks: [{ header: "@@ -0,0 +1,20 @@", lines: body.map((line) => `+${line}`) }]
      }
    ];
    const { window } = await clickProposal(repo, files, "Move the module");
    expect(window.page.shown[0].files).toHaveLength(2);
    expect(blobOf(repo, "new/index.ts")).toBe(`${body.join("\n")}\n`);
    expect(read(repo, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("old/index.ts");
  });

  it("commits an empty deletion beside an empty new file", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "e", "", "empty");
    const files = [
      { oldPath: "e", newPath: null, oldMode: "100644", hunks: [] },
      { oldPath: null, newPath: "f2", newMode: "100644", hunks: [] }
    ];
    await clickProposal(repo, files, "Swap empties");
    const tree = read(repo, "ls-tree", "-r", "--name-only", "HEAD").split("\n");
    expect(tree).toContain("f2");
    expect(tree).not.toContain("e");
    expect(blobOf(repo, "f2")).toBe("");
  });

  it("commits two swapped renames of identical files", async () => {
    const repo = newRepo();
    const body = `${Array.from({ length: 20 }, (_, at) => `shared line ${at}`).join("\n")}\n`;
    fs.mkdirSync(path.join(repo, "x"));
    commit(repo, "x/one.txt", body, "one");
    commit(repo, "x/two.txt", body, "two");
    await trust(repo);
    const files = [
      { oldPath: "x/one.txt", newPath: "y/two.txt", hunks: [] },
      { oldPath: "x/two.txt", newPath: "y/one.txt", hunks: [] }
    ];
    await clickProposal(repo, files, "Swap names");
    const tree = read(repo, "ls-tree", "-r", "--name-only", "HEAD");
    expect(tree).toContain("y/one.txt");
    expect(tree).toContain("y/two.txt");
    expect(tree).not.toContain("x/");
    expect(blobOf(repo, "y/one.txt")).toBe(body);
    expect(blobOf(repo, "y/two.txt")).toBe(body);
  });

  it("commits a rename whose lines are mostly rewritten", async () => {
    const repo = newRepo();
    const body = Array.from({ length: 20 }, (_, at) => `line ${at} of the module`);
    commit(repo, "p.ts", `${body.join("\n")}\n`, "p");
    await trust(repo);
    const rewritten = body.slice(0, 14).map((_, at) => `entirely other text ${at * 7919}`);
    const files = [
      {
        oldPath: "p.ts",
        newPath: "q.ts",
        hunks: [
          {
            header: "@@ -1,20 +1,20 @@",
            lines: [
              ...body.slice(0, 14).map((line) => `-${line}`),
              ...rewritten.map((line) => `+${line}`),
              ...body.slice(14).map((line) => ` ${line}`)
            ]
          }
        ]
      }
    ];
    await clickProposal(repo, files, "Rename and rewrite");
    expect(blobOf(repo, "q.ts")).toBe(`${[...rewritten, ...body.slice(14)].join("\n")}\n`);
    expect(read(repo, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("p.ts");
  });

  it("commits a file that becomes a symbolic link", async () => {
    const repo = newRepo();
    commit(repo, "a.txt", "one\n", "a");
    await trust(repo);
    const files = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        newMode: "120000",
        hunks: [
          { header: "@@ -1 +1 @@", lines: ["-one", "+target", "\\ No newline at end of file"] }
        ]
      }
    ];
    await clickProposal(repo, files, "Link it");
    expect(read(repo, "ls-tree", "-r", "HEAD")).toMatch(/^120000 blob [0-9a-f]+\ta\.txt$/m);
    expect(readBytes(repo, "show", "HEAD:a.txt").toString("utf8")).toBe("target");
  });

  it("commits a lock file that attributes keep out of ordinary diffs", async () => {
    for (const mark of ["-diff", "binary"]) {
      const repo = newRepo();
      commit(repo, ".gitattributes", `lock.json ${mark}\n`, "attrs");
      commit(repo, "lock.json", LINES, "lock");
      await trust(repo);
      const files = [
        {
          oldPath: "lock.json",
          newPath: "lock.json",
          hunks: [{ header: "@@ -1,3 +1,3 @@", lines: [" one", "-two", "+TWO", " three"] }]
        }
      ];
      const { window } = await clickProposal(repo, files, "Bump the lock");
      const shown = window.page.shown[0].files[0].hunks.flatMap((hunk) => hunk.lines);
      expect(shown, mark).toContain("+TWO");
      expect(blobOf(repo, "lock.json"), mark).toBe(LINES.replace("two", "TWO"));
    }
  });

  it("shows a long context line without counting it against the plan", async () => {
    const repo = newRepo();
    const long = "x".repeat(12_000);
    commit(repo, "a.txt", `one\ntwo\nthree\n${long}\nfive\n`, "a");
    await trust(repo);
    const { window } = await clickProposal(repo, changeTwo, "Shout two");
    const shown = window.page.shown[0].files[0].hunks.flatMap((hunk) => hunk.lines);
    expect(shown.some((line) => line.length > 10_000)).toBe(true);
    expect(blobOf(repo, "a.txt")).toBe(`one\nTWO\nthree\n${long}\nfive\n`);
  });

  it("refuses a plan that changes nothing, with one full stop", async () => {
    const { repo } = await trustedRepo();
    const files = [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [{ header: "@@ -1,3 +1,3 @@", lines: [" one", "-two", "+two", " three"] }]
      }
    ];
    const { envelope } = await propose(repo, "Nothing", files);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.message).toContain("changes nothing. Make a new plan from diff.");
    expect(envelope.error?.message).not.toContain("..");
  });

  it("keeps a sparse index sound for the person's next commit", async () => {
    const repo = newRepo();
    fs.mkdirSync(path.join(repo, "in"));
    fs.mkdirSync(path.join(repo, "out", "sub"), { recursive: true });
    commit(repo, "in/a.txt", LINES, "in");
    commit(repo, "out/a.txt", LINES, "out");
    commit(repo, "out/sub/b.txt", "b\n", "b");
    commit(repo, "out/zz.txt", "z\n", "z");
    git(["sparse-checkout", "init", "--cone", "--sparse-index"], repo);
    git(["sparse-checkout", "set", "in"], repo);
    await trust(repo);
    const files = [
      {
        oldPath: "out/a.txt",
        newPath: "out/a.txt",
        hunks: [{ header: "@@ -1,3 +1,3 @@", lines: [" one", "-two", "+TWO", " three"] }]
      }
    ];
    const { result } = await clickProposal(repo, files, "Out");
    expect(result.indexFiles).toEqual([]);
    expect(blobOf(repo, "out/a.txt")).toBe(LINES.replace("two", "TWO"));
    expect(read(repo, "status", "--porcelain")).toBe("");
    const sparsePaths = read(repo, "ls-files", "--sparse", "-s")
      .split("\n")
      .map((line) => line.split("\t")[1]);
    expect(sparsePaths.includes("out/") && sparsePaths.includes("out/a.txt")).toBe(false);
    git(["fsck"], repo);
    commit(repo, "in/m.txt", "m\n", "next");
    expect(read(repo, "show", "--format=", "--name-status", "HEAD").trim()).toBe("A\tin/m.txt");
    const tree = read(repo, "ls-tree", "-r", "--name-only", "HEAD");
    expect(tree).toContain("out/sub/b.txt");
    expect(tree).toContain("out/zz.txt");
    expect(blobOf(repo, "out/a.txt")).toBe(LINES.replace("two", "TWO"));
  });

  it("notices staged work in a proposed file when the proposal arrives", async () => {
    const { repo, head } = await trustedRepo();
    write(repo, "a.txt", LINES.replace("five", "FIVE"));
    git(["add", "--", "a.txt"], repo);
    const window = await openWindow([repo]);
    const raw = await rawProposal(repo, head);
    expect(await sendRaw(raw)).toEqual({ refused: "staged" });
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.message).toMatch(/staged/);
    expect(window.page.shown).toHaveLength(0);
    expect(headOf(repo)).toBe(head);
  });

  it("keeps both marks of a file that is skip-worktree and assume-unchanged", async () => {
    const { repo } = await trustedRepo();
    git(["update-index", "--assume-unchanged", "a.txt"], repo);
    git(["update-index", "--skip-worktree", "a.txt"], repo);
    expect(read(repo, "ls-files", "-v")).toMatch(/^s a\.txt$/m);
    fs.rmSync(path.join(repo, "a.txt"));
    await clickProposal(repo, changeTwo, "Shout two");
    expect(blobOf(repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
    expect(read(repo, "ls-files", "-v")).toMatch(/^s a\.txt$/m);
    expect(read(repo, "status", "--porcelain")).toBe("");
  });

  it("reports the made commit when a post-commit hook goes to another branch", async () => {
    const { repo, head } = await trustedRepo();
    git(["branch", "other"], repo);
    fs.writeFileSync(
      path.join(repo, ".git", "hooks", "post-commit"),
      "#!/bin/sh\ngit symbolic-ref HEAD refs/heads/other\n",
      { mode: 0o755 }
    );
    const { id, result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(read(repo, "rev-parse", "other")).toBe(head);
    expect(read(repo, "symbolic-ref", "HEAD")).toBe("refs/heads/other");
    expect(result.commit).toBe(read(repo, "rev-parse", "main"));
    expect(result.commit).not.toBe(head);
    expect(readBytes(repo, "show", "main:a.txt").toString("utf8")).toBe(
      LINES.replace("two", "TWO")
    );
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "completed", commit: result.commit });
  });

  it("keeps the identity the environment names for the commit", async () => {
    const { repo, window, id } = await shownCommit();
    git(["config", "--unset", "user.name"], repo);
    git(["config", "--unset", "user.email"], repo);
    git(["config", "user.useConfigOnly", "true"], repo);
    vi.stubEnv("GIT_AUTHOR_NAME", "Env Author");
    vi.stubEnv("GIT_AUTHOR_EMAIL", "author@x");
    vi.stubEnv("GIT_COMMITTER_NAME", "Env Committer");
    vi.stubEnv("GIT_COMMITTER_EMAIL", "committer@x");
    const result = await window.proposals.startCommit(id, {
      message: "Shout two",
      edited: false
    });
    expect(result.commit).toBe(headOf(repo));
    expect(read(repo, "log", "-1", "--format=%an|%ae|%cn|%ce")).toBe(
      "Env Author|author@x|Env Committer|committer@x"
    );
  });
});

describe("the third re-review fixes", () => {
  async function clickProposal(repo: string, files: unknown, message = "Change") {
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, message, files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    const result = await window.proposals.startCommit(id, { message, edited: false });
    return { window, id, result };
  }

  function hookFile(repo: string, name: string, text: string): void {
    fs.writeFileSync(path.join(repo, ".git", "hooks", name), `#!/bin/sh\n${text}\n`, {
      mode: 0o755
    });
  }

  function docsRepo(): string {
    const docs = newRepo();
    commit(docs, "index.md", "i\n", "index");
    commit(docs, "guide.md", "g\n", "guide");
    commit(docs, "log.txt", "start\n", "log");
    return docs;
  }

  const unix = (folder: string) => folder.replaceAll("\\", "/");
  const leftovers = (repo: string) =>
    fs.readdirSync(path.join(repo, ".git")).filter((name) => /^ggl|\.lock$/.test(name));

  it.each(["pre-commit", "post-commit"])(
    "lets a %s hook commit in another repository as under a plain commit",
    async (hookName) => {
      const { repo } = await trustedRepo();
      const docs = docsRepo();
      hookFile(
        repo,
        hookName,
        `cd "${unix(docs)}" || exit 1\necho entry >> log.txt\ngit add log.txt && git commit -qm "auto log"`
      );
      const { result } = await clickProposal(repo, changeTwo, "Shout two");
      expect(result.commit).toBe(headOf(repo));
      expect(result.warnings).toEqual([]);
      expect(read(repo, "show", "--format=%s", "--name-status")).toBe("Shout two\n\nM\ta.txt");
      expect(read(docs, "show", "--format=%s", "--name-status")).toBe("auto log\n\nM\tlog.txt");
      expect(read(docs, "ls-tree", "--name-only", "HEAD").split("\n")).toEqual(
        expect.arrayContaining(["guide.md", "index.md", "log.txt"])
      );
      expect(read(docs, "status", "--porcelain")).toBe("");
      expect([...leftovers(repo), ...leftovers(docs)]).toEqual([]);
    }
  );

  it("lets a hook check and clean another repository without a loss", async () => {
    const { repo } = await trustedRepo();
    const docs = docsRepo();
    write(docs, "guide.md", "unsaved work\n");
    write(docs, "build.tmp", "junk\n");
    const at = `git -C "${unix(docs)}"`;
    hookFile(
      repo,
      "pre-commit",
      `set -e\n${at} diff-index --quiet HEAD -- index.md log.txt\n${at} clean -fdq`
    );
    const { result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(result.commit).toBe(headOf(repo));
    expect(fs.readFileSync(path.join(docs, "guide.md"), "utf8")).toBe("unsaved work\n");
    expect(fs.existsSync(path.join(docs, "index.md"))).toBe(true);
    expect(fs.existsSync(path.join(docs, "build.tmp"))).toBe(false);
  });

  it("refuses a commit beside other staged work where hooks would run", async () => {
    const { repo } = await trustedRepo();
    const shared = tempDir("hooks-");
    const places: [string, () => void, () => void][] = [
      [
        "the hooks folder",
        () => hookFile(repo, "post-commit", "touch .git/ran"),
        () => fs.rmSync(path.join(repo, ".git", "hooks", "post-commit"))
      ],
      [
        "core.hooksPath",
        () => {
          fs.writeFileSync(path.join(shared, "commit-msg"), "#!/bin/sh\n", { mode: 0o755 });
          git(["config", "core.hooksPath", shared], repo);
        },
        () => git(["config", "--unset", "core.hooksPath"], repo)
      ],
      [
        "the configuration",
        () => {
          git(["config", "hook.mine.event", "pre-commit"], repo);
          git(["config", "hook.mine.command", "touch .git/ran"], repo);
        },
        () => git(["config", "--remove-section", "hook.mine"], repo)
      ]
    ];
    const window = await openWindow([repo]);
    for (const [where, install, remove] of places) {
      install();
      write(repo, "gen.md", "generated\n");
      git(["add", "--", "gen.md"], repo);
      const { envelope } = await propose(repo, "Shout two", changeTwo);
      expect(envelope.error?.message, where).toMatch(/other work is staged.*commit hooks/);
      git(["rm", "-q", "--cached", "gen.md"], repo);

      // Staged only once the commit is on the screen: refused at the click.
      const shown = await propose(repo, "Shout two", changeTwo);
      expect(shown.envelope.error, where).toBeNull();
      const { proposal: id } = shown.envelope.data as CommitProposalData;
      git(["add", "--", "gen.md"], repo);
      const before = [headOf(repo), stateOf(repo)];
      await expect(
        window.proposals.startCommit(id, { message: "Shout two", edited: false }),
        where
      ).rejects.toThrow("agentTools.commitProposal.hooks");
      expect([headOf(repo), stateOf(repo)], where).toEqual(before);
      expect(await outcomeOf(repo, id), where).toMatchObject({ state: "refused", reason: "hooks" });
      expect(leftovers(repo), where).toEqual([]);
      git(["rm", "-q", "--cached", "gen.md"], repo);
      remove();
    }
    expect(fs.existsSync(path.join(repo, ".git", "ran"))).toBe(false);
  });

  it("takes the shown files out of the index again when a hook refuses", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "gone.txt", "gone\n", "gone");
    commit(repo, "old.txt", LINES, "old");
    git(["update-index", "--skip-worktree", "gone.txt"], repo);
    hookFile(repo, "pre-commit", "git diff --cached --name-status >&2\nexit 1");
    const files = [
      ...changeTwo,
      {
        oldPath: "gone.txt",
        newPath: null,
        hunks: [{ header: "@@ -1 +0,0 @@", lines: ["-gone"] }]
      },
      { oldPath: "old.txt", newPath: "new.txt", hunks: [] }
    ];
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Several", files);
    expect(envelope.error).toBeNull();
    const { proposal: id } = envelope.data as CommitProposalData;
    const before = [headOf(repo), stateOf(repo), read(repo, "ls-files", "-v")];
    await expect(
      window.proposals.startCommit(id, { message: "Several", edited: false })
    ).rejects.toThrow(/M\ta\.txt\nD\tgone\.txt\nR100\told\.txt\tnew\.txt/);
    expect([headOf(repo), stateOf(repo), read(repo, "ls-files", "-v")]).toEqual(before);
    expect(leftovers(repo)).toEqual([]);
  });

  it("leaves what a refusing hook staged, and names it", async () => {
    const { repo, head, window, id } = await shownCommit();
    write(repo, "a.txt", LINES.replace("two", "formatted"));
    hookFile(repo, "pre-commit", "git add a.txt\necho no >&2\nexit 1");
    await expect(
      window.proposals.startCommit(id, { message: "Shout two", edited: false })
    ).rejects.toThrow(/no\n\nNo commit was made\. Still staged: a\.txt\./);
    expect(headOf(repo)).toBe(head);
    expect(read(repo, "show", ":a.txt")).toContain("formatted");
  });

  it("does not reverse a commit the person made while a hook ran", async () => {
    const { repo, window, id } = await shownCommit();
    hookFile(repo, "pre-commit", 'git -c core.hooksPath=.git/none commit -qm "By hand"\nexit 1');
    await expect(
      window.proposals.startCommit(id, { message: "Shout two", edited: false })
    ).rejects.toThrow();
    expect(read(repo, "log", "-1", "--format=%s")).toBe("By hand");
    expect(blobOf(repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
    expect(read(repo, "status", "--porcelain")).toBe("");
  });

  it("holds the index lock over the last checks, so nothing staged is lost", async () => {
    const attempts: string[] = [];
    let armed = false;
    let repoAt = "";
    const shown = await shownCommit({
      record: (rec) => {
        const labels = ["commitProposal.lockedIndex", "commitProposal.head"];
        if (!armed || !labels.includes(rec.label)) return;
        write(repoAt, "a.txt", LINES.replace("two", "TWO").replace("five", "PERSON STAGED"));
        const add = cp.spawnSync("git", ["add", "--", "a.txt"], { cwd: repoAt, encoding: "utf8" });
        attempts.push(add.stderr);
      }
    });
    repoAt = shown.repo;
    armed = true;
    const result = await shown.window.proposals.startCommit(shown.id, {
      message: "Shout two",
      edited: false
    });
    expect(attempts).toEqual([
      expect.stringContaining("index.lock"),
      expect.stringContaining("index.lock")
    ]);
    expect(result.warnings).toEqual([]);
    expect(blobOf(shown.repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
    git(["add", "--", "a.txt"], shown.repo);
    expect(read(shown.repo, "show", ":a.txt")).toContain("PERSON STAGED");
  });

  it("waits a moment for a lock that another Git process holds", async () => {
    let lock = "";
    const shown = await shownCommit({
      record: (rec) => {
        if (lock === "" || rec.label !== "commitProposal.apply") return;
        const taken = lock;
        lock = "";
        fs.writeFileSync(taken, "");
        setTimeout(() => fs.rmSync(taken), 1500);
      }
    });
    lock = path.join(shown.repo, ".git", "index.lock");
    const result = await shown.window.proposals.startCommit(shown.id, {
      message: "Shout two",
      edited: false
    });
    expect(lock).toBe("");
    expect(result.commit).toBe(headOf(shown.repo));
    expect(leftovers(shown.repo)).toEqual([]);
  });

  it("needs nothing from the index any more once a hook has locked it", async () => {
    const { repo, window, id } = await shownCommit();
    hookFile(repo, "post-commit", ": > .git/index.lock");
    const result = await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(result.warnings).toEqual([]);
    expect(blobOf(repo, "a.txt")).toBe(LINES.replace("two", "TWO"));
    expect(read(repo, "show", ":a.txt")).toBe(LINES.replace("two", "TWO").trim());
    // It is the hook's lock, so it stays.
    expect(leftovers(repo)).toEqual(["index.lock"]);
  });

  it.each([
    ["the commit is made on the real index", false],
    ["other work is staged", true]
  ])("still sees an edit from the moment of the last git add when %s", async (_, other) => {
    const { repo } = await trustedRepo();
    commit(repo, "same.txt", "aaaa\n", "same");
    if (other) {
      write(repo, "b.txt", "staged\n");
      git(["add", "--", "b.txt"], repo);
    }
    // As on a file system that keeps whole seconds: same size, same time. On
    // Windows a copied file keeps its time, so only elsewhere can this fail.
    git(["config", "core.trustctime", "false"], repo);
    git(["config", "core.checkStat", "minimal"], repo);
    const window = await openWindow([repo]);
    const { envelope } = await propose(repo, "Shout two", changeTwo);
    const { proposal: id } = envelope.data as CommitProposalData;
    const moment = 1_700_000_000;
    const same = path.join(repo, "same.txt");
    fs.utimesSync(same, moment, moment);
    git(["add", "--", "same.txt"], repo);
    fs.writeFileSync(same, "bbbb\n");
    fs.utimesSync(same, moment, moment);
    fs.utimesSync(path.join(repo, ".git", "index"), moment, moment);
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(read(repo, "diff", "--name-only")).toContain("same.txt");
  });

  it("does not let Git's own cleanup delete old staged work", async () => {
    const { repo } = await trustedRepo();
    git(["config", "gc.auto", "1"], repo);
    git(["config", "gc.autoDetach", "false"], repo);
    git(["config", "maintenance.autoDetach", "false"], repo);
    git(["config", "maintenance.strategy", "gc"], repo);
    // Git counts the loose objects of one folder, 17, to see whether it is time.
    for (let at = 0, found = 0; found < 4 && at < 5000; at++) {
      const text = `filler ${at}\n`;
      const oid = createHash("sha1").update(`blob ${text.length}\0${text}`).digest("hex");
      if (!oid.startsWith("17")) continue;
      found++;
      write(repo, "filler", text);
      git(["hash-object", "-w", "filler"], repo);
    }
    write(repo, "precious.txt", "only in the index\n");
    git(["add", "--", "precious.txt"], repo);
    fs.rmSync(path.join(repo, "precious.txt"));
    const oid = read(repo, "rev-parse", ":precious.txt");
    const stored = path.join(repo, ".git", "objects", oid.slice(0, 2), oid.slice(2));
    fs.chmodSync(stored, 0o644);
    fs.utimesSync(stored, 1_500_000_000, 1_500_000_000);
    await clickProposal(repo, changeTwo, "Shout two");
    expect(read(repo, "show", ":precious.txt")).toBe("only in the index");
  });

  it("commits beside a file that is still unmerged", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "b.txt", "base\n", "b");
    write(repo, "b.txt", "stashed\n");
    git(["stash"], repo);
    commit(repo, "b.txt", "other\n", "other");
    cp.spawnSync("git", ["stash", "pop"], { cwd: repo });
    const unmerged = read(repo, "ls-files", "--unmerged");
    expect(unmerged).not.toBe("");
    const { result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(result.warnings).toEqual([]);
    expect(read(repo, "show", "--format=", "--name-status")).toBe("M\ta.txt");
    expect(read(repo, "ls-files", "--unmerged")).toBe(unmerged);
    expect(read(repo, "diff", "--cached", "--name-only", "--diff-filter=u")).toBe("");
  });

  it("reports a commit that Git made before it failed", async () => {
    const { repo, head, window, id } = await shownCommit();
    // More output than a Git process may give: it is stopped after the commit.
    hookFile(repo, "post-commit", "head -c 80000000 /dev/zero");
    const result = await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(result.commit).toBe(headOf(repo));
    expect(read(repo, "rev-parse", "HEAD~1")).toBe(head);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "completed", commit: result.commit });
  });

  it("keeps a split index and staged work sound through the follow-up", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "b", "b\n", "b");
    git(["config", "core.splitIndex", "true"], repo);
    write(repo, "b", "staged\n");
    git(["add", "--", "b"], repo);
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    const { result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(result.indexFiles).toEqual([]);
    expect(read(repo, "diff", "--cached", "--name-status").trim()).toBe("M\tb");
    expect(readBytes(repo, "show", ":b").toString("utf8")).toBe("staged\n");
    git(["fsck"], repo);
  });

  it("shows a renamed file by diffing its two blobs, not the whole file", async () => {
    const repo = newRepo();
    const lines = Array.from({ length: 2000 }, (_, at) => `line ${at} of the module`);
    commit(repo, "old.ts", `${lines.join("\n")}\n`, "old");
    // Attributes that hide a file's diff match the blob names Git gives here, too.
    write(repo, ".git/info/attributes", "* -diff\n");
    await trust(repo);
    const files = [
      {
        oldPath: "old.ts",
        newPath: "new.ts",
        hunks: [
          {
            header: "@@ -10,3 +10,3 @@",
            lines: [` ${lines[9]}`, `-${lines[10]}`, "+line ten", ` ${lines[11]}`]
          }
        ]
      }
    ];
    const { window } = await clickProposal(repo, files, "Rename the module");
    const [shown] = window.page.shown[0].files;
    const total = shown.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
    expect(shown.hunks).toHaveLength(1);
    expect(total).toBeLessThan(20);
    const made = blobOf(repo, "new.ts").split("\n");
    expect(made).toHaveLength(2001);
    expect(made[10]).toBe("line ten");
  });

  it("commits a pure rename of a very large file without showing its contents", async () => {
    const repo = newRepo();
    fs.writeFileSync(path.join(repo, "p.bin"), Buffer.alloc(40 * 1024 * 1024, "abcdefgh\n"));
    git(["add", "--", "p.bin"], repo);
    git(["commit", "-m", "big"], repo);
    await trust(repo);
    const before = read(repo, "rev-parse", "HEAD:p.bin");
    const { window } = await clickProposal(
      repo,
      [{ oldPath: "p.bin", newPath: "img/p.bin", hunks: [] }],
      "Move the big file"
    );
    expect(window.page.shown[0].files[0].hunks).toEqual([]);
    expect(read(repo, "rev-parse", "HEAD:img/p.bin")).toBe(before);
  });

  it("refuses a shown diff that is too large for the page, in so many words", async () => {
    const tooMany = parseShownCommitFiles([
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        oldMode: "100644",
        newMode: "100644",
        baseOid: "a".repeat(40),
        baseMode: "100644",
        hunks: [
          {
            header: "@@ -0,0 +1,9001 @@",
            lines: Array.from({ length: 9001 }, () => "+x")
          }
        ]
      }
    ]);
    expect(typeof tooMany).toBe("string");
    expect(tooMany).toMatch(/too large to show.*9001 lines.*at most 8000 lines/);

    const repo = newRepo();
    const huge = "x".repeat(1_100_000);
    commit(repo, "a.txt", `${huge}\ntwo\nthree\n`, "a");
    await trust(repo);
    const { envelope } = await propose(repo, "Huge context", [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        hunks: [{ header: "@@ -2,2 +2,2 @@", lines: ["-two", "+TWO", " three"] }]
      }
    ]);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.message).toMatch(/too large to show.*at most.*1000000 characters/);
  });

  it.skipIf(process.platform !== "win32")(
    "still reports the commit when the temporary index cannot be removed",
    async () => {
      const { repo } = await trustedRepo();
      write(repo, "b.txt", "staged\n");
      git(["add", "--", "b.txt"], repo);
      // Holds the index open for a while, as a virus scanner may.
      fs.writeFileSync(
        path.join(repo, ".git", "hold.ps1"),
        "$n = $args[0]; $f = [System.IO.File]::Open($n, 'Open', 'Read', 'Read'); " +
          'Set-Content -Path "$n.held" -Value 1; Start-Sleep -Seconds 3; $f.Close()'
      );
      fs.writeFileSync(
        path.join(repo, ".git", "sign.sh"),
        [
          "#!/bin/sh",
          "cat >/dev/null",
          'P=$(cygpath -w "$PWD/$GIT_INDEX_FILE")',
          '(pwsh -NoProfile -File .git/hold.ps1 "$P" >/dev/null 2>&1 &)',
          'i=0; while [ ! -f "$GIT_INDEX_FILE.held" ] && [ $i -lt 100 ]; do sleep 0.2; i=$((i+1)); done',
          'echo "[GNUPG:] SIG_CREATED x" >&2',
          'printf -- "-----BEGIN PGP SIGNATURE-----\\nx\\n-----END PGP SIGNATURE-----\\n"',
          ""
        ].join("\n")
      );
      git(["config", "gpg.program", unix(path.join(repo, ".git", "sign.sh"))], repo);
      git(["config", "commit.gpgSign", "true"], repo);
      const { id, result } = await clickProposal(repo, changeTwo, "Shout two");
      expect(leftovers(repo)).toEqual([expect.stringMatching(/^ggl-/)]);
      expect(result.commit).toBe(headOf(repo));
      expect(read(repo, "cat-file", "commit", "HEAD")).toContain("BEGIN PGP SIGNATURE");
      expect(await outcomeOf(repo, id)).toMatchObject({
        state: "completed",
        commit: result.commit
      });
      await new Promise((resolve) => setTimeout(resolve, 3500));
    }
  );

  it("keeps the named identity but not dates left over in the environment", async () => {
    const { repo, window, id } = await shownCommit();
    vi.stubEnv("GIT_AUTHOR_NAME", "Env Author");
    vi.stubEnv("GIT_AUTHOR_EMAIL", "author@x");
    vi.stubEnv("GIT_COMMITTER_NAME", "Env Committer");
    vi.stubEnv("GIT_COMMITTER_EMAIL", "committer@x");
    vi.stubEnv("GIT_AUTHOR_DATE", "@1500000000 +0000");
    vi.stubEnv("GIT_COMMITTER_DATE", "@1500000000 +0000");
    await window.proposals.startCommit(id, { message: "Shout two", edited: false });
    expect(read(repo, "log", "-1", "--format=%an|%ae|%cn|%ce")).toBe(
      "Env Author|author@x|Env Committer|committer@x"
    );
    const now = Math.floor(Date.now() / 1000);
    const [authored, committed] = read(repo, "log", "-1", "--format=%at|%ct").split("|");
    expect(Math.abs(now - Number(authored))).toBeLessThan(3600);
    expect(Math.abs(now - Number(committed))).toBeLessThan(3600);
  });

  it("does not warn about the index when it already matches", async () => {
    const { repo } = await trustedRepo();
    hookFile(repo, "pre-commit", "echo generated > gen.md\ngit add gen.md");
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    const { window, result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(result.hookFiles).toEqual(["gen.md"]);
    expect(result.indexFiles).toEqual([]);
    expect(window.page.warnings).toEqual(["agentTools.commitProposal.hookChanged"]);
    expect(read(repo, "status", "--porcelain")).toBe("");
  });

  it("names a file or folder in HEAD as in the way, not as staged work", async () => {
    const over = newRepo();
    fs.mkdirSync(path.join(over, "src"));
    commit(over, "src/a", "a\n", "a");
    commit(over, "src/b", "b\n", "b");
    await trust(over);
    const { envelope } = await propose(over, "Over", [
      { oldPath: null, newPath: "src", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }] }
    ]);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.message).toMatch(/in the way/);
    expect(envelope.error?.message).not.toMatch(/staged work/);

    await openWindow([over]);
    const raw: CommitProposal = {
      commonDir: await canonicalizePath(path.join(over, ".git")),
      worktree: await canonicalizePath(over),
      head: headOf(over),
      branch: "refs/heads/main",
      message: "Over",
      files: [
        {
          oldPath: null,
          newPath: "src",
          oldMode: null,
          newMode: "100644",
          baseOid: null,
          baseMode: null,
          hunks: [{ header: "@@ -0,0 +1,1 @@", lines: ["+x"] }]
        }
      ]
    };
    expect(await sendRaw(raw)).toEqual({ refused: "plan" });
  });

  it("refuses a change of kind without hunks in so many words", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "l", "target\n", "l");
    const asLink = await propose(repo, "Link by kind only", [
      { oldPath: "l", newPath: "l", newMode: "120000", hunks: [] }
    ]);
    expect(asLink.envelope.ok).toBe(false);
    expect(asLink.envelope.error?.message).toMatch(/symbolic link/);
    expect(asLink.envelope.error?.message).not.toMatch(/No valid patches/);

    const other = newRepo();
    write(other, "seed", "target");
    const blob = read(other, "hash-object", "-w", "seed");
    fs.rmSync(path.join(other, "seed"));
    git(["update-index", "--add", "--cacheinfo", `120000,${blob},l`], other);
    git(["commit", "-m", "link"], other);
    await trust(other);
    const asFile = await propose(other, "File by kind only", [
      { oldPath: "l", newPath: "l", newMode: "100644", hunks: [] }
    ]);
    expect(asFile.envelope.ok).toBe(false);
    expect(asFile.envelope.error?.message).toMatch(/symbolic link/);
    expect(asFile.envelope.error?.message).not.toMatch(/No valid patches/);
  });

  it("reports the proposed commit when a post-commit hook makes a second one", async () => {
    const { repo } = await trustedRepo();
    commit(repo, "LOG", "l\n", "log");
    hookFile(
      repo,
      "post-commit",
      '[ -n "$AGAIN" ] && exit 0\nexport AGAIN=1\necho more >> LOG\ngit add LOG\ngit commit -qm "auto log"'
    );
    write(repo, "a.txt", LINES.replace("two", "TWO"));
    const { id, result } = await clickProposal(repo, changeTwo, "Shout two");
    expect(read(repo, "log", "--format=%s").split("\n").slice(0, 2)).toEqual([
      "auto log",
      "Shout two"
    ]);
    expect(result.commit).toBe(read(repo, "rev-parse", "HEAD~1"));
    expect(result.commit).not.toBe(headOf(repo));
    expect(result.messageChanged).toBe(false);
    expect(result.indexFiles).toEqual([]);
    expect(await outcomeOf(repo, id)).toMatchObject({ state: "completed", commit: result.commit });
    expect(read(repo, "status", "--porcelain")).toBe("");
  });
});
