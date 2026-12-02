import * as Electron from "electron";

// The fork is self-signed, so macOS keys keychain approval to each build's code hash and asks
// for the login password after every update. Chromium's mock keychain keeps safeStorage off it;
// the switch only exists on macOS, so other platforms ignore it.
Electron.app.commandLine.appendSwitch("use-mock-keychain");
