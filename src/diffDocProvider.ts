// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as vscode from "vscode";

import { type EngineAddon, loadEngineAddon } from "./backend/engine/addon";
import { parseEngineCommitFile } from "./backend/engine/details";
import {
  readRevisionGitlink,
  showGitObject,
  startsLikeCommitHeader
} from "./backend/engine/stagedFile";
import { runGitCommand } from "./backend/utils/gitRunner";
import { logBackendRoute } from "./backend/utils/operationLog";
import { getPathFromStr } from "./backend/utils/path";
import type { EngineBackend } from "./types";

/** The slice of the engine addon file content reads need. */
export type FileContentAddon = Pick<EngineAddon, "loadCommitFile">;

type DiffDocRequest = { repo: string; commit: string; filePath: string };

export type DiffDocProviderDeps = {
  /** The resolved git binary, read live on every load (`config.gitPath`). */
  gitPath?: () => string;
  /** Read live on every load, so flipping the backend needs no reload. */
  backend?: () => EngineBackend;
  addonProvider?: () => FileContentAddon | null;
  /** Whether Git confirmed it accepts the repository; see `RepoSearch.isVerified`. */
  isVerified?: (repo: string) => boolean;
};

const utf8Encoder = new TextEncoder();

/** How long bytes read for `stat` wait for the `readFile` that usually follows at once. */
const UNREAD_BYTES_KEPT_MS = 30_000;

/**
 * How many version reads run at the same time. VS Code's multi-file diff
 * editor asks for every file of a comparison at once, so one open can be
 * hundreds of reads together; the Git clients cap their processes at six
 * (`maxConcurrentProcesses`), and these reads stay inside the same bound.
 */
const MAX_CONCURRENT_READS = 6;

/**
 * Old file versions, handed to VS Code as the bytes Git holds for them.
 *
 * Serving bytes through a file system, instead of finished text through a
 * text document provider, leaves the decoding to VS Code: it applies the
 * user's `files.encoding`, also a value set for one language only, exactly
 * as it does for the file on disk. A Shift-JIS or Latin-1 file therefore
 * reads the same on both sides of a diff instead of showing replacement
 * characters where the UTF-8 decoding here used to fail. The file system
 * is registered read-only, so no old version can be edited.
 */
export class DiffDocProvider implements vscode.FileSystemProvider {
  public static readonly scheme = "git-graph-libre";
  private readonly gitPath: () => string;
  private readonly backend: () => EngineBackend;
  private readonly addonProvider: () => FileContentAddon | null;
  private readonly isVerified: (repo: string) => boolean;
  private readonly changeEmitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  public readonly onDidChangeFile: vscode.Event<vscode.FileChangeEvent[]> =
    this.changeEmitter.event;
  /**
   * One time for every file, all session long. Committed versions never
   * change, and a fresh time on every `stat` would make VS Code think the
   * file had changed under the open editor.
   */
  private readonly sessionTime = Date.now();
  /**
   * Loads in flight or already read for `stat`, by address. VS Code asks
   * for `stat` and then for `readFile`, so the two share one Git read;
   * `readFile` drops the entry, because VS Code keeps the decoded text
   * itself and an image opens without a document whose close could free
   * the bytes. An entry nobody reads, because only the size was asked for,
   * goes after `UNREAD_BYTES_KEPT_MS`.
   */
  private readonly loads = new Map<string, Promise<Uint8Array>>();
  /** Reads running now, and the reads waiting for a free slot, in ask order. */
  private activeReads = 0;
  private readonly waitingReads: Array<() => void> = [];

  constructor(deps: DiffDocProviderDeps = {}) {
    this.gitPath = deps.gitPath ?? (() => "git");
    this.backend = deps.backend ?? (() => "git-cli");
    this.addonProvider = deps.addonProvider ?? (() => loadEngineAddon());
    this.isVerified = deps.isVerified ?? (() => false);
  }

  public dispose() {
    this.changeEmitter.dispose();
    this.loads.clear();
  }

  /** Nothing here ever changes, so watching has nothing to report. */
  public watch(
    _uri: vscode.Uri,
    _options: { readonly recursive: boolean; readonly excludes: readonly string[] }
  ): vscode.Disposable {
    return new vscode.Disposable(() => undefined);
  }

