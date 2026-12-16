---
summary: >-
  Standing rule (maintainer, `2026-12-16`): a suppression comment the
  `zam_suppression_comments` Sonar rule flags is removed when nothing needs it
  any more, or recorded here with its reason and accepted on the server. The
  register of the ones kept (the control-character regex in `rebaseRange.ts`)
  and of the ones removed.
---

# Suppression comments on record

The **Zam** profiles carry a custom rule, `typescript:zam_suppression_comments`
(and its `javascript:` twin), that flags `biome-ignore`, `eslint-disable`,
`@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` in the analyzed code (see
"Current Architecture" for the profiles). Its message reads *Suppression
comment: remove it or record why it is needed in the knowledge base*. This
section is that record.

**The rule (maintainer, `2026-12-16`).** When the rule flags a comment:

1. **Check that something still needs it.** Delete the comment and run the
   tool it silences: strict Biome (`biome.strict.jsonc`) for `biome-ignore`,
   the typecheck for `@ts-*`. A comment for a tool this repository no longer
   runs silences nothing: ESLint and oxlint have been gone since Biome
   replaced them on `2026-07-01`, so an `eslint-disable` is always dead.
2. **If nothing is reported, remove the comment** and list it under
   "Removed" below.
3. **If the tool still reports the code and the code is right as written**,
   keep the comment, add a row to "Kept" with the reason, and mark the
   SonarQube issue **Accepted**, with a comment that names this section.
   A finding that a rewrite fixes as clearly is fixed instead; the
   suppression is for code whose purpose is what the tool objects to.

Re-check a kept row whenever its file is touched or the tool is upgraded,
and move it to "Removed" when the comment goes.

## Kept

| Where | Comment | Why it stays | Recorded | SonarQube issue |
| :--- | :--- | :--- | :--- | :--- |
| `src/backend/queries/rebaseRange.ts`, `const controlCharacter` | `biome-ignore lint/suspicious/noControlCharactersInRegex` | The regex `/[\u0000-\u001f\u007f]/` is there to find control characters: `baseProblem` refuses a rebase base revision that holds one before the name reaches Git. Biome's rule guards against matching control characters by accident, so here it fires on the code's purpose. Re-checked with Biome 2.6.11: without the comment strict Biome reports two errors on the line. A loop over character codes would avoid the comment but says the same thing less directly than one character class. | `2026-12-16` | `a9f83a92-10da-44e6-9bee-5ed4e6c548c1`, Accepted |

## Removed

| Where | Comment | Why it went | Removed |
| :--- | :--- | :--- | :--- |
| `tests/extension/extension.test.ts`, `openPanel` | `// eslint-disable-line no-await-in-loop` | Added for oxlint in `4d6a2e16` (`2026-04-13`); neither oxlint nor ESLint has run since `2026-07-01`, so it silenced nothing. SonarQube had not flagged it. | `2026-12-16` |
