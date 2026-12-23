---
summary: >-
  Why Dependabot wrote "the branch … is protected" on pull requests #99, #101
  and #102 (`2026-12-22`): the ruleset `prot` covers every branch and blocks
  force pushes, and that is how Dependabot updates a pull request. Solved on
  `2026-12-23`: the maintainer added Dependabot to the ruleset's bypass list.
  Each gitoxide update still arrives as several pull requests with the same lock
  file, so merging one is enough; a group that would fix this is proposed.
---

# Dependabot and the branch ruleset (`2026-12-23`)

**What happened.** Shortly after `main` was pushed on `2026-12-22`, Dependabot
wrote on #99, #101 and #102: "Dependabot attempted to update this pull request,
but because the branch `dependabot/cargo/engine/gix-error-3a268c2` is protected
it was unable to do so."

**Why.** Dependabot updates a pull request by force-pushing its branch. The
repository's ruleset `prot` applies to all branches (`~ALL`), blocks force
pushes, and lets only organization admins past. So Dependabot can open a pull
request here, but it can't update or rebase one later.

**What it wanted to do.** Its runs found a newer gitoxide commit, `1535906`,
and tried to move the three pull requests from `3a268c2` to it, 199 commits
further.

**Nothing was lost.** All gitoxide crates come from one git revision, so #98,
#99, #101, #102 and #103 held the same `engine/Cargo.lock`, byte for byte, and
merging #98 and #103 had brought in the whole update.

**Solved.** The maintainer added Dependabot to the bypass list of `prot`
(Settings → Rules → Rulesets, mode *Always*). With the next push to `main` it
moved all three pull requests to `1535906` within three minutes. The maintainer
merged #99 and #102 for 1.12.4 (`751dbc5a`). #101 holds the same lock file, so
merging it as well would change nothing. The rules stay as they are for everyone
else.

## Proposed, waiting for the maintainer

**One pull request per gitoxide update.** A group of its own in
`.github/dependabot.yml`, under `cargo`:

```yaml
gix:
  patterns: ["gix", "gix-*"]
```

The existing group `cargo-minor-patch` doesn't collect these crates, most likely
because it goes by version numbers and a git revision has none. Until then:
merge one of the gitoxide pull requests and close the others.
