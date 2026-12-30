// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Datasets of `scripts/bench-engines.mjs`: the deterministic generated
 * fixture, and the per-repository facts and operation plan.
 *
 * Every argument an engine export needs is derived from the repository with
 * read-only git commands (`GIT_OPTIONAL_LOCKS=0`, no `gc`, no commit-graph
 * writes), so any repository works: the HEAD hash, a commit with many changed
 * files, the largest text file, a rename, an annotated tag, a stash. What a
 * repository lacks is reported as skipped, and the stash and worktree reads
 * fall back to the fixture, which has both.
 *
 * The plan is plain data (`{ fn, args }` per case), so the benchmark's worker
 * processes need no knowledge of any of this: they call `addon[fn](...args)`.
 */

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const MAX_BUFFER = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;
/** The extensions `pickBlameFile` prefers: source files with real history. */
const SOURCE_EXTENSIONS = new Set([
  ".c",
  ".h",
  ".rs",
  ".ts",
  ".tsx",
  ".js",
  ".py",
  ".go",
  ".cpp",
  ".java",
  ".cs"
]);

/* ---------- git ---------- */

/** Directories git is installed in on the platforms this project builds on, none of them user-writable. */
const GIT_LOCATIONS = [
  "/usr/bin/git",
  "/usr/local/bin/git",
  "/opt/homebrew/bin/git",
  String.raw`C:\Program Files\Git\cmd\git.exe`
];
let gitExecutable = null;

/**
 * The absolute path git is spawned by, so no `PATH` lookup decides what runs:
 * `GGL_BENCH_GIT` when set, otherwise the first of a fixed list of system
 * locations that exists.
 */
export function gitPath() {
  if (gitExecutable === null) {
    const candidates = [process.env.GGL_BENCH_GIT ?? "", ...GIT_LOCATIONS];
    gitExecutable = candidates.find((candidate) => candidate !== "" && fs.existsSync(candidate));
    if (gitExecutable === undefined) {
      gitExecutable = null;
      throw new Error("git not found in a system location: set GGL_BENCH_GIT to its absolute path");
    }
  }
  return gitExecutable;
}

/** Run read-only git in `repo`; returns stdout as text, or a Buffer with `buffer`. */
export function git(repo, args, options = {}) {
  return cp.execFileSync(
    gitPath(),
    ["--no-pager", "-c", "core.quotePath=false", "-C", repo, ...args],
    {
      encoding: options.buffer === true ? "buffer" : "utf8",
      maxBuffer: MAX_BUFFER,
      input: options.input,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat" }
    }
  );
}

/** Like `git`, or `fallback` when the command fails (no stash, no such revision). */
function gitOr(repo, args, fallback, options) {
  try {
    return git(repo, args, options);
  } catch {
    return fallback;
  }
}

function lines(text) {
  return text.split("\n").filter((line) => line !== "");
}

/** The git directory shared by every worktree of the repository at `repo`. */
export function gitCommonDir(repo) {
  const dir = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
  return path.resolve(repo, dir);
}

/** Every file under `dir` as `relative path -> "<size>:<mtimeMs>"`, for the read-only guard. */
export function snapshotTree(dir) {
  const stamps = new Map();
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const stat = fs.lstatSync(full);
        stamps.set(path.relative(dir, full), `${stat.size}:${stat.mtimeMs}`);
      }
    }
  };
  walk(dir);
  return stamps;
}

