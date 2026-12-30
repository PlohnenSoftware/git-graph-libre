// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GitCommitDetails, GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type { LocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";
import {
  buildFileIconFontCss,
  COMMIT_DETAILS_DEFAULT_HEIGHT,
  generateGitFileTree,
  renderCommitDetailsRowHtml
} from "@/webview/commitDetailsView";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/file-icons-ui";
const HEAD_HASH = "aaaaaaaa11111111";
const PARENT_HASH = "bbbbbbbb22222222";

const baseViewState: GGL.GitGraphViewState = {
  autoCenterCommitDetailsView: false,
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
  includeOtherRefs: false,
  includeUnreachableCommits: false,
  initialLoadCommits: 250,
  lastActiveRepo: null,
  loadMoreCommits: 750,
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "off",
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

const graphCommits: GitCommitNode[] = [
  {
    hash: HEAD_HASH,
    parentHashes: [PARENT_HASH],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: "Head commit",
    refs: [{ hash: HEAD_HASH, name: "main", type: "head" }]
  },
  {
    hash: PARENT_HASH,
    parentHashes: [],
    author: "Alice",
    email: "alice@example.com",
    date: 1_699_999_000,
    message: "Initial commit",
    refs: []
  }
];

const graphRepoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: HEAD_HASH,
  authors: ["Alice"],
  tags: [],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

const sampleCommitDetails: GitCommitDetails = {
  hash: HEAD_HASH,
  parents: [PARENT_HASH],
  author: "Alice",
  email: "alice@example.com",
  authorDate: 1_700_000_000,
  committer: "Alice",
  committerEmail: "alice@example.com",
  committerDate: 1_700_000_000,
  body: "Update app",
  fileChanges: [
    {
      oldFilePath: "src/app.ts",
      newFilePath: "src/app.ts",
      type: "M",
      additions: 4,
      deletions: 1
    },
    {
      oldFilePath: "README.md",
      newFilePath: "README.md",
      type: "A",
      additions: 10,
      deletions: 0
    }
  ]
};

const TS_IMG_URI = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
const MD_IMG_URI = "data:image/svg+xml;base64,PHN2ZyBpZD0ibWQiPjwvc3ZnPg==";
const FOLDER_OPEN_URI = "data:image/svg+xml;base64,PHN2ZyBpZD0ib3BlbiI+PC9zdmc+";
const FOLDER_CLOSED_URI = "data:image/svg+xml;base64,PHN2ZyBpZD0iY2xvc2VkIj48L3N2Zz4=";
const WOFF_URI = "data:font/woff;base64,RkFLRVdPRkY=";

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
  document.getElementById("fileIconFontStyle")?.remove();
}

function latestRequest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  const found = messages.findLast((msg) => msg.command === command);
  if (found === undefined) throw new Error(`Missing ${command} request`);
  return found as Extract<GGL.RequestMessage, { command: T }>;
}

async function bootGraph(overrides: Partial<GGL.GitGraphViewState> = {}) {
  cleanupTrackedListeners();
  vi.restoreAllMocks();
  trackGlobalListeners();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscode = createVscodeMock();
  setupHtml({ ...baseViewState, ...overrides });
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
    branches: ["main"],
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
    commits: graphCommits,
    head: HEAD_HASH,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscode;
}

