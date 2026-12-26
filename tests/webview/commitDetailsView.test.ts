// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GitCommitDetails, GitCommitNode, GitFileChange, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type { LocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";
import {
  alterGitFileTree,
  COMMIT_DETAILS_DEFAULT_HEIGHT,
  COMMIT_DETAILS_MAX_HEIGHT,
  COMMIT_DETAILS_MIN_HEIGHT,
  type CommitComparisonDisplay,
  clampCommitDetailsHeight,
  generateGitFileTree,
  renderCommitDetailsRowHtml,
  renderCommitDetailsSummary,
  renderGitFileListHtml,
  renderGitFileTreeHtml
} from "@/webview/commitDetailsView";
import { SHORT_REVEAL_HIGHLIGHT_MS } from "@/webview/utils/dom";
import { linkifyText } from "@/webview/utils/linkify";

import { createVscodeMock, receive, setupHtml } from "./setup";

const l10n = {
  detailCommit: "Commit: ",
  detailParents: "Parents: ",
  detailShowParent: "Show parent commit",
  detailAuthor: "Author: ",
  detailAuthorDate: "Author Date: ",
  detailDate: "Date: ",
  detailCommitter: "Committer: ",
  detailCommitterDate: "Committer Date: ",
  detailSummary: "Summary",
  detailFiles: "Files",
  detailCollapseSummary: "Collapse commit summary",
  detailExpandSummary: "Expand commit summary",
  detailCollapseFiles: "Collapse changed files",
  detailExpandFiles: "Expand changed files",
  comparedWithFirstParent: "Changes compared with the first parent",
  comparing: "Comparing {0} → {1}",
  swapComparison: "Swap comparison",
  openInExternalDiffTool: "Open in External Diff Tool",
  openAllChanges: "Open All Changes",
  detailResize: "Resize commit details",
  copyFilePath: "Copy file path",
  openFile: "Open file",
  tooltipBinaryFile: "Binary file",
  tooltipRenamedTo: " renamed to ",
  tooltipTypeChanged: "Type changed",
  tooltipAddition: " addition",
  tooltipAdditions: " additions",
  tooltipDeletion: " deletion",
  tooltipDeletions: " deletions"
} as LocalizedStrings;

const commitDetails: GitCommitDetails = {
  hash: "abc123",
  parents: ["def456"],
  author: "Alice <unsafe>",
  email: "alice+review@example.com",
  authorDate: 1700000000,
  committer: "Bob & Carol",
  committerEmail: "bob&carol@example.com",
  committerDate: 1700000100,
  body: "First line\n<script>alert(1)</script>\nSee https://example.test/review.",
  fileChanges: [
    {
      oldFilePath: "README.md",
      newFilePath: "README.md",
      type: "M",
      additions: 2,
      deletions: 1
    }
  ]
};

function renderSummaryHost(
  details: GitCommitDetails,
  comparison: CommitComparisonDisplay | null = null,
  strings: LocalizedStrings = l10n
): HTMLTableRowElement {
  const host = document.createElement("tr");
  host.innerHTML = renderCommitDetailsRowHtml({
    contentColumnCount: 5,
    commitDetails: details,
    fileTree: generateGitFileTree(details.fileChanges),
    fileView: { mode: "tree" },
    avatars: {},
    l10n: strings,
    sections: { detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT, summaryOpen: true, filesOpen: true },
    comparison
  });
  return host;
}

function comparisonRefs(host: HTMLElement): string[] {
  return Array.from(
    host.querySelectorAll(".commitDetailsComparison .commitDetailsComparisonRef"),
    (ref) => ref.textContent ?? ""
  );
}

function summaryLabels(details: GitCommitDetails): string[] {
  return Array.from(
    renderSummaryHost(details).querySelectorAll(".commitDetailsSummaryKeyValues > b"),
    (label) => label.textContent?.trim() ?? ""
  );
}

