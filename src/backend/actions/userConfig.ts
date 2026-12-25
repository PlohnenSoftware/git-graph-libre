// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type { ActionPayload, GitConfigScope } from "@/backend/types";
import { GIT_CONFIG_SCOPES } from "@/backend/types";
import {
  GitCommandError,
  type GitCommandRecorder,
  runGitAllowingExitCodes,
  runGitRaw
} from "@/backend/utils/gitRunner";

type UserConfigActionPayloads = {
  deleteUserDetails: ActionPayload<"deleteUserDetails">;
  editUserDetails: ActionPayload<"editUserDetails">;
};

type UserConfigActionInput<T extends keyof UserConfigActionPayloads> =
  UserConfigActionPayloads[T] & {
    repo?: string | null;
    /**
     * Resolved Git binary path, threaded from `config.gitPath()`. When it is
     * known, an unset runs through a dedicated spawn so its exit code is
     * visible: `git config --unset-all` exits 5 with no output when the key
     * is not in the file, and simple-git reads a silent non-zero exit as
     * success. Callers without it (mocked SimpleGit unit tests) keep using
     * `runGitRaw`.
     */
    binary?: string;
  };

type ScopedConfigInput = {
  repo?: string | null;
  scope: GitConfigScope;
  binary?: string;
};

type UserDetail = {
  key: string;
  label: string;
};

const userNameKey = "user.name";
const userEmailKey = "user.email";
const userNameDetail: UserDetail = { key: userNameKey, label: "user name" };
const userEmailDetail: UserDetail = { key: userEmailKey, label: "user email" };
// `git config --unset-all` exits 5 when the key is not in the file it was
// told to edit. A value the panel shows is then set in a file that this
// config file includes, where the unset cannot reach it.
const unsetMissingKeyExitCode = 5;

function requireValue(value: string, label: string) {
  if (value.trim() === "") throw new Error(`${label} is required.`);
}

function requireScope(scope: string): asserts scope is GitConfigScope {
  if (!(GIT_CONFIG_SCOPES as readonly string[]).includes(scope)) {
    throw new Error("Git config scope must be local or global.");
  }
}

async function setConfigValue(
  git: SimpleGit,
  input: { repo?: string | null; scope: GitConfigScope },
  key: string,
  value: string,
  record?: GitCommandRecorder
) {
  await runGitRaw(git, {
    label: `userConfig.set.${key}`,
    kind: "action",
    args: ["config", `--${input.scope}`, key, value],
    repo: input.repo ?? null,
    record
  });
}

async function unsetConfigValue(
  git: SimpleGit,
  input: ScopedConfigInput,
  key: string,
  record?: GitCommandRecorder
): Promise<number> {
  const label = `userConfig.unset.${key}`;
  const args = ["config", `--${input.scope}`, "--unset-all", key];
  const repo = input.repo ?? null;
  if (input.binary !== undefined && input.binary !== "") {
    const result = await runGitAllowingExitCodes(git, {
      label,
      kind: "action",
      args,
      repo,
      binary: input.binary,
      env: { LC_ALL: "C" },
      allowedExitCodes: [unsetMissingKeyExitCode],
      record
    });
    return result.exitCode;
  }
  try {
    await runGitRaw(git, { label, kind: "action", args, repo, record });
    return 0;
  } catch (error: unknown) {
    // Decided by the exit code alone: Git's own text can be translated.
    if (
      error instanceof GitCommandError &&
      error.record.error?.exitCode === unsetMissingKeyExitCode
    )
      return unsetMissingKeyExitCode;
    throw error;
  }
}

async function unsetConfigValues(
  git: SimpleGit,
  input: ScopedConfigInput,
  details: readonly UserDetail[],
  record?: GitCommandRecorder
) {
  const included: string[] = [];
  for (const detail of details) {
    const exitCode = await unsetConfigValue(git, input, detail.key, record);
    if (exitCode === unsetMissingKeyExitCode) included.push(detail.label);
  }
  if (included.length === 0) return;
  const names = included.join(" and ");
  if (included.length === 1) {
    throw new Error(
      `The ${names} is set in a file that the Git config includes, so it cannot be removed here. Change it in that file.`
    );
  }
  throw new Error(
    `The ${names} are set in a file that the Git config includes, so they cannot be removed here. Change them in that file.`
  );
}

export async function editUserDetails(
  git: SimpleGit,
  input: UserConfigActionInput<"editUserDetails">,
  record?: GitCommandRecorder
): Promise<void> {
  requireScope(input.scope);
  requireValue(input.name, "User name");
  requireValue(input.email, "User email");

  await setConfigValue(git, input, userNameKey, input.name, record);
  await setConfigValue(git, input, userEmailKey, input.email, record);

  if (input.scope === "global") {
    const clears: UserDetail[] = [];
    if (input.clearLocalName) clears.push(userNameDetail);
    if (input.clearLocalEmail) clears.push(userEmailDetail);
    if (clears.length > 0) {
      await unsetConfigValues(
        git,
        { repo: input.repo, scope: "local", binary: input.binary },
        clears,
        record
      );
    }
  }
}

export async function deleteUserDetails(
  git: SimpleGit,
  input: UserConfigActionInput<"deleteUserDetails">,
  record?: GitCommandRecorder
): Promise<void> {
  requireScope(input.scope);
  if (!input.unsetName && !input.unsetEmail) {
    throw new Error("At least one user detail must be selected for removal.");
  }

  const details: UserDetail[] = [];
  if (input.unsetName) details.push(userNameDetail);
  if (input.unsetEmail) details.push(userEmailDetail);
  await unsetConfigValues(git, input, details, record);
}