function isUtf8Text(buffer) {
  if (buffer.subarray(0, 8000).includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

/* ---------- Fixture ---------- */

const FIXTURE_BRANCHES = 40;
const FIXTURE_TAGS = 120;
const FIXTURE_BIG_LINES = 20000;
const FIXTURE_BULK_FILES = 300;
const FIXTURE_AUTHORS = 5;
const FIXTURE_ENV = {
  GIT_AUTHOR_NAME: "Bench",
  GIT_AUTHOR_EMAIL: "bench@example.invalid",
  GIT_COMMITTER_NAME: "Bench",
  GIT_COMMITTER_EMAIL: "bench@example.invalid",
  GIT_AUTHOR_DATE: "1700000000 +0000",
  GIT_COMMITTER_DATE: "1700000000 +0000",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1"
};

function fixtureGit(cwd, args, input) {
  return cp.execFileSync(gitPath(), args, {
    cwd,
    input,
    maxBuffer: MAX_BUFFER,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...FIXTURE_ENV }
  });
}

/** One line of the large fixture file: stable across versions unless rewritten. */
function bigLine(index, version) {
  const word = ((index * 2654435761 + version * 40503) >>> 0).toString(36);
  return `line ${index}: ${word} café ${version}`;
}

const fixtureTime = (n) => 1600000000 + n * 60;
const fixtureIdent = (n) =>
  `Bench ${n % FIXTURE_AUTHORS} <bench${n % FIXTURE_AUTHORS}@example.invalid>`;
const fixtureData = (text) => [`data ${Buffer.byteLength(text)}`, text];

function addCommitHeader(stream, ref, mark, n, message) {
  stream.push(
    `commit ${ref}`,
    `mark :${mark}`,
    `author ${fixtureIdent(n)} ${fixtureTime(n)} +0000`,
    `committer ${fixtureIdent(n)} ${fixtureTime(n)} +0000`,
    ...fixtureData(message)
  );
}

function addFileChange(stream, name, text) {
  stream.push(`M 100644 inline ${name}`, ...fixtureData(text));
}

/** The large file's text for the current line versions. */
function bigText(versions) {
  return `${versions.map((version, index) => bigLine(index, version)).join("\n")}\n`;
}

/** The large file's change in commit `i`: its first content, then a rewrite of ~40 lines every 80. */
function addBigFileChange(stream, versions, i) {
  if (i !== 1) {
    if (i % 80 !== 0) return;
    for (let k = 0; k < 40; k++) {
      versions[(i * 131 + k * 977) % FIXTURE_BIG_LINES] = i;
    }
  }
  addFileChange(stream, "big.txt", bigText(versions));
}

/** A side branch of one commit off `i - 1`, to be merged by commit `i`; returns its mark. */
function addSideBranch(stream, commits, number, i) {
  const mark = commits + 1000 + number;
  addCommitHeader(
    stream,
    `refs/heads/side-${number}`,
    mark,
    i,
    `side work ${number}\n\nBranch to merge.`
  );
  stream.push(`from :${i - 1}`);
  addFileChange(stream, `side-${number}.txt`, `side ${number}\n`);
  stream.push("");
  return mark;
}

function addMainHistory(stream, commits) {
  const versions = Array.from({ length: FIXTURE_BIG_LINES }, () => 0);
  let sideBranches = 0;
  for (let i = 1; i <= commits; i++) {
    const merge = i > 1 && i % 400 === 0;
    if (merge) sideBranches += 1;
    const sideMark = merge ? addSideBranch(stream, commits, sideBranches, i) : 0;
    const subject = i % 7 === 0 ? `fix: adjust thing ${i}` : `commit ${i}`;
    addCommitHeader(
      stream,
      "refs/heads/main",
      i,
      i,
      `${subject}\n\nA body line so commit bodies have something to read.`
    );
    if (i > 1) stream.push(`from :${i - 1}`);
    if (merge) stream.push(`merge :${sideMark}`);
    addFileChange(stream, `file-${i % 50}.txt`, `contents ${i}\n`);
    addBigFileChange(stream, versions, i);
    stream.push("");
  }
}

/** The bulk commit and the rename commit after the history; returns the rename's mark. */
function addBulkAndRename(stream, commits) {
  const bulk = commits + 1;
  addCommitHeader(stream, "refs/heads/main", bulk, bulk, "bulk: add many files");
  stream.push(`from :${commits}`);
  for (let f = 0; f < FIXTURE_BULK_FILES; f++) {
    addFileChange(stream, `bulk/f-${String(f).padStart(4, "0")}.txt`, `bulk file ${f}\n`);
  }
  stream.push("");
  const rename = commits + 2;
  addCommitHeader(stream, "refs/heads/main", rename, rename, "rename a file");
  stream.push(`from :${bulk}`, "R file-49.txt renamed/file-49-renamed.txt", "");
  return rename;
}

function addTag(stream, t, mark) {
  if (t % 6 !== 0) {
    stream.push(`reset refs/tags/v0.0.${t}`, `from :${mark}`, "");
    return;
  }
  stream.push(
    `tag v0.1.${t}`,
    `from :${mark}`,
    `tagger Bench <bench@example.invalid> ${fixtureTime(mark) + 5} +0000`,
    // No blank line after a tag: fast-import rejects one there, unlike after a commit.
    ...fixtureData(`Release v0.1.${t}\n\nAn annotated tag.`)
  );
}

/** Branches, remote-tracking refs and tags spread along the history. */
function addRefs(stream, commits, rename) {
  const at = (k, total) => Math.max(1, Math.floor((commits / total) * (k + 1)));
  for (let b = 0; b < FIXTURE_BRANCHES; b++) {
    stream.push(`reset refs/heads/branch-${b}`, `from :${at(b, FIXTURE_BRANCHES)}`, "");
  }
  for (let b = 0; b < 10; b++) {
    stream.push(`reset refs/remotes/origin/branch-${b}`, `from :${at(b, 10)}`, "");
  }
  stream.push(`reset refs/remotes/origin/main`, `from :${rename}`, "");
  for (let t = 0; t < FIXTURE_TAGS; t++) addTag(stream, t, at(t, FIXTURE_TAGS));
}

/**
 * The fast-import stream of the fixture: `commits` linear commits on `main`
 * with five authors, a side branch merged back every 400 commits, a 20,000-line
 * file rewritten in about forty lines every 80 commits, then one commit adding
 * 300 files and one rename. Branches, lightweight and annotated tags, and a few
 * remote-tracking refs sit along the history. Every timestamp is fixed.
 */
export function fixtureStream(commits) {
  const stream = [];
  addMainHistory(stream, commits);
  const rename = addBulkAndRename(stream, commits);
  addRefs(stream, commits, rename);
  return stream.join("\n");
}

/**
 * Build the fixture under a fresh directory of `base` and return
 * `{ root, repo, worktrees }`. The repository has two stashes (one with an
 * untracked file), two linked worktrees, an `origin` remote and a dirty tree
 * with a staged change, an unstaged change and an untracked file, so every
 * export has something to read. Deterministic: fixed identities and dates.
 */
export function generateFixture(commits, base = os.tmpdir()) {
  const root = fs.mkdtempSync(path.join(base, "ggl-bench-engines-"));
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo);
  fixtureGit(repo, ["init", "--quiet", "-b", "main"]);
  fixtureGit(repo, ["config", "user.name", "Bench"]);
  fixtureGit(repo, ["config", "user.email", "bench@example.invalid"]);
  // The fixture's dates are in the past, so gc would expire its reflogs and its stashes.
  fixtureGit(repo, ["config", "gc.reflogExpire", "never"]);
  fixtureGit(repo, ["config", "gc.reflogExpireUnreachable", "never"]);
  fixtureGit(repo, ["fast-import", "--quiet"], fixtureStream(commits));
  fixtureGit(repo, ["reset", "--hard", "--quiet", "main"]);
  fixtureGit(repo, ["remote", "add", "origin", "https://example.invalid/bench.git"]);

  fs.appendFileSync(path.join(repo, "file-3.txt"), "stashed change\n");
  fs.writeFileSync(path.join(repo, "untracked-stashed.txt"), "untracked in a stash\n");
  fixtureGit(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "bench stash 1"]);
  fs.appendFileSync(path.join(repo, "file-5.txt"), "stashed change\n");
  fixtureGit(repo, ["stash", "push", "--quiet", "-m", "bench stash 2"]);

  // A HEAD reflog, which a fast-import repository starts without.
  fixtureGit(repo, ["checkout", "--quiet", "-b", "reflog-tmp"]);
  fixtureGit(repo, ["checkout", "--quiet", "main"]);
  fixtureGit(repo, ["branch", "--quiet", "-D", "reflog-tmp"]);

  const worktrees = [path.join(root, "wt-branch"), path.join(root, "wt-detached")];
  fixtureGit(repo, ["worktree", "add", "--quiet", "-b", "wt-branch", worktrees[0]]);
  fixtureGit(repo, ["worktree", "add", "--quiet", "--detach", worktrees[1]]);
  // Packed, because an unpacked object store measures loose-object IO rather than the engine.
  fixtureGit(repo, ["gc", "--quiet", "--aggressive"]);

  fs.appendFileSync(path.join(repo, "file-3.txt"), "unstaged change\n");
  fs.appendFileSync(path.join(repo, "file-4.txt"), "staged change\n");
  fixtureGit(repo, ["add", "file-4.txt"]);
  fs.writeFileSync(path.join(repo, "untracked-now.txt"), "untracked\n");
  return { root, repo, worktrees };
}

