# Git Graph Libre website

The documentation site, built with Astro Starlight into a static image. Pages
are in `src/content/docs/`. The features page is generated from the list in the
extension's `README.md`, the settings and commands pages from its
`package.json`. They are not committed.

To read and edit the site with live reload, run this from the repository root
and open <http://127.0.0.1:3000>. It only needs Docker:

```bash
docker compose -f website/compose.dev.yaml up
```

Stop it with Ctrl+C. `docker compose -f website/compose.dev.yaml --profile
preview down` removes the containers. The first start installs the packages into Docker volumes, so the host's
`node_modules` stays as it is. The generated pages are written at start:
restart after changing the extension's README, manifest or strings.

To see the image a release publishes, on <http://127.0.0.1:3001>:

```bash
docker compose -f website/compose.dev.yaml up --build preview
```

Without Docker Compose:

```bash
pnpm install
pnpm --filter git-graph-libre-website run dev      # local preview
pnpm --filter git-graph-libre-website run build    # static pages in dist/
docker build -f website/Dockerfile -t git-graph-libre-website .   # from the repository root
docker run --rm -p 127.0.0.1:3000:3000 git-graph-libre-website
```

Releases and hosting are described in the knowledge base:
[Website](../docs/kb/040-reference/080-website.md).
