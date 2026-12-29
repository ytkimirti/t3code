import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";
import { findTalkProject, latestTalkThread, ReplyReader, talkMessage } from "./talkThread";

type Items = OrchestrationV2ThreadProjection["visibleTurnItems"];

const items = (...messages: ReadonlyArray<readonly [id: string, text: string, streaming?: true]>) =>
  messages.map(([messageId, text, streaming]) => ({
    item: { type: "assistant_message", messageId, text, streaming: streaming === true },
  })) as unknown as Items;

describe("ReplyReader", () => {
  it("reads new messages sentence by sentence and never the history", () => {
    const reader = new ReplyReader(false);
    expect(reader.read(items(["a", "Old."]))).toEqual([]);
    expect(reader.read(items(["a", "Old."], ["b", "Looking now. Fou", true]))).toEqual([
      { id: "b", text: "Looking now. " },
    ]);
    expect(reader.read(items(["a", "Old."], ["b", "Looking now. Found it."]))).toEqual([
      { id: "b", text: "Found it." },
    ]);
    expect(reader.read(items(["a", "Old."], ["b", "Looking now. Found it."]))).toEqual([]);
  });

  it("stays silent when older pages load above", () => {
    const reader = new ReplyReader(false);
    reader.read(items(["b", "Old."]));
    expect(reader.read(items(["a", "Older."], ["b", "Old."], ["c", "New."]))).toEqual([
      { id: "c", text: "New." },
    ]);
  });

  it("speaks the first reply of a new thread", () => {
    expect(new ReplyReader(true).read(items(["a", "Hello."]))).toEqual([
      { id: "a", text: "Hello." },
    ]);
  });

  it("drops the rest of a reply that was cut off, but not the next one", () => {
    const reader = new ReplyReader(true);
    reader.read(items(["a", "One. Tw", true]));
    reader.drop();
    expect(reader.read(items(["a", "One. Two."], ["b", "Next."]))).toEqual([
      { id: "b", text: "Next." },
    ]);
  });
});

it("finds the Talk project and its latest open thread", () => {
  expect(findTalkProject([{ title: "Web" }, { title: " talk " }])).toEqual({ title: " talk " });
  expect(findTalkProject([{ title: "Talks" }])).toBeNull();
  const thread = (id: string, latestUserMessageAt: string | null, archivedAt: string | null) => ({
    id,
    latestUserMessageAt,
    archivedAt,
    createdAt: "2026-12-01T00:00:00Z",
  });
  expect(
    latestTalkThread([
      thread("old", "2026-12-02T00:00:00Z", null),
      thread("new", "2026-12-04T00:00:00Z", null),
      thread("archived", "2026-12-05T00:00:00Z", "2026-12-05T01:00:00Z"),
      thread("empty", null, null),
    ])?.id,
  ).toBe("new");
  expect(latestTalkThread([])).toBeNull();
});

it("tells the agent what was read out since the last message", () => {
  expect(talkMessage("Yes.", [])).toBe("Yes.");
  expect(talkMessage("Yes.", ["one", "two"])).toBe(
    "Yes.\n\n[Read out to me since my last message:\n- one\n- two]",
  );
});
