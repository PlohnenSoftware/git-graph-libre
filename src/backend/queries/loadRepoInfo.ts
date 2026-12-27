// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type {
  GitConfigValue,
  GitQueryError,
  GitRemote,
  GitRepoConfig,
  GitRepoInfo,
  QueryResult
} from "@/backend/types";
import { isScopedGitConfigAbsent } from "@/backend/utils/gitConfigPaths";
import { type GitCommandRecorder, runGitRaw, runGitWithEnv } from "@/backend/utils/gitRunner";
import { toGitQueryError } from "@/backend/utils/queryError";
import { isGitNotRepositoryError } from "@/backend/utils/repositoryProbe";

import { loadStashes } from "./stashes";

const eolRegex = /\r\n|\r|\n/g;
const gitFieldSeparatorOutput = "\0";

type LoadRepoInfoInput = {
  repo?: string | null;
  showStashes?: boolean;
  /** List the authors under the names the repository's mailmap gives them. */
  useMailmap?: boolean;
  /** Resolved Git binary path, threaded from `config.gitPath()` (mirrors `loadCommits`). */
  gitPath?: string;
  recordGitCommand?: GitCommandRecorder;
};

type GitQueryContext = {
  repo: string | null;
  useMailmap?: boolean;
  gitPath?: string;
  record?: GitCommandRecorder;
};

type QueryValue<T> = {
  value: T;
  error: GitQueryError | null;
};

export function emptyRepoInfo(isRepo: boolean): GitRepoInfo {
  return {
    isRepo,
    head: null,
    headCommit: null,
    authors: [],
    tags: [],
    remotes: [],
    stashes: [],
    stashCount: 0,
    config: {
      userName: { local: null, global: null },
      userEmail: { local: null, global: null }
    }
  };
}

function appendUnique(values: string[], value: string) {
  if (value !== "" && !values.includes(value)) values.push(value);
}

function parseRemoteLine(line: string) {
  const tabIndex = line.indexOf("\t");
  if (tabIndex <= 0) return null;

  const name = line.slice(0, tabIndex);
  const rest = line.slice(tabIndex + 1);
  const fetchSuffix = " (fetch)";
  const pushSuffix = " (push)";
  if (rest.endsWith(fetchSuffix)) {
    return { name, kind: "fetch" as const, url: rest.slice(0, -fetchSuffix.length) };
  }
  if (rest.endsWith(pushSuffix)) {
    return { name, kind: "push" as const, url: rest.slice(0, -pushSuffix.length) };
  }
  return null;
}

function parseRemotes(stdout: string): GitRemote[] {
  const remotesByName = new Map<string, GitRemote>();
  for (const line of stdout.split(eolRegex)) {
    if (line === "") continue;
    const parsed = parseRemoteLine(line);
    if (parsed === null) continue;

    let remote = remotesByName.get(parsed.name);
    if (remote === undefined) {
      remote = { name: parsed.name, fetchUrls: [], pushUrls: [] };
      remotesByName.set(parsed.name, remote);
    }
    appendUnique(parsed.kind === "fetch" ? remote.fetchUrls : remote.pushUrls, parsed.url);
  }
  return [...remotesByName.values()];
}

function splitNulTerminatedFields(stdout: string) {
  const fields = stdout.split(gitFieldSeparatorOutput);
  if (fields.at(-1) === "") fields.pop();
  return fields;
}

type ScopedGitConfig = {
  userName: string | null;
  userEmail: string | null;
};

function parseScopedConfig(stdout: string): ScopedGitConfig {
  const config: ScopedGitConfig = { userName: null, userEmail: null };
  for (const entry of splitNulTerminatedFields(stdout)) {
    const separatorIndex = entry.indexOf("\n");
    if (separatorIndex <= 0) continue;
    const key = entry.slice(0, separatorIndex);
    const value = entry.slice(separatorIndex + 1);
    if (key === "user.name") config.userName = value;
    if (key === "user.email") config.userEmail = value;
  }
  return config;
}

function mergeConfigValues(local: string | null, global: string | null): GitConfigValue {
  return { local, global };
}

function mergeConfig(local: ScopedGitConfig, global: ScopedGitConfig): GitRepoConfig {
  return {
    userName: mergeConfigValues(local.userName, global.userName),
    userEmail: mergeConfigValues(local.userEmail, global.userEmail)
  };
}

async function isInsideWorkTree(git: SimpleGit, context: GitQueryContext): Promise<boolean> {
  const binary = context.gitPath ?? "";
  try {
    // Run with `LC_ALL=C` when the Git binary path is known so Git's
    // "not a git repository" wording stays in English under localized Linux
    // Git packages. Callers without `gitPath` (mocked SimpleGit unit tests)
    // keep using `runGitRaw`.
    const stdout =
      binary !== ""
        ? await runGitWithEnv(git, {
            label: "loadRepoInfo.isRepo",
            args: ["rev-parse", "--is-inside-work-tree"],
            repo: context.repo,
            binary,
            env: { LC_ALL: "C" },
            record: context.record
          })
        : await runGitRaw(git, {
            label: "loadRepoInfo.isRepo",
            args: ["rev-parse", "--is-inside-work-tree"],
            repo: context.repo,
            record: context.record
          });
    return stdout.trim() === "true";
  } catch (error) {
    const queryError = toGitQueryError(error, "Unable to access repository");
    if (isGitNotRepositoryError(queryError.message)) return false;
    throw error;
  }
}

