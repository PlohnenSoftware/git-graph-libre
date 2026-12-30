// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import type { SimpleGit } from "simple-git";

import { parseWorktreeList } from "@/backend/queries/worktrees";
import type { ActionPayload, GitPushBranchMode } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { isMissingRemoteRefError, loadRemoteNames } from "@/backend/utils/remoteRefs";
import { mapSequential } from "@/backend/utils/sequential";

type ActionInput<T extends keyof ActionPayloadByCommand> = ActionPayloadByCommand[T] & {
  repo?: string | null;
};
type ActionPayloadByCommand = {
  deleteRemoteBranch: ActionPayload<"deleteRemoteBranch">;
  deleteRemoteTrackingBranch: ActionPayload<"deleteRemoteTrackingBranch">;
  fetchIntoLocalBranch: ActionPayload<"fetchIntoLocalBranch">;
  pullBranch: ActionPayload<"pullBranch">;
  pushBranch: ActionPayload<"pushBranch">;
  updateBranchFromUpstream: ActionPayload<"updateBranchFromUpstream">;
};

type TrackedBranch = {
  remote: string;
  remoteBranch: string;
};

export function pushModeArg(mode: GitPushBranchMode): string | null {
  if (mode === "normal") return null;
  if (mode === "force-with-lease") return "--force-with-lease";
  if (mode === "force") return "--force";
  throw new Error(
    `Unknown push mode "${String(mode)}". Push mode must be normal, force-with-lease, or force.`
  );
}

function parseRemoteBranch(remoteBranchRef: string, remotes: string[]): TrackedBranch {
  const sortedRemotes = [...remotes].sort((a, b) => b.length - a.length);
  for (const remote of sortedRemotes) {
    const prefix = `${remote}/`;
    if (remoteBranchRef.startsWith(prefix)) {
      return { remote, remoteBranch: remoteBranchRef.slice(prefix.length) };
    }
  }

  // A local upstream such as `feature/base` also has a slash, so the first
  // segment is never assumed to be a remote.
  throw new Error(`Unable to parse upstream branch ${remoteBranchRef}.`);
}

const REMOTES_READ = { label: "branchRemote.remotes", kind: "action" } as const;