/* ---------- Derived facts ---------- */

/**
 * The tracked blobs of HEAD, largest first, as `{ sha, size, path }`.
 * `git ls-tree -r -l` prints the size padded, then a tab and the path.
 */
function listBlobs(repo) {
  const out = git(repo, ["ls-tree", "-r", "-l", "-z", "HEAD"]);
  const blobs = [];
  for (const record of out.split("\0")) {
    const match = /^(\d+) blob ([0-9a-f]+)\s+(\d+)\t([\s\S]*)$/.exec(record);
    if (match && match[1] !== "160000") {
      blobs.push({ sha: match[2], size: Number(match[3]), path: match[4] });
    }
  }
  return blobs.sort((x, y) => y.size - x.size);
}

/** The first candidate whose blob reads as UTF-8 text, or null. */
function firstTextBlob(repo, candidates, limit = 40) {
  for (const candidate of candidates.slice(0, limit)) {
    const buffer = gitOr(repo, ["cat-file", "blob", candidate.sha], null, { buffer: true });
    if (buffer !== null && isUtf8Text(buffer)) return candidate;
  }
  return null;
}

/** The commit among the newest `window` non-merge commits with the most changed files. */
function manyFilesCommit(repo, window) {
  const out = git(repo, [
    "log",
    "-n",
    String(window),
    "--no-merges",
    "--format=%x01%H",
    "--name-only"
  ]);
  let best = null;
  for (const chunk of out.split("\x01").slice(1)) {
    const [hash, ...rest] = chunk.split("\n");
    const files = rest.filter((line) => line !== "").length;
    if (best === null || files > best.files) best = { hash: hash.trim(), files };
  }
  return best;
}

