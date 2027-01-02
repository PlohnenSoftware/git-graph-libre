// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import * as esbuild from "esbuild";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveGitBinary } from "@/agent/git";
import { isTrusted, readTrustList } from "@/agent/trust";
import {
  type LauncherFacts,
  launcherFiles,
  launcherPath,
  removeLauncher,
  writeLauncher
} from "@/extension/agentTools/launcher";
import { createAgentTools } from "@/extension/agentTools/register";
import {
  ofWorkspace,
  type RepositoryItem,
  type SetupDeps,
  setUpAgentTools,
  terminalAgentText
} from "@/extension/agentTools/setup";

import { commit, isolate, newRepo, tempDir, trust } from "../agent/fixture";
import { git, gitPath } from "../helpers";

const mocks = vi.hoisted(() => ({
  register: vi.fn(),
  dispose: vi.fn()
}));

vi.mock("vscode", () => ({
  EventEmitter: class {
    readonly event = () => ({ dispose: () => undefined });
    readonly fire = vi.fn();
    dispose(): void {}
  },
  McpStdioServerDefinition: class {
    constructor(
      readonly label: string,
      readonly command: string,
      readonly args: string[],
      readonly env: Record<string, string>,
      readonly version: string
    ) {}
  },
  lm: { registerMcpServerDefinitionProvider: mocks.register },
  l10n: { t: (key: string) => key, uri: undefined }
}));

isolate();

const facts: LauncherFacts = {
  node: "C:\\Program Files\\Code\\Code.exe",
  script: "C:\\Users\\a b\\.vscode\\extensions\\ggl-1.0.0\\out\\ggl.js",
  git: "C:\\100%\\git's\\git.exe"
};

describe("the launcher scripts", () => {
  it("runs VS Code's program as Node, with the extension's Git", () => {
    const [cmd, shell] = launcherFiles(facts, "win32");

    expect(cmd.name).toBe("ggl.cmd");
    expect(cmd.content).toContain('set "ELECTRON_RUN_AS_NODE=1"\r\n');
    expect(cmd.content).toContain(`set "GGL_GIT=C:\\100%%\\git's\\git.exe"\r\n`);
    expect(cmd.content).toContain(`"${facts.node}" "${facts.script}" %*\r\n`);
    expect(cmd.content).not.toContain("chcp");
    expect(shell.name).toBe("ggl");
    expect(shell.content).not.toContain("\r");
    expect(shell.content).toContain(`export GGL_GIT='C:/100%/git'\\''s/git.exe'\n`);
    expect(shell.content).toContain(`exec 'C:/Program Files/Code/Code.exe' `);
  });

  it("switches cmd to UTF-8 for a folder with other letters", () => {
    const [cmd] = launcherFiles({ ...facts, script: "C:\\Users\\Łucja\\ggl.js" }, "win32");

    expect(cmd.content.split("\r\n")[2]).toBe("chcp 65001 >nul");
  });

  it("writes one POSIX script elsewhere, and leaves backslashes alone", () => {
    const files = launcherFiles({ node: "/a\\b/node", script: "/s", git: "git" }, "linux");

    expect(files.map((file) => file.name)).toEqual(["ggl"]);
    expect(files[0].content).toContain("exec '/a\\b/node' '/s' \"$@\"");
  });

  it("rewrites changed scripts and removes only its own", async () => {
    const dir = path.join(tempDir(), "agent-tools");
    await writeLauncher(dir, facts, "win32");
    await writeLauncher(dir, { ...facts, git: "other" }, "win32");

    expect(fs.readdirSync(dir).toSorted()).toEqual(["ggl", "ggl.cmd"]);
    expect(fs.readFileSync(path.join(dir, "ggl"), "utf8")).toContain("GGL_GIT='other'");

    fs.writeFileSync(path.join(dir, "mine"), "");
    await removeLauncher(dir);
    expect(fs.readdirSync(dir)).toEqual(["mine"]);
    fs.rmSync(path.join(dir, "mine"));
    await removeLauncher(dir);
    expect(fs.existsSync(dir)).toBe(false);
  });
});

