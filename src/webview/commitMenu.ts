// SPDX-License-Identifier: AGPL-3.0-or-later

import { abbrevCommit } from "@/backend/utils/string";
import type {
  CommitMenuLabels,
  ReflogActionResultMessage,
  ReflogRecoveryAction,
  ReflogResetMode
} from "@/reflogTabTypes";
import type { GraphRevealSetting } from "@/types";
import { createDialogFocus, isDialogConfirmKey } from "@/webview/dialogFocus";
import { refInvalid } from "@/webview/utils/git";
import { escapeHtml } from "@/webview/utils/html";
import { svgIcons } from "@/webview/utils/icons";

export type CommitMenuCallbacks = {
  /** Runs one of the recovery actions on the commit (F1-06). */
  onAction?: (action: ReflogRecoveryAction) => void;
  /** Copies the commit's full hash to the clipboard (F1-06). */
  onCopyHash?: (hash: string) => void;
  /** Reveals the commit in the graph tab, turning `enable` on first when the user agreed (F1-06). */
  onShowInGraph?: (hash: string, enable: GraphRevealSetting | null) => void;
};

/** The commit a menu acts on, whichever tab's list its row is in. */
export type CommitMenuTarget = {
  hash: string;
  shortHashLength: number;
  /** The other worktree the actions run in (F1-08); null is the tab's own repository. */
  worktreePath: string | null;
  /** The object is gone from Git: the menu says so and offers nothing. */
  missing: boolean;
  /**
   * Set when the graph does not draw this commit until a setting is on:
   * "Show in Graph" then asks before turning it on. `confirm` keeps its `{0}`.
   */
  hidden: { setting: GraphRevealSetting; confirm: string; note: string; submit: string } | null;
};

type MenuActionId =
  "createBranch" | "createTag" | "checkoutDetached" | "copyHash" | "showInGraph" | "resetBranch";

type MenuSpec = {
  id: MenuActionId;
  title: string;
  run: () => void;
};

function dialogTitleHtml(inner: string): string {
  return `<div class="dialogTitle">${inner}</div>`;
}

function boldCode(text: string): string {
  return `<b><i>${escapeHtml(text)}</i></b>`;
}

function errorTitleFor(
  action: ReflogActionResultMessage["action"],
  labels: CommitMenuLabels | null
): string {
  switch (action) {
    case "createBranch":
      return labels?.errorUnableToCreateBranch ?? "Unable to Create Branch";
    case "addTag":
      return labels?.errorUnableToAddTag ?? "Unable to Add Tag";
    case "checkoutCommit":
      return labels?.errorUnableToCheckoutCommit ?? "Unable to Checkout Commit";
    case "resetToCommit":
      return labels?.errorUnableToReset ?? "Unable to Reset to Commit";
    case "copyHash":
      return (labels?.errorUnableToCopyToClipboard ?? "Unable to Copy {0} to Clipboard").replace(
        "{0}",
        () => labels?.typeCommitHash ?? "Commit Hash"
      );
  }
}

function renderMissingMenuHeader(labels: CommitMenuLabels): string {
  const note = labels.menuMissingNote ?? "";
  const caption =
    note === "" ? "" : `<span class="contextMenuHeaderCaption">${escapeHtml(note)}</span>`;
  return (
    `<li class="contextMenuHeader" role="presentation">` +
    `<span class="contextMenuHeaderTitle">${escapeHtml(labels.objectMissing)}</span>${caption}</li>`
  );
}

function renderMenuItems(items: MenuSpec[], missing: boolean, missingNote: string): string {
  const disabledAttrs = missing
    ? ` aria-disabled="true" title="${escapeHtml(missingNote)}"`
    : ' aria-disabled="false"';
  const disabledClass = missing ? " disabled" : "";
  return items
    .map(
      (item, index) =>
        `<li class="contextMenuItem${disabledClass}" role="menuitem" data-index="${index}" data-action="${item.id}"${disabledAttrs}>${escapeHtml(item.title)}</li>`
    )
    .join("");
}