/** The newest rename whose target still exists at HEAD: `{ commit, parent, oldPath, newPath }`. */
function findRename(repo, hashes) {
  const out = gitOr(
    repo,
    ["diff-tree", "--stdin", "-r", "-M", "--diff-filter=R", "--name-status", "-z"],
    "",
    { input: `${hashes.join("\n")}\n` }
  );
  // The stream is NUL-separated: a commit id, then `R<score>`, old path and new
  // path for each rename it made; commits without a rename print nothing.
  const fields = out.split("\0");
  let commit = null;
  for (let i = 0; i < fields.length; i++) {
    if (/^[0-9a-f]{40}$/.test(fields[i])) {
      commit = fields[i];
    } else if (/^R\d+$/.test(fields[i]) && commit !== null) {
      const [oldPath, newPath] = [fields[i + 1], fields[i + 2]];
      i += 2;
      const exists = gitOr(repo, ["cat-file", "-e", `HEAD:${newPath}`], null) !== null;
      const parent = gitOr(repo, ["rev-parse", "--verify", "--quiet", `${commit}^`], "").trim();
      if (exists && parent !== "") return { commit, parent, oldPath, newPath };
    }
  }
  return null;
}

/** The text file changed most between `base` and HEAD that is modified on both sides and under 1 MiB. */
function churnFile(repo, base, sizeOf) {
  const out = gitOr(
    repo,
    ["diff", "--no-renames", "--diff-filter=M", "--numstat", "-z", base, "HEAD"],
    ""
  );
  let best = null;
  for (const record of out.split("\0")) {
    const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(record);
    if (!match) continue;
    const churn = Number(match[1]) + Number(match[2]);
    const size = sizeOf.get(match[3]) ?? Number.POSITIVE_INFINITY;
    if (size < MIB && (best === null || churn > best.churn)) best = { path: match[3], churn };
  }
  return best;
}

/** Read a blob as text at a revision, or null when it is missing or not UTF-8 text. */
function showText(repo, rev, file) {
  const buffer = gitOr(repo, ["show", `${rev}:${file}`], null, { buffer: true });
  return buffer !== null && isUtf8Text(buffer) ? buffer.toString("utf8") : null;
}