export async function loadHead(
  git: SimpleGit,
  context: GitQueryContext
): Promise<QueryValue<Pick<GitRepoInfo, "head" | "headCommit">>> {
  try {
    const [branchStdout, commitStdout] = await Promise.all([
      runGitRaw(git, {
        label: "loadRepoInfo.headBranch",
        args: ["branch", "--show-current"],
        repo: context.repo,
        record: context.record
      }),
      runGitRaw(git, {
        label: "loadRepoInfo.headCommit",
        args: ["rev-parse", "--verify", "HEAD"],
        repo: context.repo,
        record: context.record
      }).catch(() => "")
    ]);

    return {
      value: {
        head: branchStdout.trim() || null,
        headCommit: commitStdout.trim() || null
      },
      error: null
    };
  } catch (error: unknown) {
    return {
      value: { head: null, headCommit: null },
      error: toGitQueryError(error, "Unable to load repository HEAD")
    };
  }
}

export async function loadRemotes(
  git: SimpleGit,
  context: GitQueryContext
): Promise<QueryValue<GitRemote[]>> {
  try {
    const stdout = await runGitRaw(git, {
      label: "loadRepoInfo.remotes",
      args: ["remote", "-v"],
      repo: context.repo,
      record: context.record
    });
    return { value: parseRemotes(stdout), error: null };
  } catch (error: unknown) {
    return { value: [], error: toGitQueryError(error, "Unable to load repository remotes") };
  }
}

export async function loadAuthors(
  git: SimpleGit,
  context: GitQueryContext
): Promise<QueryValue<string[]>> {
  try {
    const stdout = await runGitRaw(git, {
      label: "loadRepoInfo.authors",
      args: ["log", context.useMailmap === true ? "--format=%aN" : "--format=%an", "--all"],
      repo: context.repo,
      record: context.record
    });
    return { value: uniqueSortedLines(stdout), error: null };
  } catch (error: unknown) {
    return { value: [], error: toGitQueryError(error, "Unable to load commit authors") };
  }
}

async function loadTags(git: SimpleGit, context: GitQueryContext): Promise<QueryValue<string[]>> {
  try {
    const stdout = await runGitRaw(git, {
      label: "loadRepoInfo.tags",
      args: ["tag", "--list"],
      repo: context.repo,
      record: context.record
    });
    return { value: uniqueSortedLines(stdout), error: null };
  } catch (error: unknown) {
    return { value: [], error: toGitQueryError(error, "Unable to load tags") };
  }
}

export function uniqueSortedLines(stdout: string) {
  return [
    ...new Set(
      stdout
        .split(eolRegex)
        .map((line) => line.trim())
        .filter(Boolean)
    )
  ].sort((left, right) => left.localeCompare(right));
}

async function loadScopedConfig(
  git: SimpleGit,
  context: GitQueryContext,
  scope: "local" | "global"
): Promise<QueryValue<ScopedGitConfig>> {
  try {
    const stdout = await runGitRaw(git, {
      label: `loadRepoInfo.config.${scope}`,
      args: ["config", "--list", `--${scope}`, "--includes", "-z"],
      repo: context.repo,
      record: context.record
    });
    return { value: parseScopedConfig(stdout), error: null };
  } catch (error: unknown) {
    const empty = { userName: null, userEmail: null };
    // Git exits 128 when the scope's file does not exist. Absence is decided
    // from the file system, never from Git's (possibly localized) message.
    if (isScopedGitConfigAbsent(scope, context.repo)) return { value: empty, error: null };
    return {
      value: empty,
      error: toGitQueryError(error, `Unable to load ${scope} Git config`)
    };
  }
}

export async function loadConfig(
  git: SimpleGit,
  context: GitQueryContext
): Promise<QueryValue<GitRepoConfig>> {
  const [localConfig, globalConfig] = await Promise.all([
    loadScopedConfig(git, context, "local"),
    loadScopedConfig(git, context, "global")
  ]);

  return {
    value: mergeConfig(localConfig.value, globalConfig.value),
    error: localConfig.error ?? globalConfig.error
  };
}

export async function loadRepoInfo(
  git: SimpleGit,
  input: LoadRepoInfoInput
): Promise<QueryResult<"loadRepoInfo">> {
  const context: GitQueryContext = {
    repo: input.repo ?? null,
    useMailmap: input.useMailmap,
    gitPath: input.gitPath,
    record: input.recordGitCommand
  };
  const showStashes = input.showStashes !== false;
  let isRepo: boolean;
  try {
    isRepo = await isInsideWorkTree(git, context);
  } catch (error) {
    return {
      repoInfo: emptyRepoInfo(true),
      error: toGitQueryError(error, "Unable to access repository")
    };
  }
  if (!isRepo) return { repoInfo: emptyRepoInfo(false), error: null };

  const [headResult, remotesResult, stashesResult, configResult, authorsResult, tagsResult] =
    await Promise.all([
      loadHead(git, context),
      loadRemotes(git, context),
      showStashes
        ? loadStashes(git, context, "loadRepoInfo.stashes")
        : Promise.resolve({ value: [], error: null }),
      loadConfig(git, context),
      loadAuthors(git, context),
      loadTags(git, context)
    ]);
  const repoInfo: GitRepoInfo = {
    isRepo: true,
    head: headResult.value.head,
    headCommit: headResult.value.headCommit,
    authors: authorsResult.value,
    tags: tagsResult.value,
    remotes: remotesResult.value,
    stashes: stashesResult.value,
    stashCount: stashesResult.value.length,
    config: configResult.value
  };

  return {
    repoInfo,
    error:
      headResult.error ??
      remotesResult.error ??
      stashesResult.error ??
      configResult.error ??
      authorsResult.error ??
      tagsResult.error
  };
}
