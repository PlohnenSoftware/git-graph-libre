// SPDX-License-Identifier: AGPL-3.0-or-later
import * as cp from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { commitFixup, loadFixupDialogInfo } from "@/backend/actions/commit";
import { runInteractiveRebase } from "@/backend/actions/rebaseInteractive";
import { loadRebaseRange } from "@/backend/queries/rebaseRange";
import { arrangeAutosquash } from "@/backend/rebase/autosquash";

/**
 * Real-Git tests for fixup/squash/reword/amend commit creation (F2-06),
 * `loadFixupDialogInfo`, and `rebase.autoSquash` config reading.
 *
 * Every repository is a throwaway temporary directory with an isolated global
 * config (`commit.gpgsign=false` inside the temp repo only).
 */

const tempDirs: string[] = [];
const savedEnv: Record<string, string | undefined> = {};
const isolatedEnv: Record<string, string> = {};

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(args: string[], cwd: string, env: Record<string, string> = {}): string {
  return cp.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...isolatedEnv, ...env }
  });
}

function makeRepo(prefix = "ggl-fixup-"): { dir: string; hashes: string[] } {
  const dir = tempDir(prefix);
  git(["init", "-q", "-b", "main"], dir);
  git(["config", "user.name", "Fixture"], dir);
  git(["config", "user.email", "fixture@example.test"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  git(["config", "tag.gpgsign", "false"], dir);
  const hashes: string[] = [];
  for (const [name, msg] of [
    ["base", "Initial base"],
    ["alpha", "Alpha feature\n\nAlpha body"],
    ["beta", "Beta feature"]
  ]) {
    fs.writeFileSync(path.join(dir, `${name}.txt`), `${name}\n`);
    git(["add", `${name}.txt`], dir);
    git(["commit", "-q", "-m", msg], dir);
    hashes.push(git(["rev-parse", "HEAD"], dir).trim());
  }
  return { dir, hashes };
}

function headMessage(dir: string): string {
  return git(["log", "-1", "--format=%B", "HEAD"], dir).trim();
}

function gitDirOf(dir: string): string {
  const out = git(["rev-parse", "--git-dir"], dir).trim();
  return path.isAbsolute(out) ? out : path.join(dir, out);
}

beforeAll(() => {
  const emptyConfig = path.join(tempDir("ggl-fixup-env-"), "gitconfig");
  fs.writeFileSync(emptyConfig, "");
  const overrides: Record<string, string> = {
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0"
  };
  for (const [key, value] of Object.entries(overrides)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
    isolatedEnv[key] = value;
  }
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("commitFixup", () => {
  it("creates a fixup! commit with staged changes and optional extra note", async () => {
    const { dir, hashes } = makeRepo();
    const alpha = hashes[1];

    fs.writeFileSync(path.join(dir, "alpha.txt"), "alpha fixed\n");
    git(["add", "alpha.txt"], dir);
    await commitFixup(simpleGit(dir), {
      repo: dir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "fixup"
    });
    expect(headMessage(dir)).toBe("fixup! Alpha feature");

    fs.writeFileSync(path.join(dir, "alpha.txt"), "alpha fixed 2\n");
    git(["add", "alpha.txt"], dir);
    await commitFixup(simpleGit(dir), {
      repo: dir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "fixup",
      message: "extra context"
    });
    expect(headMessage(dir)).toBe("fixup! Alpha feature\n\nextra context");
  });

  it("refuses fixup and squash when nothing is staged", async () => {
    const { dir, hashes } = makeRepo();
    const alpha = hashes[1];

    await expect(
      commitFixup(simpleGit(dir), {
        repo: dir,
        binary: "git",
        target: alpha,
        reference: "subject",
        kind: "fixup"
      })
    ).rejects.toThrow();
    await expect(
      commitFixup(simpleGit(dir), {
        repo: dir,
        binary: "git",
        target: alpha,
        reference: "subject",
        kind: "squash"
      })
    ).rejects.toThrow();
  });

  it("creates a squash! commit with and without an additional message", async () => {
    const { dir, hashes } = makeRepo();
    const alpha = hashes[1];

    fs.writeFileSync(path.join(dir, "alpha.txt"), "alpha sq1\n");
    git(["add", "alpha.txt"], dir);
    await commitFixup(simpleGit(dir), {
      repo: dir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "squash",
      message: "Added edge-case handling"
    });
    expect(headMessage(dir)).toBe("squash! Alpha feature\n\nAdded edge-case handling");

    fs.writeFileSync(path.join(dir, "alpha.txt"), "alpha sq2\n");
    git(["add", "alpha.txt"], dir);
    await commitFixup(simpleGit(dir), {
      repo: dir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "squash"
    });
    expect(headMessage(dir)).toBe("squash! Alpha feature");
  });

  it("creates an empty amend! commit for reword even with no staged changes, and leaves staged changes untouched", async () => {
    const { dir, hashes } = makeRepo();
    const alpha = hashes[1];

    // No staged changes: creates empty amend! commit with the new message.
    await commitFixup(simpleGit(dir), {
      repo: dir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "reword",
      message: "Alpha feature (renamed)\n\nUpdated body"
    });
    expect(headMessage(dir)).toBe(
      "amend! Alpha feature\n\nAlpha feature (renamed)\n\nUpdated body"
    );
    expect(git(["show", "--stat", "--format=", "HEAD"], dir).trim()).toBe("");

    // Staged changes present: --fixup=reword: creates an empty commit and preserves staged files.
    fs.writeFileSync(path.join(dir, "staged.txt"), "keep staged\n");
    git(["add", "staged.txt"], dir);
    await commitFixup(simpleGit(dir), {
      repo: dir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "reword",
      message: "Second reword"
    });
    expect(headMessage(dir)).toBe("amend! Alpha feature\n\nSecond reword");
    expect(git(["diff", "--cached", "--name-only"], dir).trim()).toBe("staged.txt");
    // Temp message files cleaned up.
    const leftover = fs
      .readdirSync(gitDirOf(dir))
      .filter((name) => name.startsWith("ggl-fixup-msg-"));
    expect(leftover).toEqual([]);
  });

  it("creates an amend! commit with staged changes (and never passes -m with amend:)", async () => {
    const { dir, hashes } = makeRepo();
    const alpha = hashes[1];

    fs.writeFileSync(path.join(dir, "alpha.txt"), "amended content\n");
    git(["add", "alpha.txt"], dir);
    await commitFixup(simpleGit(dir), {
      repo: dir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "amend",
      message: "Alpha amended title\n\nAmended body"
    });
    expect(headMessage(dir)).toBe("amend! Alpha feature\n\nAlpha amended title\n\nAmended body");
    expect(git(["show", "--name-only", "--format=", "HEAD"], dir).trim()).toBe("alpha.txt");
  });

  it("rejects empty reword messages, non-hash targets and invalid kinds before invoking Git", async () => {
    const { dir, hashes } = makeRepo();
    const alpha = hashes[1];

    await expect(
      commitFixup(simpleGit(dir), {
        repo: dir,
        binary: "git",
        target: alpha,
        reference: "subject",
        kind: "reword",
        message: "   \n "
      })
    ).rejects.toThrow("Commit message is required.");
    await expect(
      commitFixup(simpleGit(dir), {
        repo: dir,
        binary: "git",
        target: "--amend",
        reference: "subject",
        kind: "fixup"
      })
    ).rejects.toThrow("is not a full commit hash");
    await expect(
      commitFixup(simpleGit(dir), {
        repo: dir,
        binary: "git",
        target: alpha,
        reference: "subject",
        kind: "invalid" as never
      })
    ).rejects.toThrow("Fixup commit kind");
  });

  it("works in a linked worktree and autosquashes a non-HEAD fixup through F2-01b", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-wt-main-");
    const [base, alpha] = hashes;
    const wtDir = path.join(tempDir("ggl-fixup-wt-linked-"), "linked");
    git(["worktree", "add", "-q", "-b", "topic", wtDir], dir);

    // Fixup + reword targeting non-HEAD commit alpha inside the linked worktree.
    fs.writeFileSync(path.join(wtDir, "alpha.txt"), "alpha patched\n");
    git(["add", "alpha.txt"], wtDir);
    await commitFixup(simpleGit(wtDir), {
      repo: wtDir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "fixup"
    });
    await commitFixup(simpleGit(wtDir), {
      repo: wtDir,
      binary: "git",
      target: alpha,
      reference: "subject",
      kind: "reword",
      message: "Alpha final title"
    });

    const range = await loadRebaseRange(simpleGit(wtDir), { repo: wtDir, base });
    expect(range.error).toBeNull();
    const arranged = arrangeAutosquash(range.commits);
    const result = await runInteractiveRebase(simpleGit(wtDir), {
      repo: wtDir,
      binary: "git",
      base,
      entries: arranged,
      rangeHashes: range.commits.map((c) => c.hash)
    });
    expect(result.outcome).toBe("completed");
    expect(
      git(["log", "--reverse", "--format=%s", `${base}..HEAD`], wtDir)
        .trim()
        .split("\n")
    ).toEqual(["Alpha final title", "Beta feature"]);
    expect(fs.readFileSync(path.join(wtDir, "alpha.txt"), "utf8")).toBe("alpha patched\n");
  });
});

/**
 * A hash reference writes the commit's own abbreviated hash after the marker
 * instead of its subject, as in `fixup! 3f2a9c1d`. Git's autosquash matches a
 * marker "if the ... refers to the commit's hash", so two commits that share a
 * subject cannot be confused. The match goes stale once the target's own hash
 * changes, which an amend or a rebase does, and a subject reference survives a
 * rebase; the last test of this suite pins that, which is why both exist.
 */
describe("commitFixup with a hash reference", () => {
  type FixupInput = Parameters<typeof commitFixup>[1];
  const byHash = (
    dir: string,
    target: string,
    rest: Pick<FixupInput, "kind"> & Partial<FixupInput>
  ): FixupInput => ({ repo: dir, binary: "git", target, reference: "hash", ...rest });
  const stage = (dir: string, content: string) => {
    fs.writeFileSync(path.join(dir, "alpha.txt"), content);
    git(["add", "alpha.txt"], dir);
  };

  it("writes fixup! and squash! subjects that name the commit by its hash", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-");
    const alpha = hashes[1];
    const short = alpha.slice(0, 8);

    stage(dir, "alpha fixed\n");
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "fixup" }));
    expect(headMessage(dir)).toBe(`fixup! ${short}`);

    stage(dir, "alpha fixed 2\n");
    await commitFixup(
      simpleGit(dir),
      byHash(dir, alpha, { kind: "fixup", message: "extra context" })
    );
    expect(headMessage(dir)).toBe(`fixup! ${short}\n\nextra context`);

    stage(dir, "alpha squashed\n");
    await commitFixup(
      simpleGit(dir),
      byHash(dir, alpha, { kind: "squash", message: "Added edge-case handling" })
    );
    expect(headMessage(dir)).toBe(`squash! ${short}\n\nAdded edge-case handling`);
  });

  it("refuses fixup and squash when nothing is staged", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-empty-");
    await expect(
      commitFixup(simpleGit(dir), byHash(dir, hashes[1], { kind: "fixup" }))
    ).rejects.toThrow();
    await expect(
      commitFixup(simpleGit(dir), byHash(dir, hashes[1], { kind: "squash" }))
    ).rejects.toThrow();
  });

  it("writes an empty amend! commit for reword and leaves staged changes untouched", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-reword-");
    const alpha = hashes[1];
    const short = alpha.slice(0, 8);

    await commitFixup(
      simpleGit(dir),
      byHash(dir, alpha, { kind: "reword", message: "Alpha feature (renamed)\n\nUpdated body" })
    );
    expect(headMessage(dir)).toBe(`amend! ${short}\n\nAlpha feature (renamed)\n\nUpdated body`);
    expect(git(["show", "--stat", "--format=", "HEAD"], dir).trim()).toBe("");

    fs.writeFileSync(path.join(dir, "staged.txt"), "keep staged\n");
    git(["add", "staged.txt"], dir);
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "reword", message: "Second" }));
    expect(headMessage(dir)).toBe(`amend! ${short}\n\nSecond`);
    expect(git(["diff", "--cached", "--name-only"], dir).trim()).toBe("staged.txt");
    // No message file is needed, so none is left behind.
    expect(
      fs.readdirSync(gitDirOf(dir)).filter((name) => name.startsWith("ggl-fixup-msg-"))
    ).toEqual([]);
  });

  it("writes an amend! commit with staged changes, carrying the original message when none is given", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-amend-");
    const alpha = hashes[1];
    const short = alpha.slice(0, 8);

    stage(dir, "amended content\n");
    await commitFixup(
      simpleGit(dir),
      byHash(dir, alpha, { kind: "amend", message: "Alpha amended title\n\nAmended body" })
    );
    expect(headMessage(dir)).toBe(`amend! ${short}\n\nAlpha amended title\n\nAmended body`);
    expect(git(["show", "--name-only", "--format=", "HEAD"], dir).trim()).toBe("alpha.txt");

    stage(dir, "amended again\n");
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "amend" }));
    expect(headMessage(dir)).toBe(`amend! ${short}\n\nAlpha feature\n\nAlpha body`);
  });

  it("follows shortHashLength, with the graph's eight characters as the default", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-length-");
    const alpha = hashes[1];

    stage(dir, "one\n");
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "fixup", shortHashLength: 12 }));
    expect(headMessage(dir)).toBe(`fixup! ${alpha.slice(0, 12)}`);

    stage(dir, "two\n");
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "fixup" }));
    expect(headMessage(dir)).toBe(`fixup! ${alpha.slice(0, 8)}`);
  });

  it("lengthens a hash that would also name another object", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-clash-");
    const alpha = hashes[1];
    // Four digits is the shortest abbreviation Git allows. A loose object that
    // shares the commit's first four digits makes them ambiguous, so a bare
    // substring of the hash could name either one when the rebase runs.
    const prefix = alpha.slice(0, 4);
    const blobFile = path.join(tempDir("ggl-fixup-hash-blob-"), "blob.txt");
    let found = false;
    for (let attempt = 0; attempt < 1_000_000 && !found; attempt++) {
      const content = `clash ${attempt}\n`;
      const body = `blob ${Buffer.byteLength(content)}\0${content}`;
      if (crypto.createHash("sha1").update(body).digest("hex").startsWith(prefix)) {
        fs.writeFileSync(blobFile, content);
        found = true;
      }
    }
    expect(found).toBe(true);
    git(["hash-object", "-w", blobFile], dir);

    stage(dir, "clash\n");
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "fixup", shortHashLength: 4 }));
    const reference = headMessage(dir).replace("fixup! ", "");
    expect(reference.length).toBeGreaterThan(4);
    expect(alpha.startsWith(reference)).toBe(true);
    expect(git(["rev-parse", "--verify", `${reference}^{commit}`], dir).trim()).toBe(alpha);
  });

  it("rejects an unknown reference before invoking Git", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-invalid-");
    await expect(
      commitFixup(
        simpleGit(dir),
        byHash(dir, hashes[1], { kind: "fixup", reference: "nope" as never })
      )
    ).rejects.toThrow("Fixup reference");
  });

  it("is recognized by Git's own autosquash", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-git-");
    const [base, alpha] = hashes;

    stage(dir, "alpha patched\n");
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "fixup" }));
    await commitFixup(
      simpleGit(dir),
      byHash(dir, alpha, { kind: "reword", message: "Alpha final title" })
    );

    git(["rebase", "-i", "--autosquash", base], dir, {
      GIT_SEQUENCE_EDITOR: "true",
      GIT_EDITOR: "true"
    });
    expect(
      git(["log", "--reverse", "--format=%s", `${base}..HEAD`], dir)
        .trim()
        .split("\n")
    ).toEqual(["Alpha final title", "Beta feature"]);
    expect(fs.readFileSync(path.join(dir, "alpha.txt"), "utf8")).toBe("alpha patched\n");
  });

  it("is arranged by the extension's own autosquash too", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-hash-ext-");
    const [base, alpha] = hashes;

    stage(dir, "alpha patched\n");
    await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "fixup" }));
    await commitFixup(
      simpleGit(dir),
      byHash(dir, alpha, { kind: "reword", message: "Alpha final title" })
    );

    const range = await loadRebaseRange(simpleGit(dir), { repo: dir, base });
    expect(range.error).toBeNull();
    const result = await runInteractiveRebase(simpleGit(dir), {
      repo: dir,
      binary: "git",
      base,
      entries: arrangeAutosquash(range.commits),
      rangeHashes: range.commits.map((c) => c.hash)
    });
    expect(result.outcome).toBe("completed");
    expect(
      git(["log", "--reverse", "--format=%s", `${base}..HEAD`], dir)
        .trim()
        .split("\n")
    ).toEqual(["Alpha final title", "Beta feature"]);
  });

  it("goes stale when the target is rebased first, where a subject reference survives", async () => {
    // Rebase onto a changed base, then autosquash: the rebase rewrites the
    // target, so its hash is new and a marker that names the old one no longer
    // finds it. A marker that names the subject still does.
    const subjectsAfterRebase = async (reference: "hash" | "subject") => {
      const { dir, hashes } = makeRepo(`ggl-fixup-stale-${reference}-`);
      const [base, alpha] = hashes;
      stage(dir, "alpha patched\n");
      await commitFixup(simpleGit(dir), byHash(dir, alpha, { kind: "fixup", reference }));
      git(["checkout", "-q", "-b", "side", base], dir);
      fs.writeFileSync(path.join(dir, "upstream.txt"), "upstream\n");
      git(["add", "upstream.txt"], dir);
      git(["commit", "-q", "-m", "Upstream change"], dir);
      git(["checkout", "-q", "main"], dir);
      git(["rebase", "-q", "side"], dir);
      git(["rebase", "-q", "-i", "--autosquash", "side"], dir, {
        GIT_SEQUENCE_EDITOR: "true",
        GIT_EDITOR: "true"
      });
      return git(["log", "--reverse", "--format=%s", "side..HEAD"], dir).trim().split("\n");
    };

    expect(await subjectsAfterRebase("subject")).toEqual(["Alpha feature", "Beta feature"]);
    expect(await subjectsAfterRebase("hash")).toEqual([
      "Alpha feature",
      "Beta feature",
      expect.stringMatching(/^fixup! [0-9a-f]{8}$/)
    ]);
  });
});

