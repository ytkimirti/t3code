import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import type {
  BackgroundThreadMemory,
  BackgroundThreadSnapshot,
} from "../components/backgroundThreadAnnouncement";
import { finalMessage, requestText, talkNotice, talkThreadEvent } from "./talkAnnouncer";

const snapshot = (change: Partial<BackgroundThreadSnapshot> = {}): BackgroundThreadSnapshot => ({
  key: "t1",
  title: "Fix login",
  request: null,
  requestId: null,
  runId: RunId.make("r1"),
  runStatus: "running",
  activeRunId: RunId.make("r1"),
  snoozed: false,
  ...change,
});

/** Feeds snapshots in order and returns each one's event. */
function events(...snapshots: ReadonlyArray<BackgroundThreadSnapshot>) {
  let memory: BackgroundThreadMemory = new Map();
  return snapshots.map((next) => {
    const result = talkThreadEvent(memory, next);
    memory = result.memory;
    return result.event;
  });
}

const done = { activeRunId: null, runStatus: "completed" } as const;

describe("talkThreadEvent", () => {
  it("reports an ending once and never the first sighting", () => {
    expect(events(snapshot(done))).toEqual([null]);
    expect(events(snapshot(), snapshot(done), snapshot(done))).toEqual([null, "completed", null]);
    expect(events(snapshot(), snapshot({ ...done, runStatus: "failed" }))).toEqual([
      null,
      "failed",
    ]);
  });

  it("stays quiet about a turn the user stopped", () => {
    expect(events(snapshot(), snapshot({ ...done, runStatus: "interrupted" }))).toEqual([
      null,
      null,
    ]);
  });

  it("reports each question", () => {
    expect(
      events(
        snapshot(),
        snapshot({ request: "input", requestId: "q1" }),
        snapshot({ request: "input", requestId: "q1" }),
        snapshot({ request: "input", requestId: "q2" }),
      ),
    ).toEqual([null, "input", null, "input"]);
  });
});

const ref = scopeThreadRef(EnvironmentId.make("dev"), ThreadId.make("t1"));

describe("talkNotice", () => {
  it("says the result's first sentence and names the thread for the agent", () => {
    const done = talkNotice("Fix login", ref, "completed", "**Login works.** Details follow.");
    expect(done).toEqual({
      title: "Fix login",
      text: "Fix login is done.\nLogin works.",
      note: '"Fix login" (thread t1, environment dev) is done: Login works.',
    });
    expect(talkNotice("Fix login", ref, "failed", null).text).toBe("Fix login failed.\n");
  });

  it("reads the question", () => {
    const requests = {
      approvals: [],
      userInputs: [
        {
          questions: [
            { question: "Which branch?", options: [{ label: "main" }, { label: "next" }] },
          ],
        },
      ],
    } as unknown as PendingThreadRequests;
    const question = requestText(requests, "input");
    expect(question).toBe("Which branch? Options: main, or next.");
    expect(talkNotice("Fix login", ref, "input", question).note).toBe(
      '"Fix login" (thread t1, environment dev) has a question: Which branch? Options: main, or next.',
    );
    expect(requestText(requests, "approval")).toBeNull();
  });
});

describe("finalMessage", () => {
  const run = RunId.make("r2");
  const projection = (completedAt: unknown, ...items: ReadonlyArray<readonly [string, string]>) =>
    ({
      runs: [{ id: run, completedAt }],
      visibleTurnItems: items.map(([runId, text]) => ({
        item: { type: "assistant_message", runId, text },
      })),
    }) as unknown as Parameters<typeof finalMessage>[0];

  it("waits for the ended run, then takes its last message", () => {
    expect(finalMessage(null, run)).toBeNull();
    expect(finalMessage(projection(null, ["r2", "Looking."]), run)).toBeNull();
    expect(finalMessage(projection("now", ["r2", "Looking."], ["r2", "Fixed."]), run)).toBe(
      "Fixed.",
    );
  });

  it("does not read an older run's message as this one's", () => {
    expect(finalMessage(projection("now", ["r1", "Old."]), run)).toBe("");
  });
});