  /**
   * The file's real size, from the one read `readFile` shares. A version
   * Git cannot read — the old side of an added file, above all — is a file
   * of 0 bytes, never "not found": the empty side of its diff depends on it.
   */
  public async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const bytes = await this.loadBytes(uri);
    return {
      type: vscode.FileType.File,
      ctime: this.sessionTime,
      mtime: this.sessionTime,
      size: bytes.byteLength
    };
  }

  public readDirectory(uri: vscode.Uri): never {
    throw vscode.FileSystemError.FileNotADirectory(uri);
  }

  public createDirectory(uri: vscode.Uri): never {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  public async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const bytes = await this.loadBytes(uri);
    this.loads.delete(uri.toString());
    return bytes;
  }

  public writeFile(
    uri: vscode.Uri,
    _content: Uint8Array,
    _options: { readonly create: boolean; readonly overwrite: boolean }
  ): never {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  public delete(uri: vscode.Uri, _options: { readonly recursive: boolean }): never {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  public rename(
    oldUri: vscode.Uri,
    _newUri: vscode.Uri,
    _options: { readonly overwrite: boolean }
  ): never {
    throw vscode.FileSystemError.NoPermissions(oldUri);
  }

  private loadBytes(uri: vscode.Uri): Promise<Uint8Array> {
    const key = uri.toString();
    let load = this.loads.get(key);
    if (load === undefined) {
      const started = this.readBytes(decodeDiffDocUri(uri));
      load = started;
      this.loads.set(key, started);
      const forget = () => {
        if (this.loads.get(key) === started) this.loads.delete(key);
      };
      // A load that failed must not stay cached: the next ask retries.
      void started.then(() => setTimeout(forget, UNREAD_BYTES_KEPT_MS), forget);
    }
    return load;
  }

  private async readBytes(request: DiffDocRequest): Promise<Uint8Array> {
    // One slot covers the whole version read, engine call and any CLI
    // fallback together, so at most `MAX_CONCURRENT_READS` Git processes
    // (and engine reads) run at the same time whichever route serves it. A
    // finished read hands its slot straight to the longest-waiting read
    // instead of freeing it first, so a read asked for in between can never
    // slip past the queue and over the limit.
    if (this.activeReads >= MAX_CONCURRENT_READS) {
      await new Promise<void>((resolve) => {
        this.waitingReads.push(resolve);
      });
    } else {
      this.activeReads += 1;
    }
    try {
      return (await this.readFromEngine(request)) ?? (await this.readFromCli(request));
    } finally {
      const next = this.waitingReads.shift();
      if (next === undefined) this.activeReads -= 1;
      else next();
    }
  }

  /**
   * The file's bytes through `git show`, run in the address's own
   * repository (each call names its folder, so no shared client can be
   * moved). A failed show is the empty file `stat` promises, with one
   * exception: a submodule entry reads as the one line `git diff` shows
   * for it, the same text the engine serves, so the two backends agree.
   * Only a failed show, or output that opens like the commit a gitlink
   * would print when its commit lives here, pays for that check.
   */
  private async readFromCli(request: DiffDocRequest): Promise<Uint8Array> {
    const object = `${request.commit}:${request.filePath}`;
    let bytes: Buffer;
    try {
      bytes = await runGitCommand(() => showGitObject(this.gitPath(), request.repo, object), {
        label: "diffDoc.show",
        repo: request.repo,
        args: ["show", object]
      });
    } catch {
      return (await this.gitlinkBytes(request)) ?? new Uint8Array(0);
    }
    if (startsLikeCommitHeader(bytes)) {
      const gitlink = await this.gitlinkBytes(request);
      if (gitlink !== null) return gitlink;
    }
    return bytes;
  }

  /** The submodule line's bytes when the address names a gitlink, else null. */
  private async gitlinkBytes(request: DiffDocRequest): Promise<Uint8Array | null> {
    const text = await readRevisionGitlink(
      request.repo,
      request.commit,
      request.filePath,
      this.gitPath()
    );
    return text === null ? null : utf8Encoder.encode(text);
  }

  /**
   * One file's bytes from the engine, or null when the CLI must serve it:
   * the git-cli preference, no loadable addon, any engine throw, a
   * malformed payload, or the binary marker (the CLI then serves the very
   * bytes, images included, not an empty document). The engine answers
   * with text only for a valid UTF-8 file, so encoding that text as UTF-8
   * gives the file's exact bytes back, byte order mark included.
   */
  private async readFromEngine(request: DiffDocRequest): Promise<Uint8Array | null> {
    const viaCli = (reason: string) => {
      logBackendRoute("loadCommitFile", `backend=cli reason=${reason}`);
      return null;
    };
    if (this.backend() !== "auto") return viaCli("setting");
    if (!this.isVerified(request.repo)) return viaCli("unverified");
    const addon = this.addonProvider();
    if (addon === null) return viaCli("engineUnavailable");
    try {
      const file = parseEngineCommitFile(
        await addon.loadCommitFile(request.repo, request.commit, request.filePath)
      );
      if (file === null) return viaCli("malformedPayload");
      if (file.binary || file.contents === null) return viaCli("binaryFile");
      logBackendRoute("loadCommitFile", "backend=engine");
      return utf8Encoder.encode(file.contents);
    } catch {
      return viaCli("engineThrew");
    }
  }
}

/**
 * The address of one old file version. Built with `Uri.from`, not by joining
 * strings for `Uri.parse`: a `#` or `?` in the path used to end the path
 * there and drop the commit and repository, and a `%` was decoded once too
 * often. The path gets a leading `/` because a file system refuses an
 * address without one; `decodeDiffDocUri` takes it off again.
 *
 * `diskUri` is the file's place on disk, for a version that VS Code shows
 * beside the file itself. The address then has the same path, because the
 * multi-file diff editor calls a file renamed when the two paths differ. The
 * path in the repository goes into the query instead.
 */
export function encodeDiffDocUri(
  repo: string,
  path: string,
  commit: string,
  diskUri?: vscode.Uri
): vscode.Uri {
  const repoPath = getPathFromStr(path);
  const query = `commit=${encodeURIComponent(commit)}&repo=${encodeURIComponent(repo)}`;
  if (diskUri !== undefined) {
    return vscode.Uri.from({
      scheme: DiffDocProvider.scheme,
      path: diskUri.path,
      query: `${query}&path=${encodeURIComponent(repoPath)}`
    });
  }
  return vscode.Uri.from({ scheme: DiffDocProvider.scheme, path: `/${repoPath}`, query });
}

export function decodeDiffDocUri(uri: vscode.Uri) {
  const queryArgs = decodeUriQueryArgs(uri.query);
  const shownPath = uri.path.startsWith("/") ? uri.path.slice(1) : uri.path;
  return { filePath: queryArgs.path ?? shownPath, commit: queryArgs.commit, repo: queryArgs.repo };
}

function decodeUriQueryArgs(query: string) {
  const queryArgs: { [key: string]: string } = {};
  for (const queryComp of query.split("&")) {
    const separator = queryComp.indexOf("=");
    if (separator === -1) continue;
    queryArgs[queryComp.slice(0, separator)] = decodeURIComponent(queryComp.slice(separator + 1));
  }
  return queryArgs;
}