/** Stashes of a repository as the engine's `GitCommitStash` payloads plus their hashes. */
function readStashes(repo) {
  const out = gitOr(repo, ["stash", "list", "--format=%H%x09%P"], "");
  return lines(out).map((line, index) => {
    const [hash, parents] = line.split("\t");
    const [base, , untracked] = (parents ?? "").split(" ");
    return {
      hash,
      selector: `refs/stash@{${index}}`,
      baseHash: base,
      untrackedFilesHash: untracked ?? null
    };
  });
}

/** The paths changed from `base` (or the empty tree, for a root commit) to `to`, at most 3000. */
function changedPaths(repo, base, to) {
  const args = base
    ? ["diff", "--no-renames", "--name-only", "-z", base, to]
    : ["diff-tree", "--root", "-r", "--no-renames", "--name-only", "-z", to];
  return lines(gitOr(repo, args, "").replaceAll("\0", "\n")).slice(0, 3000);
}

/**
 * Everything the plan needs to know about one repository. Read-only; each
 * lookup that finds nothing leaves its field null and the plan skips the
 * operation that needed it, with the reason.
 */
export function deriveFacts(repo) {
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  const commitCount = Number(git(repo, ["rev-list", "--count", "HEAD"]).trim());
  const recent = lines(git(repo, ["rev-list", "--max-count=1000", "HEAD"]));
  const older = recent[Math.min(40, recent.length - 1)];
  const deeper = recent[recent.length - 1];
  const merge =
    lines(gitOr(repo, ["rev-list", "--merges", "--max-count=1", "HEAD"], ""))[0] ?? null;
  const branch = gitOr(repo, ["symbolic-ref", "--short", "-q", "HEAD"], "").trim() || null;
  const remote = lines(gitOr(repo, ["remote"], ""))[0] ?? "origin";

  const blobs = listBlobs(repo);
  const sizeOf = new Map(blobs.map((blob) => [blob.path, blob.size]));
  const largeFile = firstTextBlob(
    repo,
    blobs.filter((blob) => blob.size <= 8 * MIB)
  );
  const small = blobs.filter((blob) => blob.size < MIB && blob.size > 0);
  const blameFile =
    firstTextBlob(
      repo,
      small.filter((blob) => SOURCE_EXTENSIONS.has(path.extname(blob.path)))
    ) ?? firstTextBlob(repo, small);

  const many = manyFilesCommit(repo, 1000);
  const manyParent = many
    ? gitOr(repo, ["rev-parse", "--verify", "--quiet", `${many.hash}^`], "").trim() || null
    : null;
  const manyPaths = many ? changedPaths(repo, manyParent, many.hash) : [];

  const churnBase = recent[Math.min(200, recent.length - 1)];
  const churn = churnBase && churnBase !== head ? churnFile(repo, churnBase, sizeOf) : null;
  const olderPaths = changedPaths(repo, older, head);

  const tags = lines(
    gitOr(
      repo,
      [
        "for-each-ref",
        "--count=300",
        "--sort=-creatordate",
        "--format=%(objecttype)\t%(refname:short)",
        "refs/tags"
      ],
      ""
    )
  ).map((line) => line.split("\t"));
  const tag = (tags.find(([type]) => type === "tag") ?? tags[0])?.[1] ?? null;

  const worktreeCount = lines(gitOr(repo, ["worktree", "list", "--porcelain"], "")).filter((line) =>
    line.startsWith("worktree ")
  ).length;

  return {
    head,
    commitCount,
    older,
    deeper,
    merge,
    branch,
    remote,
    recent,
    largeFile,
    blameFile,
    many: many ? { ...many, parent: manyParent, paths: manyPaths } : null,
    churn: churn ? { ...churn, base: churnBase } : null,
    olderPaths,
    rename: findRename(repo, lines(git(repo, ["rev-list", "--max-count=5000", "HEAD"]))),
    tag,
    stashes: readStashes(repo),
    worktreeCount,
    texts:
      churn && churnBase
        ? {
            before: showText(repo, churnBase, churn.path),
            after: showText(repo, head, churn.path)
          }
        : null
  };
}

