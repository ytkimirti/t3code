// oxlint-disable effecttsgo/node-builtin-import -- exercise the installed CLI protocol over a real local socket
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { describe, expect, it, vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import type { AcpAdapterV2ExtensionContext } from "@t3tools/provider-acp/server/adapter";
import { openSlackCli, registerSlackCli, runSlackRequest } from "./forkSlackCli.ts";

const command = NodeURL.fileURLToPath(new URL("../../../../scripts/slack.mjs", import.meta.url));
const backend = () => ({ guard: vi.fn(async () => true), post: vi.fn(async () => true) });
const ack = () => Effect.void;
const draft = JSON.stringify({ action: "send", channel_id: "C1", text: "draft" });
const ask =
  (answer: string | null): AcpAdapterV2ExtensionContext["requestUserInput"] =>
  ({ questions }) =>
    Effect.succeed({
      answers: answer === null ? null : { [questions[0]!.id]: answer },
      acknowledgeNativeResponse: Effect.void,
    });

describe("Freehand Slack CLI", () => {
  it("uses the real CLI and submits only the edited draft in the same thread", async () => {
    const fake = backend();
    const acknowledged = vi.fn(ack);
    const cli = await openSlackCli(acknowledged, fake);
    try {
      const runtime = {} as AcpAdapterV2ExtensionContext["runtime"];
      cli.attach(runtime);
      const requestUserInput = vi.fn(ask("edited\nmessage"));
      registerSlackCli({ runtime, requestUserInput });
      const run = (...args: string[]) =>
        NodeUtil.promisify(NodeChildProcess.execFile)(process.execPath, [command, ...args], {
          env: { T3_SLACK_SOCKET: cli.path },
          timeout: 5000,
        });
      expect((await run("send", "D123", "--thread", "12.3", "--text", "draft")).stdout.trim()).toBe(
        "Sent.",
      );
      expect(requestUserInput.mock.calls[0]?.[0].questions[0]).toMatchObject({
        header: "Slack",
        initialAnswer: "draft",
        forkSlack: { kind: "message", target: "D123", inThread: true },
      });
      expect(acknowledged).toHaveBeenCalledOnce();
      expect(fake.post).toHaveBeenCalledExactlyOnceWith("conversations_add_message", {
        channel_id: "D123",
        thread_ts: "12.3",
        text: "edited\nmessage",
      });
      await expect(run("send", "D123", "--text", "draft", "--yes")).rejects.toThrow();
      await expect(run("send", "D123", "--text", " ")).rejects.toThrow();
      expect(fake.post).toHaveBeenCalledOnce();
      const bullets = "- first bullet\n- second bullet";
      await run("send", "C123", "--text", bullets);
      expect(requestUserInput.mock.calls.at(-1)?.[0].questions[0]?.initialAnswer).toBe(bullets);
      await expect(run("send", "C123", "--text", "a", "--text", "b")).rejects.toThrow();
      requestUserInput.mockImplementationOnce(ask("React"));
      await run("react", "C1", "1.2", "-1");
      expect(fake.post).toHaveBeenLastCalledWith("reactions_add", {
        channel_id: "C1",
        timestamp: "1.2",
        emoji: "-1",
      });
    } finally {
      cli.close();
    }
  });
  it("withdraws a pending card when its client closes", async () => {
    const fake = backend();
    const opened = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const cli = await openSlackCli(() => Effect.sync(() => finished.resolve()), fake);
    const socket = NodeNet.createConnection(cli.path);
    try {
      const runtime = {} as AcpAdapterV2ExtensionContext["runtime"];
      cli.attach(runtime);
      registerSlackCli({
        runtime,
        requestUserInput: ({ withdrawn }) => {
          opened.resolve();
          return Effect.as(withdrawn!, { answers: null, acknowledgeNativeResponse: Effect.void });
        },
      });
      socket.write(draft + "\n");
      await opened.promise;
      socket.destroy();
      await finished.promise;
      expect(fake.post).not.toHaveBeenCalled();
    } finally {
      socket.destroy();
      cli.close();
    }
  });
  it("fails closed on guard failure, cancel, empty edit, lost client or interrupted approval", async () => {
    const fake = backend();
    for (const answer of [null, "Don't send", " "])
      expect((await runSlackRequest(draft, () => true, ask(answer), ack, fake)).ok).toBe(false);
    const connected = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    expect((await runSlackRequest(draft, connected, ask("ok"), ack, fake)).ok).toBe(false);
    fake.guard.mockResolvedValueOnce(false);
    const prompt = vi.fn(ask("ok"));
    await runSlackRequest(draft, () => true, prompt, ack, fake);
    expect(prompt).not.toHaveBeenCalled();
    await expect(
      runSlackRequest(
        draft,
        () => true,
        () => Effect.interrupt,
        ack,
        fake,
      ),
    ).rejects.toThrow();
    for (const input of [
      { action: "send", channel_id: "C1", text: "hello", blocks: [] },
      { action: "mark-read", channel_id: "C1", text: "hello" },
      { action: "constructor" },
    ])
      await expect(
        runSlackRequest(JSON.stringify(input), () => true, prompt, ack, fake),
      ).rejects.toThrow();
    expect(fake.post).not.toHaveBeenCalled();
  });
  it("requires the correct reaction decision and lets only mark-read skip the card", async () => {
    const fake = backend();
    const prompt = vi.fn(ask("React"));
    const input = { channel_id: "C1", timestamp: "1.2", emoji: "eyes" };
    const call = (action: string, answer: typeof prompt = prompt) =>
      runSlackRequest(JSON.stringify({ action, ...input }), () => true, answer, ack, fake);
    await call("react");
    await call("unreact");
    expect(fake.post).toHaveBeenCalledExactlyOnceWith("reactions_add", input);
    await call("unreact", vi.fn(ask("Remove")));
    expect(fake.post).toHaveBeenLastCalledWith("reactions_remove", input);
    const mark = JSON.stringify({ action: "mark-read", channel_id: "C1", ts: "1.2" });
    await runSlackRequest(mark, () => true, prompt, ack, fake);
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(fake.guard).toHaveBeenCalledTimes(3);
    expect(fake.post).toHaveBeenLastCalledWith("conversations_mark", {
      channel_id: "C1",
      ts: "1.2",
    });
  });
});
