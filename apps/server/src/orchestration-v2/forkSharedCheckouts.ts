import * as Effect from "effect/Effect";

// Fork: locks only the project folder's checkout. Locking every repository inside it, as upstream
// does, ran dozens of Git processes before each turn. A branch switch there can overlap a start.
// `paths` stays undefined so the start does not retry to lock folders outside this checkout.
export const forkSharedCheckoutRoots = <E, R>(
  workspaceRoot: string,
  repositoryRoot: (cwd: string) => Effect.Effect<string | null, E, R>,
): Effect.Effect<{ readonly paths: undefined; readonly roots: readonly [string] }, never, R> =>
  repositoryRoot(workspaceRoot).pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((root) => ({ paths: undefined, roots: [root ?? workspaceRoot] as const })),
  );
