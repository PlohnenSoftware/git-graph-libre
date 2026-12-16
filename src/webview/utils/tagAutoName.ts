// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Maximum number of successive increments attempted to skip existing tag names
 * before giving up and leaving the Add Tag name field empty.
 */
export const MAX_TAG_INCREMENT_ATTEMPTS = 1000;

const ASCII_ZERO = 48;
const ASCII_NINE = 57;

function isAsciiDigit(code: number | undefined): boolean {
  return code !== undefined && code >= ASCII_ZERO && code <= ASCII_NINE;
}

/**
 * Increments a non-empty string of ASCII digits by 1 while preserving any
 * leading-zero width (for example, `"01"` -> `"02"`, `"09"` -> `"10"`,
 * `"009"` -> `"010"`). Uses decimal digit arithmetic so arbitrarily long
 * numeric suffixes never lose precision.
 */
function incrementDecimalDigits(digits: string): string {
  const chars = [...digits];
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    const code = chars[i].codePointAt(0) ?? ASCII_NINE;
    if (code < ASCII_NINE) {
      chars[i] = String.fromCodePoint(code + 1);
      return chars.join("");
    }
    chars[i] = "0";
  }
  return `1${chars.join("")}`;
}

/**
 * Suggests the next tag name by incrementing the trailing ASCII integer of
 * `baseTag` (for example, `3.0.3` -> `3.0.4`, `v1.12.2` -> `v1.12.3`,
 * `1.2.3.rc-1` -> `1.2.3.rc-2`, `v1.12.0-pre.9` -> `v1.12.0-pre.10`).
 *
 * Returns `""` when `baseTag` has no trailing digits or when every candidate
 * within {@link MAX_TAG_INCREMENT_ATTEMPTS} already exists in `existingTags`.
 */
export function incrementTagName(baseTag: string, existingTags?: ReadonlySet<string>): string {
  let digitStart = baseTag.length;
  while (digitStart > 0 && isAsciiDigit(baseTag.codePointAt(digitStart - 1))) {
    digitStart -= 1;
  }
  if (digitStart === baseTag.length) return "";

  const prefix = baseTag.slice(0, digitStart);
  let digits = baseTag.slice(digitStart);
  for (let attempt = 0; attempt < MAX_TAG_INCREMENT_ATTEMPTS; attempt += 1) {
    digits = incrementDecimalDigits(digits);
    const candidate = `${prefix}${digits}`;
    if (existingTags === undefined || !existingTags.has(candidate)) return candidate;
  }
  return "";
}
