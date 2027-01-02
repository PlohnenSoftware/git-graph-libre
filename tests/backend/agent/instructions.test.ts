// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { commands } from "@/agent/commands";
import {
  END_MARKER,
  instructionLines,
  START_MARKER,
  updateInstructions
} from "@/agent/instructions";
import {
  type InstructionsDeps,
  TARGETS,
  writeAgentInstructions
} from "@/extension/agentTools/writeInstructions";
import * as l10n from "@/l10n";

import { ggl, isolate, tempDir } from "./fixture";

vi.mock("vscode", () => ({ l10n: { t: (key: string) => key, uri: undefined } }));

isolate();

const section = instructionLines(commands).join("\n");

function updated(content: string | null, skill = false): string {
  const update = updateInstructions(content, commands, skill);
  if (!update.ok) throw new Error(update.reason);
  return update.content;
}

describe("the section", () => {
  it("lists exactly the commands an agent may run", () => {
    const named = [...section.matchAll(/^- `ggl ([a-z-]+)/gm)].map((match) => match[1]);
    expect(named).toEqual(commands.filter((command) => command.mcp).map((command) => command.name));
    expect(section).toContain("`ggl show [rev]`");
    expect(section).toContain("`--staged`");
  });

  it("names no path of this computer and fits the answer's text limit", () => {
    expect(section).not.toContain(process.cwd());
    expect(instructionLines(commands).every((line) => line.length < 1000)).toBe(true);
  });

  it("is printed as it is by `ggl instructions`, outside any repository", async () => {
    expect(await ggl(["instructions"], tempDir())).toMatchObject({ code: 0, out: section });
    const skill = await ggl(["instructions", "--skill"], tempDir());
    expect(skill.out.startsWith("---\nname: ggl\n")).toBe(true);
  });
});

describe("the update of a file", () => {
  it.each([
    ["no file", null],
    ["an empty file", ""],
    ["text", "# Rules\n"],
    ["text without a final newline", "# Rules"],
    ["CRLF text with a mark", "\uFEFF# Rules\r\n"],
    ["an old section", `a\n  ${START_MARKER}  \nold\n${END_MARKER}\nz`],
    ["a marker named in prose", `Write \`${START_MARKER}\` here.\n`]
  ])("changes nothing the second time, from %s", (_name, before) => {
    const once = updated(before);
    expect(updated(once)).toBe(once);
  });

  it("keeps every byte outside the markers", () => {
    const head = "\uFEFF# Mine\r\n\r\n\t";
    const tail = "  \r\nmore\nmixed\r\n";
    const content = updated(`${head}${START_MARKER}\r\nold\r\n${END_MARKER}${tail}`);
    expect(content).toBe(`${head}${instructionLines(commands).join("\r\n")}${tail}`);
  });

  it("adds after the text, with the file's line endings", () => {
    expect(updated("a\r\n")).toBe(`a\r\n\r\n${instructionLines(commands).join("\r\n")}\r\n`);
    expect(updated("a")).toBe(`a\n\n${section}\n`);
    expect(updated("a\n\n")).toBe(`a\n\n${section}\n`);
  });

  it("heads a new skill file and leaves the head of an old one", () => {
    expect(updated(null, true).startsWith("---\nname: ggl\n")).toBe(true);
    expect(updated("---\nname: own\n---\n", true)).toBe(`---\nname: own\n---\n\n${section}\n`);
  });

  it.each([
    [`${START_MARKER}\n`],
    [`${END_MARKER}\n`],
    [`${END_MARKER}\n${START_MARKER}\n`],
    [`${START_MARKER}\n${END_MARKER}\n${START_MARKER}\n${END_MARKER}\n`]
  ])("refuses broken markers in %j", (content) => {
    expect(updateInstructions(content, commands, false)).toEqual({
      ok: false,
      reason: "brokenMarkers"
    });
  });
});

function harness(target = TARGETS[0]) {
  const folder = tempDir("ggl instructions ");
  const ui = {
    pickFolder: vi.fn(async (folders: readonly string[]) => folders[0]),
    pickTarget: vi.fn(async () => target),
    isDirty: vi.fn(() => false),
    confirm: vi.fn(async () => true),
    showError: vi.fn(),
    showInfo: vi.fn()
  };
  const deps: InstructionsDeps = {
    ui,
    workspaceTrusted: () => true,
    folders: () => [folder],
    log: () => undefined
  };
  const file = path.join(folder, target.file);
  const read = () => fs.readFileSync(file, "utf8");
  return { folder, file, read, ui, deps };
}

/** Links need a right that Windows gives only in developer mode; a junction does not. */
function linkFolder(target: string, link: string): void {
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}

describe("Write Agent Instructions", () => {
  it("shows the change first, then writes it once", async () => {
    const { deps, ui, file, read } = harness();
    fs.writeFileSync(file, "# Mine\n");

    await writeAgentInstructions(deps);
    expect(ui.confirm).toHaveBeenCalledWith("AGENTS.md", "# Mine\n", `# Mine\n\n${section}\n`);
    expect(read()).toBe(`# Mine\n\n${section}\n`);

    await writeAgentInstructions(deps);
    expect(ui.confirm).toHaveBeenCalledTimes(1);
    expect(ui.showInfo).toHaveBeenLastCalledWith(
      l10n.t("agentTools.instructions.upToDate", "AGENTS.md")
    );
    expect(fs.readdirSync(path.dirname(file))).toEqual(["AGENTS.md"]);
  });

  it("creates a skill with its folders", async () => {
    const { deps, read } = harness(TARGETS[1]);
    await writeAgentInstructions(deps);
    expect(read()).toBe(updated(null, true));
  });

  it("writes nothing without the confirmation", async () => {
    const { deps, ui, file } = harness();
    ui.confirm.mockResolvedValue(false);
    await writeAgentInstructions(deps);
    expect(fs.existsSync(file)).toBe(false);
  });

  it.each([
    ["broken markers", `${START_MARKER}\n`, "broken"],
    ["bytes that are not UTF-8", Buffer.from([0x63, 0x61, 0x66, 0xe9]), "notText"]
  ])("reports %s and writes nothing", async (_name, content, key) => {
    const { deps, ui, file } = harness();
    fs.writeFileSync(file, content);

    await writeAgentInstructions(deps);

    expect(ui.showError).toHaveBeenCalledWith(
      l10n.t(`agentTools.instructions.${key}`, "AGENTS.md")
    );
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(fs.readFileSync(file)).toEqual(Buffer.from(content));
  });

  it("keeps a file that changed while the preview was open", async () => {
    const { deps, ui, file, read } = harness();
    ui.confirm.mockImplementation(async () => {
      fs.writeFileSync(file, "newer\n");
      return true;
    });
    await writeAgentInstructions(deps);
    expect(read()).toBe("newer\n");
    expect(ui.showError).toHaveBeenCalledWith(
      l10n.t("agentTools.instructions.changed", "AGENTS.md")
    );
  });

  it("refuses a file with unsaved changes", async () => {
    const { deps, ui, file } = harness();
    ui.isDirty.mockReturnValue(true);
    await writeAgentInstructions(deps);
    expect(fs.existsSync(file)).toBe(false);
    expect(ui.showError).toHaveBeenCalledWith(
      l10n.t("agentTools.instructions.unsaved", "AGENTS.md")
    );
  });

  it("follows no link out of the workspace", async () => {
    const { deps, ui, folder } = harness(TARGETS[1]);
    const elsewhere = tempDir();
    linkFolder(elsewhere, path.join(folder, ".claude"));

    await writeAgentInstructions(deps);

    expect(fs.readdirSync(elsewhere)).toEqual([]);
    expect(ui.showError).toHaveBeenCalledWith(
      l10n.t("agentTools.instructions.outside", TARGETS[1].file)
    );
  });

  it("refuses a link that leads nowhere", async () => {
    const { deps, ui, folder } = harness(TARGETS[1]);
    linkFolder(path.join(tempDir(), "gone"), path.join(folder, ".claude"));
    await writeAgentInstructions(deps);
    expect(ui.showError).toHaveBeenCalledWith(
      l10n.t("agentTools.instructions.outside", TARGETS[1].file)
    );
  });

  it("writes through a link that stays inside", async () => {
    const { deps, folder } = harness(TARGETS[1]);
    fs.mkdirSync(path.join(folder, "shared"));
    linkFolder(path.join(folder, "shared"), path.join(folder, ".claude"));
    await writeAgentInstructions(deps);
    expect(fs.existsSync(path.join(folder, "shared", "skills", "ggl", "SKILL.md"))).toBe(true);
  });

  it("asks nothing in an untrusted workspace or without a folder", async () => {
    const { deps, ui } = harness();
    await writeAgentInstructions({ ...deps, workspaceTrusted: () => false });
    await writeAgentInstructions({ ...deps, folders: () => [] });
    expect(ui.pickTarget).not.toHaveBeenCalled();
    expect(ui.showError).toHaveBeenCalledTimes(2);
  });
});
