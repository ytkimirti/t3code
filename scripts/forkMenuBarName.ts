import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Blanks the bold app name in the macOS menu bar. AppKit titles the app menu with the
 * localized CFBundleName. Info.plist keeps the real one, which Electron needs to find its
 * helper apps, and Finder, the Dock and Cmd-Tab use other names. AppKit ignores an empty string.
 */
export const blankMenuBarName = Effect.fn("blankMenuBarName")(function* (appPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lproj = path.join(appPath, "Contents/Resources/en.lproj");
  yield* fs.makeDirectory(lproj, { recursive: true });
  yield* fs.writeFileString(path.join(lproj, "InfoPlist.strings"), 'CFBundleName = " ";\n');
});
