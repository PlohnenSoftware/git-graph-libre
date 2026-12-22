---
summary: >-
  Why Dependabot wrote "the branch … is protected" on pull requests #99, #101
  and #102 (`2026-12-22`): the ruleset `prot` covers every branch and blocks
  force pushes, and that is how Dependabot updates a pull request. Nothing was
  lost. Each gitoxide update also arrives as several pull requests with the
  same lock file, so merging one is enough. Two fixes are proposed and wait for
  the maintainer.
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
and tried to move the three pull requests from `3a268c2` to it. That is 199
commits, several of them breaking. It was left out of 1.12.4 and is the next
dependency update, which raises both versions again (One version, one binary).

**Nothing was lost.** All gitoxide crates come from one git revision, so #98,
#99, #101, #102 and #103 held the same `engine/Cargo.lock`, byte for byte.
Merging #98 and #103 brought in the whole update. `git merge-tree` shows that
merging the other three would change no file, so they can be closed.

## Proposed, waiting for the maintainer

1. **Let Dependabot update its own branches.** Settings → Rules → Rulesets →
   `prot` → Bypass list → Dependabot. GitHub offers it there by name, and the
   rules stay as they are for everyone else. The alternative is to exclude
   `dependabot/**/*` from the ruleset, which lifts the rules on those branches
   for everyone. A plain `dependabot/*` would not match, because `*` stops at a
   slash.
2. **One pull request per gitoxide update.** A group of its own in
   `.github/dependabot.yml`, under `cargo`:

   ```yaml
   gix:
     patterns: ["gix", "gix-*"]
   ```

   The existing group `cargo-minor-patch` doesn't collect these crates, most
   likely because it goes by version numbers and a git revision has none.

Until then: merge one of the gitoxide pull requests and close the others.
