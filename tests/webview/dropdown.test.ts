// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it } from "vitest";
import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import { Dropdown, matchesDropdownFilter } from "@/webview/dropdown";
import { buildRepoOptions } from "@/webview/repoOptions";
import { getRepoDisplayName } from "@/webview/utils/repoName";

describe("Dropdown", () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<div id="repoSelect" class="dropdown"></div><div id="outside"></div>';
    (global as unknown as { l10n: ReturnType<typeof getWebviewLocalizedStrings> }).l10n =
      getWebviewLocalizedStrings();
  });

  it("renders submodules as child entries under their parent repo", () => {
    const repoPaths = [
      "/workspace/main",
      "/workspace/main/modules/child",
      "/workspace/main/modules/tools",
      "/workspace/other-repo"
    ];
    const parentName = getRepoDisplayName("/workspace/main", { columnWidths: null });
    const childName = getRepoDisplayName("/workspace/main/modules/child", { columnWidths: null });
    const toolsName = getRepoDisplayName("/workspace/main/modules/tools", { columnWidths: null });

    expect(parentName).toBe("main");
    expect(childName).toBe("child");
    const built = buildRepoOptions(
      Object.fromEntries(repoPaths.map((repoPath) => [repoPath, { columnWidths: null }])),
      undefined,
      {
        detached: "detached",
        outsideWorkspace: "outside workspace",
        bareRepository: "bare repository"
      }
    );
    expect(built.map((option) => [option.value, option.indentLevel, option.treeBranch])).toEqual([
      [repoPaths[0], 0, undefined],
      [repoPaths[1], 1, "middle"],
      [repoPaths[2], 1, "last"],
      [repoPaths[3], 0, undefined]
    ]);

    const dropdown = new Dropdown("repoSelect", false, "repo", () => {});
    dropdown.setOptions(
      [
        { name: parentName, value: repoPaths[0], indentLevel: 0 },
        { name: childName, value: repoPaths[1], indentLevel: 1, treeBranch: "middle" },
        { name: toolsName, value: repoPaths[2], indentLevel: 1, treeBranch: "last" },
        { name: "other-repo", value: repoPaths[3], indentLevel: 0 }
      ],
      repoPaths[0]
    );
    const childOption = document.querySelectorAll<HTMLElement>(".dropdownOption")[1];
    const toolsOption = document.querySelectorAll<HTMLElement>(".dropdownOption")[2];
    expect(childOption.dataset.indentLevel).toBe("1");
    expect(childOption.dataset.treeBranch).toBe("middle");
    expect(childOption.style.getPropertyValue("--dropdown-option-indent")).toBe("16px");
    expect(childOption.querySelector(".dropdownOptionTree")).not.toBeNull();
    expect(childOption.querySelector(".dropdownOptionLabel")?.textContent).toBe("child");
    expect(toolsOption.dataset.treeBranch).toBe("last");
  });

  it("renders a header as an unselectable label that a click leaves alone", () => {
    const changed: string[] = [];
    const dropdown = new Dropdown("repoSelect", false, "repo", (value) => changed.push(value));
    dropdown.setOptions(
      [
        { name: "store.git · bare repository", value: "/store.git", header: true },
        { name: "one (one-b)", value: "/ws/one", indentLevel: 1, treeBranch: "last" },
        { name: "two", value: "/ws/two" }
      ],
      "/ws/one"
    );
    const currentValue = document.querySelector<HTMLElement>(".dropdownCurrentValue");
    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const header = document.querySelectorAll<HTMLElement>(".dropdownOption")[0];
    expect(header.classList.contains("dropdownOptionHeader")).toBe(true);
    expect(header.dataset.id).toBeUndefined();
    expect(header.textContent).toBe("store.git · bare repository");
    header.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(changed).toEqual([]);
    expect(document.querySelector(".dropdown")?.classList.contains("dropdownOpen")).toBe(true);
    expect(document.querySelectorAll<HTMLElement>(".dropdownOption.selected")[0]?.dataset.id).toBe(
      "1"
    );
  });

  it("shows full-value tooltips on info dropdowns", () => {
    const dropdown = new Dropdown("repoSelect", true, "repo", () => {});

    dropdown.setOptions(
      [
        { name: "alpha", value: "/workspace/alpha" },
        { name: "beta", value: "/workspace/beta" }
      ],
      "/workspace/alpha"
    );

    expect(document.querySelector<HTMLElement>(".dropdownCurrentValue")?.title).toBe(
      "/workspace/alpha"
    );
    const options = document.querySelectorAll<HTMLElement>(".dropdownOption");
    expect(options[0]?.getAttribute("title")).toBe("/workspace/alpha");
    expect(options[1]?.getAttribute("title")).toBe("/workspace/beta");
  });

  it("does not write inline widths from menu content", () => {
    const dropdown = new Dropdown("repoSelect", false, "branch", () => {});

    dropdown.setOptions(
      [
        { name: "main", value: "main" },
        { name: "feature/very-long-branch-name", value: "feature/very-long-branch-name" }
      ],
      "main"
    );

    expect(document.querySelector<HTMLElement>(".dropdownCurrentValue")?.style.width).toBe("");
    expect(document.querySelector<HTMLElement>(".dropdownMenu")?.style.cssText).toBe("");
  });

  it("truncates ref display names while keeping full names selectable and filterable", () => {
    const selectedValues: string[][] = [];
    const dropdown = new Dropdown(
      "repoSelect",
      false,
      "branches",
      (values) => {
        selectedValues.push(values);
      },
      true,
      { maxDisplayChars: 40, truncation: "ref" }
    );

    const checkout = "origin/dependabot/github_actions/actions/checkout-7";
    const setupNode = "origin/dependabot/github_actions/actions/setup-node-6";
    dropdown.setOptions(
      [
        { name: "Show All", value: "" },
        { name: checkout, value: checkout },
        { name: setupNode, value: setupNode }
      ],
      null
    );

    const currentValue = document.querySelector<HTMLElement>(".dropdownCurrentValue");
    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const options = document.querySelectorAll<HTMLElement>(".dropdownOption");
    expect(options[1]?.textContent).toContain("origin/\u2026/actions/checkout-7");
    expect(options[2]?.textContent).toContain("origin/\u2026/actions/setup-node-6");
    expect(options[1]?.getAttribute("title")).toBe(checkout);
    expect(options[2]?.getAttribute("title")).toBe(setupNode);

    const filterInput = document.querySelector<HTMLInputElement>(".dropdownFilterInput");
    if (filterInput === null) throw new Error("Missing dropdown filter input");
    filterInput.value = "setup-node";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));

    expect(options[1]?.style.display).toBe("none");
    expect(options[2]?.style.display).toBe("block");

    options[2]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(selectedValues.at(-1)).toEqual([setupNode]);
    expect(currentValue?.textContent).toBe("origin/\u2026/actions/setup-node-6");
    expect(currentValue?.title).toBe(setupNode);
  });

  it("middle-truncates multi-select summaries independently", () => {
    const dropdown = new Dropdown("repoSelect", false, "authors", () => {}, true, {
      maxDisplayChars: 18,
      truncation: "middle"
    });

    dropdown.setOptions(
      [
        { name: "Show All", value: "" },
        { name: "averyverylongauthor@example.test", value: "averyverylongauthor@example.test" },
        { name: "anotherverylongauthor@example.test", value: "anotherverylongauthor@example.test" }
      ],
      ["averyverylongauthor@example.test", "anotherverylongauthor@example.test"]
    );

    const currentValue = document.querySelector<HTMLElement>(".dropdownCurrentValue");
    expect(currentValue?.textContent).toBe("averyvery\u2026ple.test, anotherve\u2026ple.test");
    expect(currentValue?.title).toBe(
      "averyverylongauthor@example.test, anotherverylongauthor@example.test"
    );
  });

  it("opens, filters, selects an option, and closes on outside clicks", () => {
    const selectedValues: string[] = [];
    const dropdown = new Dropdown("repoSelect", true, "repo", (value) => {
      selectedValues.push(value);
    });

    dropdown.setOptions(
      [
        { name: "Alpha", value: "/alpha" },
        { name: "Beta", value: "/beta" }
      ],
      "/alpha"
    );

    const root = document.getElementById("repoSelect");
    const currentValue = document.querySelector<HTMLElement>(".dropdownCurrentValue");
    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(root?.classList.contains("dropdownOpen")).toBe(true);

    const filterInput = document.querySelector<HTMLInputElement>(".dropdownFilterInput");
    if (filterInput === null) throw new Error("Missing dropdown filter input");
    filterInput.value = "bet";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));

    const options = document.querySelectorAll<HTMLElement>(".dropdownOption");
    expect(options[0].style.display).toBe("none");
    expect(options[1].style.display).toBe("block");

    options[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(selectedValues).toEqual(["/beta"]);
    expect(currentValue?.textContent).toBe("Beta");
    expect(root?.classList.contains("dropdownOpen")).toBe(false);

    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.getElementById("outside")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(root?.classList.contains("dropdownOpen")).toBe(false);
  });

  it("shows no-results state and closes on keyboard, context menu, and single-option reset", () => {
    const dropdown = new Dropdown("repoSelect", false, "branch", () => {});
    dropdown.setOptions(
      [
        { name: "main", value: "main" },
        { name: "release", value: "release" }
      ],
      "main"
    );

    const root = document.getElementById("repoSelect");
    const currentValue = document.querySelector<HTMLElement>(".dropdownCurrentValue");
    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const filterInput = document.querySelector<HTMLInputElement>(".dropdownFilterInput");
    if (filterInput === null) throw new Error("Missing dropdown filter input");
    filterInput.value = "missing";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));

    expect(document.querySelector<HTMLElement>(".dropdownNoResults")?.style.display).toBe("block");

    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
    expect(root?.classList.contains("dropdownOpen")).toBe(false);

    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(root?.classList.contains("dropdownOpen")).toBe(false);

    dropdown.setOptions([{ name: "main", value: "main" }], "main");
    dropdown.refresh();

    expect(root?.classList.contains("dropdownOpen")).toBe(false);
    expect(currentValue?.textContent).toBe("main");
  });

  it("keeps multi-select dropdowns open and emits selected values", () => {
    const selectedValues: string[][] = [];
    const dropdown = new Dropdown(
      "repoSelect",
      false,
      "branches",
      (values) => {
        selectedValues.push(values);
      },
      true
    );

    dropdown.setOptions(
      [
        { name: "Show All", value: "" },
        { name: "HEAD", value: "HEAD" },
        { name: "feature/menu", value: "feature/menu" }
      ],
      null
    );

    const root = document.getElementById("repoSelect");
    const currentValue = document.querySelector<HTMLElement>(".dropdownCurrentValue");
    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    document
      .querySelectorAll<HTMLElement>(".dropdownOption")[1]
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document
      .querySelectorAll<HTMLElement>(".dropdownOption")[2]
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(root?.classList.contains("dropdownOpen")).toBe(true);
    expect(selectedValues).toEqual([["HEAD"], ["HEAD", "feature/menu"]]);
    expect(currentValue?.textContent).toContain("HEAD");
    expect(currentValue?.textContent).toContain("feature/menu");

    dropdown.unselectOption("HEAD");
    expect(selectedValues.at(-1)).toEqual(["feature/menu"]);

    dropdown.selectOption("");
    expect(selectedValues.at(-1)).toEqual([""]);
    expect(dropdown.isShowAllSelected()).toBe(true);
  });

  it("flips each filtered multi-select row from Enter and the filter button", () => {
    const selectedValues: string[][] = [];
    const dropdown = new Dropdown(
      "repoSelect",
      false,
      "branches",
      (values) => {
        selectedValues.push(values);
      },
      true
    );
    dropdown.setOptions(
      [
        { name: "Show All", value: "" },
        { name: "main", value: "main" },
        { name: "feature/menu", value: "feature/menu" },
        { name: "feature/filter", value: "feature/filter" }
      ],
      ["main", "feature/menu"]
    );

    document
      .querySelector<HTMLElement>(".dropdownCurrentValue")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const filterInput = document.querySelector<HTMLInputElement>(".dropdownFilterInput");
    const toggle = document.querySelector<HTMLButtonElement>(".dropdownFilterToggle");
    if (filterInput === null || toggle === null) throw new Error("Missing filter controls");
    expect(toggle.getAttribute("aria-label")).toBe("Invert selection");
    expect(toggle.querySelector("svg")).not.toBeNull();
    expect(toggle.textContent).toBe("");

    filterInput.value = "feature";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    filterInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(selectedValues.at(-1)).toEqual(["main", "feature/filter"]);

    toggle.click();
    expect(selectedValues.at(-1)).toEqual(["main", "feature/menu"]);

    filterInput.value = "";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    dropdown.selectOption("feature/filter");
    filterInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(selectedValues.at(-1)).toEqual([""]);
    expect(dropdown.isShowAllSelected()).toBe(true);
  });

  it("keeps exclusive multi-select options mutually exclusive with regular options and filter inversion", () => {
    const selectedValues: string[][] = [];
    const dropdown = new Dropdown(
      "repoSelect",
      false,
      "remotes",
      (values) => {
        selectedValues.push(values);
      },
      true
    );
    dropdown.setOptions(
      [
        { name: "Show All", value: "", exclusive: true },
        { name: "None (local only)", value: "none", exclusive: true },
        { name: "origin", value: "remote:origin" },
        { name: "upstream", value: "remote:upstream" }
      ],
      ["none"]
    );

    const currentValue = document.querySelector<HTMLElement>(".dropdownCurrentValue");
    expect(currentValue?.textContent).toBe("None (local only)");

    currentValue?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // Selecting a regular option clears the exclusive None option.
    document
      .querySelectorAll<HTMLElement>(".dropdownOption")[2]
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(selectedValues.at(-1)).toEqual(["remote:origin"]);
    expect(currentValue?.textContent).toBe("origin");

    // Selecting None clears every regular option.
    document
      .querySelectorAll<HTMLElement>(".dropdownOption")[1]
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(selectedValues.at(-1)).toEqual(["none"]);
    expect(currentValue?.textContent).toBe("None (local only)");

    // Filter-invert toggles only regular options and skips exclusive rows.
    const toggle = document.querySelector<HTMLButtonElement>(".dropdownFilterToggle");
    toggle?.click();
    expect(selectedValues.at(-1)).toEqual(["remote:origin", "remote:upstream"]);

    // Programmatic selectOption respects exclusive options too.
    dropdown.selectOption("none");
    expect(selectedValues.at(-1)).toEqual(["none"]);
    dropdown.selectOption("remote:upstream");
    expect(selectedValues.at(-1)).toEqual(["remote:upstream"]);
  });

  describe("selected entries first", () => {
    const names = ["Show All", "a", "b", "c", "d", "e"];
    const make = (selected: string[], changed: string[][] = []) => {
      const dropdown = new Dropdown(
        "repoSelect",
        false,
        "branches",
        (values) => {
          changed.push(values);
        },
        true
      );
      dropdown.setOptions(
        names.map((name, i) => ({ name, value: i === 0 ? "" : name })),
        selected
      );
      return dropdown;
    };
    const open = () =>
      document
        .querySelector<HTMLElement>(".dropdownCurrentValue")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const rows = () => [...document.querySelectorAll<HTMLElement>(".dropdownOption")];
    const labels = () =>
      rows().map((row) => row.querySelector(".dropdownOptionLabel")?.textContent ?? "");
    const ids = () => rows().map((row) => row.dataset.id);

    it("opens with Show All, the selected entries, then the rest", () => {
      make(["b", "d"]);
      open();
      expect(labels()).toEqual(["Show All", "b", "d", "a", "c", "e"]);
      expect(ids()).toEqual(["0", "2", "4", "1", "3", "5"]);
    });

    it("moves no row on a click, and reorders on the next opening", () => {
      const changed: string[][] = [];
      make(["b", "d"], changed);
      open();
      rows()[3].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(changed.at(-1)).toEqual(["a", "b", "d"]);
      expect(labels()).toEqual(["Show All", "b", "d", "a", "c", "e"]);
      expect(rows()[3].classList.contains("selected")).toBe(true);
      document.getElementById("outside")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      open();
      expect(labels()).toEqual(["Show All", "a", "b", "d", "c", "e"]);
    });

    it("opens at the top again after the list was scrolled", () => {
      make(["b", "d"]);
      open();
      const list = document.querySelector<HTMLElement>(".dropdownOptions");
      if (list === null) throw new Error("Missing option list");
      list.scrollTop = 400;
      open();
      open();
      expect(list.scrollTop).toBe(0);
    });

    it("does not scroll on a click while the list is open", () => {
      make(["b", "d"]);
      open();
      const list = document.querySelector<HTMLElement>(".dropdownOptions");
      if (list === null) throw new Error("Missing option list");
      list.scrollTop = 400;
      rows()[3].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(list.scrollTop).toBe(400);
    });

    it("keeps today's order when Show All is selected", () => {
      make([]);
      open();
      expect(labels()).toEqual(names);
    });

    it("keeps the first rows when options arrive while the list is open", () => {
      const dropdown = make(["b", "d"]);
      open();
      dropdown.setOptions(
        [...names, "f"].map((name, i) => ({ name, value: i === 0 ? "" : name })),
        ["b", "d", "f"]
      );
      expect(labels()).toEqual(["Show All", "b", "d", "a", "c", "e", "f"]);
    });

    it("filters by entry, not by row, and keeps Enter on the visible entries", () => {
      const changed: string[][] = [];
      make(["b", "d"], changed);
      open();
      const input = document.querySelector<HTMLInputElement>(".dropdownFilterInput");
      if (input === null) throw new Error("Missing filter input");
      input.value = "d";
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
      const visible = () =>
        rows()
          .filter((r) => r.style.display !== "none")
          .map((r) => r.dataset.id);
      expect(visible()).toEqual(["4"]);
      input.value = "c";
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
      expect(visible()).toEqual(["3"]);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(changed.at(-1)).toEqual(["b", "c", "d"]);
    });

    it("puts None beside Show All", () => {
      const dropdown = new Dropdown("repoSelect", false, "remotes", () => {}, true);
      dropdown.setOptions(
        [
          { name: "Show All", value: "", exclusive: true },
          { name: "None", value: "none", exclusive: true },
          { name: "origin", value: "remote:origin" },
          { name: "fork", value: "remote:fork" }
        ],
        ["remote:fork"]
      );
      open();
      expect(labels()).toEqual(["Show All", "None", "fork", "origin"]);
    });

    it("does not reorder a single-select list", () => {
      const dropdown = new Dropdown("repoSelect", false, "repo", () => {});
      dropdown.setOptions(
        names.map((name) => ({ name, value: name })),
        "d"
      );
      open();
      expect(labels()).toEqual(names);
    });
  });

  it("matches * and ? wildcards case-insensitively without building a RegExp", () => {
    const branches = [
      "Show All",
      "HEAD",
      "main",
      "users/kim/login",
      "users/kim/billing",
      "users/kim/",
      "users/kim",
      "origin/users/kim/login",
      "upstream/users/kim/deep/path",
      "users/kimberly/login",
      "users/lee/kim"
    ];
    expect(branches.filter((name) => matchesDropdownFilter(name, "users/kim/*"))).toEqual(
      branches.filter((name) => matchesDropdownFilter(name, "users/kim/"))
    );
    expect(branches.filter((name) => matchesDropdownFilter(name, "USERS/KIM/*"))).toEqual([
      "users/kim/login",
      "users/kim/billing",
      "users/kim/",
      "origin/users/kim/login",
      "upstream/users/kim/deep/path"
    ]);

    expect(matchesDropdownFilter("feature/kim/login", "feature/*login")).toBe(true);
    expect(matchesDropdownFilter("feature/login", "feature/*login")).toBe(true);
    expect(matchesDropdownFilter("origin/feature/kim/deep/login-flow", "feature/*login")).toBe(
      true
    );
    expect(matchesDropdownFilter("feature/kim/logout", "feature/*login")).toBe(false);
    expect(matchesDropdownFilter("login/feature/kim", "feature/*login")).toBe(false);

    expect(matchesDropdownFilter("v1.2", "v1.?")).toBe(true);
    expect(matchesDropdownFilter("v1.20", "v1.?")).toBe(true);
    expect(matchesDropdownFilter("v1.", "v1.?")).toBe(false);
    expect(matchesDropdownFilter("v1", "v1.?")).toBe(false);

    expect(matchesDropdownFilter("main", "*")).toBe(true);
    expect(matchesDropdownFilter("", "*")).toBe(true);
    expect(matchesDropdownFilter("main", "***")).toBe(true);
    expect(matchesDropdownFilter("main", "")).toBe(true);
    expect(matchesDropdownFilter("", "")).toBe(true);
    expect(matchesDropdownFilter("", "?")).toBe(false);

    // Author names with literal wildcard characters and regex metacharacters still match.
    expect(matchesDropdownFilter("Kim * (Bot) <kim@example.test>", "Kim * (Bot)")).toBe(true);
    expect(matchesDropdownFilter("Who? <who@example.test>", "Who?")).toBe(true);
    expect(matchesDropdownFilter("fix(ui+css): [a-z] $1^", "fix(*+*): [a-z] $?^")).toBe(true);
    expect(matchesDropdownFilter("fix(ui+css): b $1^", "fix(*+*): [a-z] $?^")).toBe(false);

    // Single `?` matches one full Unicode code point, including astral characters.
    expect(matchesDropdownFilter("feat/🚀-menu", "feat/?-menu")).toBe(true);
    expect(matchesDropdownFilter("feat/🚀-menu", "feat/??-menu")).toBe(false);
    expect(matchesDropdownFilter("🚀-v1.2", "v1.?")).toBe(true);

    // Repeated `*` across long inputs and 5,000 names finishes linearly without backtracking.
    expect(matchesDropdownFilter("a".repeat(80), "*a*a*a*a*a*a*a*a*z")).toBe(false);
    const largeList = Array.from({ length: 5000 }, (_, i) => `origin/users/dev-${i}/topic`);
    expect(largeList.filter((name) => matchesDropdownFilter(name, "users/*-4999/*topic*"))).toEqual(
      ["origin/users/dev-4999/topic"]
    );
  });

  it("filters rows and flips only visible wildcard matches on Enter and the filter button", () => {
    const selectedValues: string[][] = [];
    const dropdown = new Dropdown(
      "repoSelect",
      false,
      "branches",
      (values) => {
        selectedValues.push(values);
      },
      true
    );
    dropdown.setOptions(
      [
        { name: "Show All", value: "" },
        { name: "main", value: "main" },
        { name: "users/kim/login", value: "users/kim/login" },
        { name: "users/kim/billing", value: "users/kim/billing" },
        { name: "origin/users/kim/login", value: "origin/users/kim/login" },
        { name: "users/lee/login", value: "users/lee/login" },
        { name: "v1.", value: "v1." },
        { name: "v1.2", value: "v1.2" },
        { name: "v1.20", value: "v1.20" }
      ],
      ["main", "users/kim/login"]
    );

    document
      .querySelector<HTMLElement>(".dropdownCurrentValue")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const filterInput = document.querySelector<HTMLInputElement>(".dropdownFilterInput");
    const toggle = document.querySelector<HTMLButtonElement>(".dropdownFilterToggle");
    if (filterInput === null || toggle === null) throw new Error("Missing filter controls");

    const visibleNames = () =>
      [...document.querySelectorAll<HTMLElement>(".dropdownOption")]
        .filter((elem) => elem.style.display !== "none")
        .map((elem) => elem.querySelector(".dropdownOptionLabel")?.textContent ?? "");

    filterInput.value = "users/kim/";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    const slashVisible = visibleNames();

    filterInput.value = "users/kim/*";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    expect(visibleNames()).toEqual(slashVisible);
    expect(slashVisible).toEqual([
      "users/kim/login",
      "users/kim/billing",
      "origin/users/kim/login"
    ]);

    // Enter flips the three visible wildcard matches and leaves `main` untouched.
    filterInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(selectedValues.at(-1)).toEqual(["main", "users/kim/billing", "origin/users/kim/login"]);

    // `v1.?` shows `v1.2` and `v1.20` (not `v1.`), and the toggle button flips only those two.
    filterInput.value = "v1.?";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    expect(visibleNames()).toEqual(["v1.2", "v1.20"]);
    toggle.click();
    expect(selectedValues.at(-1)).toEqual([
      "main",
      "users/kim/billing",
      "origin/users/kim/login",
      "v1.2",
      "v1.20"
    ]);

    // `*` alone and an empty field both show every row.
    filterInput.value = "*";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    expect(visibleNames()).toHaveLength(9);
    expect(document.querySelector<HTMLElement>(".dropdownNoResults")?.style.display).toBe("none");

    filterInput.value = "";
    filterInput.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    expect(visibleNames()).toHaveLength(9);
  });
});
