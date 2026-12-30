// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import type { TodoEntry } from "../rebase/todo";
import type { DateType, GitResetMode } from "./git.types";

export type GitCommandStatus = string | null;
export const GIT_PUSH_BRANCH_MODES = ["normal", "force-with-lease", "force"] as const;
export type GitPushBranchMode = (typeof GIT_PUSH_BRANCH_MODES)[number];
export const GIT_CONFIG_SCOPES = ["local", "global"] as const;
export type GitConfigScope = (typeof GIT_CONFIG_SCOPES)[number];
export const GIT_FIXUP_COMMIT_KINDS = ["fixup", "squash", "reword", "amend"] as const;
export type GitFixupCommitKind = (typeof GIT_FIXUP_COMMIT_KINDS)[number];
/**
 * What a `fixup!`, `squash!` or `amend!` subject names its target by. `hash`
 * writes the commit's abbreviated hash, which Git's autosquash matches by
 * commit, so two commits that share a subject cannot be confused. It goes
 * stale once the target's own hash changes, which an amend or a rebase before
 * the autosquash runs does. `subject` writes the target's subject line, which
 * is what `git commit --fixup` writes itself and which survives a rebase.
 */
export const GIT_FIXUP_REFERENCES = ["hash", "subject"] as const;
export type GitFixupReference = (typeof GIT_FIXUP_REFERENCES)[number];

/** A branch as a multi-merge names it: a local branch, or a remote-tracking one (`origin/x`). */
export type GitMultiMergeBranch = { name: string; remote: boolean };

/**
 * One source of a multi-merge. A `branch` (the branch menu) is resolved to
 * its tip by the extension host; a `commit` (the multi-selection, MM4) is
 * merged as that commit, and `branch`, when the commit is a branch's tip,
 * only names it in the merge message.
 */
export type GitMultiMergeSource =
  | ({ kind: "branch" } & GitMultiMergeBranch)
  | { kind: "commit"; hash: string; branch: GitMultiMergeBranch | null };

/**
 * What a multi-merge writes:
 * - `chain`: two-parent merges with each picked tip as parent 0 and the
 *   previous merge as parent 1, forming a diagonal ladder;
 * - `lane`: two-parent merges with the previous merge as parent 0 and each
 *   picked tip as parent 1, stacking merges onto one lane (opt-in setting);
 * - `octopus`: one merge whose parents are the sorted commits, oldest first by
 *   default or newest first when `reverseOctopus` is set (MM5).
 */
export const GIT_MULTI_MERGE_MODES = ["chain", "lane", "octopus"] as const;
export type GitMultiMergeMode = (typeof GIT_MULTI_MERGE_MODES)[number];

/** The one thing a sync does, as picked after reading where the branch stands. */
export const GIT_SYNC_BRANCH_METHODS = ["fastForward", "push", "rebase", "merge"] as const;
export type GitSyncBranchMethod = (typeof GIT_SYNC_BRANCH_METHODS)[number];