describe("commit details view rendering", () => {
  it("uses the exact linkified body HTML when formatting is off", () => {
    const body = "# Header\n- **Item** #42\nSee https://example.test/a_(b).";
    const issueLinking = { pattern: "#(\\d+)", urlTemplate: "https://issues.example.test/$1" };
    const html = renderCommitDetailsSummary({ ...commitDetails, body }, {}, l10n, true, {
      issueLinking
    });

    expect(html).toContain(`</span></span><br><br>${linkifyText(body, issueLinking)}</div></div>`);
  });

  it("renders escaped summary, body, avatar, file list, and resize control", () => {
    const fileTree = generateGitFileTree(commitDetails.fileChanges);
    const host = document.createElement("tr");
    const html = renderCommitDetailsRowHtml({
      contentColumnCount: 5,
      commitDetails,
      fileTree,
      fileView: { mode: "tree" },
      avatars: { "alice+review@example.com": "https://avatars.test/a?name=Alice&Bob" },
      l10n,
      sections: { detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT, summaryOpen: true, filesOpen: true }
    });

    host.innerHTML = html;

    expect(
      Array.from(host.querySelectorAll(".commitDetailsSummaryKeyValues > b"), (label) =>
        label.textContent?.trim()
      )
    ).toEqual(["Commit:", "Parents:", "Author:", "Author Date:", "Committer:", "Committer Date:"]);
    const identityLinks = host.querySelectorAll<HTMLAnchorElement>(
      '.commitDetailsSummaryKeyValues a[href^="mailto:"]'
    );
    expect(Array.from(identityLinks, (link) => link.textContent)).toEqual([
      "alice+review@example.com",
      "bob&carol@example.com"
    ]);
    expect(identityLinks[1].getAttribute("href")).toBe("mailto:bob%26carol%40example.com");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;&#x2F;script&gt;");
    expect(host.querySelector("#commitDetailsSummary")?.innerHTML).not.toContain("<script>");
    expect(host.querySelector("#commitDetailsSummary")?.innerHTML).toContain(
      "&lt;script&gt;alert(1)&lt;/script&gt;"
    );
    const bodyLink = Array.from(
      host.querySelectorAll<HTMLAnchorElement>("#commitDetailsSummaryBody a")
    ).find((link) => link.getAttribute("href")?.startsWith("https://"));
    expect(bodyLink?.getAttribute("href")).toBe("https://example.test/review");
    expect(bodyLink?.textContent).toBe("https://example.test/review");
    expect(host.querySelector(".commitDetailsSummaryAvatar img")?.getAttribute("src")).toBe(
      "https://avatars.test/a?name=Alice&Bob"
    );
    expect(host.querySelector("#commitDetailsSummaryToggle")?.getAttribute("aria-expanded")).toBe(
      "true"
    );
    expect(host.querySelector("#commitDetailsFilesToggle")?.getAttribute("aria-expanded")).toBe(
      "true"
    );
    expect(host.querySelector("#commitDetailsFiles .gitFile")?.textContent).toContain("README.md");
    expect(host.querySelector(".gitFileCopyPath")?.getAttribute("aria-label")).toBe(
      "Copy file path"
    );
    expect(host.querySelector(".gitFileCopyPath")?.getAttribute("data-filepath")).toBe("README.md");
    expect(host.querySelector(".gitFileOpenFile")?.getAttribute("aria-label")).toBe("Open file");
    expect(host.querySelector("#commitDetailsClose")).toBeNull();
    expect(host.querySelector("#commitDetailsResizeHandle")?.getAttribute("aria-label")).toBe(
      "Resize commit details"
    );
    expect(host.querySelector("#commitDetailsResizeHandle")?.getAttribute("aria-valuenow")).toBe(
      COMMIT_DETAILS_DEFAULT_HEIGHT.toString()
    );
  });

  it("shows the first-parent note only for a merge commit", () => {
    const mergeHost = renderSummaryHost({
      ...commitDetails,
      parents: ["def456", "789abc"]
    });
    const note = mergeHost.querySelector("#commitDetailsFilesBody > .commitDetailsFirstParentNote");
    expect(note?.textContent).toBe("Changes compared with the first parent");
    expect(note?.nextElementSibling?.classList.contains("gitFolderContents")).toBe(true);

    expect(
      renderSummaryHost(commitDetails).querySelector(".commitDetailsFirstParentNote")
    ).toBeNull();
    expect(
      renderSummaryHost({ ...commitDetails, parents: [] }).querySelector(
        ".commitDetailsFirstParentNote"
      )
    ).toBeNull();
  });

  it("renders the comparison header only for comparisons, above the summary", () => {
    expect(renderSummaryHost(commitDetails).querySelector(".commitDetailsComparison")).toBeNull();

    const host = renderSummaryHost(commitDetails, { base: "def45678", compare: "HEAD" });
    const header = host.querySelector("#commitDetailsSummaryBody > .commitDetailsComparison");
    expect(header?.textContent).toBe("Comparing def45678 → HEAD");
    expect(comparisonRefs(host)).toEqual(["def45678", "HEAD"]);
    expect(header?.nextElementSibling?.classList.contains("commitDetailsSummaryTop")).toBe(true);
    const swap = host.querySelector<HTMLButtonElement>(".commitDetailsComparisonSwap");
    expect(swap?.getAttribute("title")).toBe("Swap comparison");
    expect(swap?.getAttribute("aria-label")).toBe("Swap comparison");
    expect(swap?.querySelector("svg.commitDetailsComparisonSwapIcon")).not.toBeNull();
    expect(swap?.querySelector("svg.octicon-arrow-switch")).not.toBeNull();
    const external = host.querySelector<HTMLButtonElement>(".commitDetailsComparisonExternalDiff");
    expect(external?.getAttribute("title")).toBe("Open in External Diff Tool");
    expect(external?.getAttribute("aria-label")).toBe("Open in External Diff Tool");
    expect(external?.querySelector("svg.octicon-link-external")).not.toBeNull();
    expect(external).not.toBe(swap);
    const openAll = host.querySelector<HTMLButtonElement>(".commitDetailsComparisonOpenAllChanges");
    expect(openAll?.getAttribute("title")).toBe("Open All Changes");
    expect(openAll?.getAttribute("aria-label")).toBe("Open All Changes");
    expect(openAll?.querySelector("svg.octicon-versions")).not.toBeNull();
    expect(openAll).not.toBe(swap);
    expect(openAll).not.toBe(external);
    // The summary's own key/value labels are unchanged by the header.
    expect(
      Array.from(host.querySelectorAll(".commitDetailsSummaryKeyValues > b"), (label) =>
        label.textContent?.trim()
      )
    ).toEqual(["Commit:", "Parents:", "Author:", "Author Date:", "Committer:", "Committer Date:"]);
  });

  it("escapes comparison labels and substitutes each placeholder once", () => {
    const host = renderSummaryHost(commitDetails, { base: "{1}", compare: "a$&b<i>x</i>" });
    expect(comparisonRefs(host)).toEqual(["{1}", "a$&b<i>x</i>"]);
    expect(host.querySelector(".commitDetailsComparison i")).toBeNull();

    // A translation may name the two sides in either order.
    const reordered = renderSummaryHost(
      commitDetails,
      { base: "main", compare: "v2.0" },
      { ...l10n, comparing: "{1} ← {0}" }
    );
    expect(reordered.querySelector(".commitDetailsComparison")?.textContent).toBe("v2.0 ← main");
  });

  it("renders each parent hash as a link to that commit", () => {
    const host = renderSummaryHost({ ...commitDetails, parents: ["def456", "789abc"] });
    const links = host.querySelectorAll<HTMLElement>(".commitDetailsParent");
    expect(Array.from(links, (link) => link.dataset.hash)).toEqual(["def456", "789abc"]);
    expect(Array.from(links, (link) => link.textContent)).toEqual(["def456", "789abc"]);
    expect(links[0].getAttribute("title")).toBe("Show parent commit");
    // A native button: Enter and Space both press it. No href, since VS
    // Code's webview host scrolls to the top on a click of href="#".
    expect(Array.from(links, (link) => link.tagName)).toEqual(["BUTTON", "BUTTON"]);
    expect(links[0].getAttribute("type")).toBe("button");
    expect(links[0].hasAttribute("href")).toBe(false);
    // Wrapped together, so the list can break between hashes.
    expect(links[0].parentElement?.classList.contains("commitDetailsParents")).toBe(true);
    expect(links[1].parentElement).toBe(links[0].parentElement);

    const root = renderSummaryHost({ ...commitDetails, parents: [] });
    expect(root.querySelector(".commitDetailsParent")).toBeNull();
  });

  it("links only a stash's first parent, the commit it was taken from", () => {
    const host = document.createElement("tr");
    host.innerHTML = renderCommitDetailsRowHtml({
      contentColumnCount: 5,
      commitDetails: { ...commitDetails, parents: ["base111", "index222", "untracked333"] },
      fileTree: generateGitFileTree(commitDetails.fileChanges),
      avatars: {},
      l10n,
      sections: {
        detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT,
        summaryOpen: true,
        filesOpen: true
      },
      isStash: true
    });
    const links = host.querySelectorAll<HTMLElement>(".commitDetailsParent");
    expect(Array.from(links, (link) => link.dataset.hash)).toEqual(["base111"]);
    // The index and untracked-files commits still show, as plain text.
    expect(host.querySelector(".commitDetailsSummaryKeyValues")?.textContent).toContain(
      "base111, index222, untracked333"
    );
  });

  it("does not claim a first-parent comparison for a compared merge commit", () => {
    const merge = { ...commitDetails, parents: ["def456", "789abc"] };
    const host = renderSummaryHost(merge, { base: "def45678", compare: "HEAD" });
    expect(host.querySelector(".commitDetailsFirstParentNote")).toBeNull();
    expect(renderSummaryHost(merge).querySelector(".commitDetailsFirstParentNote")).not.toBeNull();
  });

  it("renders one shared date when author and committer metadata matches", () => {
    const matchingDetails: GitCommitDetails = {
      ...commitDetails,
      committer: commitDetails.author,
      committerEmail: commitDetails.email,
      committerDate: commitDetails.authorDate
    };
    const host = renderSummaryHost(matchingDetails);

    expect(summaryLabels(matchingDetails)).toEqual([
      "Commit:",
      "Parents:",
      "Author:",
      "Committer:",
      "Date:"
    ]);
    expect(host.querySelector(".commitDetailsSummaryKeyValues")?.textContent).toContain(
      new Date(matchingDetails.authorDate * 1000).toString()
    );
  });

  it("renders role-specific dates when either identity or timestamp differs", () => {
    const identityDiffers = {
      ...commitDetails,
      committerDate: commitDetails.authorDate
    };
    const timestampDiffers = {
      ...commitDetails,
      committer: commitDetails.author,
      committerEmail: commitDetails.email
    };
    const expectedLabels = [
      "Commit:",
      "Parents:",
      "Author:",
      "Author Date:",
      "Committer:",
      "Committer Date:"
    ];

    expect(summaryLabels(identityDiffers)).toEqual(expectedLabels);
    expect(summaryLabels(timestampDiffers)).toEqual(expectedLabels);
  });

  it("renders collapsed section state for summary and files", () => {
    const fileTree = generateGitFileTree(commitDetails.fileChanges);
    const host = document.createElement("tr");

    host.innerHTML = renderCommitDetailsRowHtml({
      contentColumnCount: 5,
      commitDetails,
      fileTree,
      fileView: { mode: "tree" },
      avatars: {},
      l10n,
      sections: {
        detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT,
        summaryOpen: false,
        filesOpen: false
      }
    });

    expect(host.querySelector("#commitDetailsSummaryToggle")?.getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(host.querySelector("#commitDetailsSummaryToggle")?.getAttribute("aria-label")).toBe(
      "Expand commit summary"
    );
    expect(host.querySelector("#commitDetailsSummaryBody")?.classList.contains("hidden")).toBe(
      true
    );
    expect(host.querySelector("#commitDetailsFilesToggle")?.getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(host.querySelector("#commitDetailsFilesToggle")?.getAttribute("aria-label")).toBe(
      "Expand changed files"
    );
    expect(host.querySelector("#commitDetailsFilesBody")?.classList.contains("hidden")).toBe(true);
  });

  it("clamps commit details resize heights to stable bounds", () => {
    expect(clampCommitDetailsHeight(120)).toBe(COMMIT_DETAILS_MIN_HEIGHT);
    expect(clampCommitDetailsHeight(372.4)).toBe(372);
    expect(clampCommitDetailsHeight(950)).toBe(COMMIT_DETAILS_MAX_HEIGHT);
    expect(clampCommitDetailsHeight(Number.NaN)).toBe(COMMIT_DETAILS_DEFAULT_HEIGHT);
  });

  it("builds sortable file trees and preserves folder open state", () => {
    const fileChanges: GitFileChange[] = [
      {
        oldFilePath: "README.md",
        newFilePath: "README.md",
        type: "M",
        additions: 1,
        deletions: 1
      },
      {
        oldFilePath: "src/old-name.ts",
        newFilePath: "src/new-name.ts",
        type: "R",
        additions: 3,
        deletions: 2
      }
    ];
    const fileTree = generateGitFileTree(fileChanges);

    expect(Object.keys(fileTree.contents)).toEqual(["README.md", "src"]);

    const openHtml = renderGitFileTreeHtml(fileTree, fileChanges, l10n);
    expect(openHtml.indexOf('gitFolderName">src')).toBeLessThan(openHtml.indexOf("README.md"));
    expect(openHtml).toContain('data-oldfilepath="src%2Fold-name.ts"');
    expect(openHtml).toContain('data-newfilepath="src%2Fnew-name.ts"');
    expect(openHtml).toContain("gitFileRename");

    alterGitFileTree(fileTree, "src", false);

    expect((fileTree.contents.src as GitFolder).open).toBe(false);
    expect(renderGitFileTreeHtml(fileTree, fileChanges, l10n)).toContain(
      '<ul class="gitFolderContents hidden">'
    );
  });

  it("renders a type change with its badge in tree and list modes", () => {
    const fileChanges: GitFileChange[] = [
      {
        oldFilePath: "src/<link>.ts",
        newFilePath: "src/<link>.ts",
        type: "T",
        additions: 1,
        deletions: 3
      },
      {
        oldFilePath: "README.md",
        newFilePath: "README.md",
        type: "M",
        additions: 1,
        deletions: 1
      }
    ];

    for (const html of [
      renderGitFileTreeHtml(generateGitFileTree(fileChanges), fileChanges, l10n),
      renderGitFileListHtml(fileChanges, l10n)
    ]) {
      const host = document.createElement("div");
      host.innerHTML = html;

      const row = host.querySelector<HTMLElement>('.gitFile[data-type="T"]');
      expect(row?.classList.contains("T")).toBe(true);
      expect(row?.classList.contains("gitDiffPossible")).toBe(true);
      expect(row?.querySelector(".gitFileName")?.textContent).toContain("<link>.ts");
      expect(row?.querySelector(".gitFileName img")).toBeNull();
      const badge = row?.querySelector(".gitFileTypeChange");
      expect(badge?.getAttribute("title")).toBe("Type changed");
      expect(badge?.querySelector("svg.octicon-arrow-switch.typeChangeIcon")).not.toBeNull();
      expect(badge?.querySelector(".gitFileTypeChangeStatus")?.textContent).toBe("T");
      expect(badge?.querySelector(".gitFileTypeChangeText")?.textContent).toBe("Type changed");
      expect(row?.querySelector(".gitFileAdditions")?.textContent).toBe("+1");
      expect(row?.querySelector(".gitFileDeletions")?.textContent).toBe("-3");
      expect(row?.querySelector(".gitFileOpenFile")).not.toBeNull();

      const modified = host.querySelector<HTMLElement>('.gitFile[data-type="M"]');
      expect(modified?.querySelector(".gitFileTypeChange")).toBeNull();
    }
  });

  it("keeps a binary type change gated while still badging it", () => {
    const fileChanges: GitFileChange[] = [
      {
        oldFilePath: "bin/tool",
        newFilePath: "bin/tool",
        type: "T",
        additions: null,
        deletions: null
      }
    ];
    const host = document.createElement("div");
    host.innerHTML = renderGitFileListHtml(fileChanges, l10n);

    const row = host.querySelector<HTMLElement>('.gitFile[data-type="T"]');
    expect(row?.getAttribute("title")).toBe("Binary file");
    expect(row?.classList.contains("gitDiffPossible")).toBe(false);
    expect(row?.querySelector(".gitFileAddDel")).toBeNull();
    expect(row?.querySelector(".gitFileTypeChangeText")?.textContent).toBe("Type changed");
  });

  it("renders a flat changed-file list mode with full paths", () => {
    const fileChanges: GitFileChange[] = [
      {
        oldFilePath: "src/old-name.ts",
        newFilePath: "src/new-name.ts",
        type: "R",
        additions: 3,
        deletions: 2
      },
      {
        oldFilePath: "README.md",
        newFilePath: "README.md",
        type: "M",
        additions: 1,
        deletions: 1
      },
      {
        oldFilePath: "docs/old guide.md",
        newFilePath: "docs/old guide.md",
        type: "D",
        additions: null,
        deletions: null
      }
    ];
    const host = document.createElement("div");

    host.innerHTML = renderGitFileListHtml(fileChanges, l10n);

    expect(host.querySelector(".gitFileList")).not.toBeNull();
    expect(host.querySelector(".gitFolder")).toBeNull();
    expect(host.querySelector('.gitFile[data-newfilepath="README.md"]')?.textContent).toContain(
      "README.md"
    );
    const renamedFile = host.querySelector<HTMLElement>(
      '.gitFile[data-newfilepath="src%2Fnew-name.ts"]'
    );
    expect(renamedFile?.textContent).toContain("src/new-name.ts");
    expect(renamedFile?.getAttribute("data-oldfilepath")).toBe("src%2Fold-name.ts");
    const deletedFile = host.querySelector<HTMLElement>(
      '.gitFile[data-newfilepath="docs%2Fold%20guide.md"]'
    );
    expect(deletedFile?.querySelector(".gitFileCopyPath")?.getAttribute("data-filepath")).toBe(
      "docs%2Fold%20guide.md"
    );
    expect(deletedFile?.querySelector(".gitFileOpenFile")).toBeNull();
  });

  it("compacts single-child folder chains while preserving toggle paths", () => {
    const fileChanges: GitFileChange[] = [
      {
        oldFilePath: "src/webview/utils/html.ts",
        newFilePath: "src/webview/utils/html.ts",
        type: "M",
        additions: 1,
        deletions: 1
      },
      {
        oldFilePath: "src/webview/main.ts",
        newFilePath: "src/webview/main.ts",
        type: "M",
        additions: 2,
        deletions: 1
      }
    ];
    const fileTree = generateGitFileTree(fileChanges, { compactFolders: true });
    const html = renderGitFileTreeHtml(fileTree, fileChanges, l10n);

    expect(html).toContain('gitFolderName">src&#x2F;webview');
    expect(html).toContain('data-folderpath="src%2Fwebview"');

    alterGitFileTree(fileTree, "src/webview", false);

    expect((fileTree.contents["src/webview"] as GitFolder).open).toBe(false);
    expect(renderGitFileTreeHtml(fileTree, fileChanges, l10n)).toContain(
      '<ul class="gitFolderContents hidden">'
    );
  });
});

const REPO = "/workspace/comparison-header";
const HEAD_HASH = "aaaaaaaa11111111";
const BRANCH_HASH = "bbbbbbbb22222222";
const TAG_HASH = "cccccccc33333333";
const PLAIN_HASH = "dddddddd44444444";
const graphViewState: GGL.GitGraphViewState = {
  autoCenterCommitDetailsView: true,
  commitDetailsCompactFolders: false,
  commitDetailsFormatMessage: false,
  commitDetailsFileViewMode: "tree",
  uncommittedFileViewMode: "tree",
  contextMenuActionsVisibility: DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
  dateFormat: "Date & Time",
  fetchAvatars: false,
  showSignatureColumn: false,
  graphColors: ["oklch(65% 0.16 250)"],
  customBranchGlobPatterns: [],
  graphFontSize: 13,
  graphRowHeight: 24,
  graphStyle: "rounded",
  revealHighlightColor: "oklch(90% 0.25 150 / 0.42)",
  includeReflog: false,
  includeUnreachableCommits: false,
  initialLoadCommits: 250,
  lastActiveRepo: null,
  loadMoreCommits: 750,
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "all",
  mergeNoFastForward: true,
  pullBranchNoFastForward: false,
  createBranchCheckout: true,
  onlyFollowFirstParent: false,
  repos: { [REPO]: { columnWidths: null } },
  showCurrentBranchByDefault: false,
  showRemoteBranches: true,
  showStashes: true,
  showTags: true,
  shortHashLength: 8,
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

function graphCommit(
  hash: string,
  parentHashes: string[],
  refs: GitCommitNode["refs"] = []
): GitCommitNode {
  return {
    hash,
    parentHashes,
    author: "Alice",
    email: "alice@example.com",
    date: 1,
    message: `Commit ${hash}`,
    refs
  };
}

const graphCommits = [
  graphCommit(HEAD_HASH, [BRANCH_HASH], [{ hash: HEAD_HASH, name: "main", type: "head" }]),
  graphCommit(BRANCH_HASH, [TAG_HASH], [{ hash: BRANCH_HASH, name: "feature/old", type: "head" }]),
  graphCommit(TAG_HASH, [PLAIN_HASH], [{ hash: TAG_HASH, name: "v1.0", type: "tag" }]),
  graphCommit(PLAIN_HASH, [])
];

const graphRepoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: HEAD_HASH,
  authors: ["Alice"],
  tags: ["v1.0"],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

function latestRequest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  const message = messages.findLast((candidate) => candidate.command === command);
  if (message === undefined) throw new Error(`Missing ${command} request`);
  return message as Extract<GGL.RequestMessage, { command: T }>;
}

type TrackedListener = {
  target: EventTarget;
  type: string;
  listener: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
};

const trackedListeners: TrackedListener[] = [];

function trackGlobalListeners() {
  for (const target of [window, document]) {
    const original = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation((type, listener, options) => {
      if (listener !== null) trackedListeners.push({ target, type, listener, options });
      original(type, listener, options);
    });
  }
}

function cleanupTrackedListeners() {
  for (const { target, type, listener, options } of trackedListeners.splice(0)) {
    target.removeEventListener(type, listener, options);
  }
}

async function bootGraph(commits: GitCommitNode[] = graphCommits) {
  cleanupTrackedListeners();
  vi.restoreAllMocks();
  trackGlobalListeners();
  const vscode = createVscodeMock();
  setupHtml(graphViewState);
  await import("@/webview/main");
  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscode.sentMessages, "loadRepoInfo").requestId,
    repoInfo: graphRepoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestRequest(vscode.sentMessages, "loadBranches").requestId,
    branches: ["main", "feature/old"],
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
    commits,
    head: HEAD_HASH,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscode;
}

function graphRow(hash: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`tr[data-hash="${hash}"]`);
  if (element === null) throw new Error(`Missing row ${hash}`);
  return element;
}

