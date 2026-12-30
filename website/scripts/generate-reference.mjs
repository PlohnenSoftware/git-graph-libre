// SPDX-License-Identifier: AGPL-3.0-or-later
// Writes the features page from the README, and the settings and commands pages
// from the extension manifest, so they cannot fall behind. The pages are build
// output and are not committed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const readText = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const readJson = (path) => JSON.parse(readText(path));
const manifest = readJson("../../package.json");
const strings = readJson("../../package.nls.json");

const text = (value = "") => {
  const key = /^%(.+)%$/.exec(value)?.[1];
  const found = key === undefined ? value : strings[key];
  if (found === undefined) throw new Error(`missing string: ${value}`);
  const english = typeof found === "string" ? found : found.message;
  // VS Code's `#setting.id#` links mean nothing outside its settings editor.
  return english.replace(/`?#(git-graph-libre\.[\w.]+)#`?/g, "`$1`");
};

// Its pages are not committed, so a fresh checkout has no such directory.
mkdirSync(new URL("../src/content/docs/docs/reference/", import.meta.url), { recursive: true });

const page = (path, title, description, body) => {
  writeFileSync(
    new URL(`../src/content/docs/docs/${path}.md`, import.meta.url),
    `---\ntitle: ${title}\ndescription: ${description}\n---\n\n${body.join("\n")}\n`
  );
};

// One heading per item of the README's list, so each feature has an address and
// its own search result.
const featureList = readText("../../README.md").split("\n## Features\n")[1]?.split("\n## ")[0];
if (featureList === undefined) throw new Error("README.md has no Features section");
const featureLines = featureList
  .split(/^- /m)
  .slice(1)
  .flatMap((item) => {
    const [, name, note, body] = /^\*\*(.+?)\*\*([^:]*):\s+(.+)$/s.exec(item) ?? [];
    if (body === undefined) throw new Error(`unexpected feature in README.md: ${item}`);
    return [`## ${name}${note}`, "", body.replace(/^ {2}/gm, "").trim(), ""];
  });
page("features", "Features", "Everything the extension can do.", [
  "A short setting name such as `repository.order` stands for",
  "`git-graph-libre.repository.order`. See [all settings](/docs/reference/settings/).",
  "",
  ...featureLines
]);

const groups = [manifest.contributes.configuration].flat();
const settings = groups.flatMap((group) => Object.entries(group.properties));
const settingLines = [];
for (const [key, setting] of settings.sort(([a], [b]) => a.localeCompare(b))) {
  settingLines.push(`<a id="${key}"></a>`, "", `## \`${key}\``, "");
  settingLines.push(text(setting.markdownDescription ?? setting.description), "");
  settingLines.push(`Default: \`${JSON.stringify(setting.default) ?? "none"}\``, "");
  const values = setting.enum ?? [];
  const notes = setting.markdownEnumDescriptions ?? setting.enumDescriptions ?? [];
  for (const [index, value] of values.entries()) {
    const note = notes[index] === undefined ? "" : `: ${text(notes[index])}`;
    settingLines.push(`- \`${value}\`${note}`);
  }
  if (values.length > 0) settingLines.push("");
}
page("reference/settings", "Settings", "Every setting of the extension.", settingLines);

const commandLines = ["| Command | ID |", "| --- | --- |"];
for (const { command, title, category } of manifest.contributes.commands) {
  const name = category === undefined ? text(title) : `${text(category)}: ${text(title)}`;
  commandLines.push(`| ${name.replaceAll("|", "\\|")} | \`${command}\` |`);
}
page("reference/commands", "Commands", "Every command of the extension.", commandLines);

const features = featureLines.filter((line) => line.startsWith("## ")).length;
console.log(
  `generated: ${features} features, ${settings.length} settings, ${manifest.contributes.commands.length} commands`
);
