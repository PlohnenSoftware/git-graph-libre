---
title: Issue linking
description: Turn issue numbers in commit messages into links to your issue tracker.
---

Issue linking turns text such as `#174` in a commit message into a link to your
issue tracker. It is set up per repository.

## Set it up

1. Open the graph and open **Settings**.
2. On the **Repository** tab, find **Issue Linking**.
3. Press **Add Issue Linking** and fill in both fields.
4. Press **Save Issue Linking**.

| Field | What it is | Example |
| --- | --- | --- |
| **Issue pattern** | A JavaScript regular expression that finds the issue in a message | `#(\d+)` |
| **Issue URL template** | The address to open. `$1` is replaced by the first group of the pattern | `https://github.com/owner/repo/issues/$1` |

With those two values, `Fix crash (#174)` links `#174` to
`https://github.com/owner/repo/issues/174`.

## Other trackers

For keys such as `ABC-123`, use the pattern `\b([A-Z]+-\d+)\b` and a template
such as `https://tracker.example.com/browse/$1`.

## Rules

- The template needs at least `$1`. `$2` and later stand for further groups.
- Only `http` and `https` addresses become links.
- The inserted text is URL-encoded.

## Change or remove it

Use **Edit** or **Remove Issue Linking** in the same section.
