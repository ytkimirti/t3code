import type { App, IpcMain } from "electron";

// The Mac updater reads only the process id and time. Coalesce bursts (especially
// pointer motion) and round up so the updater never counts a partial second as idle.
export function trackForkActivity(
  app: App,
  ipc: IpcMain,
  now: () => number,
  write: (time: number) => void,
) {
  let last = -1;
  const mark = () => {
    const second = Math.floor(now() / 1000);
    if (second === last) return;
    last = second;
    write(second + 1);
  };
  mark();
  app.on("browser-window-focus", mark);
  app.on("web-contents-created", (_, contents) => {
    contents.on("input-event", (_, input) => {
      if (input.type === "mouseMove" && !contents.isFocused()) return;
      if (input.type !== "mouseEnter" && input.type !== "mouseLeave") mark();
    });
    contents.on("before-input-event", mark);
  });
  ipc.on("fork:activity", mark);
}
