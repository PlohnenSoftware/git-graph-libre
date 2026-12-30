// SPDX-License-Identifier: AGPL-3.0-or-later

/** What the checkpoint dialogs say. */

import { visible } from "@/agent/policy";
import type { RestorePreview, SavePreview } from "@/backend/actions/checkpoint";
import { RestoreIncomplete } from "@/backend/checkpoint/apply";
import {
  type CheckpointInfo,
  type CheckpointRefusal,
  CheckpointRefused
} from "@/backend/checkpoint/format";
import * as l10n from "@/l10n";

/** Why a click changed nothing, besides what {@link CheckpointRefused} knows. */
export type ClickRefusal =
  CheckpointRefusal | "gone" | "trust" | "worktree" | "unsaved" | "expired";

/** File names in one message; more would push its buttons away. */
const NAMED_FILES = 5;

function reasonText(reason: ClickRefusal): string {
  switch (reason) {
    case "conflicts":
      return l10n.t("agentTools.checkpoint.conflicts");
    case "flags":
      return l10n.t("agentTools.checkpoint.flags");
    case "submodules":
      return l10n.t("agentTools.checkpoint.submodules");
    case "links":
      return l10n.t("agentTools.checkpoint.links");
    case "names":
      return l10n.t("agentTools.checkpoint.names");
    case "tooLarge":
      return l10n.t("agentTools.checkpoint.tooLarge");
    case "changing":
      return l10n.t("agentTools.checkpoint.changing");
    case "changed":
      return l10n.t("agentTools.checkpoint.changed");
    case "otherWorktree":
      return l10n.t("agentTools.checkpoint.otherWorktree");
    case "operation":
      return l10n.t("rebase.preflightInProgress");
    case "locked":
      return l10n.t("agentTools.checkpoint.locked");
    case "inTheWay":
      return l10n.t("agentTools.checkpoint.inTheWay");
    case "missing":
      return l10n.t("agentTools.checkpoint.missing");
    case "damaged":
      return l10n.t("agentTools.checkpoint.damaged");
    case "gone":
    case "expired":
      return l10n.t("agentTools.checkpoint.gone");
    case "trust":
      return l10n.t("agentTools.checkpoint.trust");
    case "worktree":
      return l10n.t("agentTools.checkpoint.worktree");
    case "unsaved":
      return l10n.t("agentTools.checkpoint.unsaved");
  }
}

/**
 * A name from the repository, or from an agent, as text: with hidden characters
 * written out, and nothing in it that VS Code would show as a link or an icon.
 */
export const plain = (text: string) =>
  visible(text).replaceAll("](", "] (").replaceAll("$(", "$ (");

function named(text: string, files: readonly string[]): string {
  if (files.length === 0) return text;
  const more = files.length > NAMED_FILES ? ", …" : "";
  return `${text} (${files.slice(0, NAMED_FILES).map(plain).join(", ")}${more})`;
}

export function refusalText(reason: ClickRefusal, files: readonly string[] = []): string {
  return `${named(reasonText(reason), files)} ${l10n.t("agentTools.checkpoint.nothingChanged")}`;
}

export function errorText(error: unknown): string {
  if (error instanceof CheckpointRefused) return refusalText(error.reason, error.files);
  if (error instanceof RestoreIncomplete) {
    return named(l10n.t("agentTools.checkpoint.incomplete"), error.files);
  }
  return `${l10n.t("agentTools.checkpoint.failed")} ${l10n.t("agentTools.checkpoint.nothingChanged")}`;
}

export function timeText(info: CheckpointInfo): string {
  return new Date(info.createdAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

export function labelText({ label, origin }: CheckpointInfo): string {
  if (label !== null) return plain(label);
  return origin === "restore"
    ? l10n.t("agentTools.checkpoint.beforeRestore")
    : l10n.t("agentTools.checkpoint.unnamed");
}

export function countsText(counts: Pick<SavePreview, "staged" | "unstaged" | "untracked">): string {
  const { staged, unstaged, untracked } = counts;
  return l10n.t("agentTools.checkpoint.counts", staged, unstaged, untracked);
}

/** Who asked, when it was not the person. */
export type AskedBy = { label: string | null } | null;

function askedText(asked: AskedBy): string[] {
  if (asked === null) return [];
  return [
    asked.label === null
      ? l10n.t("agentTools.checkpoint.asked")
      : l10n.t("agentTools.checkpoint.askedFor", plain(asked.label))
  ];
}

export function saveDetail(preview: SavePreview, unsaved: number, asked: AskedBy): string {
  return [
    ...askedText(asked),
    countsText(preview),
    ...(preview.nested > 0 ? [l10n.t("agentTools.checkpoint.nested", preview.nested)] : []),
    ...(unsaved > 0 ? [l10n.t("agentTools.checkpoint.editors", unsaved)] : []),
    l10n.t("agentTools.checkpoint.saveScope"),
    l10n.t("agentTools.checkpoint.mirror")
  ].join("\n");
}

export function restoreDetail(preview: RestorePreview, asked: AskedBy): string {
  const { info, written, removed, kept, headMoved } = preview;
  return [
    ...askedText(asked),
    labelText(info),
    l10n.t("agentTools.checkpoint.changes", written, removed, kept),
    ...(headMoved ? [l10n.t("agentTools.checkpoint.headMoved")] : []),
    l10n.t("agentTools.checkpoint.safety")
  ].join("\n");
}
