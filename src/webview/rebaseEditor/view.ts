// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TodoAction } from "@/backend/rebase/todo";
import type { GitRebasePredictionResult } from "@/backend/types";
import { abbrevCommit } from "@/backend/utils/string";
import { octicon } from "@/octicons";
import { escapeHtml } from "@/webview/utils/html";

import {
  groupMemberIndices,
  hasEmptyRebaseMessage,
  messageEditorsFor,
  type RebaseMessageEditor
} from "./groups";
import { applyRebaseKeyCommand, interpretRebaseEditorKey, trapFocusInContainer } from "./keyboard";
import {
  allowedActionsForRow,
  canStartInteractiveRebase,
  type InteractiveRebaseStartPayload,
  isRebaseStateModified,
  moveRebaseRowBy,
  type RebaseEditorRow,
  type RebaseEditorState,
  resetRebaseEditorState,
  selectRebaseRow,
  setAutosquashEnabled,
  setAutostash,
  setLongRangeConfirmPending,
  setPublishedAcked,
  setRebaseRowAction,
  setRebaseRowMessage,
  toInteractiveRebasePayload
} from "./model";
import { createRebasePredictionController, type RebasePredictionRequest } from "./prediction";
import {
  armProposal,
  messageFactsHtml,
  movedHashes,
  plainTextHtml,
  proposalNoticeHtml,
  proposalSummaryHtml
} from "./proposal";
import { renderLongRangeConfirmHtml, renderProtectionNoticesHtml } from "./protections";

/** How long Start stays off after a proposal came up by itself. */
const PROPOSAL_START_DELAY_MS = 1000;

export type RebaseEditorCallbacks = {
  /** `edited`: the rows are not as the editor opened with them. */
  readonly onStart: (payload: InteractiveRebaseStartPayload, edited: boolean) => void;
  readonly onCancel: () => void;
  readonly onStateChange?: (state: RebaseEditorState) => void;
  /** Opens the worktree holding the current branch (W31), when available. */
  readonly onOpenWorktree?: (worktreePath: string) => void;
  /** Requests a debounced conflict prediction for the planned todo (F2-08). */
  readonly onPredict?: (request: RebasePredictionRequest) => void;
};

export type RebaseEditorViewOptions = {
  readonly shortHashLength: number;
  /** Override for the conflict-prediction debounce delay, mainly for tests. */
  readonly predictionDebounceMs?: number;
  /** Override for the time before a proposal can be started, mainly for tests. */
  readonly proposalStartDelayMs?: number;
};

export type RebaseEditorController = {
  getState: () => RebaseEditorState;
  applyPrediction: (seq: number, result: GitRebasePredictionResult) => void;
  destroy: () => void;
};

function actionLabel(action: TodoAction): string {
  switch (action) {
    case "pick":
      return l10n.rebaseActionPick;
    case "reword":
      return l10n.rebaseActionReword;
    case "edit":
      return l10n.rebaseActionEdit;
    case "squash":
      return l10n.rebaseActionSquash;
    case "fixup":
      return l10n.rebaseActionFixup;
    case "drop":
      return l10n.rebaseActionDrop;
  }
}

function editorNoticeHtml(
  modifier: string,
  icon: "alert" | "info",
  text: string,
  role: "alert" | "status"
): string {
  return (
    `<div class="rebaseEditorNotice ${modifier}" role="${role}">` +
    `<span class="rebaseEditorNoticeIcon">${octicon(icon)}</span>` +
    `<span class="rebaseEditorNoticeText">${escapeHtml(text)}</span>` +
    "</div>"
  );
}

function countRowsWithActions(state: RebaseEditorState, actions: readonly TodoAction[]): number {
  let count = 0;
  for (const row of state.rows) {
    if (actions.includes(row.action)) count++;
  }
  return count;
}

