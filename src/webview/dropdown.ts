// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import { escapeHtml } from "./utils/html";
import { svgIcons } from "./utils/icons";
import { truncateMiddle, truncateRefName } from "./utils/truncate";

export interface DropdownOption {
  name: string;
  value: string;
  indentLevel?: number;
  treeBranch?: "middle" | "last";
  /** A group label, such as a bare repository's header: shown, but never selected. */
  header?: boolean;
  /** Clears every other option when selected in a multi-select dropdown (like option 0). */
  exclusive?: boolean;
}

export interface DropdownDisplayOptions {
  maxDisplayChars?: number;
  truncation?: "middle" | "ref";
}

function codePointWidth(code: number): number {
  return code > 0xffff ? 2 : 1;
}

function matchesWildcardPartAt(text: string, part: string, start: number): number {
  let pos = start;
  for (const partChar of part) {
    const code = text.codePointAt(pos);
    if (code === undefined) return -1;
    if (partChar !== "?" && code !== partChar.codePointAt(0)) return -1;
    pos += codePointWidth(code);
  }
  return pos;
}

function findPartEnd(text: string, part: string, fromIndex: number): number {
  if (!part.includes("?")) {
    const found = text.indexOf(part, fromIndex);
    return found === -1 ? -1 : found + part.length;
  }
  let start = fromIndex;
  for (let code = text.codePointAt(start); code !== undefined; code = text.codePointAt(start)) {
    const end = matchesWildcardPartAt(text, part, start);
    if (end !== -1) return end;
    start += codePointWidth(code);
  }
  return -1;
}

/**
 * Whether `name` contains `pattern` without regard to letter case, with `*`
 * matching any text (including none and `/`) and `?` matching one character.
 * Splits at `*` instead of building a `RegExp`, so repeated `*` over thousands
 * of names stays linear and regex metacharacters need no escaping.
 */
export function matchesDropdownFilter(name: string, pattern: string): boolean {
  if (pattern === "") return true;
  const lowerName = name.toLowerCase();
  let cursor = 0;
  for (const part of pattern.toLowerCase().split("*")) {
    if (part === "") continue;
    cursor = findPartEnd(lowerName, part, cursor);
    if (cursor === -1) return false;
  }
  return true;
}

export class Dropdown {
  private options: DropdownOption[] = [];
  private selectedOption: number = 0;
  private selectedOptions: Set<number> = new Set([0]);
  private dropdownVisible: boolean = false;
  /**
   * The values that were selected when a multi-select list opened. They decide
   * which rows come first until the list closes, so a click never moves a row.
   */
  private openSelection: ReadonlySet<string> | null = null;
  /** For each drawn row, the position in `options` of its entry. */
  private rowOrder: number[] = [];
  private readonly showInfo: boolean;
  private readonly multiple: boolean;
  private readonly displayOptions: DropdownDisplayOptions;
  private readonly changeCallback: ((value: string) => void) | ((values: string[]) => void);

  private readonly elem: HTMLElement;
  private readonly currentValueElem: HTMLDivElement;
  private readonly menuElem: HTMLDivElement;
  private readonly optionsElem: HTMLDivElement;
  private readonly noResultsElem: HTMLDivElement;
  private readonly filterInput: HTMLInputElement;