function clickMenuItem(label: string) {
  const item = Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
  ).find((candidate) => candidate.textContent === label);
  if (item === undefined) throw new Error(`Missing menu item ${label}`);
  item.click();
}

function receiveComparison(hash: string, parents: string[] = []) {
  receive({
    command: "commitComparison",
    commitDetails: { ...commitDetails, hash, parents },
    error: null
  });
}

function headerText(): string | null | undefined {
  return document.querySelector("#commitDetails .commitDetailsComparison")?.textContent;
}

describe("comparison header in the graph view", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    cleanupTrackedListeners();
    vi.restoreAllMocks();
  });

  it.each([
    ["branch", "feature/old", BRANCH_HASH],
    ["tag", "v1.0", TAG_HASH]
  ])("names a %s compared with HEAD by its ref name", async (_kind, refName, hash) => {
    const vscode = await bootGraph();
    document
      .querySelector(`.gitRef[data-name="${refName}"]`)
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");

    // The labels stay in the view; the backend still gets only the refs.
    expect(latestRequest(vscode.sentMessages, "commitComparison")).toEqual({
      command: "commitComparison",
      repo: REPO,
      commitHash: hash,
      baseRef: hash,
      compareRef: "HEAD"
    });
    expect(vscode.getState()?.expandedCommit?.comparison).toMatchObject({
      baseRef: hash,
      compareRef: "HEAD",
      baseLabel: refName,
      compareLabel: "HEAD"
    });

    receiveComparison(hash, [PLAIN_HASH, HEAD_HASH]);
    expect(headerText()).toBe(`Comparing ${refName} → HEAD`);
    expect(document.querySelector("#commitDetails .commitDetailsFirstParentNote")).toBeNull();
  });

  it("shows a commit compared with HEAD by its abbreviated hash", async () => {
    await bootGraph();
    graphRow(PLAIN_HASH).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");
    receiveComparison(PLAIN_HASH);
    expect(headerText()).toBe("Comparing dddddddd → HEAD");
  });

  it("shows two selected commits by abbreviated hashes, older first", async () => {
    await bootGraph();
    for (const hash of [BRANCH_HASH, PLAIN_HASH]) {
      graphRow(hash).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    }
    graphRow(BRANCH_HASH).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare Selected Commits");
    receiveComparison(BRANCH_HASH);
    expect(headerText()).toBe("Comparing dddddddd → bbbbbbbb");
  });

  it("swaps a comparison, exchanging refs and labels", async () => {
    const vscode = await bootGraph();
    document
      .querySelector('.gitRef[data-name="feature/old"]')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");
    receiveComparison(BRANCH_HASH);
    expect(headerText()).toBe("Comparing feature/old → HEAD");

    document.querySelector<HTMLButtonElement>(".commitDetailsComparisonSwap")?.click();

    expect(latestRequest(vscode.sentMessages, "commitComparison")).toEqual({
      command: "commitComparison",
      repo: REPO,
      commitHash: BRANCH_HASH,
      baseRef: "HEAD",
      compareRef: BRANCH_HASH
    });
    expect(vscode.getState()?.expandedCommit?.comparison).toMatchObject({
      baseRef: "HEAD",
      compareRef: BRANCH_HASH,
      baseLabel: "HEAD",
      compareLabel: "feature/old"
    });

    receiveComparison(BRANCH_HASH);
    expect(headerText()).toBe("Comparing HEAD → feature/old");
  });

  it("carries the comparison labels into a file diff", async () => {
    const vscode = await bootGraph();
    document
      .querySelector('.gitRef[data-name="feature/old"]')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");
    receiveComparison(BRANCH_HASH);

    document.querySelector<HTMLElement>("#commitDetails .gitFile")?.click();

    expect(latestRequest(vscode.sentMessages, "viewDiff")).toMatchObject({
      command: "viewDiff",
      commitHash: BRANCH_HASH,
      oldRef: "feature/old",
      newRef: "HEAD"
    });
  });

  it("carries a type-changed comparison file into a file diff with T and both refs", async () => {
    const vscode = await bootGraph();
    document
      .querySelector('.gitRef[data-name="feature/old"]')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");
    receive({
      command: "commitComparison",
      commitDetails: {
        ...commitDetails,
        hash: BRANCH_HASH,
        parents: [],
        fileChanges: [
          {
            oldFilePath: "src/link.ts",
            newFilePath: "src/link.ts",
            type: "T",
            additions: 1,
            deletions: 3
          }
        ]
      },
      error: null
    });

    const row = document.querySelector<HTMLElement>('#commitDetails .gitFile[data-type="T"]');
    expect(row?.querySelector(".gitFileTypeChangeText")?.textContent).toBe("Type changed");
    row?.click();

    expect(latestRequest(vscode.sentMessages, "viewDiff")).toMatchObject({
      command: "viewDiff",
      commitHash: BRANCH_HASH,
      oldRef: "feature/old",
      newRef: "HEAD",
      oldFilePath: "src/link.ts",
      newFilePath: "src/link.ts",
      type: "T"
    });
  });

  it("shows no header for plain commit details", async () => {
    await bootGraph();
    graphRow(PLAIN_HASH).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: PLAIN_HASH, parents: [] },
      error: null
    });
    expect(document.querySelector("#commitDetails")).not.toBeNull();
    expect(headerText()).toBeUndefined();
    expect(document.querySelector(".commitDetailsComparisonExternalDiff")).toBeNull();
    expect(document.querySelector(".commitDetailsComparisonOpenAllChanges")).toBeNull();
  });

  it("opens a comparison in the external diff tool by refs, without swapping", async () => {
    const vscode = await bootGraph();
    document
      .querySelector('.gitRef[data-name="feature/old"]')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");
    receiveComparison(BRANCH_HASH);
    const comparisonRequests = vscode.sentMessages.filter(
      (message) => message.command === "commitComparison"
    ).length;

    document.querySelector<HTMLButtonElement>(".commitDetailsComparisonExternalDiff")?.click();

    // The refs go to the backend, never the picked branch-name label.
    expect(latestRequest(vscode.sentMessages, "openExternalDirDiff")).toEqual({
      command: "openExternalDirDiff",
      repo: REPO,
      baseRef: BRANCH_HASH,
      compareRef: "HEAD"
    });
    expect(
      vscode.sentMessages.filter((message) => message.command === "commitComparison")
    ).toHaveLength(comparisonRequests);
    expect(headerText()).toBe("Comparing feature/old → HEAD");
  });

  it("passes the working-tree sentinel through for a working-tree comparison", async () => {
    const vscode = await bootGraph();
    graphRow(PLAIN_HASH).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with Working Tree");
    receiveComparison(PLAIN_HASH);

    document.querySelector<HTMLButtonElement>(".commitDetailsComparisonExternalDiff")?.click();

    expect(latestRequest(vscode.sentMessages, "openExternalDirDiff")).toEqual({
      command: "openExternalDirDiff",
      repo: REPO,
      baseRef: PLAIN_HASH,
      compareRef: "*"
    });
  });

  it("opens all changes of a comparison by refs with its files", async () => {
    const vscode = await bootGraph();
    document
      .querySelector('.gitRef[data-name="feature/old"]')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");
    receiveComparison(BRANCH_HASH);

    const button = document.querySelector<HTMLButtonElement>(
      ".commitDetailsComparisonOpenAllChanges"
    );
    expect(button?.getAttribute("title")).toBe("Open All Changes");
    button?.click();

    // The refs go to the backend, never the picked branch-name label, with
    // every listed file as one file travels to viewDiff.
    expect(latestRequest(vscode.sentMessages, "viewComparisonChanges")).toEqual({
      command: "viewComparisonChanges",
      repo: REPO,
      oldRef: BRANCH_HASH,
      newRef: "HEAD",
      fileChanges: [{ oldFilePath: "README.md", newFilePath: "README.md", type: "M" }]
    });
  });

  it("sends the working-tree sentinel to open all changes too", async () => {
    const vscode = await bootGraph();
    graphRow(PLAIN_HASH).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with Working Tree");
    receiveComparison(PLAIN_HASH);

    document.querySelector<HTMLButtonElement>(".commitDetailsComparisonOpenAllChanges")?.click();

    expect(latestRequest(vscode.sentMessages, "viewComparisonChanges")).toEqual({
      command: "viewComparisonChanges",
      repo: REPO,
      oldRef: PLAIN_HASH,
      newRef: "*",
      fileChanges: [{ oldFilePath: "README.md", newFilePath: "README.md", type: "M" }]
    });
  });

  it("says nothing when opening all changes was turned down", async () => {
    await bootGraph();
    receive({ command: "viewComparisonChanges", success: false, canceled: true });
    expect(document.querySelector("#dialog")?.textContent ?? "").not.toContain(
      "Unable to Open All Changes"
    );
  });

  it("reports a failed open of all changes as an error", async () => {
    await bootGraph();
    receive({ command: "viewComparisonChanges", success: false, canceled: false });
    expect(document.querySelector("#dialog")?.textContent).toContain("Unable to Open All Changes");
  });

  it("explains how to configure a tool when none is configured", async () => {
    await bootGraph();
    receive({ command: "openExternalDirDiff", configured: false, success: false });
    expect(document.querySelector("#dialog")?.textContent).toContain("diff.tool");
    expect(document.querySelector("#dialog")?.textContent).not.toContain(
      "Unable to Open External Diff Tool"
    );
  });

  it("reports a failed launch of a configured tool as an error", async () => {
    await bootGraph();
    receive({ command: "openExternalDirDiff", configured: true, success: false });
    expect(document.querySelector("#dialog")?.textContent).toContain(
      "Unable to Open External Diff Tool"
    );
  });
});

