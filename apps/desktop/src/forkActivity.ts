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
  // Native macOS file and folder sheets receive input outside the web contents.
  app.on("browser-window-created", (_, window) => {
    let sheet: ReturnType<typeof setInterval> | undefined;
    const end = () => {
      if (sheet === undefined) return;
      clearInterval(sheet);
      sheet = undefined;
      mark();
    };
    window.on("sheet-begin", () => {
      mark();
      // oxlint-disable-next-line effecttsgo/global-timers -- Native sheet callbacks run outside the Effect runtime and own the timer until dismissal.
      sheet ??= setInterval(mark, 15_000);
    });
    window.on("sheet-end", end);
    window.once("closed", end);
  });
  app.on("web-contents-created", (_, contents) => {
    contents.on("input-event", (_, input) => {
      if (input.type === "mouseMove" && !contents.isFocused()) return;
      if (input.type !== "mouseEnter" && input.type !== "mouseLeave") mark();
    });
    contents.on("before-input-event", mark);
  });
  ipc.on("fork:activity", mark);
}
