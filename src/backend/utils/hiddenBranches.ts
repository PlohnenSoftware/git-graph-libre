// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The `repository.hideBranches` patterns: branch names and glob patterns the
 * graph never shows — not as walk tips on a show-all load, not as commit
 * labels, and not in the Branches dropdown. The checked-out branch is the
 * callers' exemption, not this module's: a caller that knows it never asks
 * about it.
 *
 * Matching is git's wildmatch in its non-pathname form, the form `--exclude`
 * and the engine's `gix::glob::wildmatch` both use: `*` and `?` cross `/`,
 * `[...]` is a character class, and `\` escapes the next character. A remote
 * branch (`<remote>/<branch>`) is matched through the remote's name, exactly
 * as the star-slash `--exclude` form matches it for `--remotes`.
 */

export function normalizeHiddenBranches(patterns: readonly string[] | undefined): string[] {
  const normalized: string[] = [];
  for (const pattern of patterns ?? []) {
    const value = pattern.trim();
    if (value !== "" && !normalized.includes(value)) normalized.push(value);
  }
  return normalized;
}

const regexSpecials = /[.*+?()|[\]{}^$\\]/;

function escapeLiteral(char: string): string {
  return regexSpecials.test(char) ? `\\${char}` : char;
}

/** One `[...]` class starting at `open` in `pattern`, as regex source and the index past it. */
function characterClass(pattern: string, open: number): { source: string; next: number } | null {
  let index = open + 1;
  let source = "[";
  if (pattern[index] === "!" || pattern[index] === "^") {
    source += "^";
    index++;
  }
  // A `]` first (or first after the negation) is a literal member, not the close.
  if (pattern[index] === "]") {
    source += "\\]";
    index++;
  }
  let closed = false;
  for (; index < pattern.length; index++) {
    const char = pattern[index] as string;
    if (char === "]") {
      closed = true;
      break;
    }
    source += char === "\\" && index + 1 < pattern.length ? `\\${pattern[++index]}` : char;
  }
  if (!closed) return null;
  return { source: `${source}]`, next: index + 1 };
}

function wildmatchRegExp(pattern: string): RegExp {
  let source = "^";
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index] as string;
    if (char === "*") {
      source += ".*";
    } else if (char === "?") {
      source += ".";
    } else if (char === "\\") {
      source += index + 1 < pattern.length ? escapeLiteral(pattern[++index] as string) : "\\\\";
    } else if (char === "[") {
      const parsed = characterClass(pattern, index);
      if (parsed === null) {
        source += "\\[";
      } else {
        source += parsed.source;
        index = parsed.next - 1;
      }
    } else {
      source += escapeLiteral(char);
    }
  }
  return new RegExp(`${source}$`);
}

export type HiddenBranchMatcher = {
  /** No patterns at all: every answer below is false. */
  readonly isEmpty: boolean;
  /** A local branch name, matched whole. */
  local(name: string): boolean;
  /** A remote branch as `<remote>/<branch>`, matched through the remote's name. */
  remote(remoteRef: string): boolean;
};

/** The matcher for one load: patterns compiled once, refs judged by name alone. */
export function hiddenBranchMatcher(patterns: readonly string[] | undefined): HiddenBranchMatcher {
  const normalized = normalizeHiddenBranches(patterns);
  const local = normalized.map(wildmatchRegExp);
  const remote = normalized.map((pattern) => wildmatchRegExp(`*/${pattern}`));
  return {
    isEmpty: normalized.length === 0,
    local: (name) => local.some((regExp) => regExp.test(name)),
    remote: (remoteRef) => remote.some((regExp) => regExp.test(remoteRef))
  };
}

/** The `--exclude=` args a show-all `git log --branches` takes for these patterns. */
export function branchExcludeArgs(patterns: readonly string[] | undefined): string[] {
  return normalizeHiddenBranches(patterns).map((pattern) => `--exclude=${pattern}`);
}

/** The `--exclude=` args a show-all `git log --remotes` takes for these patterns. */
export function remoteBranchExcludeArgs(patterns: readonly string[] | undefined): string[] {
  return normalizeHiddenBranches(patterns).map((pattern) => `--exclude=*/${pattern}`);
}
