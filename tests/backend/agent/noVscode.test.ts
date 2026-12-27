// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import * as esbuild from "esbuild";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");

/** The one module the backend may reach `vscode` through, and only on demand. */
const L10N = "src/l10n.ts";

// Every backend module, not only the two barrels: `queries/index.ts` re-exports
// little, so most of what the agent command can reuse is not behind it.
const backend = fs
  .readdirSync(path.join(root, "src/backend"), { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts"))
  .map((file) => `src/backend/${file.replaceAll("\\", "/")}`);

const bundle = async (entryPoints: string[]) => {
  const { metafile } = await esbuild.build({
    absWorkingDir: root,
    entryPoints,
    tsconfig: "src/tsconfig.json",
    bundle: true,
    format: "cjs",
    platform: "node",
    external: ["vscode"],
    outdir: "out",
    write: false,
    metafile: true,
    logLevel: "silent"
  });
  return Object.entries(metafile.inputs).flatMap(([from, input]) =>
    input.imports.map((entry) => ({ from, to: entry.path, kind: entry.kind }))
  );
};

describe("the backend without vscode", () => {
  it.each([
    [
      "the query and engine barrels",
      ["src/backend/queries/index.ts", "src/backend/engine/index.ts"]
    ],
    ["every backend module", backend]
  ])("loads vscode only for lazy translations in %s", async (_name, entryPoints) => {
    const imports = await bundle(entryPoints);

    expect(imports.filter((entry) => entry.to === "vscode" && entry.from !== L10N)).toEqual([]);
    expect(imports.filter((entry) => entry.to === L10N && entry.kind !== "dynamic-import")).toEqual(
      []
    );
  });
});
