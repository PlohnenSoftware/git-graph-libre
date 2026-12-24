// SPDX-License-Identifier: AGPL-3.0-or-later

import { type ChildProcess, spawn } from "node:child_process";

/**
 * Ends a child and everything it started. Off Windows the child must lead its
 * own process group (spawn it `detached`), so one `SIGKILL` to the negative pid
 * takes the group. On Windows `kill()` ends only the direct child, so `taskkill /T`
 * walks the tree; it runs from the system directory, never through `PATH`.
 */
export function killProcessTree(
  child: Pick<ChildProcess, "pid" | "kill">,
  platform: NodeJS.Platform = process.platform,
  start: typeof spawn = spawn
): void {
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    if (platform === "win32") {
      const root = process.env.SystemRoot ?? String.raw`C:\Windows`;
      const killer = start(
        String.raw`${root}\System32\taskkill.exe`,
        ["/pid", String(pid), "/T", "/F"],
        {
          stdio: "ignore",
          windowsHide: true
        }
      );
      killer.on("error", () => child.kill());
      return;
    }
    process.kill(-pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}