function positionContextMenu(menu: HTMLElement, clientX: number, clientY: number): void {
  menu.style.maxHeight = `${window.innerHeight}px`;
  const bounds = menu.getBoundingClientRect();
  const left =
    clientX + bounds.width < window.innerWidth ? clientX - 2 : clientX - bounds.width + 2;
  const preferredTop =
    clientY - 2 + bounds.height < window.innerHeight ? clientY - 2 : clientY - bounds.height + 2;
  menu.style.left = `${Math.max(0, left)}px`;
  menu.style.top = `${Math.max(0, preferredTop)}px`;
}

/**
 * Owns the context menu and modal dialogs (`#contextMenu`, `#dialogBacking`,
 * `#dialog`) of a tab that lists commits, reusing the graph's existing dialog
 * markup and `media/dialogs.css` rules (F1-06). The Reflog and Deep Search
 * tabs share it, so a commit offers the same actions in both.
 */
export function createCommitMenu(root: HTMLElement, callbacks: CommitMenuCallbacks) {
  const doc = root.ownerDocument;
  const contextMenu = doc.createElement("ul");
  contextMenu.id = "contextMenu";
  contextMenu.setAttribute("role", "menu");

  const dialogBacking = doc.createElement("div");
  dialogBacking.id = "dialogBacking";

  const dialog = doc.createElement("div");
  dialog.id = "dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  const dialogFocus = createDialogFocus(dialog);

  let menuSource: HTMLElement | null = null;
  let dialogSource: HTMLElement | null = null;

  const hideContextMenu = (): void => {
    contextMenu.className = "";
    contextMenu.innerHTML = "";
    contextMenu.style.left = "0px";
    contextMenu.style.top = "0px";
    contextMenu.style.maxHeight = "";
    if (menuSource !== null) {
      menuSource.classList.remove("contextMenuActive");
      menuSource = null;
    }
  };

  const hideDialog = (): void => {
    dialogFocus.restore();
    dialogBacking.className = "";
    dialog.className = "";
    dialog.innerHTML = "";
    if (dialogSource !== null) {
      dialogSource.classList.remove("dialogActive");
      dialogSource = null;
    }
  };

  const showDialog = (
    html: string,
    actionName: string | null,
    dismissName: string,
    onAction: (() => void) | null,
    sourceElem: HTMLElement | null
  ): void => {
    if (dialogSource !== null) dialogSource.classList.remove("dialogActive");
    dialogBacking.className = "active";
    dialog.className = "active";
    const dismissClass = actionName === null ? "dialogBtn dialogBtnPrimary" : "dialogBtn";
    const actionButton =
      actionName === null
        ? ""
        : `<div id="dialogAction" class="dialogBtn dialogBtnPrimary">${escapeHtml(actionName)}</div>`;
    dialog.innerHTML =
      `<div class="dialogContent">${html}</div>` +
      `<div class="dialogActions">${actionButton}` +
      `<div id="dialogDismiss" class="${dismissClass}">${escapeHtml(dismissName)}</div></div>`;
    if (actionName !== null && onAction !== null) {
      dialog.querySelector<HTMLElement>("#dialogAction")?.addEventListener("click", onAction);
    }
    dialog.querySelector<HTMLElement>("#dialogDismiss")?.addEventListener("click", hideDialog);
    dialogFocus.take();
    dialogSource = sourceElem;
    if (dialogSource !== null) dialogSource.classList.add("dialogActive");
  };

  const bindRefInputValidation = (
    input: HTMLInputElement,
    actionName: string,
    labels: CommitMenuLabels
  ) => {
    const actionBtn = dialog.querySelector<HTMLElement>("#dialogAction");
    const refresh = () => {
      const value = input.value;
      if (value === "") {
        dialog.className = "active noInput";
        if (actionBtn !== null) actionBtn.title = "";
        return;
      }
      if (refInvalid.test(value)) {
        dialog.className = "active inputInvalid";
        if (actionBtn !== null) {
          actionBtn.title = (
            labels.errorInvalidCharacters ??
            "Unable to {0}, one or more invalid characters entered."
          ).replace("{0}", () => actionName);
        }
        return;
      }
      dialog.className = "active";
      if (actionBtn !== null) actionBtn.title = "";
    };
    refresh();
    input.focus();
    input.addEventListener("input", refresh);
    input.addEventListener("keyup", refresh);
  };

  const isDialogInputBlocked = (): boolean =>
    dialog.className === "active noInput" || dialog.className === "active inputInvalid";

  const openCreateBranchDialog = (
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): void => {
    const shortHash = abbrevCommit(target.hash, target.shortHashLength);
    const title = (labels.dialogCreateBranchTitle ?? "Enter the name of the branch {0}").replace(
      "{0}",
      () => boldCode(shortHash)
    );
    const submitLabel = labels.dialogCreateBranchSubmit ?? "Create Branch";
    const html =
      dialogTitleHtml(title) +
      `<table class="dialogForm single"><tr id="dialogInputRow0"><td><input id="dialogInput0" type="text" value=""/></td></tr></table>`;
    showDialog(
      html,
      submitLabel,
      labels.dialogCancel ?? "Cancel",
      () => {
        if (isDialogInputBlocked()) return;
        const branchNameInput = dialog.querySelector<HTMLInputElement>("#dialogInput0");
        const branchName = branchNameInput?.value.trim() ?? "";
        if (branchName === "") return;
        hideDialog();
        callbacks.onAction?.({
          kind: "createBranch",
          commitHash: target.hash,
          branchName,
          worktreePath: target.worktreePath
        });
      },
      sourceElem
    );
    const input = dialog.querySelector<HTMLInputElement>("#dialogInput0");
    if (input !== null) bindRefInputValidation(input, submitLabel, labels);
  };

  const openCreateTagDialog = (
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): void => {
    const shortHash = abbrevCommit(target.hash, target.shortHashLength);
    const title = (labels.dialogAddTagTitle ?? "Add tag to commit {0}").replace("{0}", () =>
      boldCode(shortHash)
    );
    const submitLabel = labels.dialogAddTagSubmit ?? "Add Tag";
    const messageLabel = `${labels.dialogAddTagMessage ?? "Message"} (${labels.dialogAddTagOptional ?? "Optional"})`;
    const html = `${dialogTitleHtml(title)}<table class="dialogForm multi"><tr id="dialogInputRow0"><td>${escapeHtml(labels.dialogAddTagName ?? "Name")}</td><td><input id="dialogInput0" type="text" value=""/></td></tr><tr id="dialogInputRow1"><td>${escapeHtml(labels.dialogAddTagType ?? "Type")}</td><td><select id="dialogInput1"><option value="annotated" selected>${escapeHtml(labels.dialogAddTagTypeAnnotated ?? "Annotated")}</option><option value="lightweight">${escapeHtml(labels.dialogAddTagTypeLightweight ?? "Lightweight (unsigned)")}</option></select></td></tr><tr id="dialogInputRow2"><td>${escapeHtml(messageLabel)}</td><td><input id="dialogInput2" type="text" value=""/></td></tr><tr id="dialogInputRow3" hidden><td colspan="2" class="dialogFormNoteCell"><span class="dialogFormNote">${escapeHtml(labels.dialogAddTagLightweightNote ?? "")}</span></td></tr></table>`;
    showDialog(
      html,
      submitLabel,
      labels.dialogCancel ?? "Cancel",
      () => {
        if (isDialogInputBlocked()) return;
        const tagNameInput = dialog.querySelector<HTMLInputElement>("#dialogInput0");
        const tagTypeSelect = dialog.querySelector<HTMLSelectElement>("#dialogInput1");
        const msgInput = dialog.querySelector<HTMLInputElement>("#dialogInput2");
        const tagName = tagNameInput?.value.trim() ?? "";
        if (tagName === "") return;
        const lightweight = tagTypeSelect?.value === "lightweight";
        const message = msgInput?.value ?? "";
        hideDialog();
        callbacks.onAction?.({
          kind: "addTag",
          commitHash: target.hash,
          tagName,
          lightweight,
          ...(lightweight ? {} : { message }),
          worktreePath: target.worktreePath
        });
      },
      sourceElem
    );
    const nameInput = dialog.querySelector<HTMLInputElement>("#dialogInput0");
    if (nameInput !== null) bindRefInputValidation(nameInput, submitLabel, labels);
    const typeSelect = dialog.querySelector<HTMLSelectElement>("#dialogInput1");
    const msgRow = dialog.querySelector<HTMLElement>("#dialogInputRow2");
    const noteRow = dialog.querySelector<HTMLElement>("#dialogInputRow3");
    typeSelect?.addEventListener("change", () => {
      const isLightweight = typeSelect.value === "lightweight";
      if (msgRow !== null) msgRow.hidden = isLightweight;
      if (noteRow !== null) noteRow.hidden = !isLightweight;
    });
  };

  const openCheckoutDetachedDialog = (
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): void => {
    const shortHash = abbrevCommit(target.hash, target.shortHashLength);
    const title = (
      labels.dialogCheckoutConfirm ??
      "Are you sure you want to checkout commit {0}? This will result in a 'detached HEAD' state."
    ).replace("{0}", () => boldCode(shortHash));
    showDialog(
      dialogTitleHtml(title),
      labels.dialogYes ?? "Yes",
      labels.dialogCancel ?? "Cancel",
      () => {
        hideDialog();
        callbacks.onAction?.({
          kind: "checkoutCommit",
          commitHash: target.hash,
          worktreePath: target.worktreePath
        });
      },
      sourceElem
    );
  };

  const openShowInGraphDialog = (
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): void => {
    const { hidden } = target;
    if (hidden === null) {
      callbacks.onShowInGraph?.(target.hash, null);
      return;
    }
    const shortHash = abbrevCommit(target.hash, target.shortHashLength);
    const title = hidden.confirm.replace("{0}", () => boldCode(shortHash));
    const html =
      dialogTitleHtml(title) +
      `<table class="dialogForm single"><tr id="dialogInputRow0"><td colspan="2" class="dialogFormNoteCell"><span class="dialogFormNote">${escapeHtml(hidden.note)}</span></td></tr></table>`;
    showDialog(
      html,
      hidden.submit,
      labels.dialogCancel ?? "Cancel",
      () => {
        hideDialog();
        callbacks.onShowInGraph?.(target.hash, hidden.setting);
      },
      sourceElem
    );
  };

  const openResetHardConfirmDialog = (
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): void => {
    const shortHash = abbrevCommit(target.hash, target.shortHashLength);
    const title = (
      labels.dialogResetHardConfirm ??
      "Hard reset to commit {0} will permanently discard all uncommitted staged and working-tree changes. Reset anyway?"
    ).replace("{0}", () => boldCode(shortHash));
    showDialog(
      dialogTitleHtml(title),
      labels.dialogYesReset ?? "Yes, reset",
      labels.dialogCancel ?? "Cancel",
      () => {
        hideDialog();
        callbacks.onAction?.({
          kind: "resetToCommit",
          commitHash: target.hash,
          resetMode: "hard",
          worktreePath: target.worktreePath
        });
      },
      sourceElem
    );
  };

  const openResetBranchDialog = (
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): void => {
    const shortHash = abbrevCommit(target.hash, target.shortHashLength);
    const branch = labels.labelCurrentBranch ?? "the current branch";
    // `git reset` always moves HEAD (the current branch of the target
    // worktree), never whichever branch reflog happens to be selected in
    // the picker, so match the graph's own reset dialog wording.
    const title = (labels.dialogResetConfirm ?? "Are you sure you want to reset {0} to commit {1}?")
      .replace("{0}", () => `<b>${escapeHtml(branch)}</b>`)
      .replace("{1}", () => boldCode(shortHash));
    const html = `${dialogTitleHtml(title)}<table class="dialogForm single"><tr id="dialogInputRow0"><td><select id="dialogInput0"><option value="soft">${escapeHtml(labels.dialogResetSoft ?? "Soft - Keep all changes, but reset head")}</option><option value="mixed" selected>${escapeHtml(labels.dialogResetMixed ?? "Mixed - Keep working tree, but reset index")}</option><option value="keep">${escapeHtml(labels.dialogResetKeep ?? "Keep - Move files to the commit, but keep uncommitted changes")}</option><option value="hard">${escapeHtml(labels.dialogResetHard ?? "Hard - Discard all changes")}</option></select></td></tr></table>`;
    showDialog(
      html,
      labels.dialogYesReset ?? "Yes, reset",
      labels.dialogCancel ?? "Cancel",
      () => {
        const select = dialog.querySelector<HTMLSelectElement>("#dialogInput0");
        const mode: ReflogResetMode =
          select?.value === "soft" || select?.value === "keep" || select?.value === "hard"
            ? select.value
            : "mixed";
        hideDialog();
        if (mode === "hard") {
          openResetHardConfirmDialog(target, labels, sourceElem);
          return;
        }
        callbacks.onAction?.({
          kind: "resetToCommit",
          commitHash: target.hash,
          resetMode: mode,
          worktreePath: target.worktreePath
        });
      },
      sourceElem
    );
  };

  const buildMenuSpecs = (
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): MenuSpec[] => [
    {
      id: "createBranch",
      title: labels.menuCreateBranch ?? "Create Branch Here…",
      run: () => openCreateBranchDialog(target, labels, sourceElem)
    },
    {
      id: "createTag",
      title: labels.menuCreateTag ?? "Create Tag Here…",
      run: () => openCreateTagDialog(target, labels, sourceElem)
    },
    {
      id: "checkoutDetached",
      title: labels.menuCheckoutDetached ?? "Check Out (Detached)",
      run: () => openCheckoutDetachedDialog(target, labels, sourceElem)
    },
    {
      id: "copyHash",
      title: labels.menuCopyHash ?? "Copy Hash",
      run: () => callbacks.onCopyHash?.(target.hash)
    },
    {
      id: "showInGraph",
      title: labels.menuShowInGraph ?? "Show in Graph",
      run: () => openShowInGraphDialog(target, labels, sourceElem)
    },
    {
      id: "resetBranch",
      title: labels.menuResetBranch ?? "Reset Current Branch to Here…",
      run: () => openResetBranchDialog(target, labels, sourceElem)
    }
  ];

  const openMenu = (
    event: MouseEvent,
    target: CommitMenuTarget,
    labels: CommitMenuLabels,
    sourceElem: HTMLElement
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    hideContextMenu();
    const { missing } = target;
    const missingNote = labels.menuMissingNote ?? labels.objectMissing;
    const specs = buildMenuSpecs(target, labels, sourceElem);
    contextMenu.innerHTML =
      (missing ? renderMissingMenuHeader(labels) : "") +
      renderMenuItems(specs, missing, missingNote);
    contextMenu.className = "active";
    positionContextMenu(contextMenu, event.clientX, event.clientY);
    menuSource = sourceElem;
    menuSource.classList.add("contextMenuActive");

    for (const item of contextMenu.querySelectorAll<HTMLElement>(".contextMenuItem")) {
      item.addEventListener("click", (clickEvent) => {
        clickEvent.stopPropagation();
        if (missing || item.getAttribute("aria-disabled") === "true") return;
        const index = Number.parseInt(item.dataset.index ?? "-1", 10);
        hideContextMenu();
        specs[index]?.run();
      });
    }
  };

  const showActionResult = (
    result: ReflogActionResultMessage,
    labels: CommitMenuLabels | null
  ): void => {
    if (result.error === null) {
      hideDialog();
      return;
    }
    const title = errorTitleFor(result.action, labels);
    const reasonHtml = `<span class="errorReason">${escapeHtml(result.error).replaceAll("\n", "<br>")}</span>`;
    showDialog(
      dialogTitleHtml(
        `<span class="dialogErrorIcon">${svgIcons.alert}</span>${escapeHtml(title)}`
      ) + reasonHtml,
      null,
      labels?.dialogDismiss ?? "Dismiss",
      null,
      null
    );
  };

  // Document-level dismissal and keyboard confirmation, scoped to this root.
  root.addEventListener("click", () => {
    if (contextMenu.classList.contains("active")) hideContextMenu();
  });
  dialogBacking.addEventListener("click", hideDialog);
  doc.addEventListener("keydown", (event) => {
    if (!root.isConnected) return;
    if (event.key === "Escape") {
      if (contextMenu.classList.contains("active")) hideContextMenu();
      if (dialog.classList.contains("active")) hideDialog();
      return;
    }
    if (!isDialogConfirmKey(event, dialog)) return;
    event.preventDefault();
    dialog.querySelector<HTMLElement>("#dialogAction")?.click();
  });

  return {
    overlays: [contextMenu, dialogBacking, dialog] as const,
    openMenu,
    showActionResult,
    hideContextMenu,
    hideDialog
  };
}
