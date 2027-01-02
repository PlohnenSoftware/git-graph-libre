// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BoardHostMessage, BoardWebviewMessage } from "@/boardTabTypes";

import { applyData, type BoardViewState } from "./model";
import { createBoardView } from "./view";

// The global declaration types the graph's messages; this tab has its own.
const host = acquireVsCodeApi() as unknown as {
  postMessage(msg: BoardWebviewMessage): void;
};
const root = document.getElementById("boardTab") ?? document.body;
let state: BoardViewState = null;

const view = createBoardView(root, {
  onRefresh: () => {
    host.postMessage({ command: "refresh" });
  }
});

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.origin !== globalThis.location.origin) return;
  const message = event.data as Partial<BoardHostMessage> | null;
  if (message?.command !== "boardData") return;
  state = applyData(state, message as BoardHostMessage);
  view.render(state);
});
host.postMessage({ command: "ready" });