function renderSubheaderHtml(state: RebaseEditorState): string {
  const isProposal = state.proposal !== null;
  const nameHtml = isProposal ? plainTextHtml : escapeHtml;
  const baseText =
    state.base === null
      ? `<b><i>${escapeHtml(l10n.rebaseEditorRoot)}</i></b>`
      : `<b><i>${nameHtml(state.baseLabel)}</i></b>`;
  // One pass, so a branch or base that itself holds `{1}` is not filled in.
  const targetLine =
    state.detached || state.branch === null
      ? l10n.rebaseEditorDetachedOnto.replace("{0}", () => baseText)
      : l10n.rebaseEditorBranchOnto.replace(/\{0\}|\{1\}/g, (token) =>
          token === "{0}" ? `<b><i>${nameHtml(state.branch ?? "")}</i></b>` : baseText
        );
  const count = state.rows.length;
  const countText =
    count === 1
      ? l10n.rebaseEditorCountOne
      : l10n.rebaseEditorCountMany.replace("{0}", String(count));

  const hint = isProposal ? l10n.rebaseProposalShortcutHint : l10n.rebaseEditorShortcutHint;

  return (
    '<div class="rebaseEditorSubheader">' +
    `<span class="rebaseEditorTarget">${targetLine}</span>` +
    `<span class="rebaseEditorCount">${escapeHtml(countText)}</span>` +
    `<span class="rebaseEditorShortcutHint">${escapeHtml(hint)}</span>` +
    "</div>"
  );
}

function renderAutosquashBarHtml(state: RebaseEditorState): string {
  if (!state.hasAutosquashMarkers) return "";
  const checkedAttr = state.autosquashEnabled ? " checked" : "";
  return (
    '<div class="rebaseEditorAutosquashBar" id="rebaseEditorAutosquashBar">' +
    '<label class="checkRow rebaseEditorCheckRow rebaseEditorAutosquashRow">' +
    `<input type="checkbox" id="rebaseEditorAutosquash" class="rebaseEditorCheckbox"${checkedAttr}>` +
    `<span>${escapeHtml(l10n.rebaseAutosquashToggle)}</span>` +
    "</label>" +
    "</div>"
  );
}

function renderNoticesHtml(
  state: RebaseEditorState,
  shortHashLength: number,
  canOpenWorktree: boolean
): string {
  const notices: string[] = [];

  const protectionHtml = renderProtectionNoticesHtml(state, shortHashLength, { canOpenWorktree });
  if (protectionHtml !== "") notices.push(protectionHtml);

  if (hasEmptyRebaseMessage(state.rows)) {
    notices.push(
      editorNoticeHtml("rebaseEditorNotice-error", "alert", l10n.rebaseMessageEmptyNotice, "alert")
    );
  }

  const melded = countRowsWithActions(state, ["squash", "fixup"]);
  if (melded > 0) {
    const text =
      melded === 1
        ? l10n.rebaseSquashNoticeOne
        : l10n.rebaseSquashNoticeMany.replace("{0}", String(melded));
    notices.push(editorNoticeHtml("rebaseEditorNotice-squash", "info", text, "status"));
  }

  const edits = countRowsWithActions(state, ["edit"]);
  if (edits > 0) {
    const text =
      edits === 1
        ? l10n.rebaseEditStopNoticeOne
        : l10n.rebaseEditStopNoticeMany.replace("{0}", String(edits));
    notices.push(editorNoticeHtml("rebaseEditorNotice-edit", "info", text, "status"));
  }

  return notices.join("");
}