/** The shells a person may start the launcher from on this computer. */
function shells(gitBinary: string): [string, (launcher: string) => [string, string[]]][] {
  if (process.platform !== "win32") {
    return [["sh", (launcher) => ["/bin/sh", [launcher, "brief", "--json"]]]];
  }
  // `<git>/cmd/git.exe` or `<git>/mingw64/bin/git.exe`.
  const bash = ["..", "../.."]
    .map((up) => path.resolve(path.dirname(gitBinary), up, "bin", "bash.exe"))
    .find((candidate) => fs.existsSync(candidate));
  return [
    ["cmd", (launcher) => ["cmd.exe", ["/d", "/c", launcher, "brief", "--json"]]],
    [
      "PowerShell",
      (launcher) => [
        "powershell.exe",
        ["-NoProfile", "-Command", `& '${launcher}' brief --json; exit $LASTEXITCODE`]
      ]
    ],
    ...(bash === undefined
      ? []
      : [
          [
            "Git Bash",
            (launcher: string): [string, string[]] => [
              bash,
              ["-c", '"$0" brief --json', gitPath(launcher.replace(/\.cmd$/, ""))]
            ]
          ] as [string, (launcher: string) => [string, string[]]]
        ])
  ];
}

describe("the written launcher", () => {
  const gitBinary = resolveGitBinary(undefined);
  let script = "";

  beforeAll(async () => {
    script = path.join(tempDir("ggl bundle Ł-"), "out", "ggl.js");
    await esbuild.build({
      entryPoints: [path.resolve(__dirname, "../../../src/agent/cli.ts")],
      bundle: true,
      format: "cjs",
      platform: "node",
      target: "node20.18",
      outfile: script,
      logLevel: "silent"
    });
  });

  it.each(shells(gitBinary))("answers from %s, out of folders with spaces", async (_name, run) => {
    const repo = newRepo();
    commit(repo, "a.txt", "a");
    await trust(repo);
    const dir = path.join(tempDir("ggl launcher ü-"), "agent-tools");
    await writeLauncher(dir, { node: process.execPath, script, git: gitBinary }, process.platform);
    const [program, args] = run(launcherPath(dir, process.platform));

    const out = cp.execFileSync(program, args, { cwd: repo, encoding: "utf8" });

    expect(JSON.parse(out)).toMatchObject({ ok: true, command: "brief" });
  });
});

function toolsHarness(enabled: boolean) {
  const storage = tempDir("ggl storage ");
  const terminals = { description: "", prepend: vi.fn(), clear: vi.fn() };
  const state = { enabled };
  const tools = createAgentTools({
    context: {
      extensionPath: path.join(storage, "extension"),
      globalStorageUri: { fsPath: storage } as never,
      environmentVariableCollection: terminals as never
    },
    extensionVersion: "1.2.3",
    enabled: () => state.enabled,
    gitPath: () => "git",
    log: () => undefined
  });
  return { tools, terminals, state, folder: path.join(storage, "agent-tools") };
}

