// SPDX-License-Identifier: AGPL-3.0-or-later

import type { EngineComponentStatus } from "@/types";

export type StatusStripState = "ready" | "loading" | "action" | "error";

export type StatusStripSnapshot = {
  state: StatusStripState;
  engine: EngineComponentStatus["state"];
  message: string;
  versionText: string;
  versionTitle: string;
};

function parseStatusStripState(value: string | undefined): StatusStripState {
  if (value === "loading" || value === "action" || value === "error") return value;
  return "ready";
}

function parseEngineState(value: string | undefined): EngineComponentStatus["state"] {
  if (value === "off" || value === "unavailable") return value;
  return "active";
}

export function getStatusStripSnapshot(): StatusStripSnapshot {
  const strip = document.getElementById("statusStrip");
  const text = document.getElementById("statusText");
  const version = document.getElementById("statusVersion");
  return {
    state: parseStatusStripState(strip?.dataset.state),
    engine: parseEngineState(strip?.dataset.engine),
    message: text?.textContent ?? "",
    versionText: version?.textContent ?? "",
    versionTitle: version?.getAttribute("title") ?? ""
  };
}

export function setStatusStrip(state: StatusStripState, message: string): void {
  const strip = document.getElementById("statusStrip");
  const text = document.getElementById("statusText");
  if (strip === null || text === null) return;

  const busy = state === "loading" || state === "action" ? "true" : "false";
  strip.dataset.state = state;
  strip.setAttribute("aria-busy", busy);
  text.textContent = message;

  const settingsLine = document.getElementById("settingsStatusLine");
  const settingsText = document.getElementById("settingsStatusText");
  if (settingsLine !== null && settingsText !== null) {
    settingsLine.dataset.state = state;
    settingsLine.setAttribute("aria-busy", busy);
    settingsText.textContent = message;
  }
}

/**
 * Whether the strip still shows this state and message — so work that set it
 * can put "Ready" back without overwriting whatever started in between.
 */
export function statusStripShows(state: StatusStripState, message: string): boolean {
  const strip = document.getElementById("statusStrip");
  const text = document.getElementById("statusText");
  return strip?.dataset.state === state && text?.textContent === message;
}

/**
 * Record the engine's state on the strip. Styling keys off it: a ready strip
 * over an unavailable engine shows the amber indicator and the "Rust engine
 * unavailable" note, and over one switched off by the backend setting the
 * hollow indicator and the "Rust off" note, while every busy and
 * error state keeps its own look.
 */
export function setEngineState(state: EngineComponentStatus["state"]): void {
  const strip = document.getElementById("statusStrip");
  if (strip !== null) strip.dataset.engine = state;

  const settingsLine = document.getElementById("settingsStatusLine");
  if (settingsLine !== null) settingsLine.dataset.engine = state;
}
