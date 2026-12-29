// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Keyboard focus for the modal dialogs of the graph and the Reflog tab. A
 * dialog takes the focus when it opens, so a key cannot reach the control
 * behind it that opened it, and gives it back when it closes.
 */
export function createDialogFocus(dialog: HTMLElement) {
  let returnTo: HTMLElement | null = null;
  dialog.tabIndex = -1;

  const isUnclaimed = (active: Element | null): boolean =>
    active === null || active === dialog.ownerDocument.body || dialog.contains(active);

  return {
    /**
     * Moves the focus to the dialog, once it is shown. A dialog replacing an
     * open one keeps the first one's origin. A field may take the focus after.
     */
    take(): void {
      const active = dialog.ownerDocument.activeElement;
      if (!isUnclaimed(active) && active instanceof HTMLElement) returnTo = active;
      dialog.focus({ preventScroll: true });
    },
    /**
     * Returns the focus to where it was, unless something else took it while
     * the dialog was open. Call it before the dialog is emptied and hidden.
     */
    restore(): void {
      // A re-render behind the dialog may have replaced the opener.
      const target = returnTo?.isConnected
        ? returnTo
        : dialog.ownerDocument.getElementById(returnTo?.id ?? "");
      returnTo = null;
      if (target?.isConnected && isUnclaimed(dialog.ownerDocument.activeElement)) {
        target.focus({ preventScroll: true });
      }
    }
  };
}

/** Whether a keydown is an Enter that should take the open dialog's action. */
export function isDialogConfirmKey(event: KeyboardEvent, dialog: HTMLElement): boolean {
  if (event.key !== "Enter" || !dialog.classList.contains("active")) return false;
  if (event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  const { target } = event;
  // Behind the dialog, only a key its own control already handled is left
  // alone: that key may be the one that opened this dialog.
  if (!(target instanceof Node) || !dialog.contains(target)) return !event.defaultPrevented;
  // Textareas keep Enter for line breaks; selects and buttons already
  // consume Enter natively, so confirming here would double-trigger.
  return !(
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLButtonElement
  );
}