type ActionPayloads = {
  addRemote: { name: string; fetchUrl: string; pushUrl: string | null; fetch: boolean };
  addTag: { tagName: string; commitHash: string; pushToRemotes?: string[] } & (
    | { lightweight: true; message?: never }
    | { lightweight: false; message?: string }
  );
  applyStash: { selector: string; reinstateIndex: boolean };
  branchFromStash: { selector: string; branchName: string };
  checkoutBranch: { branchName: string; remoteBranch: string | null };
  /**
   * Switches to an existing local branch, then fast-forwards it to `target`
   * (the remote-tracking ref the user clicked) with `merge --ff-only`. Never
   * a merging pull: when the branches have diverged Git refuses, and the
   * branch stays checked out, unchanged. When `skipCheckout` is true (the
   * branch is already checked out in this worktree), skips the redundant
   * `git checkout` step and runs `merge --ff-only` directly.
   */
  checkoutAndFastForward: { branchName: string; target: string; skipCheckout?: boolean };
  checkoutCommit: { commitHash: string };
  cherrypickCommit: { commitHash: string; parentIndex: number; noCommit: boolean };
  /** Creates a `fixup!`, `squash!`, or `amend!` commit targeting an ancestor of HEAD (F2-06). */
  commitFixup: {
    target: string;
    kind: GitFixupCommitKind;
    reference: GitFixupReference;
    message?: string;
  };
  cleanUntrackedFiles: { includeDirectories: boolean };
  createArchive: { ref: string };
  createBranch: {
    commitHash: string;
    branchName: string;
    checkout?: boolean;
    pushToRemotes?: string[];
    setUpstream?: boolean;
  };
  createPullRequest: {
    branchName: string;
    remoteName: string;
    remoteUrl: string;
    baseBranch: string;
    urlTemplate: string;
    pushBeforeCreate: boolean;
  };
  deleteBranch: { branchName: string; forceDelete: boolean; deleteOnRemotes?: string[] };
  /** `refName` is the full name of a ref that is no branch, tag, stash or remote's ref. */
  deleteOtherRef: { refName: string };
  deleteRemote: { name: string };
  deleteRemoteBranch: { branchName: string; remote: string };
  deleteTag: { tagName: string; deleteOnRemotes?: string[] };
  deleteUserDetails: {
    scope: GitConfigScope;
    unsetName: boolean;
    unsetEmail: boolean;
  };
  dropStash: { selector: string };
  fetchIntoLocalBranch: {
    remote: string;
    remoteBranch: string;
    localBranch: string;
    force: boolean;
  };
  fetchRemotes: { remote?: string | null; prune: boolean; pruneTags: boolean };
  fetchTags: { remotes: string[]; pruneTags: boolean };
  dropCommit: { commitHash: string };
  dropCommitSelection: { commitHashes: string[] };
  editHeadCommitMessage: { commitHash: string; message: string };
  editRemote: { oldName: string; name: string; fetchUrl: string; pushUrl: string | null };
  editUserDetails: {
    name: string;
    email: string;
    scope: GitConfigScope;
    clearLocalName: boolean;
    clearLocalEmail: boolean;
  };
  exportRepoConfig: unknown;
  mergeBranch: {
    branchName: string;
    createNewCommit: boolean;
    squash: boolean;
    noCommit: boolean;
    noVerify: boolean;
  };
  mergeCommit: {
    commitHash: string;
    createNewCommit: boolean;
    squash: boolean;
    noCommit: boolean;
    noVerify: boolean;
  };
  popStash: { selector: string; reinstateIndex: boolean };
  pruneRemote: { name: string };
  pullBranch: {
    branchName: string;
    remote: string;
    createNewCommit: boolean;
    squash: boolean;
    noCommit: boolean;
    noVerify: boolean;
  };
  pushAllTags: {
    remotes: string[];
    mode: GitPushBranchMode;
    noVerify: boolean;
  };
  pushBranch: {
    branchName: string;
    remotes: string[];
    setUpstream: boolean;
    mode: GitPushBranchMode;
    noVerify: boolean;
  };
  pushStash: { message: string; includeUntracked: boolean };
  pushTag: {
    tagName: string;
    remotes: string[];
    mode: GitPushBranchMode;
    noVerify: boolean;
  };
  renameBranch: { oldName: string; newName: string };
  resetUncommittedChanges: { resetMode: "mixed" | "hard" };
  resetFileToRevision: { commitHash: string; filePath: string };
  resetToCommit: { commitHash: string; resetMode: GitResetMode };
  rebaseCurrentBranch: {
    target: string;
    targetType: "branch" | "commit";
    ignoreDate: boolean;
  };
  /**
   * Starts `git rebase -i` with a prepared todo (F2-01b). `entries` are the
   * lines of that todo, oldest first, each with a full hash; `rangeHashes`
   * are the full hashes of the commits the rebase covers, which the entries
   * must cover exactly. `base` is the revision the range starts after, or
   * null for the root case (`--root`, the range then starts at the first
   * commit).
   */
  interactiveRebase: {
    base: string | null;
    entries: TodoEntry[];
    rangeHashes: string[];
    /**
     * `true` passes `--autostash` to stash and reapply local changes;
     * `false` passes `--no-autostash` so Git refuses a dirty tree even when
     * `rebase.autoStash` is configured; omitted leaves Git's default.
     */
    autostash?: boolean;
    /**
     * Set when the editor showed an agent's proposal. The extension then takes
     * `base` and `rangeHashes` from its own record and checks everything again.
     */
    proposal?: { id: string; edited: boolean };
  };
  /**
   * Commits a commit an agent proposed (AT19). Only the message as the
   * person left it travels; the hunks come from the extension's own record.
   */
  commitProposal: {
    proposal: { id: string; edited: boolean };
    message: string;
  };
  /** `git rebase --continue` for the repository's in-progress rebase (F2-03). No payload. */
  continueRebase: unknown;
  /** `git rebase --skip` for the repository's in-progress rebase (F2-03). No payload. */
  skipRebase: unknown;
  /** `git rebase --abort` for the repository's in-progress rebase (F2-03). No payload. */
  abortRebase: unknown;
  /**
   * Merges `sources` into `target` as a chain of two-parent merges, oldest
   * tip first, built off history, then fast-forwards `target` to the last
   * merge; in `octopus` mode, to one merge of them all instead (MM5). A
   * conflict stops the chain for the user to resolve in the working tree;
   * see "Multi-merge" in the knowledge base.
   */
  multiMerge: {
    target: string;
    sources: GitMultiMergeSource[];
    mode: GitMultiMergeMode;
    /** Which date sorts the tips oldest first, as picked in the dialog (MM6). */
    dateType: DateType;
    /** In octopus mode, map sorted tips to parent IDs in reverse (newest first). */
    reverseOctopus?: boolean;
  };
  /** Commits the resolved merge a multi-merge stopped on and builds the rest of the chain. No payload. */
  continueMultiMerge: unknown;
  /** Abandons an in-progress multi-merge and restores the original checkout. No payload. */
  abortMultiMerge: unknown;
  updateBranchFromUpstream: { branchName: string; force: boolean };
  revertCommit: { commitHash: string; parentIndex: number; noCommit: boolean };
  squashCommitSelection: { commitHashes: string[]; message: string };
  stageFiles: { filePaths: string[] };
  unstageFiles: { filePaths: string[] };
  undoLastCommit: unknown;
  /**
   * Creates a linked worktree with `git worktree add`. Exactly one checkout
   * mode is sent: `branch` checks that branch out, `newBranch` creates it at
   * `startPoint` (which may be a remote branch, a commit or a tag), and
   * `detach` leaves a detached HEAD at `startPoint`. `lockReason` is null for
   * no lock, "" to lock without a reason, and text to lock with that reason.
   */
  addWorktree: {
    path: string;
    branch: string | null;
    newBranch: string | null;
    startPoint: string | null;
    detach: boolean;
    lockReason: string | null;
  };
  /**
   * Removes a linked worktree with plain `git worktree remove`. `force` is sent
   * only after the user confirmed the loss of its uncommitted and untracked
   * files; `unlock` unlocks a locked worktree first (it is never forced twice).
   * `deleteBranch` runs once the worktree is gone, for the Delete Branch dialog.
   */
  removeWorktree: {
    path: string;
    force: boolean;
    unlock: boolean;
    deleteBranch?: { branchName: string; forceDelete: boolean; deleteOnRemotes?: string[] };
  };
  /** Locks a listed worktree. `reason` is null or "" for no reason, else the text Git records. */
  lockWorktree: { path: string; reason: string | null };
  /** Unlocks a listed, locked worktree. A locked worktree is never moved or removed by force. */
  unlockWorktree: { path: string };
  /**
   * Moves a listed worktree to `newPath`, which must not exist yet. The
   * extension refuses a locked worktree (Unlock first), the main worktree, the
   * worktree this graph shows and a stale entry; the reply says where it went.
   */
  moveWorktree: { path: string; newPath: string };
  /**
   * Opens a listed worktree in a new window or this one, adds it to the
   * workspace, reveals it in the OS file manager, or switches the graph to it.
   * The extension refuses a path Git no longer lists, and a stale entry.
   */
  openWorktree: { path: string; newWindow: boolean };
  addWorktreeToWorkspace: { path: string };
  revealWorktree: { path: string };
  switchGraphToWorktree: { path: string };
  /** Deletes the listed local branches that are still merged into `targetBranch`, never by force. */
  pruneMergedBranches: {
    targetBranch: string;
    branches: string[];
    /** Branches to delete together with the worktree that has each checked out. */
    worktreeBranches?: string[];
  };
  pruneWorktrees: unknown;
  /**
   * Does the one sync step the user picked for `branchName`'s upstream. The
   * two hashes are the tips the `branchSyncState` read; when either has
   * moved since, nothing happens. Never forces and never skips hooks.
   */
  syncBranch: {
    branchName: string;
    method: GitSyncBranchMethod;
    localHash: string;
    upstreamHash: string;
  };
  /** `path` is the stale entry; `newPath` is the folder it moved to, or null to ask the user. */
  repairWorktree: { path: string; newPath: string | null };
};

export type ActionRequest = {
  [K in keyof ActionPayloads]: { command: K; repo: string } & ActionPayloads[K];
}[keyof ActionPayloads];

/** What a prune of merged branches did: some branches can be gone while others were refused. */
export type GitPrunedBranches = {
  deleted: string[];
  failed: { branch: string; reason: string }[];
  /** The folders of the worktrees that were removed, as Git listed them. */
  removedWorktrees: string[];
};

type ActionResponseExtras = {
  addTag: { pushFailed?: true };
  createBranch: { pushStatus?: GitCommandStatus };
  /** Present when at least one branch could not be deleted. */
  pruneMergedBranches: Partial<GitPrunedBranches>;
};

export type ActionResponse = {
  [K in keyof ActionPayloads]: {
    command: K;
    status: GitCommandStatus;
  } & (K extends keyof ActionResponseExtras ? ActionResponseExtras[K] : unknown);
}[keyof ActionPayloads];

export type ActionPayload<T extends keyof ActionPayloads> = ActionPayloads[T];
