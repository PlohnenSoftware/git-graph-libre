// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import {
  executedCommands,
  openDialogResults,
  resetVscodeMock,
  shownOpenDialogs
} from "@tests/webview/__mocks__/vscode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AvatarManager } from "@/avatarManager";
import { createSimpleGit, type GitClient } from "@/backend/gitClient";
import type { Config } from "@/config";
import { registerMessageHandlers } from "@/extension/messageHandler";
import type { RepoManager } from "@/extension/repoManager";
import type { WebviewBridge } from "@/extension/webviewBridge";
import type { ExtensionState } from "@/extensionState";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { RequestMessage, ResponseMessage } from "@/types";

const closeEngineRepository = vi.hoisted(() => vi.fn());
vi.mock("@/backend/engine/index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/engine/index")>()),
  closeEngineRepository
}));

const temporaryDirs: string[] = [];

beforeEach(() => {
  resetVscodeMock();
  closeEngineRepository.mockClear();
});

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A repository whose worktree `feat` (a path with a space and an accent) is a known repository. */
function setup(gitBinary = "git") {
  const repo = makeRepo();
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-wt-"));
  temporaryDirs.push(repo, parent);
  git(["branch", "feat"], repo);
  const featPath = path.join(parent, "wt feat é");
  git(["worktree", "add", featPath, "feat"], repo);

  const known = new Set([repo, featPath]);
  const removeRepo = vi.fn((repoPath: string) => known.delete(repoPath));
  const setRepoState = vi.fn((repoPath: string) => known.add(repoPath));
  const sendRepos = vi.fn();
  const handlers = new Map<string, (msg: RequestMessage) => void | Promise<void>>();
  const posts: ResponseMessage[] = [];
  const bridge = {
    post: (msg: ResponseMessage) => posts.push(msg),
    onMessage: (command: string, handler: (msg: RequestMessage) => void | Promise<void>) => {
      handlers.set(command, handler);
    }
  } as unknown as WebviewBridge;
  registerMessageHandlers(bridge, {
    config: {
      gitPath: () => gitBinary,
      useMailmap: () => false,
      backend: () => "git-cli",
      showWorktreeChanges: () => false
    } as unknown as Config,
    gitClient: {
      getInstance: () => createSimpleGit({ baseDir: repo, allowWorktreeDirFlag: true })
    } as unknown as GitClient,
    repoManager: {
      getRepos: () => Object.fromEntries([...known].map((repoPath) => [repoPath, {}])),
      removeRepo,
      setRepoState,
      sendRepos
    } as unknown as RepoManager,
    extensionState: {} as ExtensionState,
    avatarManager: { fetchAvatarImage: vi.fn() } as unknown as AvatarManager,
    repoFileWatcher: {
      mute: vi.fn(),
      unmute: vi.fn(),
      start: vi.fn()
    } as unknown as RepoFileWatcher
  });
  return { repo, parent, featPath, known, handlers, posts, removeRepo, setRepoState, sendRepos };
}

