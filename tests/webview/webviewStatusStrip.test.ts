// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import { buildWebviewStatusStrip } from "@/extension/webviewStatusStrip";
import type { EngineComponentStatus } from "@/types";
import { getStatusStripSnapshot, setEngineState, setStatusStrip } from "@/webview/statusStrip";
import { readWebviewCss } from "./utils/webviewCss";

function renderStatusStrip(
  strings = getWebviewLocalizedStrings(),
  version = "1.2.0",
  engine: EngineComponentStatus["state"] = "active",
  showStatusStrip = true
) {
  document.body.innerHTML = buildWebviewStatusStrip(strings, version, engine, showStatusStrip);
}

describe("webview status strip", () => {
  it("renders a polite ready status by default", () => {
    renderStatusStrip();

    const strip = document.getElementById("statusStrip");
    expect(strip?.tagName).toBe("SECTION");
    expect(strip?.getAttribute("role")).toBe("status");
    expect(strip?.getAttribute("aria-label")).toBe("Git Graph status");
    expect(strip?.getAttribute("aria-live")).toBe("polite");
    expect(strip?.getAttribute("aria-busy")).toBe("false");
    expect(strip?.dataset.state).toBe("ready");
    expect(document.getElementById("statusText")?.textContent).toBe("Ready");
  });

  it("updates busy and error states without replacing the shell", () => {
    renderStatusStrip();

    setStatusStrip("loading", "Refreshing graph");
    expect(document.getElementById("statusStrip")?.dataset.state).toBe("loading");
    expect(document.getElementById("statusStrip")?.getAttribute("aria-busy")).toBe("true");
    expect(document.getElementById("statusText")?.textContent).toBe("Refreshing graph");

    setStatusStrip("action", "Pushing Tag...");
    expect(document.getElementById("statusStrip")?.dataset.state).toBe("action");
    expect(document.getElementById("statusStrip")?.getAttribute("aria-busy")).toBe("true");
    expect(document.getElementById("statusText")?.textContent).toBe("Pushing Tag...");

    setStatusStrip("error", "Unable to push tag");
    expect(document.getElementById("statusStrip")?.dataset.state).toBe("error");
    expect(document.getElementById("statusStrip")?.getAttribute("aria-busy")).toBe("false");
    expect(document.getElementById("statusText")?.textContent).toBe("Unable to push tag");
  });

  it("escapes localized labels before embedding them in status markup", () => {
    renderStatusStrip({
      ...getWebviewLocalizedStrings(),
      statusStrip: 'Status <script>alert("x")</script>',
      statusReady: "Ready <bad>"
    });

    expect(document.querySelector("script")).toBeNull();
    expect(document.getElementById("statusStrip")?.getAttribute("aria-label")).toBe(
      'Status <script>alert("x")</script>'
    );
    expect(document.getElementById("statusText")?.textContent).toBe("Ready <bad>");
  });

  it("renders the extension version on the right of the readiness status", () => {
    renderStatusStrip(getWebviewLocalizedStrings(), "1.2.0");

    const version = document.getElementById("statusVersion");
    expect(version?.textContent).toBe("v1.2.0");
    expect(version?.getAttribute("title")).toContain("1.2.0");
    // A version containing markup must not reach the DOM as HTML.
    renderStatusStrip(getWebviewLocalizedStrings(), "1.2.0<img src=x onerror=alert(1)>");
    expect(document.querySelector("#statusVersion img")).toBeNull();
    expect(document.getElementById("statusVersion")?.textContent).toBe(
      "v1.2.0<img src=x onerror=alert(1)>"
    );
  });

  it("bakes the engine state in, so the first paint already shows it", () => {
    for (const engine of ["active", "off", "unavailable"] as const) {
      renderStatusStrip(getWebviewLocalizedStrings(), "1.2.0", engine);
      expect(document.getElementById("statusStrip")?.dataset.engine).toBe(engine);
    }
  });

  it("groups the indicator and the status text into one focusable hover target", () => {
    renderStatusStrip();

    const summary = document.getElementById("statusSummary");
    expect(summary?.getAttribute("tabindex")).toBe("0");
    expect(summary?.querySelector("#statusIndicator")).not.toBeNull();
    expect(summary?.querySelector("#statusText")).not.toBeNull();
    // The version stays outside: it has its own title and its own hidden menu.
    expect(summary?.querySelector("#statusVersion")).toBeNull();
  });

  it("carries the unavailable-engine note, escaped, for CSS to reveal", () => {
    renderStatusStrip({
      ...getWebviewLocalizedStrings(),
      statusEngineUnavailable: "(engine <b>gone</b>)"
    });

    const note = document.getElementById("statusEngineNote");
    expect(note?.textContent).toBe("(engine <b>gone</b>)");
    expect(note?.querySelector("b")).toBeNull();
    expect(getWebviewLocalizedStrings().statusEngineUnavailable).toBe("(Rust engine unavailable)");
  });

  it("carries the switched-off engine note, escaped, for CSS to reveal", () => {
    renderStatusStrip({
      ...getWebviewLocalizedStrings(),
      statusEngineOff: "(engine <b>off</b>)"
    });

    const note = document.getElementById("statusEngineOffNote");
    expect(note?.textContent).toBe("(engine <b>off</b>)");
    expect(note?.querySelector("b")).toBeNull();
    expect(getWebviewLocalizedStrings().statusEngineOff).toBe("(Rust off)");
  });

  it("updates the engine state without touching the readiness text", () => {
    renderStatusStrip();

    setEngineState("unavailable");
    expect(document.getElementById("statusStrip")?.dataset.engine).toBe("unavailable");
    expect(document.getElementById("statusText")?.textContent).toBe("Ready");
    setEngineState("off");
    expect(document.getElementById("statusStrip")?.dataset.engine).toBe("off");
  });

  it("hides the status strip in first-paint markup when showStatusStrip is false", () => {
    renderStatusStrip(getWebviewLocalizedStrings(), "1.2.0", "active", true);
    expect(document.getElementById("statusStrip")?.hidden).toBe(false);

    renderStatusStrip(getWebviewLocalizedStrings(), "1.2.0", "unavailable", false);
    const strip = document.getElementById("statusStrip");
    expect(strip?.hidden).toBe(true);
    expect(strip?.dataset.engine).toBe("unavailable");

    const css = readWebviewCss();
    const hiddenRule = css.match(/^\.statusStrip\[hidden\] \{[^}]+\}/m)?.[0] ?? "";
    expect(hiddenRule).toContain("display: none;");
  });

  it("snapshots the strip state and mirrors live updates into Settings status elements", () => {
    renderStatusStrip(getWebviewLocalizedStrings(), "1.2.0", "off", false);
    const settingsLine = document.createElement("div");
    settingsLine.id = "settingsStatusLine";
    settingsLine.dataset.state = "ready";
    settingsLine.dataset.engine = "off";
    const settingsText = document.createElement("span");
    settingsText.id = "settingsStatusText";
    settingsLine.appendChild(settingsText);
    document.body.appendChild(settingsLine);

    expect(getStatusStripSnapshot()).toEqual({
      state: "ready",
      engine: "off",
      message: "Ready",
      versionText: "v1.2.0",
      versionTitle: "Version 1.2.0"
    });

    setStatusStrip("loading", "Refreshing graph");
    expect(settingsLine.dataset.state).toBe("loading");
    expect(settingsLine.getAttribute("aria-busy")).toBe("true");
    expect(settingsText.textContent).toBe("Refreshing graph");

    setStatusStrip("error", "<img src=x onerror=alert(1)>");
    expect(settingsLine.dataset.state).toBe("error");
    expect(settingsLine.getAttribute("aria-busy")).toBe("false");
    expect(settingsText.querySelector("img")).toBeNull();
    expect(settingsText.textContent).toBe("<img src=x onerror=alert(1)>");

    setEngineState("unavailable");
    expect(settingsLine.dataset.engine).toBe("unavailable");
  });
});