describe("loadFixupDialogInfo and rebase.autoSquash config", () => {
  it("reports staged file count, the target's abbreviated hash and its full message", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-info-");
    const alpha = hashes[1];

    const clean = await loadFixupDialogInfo(simpleGit(dir), { repo: dir, target: alpha });
    expect(clean).toEqual({
      stagedCount: 0,
      targetShortHash: alpha.slice(0, 8),
      targetSubject: "Alpha feature",
      targetMessage: "Alpha feature\n\nAlpha body",
      error: null
    });

    const longer = await loadFixupDialogInfo(simpleGit(dir), {
      repo: dir,
      target: alpha,
      shortHashLength: 12
    });
    expect(longer.targetShortHash).toBe(alpha.slice(0, 12));

    fs.writeFileSync(path.join(dir, "alpha.txt"), "changed\n");
    fs.writeFileSync(path.join(dir, "new.txt"), "new\n");
    fs.writeFileSync(path.join(dir, "untracked.txt"), "ignored\n");
    git(["add", "alpha.txt", "new.txt"], dir);

    const staged = await loadFixupDialogInfo(simpleGit(dir), { repo: dir, target: alpha });
    expect(staged.stagedCount).toBe(2);
    expect(staged.targetSubject).toBe("Alpha feature");
    expect(staged.error).toBeNull();
  });

  it("reads rebase.autoSquash from Git config in loadRebaseRange", async () => {
    const { dir, hashes } = makeRepo("ggl-fixup-cfg-");
    const base = hashes[0];

    const unsetRange = await loadRebaseRange(simpleGit(dir), { repo: dir, base });
    expect(unsetRange.autoSquash).toBeNull();

    git(["config", "rebase.autoSquash", "true"], dir);
    const trueRange = await loadRebaseRange(simpleGit(dir), { repo: dir, base });
    expect(trueRange.autoSquash).toBe(true);

    git(["config", "rebase.autoSquash", "false"], dir);
    const falseRange = await loadRebaseRange(simpleGit(dir), { repo: dir, base });
    expect(falseRange.autoSquash).toBe(false);
  });
});
