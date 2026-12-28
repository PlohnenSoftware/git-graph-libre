// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
const path = require("node:path");

const esbuild = require("esbuild");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

const esbuildProblemMatcherPlugin = {
  name: "esbuild-problem-matcher",
  setup(build) {
    build.onStart(() => {
      console.log("[watch] build started");
    });
    build.onEnd((result) => {
      result.errors.forEach(({ text, location }) => {
        console.error(`✘ [ERROR] ${text}`);
        console.error(`    ${location.file}:${location.line}:${location.column}:`);
      });
      console.log("[watch] build finished");
    });
  }
};

const aliasPlugin = {
  name: "alias",
  setup(build) {
    build.onResolve({ filter: /^@\// }, async (args) => {
      const resolved = path.resolve(__dirname, "src", args.path.slice(2));
      return build.resolve(resolved, { kind: args.kind, resolveDir: path.dirname(resolved) });
    });
  }
};

async function main() {
  const extension = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    target: "es6",
    outfile: "out/extension.js",
    external: ["vscode"],
    logLevel: "silent",
    plugins: [aliasPlugin, esbuildProblemMatcherPlugin]
  });

  // The `ggl` command for coding agents. It runs without VS Code, so `vscode` is
  // deliberately not external: an import that reaches it fails the build.
  const agent = await esbuild.context({
    entryPoints: ["src/agent/cli.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    target: "node20.18",
    outfile: "out/ggl.js",
    logLevel: "silent",
    plugins: [aliasPlugin, esbuildProblemMatcherPlugin]
  });

  const webview = await esbuild.context({
    entryPoints: {
      "web.min": "src/webview/main.ts",
      "startup.min": "src/webview/startup.ts",
      "diffTab.min": "src/webview/diffTab/main.ts",
      "reflogTab.min": "src/webview/reflogTab/main.ts",
      "deepSearchTab.min": "src/webview/deepSearchTab/main.ts",
      "statsTab.min": "src/webview/statsTab/main.ts",
      "blameTab.min": "src/webview/blameTab/main.ts",
      "boardTab.min": "src/webview/boardTab/main.ts"
    },
    bundle: true,
    format: "iife",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    target: "es6",
    outdir: "out",
    logLevel: "silent",
    plugins: [aliasPlugin, esbuildProblemMatcherPlugin]
  });

  if (watch) {
    await Promise.all([extension.watch(), agent.watch(), webview.watch()]);
  } else {
    await extension.rebuild();
    await extension.dispose();
    await agent.rebuild();
    await agent.dispose();
    await webview.rebuild();
    await webview.dispose();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
