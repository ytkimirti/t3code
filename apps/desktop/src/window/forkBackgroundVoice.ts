// oxlint-disable effecttsgo/node-builtin-import -- Same macOS boundary as MacModifierPairShortcutProcess.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import type { BrowserWindow } from "electron";

// The foreground Karabiner rule already owns right Command in T3. Outside T3,
// observe only modifier flags and event counts, never keys or the focused app's text.
const listener = `
ObjC.import("AppKit");
$.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyProhibited);
ObjC.import("CoreGraphics");
ObjC.import("unistd");
const available = () => ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier) !== "com.t3tools.t3code" &&
  !$.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.pais.handy").count;
// All other command, control, shift and option hardware flags, plus Fn.
const otherModifiers = 0x1 | 0x2 | 0x4 | 0x8 | 0x20 | 0x40 | 0x2000 | 0x800000;
const inputs = () => $.CGEventSourceCounterForEventType(0, $.kCGEventKeyDown) +
  $.CGEventSourceCounterForEventType(0, $.kCGEventLeftMouseDown);
let baseline = inputs(), pressed = false, started = 0, holding = false;
let lastTap = 0, interrupted = false;
while ($.getppid() !== 1) {
  const flags = $.CGEventSourceFlagsState(0);
  const down = (flags & 0x10) !== 0;
  const count = inputs();
  if (lastTap && (count !== baseline || (flags & otherModifiers))) {
    console.log("reset");
    lastTap = 0;
  }
  if (down && !pressed && available()) started = Date.now();
  if (started && (count !== baseline || (flags & otherModifiers) || !available())) {
    // A region picker also changes the counters. The renderer knows whether it
    // requested a screenshot, so let it decide and still send the real release.
    if (!holding) started = 0;
    else if (!interrupted) {
      console.log("interrupt");
      interrupted = true;
    }
  }
  // Match the foreground Karabiner tap/hold threshold.
  if (started && down && !holding && Date.now() - started >= 300) {
    holding = true;
    console.log("hold");
  }
  if (!down) {
    if (started) {
      console.log(holding ? "release" : "tap");
      lastTap = holding ? 0 : Date.now();
    }
    started = 0;
    holding = false;
    interrupted = false;
    baseline = count;
  }
  pressed = down;
  delay(0.025);
}`;

export function listenForBackgroundVoice(window: BrowserWindow) {
  const child = NodeChildProcess.spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", listener], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  const send = (action: string) => {
    if (!window.isDestroyed()) window.webContents.send("fork:voice", action);
  };
  const lines = NodeReadline.createInterface({ input: child.stderr });
  lines.on("line", (action) => {
    if (["hold", "tap", "release", "interrupt", "cancel", "reset"].includes(action)) send(action);
  });
  child.on("error", () => send("cancel"));
  child.once("exit", () => send("cancel"));
  window.once("closed", () => child.kill());
}
