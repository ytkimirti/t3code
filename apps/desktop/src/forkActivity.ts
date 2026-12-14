import type { App, IpcMain } from "electron";

// Keep capture and input times separate: typing must not cancel a recording guard.
// Round up and coalesce each signal to one write per second.
export function trackForkActivity(
  app: App,
  ipc: IpcMain,
  now: () => number,
  write: (protectedAt: number, inputAt: number) => void,
) {
  let protectedAt = 0;
  let inputAt = 0;
  const mark = () => {
    const time = Math.floor(now() / 1000) + 1;
    if (time === protectedAt) return;
    protectedAt = time;
    write(protectedAt, inputAt);
  };
  const input = () => {
    const time = Math.floor(now() / 1000) + 1;
    if (time === inputAt) return;
    inputAt = time;
    write(protectedAt, inputAt);
  };
  mark();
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
    contents.on("input-event", (_, event) => {
      if (event.type === "mouseDown" || event.type === "mouseUp") input();
    });
    contents.on("before-input-event", input);
  });
  ipc.on("fork:activity", mark);
}
