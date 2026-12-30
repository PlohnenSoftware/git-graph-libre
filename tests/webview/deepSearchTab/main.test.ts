// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import type { DeepSearchHostMessage, DeepSearchWebviewMessage } from "@/deepSearchTabTypes";

import { result, stateMessage } from "./fixtures";

// Each test loads a fresh copy of the script, which posts to its own list.
async function start() {
  const posted: DeepSearchWebviewMessage[] = [];
  vi.stubGlobal("acquireVsCodeApi", () => ({
    postMessage: (message: DeepSearchWebviewMessage) => posted.push(message)
  }));
  document.body.innerHTML = '<div id="deepSearchTab"></div>';
  vi.resetModules();
  await import("@/webview/deepSearchTab/main");
  return { posted, root: document.getElementById("deepSearchTab") as HTMLElement };
}

function send(message: DeepSearchHostMessage, origin = window.location.origin) {
  window.dispatchEvent(new MessageEvent("message", { data: message, origin }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("the Deep Search webview", () => {
  it("reports ready, and draws only what its own host sends", async () => {
    const { posted, root } = await start();
    expect(posted).toEqual([{ command: "ready" }]);
    send(stateMessage(), "https://example.invalid");
    expect(root.childElementCount).toBe(0);
    send(stateMessage());
    expect(root.querySelectorAll("tbody tr")).toHaveLength(1);
  });

  it("posts what the user does in the tab", async () => {
    const { posted, root } = await start();
    const click = (selector: string) => root.querySelector<HTMLElement>(selector)?.click();
    send(stateMessage({ result: result({ hasMore: true }) }));
    click("#deepSearchRun");
    click("#deepSearchLoadMore");
    send(stateMessage({ status: "searching" }));
    click("#deepSearchCancel");
    expect(posted.slice(1)).toEqual([
      {
        command: "search",
        query: { text: "fix", includeUnreachable: true, onlyUnreachable: false }
      },
      { command: "loadMore" },
      { command: "cancel" }
    ]);
  });

  it("posts the commit menu's actions and shows the one that failed", async () => {
    const { posted, root } = await start();
    send(stateMessage());
    const menu = (action: string) => {
      root
        .querySelector("tbody tr")
        ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 1, clientY: 1 }));
      root.querySelector<HTMLElement>(`#contextMenu [data-action="${action}"]`)?.click();
    };
    const hash = "a".repeat(40);
    menu("copyHash");
    menu("showInGraph");
    menu("checkoutDetached");
    root.querySelector<HTMLElement>("#dialogAction")?.click();
    expect(posted.slice(1)).toEqual([
      { command: "copyHash", hash },
      { command: "showInGraph", hash, enable: null },
      {
        command: "action",
        action: { kind: "checkoutCommit", commitHash: hash, worktreePath: null }
      }
    ]);
    send({ command: "reflogActionResult", action: "checkoutCommit", error: "local changes" });
    expect(root.querySelector("#dialog")?.textContent).toContain("local changes");
  });
});
