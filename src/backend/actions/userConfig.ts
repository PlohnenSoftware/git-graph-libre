// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { loadConfig } from "@/backend/queries/loadRepoInfo";
import type { ActionPayload, GitConfigScope } from "@/backend/types";
import { GIT_CONFIG_SCOPES } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { mapSequential } from "@/backend/utils/sequential";

type UserConfigActionPayloads = {
  deleteUserDetails: ActionPayload<"deleteUserDetails">;
  editUserDetails: ActionPayload<"editUserDetails">;
};

type UserConfigActionInput<T extends keyof UserConfigActionPayloads> =
  UserConfigActionPayloads[T] & {
    repo?: string | null;
  };

const userNameKey = "user.name";
const userEmailKey = "user.email";
type UserKey = typeof userNameKey | typeof userEmailKey;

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
  input: { repo?: string | null; scope: GitConfigScope },
  key: string,
  record?: GitCommandRecorder
) {
  await runGitRaw(git, {
    label: `userConfig.unset.${key}`,
    kind: "action",
    args: ["config", `--${input.scope}`, "--unset-all", key],
    repo: input.repo ?? null,
    record
  });
}

/**
 * Removes `keys` from one config file, then asks Git what is still set there.
 * `--unset-all` changes that file only, never one it includes, and for a value
 * that is not in it Git ends with a silent exit code that simple-git takes for
 * success. So a value that stayed is found by reading it again, as the panel does.
 */
async function unsetConfigValues(
  git: SimpleGit,
  input: { repo?: string | null; scope: GitConfigScope },
  keys: readonly UserKey[],
  record?: GitCommandRecorder
) {
  if (keys.length === 0) return;
  await mapSequential(keys, (key) => unsetConfigValue(git, input, key, record));
  const { value } = await loadConfig(git, { repo: input.repo ?? "", record });
  const values = { [userNameKey]: value.userName, [userEmailKey]: value.userEmail };
  const left = keys.filter((key) => values[key][input.scope] !== null);
  if (left.length === 0) return;
  // `@/l10n` needs the `vscode` module, so it loads on the failure path only.
  const { t } = await import("@/l10n");
  throw new Error(t("error.configValueIncluded", left.join(", ")));
}

function selectedKeys(name: boolean, email: boolean): UserKey[] {
  const keys: UserKey[] = [];
  if (name) keys.push(userNameKey);
  if (email) keys.push(userEmailKey);
  return keys;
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

  if (input.scope !== "global") return;
  const cleared = selectedKeys(input.clearLocalName, input.clearLocalEmail);
  await unsetConfigValues(git, { repo: input.repo, scope: "local" }, cleared, record);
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

  await unsetConfigValues(git, input, selectedKeys(input.unsetName, input.unsetEmail), record);
}