  constructor(
    id: string,
    showInfo: boolean,
    dropdownType: string,
    changeCallback: (value: string) => void,
    displayOptions?: DropdownDisplayOptions
  );
  constructor(
    id: string,
    showInfo: boolean,
    dropdownType: string,
    changeCallback: (values: string[]) => void,
    multiple: true,
    displayOptions?: DropdownDisplayOptions
  );
  constructor(
    id: string,
    showInfo: boolean,
    dropdownType: string,
    changeCallback: ((value: string) => void) | ((values: string[]) => void),
    multipleOrDisplayOptions: boolean | DropdownDisplayOptions = false,
    displayOptions: DropdownDisplayOptions = {}
  ) {
    this.showInfo = showInfo;
    this.multiple =
      typeof multipleOrDisplayOptions === "boolean" ? multipleOrDisplayOptions : false;
    this.displayOptions =
      typeof multipleOrDisplayOptions === "boolean" ? displayOptions : multipleOrDisplayOptions;
    this.changeCallback = changeCallback;
    const elem = document.getElementById(id);
    if (elem === null) throw new Error(`Missing dropdown element: ${id}`);
    this.elem = elem;

    const filter = document.createElement("div");
    filter.className = "dropdownFilter";
    this.filterInput = document.createElement("input");
    this.filterInput.className = "dropdownFilterInput";
    this.filterInput.placeholder = l10n.filterPlaceholder.replace("{0}", dropdownType);
    filter.appendChild(this.filterInput);
    if (this.multiple) filter.appendChild(this.createFilterToggle());
    this.menuElem = document.createElement("div");
    this.menuElem.className = "dropdownMenu";
    this.menuElem.appendChild(filter);
    this.optionsElem = document.createElement("div");
    this.optionsElem.className = "dropdownOptions";
    this.menuElem.appendChild(this.optionsElem);
    this.noResultsElem = document.createElement("div");
    this.noResultsElem.className = "dropdownNoResults";
    this.noResultsElem.innerHTML = l10n.noResultsFound;
    this.menuElem.appendChild(this.noResultsElem);
    this.currentValueElem = document.createElement("div");
    this.currentValueElem.className = "dropdownCurrentValue";
    this.elem.appendChild(this.currentValueElem);
    this.elem.appendChild(this.menuElem);

    document.addEventListener("click", (e) => this.handleDocumentClick(e), true);
    document.addEventListener("contextmenu", () => this.close(), true);
    document.addEventListener(
      "keyup",
      (e) => {
        if (e.key === "Escape") this.close();
      },
      true
    );
    this.filterInput.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      this.toggleFilteredOptions();
    });
    this.filterInput.addEventListener("keyup", () => this.filter());
  }

  private createFilterToggle() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "dropdownFilterToggle";
    button.title = l10n.toggleFiltered;
    button.setAttribute("aria-label", l10n.toggleFiltered);
    button.innerHTML = svgIcons.check;
    button.addEventListener("click", () => this.toggleFilteredOptions());
    return button;
  }

  private handleDocumentClick(e: Event) {
    if (!(e.target instanceof HTMLElement)) return;
    if (e.target === this.currentValueElem) {
      this.toggle();
      return;
    }

    if (!this.dropdownVisible) return;
    if (e.target.closest(".dropdown") !== this.elem) {
      this.close();
      return;
    }

    this.selectClickedOption(e.target);
  }

  private toggle() {
    this.dropdownVisible = !this.dropdownVisible;
    if (this.dropdownVisible) {
      this.filterInput.value = "";
      if (this.multiple) {
        this.openSelection = new Set(this.selectedValues());
        this.renderRows();
      }
      this.filter();
    }
    this.elem.classList.toggle("dropdownOpen");
    if (!this.dropdownVisible) {
      this.openSelection = null;
      return;
    }
    // The browser keeps the scroll position of a hidden list, which would hide the selected
    // entries at the top. It can only be set once the list is shown.
    if (this.multiple) this.optionsElem.scrollTop = 0;
    this.filterInput.focus();
  }

  private selectClickedOption(target: HTMLElement) {
    const option = target.closest<HTMLElement>(".dropdownOption");
    if (option?.parentNode !== this.optionsElem || option.dataset.id === undefined) {
      return;
    }

    const selectedOption = Number.parseInt(option.dataset.id, 10);
    if (this.multiple) {
      if (this.toggleSelectedOption(selectedOption)) {
        this.render();
        this.emitMultiValue();
      }
      return;
    }

    this.close();
    if (this.selectedOption === selectedOption) return;
    this.selectedOption = selectedOption;
    this.render();
    (this.changeCallback as (value: string) => void)(this.options[this.selectedOption].value);
  }

  public setOptions(options: DropdownOption[], selected: string | readonly string[] | null) {
    this.options = options;
    if (this.multiple) {
      this.setSelectedOptions(this.normalizeMultiSelectedValues(selected));
      if (options.length <= 1) this.close();
      this.render();
      return;
    }

    let selectedOption = 0;
    for (let i = 0; i < options.length; i++) {
      if (options[i].value === selected) {
        selectedOption = i;
      }
    }
    this.selectedOption = selectedOption;
    if (options.length <= 1) this.close();
    this.render();
  }

  public refresh() {
    if (this.options.length > 0) this.render();
  }

  public isOpen() {
    return this.dropdownVisible;
  }

  public isSelected(value: string) {
    const optionIndex = this.findOptionIndex(value);
    if (optionIndex < 0) return false;
    return this.multiple
      ? this.selectedOptions.has(optionIndex)
      : this.selectedOption === optionIndex;
  }

  public isShowAllSelected() {
    return this.multiple ? this.selectedOptions.has(0) : this.selectedOption === 0;
  }

  public selectOption(value: string) {
    const optionIndex = this.findOptionIndex(value);
    if (optionIndex < 0) return;

    if (this.multiple) {
      if (this.isExclusiveOption(optionIndex)) {
        this.selectedOptions = new Set([optionIndex]);
      } else {
        this.clearExclusiveOptions();
        this.selectedOptions.add(optionIndex);
      }
      this.render();
      this.emitMultiValue();
      return;
    }

    if (this.selectedOption === optionIndex) return;
    this.selectedOption = optionIndex;
    this.render();
    (this.changeCallback as (value: string) => void)(this.options[this.selectedOption].value);
  }

  public unselectOption(value: string) {
    const optionIndex = this.findOptionIndex(value);
    if (optionIndex < 0) return;

    if (this.multiple) {
      this.selectedOptions.delete(optionIndex);
      if (this.selectedOptions.size === 0) this.selectedOptions.add(0);
      this.render();
      this.emitMultiValue();
      return;
    }

    if (this.selectedOption === optionIndex) this.selectOption(this.options[0]?.value ?? "");
  }

  private findOptionIndex(value: string) {
    return this.options.findIndex((option) => option.value === value);
  }

  private normalizeMultiSelectedValues(selected: string | readonly string[] | null) {
    if (Array.isArray(selected)) return selected;
    if (selected === null) return [];
    return [selected];
  }

  private isExclusiveOption(index: number) {
    return index === 0 || this.options[index]?.exclusive === true;
  }

  private clearExclusiveOptions() {
    for (const selectedIndex of this.selectedOptions) {
      if (this.isExclusiveOption(selectedIndex)) {
        this.selectedOptions.delete(selectedIndex);
      }
    }
  }

  private setSelectedOptions(selectedValues: readonly string[]) {
    const selected = new Set<number>();
    if (selectedValues.length === 0) {
      selected.add(0);
      this.selectedOptions = selected;
      return;
    }
    const exclusiveIndex = this.options.findIndex(
      (option, index) => this.isExclusiveOption(index) && selectedValues.includes(option.value)
    );
    if (exclusiveIndex >= 0) {
      selected.add(exclusiveIndex);
      this.selectedOptions = selected;
      return;
    }
    for (let i = 0; i < this.options.length; i++) {
      if (selectedValues.includes(this.options[i].value)) selected.add(i);
    }
    if (selected.size === 0) selected.add(0);
    this.selectedOptions = selected;
  }

  private toggleSelectedOption(optionIndex: number) {
    const before = this.selectedValueKey();
    if (this.isExclusiveOption(optionIndex)) {
      this.selectedOptions = new Set([optionIndex]);
    } else if (this.selectedOptions.has(optionIndex)) {
      this.selectedOptions.delete(optionIndex);
      if (this.selectedOptions.size === 0) this.selectedOptions.add(0);
    } else {
      this.clearExclusiveOptions();
      this.selectedOptions.add(optionIndex);
    }
    return before !== this.selectedValueKey();
  }

  private selectedValueKey() {
    return this.selectedValues().join("\0");
  }

  private selectedValues() {
    if (!this.multiple) return [this.options[this.selectedOption]?.value ?? ""];
    return [...this.selectedOptions]
      .toSorted((left, right) => left - right)
      .map((index) => this.options[index]?.value ?? "")
      .filter((value) => value !== undefined);
  }

  private selectedNames() {
    if (!this.multiple) return this.options[this.selectedOption]?.name ?? "";
    return [...this.selectedOptions]
      .toSorted((left, right) => left - right)
      .map((index) => this.options[index]?.name ?? "")
      .filter((name) => name !== "")
      .join(", ");
  }

  private selectedDisplayNames() {
    if (!this.multiple)
      return this.formatDisplayName(this.options[this.selectedOption]?.name ?? "");
    return [...this.selectedOptions]
      .toSorted((left, right) => left - right)
      .map((index) => this.formatDisplayName(this.options[index]?.name ?? ""))
      .filter((name) => name !== "")
      .join(", ");
  }

  private emitMultiValue() {
    (this.changeCallback as (values: string[]) => void)(this.selectedValues());
  }

  private render() {
    this.elem.classList.add("loaded");
    const selectedNames = this.selectedNames();
    const selectedDisplayNames = this.selectedDisplayNames();
    this.currentValueElem.innerHTML = escapeHtml(selectedDisplayNames);
    this.updateCurrentValueTitle(selectedNames, selectedDisplayNames);
    this.renderRows();
    this.filterInput.style.display = "none";
    this.noResultsElem.style.display = "none";
    if (this.dropdownVisible) this.filter();
  }

  private renderRows() {
    this.optionsElem.className = this.showInfo ? "dropdownOptions showInfo" : "dropdownOptions";
    this.rowOrder = this.computeRowOrder();
    this.optionsElem.innerHTML = this.rowOrder
      .map((index) => this.renderOption(this.options[index], index))
      .join("");
  }

  /**
   * While a multi-select list is open: the entries that clear all others, then
   * the ones selected at opening, then the rest, each part in its own order.
   */
  private computeRowOrder() {
    const natural = this.options.map((_, index) => index);
    const opened = this.openSelection;
    if (opened === null) return natural;
    const exclusive: number[] = [];
    const selected: number[] = [];
    const rest: number[] = [];
    for (const index of natural) {
      const option = this.options[index];
      if (option.header !== true && this.isExclusiveOption(index)) exclusive.push(index);
      else if (option.header !== true && opened.has(option.value)) selected.push(index);
      else rest.push(index);
    }
    return [...exclusive, ...selected, ...rest];
  }

  private updateCurrentValueTitle(selectedNames: string, selectedDisplayNames: string) {
    if (this.showInfo) {
      this.currentValueElem.title = this.selectedValues().join(", ");
      return;
    }

    if (selectedDisplayNames === selectedNames) {
      this.currentValueElem.removeAttribute("title");
      return;
    }

    this.currentValueElem.title = selectedNames;
  }

  private renderOption(option: DropdownOption, index: number) {
    if (option.header === true) return this.renderHeader(option);
    const isSelected = this.isOptionIndexSelected(index);
    const className = isSelected ? "dropdownOption selected" : "dropdownOption";
    const indentLevel = Math.max(0, Math.floor(option.indentLevel ?? 0));
    const indent = ` style="--dropdown-option-indent: ${indentLevel * 16}px"`;
    const treeBranch =
      option.treeBranch === undefined ? "" : ` data-tree-branch="${option.treeBranch}"`;
    const displayName = this.formatDisplayName(option.name);
    const titleValue = this.optionTitle(option, displayName);
    const title = titleValue === null ? "" : ` title="${escapeHtml(titleValue)}"`;
    return `<div class="${className}" data-id="${index}" data-indent-level="${indentLevel}"${treeBranch}${indent}${title}>${this.renderOptionTree(
      option.treeBranch
    )}${this.renderOptionCheck(isSelected)}<span class="dropdownOptionLabel">${escapeHtml(
      displayName
    )}</span>${this.renderOptionInfo(option.value)}</div>`;
  }

  /** A header has no `data-id`, so a click on it selects nothing and leaves the menu open. */
  private renderHeader(option: DropdownOption) {
    const displayName = this.formatDisplayName(option.name);
    return `<div class="dropdownOption dropdownOptionHeader" aria-disabled="true"><span class="dropdownOptionLabel">${escapeHtml(
      displayName
    )}</span></div>`;
  }

  private renderOptionTree(treeBranch: DropdownOption["treeBranch"]) {
    if (treeBranch === undefined) return "";
    return `<span class="dropdownOptionTree" aria-hidden="true"></span>`;
  }

  private optionTitle(option: DropdownOption, displayName: string) {
    if (this.showInfo) return option.value;
    return displayName === option.name ? null : option.name;
  }

  private formatDisplayName(name: string) {
    const maxChars = this.displayOptions.maxDisplayChars;
    if (maxChars === undefined) return name;
    if (this.displayOptions.truncation === "ref") return truncateRefName(name, maxChars);
    return truncateMiddle(name, maxChars);
  }

  private isOptionIndexSelected(index: number) {
    if (this.multiple) return this.selectedOptions.has(index);
    return this.selectedOption === index;
  }

  private renderOptionCheck(isSelected: boolean) {
    if (!this.multiple) return "";
    const check = isSelected ? "&#10003;" : "";
    return `<span class="dropdownOptionCheck">${check}</span>`;
  }

  private renderOptionInfo(value: string) {
    if (!this.showInfo) return "";
    const escapedValue = escapeHtml(value);
    return `<div class="dropdownOptionInfo" title="${escapedValue}">${svgIcons.info}</div>`;
  }

  private filter() {
    let matches = false;
    // Row `row` shows the entry `rowOrder[row]`, which is not `row` once selected entries lead.
    for (let row = 0; row < this.rowOrder.length; row++) {
      const match = this.optionMatchesFilter(this.rowOrder[row]);
      (this.optionsElem.children[row] as HTMLElement).style.display = match ? "block" : "none";
      if (match) matches = true;
    }
    this.filterInput.style.display = "block";
    this.noResultsElem.style.display = matches ? "none" : "block";
  }

  private optionMatchesFilter(index: number) {
    return matchesDropdownFilter(this.options[index].name, this.filterInput.value);
  }

  private toggleFilteredOptions() {
    if (!this.multiple) return;
    const indexes: number[] = [];
    for (let i = 1; i < this.options.length; i++) {
      if (this.isExclusiveOption(i) || this.options[i]?.header === true) continue;
      if (this.optionMatchesFilter(i)) indexes.push(i);
    }
    if (indexes.length === 0) return;

    this.clearExclusiveOptions();
    for (const index of indexes) {
      if (!this.selectedOptions.delete(index)) this.selectedOptions.add(index);
    }
    if (this.selectedOptions.size === 0) this.selectedOptions.add(0);
    this.render();
    this.emitMultiValue();
  }

  public close() {
    this.elem.classList.remove("dropdownOpen");
    this.dropdownVisible = false;
    this.openSelection = null;
  }
}