function renderRowHtml(
  row: RebaseEditorRow,
  index: number,
  total: number,
  selectedIndex: number,
  shortHashLength: number,
  isGroupMember: boolean,
  /** Whether the row moved, for a proposal; null for the person's own plan. */
  moved: boolean | null
): string {
  const textHtml = moved === null ? escapeHtml : plainTextHtml;
  const shortHash = abbrevCommit(row.hash, shortHashLength);
  const selected = index === selectedIndex;
  const dropped = row.action === "drop";
  const classes = [
    "rebaseEditorRow",
    selected ? "selected" : "",
    dropped ? "isDropped" : "",
    isGroupMember ? "isGroupMember" : ""
  ]
    .filter((cls) => cls !== "")
    .join(" ");

  const optionsHtml = allowedActionsForRow(index)
    .map((action) => {
      const isSelected = row.action === action ? " selected" : "";
      return `<option value="${action}"${isSelected}>${escapeHtml(actionLabel(action))}</option>`;
    })
    .join("");

  const badges: string[] = [];
  if (moved === true) {
    badges.push(
      `<span class="rebaseEditorBadge rebaseEditorBadge-moved">${escapeHtml(l10n.rebaseBadgeMoved)}</span>`
    );
  }
  if (row.isMerge) {
    badges.push(
      `<span class="rebaseEditorBadge rebaseEditorBadge-merge">${escapeHtml(l10n.rebaseBadgeMerge)}</span>`
    );
  }
  if (row.isPublished) {
    badges.push(
      `<span class="rebaseEditorBadge rebaseEditorBadge-published">${escapeHtml(l10n.rebaseBadgePublished)}</span>`
    );
  }
  if (row.action === "fixup" && row.fixupFlag === "-C") {
    badges.push(
      `<span class="rebaseEditorBadge rebaseEditorBadge-amend" title="${escapeHtml(l10n.rebaseBadgeAmendTitle)}">${escapeHtml(l10n.rebaseBadgeAmend)}</span>`
    );
  }

  const upDisabled = index === 0 ? " disabled" : "";
  const downDisabled = index === total - 1 ? " disabled" : "";
  const authorTooltip = row.email === "" ? row.author : `${row.author} <${row.email}>`;
  const actionSelectLabel = `${l10n.rebaseColumnAction} ${shortHash}`;

  return (
    `<tr class="${classes}" data-hash="${escapeHtml(row.hash)}" data-index="${index}" data-action="${row.action}" tabindex="${selected ? "0" : "-1"}" aria-selected="${selected}">` +
    '<td class="rebaseEditorActionCell">' +
    `<select class="rebaseEditorActionSelect" data-index="${index}" aria-label="${escapeHtml(actionSelectLabel)}">${optionsHtml}</select>` +
    "</td>" +
    `<td class="rebaseEditorHashCell"><code class="rebaseEditorHash" title="${escapeHtml(row.hash)}">${escapeHtml(shortHash)}</code></td>` +
    '<td class="rebaseEditorSubjectCell">' +
    `<span class="rebaseEditorSubject">${textHtml(row.subject)}</span>` +
    `${badges.join("")}</td>` +
    `<td class="rebaseEditorAuthorCell"><span class="rebaseEditorAuthor" title="${escapeHtml(authorTooltip)}">${textHtml(row.author)}</span></td>` +
    '<td class="rebaseEditorOrderCell">' +
    `<button type="button" class="rebaseEditorMoveBtn rebaseEditorMoveUp" data-index="${index}" aria-label="${escapeHtml(l10n.rebaseMoveUp)}" title="${escapeHtml(l10n.rebaseMoveUp)}"${upDisabled}>${octicon("arrow-up")}</button>` +
    `<button type="button" class="rebaseEditorMoveBtn rebaseEditorMoveDown" data-index="${index}" aria-label="${escapeHtml(l10n.rebaseMoveDown)}" title="${escapeHtml(l10n.rebaseMoveDown)}"${downDisabled}>${octicon("arrow-down")}</button>` +
    "</td>" +
    "</tr>"
  );
}

function renderMessageRowHtml(
  state: RebaseEditorState,
  editor: RebaseMessageEditor,
  shortHashLength: number
): string {
  const shortHash = abbrevCommit(editor.targetHash, shortHashLength);
  const labelTemplate =
    editor.kind === "group" ? l10n.rebaseMessageGroupLabel : l10n.rebaseMessageRewordLabel;
  const label = labelTemplate.replace("{0}", () => shortHash);
  const inputId = `rebaseMessage-${editor.targetHash}`;
  const isEmpty = editor.text.trim() === "";
  const lineCount = Math.min(8, Math.max(3, editor.text.split("\n").length + 1));
  const hint =
    editor.kind === "group"
      ? `<div class="rebaseEditorMessageHint">${escapeHtml(l10n.rebaseMessageGroupHint)}</div>`
      : "";
  const facts =
    state.proposal === null
      ? ""
      : `<div class="rebaseEditorMessageFacts" data-target-hash="${escapeHtml(editor.targetHash)}">${messageFactsHtml(state, editor.targetHash, editor.text)}</div>`;
  return (
    `<tr class="rebaseEditorMessageRow" data-target-hash="${escapeHtml(editor.targetHash)}">` +
    '<td colspan="5" class="rebaseEditorMessageCell">' +
    `<label class="rebaseEditorMessageLabel" for="${escapeHtml(inputId)}">${escapeHtml(label)}</label>` +
    // A parser drops the first line break of a textarea, so one is given to it.
    `<textarea class="rebaseEditorMessageInput${isEmpty ? " isEmpty" : ""}" id="${escapeHtml(inputId)}" data-target-hash="${escapeHtml(editor.targetHash)}" rows="${lineCount}" spellcheck="false"${isEmpty ? ' aria-invalid="true"' : ""}>\n${escapeHtml(editor.text)}</textarea>` +
    `${facts}${hint}</td>` +
    "</tr>"
  );
}

