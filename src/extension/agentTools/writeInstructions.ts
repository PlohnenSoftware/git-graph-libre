// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs/promises";
import * as path from "node:path";

import * as vscode from "vscode";

import { commands } from "@/agent/commands";
import { updateInstructions } from "@/agent/instructions";
import * as l10n from "@/l10n";

const PREVIEW_SCHEME = "ggl-instructions";
const FILE_LIMIT_BYTES = 1024 * 1024;

export type InstructionsTarget = { label: string; file: string; skill: boolean };

/** Where agents look for instructions, relative to a workspace folder. */
export const TARGETS: readonly InstructionsTarget[] = [
  { label: "AGENTS.md", file: "AGENTS.md", skill: false },
  { label: ".claude/skills/ggl/SKILL.md", file: ".claude/skills/ggl/SKILL.md", skill: true }
];

export type InstructionsUi = {
  pickFolder: (folders: readonly string[]) => Promise<string | undefined>;
  pickTarget: (targets: readonly InstructionsTarget[]) => Promise<InstructionsTarget | undefined>;
  /** Whether an editor holds changes of the file that are not saved. */
  isDirty: (file: string) => boolean;
  /** Shows what would change, asks, and answers whether to write. */
  confirm: (label: string, before: string, after: string) => Promise<boolean>;
  showError: (message: string) => void;
  showInfo: (message: string) => void;
};

export type InstructionsDeps = {
  ui: InstructionsUi;
  workspaceTrusted: () => boolean;
  /** Folders of the workspace that are on this computer. */
  folders: () => string[];
  log: (line: string) => void;
};

/** A refusal whose message is shown as it is. */
class Refusal extends Error {}

type Current = {
  /** The file behind any links, inside the workspace folder. */
  file: string;
  /** Null when there is no file yet. */
  content: string | null;
  mode: number | undefined;
};

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** Follows links, and refuses any that leads out of the folder or nowhere. */
async function resolveInside(folder: string, relative: string): Promise<string> {
  const outside = () => new Refusal(l10n.t("agentTools.instructions.outside", relative));
  let existing = path.join(folder, relative);
  const missing: string[] = [];
  for (;;) {
    try {
      await fs.lstat(existing);
      break;
    } catch (error: unknown) {
      if (!isMissing(error)) throw error;
      missing.unshift(path.basename(existing));
      existing = path.dirname(existing);
    }
  }
  const real = await fs.realpath(existing).catch((error: unknown) => {
    throw isMissing(error) ? outside() : error;
  });
  const resolved = path.join(real, ...missing);
  const from = path.relative(await fs.realpath(folder), resolved);
  if (from === ".." || from.startsWith(`..${path.sep}`) || path.isAbsolute(from)) {
    throw outside();
  }
  return resolved;
}

/** The file as text that can be written back byte for byte. */
function decode(bytes: Buffer, label: string): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {
    // Not UTF-8: refused below.
  }
  throw new Refusal(l10n.t("agentTools.instructions.notText", label));
}

async function readCurrent(folder: string, target: InstructionsTarget): Promise<Current> {
  const file = await resolveInside(folder, target.file);
  try {
    const stats = await fs.stat(file);
    if (!stats.isFile() || stats.size > FILE_LIMIT_BYTES) {
      throw new Refusal(l10n.t("agentTools.instructions.notText", target.label));
    }
    const content = decode(await fs.readFile(file), target.label);
    return { file, content, mode: stats.mode };
  } catch (error: unknown) {
    if (!isMissing(error)) throw error;
    return { file, content: null, mode: undefined };
  }
}