describe("commit message formatting in the graph view", () => {
  afterEach(() => {
    cleanupTrackedListeners();
    vi.restoreAllMocks();
  });

  it("toggles formatting on the open details through Settings without reloading them", async () => {
    vi.resetModules();
    const vscode = await bootGraph();
    const body = "# Header\n- **Item**";
    graphRow(HEAD_HASH).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: HEAD_HASH, body },
      error: null
    });

    const summary = "#commitDetailsSummaryBody";
    expect(document.querySelector(summary)?.textContent).toContain("# Header");
    const plainHtml = document.querySelector(summary)?.innerHTML;
    const requests = vscode.sentMessages.filter((message) => message.command === "commitDetails");

    const configKey = "commitDetails.formatMessage";
    const key = `git-graph-libre.${configKey}`;
    const updateSetting = (value: boolean) =>
      receive({
        command: "updateExtensionSetting",
        key,
        status: null,
        settings: [
          {
            key,
            configKey,
            title: "Format Commit Messages",
            description: "",
            type: "boolean",
            value,
            defaultValue: false,
            scope: "global"
          }
        ]
      });

    updateSetting(true);
    expect(document.querySelector(`${summary} h1`)?.textContent).toBe("Header");
    expect(document.querySelector(`${summary} li strong`)?.textContent).toBe("Item");

    updateSetting(false);
    expect(document.querySelector(summary)?.innerHTML).toBe(plainHtml);
    expect(vscode.sentMessages.filter((message) => message.command === "commitDetails")).toEqual(
      requests
    );
  });
});

