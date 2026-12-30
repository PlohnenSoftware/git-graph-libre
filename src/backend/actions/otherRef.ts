// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type { ActionPayload } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { isOtherRef, loadRemoteNames } from "@/backend/utils/remoteRefs";

/**
 * Deletes a ref that is no branch, tag, stash or ref of a configured remote, by
 * its full name. Any other one is refused before Git is asked to delete it.
 * Nothing is sent to a server, not even for one below `refs/remotes/`.
 *
 * Not `git branch -d -r` for those: that also drops the `branch.<name>`
 * settings, which belong to a local branch of the same name. The reflog goes
 * with the ref. A ref that is gone already is a success.
 */
export async function deleteOtherRef(
  git: SimpleGit,
  input: ActionPayload<"deleteOtherRef"> & { repo?: string | null },
  record?: GitCommandRecorder
): Promise<void> {
  const { refName } = input;
  const call = { kind: "action", repo: input.repo ?? null, record } as const;
  const remotes = await loadRemoteNames(git, { ...call, label: "otherRef.remotes" });
  if (!refName.startsWith("refs/") || !isOtherRef(refName, remotes)) {
    const { t } = await import("@/l10n");
    throw new Error(t("error.refNotDeletable", refName));
  }
  await runGitRaw(git, {
    ...call,
    label: "otherRef.delete",
    args: ["update-ref", "--no-deref", "-d", refName]
  });
}
