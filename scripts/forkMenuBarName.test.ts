import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { blankMenuBarName } from "./forkMenuBarName.ts";

it.effect("localizes the bundle name to a space and leaves Info.plist alone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const app = yield* fs.makeTempDirectoryScoped({ prefix: "menu-name-" });
    yield* blankMenuBarName(app);
    assert.deepStrictEqual(yield* fs.readDirectory(path.join(app, "Contents")), ["Resources"]);
    assert.strictEqual(
      yield* fs.readFileString(path.join(app, "Contents/Resources/en.lproj/InfoPlist.strings")),
      'CFBundleName = " ";\n',
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