describe("the setting", () => {
  beforeEach(() => {
    mocks.register.mockReset().mockReturnValue({ dispose: mocks.dispose });
    mocks.dispose.mockReset();
  });

  it("writes, sets and registers nothing while off", async () => {
    const { tools, terminals, folder } = toolsHarness(false);

    await tools.sync();

    expect(fs.existsSync(folder)).toBe(false);
    expect(terminals.prepend).not.toHaveBeenCalled();
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("puts ggl on the terminals' path and registers the MCP server while on", async () => {
    const { tools, terminals, folder } = toolsHarness(true);

    await tools.sync();
    await tools.sync();

    expect(fs.existsSync(tools.launcher())).toBe(true);
    expect(terminals.prepend).toHaveBeenLastCalledWith("PATH", `${folder}${path.delimiter}`);
    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(mocks.register.mock.calls[0][0]).toBe("git-graph-libre.ggl");
    const [server] = mocks.register.mock.calls[0][1].provideMcpServerDefinitions();
    expect(server).toMatchObject({
      command: process.execPath,
      args: [expect.stringMatching(/out[\\/]ggl\.js$/), "mcp"],
      env: { ELECTRON_RUN_AS_NODE: "1", GGL_GIT: "git" },
      version: "1.2.3"
    });
  });

  it("takes everything back when turned off", async () => {
    const { tools, terminals, state, folder } = toolsHarness(true);
    await tools.sync();

    state.enabled = false;
    await tools.sync();

    expect(terminals.clear).toHaveBeenCalled();
    expect(mocks.dispose).toHaveBeenCalled();
    expect(fs.existsSync(folder)).toBe(false);
  });
});

function setupHarness(repositories: string[], folders: string[]) {
  const offered: RepositoryItem[][] = [];
  const texts: string[] = [];
  const errors: string[] = [];
  const ui = {
    offerToEnable: vi.fn(async () => true),
    pickRepositories: vi.fn(async (items: RepositoryItem[]) => {
      offered.push(items);
      return items.slice(0, 1) as readonly RepositoryItem[] | undefined;
    }),
    showError: (message: string) => {
      errors.push(message);
    },
    showText: async (text: string) => {
      texts.push(text);
    }
  };
  const deps: SetupDeps = {
    ui,
    enabled: () => true,
    sync: vi.fn(async () => undefined),
    launcher: () => "/storage/agent-tools/ggl",
    workspaceTrusted: () => true,
    workspaceFolders: () => folders,
    repositories: () => repositories,
    gitPath: () => "git",
    log: () => undefined,
    platform: "linux"
  };
  return { deps, ui, offered, texts, errors };
}

describe("Set Up Agent Tools", () => {
  it("offers the workspace's repositories once each and trusts the ticked ones", async () => {
    const parent = tempDir();
    const first = newRepo();
    commit(first, "a.txt", "a");
    const linked = `${parent}/linked`;
    git(["worktree", "add", linked], first);
    const second = newRepo();
    const outside = newRepo();
    const { deps, offered, texts } = setupHarness(
      [linked, first, second, outside, tempDir()],
      [first, parent, second]
    );

    await setUpAgentTools(deps);

    expect(offered[0]).toHaveLength(2);
    expect(readTrustList().repositories).toEqual([offered[0][0].commonDir]);
    expect(texts[0]).toContain("'/storage/agent-tools/ggl' brief");
  });

  it("does not offer a trusted repository again", async () => {
    const repo = newRepo();
    await trust(repo);
    const { deps, ui, texts } = setupHarness([repo], [repo]);

    await setUpAgentTools(deps);

    expect(ui.pickRepositories).not.toHaveBeenCalled();
    expect(texts).toHaveLength(1);
  });

  it("trusts nothing when the list is dismissed", async () => {
    const repo = newRepo();
    const { deps, ui, texts } = setupHarness([repo], [repo]);
    ui.pickRepositories.mockResolvedValueOnce(undefined);

    await setUpAgentTools(deps);

    expect(isTrusted(`${repo}/.git`)).toBe(false);
    expect(texts).toEqual([]);
  });

  it("stops in an untrusted workspace and when turning on is declined", async () => {
    const repo = newRepo();
    const untrusted = setupHarness([repo], [repo]);
    await setUpAgentTools({ ...untrusted.deps, workspaceTrusted: () => false });
    const declined = setupHarness([repo], [repo]);
    declined.ui.offerToEnable.mockResolvedValueOnce(false);
    await setUpAgentTools({ ...declined.deps, enabled: () => false });

    expect(untrusted.errors).toEqual(["agentTools.untrustedWorkspace"]);
    expect(untrusted.deps.sync).not.toHaveBeenCalled();
    expect(declined.deps.sync).not.toHaveBeenCalled();
    expect(readTrustList().repositories).toEqual([]);
  });

  it("says that a damaged trust list stops it", async () => {
    const repo = newRepo();
    const config = process.env.GGL_CONFIG_DIR ?? "";
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(path.join(config, "trusted.json"), "{");
    const { deps, errors } = setupHarness([repo], [repo]);

    await setUpAgentTools(deps);

    expect(errors).toEqual(["agentTools.failed"]);
  });

  it("tells a repository of the workspace from one beside it", () => {
    const root = path.resolve("work");
    expect(ofWorkspace(path.join(root, "a", "b"), [path.join(root, "a")])).toBe(true);
    expect(ofWorkspace(path.join(root, "a"), [path.join(root, "a", "sub")])).toBe(true);
    expect(ofWorkspace(path.join(root, "ab"), [path.join(root, "a")])).toBe(false);
    expect(ofWorkspace(path.join(root, "a"), [])).toBe(false);
  });

  it("starts the MCP server through cmd on Windows", () => {
    const text = terminalAgentText("C:\\a b\\ggl.cmd", "win32");

    expect(text).toContain('& "C:\\a b\\ggl.cmd" brief');
    expect(text).toContain('claude mcp add ggl -- cmd /c "C:\\a b\\ggl.cmd" mcp');
  });
});
