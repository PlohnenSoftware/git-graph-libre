// SPDX-License-Identifier: AGPL-3.0-or-later
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: process.env.SITE_URL || "https://git-graph-libre.plohnensoftware.download",
  integrations: [
    starlight({
      title: "Git Graph Libre",
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/PlohnenSoftware/git-graph-libre"
        }
      ],
      // Page addresses are linked from installed extensions: never move one
      // without a redirect in sws.toml.
      sidebar: [
        { label: "Getting started", slug: "docs" },
        { slug: "docs/features" },
        { label: "Guides", items: [{ slug: "docs/guides/issue-linking" }] },
        {
          label: "Reference",
          items: [{ slug: "docs/reference/settings" }, { slug: "docs/reference/commands" }]
        },
        { label: "Privacy", slug: "privacy" }
      ]
    })
  ]
});
