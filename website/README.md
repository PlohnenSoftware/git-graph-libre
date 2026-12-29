# Git Graph Libre website

The documentation site, built with Astro Starlight into a static image. Pages
are in `src/content/docs/`. The settings and commands pages are generated from
the extension's `package.json` and are not committed.

```bash
pnpm install
pnpm --filter git-graph-libre-website run dev      # local preview
pnpm --filter git-graph-libre-website run build    # static pages in dist/
docker build -f website/Dockerfile -t git-graph-libre-website .   # from the repository root
docker run --rm -p 127.0.0.1:3000:3000 git-graph-libre-website
```

Releases and hosting are described in the knowledge base:
[Website](../docs/kb/040-reference/080-website.md).