function openCommitRow(hash: string) {
  document
    .querySelector<HTMLElement>(`tr[data-hash="${hash}"]`)
    ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("buildFileIconFontCss", () => {
  it("emits @font-face rules for valid data URIs and drops unsafe inputs", () => {
    const css = buildFileIconFontCss([
      {
        family: "ggl-file-icon-1-0",
        src: [{ dataUri: WOFF_URI, format: "woff" }],
        weight: "normal",
        style: "normal"
      },
      {
        family: "bad;family{}",
        src: [{ dataUri: WOFF_URI, format: "woff" }]
      },
      {
        family: "ggl-file-icon-1-2",
        src: [{ dataUri: "https://evil.example/font.woff", format: "woff" }]
      }
    ]);
    expect(css).toBe(
      `@font-face { font-family: "ggl-file-icon-1-0"; src: url("${WOFF_URI}") format("woff"); font-display: block; font-weight: normal; font-style: normal; }`
    );
  });
});

describe("renderCommitDetailsRowHtml with file icons", () => {
  const minimalL10n = {
    detailCommit: "Commit: ",
    detailParents: "Parents: ",
    detailShowParent: "Show parent commit",
    detailAuthor: "Author: ",
    detailDate: "Date: ",
    detailCommitter: "Committer: ",
    detailSummary: "Summary",
    detailFiles: "Files",
    detailCollapseSummary: "Collapse",
    detailExpandSummary: "Expand",
    detailCollapseFiles: "Collapse files",
    detailExpandFiles: "Expand files",
    comparedWithFirstParent: "Compared",
    comparing: "{0} -> {1}",
    swapComparison: "Swap",
    openInExternalDiffTool: "External",
    detailResize: "Resize",
    copyFilePath: "Copy",
    openFile: "Open",
    tooltipBinaryFile: "Binary",
    tooltipRenamedTo: " -> ",
    tooltipTypeChanged: "Type changed",
    tooltipAddition: " addition",
    tooltipAdditions: " additions",
    tooltipDeletion: " deletion",
    tooltipDeletions: " deletions"
  } as LocalizedStrings;

  it("renders identical HTML when no theme is active and renders img/font icons when provided", () => {
    const fileTree = generateGitFileTree(sampleCommitDetails.fileChanges);
    const common = {
      contentColumnCount: 5,
      commitDetails: sampleCommitDetails,
      fileTree,
      fileView: { mode: "tree" as const },
      avatars: {},
      l10n: minimalL10n,
      sections: { detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT, summaryOpen: true, filesOpen: true }
    };

    const withoutTheme = renderCommitDetailsRowHtml(common);
    const withInactiveTheme = renderCommitDetailsRowHtml({
      ...common,
      fileIcons: { active: false, definitions: {}, files: {}, folders: {} }
    });
    expect(withInactiveTheme).toBe(withoutTheme);

    const withActiveTheme = renderCommitDetailsRowHtml({
      ...common,
      fileIcons: {
        active: true,
        definitions: {
          _ts: { kind: "image", dataUri: TS_IMG_URI },
          _md: {
            kind: "font",
            fontFamily: "ggl-file-icon-1-0",
            character: "\uE099",
            color: "#519aba",
            size: "150%"
          },
          _folder_open: { kind: "image", dataUri: FOLDER_OPEN_URI }
        },
        files: { "src/app.ts": "_ts", "README.md": "_md" },
        folders: { src: { open: "_folder_open" } }
      }
    });

    const host = document.createElement("tr");
    host.innerHTML = withActiveTheme;
    const tsImg = host.querySelector<HTMLImageElement>(
      '.gitFile[data-newfilepath="src%2Fapp.ts"] .gitFileIcon > img.gitFileThemeIcon'
    );
    expect(tsImg?.getAttribute("src")).toBe(TS_IMG_URI);
    expect(tsImg?.getAttribute("alt")).toBe("");
    expect(tsImg?.getAttribute("aria-hidden")).toBe("true");

    const mdGlyph = host.querySelector<HTMLElement>(
      '.gitFile[data-newfilepath="README.md"] .gitFileIcon > span.gitFileThemeGlyph'
    );
    expect(mdGlyph?.textContent).toBe("\uE099");
    expect(mdGlyph?.getAttribute("aria-hidden")).toBe("true");
    expect(mdGlyph?.style.fontSize).toBe("150%");

    const folderImg = host.querySelector<HTMLImageElement>(
      '.gitFolder[data-folderpath="src"] .gitFolderIcon > img.gitFileThemeIcon'
    );
    expect(folderImg?.getAttribute("src")).toBe(FOLDER_OPEN_URI);
  });
});

describe("commit details file icons in the webview", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    cleanupTrackedListeners();
    vi.restoreAllMocks();
  });

  it("draws default icons immediately, swaps to picture theme icons, and updates folder icons on toggle", async () => {
    const vscode = await bootGraph();
    openCommitRow(HEAD_HASH);
    receive({ command: "commitDetails", commitDetails: sampleCommitDetails, error: null });

    // Drawn immediately with today's default octicon SVGs before any icon reply arrives.
    const tsFileRow = document.querySelector<HTMLElement>(
      '.gitFile[data-newfilepath="src%2Fapp.ts"]'
    );
    expect(tsFileRow?.querySelector(".gitFileIcon svg.fileIcon")).not.toBeNull();
    const srcFolder = document.querySelector<HTMLElement>('.gitFolder[data-folderpath="src"]');
    expect(srcFolder?.querySelector(".gitFolderIcon svg.openFolderIcon")).not.toBeNull();

    const iconReq = latestRequest(vscode.sentMessages, "fileIcons");
    expect(iconReq.files).toEqual(["src/app.ts", "README.md"]);
    expect(iconReq.folders).toEqual(["src"]);

    receive({
      command: "fileIcons",
      requestId: iconReq.requestId,
      themeRevision: 1,
      active: true,
      fonts: [],
      definitions: {
        _ts: { kind: "image", dataUri: TS_IMG_URI },
        _md: { kind: "image", dataUri: MD_IMG_URI },
        _folder_open: { kind: "image", dataUri: FOLDER_OPEN_URI },
        _folder_closed: { kind: "image", dataUri: FOLDER_CLOSED_URI }
      },
      files: { "src/app.ts": "_ts", "README.md": "_md" },
      folders: { src: { open: "_folder_open", closed: "_folder_closed" } }
    });

    // SVGs are rendered via <img> with alt="" and aria-hidden="true", never inline SVG markup.
    const tsImg = tsFileRow?.querySelector<HTMLImageElement>(".gitFileIcon > img.gitFileThemeIcon");
    expect(tsImg?.getAttribute("src")).toBe(TS_IMG_URI);
    expect(tsImg?.getAttribute("alt")).toBe("");
    expect(tsImg?.getAttribute("aria-hidden")).toBe("true");
    expect(tsFileRow?.querySelector(".gitFileIcon svg")).toBeNull();

    const openFolderImg = srcFolder?.querySelector<HTMLImageElement>(
      ".gitFolderIcon > img.gitFileThemeIcon"
    );
    expect(openFolderImg?.getAttribute("src")).toBe(FOLDER_OPEN_URI);

    // Toggling the folder switches between open and closed theme folder icons in place.
    srcFolder?.click();
    const closedFolderImg = srcFolder?.querySelector<HTMLImageElement>(
      ".gitFolderIcon > img.gitFileThemeIcon"
    );
    expect(closedFolderImg?.getAttribute("src")).toBe(FOLDER_CLOSED_URI);

    srcFolder?.click();
    expect(
      srcFolder
        ?.querySelector<HTMLImageElement>(".gitFolderIcon > img.gitFileThemeIcon")
        ?.getAttribute("src")
    ).toBe(FOLDER_OPEN_URI);
  });

  it("installs @font-face styles, renders font glyphs with color and size, and handles live theme changes without reload", async () => {
    const vscode = await bootGraph();
    openCommitRow(HEAD_HASH);
    receive({ command: "commitDetails", commitDetails: sampleCommitDetails, error: null });

    const req1 = latestRequest(vscode.sentMessages, "fileIcons");
    receive({
      command: "fileIcons",
      requestId: req1.requestId,
      themeRevision: 1,
      active: true,
      fonts: [
        {
          family: "ggl-file-icon-1-0",
          src: [{ dataUri: WOFF_URI, format: "woff" }],
          weight: "normal",
          style: "normal",
          size: "150%"
        }
      ],
      definitions: {
        _ts: {
          kind: "font",
          fontFamily: "ggl-file-icon-1-0",
          character: "\uE099",
          color: "#519aba",
          size: "150%"
        }
      },
      files: { "src/app.ts": "_ts" },
      // Font theme like Seti provides no folder icons: folders keep GGL's default icon.
      folders: {}
    });

    const styleElem = document.getElementById("fileIconFontStyle");
    expect(styleElem?.textContent).toContain('font-family: "ggl-file-icon-1-0"');
    expect(styleElem?.textContent).toContain(`url("${WOFF_URI}")`);

    const glyph = document.querySelector<HTMLElement>(
      '.gitFile[data-newfilepath="src%2Fapp.ts"] .gitFileIcon > span.gitFileThemeGlyph'
    );
    expect(glyph?.textContent).toBe("\uE099");
    expect(glyph?.getAttribute("aria-hidden")).toBe("true");
    expect(glyph?.style.fontSize).toBe("150%");
    expect(glyph?.style.color).not.toBe("");
    // Unmatched file and folder keep default octicons.
    expect(
      document.querySelector('.gitFile[data-newfilepath="README.md"] .gitFileIcon svg.fileIcon')
    ).not.toBeNull();
    expect(
      document.querySelector('.gitFolder[data-folderpath="src"] .gitFolderIcon svg.openFolderIcon')
    ).not.toBeNull();

    // Live theme switch to a picture theme re-requests without reloading or rebuilding #commitDetails.
    const detailsRowBefore = document.getElementById("commitDetails");
    receive({ command: "fileIconThemeChanged" });
    const req2 = latestRequest(vscode.sentMessages, "fileIcons");
    expect(req2.requestId).not.toBe(req1.requestId);
    expect(req2.loadedFontRevision).toBeUndefined();

    receive({
      command: "fileIcons",
      requestId: req2.requestId,
      themeRevision: 2,
      active: true,
      fonts: [],
      definitions: { _ts: { kind: "image", dataUri: TS_IMG_URI } },
      files: { "src/app.ts": "_ts" },
      folders: {}
    });

    expect(document.getElementById("commitDetails")).toBe(detailsRowBefore);
    expect(document.getElementById("fileIconFontStyle")).toBeNull();
    expect(
      document
        .querySelector<HTMLImageElement>(
          '.gitFile[data-newfilepath="src%2Fapp.ts"] .gitFileIcon > img.gitFileThemeIcon'
        )
        ?.getAttribute("src")
    ).toBe(TS_IMG_URI);

    // Switching to no icon theme restores the original default icons cleanly.
    receive({ command: "fileIconThemeChanged" });
    const req3 = latestRequest(vscode.sentMessages, "fileIcons");
    receive({
      command: "fileIcons",
      requestId: req3.requestId,
      themeRevision: 3,
      active: false,
      fonts: [],
      definitions: {},
      files: {},
      folders: {}
    });

    expect(
      document.querySelector('.gitFile[data-newfilepath="src%2Fapp.ts"] .gitFileIcon svg.fileIcon')
    ).not.toBeNull();
    expect(document.querySelector(".gitFileThemeIcon")).toBeNull();
  });

  it("requests icons for commit comparisons, list mode, and ignores stale replies", async () => {
    const vscode = await bootGraph({ commitDetailsFileViewMode: "list" });

    // Trigger comparison of HEAD with its parent.
    document
      .querySelector<HTMLElement>(`tr[data-hash="${PARENT_HASH}"]`)
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    const compareItem = Array.from(
      document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
    ).find((item) => item.textContent === "Compare with HEAD");
    compareItem?.click();

    receive({
      command: "commitComparison",
      commitDetails: { ...sampleCommitDetails, hash: PARENT_HASH },
      error: null
    });

    const compareReq = latestRequest(vscode.sentMessages, "fileIcons");
    expect(compareReq.files).toEqual(["src/app.ts", "README.md"]);
    // List mode renders no folder rows, so no folder icons are requested.
    expect(compareReq.folders).toEqual([]);

    // Stale response with wrong requestId is ignored.
    receive({
      command: "fileIcons",
      requestId: compareReq.requestId - 1,
      themeRevision: 1,
      active: true,
      fonts: [],
      definitions: { _ts: { kind: "image", dataUri: TS_IMG_URI } },
      files: { "src/app.ts": "_ts" },
      folders: {}
    });
    expect(document.querySelector(".gitFileThemeIcon")).toBeNull();

    // Matching response applies cleanly.
    receive({
      command: "fileIcons",
      requestId: compareReq.requestId,
      themeRevision: 1,
      active: true,
      fonts: [],
      definitions: { _ts: { kind: "image", dataUri: TS_IMG_URI } },
      files: { "src/app.ts": "_ts" },
      folders: {}
    });
    expect(
      document
        .querySelector<HTMLImageElement>(
          '.gitFile[data-newfilepath="src%2Fapp.ts"] .gitFileIcon > img.gitFileThemeIcon'
        )
        ?.getAttribute("src")
    ).toBe(TS_IMG_URI);
  });

  it("renders a 1,000-file commit immediately and fills in deduplicated theme icons on reply", async () => {
    const vscode = await bootGraph({ commitDetailsFileViewMode: "list" });
    const manyFiles = Array.from({ length: 1000 }, (_, i) => ({
      oldFilePath: `pkg/file-${i}.ts`,
      newFilePath: `pkg/file-${i}.ts`,
      type: "M" as const,
      additions: 1,
      deletions: 0
    }));

    openCommitRow(HEAD_HASH);
    receive({
      command: "commitDetails",
      commitDetails: { ...sampleCommitDetails, fileChanges: manyFiles },
      error: null
    });

    // All 1,000 rows are already rendered before any fileIcons response arrives.
    expect(document.querySelectorAll("#commitDetailsFilesBody .gitFile")).toHaveLength(1000);
    const req = latestRequest(vscode.sentMessages, "fileIcons");
    expect(req.files).toHaveLength(1000);

    const fileMap: Record<string, string> = {};
    for (const file of req.files) fileMap[file] = "_ts";

    receive({
      command: "fileIcons",
      requestId: req.requestId,
      themeRevision: 1,
      active: true,
      fonts: [],
      definitions: { _ts: { kind: "image", dataUri: TS_IMG_URI } },
      files: fileMap,
      folders: {}
    });

    expect(document.querySelectorAll("#commitDetailsFilesBody img.gitFileThemeIcon")).toHaveLength(
      1000
    );
  });
});
