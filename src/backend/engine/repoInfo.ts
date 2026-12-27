// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `loadRepoInfo` through the engine (Phase 16, slice 16.4).
 *
 * One engine call (`load_repo_info`) replaces the ref-shape CLI invocations —
 * HEAD branch, tags, stashes — while the fills the engine has no equivalent
 * for (HEAD commit, authors, remotes with push URLs) keep using the exact
 * CLI pieces from `src/backend/queries/loadRepoInfo.ts`. User config reads
 * from `config_list` first (local plus global), falling back to the CLI
 * fill whenever the shapes could differ. Nothing here reimplements a CLI
 * parse: the seam maps engine shapes into the project's shapes and reuses
 * the CLI parsers where they exist.
 *
 * Ordering contracts (probed against real repositories, pinned by the parity
 * table): engine tags arrive in CLI order; engine stashes arrive newest
 * first with `refs/`-prefixed selectors; the one normalization the seam
 * applies is the CLI's own `uniqueSortedLines` on tags, so behavior under
 * every locale is the CLI's by construction rather than by observation.
 */

import type { SimpleGit } from "simple-git";
import {
  loadAuthors,
  loadConfig,
  loadHead,
  loadRemotes,
  uniqueSortedLines
} from "@/backend/queries/loadRepoInfo";
import { parseStashIndex } from "@/backend/queries/stashes";
import type { GitRemote, GitRepoConfig, GitRepoInfo, GitStash, QueryResult } from "@/backend/types";
import {
  isFile,
  resolveGlobalGitConfigPath,
  resolveLocalGitConfigPath
} from "@/backend/utils/gitConfigPaths";
import type { GitCommandRecorder } from "@/backend/utils/gitRunner";

import type { EngineAddon } from "./addon";

/** One stash entry as the engine encodes it. */
export type EngineStash = {
  hash: string;
  baseHash: string;
  untrackedFilesHash: string | null;
  selector: string;
  author: string;
  email: string;
  date: number;
  message: string;
};

/** `load_repo_info` decoded. `branches` is carried but never consumed: branch display stays on `loadBranches` (CLI), unchanged by this slice. */
export type EngineRepoInfo = {
  branches: string[];
  head: string | null;
  remotes: string[];
  stashes: EngineStash[];
  tags: string[];
  error: string | null;
};

/**
 * The `load_repo_info` options JSON. Only `showStashes` is threaded from the
 * route: the ref options take the engine defaults because the consumed fields
 * are proven invariant under them (a hide list, remote-branch and remote-head
 * toggles only reshape the dropped `branches` list), and remote/branch
 * filtering stays where the messages carry it — `loadBranches`, on the CLI.
 */
export function buildRepoInfoOptions(showStashes: boolean): string {
  return JSON.stringify({
    showRemoteBranches: true,
    showRemoteHeads: false,
    hideRemotes: [],
    showStashes
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isEngineStash(value: unknown): value is EngineStash {
  if (!isRecord(value)) return false;
  return (
    typeof value.hash === "string" &&
    typeof value.baseHash === "string" &&
    (typeof value.untrackedFilesHash === "string" || value.untrackedFilesHash === null) &&
    typeof value.selector === "string" &&
    typeof value.author === "string" &&
    typeof value.email === "string" &&
    typeof value.date === "number" &&
    typeof value.message === "string"
  );
}

/**
 * Decode and validate an engine payload. Anything malformed is null — never
 * a partial read the caller would have to second-guess.
 */
export function parseEngineRepoInfo(text: string): EngineRepoInfo | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const { branches, head, remotes, stashes, tags, error } = parsed;
  if (!Array.isArray(branches) || !Array.isArray(remotes)) return null;
  if (!Array.isArray(stashes) || !stashes.every(isEngineStash)) return null;
  if (!Array.isArray(tags) || !tags.every((tag): tag is string => typeof tag === "string")) {
    return null;
  }
  if (head !== null && typeof head !== "string") return null;
  if (error !== null && typeof error !== "string") return null;
  return { branches, head, remotes, stashes, tags, error };
}

/**
 * Map one engine stash onto the project shape. The engine names the whole
 * ref (`refs/stash@{0}`); the CLI contract is the short ref, parsed by the
 * CLI's own parser. Null means unmappable — the caller falls back to the
 * whole CLI read rather than shipping a partial list.
 */
export function mapEngineStash(stash: EngineStash): GitStash | null {
  const shortRef = stash.selector.startsWith("refs/")
    ? stash.selector.slice("refs/".length)
    : stash.selector;
  const index = parseStashIndex(shortRef);
  if (index === null) return null;
  return {
    index,
    ref: shortRef,
    hash: stash.hash,
    message: stash.message,
    date: Number.isNaN(stash.date) ? null : stash.date,
    sourceHash: stash.baseHash === "" ? null : stash.baseHash
  };
}

/**
 * What a compose fill answers: its value, or the fixed cause naming the fill
 * and why it could not answer. The cause reaches the `[route]` log line, so
 * it is a category (`configFill:unresolvablePath`), never a message or path.
 */
export type FillOutcome<T> = { ok: true; value: T } | { ok: false; cause: string };

export type EngineRepoInfoFills = {
  git: SimpleGit;
  repo: string;
  useMailmap?: boolean;
  recordGitCommand?: GitCommandRecorder;
  /** The loaded addon: with it the config fill reads from the engine first. */
  addon?: Pick<EngineAddon, "configList" | "loadConfig" | "authors" | "loadRefs"> | null;
};

/** One `config_list` location decoded: last value per lower-cased key. */
export function parseEngineConfigList(text: string): Record<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") return null;
    map[key] = value;
  }
  return map;
}

