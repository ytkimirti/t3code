import { assert, describe, it } from "@effect/vitest";

import {
  buildRuntimeInstructions,
  PULL_REQUEST_LINKING_INSTRUCTIONS,
} from "./runtimeInstructions.ts";

describe("buildRuntimeInstructions", () => {
  it("keeps folders out of the prompt without dropping runtime instructions", () => {
    const base = { runtimeMode: "full-access", interactionMode: "default" } as const;
    const single = buildRuntimeInstructions({ harness: "Codex" });
    assert.equal(
      single,
      `${buildRuntimeInstructions({ harness: "Codex", pullRequestLinking: false })}\n\n${PULL_REQUEST_LINKING_INSTRUCTIONS}`,
    );
    assert.equal(
      buildRuntimeInstructions({ harness: "Codex", runtimePolicy: { ...base, cwd: "/work/app" } }),
      single,
    );

    for (const agentFeedback of ["auto", "off"] as const) {
      const runtime = { harness: "Freehand", agentFeedback };
      assert.equal(
        buildRuntimeInstructions({
          ...runtime,
          runtimePolicy: {
            ...base,
            cwd: "/work/app",
            workspace: {
              folders: [{ name: "api", path: "/work/api", isGitRepository: true }],
              extraRoots: ["/work/api"],
            },
          },
        }),
        buildRuntimeInstructions(runtime),
      );
    }
  });
});
