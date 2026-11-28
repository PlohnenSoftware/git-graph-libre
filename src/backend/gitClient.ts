import type { SimpleGit, SimpleGitOptions } from "simple-git";
import { simpleGit } from "simple-git";

/**
 * Ambient environment variables that `simple-git` 4.x may forward to Git child
 * processes. Every other `GIT_*` / editor / pager variable stays blocked by
 * `simple-git`'s environment guard (`GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`,
 * `GIT_CONFIG_PARAMETERS`, `GIT_EXEC_PATH`, `GIT_EXTERNAL_DIFF`,
 * `GIT_TEMPLATE_DIR`, etc.).
 *
 * - `GIT_ASKPASS`, `SSH_ASKPASS`, `GIT_SSH`, `GIT_SSH_COMMAND`: VS Code's own
 *   credential/devcontainer helper and user SSH settings for remote actions.
 * - `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`, `GIT_CONFIG_NOSYSTEM`: custom
 *   config locations in containers, dotfiles, and tests, keeping CLI reads in
 *   step with the Rust engine (`gix`).
 * - `GIT_TERMINAL_PROMPT`, `GIT_SSL_*`, `GIT_HTTP_*`: non-interactive prompts
 *   and corporate TLS/proxy configuration.
 */
export const ALLOWED_GIT_ENVIRONMENT: readonly string[] = Object.freeze([
  "GIT_ASKPASS",
  "SSH_ASKPASS",
  "GIT_SSH",
  "GIT_SSH_COMMAND",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_TERMINAL_PROMPT",
  "GIT_SSL_CAINFO",
  "GIT_SSL_CAPATH",
  "GIT_SSL_NO_VERIFY",
  "GIT_SSL_CERT",
  "GIT_SSL_KEY",
  "GIT_SSL_CERT_PASSWORD_PROTECTED",
  "GIT_HTTP_PROXY_AUTHMETHOD",
  "GIT_HTTP_USER_AGENT"
]);

export type CreateSimpleGitOptions = Partial<SimpleGitOptions> & {
  /**
   * Permits top-level `-C <path>` on this instance. Enable only for instances
   * that run `worktreeChanges` (`git -C <listed-worktree> status`), where the
   * path is verified against `git worktree list` first.
   */
  allowWorktreeDirFlag?: boolean;
};

/**
 * Creates a `simple-git` instance configured with this project's environment
 * allowlist and safety defaults. Prefer this over bare `simpleGit(...)` so
 * every call site shares the same `simple-git` 4.x policy.
 */
export function createSimpleGit(options: CreateSimpleGitOptions | string): SimpleGit {
  const base: CreateSimpleGitOptions = typeof options === "string" ? { baseDir: options } : options;
  const { allowWorktreeDirFlag = false, allowEnvironment, unsafe, ...rest } = base;
  const mergedEnvironment = allowEnvironment
    ? [...new Set([...ALLOWED_GIT_ENVIRONMENT, ...allowEnvironment])]
    : [...ALLOWED_GIT_ENVIRONMENT];
  const mergedUnsafe = allowWorktreeDirFlag ? { ...unsafe, allowUnsafeConfigPaths: true } : unsafe;
  return simpleGit({
    ...rest,
    allowEnvironment: mergedEnvironment,
    ...(mergedUnsafe ? { unsafe: mergedUnsafe } : {})
  });
}

function createRepoClient(repoPath: string, gitPath: string): SimpleGit {
  return createSimpleGit({
    baseDir: repoPath,
    binary: gitPath,
    maxConcurrentProcesses: 6,
    trimmed: false,
    allowWorktreeDirFlag: true
  });
}

export type GitClient = ReturnType<typeof gitClientFactory>;
export type GitInstance = GitClient["getInstance"];

export function gitClientFactory(repoPath: string, gitPath: string) {
  let currentRepo = repoPath;
  let currentGitPath = gitPath;
  let git: SimpleGit = createRepoClient(currentRepo, currentGitPath);

  return {
    getInstance: (): SimpleGit => git,
    setRepo(newRepoPath: string) {
      currentRepo = newRepoPath;
      git = createRepoClient(currentRepo, currentGitPath);
    },
    setGitPath(newGitPath: string) {
      currentGitPath = newGitPath;
      git = createRepoClient(currentRepo, currentGitPath);
    }
  };
}
