// SPDX-License-Identifier: AGPL-3.0-or-later

/** The Blame view's color schemes beside the default one, in the selector's order. */
export const HEAT_SCHEMES = [
  { id: "blue-orange-icb", label: "Blue Orange (ICB)" },
  { id: "cool", label: "Cool" },
  { id: "cyan-hot", label: "Cyan Hot" },
  { id: "gem", label: "Gem" },
  { id: "glow", label: "Glow" },
  { id: "green-fire-blue", label: "Green Fire Blue" },
  { id: "hilo", label: "HiLo" },
  { id: "inferno", label: "Inferno" },
  { id: "magenta-hot", label: "Magenta Hot" },
  { id: "magma", label: "Magma" },
  { id: "orange-hot", label: "Orange Hot" },
  { id: "physics", label: "Physics" },
  { id: "plasma", label: "Plasma" },
  { id: "red-hot", label: "Red Hot" },
  { id: "royal", label: "Royal" },
  { id: "sepia", label: "Sepia" },
  { id: "smart", label: "Smart" },
  { id: "thal", label: "Thal" },
  { id: "thallium", label: "Thallium" },
  { id: "thermal", label: "Thermal" },
  { id: "viridis", label: "Viridis" },
  { id: "yellow-hot", label: "Yellow Hot" }
] as const;

export type HeatSchemeId = (typeof HEAT_SCHEMES)[number]["id"];
export type BlameHeatScheme = "default" | HeatSchemeId;
export const DEFAULT_HEAT_SCHEME: BlameHeatScheme = "default";

/** All valid color scheme ids, default first (matching `package.json`). */
export const BLAME_HEAT_SCHEME_IDS: readonly BlameHeatScheme[] = [
  DEFAULT_HEAT_SCHEME,
  ...HEAT_SCHEMES.map((scheme) => scheme.id)
];

/** Parses a stored or configured color scheme id, or null when absent or unknown. */
export function parseHeatScheme(value: unknown): BlameHeatScheme | null {
  if (value === DEFAULT_HEAT_SCHEME) return DEFAULT_HEAT_SCHEME;
  return HEAT_SCHEMES.find((scheme) => scheme.id === value)?.id ?? null;
}

/** Returns a valid color scheme id, falling back to `default` for anything unknown. */
export function normalizeHeatScheme(value: unknown): BlameHeatScheme {
  return parseHeatScheme(value) ?? DEFAULT_HEAT_SCHEME;
}