describe("worktree handlers", () => {
  it("creating a worktree runs it in the fixture and answers with a clean status", async () => {
    const { repo, parent, handlers, posts } = setup();
    const target = path.join(parent, "wt created é");

    await handlers.get("addWorktree")?.({
      command: "addWorktree",
      repo,
      path: target,
      branch: null,
      newBranch: "created",
      startPoint: "main",
      detach: false,
      lockReason: null
    });

    expect(posts).toEqual([{ command: "addWorktree", status: null }]);
    expect(fs.existsSync(path.join(target, "f"))).toBe(true);
    const listed = cp.execFileSync("git", ["worktree", "list", "--porcelain"], {
      cwd: repo,
      encoding: "utf8"
    });
    expect(listed).toContain("branch refs/heads/created");
  });

  it("a refused creation reports where the branch is checked out, and creates nothing", async () => {
    const { repo, parent, featPath, handlers, posts } = setup();
    const target = path.join(parent, "wt refused");

    await handlers.get("addWorktree")?.({
      command: "addWorktree",
      repo,
      path: target,
      branch: "feat",
      newBranch: null,
      startPoint: null,
      detach: false,
      lockReason: null
    });

    expect(posts[0]).toMatchObject({ command: "addWorktree" });
    expect((posts[0] as { status: string | null }).status).toContain(featPath);
    expect(fs.existsSync(target)).toBe(false);
  });

  it("removing a worktree closes its engine handle and drops a known repository", async () => {
    const { repo, featPath, handlers, posts, removeRepo, sendRepos } = setup();

    await handlers.get("removeWorktree")?.({
      command: "removeWorktree",
      repo,
      path: featPath,
      force: false,
      unlock: false
    });

    expect(posts).toEqual([{ command: "removeWorktree", status: null }]);
    expect(fs.existsSync(featPath)).toBe(false);
    expect(removeRepo).toHaveBeenCalledWith(featPath);
    expect(removeRepo).not.toHaveBeenCalledWith(repo);
    expect(closeEngineRepository).toHaveBeenCalledWith(featPath);
    expect(sendRepos).toHaveBeenCalled();
  });

  it("a refused removal reports the error and keeps the handle open", async () => {
    const { repo, featPath, handlers, posts, removeRepo } = setup();
    fs.writeFileSync(path.join(featPath, "unsaved.txt"), "work");

    await handlers.get("removeWorktree")?.({
      command: "removeWorktree",
      repo,
      path: featPath,
      force: false,
      unlock: false
    });

    expect(posts[0]).toMatchObject({ command: "removeWorktree" });
    expect((posts[0] as { status: string | null }).status).not.toBeNull();
    expect(fs.existsSync(path.join(featPath, "unsaved.txt"))).toBe(true);
    expect(removeRepo).not.toHaveBeenCalled();
    expect(closeEngineRepository).not.toHaveBeenCalled();
  });

  it("locks and unlocks a worktree through the handlers, with a reason", async () => {
    const { repo, featPath, handlers, posts } = setup();

    await handlers.get("lockWorktree")?.({
      command: "lockWorktree",
      repo,
      path: featPath,
      reason: "keep é"
    });
    expect(posts[0]).toEqual({ command: "lockWorktree", status: null });
    expect(
      cp.execFileSync("git", ["worktree", "list", "--porcelain", "-z"], {
        cwd: repo,
        encoding: "utf8"
      })
    ).toContain("locked keep é\0");

    await handlers.get("unlockWorktree")?.({ command: "unlockWorktree", repo, path: featPath });

    expect(posts).toEqual([
      { command: "lockWorktree", status: null },
      { command: "unlockWorktree", status: null }
    ]);
    expect(
      cp.execFileSync("git", ["worktree", "list", "--porcelain", "-z"], {
        cwd: repo,
        encoding: "utf8"
      })
    ).not.toContain("locked");
  });

  it("moving a worktree closes its old handle, and the repository list follows the new path", async () => {
    const { repo, parent, featPath, handlers, posts, removeRepo, setRepoState, sendRepos } =
      setup();
    const target = path.join(parent, "moved é dir");

    await handlers.get("moveWorktree")?.({
      command: "moveWorktree",
      repo,
      path: featPath,
      newPath: target
    });

    expect(posts).toEqual([{ command: "moveWorktree", status: null }]);
    expect(fs.existsSync(target)).toBe(true);
    expect(removeRepo).toHaveBeenCalledWith(featPath);
    expect(setRepoState).toHaveBeenCalledTimes(1);
    expect(fs.realpathSync(setRepoState.mock.calls[0][0])).toBe(fs.realpathSync(target));
    expect(closeEngineRepository).toHaveBeenCalledWith(featPath);
    expect(sendRepos).toHaveBeenCalled();
  });

  it("moving an unknown worktree only closes its old handle", async () => {
    const { repo, parent, featPath, known, handlers, removeRepo, setRepoState } = setup();
    known.delete(featPath);

    await handlers.get("moveWorktree")?.({
      command: "moveWorktree",
      repo,
      path: featPath,
      newPath: path.join(parent, "moved unknown")
    });

    expect(removeRepo).not.toHaveBeenCalled();
    expect(setRepoState).not.toHaveBeenCalled();
    expect(closeEngineRepository).toHaveBeenCalledWith(featPath);
  });

  it("a refused move of a locked worktree keeps the handle and the repository", async () => {
    const { repo, parent, featPath, handlers, posts, removeRepo } = setup();
    git(["worktree", "lock", "--reason", "usb", featPath], repo);

    await handlers.get("moveWorktree")?.({
      command: "moveWorktree",
      repo,
      path: featPath,
      newPath: path.join(parent, "moved locked")
    });

    expect((posts[0] as { status: string | null }).status).toContain("Unlock it before moving it");
    expect(fs.existsSync(featPath)).toBe(true);
    expect(removeRepo).not.toHaveBeenCalled();
    expect(closeEngineRepository).not.toHaveBeenCalled();
  });

  it("pruning closes the handles of the entries it removed", async () => {
    const { repo, featPath, handlers, posts, removeRepo } = setup();
    fs.rmSync(featPath, { recursive: true });

    await handlers.get("pruneWorktrees")?.({ command: "pruneWorktrees", repo });

    expect(posts).toEqual([{ command: "pruneWorktrees", status: null }]);
    expect(removeRepo).toHaveBeenCalledWith(featPath);
    expect(closeEngineRepository).toHaveBeenCalledWith(featPath);
  });

  it("repair asks for the new folder, and a cancelled picker changes nothing", async () => {
    const { repo, parent, featPath, handlers, posts } = setup();
    const moved = path.join(parent, "moved é");
    fs.renameSync(featPath, moved);

    openDialogResults.push(undefined);
    await handlers.get("repairWorktree")?.({
      command: "repairWorktree",
      repo,
      path: featPath,
      newPath: null
    });
    expect(posts.at(-1)).toEqual({ command: "repairWorktree", status: null });
    expect(simpleGitList(repo)).toContain("prunable");

    openDialogResults.push([{ fsPath: moved } as never]);
    await handlers.get("repairWorktree")?.({
      command: "repairWorktree",
      repo,
      path: featPath,
      newPath: null
    });
    expect(posts.at(-1)).toEqual({ command: "repairWorktree", status: null });
    expect(simpleGitList(repo)).not.toContain("prunable");
  });

  it("answers pickFolder with the folder picked, or null when the picker is cancelled (W22F)", async () => {
    const { posts, handlers } = setup();

    openDialogResults.push([{ fsPath: "/picked/folder" } as never]);
    await handlers.get("pickFolder")?.({
      command: "pickFolder",
      requestId: 7,
      purpose: "createWorktree"
    });
    expect(posts.at(-1)).toEqual({ command: "pickFolder", requestId: 7, path: "/picked/folder" });
    expect(shownOpenDialogs.at(-1)).toMatchObject({
      title: "Choose the folder for the new worktree",
      openLabel: "Choose Folder"
    });

    openDialogResults.push(undefined);
    await handlers.get("pickFolder")?.({
      command: "pickFolder",
      requestId: 8,
      purpose: "createWorktree"
    });
    expect(posts.at(-1)).toEqual({ command: "pickFolder", requestId: 8, path: null });
  });

  it("titles the folder picker for the Move Worktree dialog that asked", async () => {
    const { posts, handlers } = setup();

    openDialogResults.push([{ fsPath: "/picked/parent" } as never]);
    await handlers.get("pickFolder")?.({
      command: "pickFolder",
      requestId: 9,
      purpose: "moveWorktree"
    });
    expect(posts.at(-1)).toEqual({ command: "pickFolder", requestId: 9, path: "/picked/parent" });
    // Picking only fills the dialog's field, so the button chooses a folder;
    // it does not promise the move itself.
    expect(shownOpenDialogs.at(-1)).toMatchObject({
      title: "Choose the folder to move the worktree into",
      openLabel: "Choose Folder"
    });
  });

  it("forwards each open message to its hidden command, which re-lists first (W31)", async () => {
    const { repo, featPath, handlers, posts } = setup();

    await handlers.get("openWorktree")?.({
      command: "openWorktree",
      repo,
      path: featPath,
      newWindow: true
    });
    await handlers.get("addWorktreeToWorkspace")?.({
      command: "addWorktreeToWorkspace",
      repo,
      path: featPath
    });
    await handlers.get("revealWorktree")?.({ command: "revealWorktree", repo, path: featPath });
    await handlers.get("switchGraphToWorktree")?.({
      command: "switchGraphToWorktree",
      repo,
      path: featPath
    });

    expect(executedCommands).toEqual([
      [
        "git-graph-libre.openWorktree",
        { command: "openWorktree", repo, path: featPath, newWindow: true }
      ],
      [
        "git-graph-libre.addWorktreeToWorkspace",
        { command: "addWorktreeToWorkspace", repo, path: featPath }
      ],
      ["git-graph-libre.revealWorktree", { command: "revealWorktree", repo, path: featPath }],
      [
        "git-graph-libre.switchGraphToWorktree",
        { command: "switchGraphToWorktree", repo, path: featPath }
      ]
    ]);
    expect(posts).toEqual([
      { command: "openWorktree", status: null },
      { command: "addWorktreeToWorkspace", status: null },
      { command: "revealWorktree", status: null },
      { command: "switchGraphToWorktree", status: null }
    ]);
  });

  it.each([
    ["git", "clean"],
    ["no-such-git", "unknown"]
  ])("reads the popup's statuses with the configured binary, here %s", async (binary, state) => {
    const { repo, featPath, handlers, posts } = setup(binary);

    await handlers.get("worktreeStatus")?.({
      command: "worktreeStatus",
      repo,
      paths: [featPath],
      requestId: 5
    });

    // The handler reads in the background (WT2), so the answer lands after it returns.
    const statuses = { [featPath]: { state, count: 0, truncated: false } };
    await vi.waitFor(() =>
      expect(posts).toEqual([{ command: "worktreeStatus", requestId: 5, repo, statuses }])
    );
  });

  it("answers the changes query with the files a forced removal would delete", async () => {
    const { repo, featPath, handlers, posts } = setup();
    fs.writeFileSync(path.join(featPath, "unsaved.txt"), "work");

    await handlers.get("worktreeChanges")?.({
      command: "worktreeChanges",
      repo,
      path: featPath,
      requestId: 4
    });

    expect(posts).toEqual([
      {
        command: "worktreeChanges",
        requestId: 4,
        path: featPath,
        files: ["unsaved.txt"],
        truncated: false,
        error: null
      }
    ]);
  });
});

function simpleGitList(repo: string): string {
  return cp.execFileSync("git", ["worktree", "list", "--porcelain"], {
    cwd: repo,
    encoding: "utf8"
  });
}
