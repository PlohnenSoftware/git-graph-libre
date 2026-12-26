// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Who the Settings popup's Contributors tab credits.
 *
 * People are copied from the curated rosters in `NOTICE.md` and `LICENSE.mit`,
 * written exactly as there, and are never merged or split here. Agents come from
 * the `Co-Authored-By` trailers in the git history (`pnpm run contributors:agents`
 * lists them). Names are proper nouns and stay untranslated; no contact details
 * belong in this file.
 */

export type ContributorEraId = "libre" | "fork" | "original" | "engine";

export type ContributorEra = {
  id: ContributorEraId;
  people: readonly string[];
};

export type CoauthorAgent = {
  name: string;
  maker?: string;
  variants: readonly string[];
};

export const CONTRIBUTOR_ERAS: readonly ContributorEra[] = [
  {
    id: "libre",
    people: [
      "Krzysztof Zabłocki (Zamkorus, PlohnenSoftware)",
      "Kristjan ESPERANTO",
      "Arezimt (Arezim)",
      "Thomas KT Chan (cktgh)",
      "Raphaël Balet (rbalet)",
      "Norbert Székely (sznorbert07)"
    ]
  },
  {
    id: "fork",
    people: ["Asis Pattisahusiwa (asispts)", "Krzysztof Zabłocki (zamkorus)", "Mr.Lee"]
  },
  {
    id: "original",
    people: [
      "Michael Hutchison (mhutchie)",
      "Larry Lu",
      "Shoshin Nikita",
      "Walter Meier",
      "Viktor Fonic"
    ]
  },
  {
    id: "engine",
    people: ["neophack (penghongxia)", "unusuallman", "neo gg", "Kai Richardson"]
  }
];

export const COAUTHOR_AGENTS: readonly CoauthorAgent[] = [
  {
    name: "Claude",
    maker: "Anthropic",
    variants: [
      "Opus 5",
      "Opus 5.5",
      "Opus 5.6",
      "Sonnet 5",
      "Sonnet 5.5",
      "Sonnet 5.6",
      "Haiku 5.5",
      "Fable 5.2"
    ]
  },
  { name: "Codex", maker: "OpenAI", variants: ["GPT-6.2 Sol", "GPT-6.3 Astra"] },
  { name: "Muse Code", maker: "Meta", variants: ["Muse Spark", "muse-wonder-full-1.0"] },
  {
    name: "Antigravity",
    maker: "Google",
    variants: [
      "Gemini 4 Neon",
      "Gemini 4 Argon",
      "Gemini 4 Hydrogen",
      "Gemini 4 Carbon",
      "Gemini Helium"
    ]
  },
  { name: "GitHub Copilot", maker: "GitHub", variants: ["Copilot coding agent"] },
  { name: "ZCode", maker: "Z.ai", variants: [] },
  { name: "Kilo", variants: [] }
];
