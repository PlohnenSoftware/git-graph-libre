// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";

import { resolveGitBinary } from "@/agent/git";
import { type AgentRepo, resolveRepo } from "@/agent/repo";
import { addTrust, isTrusted } from "@/agent/trust";
import { mapSequential } from "@/backend/utils/sequential";
import * as l10n from "@/l10n";

import { shellQuote } from "./launcher";

export type RepositoryItem = { label: string; description: string; commonDir: string };

/** The VS Code calls the setup makes. */
export type SetupUi = {
  /** Offers to turn the setting on; false when the person declines. */
  offerToEnable: () => Promise<boolean>;
  /** A list with checkboxes; undefined when dismissed. */
  pickRepositories: (items: RepositoryItem[]) => Promise<readonly RepositoryItem[] | undefined>;
  showError: (message: string) => void;
  /** Opens text in a new, unsaved Markdown editor. */
  showText: (markdown: string) => Promise<void>;
};

export type SetupDeps = {
  ui: SetupUi;
  enabled: () => boolean;
  /** Writes the launcher and registers, as the setting says. */
  sync: () => Promise<void>;
  launcher: () => string;
  workspaceTrusted: () => boolean;
  workspaceFolders: () => string[];
  /** Repositories the extension knows. */
  repositories: () => string[];
  gitPath: () => string;
  log: (line: string) => void;
  platform?: NodeJS.Platform;
};

function contains(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

/** A repository inside a workspace folder, or one that holds a workspace folder. */
export function ofWorkspace(repo: string, folders: readonly string[]): boolean {
  return folders.some((folder) => contains(folder, repo) || contains(repo, folder));
}

/** One entry for each repository not yet trusted, however many worktrees it has. */
async function untrustedRepositories(deps: SetupDeps): Promise<RepositoryItem[]> {
  const git = resolveGitBinary(deps.gitPath());
  const folders = deps.workspaceFolders();
  const candidates = deps
    .repositories()
    .filter((repo) => ofWorkspace(repo, folders))
    .toSorted((left, right) => left.length - right.length || left.localeCompare(right));
  const found = await mapSequential(candidates, async (repo): Promise<AgentRepo | null> => {
    try {
      return await resolveRepo(repo, git);
    } catch (error: unknown) {
      deps.log(`[agentTools] ${repo} is not offered: ${String(error)}`);
      return null;
    }
  });
  const items = new Map<string, RepositoryItem>();
  for (const repo of found) {
    if (repo === null || items.has(repo.commonDir) || isTrusted(repo.commonDir)) continue;
    items.set(repo.commonDir, {
      label: path.basename(repo.root),
      description: repo.root,
      commonDir: repo.commonDir
    });
  }
  return [...items.values()];
}

function codeBlock(language: string, ...lines: string[]): string[] {
  return [`\`\`\`${language}`, ...lines, "```", ""];
}

/** The text a person copies into a terminal agent. It names no versioned folder. */
export function terminalAgentText(launcher: string, platform: NodeJS.Platform): string {
  const windows = platform === "win32";
  const quoted = windows ? `"${launcher}"` : shellQuote(launcher);
  const call = windows ? `& ${quoted}` : quoted;
  // An MCP client starts a program, and Windows starts a script through cmd.
  const server = windows ? `cmd /c ${quoted} mcp` : `${quoted} mcp`;
  return [
    `# ${l10n.t("agentTools.text.title")}`,
    "",
    l10n.t("agentTools.text.terminal"),
    "",
    ...codeBlock("sh", "ggl brief"),
    l10n.t("agentTools.text.outside"),
    "",
    ...codeBlock(windows ? "powershell" : "sh", `${call} brief`),
    l10n.t("agentTools.text.mcp"),
    "",
    ...codeBlock(windows ? "powershell" : "sh", `claude mcp add ggl -- ${server}`),
    l10n.t("agentTools.text.trust"),
    ""
  ].join("\n");
}

/**
 * "Set Up Agent Tools": asks which repositories of the trusted workspace `ggl`
 * may read, and shows what to copy for agents in a terminal.
 */
export async function setUpAgentTools(deps: SetupDeps): Promise<void> {
  if (!deps.workspaceTrusted()) {
    deps.ui.showError(l10n.t("agentTools.untrustedWorkspace"));
    return;
  }
  if (!deps.enabled() && !(await deps.ui.offerToEnable())) return;
  await deps.sync();
  try {
    const items = await untrustedRepositories(deps);
    if (items.length > 0) {
      const picked = await deps.ui.pickRepositories(items);
      if (picked === undefined) return;
      for (const item of picked) addTrust(item.commonDir);
    }
    await deps.ui.showText(terminalAgentText(deps.launcher(), deps.platform ?? process.platform));
  } catch (error: unknown) {
    deps.log(`[agentTools] setup failed: ${String(error)}`);
    deps.ui.showError(
      l10n.t("agentTools.failed", error instanceof Error ? error.message : String(error))
    );
  }
}