/* ---------- Plan ---------- */

const DIFF_OPTIONS = JSON.stringify({
  ignoreTrimWhitespace: false,
  maxComputationTimeMs: 0,
  computeMoves: false,
  extendToSubwords: false
});

/** The `load_commits` options JSON, as `buildLoadCommitsOptions` builds it for a show-all load. */
function commitsOptions(overrides = {}) {
  return JSON.stringify({
    branches: null,
    authors: null,
    maxCommits: 250,
    showTags: true,
    showRemoteBranches: true,
    showRemoteHeads: true,
    deferRemoteRefs: false,
    includeCommitsMentionedByReflogs: false,
    onlyFollowFirstParent: false,
    commitOrdering: "date",
    remotes: [],
    hideRemotes: [],
    filterPaths: [],
    deferUncommittedChanges: false,
    showUncommittedChanges: true,
    showUntrackedFiles: true,
    showCommitsOnlyReferencedByTags: true,
    useMailmap: false,
    useAuthorDate: false,
    ...overrides
  });
}

function searchOptions(query, hidden = false) {
  return JSON.stringify({
    query,
    includeHidden: hidden,
    onlyHidden: false,
    offset: 0,
    pageSize: 200,
    branches: null,
    authors: null,
    showTags: true,
    showRemoteBranches: true,
    hideRemotes: [],
    useAuthorDate: false,
    useMailmap: false
  });
}

const REF_OPTIONS = JSON.stringify({
  showRemoteBranches: true,
  showRemoteHeads: false,
  hideRemotes: [],
  showStashes: true
});

function createPlanner(repo) {
  const cases = [];
  const skipped = [];
  return {
    repo,
    cases,
    skipped,
    add: (op, fn, label, args, extra = {}) => cases.push({ label, op, fn, repo, args, ...extra }),
    skip: (label, reason) => skipped.push({ label, reason })
  };
}

function planCommitPages(p, facts) {
  const { add, repo } = p;
  add("open_repository", "openRepository", "open_repository (cold)", [repo], { cold: true });
  add("repo_root", "repoRoot", "repo_root", [repo]);
  add("load_repo_info", "loadRepoInfo", "load_repo_info", [repo, REF_OPTIONS]);
  add("load_refs", "loadRefs", "load_refs", [repo, REF_OPTIONS]);

  add("load_commits", "loadCommits", "load_commits (250)", [repo, commitsOptions()]);
  add("load_commits", "loadCommits", "load_commits (750)", [
    repo,
    commitsOptions({ maxCommits: 750 })
  ]);
  add("load_commits", "loadCommits", "load_commits (250, topo)", [
    repo,
    commitsOptions({ maxCommits: 250, commitOrdering: "topo" })
  ]);
  if (facts.branch === null) {
    p.skip("load_commits (250, current branch)", "HEAD is detached");
    return;
  }
  add("load_commits", "loadCommits", "load_commits (250, current branch)", [
    repo,
    commitsOptions({ branches: [facts.branch], showTags: false })
  ]);
}

function planCommitDetails(p, facts) {
  const { add, repo } = p;
  add("load_commit_details", "loadCommitDetails", "load_commit_details (HEAD)", [repo, facts.head]);
  if (facts.many) {
    add(
      "load_commit_details",
      "loadCommitDetails",
      `load_commit_details (${facts.many.files} files)`,
      [repo, facts.many.hash]
    );
  } else p.skip("load_commit_details (many files)", "no commits");
  if (facts.merge) {
    add("load_commit_details", "loadCommitDetails", "load_commit_details (merge)", [
      repo,
      facts.merge
    ]);
  } else p.skip("load_commit_details (merge)", "no merge commit");
}