async function resolveBranchUpstream(
  git: SimpleGit,
  branchName: string,
  repo: string | null,
  record?: GitCommandRecorder
): Promise<TrackedBranch> {
  let upstream: string;
  try {
    upstream = (
      await runGitRaw(git, {
        label: "branchRemote.upstream",
        kind: "action",
        args: ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${branchName}@{upstream}`],
        repo,
        record
      })
    ).trim();
  } catch (error: unknown) {
    throw new Error(
      `Branch ${branchName} has no configured upstream remote branch.`,
      error instanceof Error ? { cause: error } : undefined
    );
  }

  const remotes = await loadRemoteNames(git, { ...REMOTES_READ, repo, record });
  return parseRemoteBranch(upstream, remotes);
}

async function currentBranch(git: SimpleGit, repo: string | null, record?: GitCommandRecorder) {
  const stdout = await runGitRaw(git, {
    label: "branchRemote.currentBranch",
    kind: "action",
    args: ["branch", "--show-current"],
    repo,
    record
  });
  return stdout.trim() || null;
}

/**
 * Git refuses to fetch into a branch another worktree has checked out, in a
 * message it translates. The worktree list decides instead, before Git is
 * asked. The caller has already ruled out this worktree, so any worktree on
 * the branch is another one. A list that cannot be read lets Git decide.
 */
async function assertNotCheckedOutElsewhere(
  git: SimpleGit,
  branchName: string,
  repo: string | null,
  record?: GitCommandRecorder
): Promise<void> {
  let holder: string | undefined;
  try {
    const stdout = await runGitRaw(git, {
      label: "branchRemote.worktrees",
      kind: "action",
      args: ["worktree", "list", "--porcelain", "-z"],
      repo,
      record
    });
    holder = parseWorktreeList(stdout).find((worktree) => worktree.branch === branchName)?.path;
  } catch {
    return;
  }
  if (holder === undefined) return;

  // Loaded on demand: `@/l10n` needs the `vscode` module, which a backend
  // module that only runs Git must not require when it is first imported.
  const { t } = await import("@/l10n");
  throw new Error(t("error.branchCheckedOutElsewhere", branchName, holder));
}

export async function pushBranch(
  git: SimpleGit,
  input: ActionInput<"pushBranch">,
  record?: GitCommandRecorder
): Promise<void> {
  const modeArg = pushModeArg(input.mode);
  if (input.remotes.length === 0) {
    throw new Error(`No remotes were selected for pushing branch ${input.branchName}.`);
  }

  // Several `--set-upstream` pushes leave tracking on the last remote pushed, so
  // only the first remote in `remotes` gets it. The push dialog lists the remote
  // it pre-checks first; the other remotes are pushed without `-u`.
  await mapSequential([...input.remotes.entries()], ([index, remote]) => {
    const args = ["push"];
    if (input.setUpstream && index === 0) args.push("--set-upstream");
    if (modeArg !== null) args.push(modeArg);
    if (input.noVerify) args.push("--no-verify");
    args.push(remote, input.branchName);
    return runGitRaw(git, {
      label: "branchRemote.pushBranch",
      kind: "action",
      args,
      repo: input.repo ?? null,
      record
    });
  });
}

/**
 * Deletes `input.branchName` on `input.remote` by its full ref name
 * (`refs/heads/<branch>`), mirroring `deleteRemoteTag`'s `refs/tags/<tag>`.
 *
 * With the full ref, Git reports success when the branch is already absent
 * and removes the local remote-tracking ref itself — avoiding dependence on
 * Git's localized "remote ref does not exist" error wording — and
 * disambiguates when a tag on the remote shares the branch's name. The
 * `isMissingRemoteRefError` fallback stays for servers that refuse it.
 *
 * A remote that is not configured is refused before anything is pushed.
 */
export async function deleteRemoteBranch(
  git: SimpleGit,
  input: ActionInput<"deleteRemoteBranch">,
  record?: GitCommandRecorder
): Promise<void> {
  const repo = input.repo ?? null;
  const remotes = await loadRemoteNames(git, { ...REMOTES_READ, repo, record });
  if (!remotes.includes(input.remote)) {
    const { t } = await import("@/l10n");
    throw new Error(t("error.remoteNotConfigured", input.remote));
  }
  try {
    await runGitRaw(git, {
      label: "branchRemote.deleteRemoteBranch",
      kind: "action",
      args: ["push", input.remote, "--delete", `refs/heads/${input.branchName}`],
      repo,
      record
    });
  } catch (error: unknown) {
    if (!isMissingRemoteRefError(error)) throw error;
    await runGitRaw(git, {
      label: "branchRemote.deleteRemoteTrackingBranch",
      kind: "action",
      args: ["branch", "-d", "-r", `${input.remote}/${input.branchName}`],
      repo,
      record
    });
  }
}

/**
 * Deletes a remote-tracking ref in this repository only, for one whose
 * namespace belongs to no configured remote. Nothing is sent to a server.
 *
 * Not `git branch -d -r`: that also drops the `branch.<name>` settings, which
 * belong to a local branch of the same name. The reflog goes with the ref. A ref
 * that is gone already is a success, as in `deleteRemoteBranch`.
 */
export async function deleteRemoteTrackingBranch(
  git: SimpleGit,
  input: ActionInput<"deleteRemoteTrackingBranch">,
  record?: GitCommandRecorder
): Promise<void> {
  await runGitRaw(git, {
    label: "branchRemote.deleteRemoteTrackingBranch",
    kind: "action",
    args: ["update-ref", "--no-deref", "-d", `refs/remotes/${input.refName}`],
    repo: input.repo ?? null,
    record
  });
}

export async function fetchIntoLocalBranch(
  git: SimpleGit,
  input: ActionInput<"fetchIntoLocalBranch">,
  record?: GitCommandRecorder
): Promise<void> {
  const repo = input.repo ?? null;
  const activeBranch = await currentBranch(git, repo, record);
  if (activeBranch !== input.localBranch) {
    await assertNotCheckedOutElsewhere(git, input.localBranch, repo, record);
  }

  if (activeBranch === input.localBranch) {
    if (!input.force) {
      await runGitRaw(git, {
        label: "branchRemote.pullIntoCheckedOutBranch",
        kind: "action",
        args: ["pull", input.remote, input.remoteBranch],
        repo,
        record
      });
      return;
    }

    await runGitRaw(git, {
      label: "branchRemote.fetchCheckedOutBranch",
      kind: "action",
      args: ["fetch", input.remote, input.remoteBranch],
      repo,
      record
    });
    await runGitRaw(git, {
      label: "branchRemote.resetCheckedOutBranch",
      kind: "action",
      args: ["reset", "--hard", `${input.remote}/${input.remoteBranch}`],
      repo,
      record
    });
    return;
  }

  const args = ["fetch"];
  if (input.force) args.push("-f");
  args.push(input.remote, `${input.remoteBranch}:${input.localBranch}`);
  await runGitRaw(git, {
    label: "branchRemote.fetchIntoLocalBranch",
    kind: "action",
    args,
    repo,
    record
  });
}

export async function updateBranchFromUpstream(
  git: SimpleGit,
  input: ActionInput<"updateBranchFromUpstream">,
  record?: GitCommandRecorder
): Promise<void> {
  const repo = input.repo ?? null;
  const upstream = await resolveBranchUpstream(git, input.branchName, repo, record);
  await fetchIntoLocalBranch(
    git,
    {
      repo,
      remote: upstream.remote,
      remoteBranch: upstream.remoteBranch,
      localBranch: input.branchName,
      force: input.force
    },
    record
  );
}

export async function pullBranch(
  git: SimpleGit,
  input: ActionInput<"pullBranch">,
  record?: GitCommandRecorder
): Promise<void> {
  const args = ["pull", input.remote, input.branchName];
  if (input.squash) {
    args.push("--squash");
  } else if (input.createNewCommit || input.noCommit) {
    args.push("--no-ff");
  }
  // Git silently ignores --no-commit when the pull fast-forwards or
  // rebases, so pin a no-commit pull to a real merge: --no-ff above
  // rules out the fast-forward, --no-rebase the pull.rebase config.
  if (input.noCommit) args.push("--no-rebase", "--no-commit");
  if (input.noVerify) args.push("--no-verify");

  await runGitRaw(git, {
    label: "branchRemote.pullBranch",
    kind: "action",
    args,
    repo: input.repo ?? null,
    record
  });
}
