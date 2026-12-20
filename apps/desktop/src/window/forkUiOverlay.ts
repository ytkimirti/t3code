// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Runs synchronously before protocol registration, outside any Effect fiber.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

// Fork: web-only patches ship without an app update. scripts/fork-ui-overlay.sh uploads an
// apps/web build and points the <baseDir>/fork-ui/current symlink at it; while its overlay.json
// names this exact app version, the app serves that build and reloads its windows on each swap.
// The resolved build stays in use until the reload, so open windows never mix two builds.
let activeDirectory: string | null = null;
let activeManifest: string | null = null;

function readOverlay(link: string, appVersion: string) {
  try {
    const directory = NodeFS.realpathSync(link);
    const manifest = NodeFS.readFileSync(NodePath.join(directory, "overlay.json"), "utf8");
    if ((JSON.parse(manifest) as { appVersion?: unknown }).appVersion !== appVersion) return null;
    if (!NodeFS.statSync(NodePath.join(directory, "index.html")).isFile()) return null;
    return { directory, manifest };
  } catch {
    return null;
  }
}

export function forkClientAssetDirectory(bundledDirectory: string): string {
  return activeDirectory ?? bundledDirectory;
}

export function scheduleOverlayReload(apply: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let protectedUntil = 0;
  const attempt = () => {
    const remaining = protectedUntil - performance.now();
    if (remaining > 0) timer = setTimeout(attempt, Math.ceil(remaining));
    else apply();
  };
  return {
    activity() {
      // Match the Mac updater. Background windows can throttle a 15s heartbeat to once a minute.
      protectedUntil = performance.now() + 120_000;
    },
    changed() {
      clearTimeout(timer);
      timer = setTimeout(attempt, 300);
    },
  };
}

export function forkStartUiOverlay(input: {
  readonly baseDir: string;
  readonly appVersion: string;
  readonly desktopOrigin: string;
}): void {
  const root = NodePath.join(input.baseDir, "fork-ui");
  const current = NodePath.join(root, "current");
  const refresh = () => {
    const overlay = readOverlay(current, input.appVersion);
    const manifest = overlay?.manifest ?? null;
    if (manifest === activeManifest) return false;
    activeDirectory = overlay?.directory ?? null;
    activeManifest = manifest;
    // Several deployments can arrive while a recording keeps this build in use.
    try {
      NodeFS.writeFileSync(
        NodePath.join(root, "serving"),
        activeDirectory ? NodePath.basename(activeDirectory) : "",
      );
    } catch {
      // A read-only installation can still serve the overlay.
    }
    return true;
  };
  refresh();
  try {
    NodeFS.mkdirSync(root, { recursive: true });
    const reload = scheduleOverlayReload(() => {
      if (!refresh()) return;
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        const contents = window.webContents;
        if (!contents.isDestroyed() && contents.getURL().startsWith(input.desktopOrigin)) {
          contents.reload();
        }
      }
    });
    Electron.ipcMain.on("fork:activity", reload.activity);
    NodeFS.watch(root, reload.changed).on("error", () => undefined);
  } catch {
    // Without a watcher, swaps apply on the next launch.
  }
}