/** A new file beside the old one, then one rename, so that no half file is left. */
async function writeWhole(current: Current, content: string): Promise<void> {
  await fs.mkdir(path.dirname(current.file), { recursive: true });
  const temporary = `${current.file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, content, { flag: "wx" });
    if (current.mode !== undefined) await fs.chmod(temporary, current.mode);
    await fs.rename(temporary, current.file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function write(
  deps: InstructionsDeps,
  folder: string,
  target: InstructionsTarget
): Promise<void> {
  const { ui } = deps;
  const current = await readCurrent(folder, target);
  if (ui.isDirty(current.file)) {
    throw new Refusal(l10n.t("agentTools.instructions.unsaved", target.label));
  }
  const update = updateInstructions(current.content, commands, target.skill);
  if (!update.ok) throw new Refusal(l10n.t("agentTools.instructions.broken", target.label));
  if (update.content === current.content) {
    ui.showInfo(l10n.t("agentTools.instructions.upToDate", target.label));
    return;
  }
  if (!(await ui.confirm(target.label, current.content ?? "", update.content))) return;
  const latest = await readCurrent(folder, target);
  if (latest.content !== current.content || ui.isDirty(latest.file)) {
    throw new Refusal(l10n.t("agentTools.instructions.changed", target.label));
  }
  await writeWhole(latest, update.content);
  ui.showInfo(l10n.t("agentTools.instructions.written", target.label));
}

/**
 * "Write Agent Instructions": shows the change to `AGENTS.md` or a skill, and
 * writes it only after the person agrees.
 */
export async function writeAgentInstructions(deps: InstructionsDeps): Promise<void> {
  const { ui } = deps;
  if (!deps.workspaceTrusted()) {
    ui.showError(l10n.t("agentTools.untrustedWorkspace"));
    return;
  }
  const folders = deps.folders();
  if (folders.length === 0) {
    ui.showError(l10n.t("agentTools.instructions.noFolder"));
    return;
  }
  try {
    const folder = folders.length === 1 ? folders[0] : await ui.pickFolder(folders);
    if (folder === undefined) return;
    const target = await ui.pickTarget(TARGETS);
    if (target === undefined) return;
    await write(deps, folder, target);
  } catch (error: unknown) {
    deps.log(`[agentTools] instructions not written: ${String(error)}`);
    const reason = error instanceof Error ? error.message : String(error);
    ui.showError(
      error instanceof Refusal ? reason : l10n.t("agentTools.instructions.failed", reason)
    );
  }
}

/** The texts of open previews, by address. */
const previews = new Map<string, string>();
let providing = false;
let previewCount = 0;

/** Both sides of the preview as read-only documents, so nothing asks to be saved. */
async function confirmInDiffEditor(label: string, before: string, after: string): Promise<boolean> {
  // One provider for the session: a question may still be open when the next is asked.
  if (!providing) {
    providing = true;
    vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, {
      provideTextDocumentContent: (uri) => previews.get(uri.toString()) ?? ""
    });
  }
  // A new address each time: VS Code keeps the text of a document it has open.
  previewCount += 1;
  const side = (name: string, text: string) => {
    const uri = vscode.Uri.from({
      scheme: PREVIEW_SCHEME,
      path: `/${previewCount}/${name}/${label}`
    });
    previews.set(uri.toString(), text);
    return uri;
  };
  const left = side("before", before);
  const right = side("after", after);
  try {
    await vscode.commands.executeCommand(
      "vscode.diff",
      left,
      right,
      l10n.t("agentTools.instructions.preview", label),
      { preview: true }
    );
    const yes = l10n.t("agentTools.instructions.write");
    // Not modal, so that the preview can be read and scrolled first.
    const answer = await vscode.window.showInformationMessage(
      l10n.t("agentTools.instructions.confirm", label),
      yes
    );
    return answer === yes;
  } finally {
    previews.delete(left.toString());
    previews.delete(right.toString());
  }
}

export function createVsCodeInstructionsDeps(log: (line: string) => void): InstructionsDeps {
  return {
    ui: {
      pickFolder: async (folders) =>
        vscode.window.showQuickPick([...folders], {
          ignoreFocusOut: true,
          placeHolder: l10n.t("agentTools.instructions.pickFolder")
        }),
      pickTarget: async (targets) =>
        vscode.window.showQuickPick([...targets], {
          ignoreFocusOut: true,
          placeHolder: l10n.t("agentTools.instructions.pickTarget")
        }),
      isDirty: (file) =>
        vscode.workspace.textDocuments.some(
          (document) => document.isDirty && path.relative(document.uri.fsPath, file) === ""
        ),
      confirm: confirmInDiffEditor,
      showError: (message) => {
        void vscode.window.showErrorMessage(message);
      },
      showInfo: (message) => {
        void vscode.window.showInformationMessage(message);
      }
    },
    workspaceTrusted: () => vscode.workspace.isTrusted,
    folders: () =>
      (vscode.workspace.workspaceFolders ?? [])
        .filter((folder) => folder.uri.scheme === "file")
        .map((folder) => folder.uri.fsPath),
    log
  };
}
