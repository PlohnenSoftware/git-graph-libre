---
summary: >-
  Closed `2026-12-22` (`21728d25`, pull request #105), shipped in `v1.12.4`, slice
  UI1. `rbalet`, `2026-12-17`, label `bug`: the folder segment on a branch checked out in another worktree stays
  blue instead of taking the branch's color. `.gitRefWorktreeBadge` is painted
  in the theme's badge color, while the branch icon beside it and the "HEAD of
  worktree" pill use the lane color. The fix, form (a): the lane color with a
  1px divider, CSS only, for everyone, with no setting. Contrast checked on all
  12 default lanes.
---

# Issue #97: worktree segment color on branch badges

**Closed on `2026-12-22`** (pull request #105, merged in `21728d25`,
shipped in `v1.12.4`). [Issue #97](https://github.com/PlohnenSoftware/git-graph-libre/issues/97),
`style(worktree): color`, opened `2026-12-17` by `rbalet`, label `bug`.
Follow-up to Phase 18 / Release 1.10.0 (W11, for `#37`).

**Decision (maintainer, `2026-12-22`):** implement the recommendation, form (a)
below. It is slice UI1 in "UI slices from issues #82 and #97, and the staging
arrows" (History).

## The request

"(maybe not a bug): worktree folder color seems off. Note: is more visual, but
disturbing in a way". Expected: "Same color as the branch". Actual: "stay
blue".

The attached screenshot (`354x47`) shows the badge of
`codex/preserve-application-validators` with `origin`: an orange square with
the branch icon, then a blue square with the folder (`#ba6100` and `#416cc4`,
sampled from the image).

## The thread

No comments yet.

## Checked facts (`ace9f3cc`, `2026-12-22`)

- **Cause.** The segment takes its color from the editor theme, never from the
  branch: `.gitRefWorktreeBadge` (`media/refs.css:126`–`:139`) uses
  `--vscode-badge-background` and `--vscode-badge-foreground`. The branch icon
  beside it (`.gitRef > svg`, `:60`–`:69`) and the folder on the "HEAD of
  worktree" pill (`.worktreeHeadRef > svg.closedFolderIcon`, `:163`–`:173`)
  use `--git-graph-color`. So the worktree folders in one graph follow two
  color rules.
- **Why it looks wrong, not just different.** In VS Code Insiders 1.152.0 the
  default themes, Dark 2026 and Light 2026, have a blue badge color (`#307E9F`
  and `#0069CC`), and the first default lane is blue as well
  (`oklch(59% 0.21 245)`, `src/config.ts:38`). On any other lane the segment
  seems to belong to that first branch. Dark Modern and Light Modern make it
  gray (`#616161` and `#CCCCCC`). Stable VS Code was not checked.
- **Where the color came from.** Decision Y4 (`2026-11-05`) settled the shape
  and the icon: a segment "styled like the signed-tag badge" with
  `file-directory`. The badge color was W11's own choice, so that "elsewhere"
  never reads as the signature green (comment at `media/refs.css:118`). The
  lane color keeps the two apart even on a green lane: the signature badge is
  drawn only on tags and shows a check mark, the segment only on local
  branches and shows a folder (`renderCommitRef()`,
  `src/webview/main.ts:7889`). Changing the color does not reopen Y4.
- **Contrast.** A folder in the editor background on the lane color, as the
  branch icon is drawn today, was measured on all 12 default lanes:
  4.03–5.75:1 in Dark 2026, 3.24–4.61:1 in Light 2026, 3.57–5.09:1 in Dark
  Modern, and 3.26–4.64:1 on a `#22272e` background. All pass the 3:1 minimum
  for icons. Today's segment has 4.55:1, 5.39:1 and 5.83:1 in those three
  themes, so the change gives up some contrast and ends level with the branch
  icon. With a user's own `graphColors`, both depend on the colors chosen.

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Paint the folder in the branch's color | `rbalet` | **Has a point; recommended for everyone, with no setting.** The color adds no information, since the folder and the tooltip already say "checked out in another worktree", and it contradicts both neighbors. The standing rule One name and one shape for a shared concept points the same way. |
| (a) Lane color with a 1px divider | agent | **Recommended form.** Rendered headless in Dark 2026, Light 2026 and Dark Modern. Without the line, two squares of one color merge into a single block; with it, branch and folder stay separate. The badge grows by 1px. |
| (b) Lane color, no divider | agent | Also works, and is the smallest change: two declarations. |
| (c) Folder in the lane color, no filled square | agent | Not recommended. It is lighter, which would also suit `#42`, but some default lanes drop below 3:1 (2.99:1 in Dark Modern, 2.72:1 on `#22272e`). |
| (d) Keep the theme color | agent | Not recommended: one concept keeps two color rules, and the blue keeps clashing with the first lane. |

Form (a), for `.gitRefWorktreeBadge` in `media/refs.css`:

```css
background-color: var(--git-graph-color);
color: var(--vscode-editor-background);
border-left: 1px solid
  color-mix(in oklab, var(--vscode-editor-background) 45%, var(--git-graph-color));
```

The change also touches the comment above the rule, the test that pins the
badge colors (`tests/webview/tableStyles.test.ts:181`–`:197`) and
`CHANGELOG.md`. `tests/webview/worktreeBranchBadge.test.ts` checks markup only.

## Left as it is

The segment draws the outline `file-directory` icon and the "HEAD of worktree"
pill the filled `file-directory-fill`. W11's report called this a taste call.
It is not part of the adopted fix, so both icons stay.