function planComparisons(p, facts) {
  const { add, repo } = p;
  add("compare_commits", "compareCommits", "compare_commits (40 apart)", [
    repo,
    facts.older,
    facts.head
  ]);
  add("compare_commits", "compareCommits", "compare_commits (HEAD..worktree)", [
    repo,
    facts.head,
    ""
  ]);
  if (facts.many?.parent) {
    add("compare_commits", "compareCommits", "compare_commits (many files)", [
      repo,
      facts.many.parent,
      facts.many.hash
    ]);
    add(
      "load_line_counts",
      "loadLineCounts",
      `load_line_counts (${facts.many.paths.length} paths, vs parent)`,
      [repo, null, facts.many.hash, JSON.stringify(facts.many.paths)]
    );
  } else {
    p.skip("compare_commits / load_line_counts (many files)", "the widest commit is a root commit");
  }
  if (facts.olderPaths.length > 0) {
    add(
      "load_line_counts",
      "loadLineCounts",
      `load_line_counts (${facts.olderPaths.length} paths, 40 apart)`,
      [repo, facts.older, facts.head, JSON.stringify(facts.olderPaths)]
    );
  } else p.skip("load_line_counts (40 apart)", "no files differ");
}

function planFileReads(p, facts) {
  const { add, repo } = p;
  if (facts.largeFile) {
    add("load_commit_file", "loadCommitFile", `load_commit_file (${kib(facts.largeFile.size)})`, [
      repo,
      facts.head,
      facts.largeFile.path
    ]);
  } else p.skip("load_commit_file", "no text file at HEAD");
  if (!facts.blameFile) {
    p.skip("load_index_file", "no source text file under 1 MiB");
    p.skip("load_blame", "no source text file under 1 MiB");
    return;
  }
  add("load_index_file", "loadIndexFile", `load_index_file (${kib(facts.blameFile.size)})`, [
    repo,
    facts.blameFile.path
  ]);
  add(
    "load_blame",
    "loadBlame",
    `load_blame (${kib(facts.blameFile.size)})`,
    [repo, facts.blameFile.path, "HEAD"],
    { cli: { kind: "blame", rev: "HEAD", file: facts.blameFile.path } }
  );
}

function planFileDiffs(p, facts) {
  const { add, repo } = p;
  if (!facts.churn) {
    p.skip("diff_file_at_revisions", "no file modified in the last 200 commits");
    p.skip("diff_texts", "no file modified in the last 200 commits");
    return;
  }
  add(
    "diff_file_at_revisions",
    "diffFileAtRevisions",
    `diff_file_at_revisions (${facts.churn.churn} lines)`,
    [repo, facts.churn.base, facts.head, facts.churn.path, facts.churn.path, DIFF_OPTIONS]
  );
  if (facts.texts?.before != null && facts.texts?.after != null) {
    add("diff_texts", "diffTexts", `diff_texts (${kib(facts.texts.after.length)})`, [
      facts.texts.before,
      facts.texts.after,
      DIFF_OPTIONS
    ]);
  } else p.skip("diff_texts", "the churned file is not text on both sides");
}

function planHistoryScans(p, facts) {
  const { add, repo } = p;
  const search = (label, options) =>
    add("deep_search_page", "deepSearchPage", `deep_search_page (${label})`, [repo, options, 1]);
  search("term", searchOptions("fix"));
  search("no hit", searchOptions("zzz-no-such-term-qqq"));
  search("hash", searchOptions(facts.head.slice(0, 7)));
  search("term, hidden commits", searchOptions("fix", true));
  add("author_stats", "authorStats", "author_stats", [repo]);
  add("activity_heatmap", "activityHeatmap", "activity_heatmap", [repo]);
  add("authors", "authors", "authors", [repo]);
  add("count_commits_before", "countCommitsBefore", "count_commits_before (1000 back)", [
    repo,
    null,
    facts.deeper,
    true,
    false
  ]);
  add("load_commit_bodies", "loadCommitBodies", "load_commit_bodies (250)", [
    repo,
    facts.recent.slice(0, 250)
  ]);
  add("load_commit_summaries", "loadCommitSummaries", "load_commit_summaries (250)", [
    repo,
    facts.recent.slice(0, 250)
  ]);
  add("load_reflog", "loadReflog", "load_reflog (HEAD, 200)", [repo, "HEAD", 200, 0]);
}