/** The category an engine config throw falls under, from its prefix and message only. */
function configThrowCause(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("include directives")) return "configFill:includeDirective";
  const declined = message.startsWith("Unsupported:") || message.startsWith("NotARepository:");
  return declined ? "configFill:engineDeclined" : "configFill:engineFailed";
}

/**
 * User identity from the engine's `config_list` (local plus global), or the
 * cause the CLI fill must run instead: an unresolvable scope path, any throw
 * (the include-directive decline among them), or a malformed payload. A
 * declined outcome rolls up to the whole CLI read, which reproduces the exact
 * CLI shape. A scope whose file is absent answers empty identity, as the CLI
 * query does.
 */
export async function loadEngineConfig(
  addon: Pick<EngineAddon, "configList">,
  repo: string
): Promise<FillOutcome<GitRepoConfig>> {
  const globalPath = resolveGlobalGitConfigPath();
  const localPath = resolveLocalGitConfigPath(repo);
  if (globalPath === null || localPath === null) {
    return { ok: false, cause: "configFill:unresolvablePath" };
  }
  let localText: string | null;
  let globalText: string | null;
  try {
    [localText, globalText] = await Promise.all([
      isFile(localPath) ? addon.configList(repo, true) : null,
      isFile(globalPath) ? addon.configList(repo, false) : null
    ]);
  } catch (error: unknown) {
    return { ok: false, cause: configThrowCause(error) };
  }
  const local = localText === null ? {} : parseEngineConfigList(localText);
  const global = globalText === null ? {} : parseEngineConfigList(globalText);
  if (local === null || global === null) return { ok: false, cause: "configFill:malformedPayload" };
  return {
    ok: true,
    value: {
      userName: { local: local["user.name"] ?? null, global: global["user.name"] ?? null },
      userEmail: { local: local["user.email"] ?? null, global: global["user.email"] ?? null }
    }
  };
}

/**
 * The config piece of the composition: the engine fill when an addon is
 * present, the CLI fill otherwise. A declined outcome rolls up to the whole
 * CLI read — a CLI fill mixed into an engine composition would misattribute
 * the served flag and could ship a half-engine shape the parity table never
 * approved.
 */
async function loadFillConfig(
  fills: EngineRepoInfoFills
): Promise<FillOutcome<Awaited<ReturnType<typeof loadConfig>>>> {
  if (fills.addon !== undefined && fills.addon !== null) {
    const outcome = await loadEngineConfig(fills.addon, fills.repo);
    if (!outcome.ok) return outcome;
    return { ok: true, value: { value: outcome.value, error: null } };
  }
  return {
    ok: true,
    value: await loadConfig(fills.git, { repo: fills.repo, record: fills.recordGitCommand })
  };
}

/**
 * The commit HEAD resolves to, from the engine's ref scan.
 *
 * `load_repo_info` carries `head` as the *branch* name, so the commit needs a
 * second read. `load_refs` already computes it, and in process that costs a
 * fraction of a millisecond against the `git rev-parse --verify HEAD` the CLI
 * fill spawns. Null on an unborn branch, which is what the CLI returns there
 * too.
 */
async function loadEngineHeadCommit(
  addon: Pick<EngineAddon, "loadRefs">,
  repo: string
): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await addon.loadRefs(repo, "{}"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const head = (parsed as { head?: unknown }).head;
    return typeof head === "string" && head !== "" ? head : null;
  } catch {
    return null;
  }
}

/**
 * The repository's remotes, from the engine's configuration snapshot.
 *
 * Shaped to match what `git remote -v` parses into, because the webview and
 * the CLI path both consume that shape: git prints a fetch line and a push
 * line per remote and repeats the fetch URL on the push line when no
 * `pushurl` is set, so an absent `pushUrl` here means push URLs equal fetch
 * URLs — not an empty list.
 */
function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** One wire remote to the project shape, or null when the entry is unusable. */
function mapEngineRemote(entry: unknown): GitRemote | null {
  if (typeof entry !== "object" || entry === null) return null;
  const { name, url, pushUrl } = entry as { name?: unknown; url?: unknown; pushUrl?: unknown };
  const remoteName = nonEmptyString(name);
  if (remoteName === null) return null;
  const fetchUrl = nonEmptyString(url);
  const push = nonEmptyString(pushUrl) ?? fetchUrl;
  return {
    name: remoteName,
    fetchUrls: fetchUrl === null ? [] : [fetchUrl],
    pushUrls: push === null ? [] : [push]
  };
}