function renderTableRowsHtml(state: RebaseEditorState, shortHashLength: number): string {
  const editorsAfter = new Map<number, RebaseMessageEditor>();
  for (const editor of messageEditorsFor(state.rows, state.commentPrefix)) {
    editorsAfter.set(editor.afterIndex, editor);
  }
  const members = groupMemberIndices(state.rows);
  const moved = state.proposal === null ? null : movedHashes(state);
  let html = "";
  for (const [index, row] of state.rows.entries()) {
    html += renderRowHtml(
      row,
      index,
      state.rows.length,
      state.selectedIndex,
      shortHashLength,
      members.has(index),
      moved === null ? null : moved.has(row.hash)
    );
    const editor = editorsAfter.get(index);
    if (editor !== undefined) {
      html += renderMessageRowHtml(state, editor, shortHashLength);
    }
  }
  return html;
}

function dialogClass(state: RebaseEditorState): string {
  return [
    "active rebaseEditorDialog",
    ...(state.proposal === null ? [] : ["isProposal"]),
    ...(canStartInteractiveRebase(state) ? [] : ["noInput"])
  ].join(" ");
}

function renderDialogShellHtml(
  state: RebaseEditorState,
  shortHashLength: number,
  canOpenWorktree: boolean
): string {
  const canStart = canStartInteractiveRebase(state);
  const modified = isRebaseStateModified(state);
  const title = state.proposal === null ? l10n.rebaseEditorTitle : l10n.rebaseProposalTitle;
  const startDisabledAttr = canStart ? "" : ' disabled aria-disabled="true"';
  const resetDisabledAttr = modified ? "" : " disabled";

  return [
    '<div class="dialogContent rebaseEditorContent">',
    '<div class="rebaseEditorHeader">',
    `<div class="dialogTitle rebaseEditorTitle" id="rebaseEditorTitle">${escapeHtml(title)}</div>`,
    proposalNoticeHtml(state),
    renderSubheaderHtml(state),
    renderAutosquashBarHtml(state),
    "</div>",
    '<div class="rebaseEditorScroll" id="rebaseEditorScroll">',
    `<div class="rebaseEditorNotices" id="rebaseEditorNotices" aria-live="polite">${renderNoticesHtml(state, shortHashLength, canOpenWorktree)}</div>`,
    '<div class="rebaseEditorBody" id="rebaseEditorBody">',
    `<table class="rebaseEditorTable" aria-label="${escapeHtml(l10n.rebaseEditorTitle)}">`,
    "<thead><tr>",
    `<th scope="col" class="rebaseEditorColAction">${escapeHtml(l10n.rebaseColumnAction)}</th>`,
    `<th scope="col" class="rebaseEditorColHash">${escapeHtml(l10n.rebaseColumnCommit)}</th>`,
    `<th scope="col" class="rebaseEditorColSubject">${escapeHtml(l10n.rebaseColumnSubject)}</th>`,
    `<th scope="col" class="rebaseEditorColAuthor">${escapeHtml(l10n.rebaseColumnAuthor)}</th>`,
    `<th scope="col" class="rebaseEditorColOrder">${escapeHtml(l10n.rebaseColumnOrder)}</th>`,
    "</tr></thead>",
    `<tbody id="rebaseEditorTbody">${renderTableRowsHtml(state, shortHashLength)}</tbody>`,
    "</table>",
    "</div>",
    "</div>",
    '<div class="rebaseEditorPredictionSlot" id="rebaseEditorPredictionSlot" aria-live="polite"></div>',
    `<div class="rebaseEditorLongRangeSlot" id="rebaseEditorLongRangeSlot">${renderLongRangeConfirmHtml(state)}</div>`,
    "</div>",
    '<div class="dialogActions rebaseEditorActions">',
    `<button type="button" id="rebaseEditorReset" class="dialogBtn"${resetDisabledAttr}>${escapeHtml(l10n.rebaseReset)}</button>`,
    `<button type="button" id="dialogAction" class="dialogBtn dialogBtnPrimary"${startDisabledAttr}>${escapeHtml(l10n.rebaseStart)}</button>`,
    `<button type="button" id="dialogDismiss" class="dialogBtn">${escapeHtml(l10n.dialogCancel)}</button>`,
    "</div>"
  ].join("");
}

