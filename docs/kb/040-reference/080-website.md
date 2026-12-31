---
summary: >-
  The documentation website in `website/`: Astro Starlight served by Static
  Web Server from a scratch image on port 3000, built and pushed to GHCR after
  a stable release is published and deployed by Coolify; the decisions, and the
  maintainer's one-time GitHub and Coolify setup.
---

# Website

The documentation site of the extension, at
`https://git-graph-libre.plohnensoftware.download`. It is kept apart from the
Plohnen Software main page and hosted on the maintainer's Coolify.

## Decisions (maintainer, `2026-12-29`)

- **Static site.** Astro Starlight in `website/`, a pnpm workspace member. No
  server-side rendering. The settings and commands pages are generated from the
  extension manifest at build time.
- **Features page (added `2026-12-30`, for the maintainer to review).** It is
  generated from the list under `## Features` in `README.md`, so a new feature is
  documented in one place. Each item must keep the form `- **Name**: text`, or the
  site's build stops.
- **Image.** Static Web Server `2.44.4` (a scratch image) plus
  `website/entry`, a small Rust start program: the image has no shell, so it
  adds the optional `CUSTOM_SCRIPT_SRC` script to a copy of the pages in
  `/run/site`, then becomes the server, and as `site-entry health` answers the
  health check. It is not part of the engine or its workspace.
- **Port 3000**, Coolify's default.
- **No access logs.** The server logs errors only, and the privacy page says so.
- **Base images are pinned by digest.** Dependabot moves them.
- **Release.** `.github/workflows/website.yml` runs only after `publish.yml`
  has published a stable release, so the pages never describe something that
  cannot be installed. It builds from the release tag and checks that the image
  serves the site. Then the maintainer's
  [Docker-Build-and-Coolify-Deploy](https://github.com/PlohnenSoftware/Docker-Build-and-Coolify-Deploy)
  action, at `v1` (required by the maintainer), builds it again, pushes
  `ghcr.io/plohnensoftware/git-graph-libre-website:<version>` and `latest`, and
  asks Coolify to deploy. Provenance and SBOM stay at the action's default,
  off. `linux/amd64` only.
- **Rebuilding.** Run the `website` workflow by hand with an existing stable
  tag that contains `website/`. It never builds a branch. An older tag than the
  newest gets its version tag only: `latest` and the deployment stay.
- **No version bump for the website alone.** See One version, one binary.
- **Page addresses don't move.** Installed extensions may link to them; a moved
  page gets a redirect in `website/sws.toml`.

The release installs in `publish.yml` use `--filter git-graph-libre`, so
website packages are not installed where the VSIX is packaged and published.
The VSIX leaves `website/` out (`.vscodeignore` is a whitelist).

`.github/workflows/ci.yml` builds and tests the website on every pull request
tip and before every release: it runs `pnpm --filter git-graph-libre-website run build`
(verifying README feature generation, manifest settings/commands generation, and
the Astro Starlight build), checks and tests `website/entry` (`cargo fmt`,
`cargo clippy`, `cargo test`), and builds + smoke-tests the `website/Dockerfile`
container under `compose.prod.yaml`'s read-only/dropped-caps constraints
(checking `CUSTOM_SCRIPT_SRC` injection, routes, 404, and `/site-entry health`).
When `publish.yml` invokes `website.yml` after `ci.yml` passes, it passes
`skip_check: true` so the container smoke test is not repeated redundantly;
standalone manual `workflow_dispatch` runs of `website.yml` still run the smoke
test.

## One-time setup

GitHub and Coolify, done by the maintainer:

1. Point the domain's DNS record at the Coolify server. On `2026-12-30` the name
   already answered through Cloudflare, but a catch-all redirected it to the
   main page. The README, which is also the extension's page in the Marketplace
   and in VS Code, links to the site, so until step 8 readers land there.
2. Release a stable version that contains `website/`. The first run creates the
   GHCR package; without the two values below it pushes the image and deploys
   nothing.
3. In the organization's package settings, make
   `git-graph-libre-website` **public** (new packages are private), or log the
   Coolify server in to `ghcr.io` with a token that may read it.
4. In Coolify, add a **Docker Compose** resource from the public repository,
   branch `main`, compose file `/website/compose.prod.yaml`. Give the service
   `website` the domain with its port,
   `https://git-graph-libre.plohnensoftware.download:3000`. Turn automatic
   deployment on push off: the release workflow decides when to deploy.
5. Optionally set `CUSTOM_SCRIPT_SRC` in the resource's environment variables.
6. In Coolify, enable the API and create a token that may deploy. Copy the
   resource's deploy webhook address.
7. In the GitHub repository, add the Actions **variable** `COOLIFY_WEBHOOK_URL`
   (that address) and the Actions **secret** `COOLIFY_TOKEN`.
8. Deploy once from Coolify. Later releases deploy by themselves.