describe("parent links in the graph view", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    cleanupTrackedListeners();
    vi.restoreAllMocks();
  });

  function openDetails(hash: string, parents: string[]) {
    graphRow(hash).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash, parents },
      error: null
    });
  }

  function clickParent(hash: string) {
    const link = document.querySelector<HTMLElement>(
      `#commitDetails .commitDetailsParent[data-hash="${hash}"]`
    );
    if (link === null) throw new Error(`Missing parent link ${hash}`);
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  }

  it("opens the details of a parent that is already in the graph", async () => {
    const vscode = await bootGraph();
    openDetails(HEAD_HASH, [BRANCH_HASH]);

    clickParent(BRANCH_HASH);

    expect(latestRequest(vscode.sentMessages, "commitDetails")).toEqual({
      command: "commitDetails",
      repo: REPO,
      commitHash: BRANCH_HASH
    });
    expect(vscode.getState()?.expandedCommit?.hash).toBe(BRANCH_HASH);
  });

  it("keeps the open details until the parent's replace them, in one step", async () => {
    await bootGraph();
    openDetails(HEAD_HASH, [BRANCH_HASH]);
    const details = document.getElementById("commitDetails");
    if (details === null) throw new Error("Missing commit details");
    Object.defineProperty(details, "offsetHeight", { value: 250 });
    const smoothScroll = vi.fn();
    graphRow(BRANCH_HASH).scrollIntoView = smoothScroll;
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});

    clickParent(BRANCH_HASH);

    // Until the reply, the old pane stays under its row: no gap, no scroll.
    expect(document.getElementById("commitDetails")).toBe(details);
    expect(details.previousElementSibling).toBe(graphRow(HEAD_HASH));
    expect(smoothScroll).not.toHaveBeenCalled();
    expect(scrollBy).not.toHaveBeenCalled();

    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: BRANCH_HASH, parents: [TAG_HASH] },
      error: null
    });

    // The reply swaps the panes and undoes the lift from removing the old one.
    expect(document.querySelectorAll("#commitDetails")).toHaveLength(1);
    expect(document.getElementById("commitDetails")?.previousElementSibling).toBe(
      graphRow(BRANCH_HASH)
    );
    expect(scrollBy).toHaveBeenCalledWith(0, -250);
    scrollBy.mockRestore();
  });

  it("drops the kept details when the parent's cannot be read", async () => {
    await bootGraph();
    openDetails(HEAD_HASH, [BRANCH_HASH]);

    clickParent(BRANCH_HASH);
    receive({
      command: "commitDetails",
      commitDetails: null,
      error: { message: "boom", stderr: null, exitCode: 1, task: null }
    });

    expect(document.getElementById("commitDetails")).toBeNull();
  });

  it("opens only the last parent clicked when an earlier reply comes late", async () => {
    const vscode = await bootGraph();
    openDetails(HEAD_HASH, [BRANCH_HASH, TAG_HASH]);

    clickParent(BRANCH_HASH);
    clickParent(TAG_HASH);
    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: BRANCH_HASH, parents: [TAG_HASH] },
      error: null
    });

    // The late reply for the first click changes nothing: the old pane waits.
    expect(document.getElementById("commitDetails")?.previousElementSibling).toBe(
      graphRow(HEAD_HASH)
    );
    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: TAG_HASH, parents: [PLAIN_HASH] },
      error: null
    });
    expect(document.querySelectorAll("#commitDetails")).toHaveLength(1);
    expect(document.getElementById("commitDetails")?.previousElementSibling).toBe(
      graphRow(TAG_HASH)
    );
    expect(vscode.getState()?.expandedCommit?.hash).toBe(TAG_HASH);
  });

  it("does not reopen details closed before the parent's reply", async () => {
    await bootGraph();
    openDetails(HEAD_HASH, [BRANCH_HASH]);

    clickParent(BRANCH_HASH);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.getElementById("commitDetails")).toBeNull();

    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: BRANCH_HASH, parents: [TAG_HASH] },
      error: null
    });
    expect(document.getElementById("commitDetails")).toBeNull();
  });

  it("leaves a comparison for the parent's plain details", async () => {
    const vscode = await bootGraph();
    graphRow(BRANCH_HASH).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickMenuItem("Compare with HEAD");
    receiveComparison(BRANCH_HASH, [TAG_HASH]);
    expect(headerText()).toBe("Comparing bbbbbbbb → HEAD");

    clickParent(TAG_HASH);

    expect(latestRequest(vscode.sentMessages, "commitDetails")).toEqual({
      command: "commitDetails",
      repo: REPO,
      commitHash: TAG_HASH
    });
    expect(vscode.getState()?.expandedCommit?.comparison).toBeNull();
    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: TAG_HASH, parents: [PLAIN_HASH] },
      error: null
    });
    expect(headerText()).toBeUndefined();
  });

  it("links only the base of a stash row's parents", async () => {
    const stashHash = "ffffffff66666666";
    await bootGraph([
      ...graphCommits.slice(0, 3),
      { ...graphCommit(stashHash, [PLAIN_HASH]), stash: { ref: "stash@{0}" } },
      graphCommits[3]
    ]);
    const stashRow = document.querySelector<HTMLElement>(
      `tr.stashGraphRow[data-hash="${stashHash}"]`
    );
    if (stashRow === null) throw new Error("Missing stash row");

    stashRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "commitDetails",
      commitDetails: { ...commitDetails, hash: stashHash, parents: [PLAIN_HASH, "1111", "2222"] },
      error: null
    });

    const links = document.querySelectorAll<HTMLElement>("#commitDetails .commitDetailsParent");
    expect(Array.from(links, (link) => link.dataset.hash)).toEqual([PLAIN_HASH]);
  });

  it("reports a parent the graph cannot show, and forgets to open it later", async () => {
    const vscode = await bootGraph();
    const unreachable = "eeeeeeee55555555";
    openDetails(PLAIN_HASH, [unreachable]);

    // Hidden by something clearing filters does not lift, such as
    // onlyFollowFirstParent: the full graph comes back without it.
    clickParent(unreachable);
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
      commits: graphCommits,
      head: HEAD_HASH,
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });
    expect(document.querySelector("#dialog")?.textContent).toContain(
      "Unable to show selected commit"
    );
    expect(latestRequest(vscode.sentMessages, "commitDetails").commitHash).toBe(PLAIN_HASH);

    // A later Show in Graph of the same commit only reveals it.
    receive({
      command: "showCommit",
      repo: REPO,
      commitHash: unreachable,
      enableIncludeReflog: false
    });
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
      commits: [...graphCommits, graphCommit(unreachable, [])],
      head: HEAD_HASH,
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });
    expect(graphRow(unreachable).classList.contains("blinking")).toBe(true);
    expect(latestRequest(vscode.sentMessages, "commitDetails").commitHash).toBe(PLAIN_HASH);
  });

  it("forgets to open a parent whose reveal failed to load", async () => {
    const vscode = await bootGraph();
    const hiddenParent = "eeeeeeee55555555";
    openDetails(PLAIN_HASH, [hiddenParent]);

    clickParent(hiddenParent);
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
      commits: [],
      head: null,
      moreCommitsAvailable: false,
      hard: true,
      error: { message: "boom", stderr: null, exitCode: 1, task: null }
    });

    receive({
      command: "showCommit",
      repo: REPO,
      commitHash: hiddenParent,
      enableIncludeReflog: false
    });
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
      commits: [...graphCommits, graphCommit(hiddenParent, [])],
      head: HEAD_HASH,
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });
    expect(graphRow(hiddenParent).classList.contains("blinking")).toBe(true);
    expect(latestRequest(vscode.sentMessages, "commitDetails").commitHash).toBe(PLAIN_HASH);
  });

  it("blinks the parent briefly, where other reveals blink until reached", async () => {
    await bootGraph();
    openDetails(HEAD_HASH, [BRANCH_HASH]);
    vi.useFakeTimers();
    try {
      clickParent(BRANCH_HASH);
      expect(graphRow(BRANCH_HASH).classList.contains("blinking")).toBe(true);
      vi.advanceTimersByTime(SHORT_REVEAL_HIGHLIGHT_MS);
      expect(graphRow(BRANCH_HASH).classList.contains("blinking")).toBe(false);

      // Show in Graph keeps the persistent blink.
      receive({
        command: "showCommit",
        repo: REPO,
        commitHash: TAG_HASH,
        enableIncludeReflog: false
      });
      vi.advanceTimersByTime(SHORT_REVEAL_HIGHLIGHT_MS * 4);
      expect(graphRow(TAG_HASH).classList.contains("blinking")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reloads the graph for a parent it does not show, then opens its details", async () => {
    const vscode = await bootGraph();
    const hiddenParent = "eeeeeeee55555555";
    openDetails(PLAIN_HASH, [hiddenParent]);
    const loadsBefore = vscode.sentMessages.filter((m) => m.command === "loadCommits").length;

    clickParent(hiddenParent);

    expect(vscode.sentMessages.filter((m) => m.command === "loadCommits")).toHaveLength(
      loadsBefore + 1
    );
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
      commits: [...graphCommits, graphCommit(hiddenParent, [])],
      head: HEAD_HASH,
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });

    expect(latestRequest(vscode.sentMessages, "commitDetails").commitHash).toBe(hiddenParent);
  });
});