function syncStart(dialog: HTMLElement, state: RebaseEditorState) {
  const canStart = canStartInteractiveRebase(state);
  dialog.className = dialogClass(state);
  const startBtn = dialog.querySelector<HTMLButtonElement>("#dialogAction");
  if (startBtn === null) return;
  startBtn.disabled = !canStart;
  if (canStart) startBtn.removeAttribute("aria-disabled");
  else startBtn.setAttribute("aria-disabled", "true");
}

/**
 * The dialog frame around the table: its class, the notices and the
 * action buttons. Kept separate from the table render so typing in a
 * message textarea can refresh it without rebuilding the rows under
 * the caret.
 */
function syncDialogChrome(
  dialog: HTMLElement,
  state: RebaseEditorState,
  shortHashLength: number,
  canOpenWorktree: boolean
) {
  const modified = isRebaseStateModified(state);
  syncStart(dialog, state);
  const summary = dialog.querySelector<HTMLElement>("#rebaseEditorProposalSummary");
  if (summary !== null) summary.innerHTML = proposalSummaryHtml(state);

  const notices = dialog.querySelector<HTMLElement>("#rebaseEditorNotices");
  if (notices !== null) {
    notices.innerHTML = renderNoticesHtml(state, shortHashLength, canOpenWorktree);
  }

  const longRangeSlot = dialog.querySelector<HTMLElement>("#rebaseEditorLongRangeSlot");
  if (longRangeSlot !== null) {
    longRangeSlot.innerHTML = renderLongRangeConfirmHtml(state);
  }

  const resetBtn = dialog.querySelector<HTMLButtonElement>("#rebaseEditorReset");
  if (resetBtn !== null) {
    resetBtn.disabled = !modified;
  }

  const autosquashInput = dialog.querySelector<HTMLInputElement>("#rebaseEditorAutosquash");
  if (autosquashInput !== null) {
    autosquashInput.checked = state.autosquashEnabled;
  }
}

function syncDialogInteractiveState(
  dialog: HTMLElement,
  state: RebaseEditorState,
  shortHashLength: number,
  canOpenWorktree: boolean
) {
  syncDialogChrome(dialog, state, shortHashLength, canOpenWorktree);

  const tbody = dialog.querySelector<HTMLElement>("#rebaseEditorTbody");
  // A proposal scrolls with its notices, the person's own plan under them.
  const scroller = state.proposal === null ? "#rebaseEditorBody" : "#rebaseEditorScroll";
  const body = dialog.querySelector<HTMLElement>(scroller);
  const savedScrollTop = body?.scrollTop ?? 0;
  if (tbody !== null) {
    tbody.innerHTML = renderTableRowsHtml(state, shortHashLength);
  }
  if (body !== null) {
    body.scrollTop = savedScrollTop;
  }
}

type EditorFocusTarget =
  "row" | "select" | "autostash" | "autosquash" | "publishedAck" | "longRangeConfirm";

function focusEditorTarget(
  dialog: HTMLElement,
  selectedIndex: number,
  focusTarget: EditorFocusTarget = "row"
) {
  if (focusTarget === "autostash") {
    dialog.querySelector<HTMLElement>("#rebaseEditorAutostash")?.focus();
    return;
  }
  if (focusTarget === "autosquash") {
    dialog.querySelector<HTMLElement>("#rebaseEditorAutosquash")?.focus();
    return;
  }
  if (focusTarget === "publishedAck") {
    dialog.querySelector<HTMLElement>("#rebaseEditorPublishedAck")?.focus();
    return;
  }
  if (focusTarget === "longRangeConfirm") {
    dialog.querySelector<HTMLElement>("#rebaseEditorConfirmLongRange")?.focus();
    return;
  }
  if (selectedIndex < 0) return;
  const selector =
    focusTarget === "select"
      ? `.rebaseEditorActionSelect[data-index="${selectedIndex}"]`
      : `.rebaseEditorRow[data-index="${selectedIndex}"]`;
  dialog.querySelector<HTMLElement>(selector)?.focus();
}

/** A dialog that nobody asked for says that it is one, and what it is about. */
const PROPOSAL_ATTRIBUTES: Readonly<Record<string, string>> = {
  role: "dialog",
  "aria-modal": "true",
  "aria-labelledby": "rebaseEditorTitle",
  "aria-describedby": "rebaseEditorProposal"
};

