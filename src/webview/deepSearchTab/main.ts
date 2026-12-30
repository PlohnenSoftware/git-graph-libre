// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  DeepSearchHostMessage,
  DeepSearchStateMessage,
  DeepSearchWebviewMessage
} from "@/deepSearchTabTypes";
import type { ReflogActionResultMessage } from "@/reflogTabTypes";

import { createDeepSearchView } from "./view";

// The global declaration types the graph's messages; this tab has its own.
const host = acquireVsCodeApi() as unknown as {
  postMessage(msg: DeepSearchWebviewMessage): void;
};

const view = createDeepSearchView(document.getElementById("deepSearchTab") ?? document.body, {
  onSearch: (query) => host.postMessage({ command: "search", query }),
  onCancel: () => host.postMessage({ command: "cancel" }),
  onLoadMore: () => host.postMessage({ command: "loadMore" }),
  onAction: (action) => host.postMessage({ command: "action", action }),
  onCopyHash: (hash) => host.postMessage({ command: "copyHash", hash }),
  onShowInGraph: (hash, enable) => host.postMessage({ command: "showInGraph", hash, enable })
});

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.origin !== globalThis.location.origin) return;
  const message = event.data as Partial<DeepSearchHostMessage> | null;
  if (message?.command === "deepSearchState") {
    view.render(message as DeepSearchStateMessage);
  } else if (message?.command === "reflogActionResult") {
    view.showActionResult(message as ReflogActionResultMessage);
  }
});
host.postMessage({ command: "ready" });