function mapEngineRemotes(parsed: unknown): GitRemote[] | null {
  if (typeof parsed !== "object" || parsed === null) return null;
  const remotes = (parsed as { remotes?: unknown }).remotes;
  if (!Array.isArray(remotes)) return null;
  const mapped: GitRemote[] = [];
  for (const entry of remotes) {
    const remote = mapEngineRemote(entry);
    if (remote === null) return null;
    mapped.push(remote);
  }
  return mapped;
}

/**
 * Author names for the filter dropdown, from the engine.
 *
 * The engine returns `{ name, email }` per author over every ref; the view
 * wants the unique names in the same order `uniqueSortedLines` produces from
 * `git log --format=%an --all` (`%aN` with the mailmap on), so the same sort is applied rather than a
 * second ordering rule.
 */
function mapEngineAuthors(parsed: unknown): string[] | null {
  if (!Array.isArray(parsed)) return null;
  const names: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null) return null;
    const name = (entry as { name?: unknown }).name;
    if (typeof name !== "string") return null;
    names.push(name);
  }
  return uniqueSortedLines(names.join("\n"));
}

/** The engine's remotes, or null when it cannot answer and the CLI fill should. */
async function engineRemotes(
  addon: Pick<EngineAddon, "loadConfig">,
  repo: string
): Promise<GitRemote[] | null> {
  try {
    return mapEngineRemotes(JSON.parse(await addon.loadConfig(repo)));
  } catch {
    return null;
  }
}

/** The engine's author names, or null when it cannot answer (an unborn branch). */
async function engineAuthors(
  addon: Pick<EngineAddon, "authors">,
  repo: string,
  useMailmap: boolean
): Promise<string[] | null> {
  try {
    const payload = useMailmap ? await addon.authors(repo, true) : await addon.authors(repo);
    return mapEngineAuthors(JSON.parse(payload));
  } catch {
    return null;
  }
}

/**
 * Compose the project shape from one engine payload plus the CLI fills.
 * Piece order and error precedence mirror the CLI implementation. A declined
 * outcome (with its cause) signals an unmappable stash or an engine config
 * the CLI must serve: fall back, do not ship partial.
 */
export async function composeEngineRepoInfo(
  fills: EngineRepoInfoFills,
  info: EngineRepoInfo
): Promise<FillOutcome<QueryResult<"loadRepoInfo">>> {
  const context = {
    repo: fills.repo,
    useMailmap: fills.useMailmap,
    record: fills.recordGitCommand
  };
  const addon = fills.addon ?? null;
  // With an addon present none of these spawn `git`: the engine answers the
  // head commit, the remotes and the authors in process. Three `git` spawns on
  // the graph-open path is what made the engine read cost the same as the CLI
  // one, and removing them is the point of this composition.
  //
  // Each piece falls back to its own CLI fill rather than rolling the whole
  // read back, because the engine legitimately cannot answer some of them:
  // `authors` errors on an unborn branch, where the CLI fill returns the
  // empty-with-error shape the view already handles. Rolling back instead
  // would take the CLI path for every empty repository and lose the parity
  // the CLI fill already has.
  const [headResult, remotesResult, configResult, authorsResult] = await Promise.all([
    addon === null
      ? loadHead(fills.git, context)
      : loadEngineHeadCommit(addon, fills.repo).then((headCommit) =>
          headCommit === null
            ? loadHead(fills.git, context)
            : { value: { head: info.head, headCommit }, error: null }
        ),
    addon === null
      ? loadRemotes(fills.git, context)
      : engineRemotes(addon, fills.repo).then((remotes) =>
          remotes === null ? loadRemotes(fills.git, context) : { value: remotes, error: null }
        ),
    loadFillConfig(fills),
    addon === null
      ? loadAuthors(fills.git, context)
      : engineAuthors(addon, fills.repo, fills.useMailmap === true).then((authors) =>
          authors === null ? loadAuthors(fills.git, context) : { value: authors, error: null }
        )
  ]);
  if (!configResult.ok) return configResult;

  const stashes: GitStash[] = [];
  for (const stash of info.stashes) {
    const mapped = mapEngineStash(stash);
    if (mapped === null) return { ok: false, cause: "stashMapping:unmappableSelector" };
    stashes.push(mapped);
  }

  const repoInfo: GitRepoInfo = {
    isRepo: true,
    head: info.head,
    headCommit: headResult.value.headCommit,
    authors: authorsResult.value,
    tags: uniqueSortedLines(info.tags.join("\n")),
    remotes: remotesResult.value,
    stashes,
    stashCount: stashes.length,
    config: configResult.value.value
  };
  return {
    ok: true,
    value: {
      repoInfo,
      error:
        headResult.error ?? remotesResult.error ?? configResult.value.error ?? authorsResult.error
    }
  };
}