function planRepositoryState(p, facts) {
  const { add, repo } = p;
  if (facts.tag) add("load_tag_details", "loadTagDetails", "load_tag_details", [repo, facts.tag]);
  else p.skip("load_tag_details", "no tags");
  if (facts.rename) {
    add("new_path_of_renamed_file", "newPathOfRenamedFile", "new_path_of_renamed_file", [
      repo,
      facts.rename.parent,
      facts.rename.oldPath
    ]);
  } else p.skip("new_path_of_renamed_file", "no rename in the last 5000 commits");

  add("load_uncommitted_details", "loadUncommittedDetails", "load_uncommitted_details", [repo]);
  add(
    "count_uncommitted_changes",
    "countUncommittedChanges",
    "count_uncommitted_changes (untracked)",
    [repo, true]
  );
  add(
    "count_uncommitted_changes",
    "countUncommittedChanges",
    "count_uncommitted_changes (tracked)",
    [repo, false]
  );

  add("config_list", "configList", "config_list (local)", [repo, true]);
  add("config_list", "configList", "config_list (global)", [repo, false]);
  add("load_config", "loadConfig", "load_config", [repo]);
  add("remote_url", "remoteUrl", "remote_url", [repo, facts.remote]);
  add("submodules", "submodules", "submodules", [repo]);
}

/** Stashes and linked worktrees: the repository's own when it has them, the fixture's otherwise. */
function planFixtureBacked(p, facts, fixture) {
  const ownStashes = facts.stashes.length > 0;
  const stashRepo = ownStashes ? p.repo : fixture?.repo;
  const stashes = ownStashes ? facts.stashes : fixture?.facts.stashes;
  const tail = stashRepo === p.repo ? "" : " [fixture]";
  const entry = (op, fn, args) => ({
    label: `${op}${tail}`,
    op,
    fn,
    repo: stashRepo,
    args,
    fixture: stashRepo !== p.repo
  });
  if (stashRepo && stashes?.length > 0) {
    const stash = stashes[0];
    const payload = JSON.stringify({
      selector: stash.selector,
      baseHash: stash.baseHash,
      untrackedFilesHash: stash.untrackedFilesHash
    });
    p.cases.push(
      entry("load_stashes", "loadStashes", [stashRepo]),
      entry("load_stash_details", "loadStashDetails", [stashRepo, stash.hash, payload])
    );
  } else {
    p.skip("load_stashes", "no stash here and no fixture");
    p.skip("load_stash_details", "no stash here and no fixture");
  }

  const worktreeRepo = facts.worktreeCount > 1 ? p.repo : fixture?.repo;
  if (!worktreeRepo) {
    p.skip("list_worktrees", "no linked worktree here and no fixture");
    return;
  }
  const onFixture = worktreeRepo !== p.repo;
  p.cases.push({
    label: `list_worktrees${onFixture ? " [fixture]" : ""}`,
    op: "list_worktrees",
    fn: "listWorktrees",
    repo: worktreeRepo,
    args: [worktreeRepo],
    fixture: onFixture
  });
}

/**
 * The operations to time for one repository, as
 * `{ label, op, fn, repo, args, cold?, fixture?, cli? }`, plus `skipped`
 * entries naming what could not be planned and why. `op` is the Rust export
 * name, `fn` the camelCase name napi exposes. A case whose repository is the
 * fixture (`fixture: true`) is one the dataset itself could not supply.
 *
 * `fixture` is `{ repo, facts }` of the generated fixture, which supplies the
 * stash and worktree reads when `repo` has none; pass null to skip those instead.
 */
export function buildPlan(repo, facts, fixture) {
  const planner = createPlanner(repo);
  planCommitPages(planner, facts);
  planCommitDetails(planner, facts);
  planComparisons(planner, facts);
  planFileReads(planner, facts);
  planFileDiffs(planner, facts);
  planHistoryScans(planner, facts);
  planRepositoryState(planner, facts);
  planFixtureBacked(planner, facts, fixture);
  return { cases: planner.cases, skipped: planner.skipped };
}

function kib(size) {
  return size >= MIB
    ? `${(size / MIB).toFixed(1)} MiB`
    : `${Math.max(1, Math.round(size / 1024))} KiB`;
}

/** Operations deliberately left out of the timing, with the reason the output states. */
export const UNTIMED = [
  ["engine_version", "a constant string; timing it measures the napi call boundary only"],
  ["close_repository", "drops a handle; it is the reset between cold open runs, not a read"],
  ["close_all_repositories", "drops every handle; teardown, not a read"],
  ["open_repository_count", "a counter read; nothing to measure"]
];
