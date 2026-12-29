// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it } from "vitest";
import { createDialogFocus, isDialogConfirmKey } from "@/webview/dialogFocus";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const elem = document.getElementById(id);
  if (elem === null) throw new Error(`Missing #${id}`);
  return elem as T;
}

function confirms(target: HTMLElement, init: KeyboardEventInit = {}, handled = false): boolean {
  const event = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
    ...init
  });
  if (handled) event.preventDefault();
  target.dispatchEvent(event);
  return isDialogConfirmKey(event, element("dialog"));
}

beforeEach(() => {
  document.body.innerHTML =
    '<button id="opener"></button><button id="other"></button>' +
    '<div id="dialog" class="active"><input id="box" type="checkbox"><button id="browse"></button>' +
    '<select id="mode"></select><textarea id="message"></textarea></div>';
});

describe("createDialogFocus", () => {
  it("takes the focus and returns it to the opener", () => {
    const focus = createDialogFocus(element("dialog"));
    element("opener").focus();

    focus.take();
    expect(document.activeElement).toBe(element("dialog"));
    element("box").focus();
    focus.restore();

    expect(document.activeElement).toBe(element("opener"));
  });

  it("keeps the first opener when one dialog replaces another", () => {
    const focus = createDialogFocus(element("dialog"));
    element("opener").focus();
    focus.take();
    element("box").focus();
    focus.take();

    focus.restore();

    expect(document.activeElement).toBe(element("opener"));
  });

  it("does not steal the focus from what took it meanwhile", () => {
    const focus = createDialogFocus(element("dialog"));
    element("opener").focus();
    focus.take();
    element("other").focus();

    focus.restore();

    expect(document.activeElement).toBe(element("other"));
  });

  it("returns the focus to a re-rendered opener", () => {
    const focus = createDialogFocus(element("dialog"));
    element("opener").focus();
    focus.take();
    element("opener").outerHTML = '<button id="opener"></button>';

    focus.restore();

    expect(document.activeElement).toBe(element("opener"));
  });

  it("does nothing when the opener is gone", () => {
    const focus = createDialogFocus(element("dialog"));
    element("opener").focus();
    focus.take();
    element("opener").remove();

    expect(() => focus.restore()).not.toThrow();
  });
});

describe("isDialogConfirmKey", () => {
  it("confirms from the panel, a checkbox, and a button behind the dialog", () => {
    expect(confirms(element("dialog"))).toBe(true);
    expect(confirms(element("box"))).toBe(true);
    expect(confirms(element("opener"))).toBe(true);
  });

  it("leaves Enter to the dialog's own native controls", () => {
    for (const id of ["browse", "mode", "message"]) expect(confirms(element(id))).toBe(false);
  });

  it("ignores a key that a control behind the dialog handled", () => {
    expect(confirms(element("opener"), {}, true)).toBe(false);
    // A locked checkbox prevents the default of its keys, yet Enter confirms.
    expect(confirms(element("box"), {}, true)).toBe(true);
  });

  it("ignores other keys, modifiers, repeats and closed dialogs", () => {
    expect(confirms(element("dialog"), { key: " " })).toBe(false);
    expect(confirms(element("dialog"), { ctrlKey: true })).toBe(false);
    expect(confirms(element("dialog"), { repeat: true })).toBe(false);
    element("dialog").className = "";
    expect(confirms(element("dialog"))).toBe(false);
  });
});
