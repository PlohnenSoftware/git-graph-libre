// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import { buildWebviewToolbar } from "@/extension/webviewToolbar";

function renderToolbar(strings = getWebviewLocalizedStrings()) {
  document.body.innerHTML = buildWebviewToolbar(strings);
}

describe("buildWebviewToolbar", () => {
  it("renders the stable controls expected by the webview runtime", () => {
    renderToolbar();

    const controls = document.getElementById("controls");
    expect(controls?.tagName).toBe("HEADER");
    expect(controls?.getAttribute("role")).toBe("toolbar");
    expect(controls?.getAttribute("aria-label")).toBe("Git Graph controls");

    expect(document.getElementById("repoControl")).not.toBeNull();
    expect(document.getElementById("repoSelect")?.classList.contains("dropdown")).toBe(true);
    expect(document.getElementById("branchControl")).not.toBeNull();
    expect(document.getElementById("branchSelect")?.classList.contains("dropdown")).toBe(true);
    expect(document.getElementById("authorControl")).not.toBeNull();
    expect(document.getElementById("authorSelect")?.classList.contains("dropdown")).toBe(true);
    expect(document.getElementById("tagControl")).not.toBeNull();
    expect(document.getElementById("tagSelect")?.classList.contains("dropdown")).toBe(true);
    expect(document.getElementById("remoteControl")).not.toBeNull();
    expect(document.getElementById("remoteSelect")?.classList.contains("dropdown")).toBe(true);
    // The remotesControl setting defaults to the quick checkbox: it is the
    // one remote-branches control shown, and the dropdown starts hidden.
    const showRemoteBranches = document.getElementById(
      "showRemoteBranchesCheckbox"
    ) as HTMLInputElement | null;
    expect(showRemoteBranches?.type).toBe("checkbox");
    expect((document.getElementById("showRemoteBranchesControl") as HTMLElement).hidden).toBe(
      false
    );
    expect((document.getElementById("remoteControl") as HTMLElement).hidden).toBe(true);

    const findControl = document.getElementById("findControl") as HTMLElement | null;
    expect(findControl?.hidden).toBe(true);
    expect(findControl?.parentElement?.id).toBe("controls");
    expect(document.getElementById("findInput")?.getAttribute("aria-label")).toBe("Find commits");
    expect(document.getElementById("findInput")?.getAttribute("placeholder")).toBe("Find commits");
    expect(document.getElementById("findMatchCount")?.getAttribute("aria-live")).toBe("polite");

    const find = document.getElementById("findBtn") as HTMLButtonElement | null;
    expect(find?.tagName).toBe("BUTTON");
    expect(find?.type).toBe("button");
    expect(find?.getAttribute("aria-label")).toBe("Find commits");
    expect(find?.querySelector("svg.octicon-search")).not.toBeNull();

    const findPrevious = document.getElementById("findPreviousBtn") as HTMLButtonElement | null;
    expect(findPrevious?.tagName).toBe("BUTTON");
    expect(findPrevious?.getAttribute("aria-label")).toBe("Previous match");
    expect(findPrevious?.querySelector("svg.octicon-arrow-up")).not.toBeNull();

    const findNext = document.getElementById("findNextBtn") as HTMLButtonElement | null;
    expect(findNext?.tagName).toBe("BUTTON");
    expect(findNext?.getAttribute("aria-label")).toBe("Next match");
    expect(findNext?.querySelector("svg.octicon-arrow-down")).not.toBeNull();

    const findClear = document.getElementById("findClearBtn") as HTMLButtonElement | null;
    expect(findClear?.tagName).toBe("BUTTON");
    expect(findClear?.getAttribute("aria-label")).toBe("Clear find");
    expect(findClear?.querySelector("svg.octicon-x")).not.toBeNull();

    const searchHistory = document.getElementById(
      "findSearchHistoryBtn"
    ) as HTMLButtonElement | null;
    expect(searchHistory?.tagName).toBe("BUTTON");
    expect(searchHistory?.getAttribute("aria-label")).toBe("Search full history");
    expect(searchHistory?.querySelector("svg.octicon-history")).not.toBeNull();

    const locateHead = document.getElementById("blinkHeadBtn") as HTMLButtonElement | null;
    expect(locateHead?.tagName).toBe("BUTTON");
    expect(locateHead?.type).toBe("button");
    expect(locateHead?.getAttribute("aria-label")).toBe("Locate HEAD");
    expect(locateHead?.querySelector("svg.octicon-crosshairs")).not.toBeNull();

    const fetch = document.getElementById("fetchBtn") as HTMLButtonElement | null;
    expect(fetch?.tagName).toBe("BUTTON");
    expect(fetch?.type).toBe("button");
    expect(fetch?.hidden).toBe(true);
    expect(fetch?.getAttribute("aria-label")).toBe("Fetch");
    expect(fetch?.querySelector("svg.octicon-download")).not.toBeNull();

    // Opt-in Pull button sits between Fetch and Push All Tags, hidden by default.
    const pull = document.getElementById("pullBtn") as HTMLButtonElement | null;
    expect(pull?.tagName).toBe("BUTTON");
    expect(pull?.type).toBe("button");
    expect(pull?.hidden).toBe(true);
    expect(pull?.getAttribute("aria-label")).toBe("Pull");
    expect(pull?.getAttribute("title")).toBe("Pull");
    expect(pull?.querySelector("svg.octicon-repo-pull")).not.toBeNull();
    expect(fetch?.nextElementSibling?.id).toBe("pullBtn");

    // Opt-in Sync button sits right beside Pull, hidden by default.
    const sync = document.getElementById("syncBtn") as HTMLButtonElement | null;
    expect(sync?.tagName).toBe("BUTTON");
    expect(sync?.type).toBe("button");
    expect(sync?.hidden).toBe(true);
    expect(sync?.getAttribute("aria-label")).toBe("Sync");
    expect(sync?.getAttribute("title")).toBe("Sync");
    expect(sync?.querySelector("svg.octicon-arrow-switch")).not.toBeNull();
    expect(pull?.nextElementSibling?.id).toBe("syncBtn");

    // "Push all tags" is the repository-level tag action beside fetch/pull.
    const pushTags = document.getElementById("pushTagsBtn") as HTMLButtonElement | null;
    expect(pushTags?.tagName).toBe("BUTTON");
    expect(pushTags?.type).toBe("button");
    expect(pushTags?.hidden).toBe(true);
    expect(pushTags?.nextElementSibling?.id).not.toBe("fetchBtn");
    expect(pushTags?.getAttribute("aria-label")).toBe("Push All Tags");
    expect(pushTags?.getAttribute("title")).toBe("Push All Tags");
    expect(pushTags?.querySelector("svg.octicon-upload")).not.toBeNull();
    expect(sync?.nextElementSibling?.id).toBe("pushTagsBtn");

    // "Show Reflog" opens the Reflog tab for the graph's repository (F1-03).
    const reflog = document.getElementById("reflogBtn") as HTMLButtonElement | null;
    expect(reflog?.tagName).toBe("BUTTON");
    expect(reflog?.type).toBe("button");
    expect(reflog?.hidden).toBe(false);
    expect(reflog?.getAttribute("aria-label")).toBe("Show Reflog");
    expect(reflog?.getAttribute("title")).toBe("Show Reflog");
    expect(reflog?.querySelector("svg.octicon-history")).not.toBeNull();

    const statistics = document.getElementById("statisticsBtn") as HTMLButtonElement | null;
    expect(statistics?.tagName).toBe("BUTTON");
    expect(statistics?.type).toBe("button");
    expect(statistics?.hidden).toBe(false);
    expect(statistics?.getAttribute("aria-label")).toBe("Show Statistics");
    expect(statistics?.getAttribute("title")).toBe("Show Statistics");
    expect(statistics?.querySelector("svg.octicon-graph")).not.toBeNull();

    expect(document.getElementById("terminalBtn")).toBeNull();

    const settings = document.getElementById("settingsBtn") as HTMLButtonElement | null;
    expect(settings?.querySelector("svg.octicon-gear")).not.toBeNull();

    const refresh = document.getElementById("refreshBtn") as HTMLButtonElement | null;
    expect(refresh?.tagName).toBe("BUTTON");
    expect(refresh?.type).toBe("button");
    expect(refresh?.getAttribute("aria-label")).toBe("Refresh");
    expect(refresh?.querySelector("svg.octicon-sync")).not.toBeNull();

    for (const svg of Array.from(document.querySelectorAll("#controls svg"))) {
      expect(svg.getAttribute("aria-hidden")).toBe("true");
      expect(svg.getAttribute("fill")).toBe("currentColor");
    }
  });

  it("labels each dropdown group with a tooltip for narrow layouts", () => {
    renderToolbar();

    expect(document.getElementById("repoControl")?.getAttribute("title")).toBe("Repo");
    expect(document.getElementById("branchControl")?.getAttribute("title")).toBe("Branches");
    expect(document.getElementById("authorControl")?.getAttribute("title")).toBe("Authors");
    expect(document.getElementById("tagControl")?.getAttribute("title")).toBe("Tags");
    expect(document.getElementById("remoteControl")?.getAttribute("title")).toBe("Remotes");
    expect(document.querySelectorAll("#controls .toolbarGroup")).toHaveLength(5);
  });

  it("shows only the Remotes dropdown when remotesControl is dropdown", () => {
    document.body.innerHTML = buildWebviewToolbar(getWebviewLocalizedStrings(), {
      remotesControl: "dropdown"
    });

    expect((document.getElementById("remoteControl") as HTMLElement).hidden).toBe(false);
    expect((document.getElementById("showRemoteBranchesControl") as HTMLElement).hidden).toBe(true);
    // Both controls stay in the DOM so the settings hub can swap them live.
    expect(document.getElementById("showRemoteBranchesCheckbox")).not.toBeNull();
  });

  it("shows only the quick checkbox when remotesControl is checkbox", () => {
    document.body.innerHTML = buildWebviewToolbar(getWebviewLocalizedStrings(), {
      remotesControl: "checkbox"
    });

    expect((document.getElementById("showRemoteBranchesControl") as HTMLElement).hidden).toBe(
      false
    );
    expect((document.getElementById("remoteControl") as HTMLElement).hidden).toBe(true);
  });

  it("hides the Statistics button when the engine-only tab is unavailable (F3-03)", () => {
    document.body.innerHTML = buildWebviewToolbar(getWebviewLocalizedStrings(), {
      statsTabAvailable: false
    });
    const statistics = document.getElementById("statisticsBtn") as HTMLButtonElement | null;
    expect(statistics?.hidden).toBe(true);
    expect((document.getElementById("reflogBtn") as HTMLButtonElement | null)?.hidden).toBe(false);
  });

  it("escapes localized labels before embedding them in toolbar markup", () => {
    renderToolbar({
      ...getWebviewLocalizedStrings(),
      toolbar: 'Controls <script>alert("x")</script>',
      repo: "Repo <bad>",
      branch: 'Branch "quoted"',
      branches: 'Branches "quoted"',
      authors: "Authors <bad>",
      tags: 'Tags "quoted"',
      remotes: "Remotes <bad>",
      findCommits: "Find <commits>",
      findCommitsPlaceholder: 'Find "query"',
      findPrevious: "Previous <match>",
      findNext: 'Next "match"',
      findClear: "Clear <find>",
      searchHistory: "Search <history>",
      fetch: 'Fetch "remote"',
      pull: 'Pull "branch"',
      pushAllTags: "Push All <tags>",
      showReflog: "Show <Reflog>",
      locateHead: "Locate <HEAD>",
      refresh: 'Refresh "now"'
    });

    expect(document.querySelector("script")).toBeNull();
    expect(document.getElementById("controls")?.getAttribute("aria-label")).toBe(
      'Controls <script>alert("x")</script>'
    );
    expect(document.getElementById("repoControl")?.textContent).toContain("Repo <bad>");
    expect(document.getElementById("branchControl")?.textContent).toContain('Branches "quoted"');
    expect(document.getElementById("authorControl")?.textContent).toContain("Authors <bad>");
    expect(document.getElementById("tagControl")?.textContent).toContain('Tags "quoted"');
    expect(document.getElementById("remoteControl")?.textContent).toContain("Remotes <bad>");
    expect(document.getElementById("findInput")?.getAttribute("aria-label")).toBe("Find <commits>");
    expect(document.getElementById("findInput")?.getAttribute("placeholder")).toBe('Find "query"');
    expect(document.getElementById("findPreviousBtn")?.getAttribute("aria-label")).toBe(
      "Previous <match>"
    );
    expect(document.getElementById("findNextBtn")?.getAttribute("title")).toBe('Next "match"');
    expect(document.getElementById("findClearBtn")?.getAttribute("aria-label")).toBe(
      "Clear <find>"
    );
    expect(document.getElementById("findSearchHistoryBtn")?.getAttribute("title")).toBe(
      "Search <history>"
    );
    expect(document.getElementById("fetchBtn")?.getAttribute("title")).toBe('Fetch "remote"');
    expect(document.getElementById("pullBtn")?.getAttribute("title")).toBe('Pull "branch"');
    expect(document.getElementById("pushTagsBtn")?.getAttribute("title")).toBe("Push All <tags>");
    expect(document.getElementById("reflogBtn")?.getAttribute("title")).toBe("Show <Reflog>");
    expect(document.getElementById("blinkHeadBtn")?.getAttribute("aria-label")).toBe(
      "Locate <HEAD>"
    );
    expect(document.getElementById("refreshBtn")?.getAttribute("title")).toBe('Refresh "now"');
  });
});
