// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The `checklist` dialog input: many checkboxes in one capped, scrolling
 * block, with a filter field above them, for picking several of many (the
 * multi-merge's branches). Each option is a shared `.checkRow`, so its whole
 * row toggles it (issue #41). The input's value is the ticked options'
 * values joined by newlines, which no ref name can contain.
 */

import { escapeHtml } from "./utils/html";

const VALUE_SEPARATOR = "\n";

export function renderDialogChecklist(input: DialogChecklistInput, index: number): string {
  const rows = input.options
    .map((option) => {
      const checked = option.checked ? " checked" : "";
      return (
        `<label class="checkRow dialogChecklistRow" data-filter="${escapeHtml(option.name.toLowerCase())}">` +
        `<input type="checkbox" value="${escapeHtml(option.value)}"${checked}/>` +
        `<span class="dialogChecklistName">${escapeHtml(option.name)}</span></label>`
      );
    })
    .join("");
  const placeholder = escapeHtml(input.filterPlaceholder);
  return (
    `<div class="dialogChecklist" id="dialogInput${index}" role="group" aria-label="${escapeHtml(input.name)}">` +
    `<input type="text" class="dialogChecklistFilter" placeholder="${placeholder}" aria-label="${placeholder}"/>` +
    `<div class="dialogChecklistOptions">${rows}</div></div>`
  );
}

/** The values of the ticked options, hidden by the filter or not. */
export function dialogChecklistValue(container: HTMLElement): string {
  return [
    ...container.querySelectorAll<HTMLInputElement>(
      '.dialogChecklistOptions input[type="checkbox"]'
    )
  ]
    .filter((box) => box.checked)
    .map((box) => box.value)
    .join(VALUE_SEPARATOR);
}

/** The value a checklist reports before it is rendered: its options ticked by default. */
export function dialogChecklistDefaultValue(input: DialogChecklistInput): string {
  return input.options
    .filter((option) => option.checked)
    .map((option) => option.value)
    .join(VALUE_SEPARATOR);
}

export function parseDialogChecklistValue(value: string): string[] {
  return value === "" ? [] : value.split(VALUE_SEPARATOR);
}

/**
 * Narrows the rows to those whose name holds the filter text. Enter in the
 * field filters and nothing else: the document's Enter handler would
 * otherwise confirm the dialog under the user's typing.
 */
export function bindDialogChecklistFilter(container: HTMLElement): void {
  const filter = container.querySelector<HTMLInputElement>(".dialogChecklistFilter");
  if (filter === null) return;
  filter.addEventListener("input", () => {
    const query = filter.value.trim().toLowerCase();
    for (const row of container.querySelectorAll<HTMLElement>(".dialogChecklistRow")) {
      row.hidden = query !== "" && !(row.dataset.filter ?? "").includes(query);
    }
  });
  filter.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
  });
}
