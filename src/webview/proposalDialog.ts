// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the commit dialog shows when an agent proposed the commit (AT19):
 * the message and every hunk in full. A person decides by what they see
 * here, so characters that hide or reorder text are written out (as in the
 * rebase editor's proposal view), and nothing is cut.
 */

import type { CommitFile, CommitHunk } from "@/agent/proposal";
import { octicon } from "@/octicons";
import type { ProposedCommit } from "@/types";
import { hasMisleadingCharacters, plainTextHtml } from "@/webview/rebaseEditor/proposal";
import { escapeHtml } from "@/webview/utils/html";

export const COMMIT_MESSAGE_ID = "commitProposalMessage";
export const COMMIT_NOTICE_ID = "commitProposalNotice";

function pathHtml(file: string): string {
  return `<span class="commitProposalPath">${plainTextHtml(file)}</span>`;
}

function filled(template: string, ...parts: string[]): string {
  // One pass over the template, so a part holding "{1}" (a branch name can)
  // is shown as it is instead of taking the next part's place.
  return template.replace(/\{(\d+)\}/g, (whole, index: string) => parts[Number(index)] ?? whole);
}

function fileHeading(file: CommitFile): string {
  if (file.oldPath === null && file.newPath !== null) {
    return filled(l10n.commitProposalNewFile, pathHtml(file.newPath));
  }
  if (file.newPath === null && file.oldPath !== null) {
    return filled(l10n.commitProposalDeletedFile, pathHtml(file.oldPath));
  }
  if (file.oldPath !== null && file.newPath !== null && file.oldPath !== file.newPath) {
    return filled(l10n.commitProposalRenamedFile, pathHtml(file.oldPath), pathHtml(file.newPath));
  }
  return pathHtml(file.newPath ?? file.oldPath ?? "");
}

function lineClass(line: string): string {
  if (line.startsWith("+")) return "commitProposalLine commitProposalLine-add";
  if (line.startsWith("-")) return "commitProposalLine commitProposalLine-del";
  if (line.startsWith("\\")) return "commitProposalLine commitProposalLine-note";
  return "commitProposalLine";
}

function hunkHtml(hunk: CommitHunk): string {
  const lines = hunk.lines
    .map((line) => `<div class="${lineClass(line)}">${plainTextHtml(line)}</div>`)
    .join("");
  return (
    `<div class="commitProposalHunk">` +
    `<div class="commitProposalHunkHeader">${plainTextHtml(hunk.header)}</div>${lines}</div>`
  );
}

function fileHtml(file: CommitFile): string {
  const kind =
    file.newMode === "120000" || (file.newMode === null && file.oldMode === "120000")
      ? l10n.commitProposalSymlink
      : file.newMode === "100755" || (file.newMode === null && file.oldMode === "100755")
        ? l10n.commitProposalExecutable
        : null;
  const effective = file.newMode ?? file.oldMode;
  const modeText =
    file.oldMode !== null && file.newMode !== null && file.oldMode !== file.newMode
      ? filled(l10n.commitProposalMode, file.oldMode, file.newMode)
      : kind !== null && effective !== null
        ? filled(l10n.commitProposalKind, effective, kind)
        : null;
  const mode =
    modeText === null ? "" : `<div class="commitProposalMode">${escapeHtml(modeText)}</div>`;
  const hunks =
    file.hunks.length === 0
      ? `<div class="commitProposalNoHunks">${escapeHtml(l10n.commitProposalNoHunks)}</div>`
      : file.hunks.map(hunkHtml).join("");
  return (
    `<div class="commitProposalFile"><div class="commitProposalFileName">${fileHeading(file)}</div>` +
    `${mode}${hunks}</div>`
  );
}

/** The message again with hidden characters written out, when it holds any. */
function revealedHtml(text: string): string {
  if (!hasMisleadingCharacters(text)) return "";
  return (
    `<div class="commitProposalHidden" role="note">` +
    `<div>${escapeHtml(l10n.rebaseHiddenCharacters)}</div>` +
    `<div class="commitProposalRevealed">${plainTextHtml(text)}</div></div>`
  );
}

/**
 * The dialog's body. The title and the buttons are the graph's own; the
 * Commit button stays off for a moment in the graph, as for a rebase.
 */
export function commitProposalHtml(proposal: ProposedCommit): string {
  const commit = `<b>${escapeHtml(l10n.commitProposalCommit)}</b>`;
  const branch =
    proposal.branch === null
      ? escapeHtml(l10n.commitProposalDetached)
      : plainTextHtml(proposal.branch.replace(/^refs\/heads\//, ""));
  const head = proposal.head ?? escapeHtml(l10n.commitProposalNoCommit);
  const size = filled(
    l10n.rebaseMessageSize,
    String(proposal.message.split("\n").length),
    String([...proposal.message].length)
  );
  return (
    `<div class="commitProposalNotice" id="${COMMIT_NOTICE_ID}" tabindex="-1">` +
    `<span class="commitProposalNoticeIcon">${octicon("alert")}</span>` +
    `<div class="commitProposalNoticeBody">` +
    `<div><b>${escapeHtml(l10n.commitProposalBy)}</b> ${filled(l10n.commitProposalNothingRuns, commit)}</div>` +
    `<div>${filled(l10n.commitProposalWorktree, pathHtml(proposal.worktree))}</div>` +
    `<div>${filled(l10n.commitProposalPlace, branch, escapeHtml(head))}</div>` +
    `<div>${escapeHtml(l10n.commitProposalStaged)}</div>` +
    `</div></div>` +
    `<label class="commitProposalLabel" for="${COMMIT_MESSAGE_ID}">${escapeHtml(l10n.commitProposalMessage)}</label>` +
    `<textarea id="${COMMIT_MESSAGE_ID}" class="commitProposalMessage" rows="6">${escapeHtml(proposal.message)}</textarea>` +
    `<div class="commitProposalHint">${escapeHtml(`${l10n.rebaseMessageProposed} ${size}`)}</div>` +
    revealedHtml(proposal.message) +
    proposal.files.map(fileHtml).join("")
  );
}

/** Whether the message as left is still the one that came with the plan. */
export function messageEdited(original: string, current: string): boolean {
  return current.replace(/\r\n?/g, "\n") !== original;
}
