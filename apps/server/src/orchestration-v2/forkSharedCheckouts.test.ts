import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { forkSharedCheckoutRoots } from "./forkSharedCheckouts.ts";

it.effect.each([
  { label: "the enclosing repository", found: Effect.succeed("/repo"), root: "/repo" },
  { label: "a folder of repositories", found: Effect.succeed(null), root: "/repo/projects" },
  { label: "a failed Git check", found: Effect.fail("git"), root: "/repo/projects" },
])("locks one checkout after one Git check: $label", ({ found, root }) =>
  Effect.gen(function* () {
    const checked: Array<string> = [];
    const shared = yield* forkSharedCheckoutRoots(
      "/repo/projects",
      (cwd): Effect.Effect<string | null, string> => {
        checked.push(cwd);
        return found;
      },
    );
    assert.deepStrictEqual(checked, ["/repo/projects"]);
    assert.deepStrictEqual(shared, { paths: undefined, roots: [root] });
  }),
);