function isTypingIn(element: Element | null): boolean {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
}

/**
 * Puts the focus on the notice, where keys do nothing. If the person is typing
 * in the graph, or is in another part of VS Code, it is announced and the focus
 * stays; it comes here with the window's, once they look at the graph.
 */
function focusProposal(dialog: HTMLElement): () => void {
  const notice = dialog.querySelector<HTMLElement>("#rebaseEditorProposal");
  const focusNotice = () => {
    if (!dialog.contains(document.activeElement)) notice?.focus();
  };
  if (document.hasFocus() && !isTypingIn(document.activeElement)) focusNotice();
  else notice?.setAttribute("role", "alert");
  window.addEventListener("focus", focusNotice);
  return () => window.removeEventListener("focus", focusNotice);
}

export function openRebaseEditorDialog(
  dialog: HTMLElement,
  dialogBacking: HTMLElement,
  initialState: RebaseEditorState,
  options: RebaseEditorViewOptions,
  callbacks: RebaseEditorCallbacks
): RebaseEditorController {
  let state = initialState;
  const canOpenWorktree = callbacks.onOpenWorktree !== undefined;

  dialogBacking.className = "active";
  dialog.className = dialogClass(state);
  dialog.innerHTML = renderDialogShellHtml(state, options.shortHashLength, canOpenWorktree);

  const predictionSlot = dialog.querySelector<HTMLElement>("#rebaseEditorPredictionSlot");
  const prediction =
    predictionSlot === null
      ? null
      : createRebasePredictionController({
          slot: predictionSlot,
          shortHashLength: options.shortHashLength,
          onPredict: callbacks.onPredict,
          debounceMs: options.predictionDebounceMs
        });
  prediction?.notifyState(state);

  const updateState = (nextState: RebaseEditorState, focusTarget?: EditorFocusTarget) => {
    if (nextState === state) return;
    state = nextState;
    syncDialogInteractiveState(dialog, state, options.shortHashLength, canOpenWorktree);
    prediction?.notifyState(state);
    callbacks.onStateChange?.(state);
    if (focusTarget !== undefined) {
      focusEditorTarget(dialog, state.selectedIndex, focusTarget);
    }
  };

  const start = () =>
    callbacks.onStart(toInteractiveRebasePayload(state), isRebaseStateModified(state));

  const triggerStart = () => {
    if (!canStartInteractiveRebase(state)) return;
    if (state.tooLong && !state.longRangeConfirmPending) {
      updateState(setLongRangeConfirmPending(state, true), "longRangeConfirm");
      return;
    }
    start();
  };

  const onChange = (event: Event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      if (target.id === "rebaseEditorAutostash") {
        updateState(setAutostash(state, target.checked), "autostash");
        return;
      }
      if (target.id === "rebaseEditorAutosquash") {
        updateState(setAutosquashEnabled(state, target.checked), "autosquash");
        return;
      }
      if (target.id === "rebaseEditorPublishedAck") {
        updateState(setPublishedAcked(state, target.checked), "publishedAck");
        return;
      }
    }
    if (!(target instanceof HTMLSelectElement)) return;
    if (!target.classList.contains("rebaseEditorActionSelect")) return;
    const index = Number.parseInt(target.dataset.index ?? "-1", 10);
    updateState(setRebaseRowAction(state, index, target.value as TodoAction), "select");
  };

  const handleProtectionClick = (target: Element): boolean => {
    if (target.closest("#rebaseEditorOpenWorktree") !== null) {
      if (state.otherWorktreePath !== null) {
        callbacks.onOpenWorktree?.(state.otherWorktreePath);
      }
      return true;
    }
    if (target.closest("#rebaseEditorConfirmLongRange") !== null) {
      if (canStartInteractiveRebase(state)) {
        start();
      }
      return true;
    }
    if (target.closest("#rebaseEditorCancelLongRange") !== null) {
      updateState(setLongRangeConfirmPending(state, false), "row");
      return true;
    }
    return false;
  };

  const onInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLTextAreaElement)) return;
    if (!target.classList.contains("rebaseEditorMessageInput")) return;
    const nextState = setRebaseRowMessage(state, target.dataset.targetHash ?? "", target.value);
    if (nextState === state) return;
    state = nextState;
    // The rows are not rebuilt: the textarea holds the caret. Only the
    // frame (notices, buttons) follows the keystroke.
    syncDialogChrome(dialog, state, options.shortHashLength, canOpenWorktree);
    const facts = target.parentElement?.querySelector(".rebaseEditorMessageFacts");
    if (facts) {
      facts.innerHTML = messageFactsHtml(state, target.dataset.targetHash ?? "", target.value);
    }
    const isEmpty = target.value.trim() === "";
    target.classList.toggle("isEmpty", isEmpty);
    if (isEmpty) target.setAttribute("aria-invalid", "true");
    else target.removeAttribute("aria-invalid");
    callbacks.onStateChange?.(state);
  };

  const onClick = (event: Event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target === null) return;
    if (handleProtectionClick(target)) return;

    const moveUpBtn = target.closest<HTMLButtonElement>(".rebaseEditorMoveUp");
    if (moveUpBtn !== null && !moveUpBtn.disabled) {
      const index = Number.parseInt(moveUpBtn.dataset.index ?? "-1", 10);
      updateState(moveRebaseRowBy(state, index, -1), "row");
      return;
    }

    const moveDownBtn = target.closest<HTMLButtonElement>(".rebaseEditorMoveDown");
    if (moveDownBtn !== null && !moveDownBtn.disabled) {
      const index = Number.parseInt(moveDownBtn.dataset.index ?? "-1", 10);
      updateState(moveRebaseRowBy(state, index, 1), "row");
      return;
    }

    if (target.closest("#rebaseEditorReset") !== null) {
      updateState(resetRebaseEditorState(state), "row");
      return;
    }

    if (target.closest("#dialogAction") !== null) {
      triggerStart();
      return;
    }

    if (target.closest("#dialogDismiss") !== null) {
      destroy();
      callbacks.onCancel();
      return;
    }

    const rowElem = target.closest<HTMLElement>(".rebaseEditorRow");
    if (rowElem !== null && !(target instanceof HTMLSelectElement)) {
      const index = Number.parseInt(rowElem.dataset.index ?? "-1", 10);
      updateState(selectRebaseRow(state, index), "row");
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!dialog.classList.contains("rebaseEditorDialog")) return;
    const targetTag = event.target instanceof Element ? event.target.tagName : undefined;
    const command = interpretRebaseEditorKey({
      key: event.key,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      targetTagName: targetTag
    });
    if (command === null) return;
    // A proposal comes up by itself, perhaps under somebody's typing: it is
    // never started by a key combination, and keys count only in its list.
    if (state.proposal !== null && command.type !== "trap-focus") {
      const inList = event.target instanceof Element && event.target.closest(".rebaseEditorRow");
      if (command.type === "start" || !inList) return;
    }

    if (command.type === "trap-focus") {
      const wrapped = trapFocusInContainer(dialog, command.reverse, document.activeElement);
      if (wrapped !== null) {
        event.preventDefault();
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const transition = applyRebaseKeyCommand(state, command);
    updateState(transition.state, "row");
    if (transition.startRequested) {
      triggerStart();
    }
  };

  const destroy = () => {
    endProposal();
    prediction?.destroy();
    dialog.removeEventListener("change", onChange);
    dialog.removeEventListener("input", onInput);
    dialog.removeEventListener("click", onClick);
    dialog.removeEventListener("keydown", onKeyDown);
  };

  dialog.addEventListener("change", onChange);
  dialog.addEventListener("input", onInput);
  dialog.addEventListener("click", onClick);
  dialog.addEventListener("keydown", onKeyDown);

  let endProposal = () => {};
  if (state.proposal === null) {
    focusEditorTarget(dialog, state.selectedIndex, "row");
  } else {
    for (const [name, value] of Object.entries(PROPOSAL_ATTRIBUTES)) {
      dialog.setAttribute(name, value);
    }
    const timer = setTimeout(() => {
      state = armProposal(state);
      syncStart(dialog, state);
    }, options.proposalStartDelayMs ?? PROPOSAL_START_DELAY_MS);
    const letFocusGo = focusProposal(dialog);
    endProposal = () => {
      clearTimeout(timer);
      letFocusGo();
      for (const name of Object.keys(PROPOSAL_ATTRIBUTES)) dialog.removeAttribute(name);
    };
  }

  return {
    getState: () => state,
    applyPrediction: (seq, result) => prediction?.applyResult(seq, result),
    destroy
  };
}
