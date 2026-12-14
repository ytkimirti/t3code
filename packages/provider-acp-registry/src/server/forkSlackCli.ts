// oxlint-disable effecttsgo/node-builtin-import -- local fork: session-scoped Unix socket and the user's existing Slack connector
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import type {
  AcpAdapterV2ExtensionContext,
  AcpAdapterV2RuntimeInput,
} from "@t3tools/provider-acp/server/adapter";
import {
  forkSlackSendDecision,
  forkSlackSendQuestion,
  readForkSlackCardFile,
} from "@t3tools/provider-core/server/forkSlackSend";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const channel_id = Schema.String.check(Schema.isPattern(/^[CDG][A-Z0-9]+$/));
const timestamp = Schema.String.check(Schema.isPattern(/^\d+\.\d+$/));
const request = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("send"),
    channel_id,
    text: Schema.NonEmptyString,
    thread_ts: Schema.optional(timestamp),
  }),
  Schema.Struct({
    action: Schema.Literals(["react", "unreact"]),
    channel_id,
    timestamp,
    emoji: Schema.String.check(Schema.isPattern(/^[a-z0-9_+'-]+(::skin-tone-[2-6])?$/)),
  }),
  Schema.Struct({
    action: Schema.Literal("mark-read"),
    channel_id,
    ts: Schema.optional(timestamp),
  }),
]);
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(request), {
  onExcessProperty: "error",
});
const tools = {
  send: "conversations_add_message",
  react: "reactions_add",
  unreact: "reactions_remove",
  "mark-read": "conversations_mark",
};
type Input = Record<string, unknown>;
type Result = { ok: boolean; message: string };

// The guard validates the destination and gathers card context. "ask" is never consent.
function guard(id: string, name: string, input: Input): Promise<boolean> {
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      "/bin/bash",
      [NodePath.join(NodeOS.homedir(), ".claude/hooks/slack-send-guard.sh")],
      { timeout: 60000 },
      (error, stdout) => {
        if (error) return resolve(false);
        try {
          resolve(JSON.parse(stdout)?.hookSpecificOutput?.permissionDecision === "ask");
        } catch {
          resolve(false);
        }
      },
    );
    child.stdin?.on("error", () => resolve(false));
    child.stdin?.end(JSON.stringify({ tool_use_id: id, tool_name: name, tool_input: input }));
  });
}

// Use the same private stdio connector as the Claude card. No server is registered
// with the agent, and neither credentials nor the connector response go to the CLI.
async function post(name: string, input: Input): Promise<boolean> {
  const child = NodeChildProcess.spawn(
    "/bin/bash",
    [
      "-ec",
      `set -a; . "$HOME/.config/slack-mcp/env"; set +a
export SLACK_MCP_ADD_MESSAGE_TOOL=true SLACK_MCP_REACTION_TOOL=true SLACK_MCP_MARK_TOOL=true
exec "$HOME/.local/bin/slack-mcp-server" --transport stdio --enabled-tools "$1"`,
      "slack",
      name,
    ],
    { stdio: ["pipe", "pipe", "ignore"], timeout: 30000 },
  );
  const lines = NodeReadline.createInterface({ input: child.stdout });
  child.on("error", () => lines.close());
  child.stdin.on("error", () => lines.close());
  const write = (method: string, params: Input, id?: number) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
  try {
    write(
      "initialize",
      {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "slack-cli", version: "1" },
      },
      1,
    );
    let called = false;
    for await (const line of lines) {
      const reply = JSON.parse(line);
      if (reply.error) return false;
      if (!called && reply.id === 1 && reply.result?.protocolVersion) {
        called = true;
        write("notifications/initialized", {});
        write("tools/call", { name, arguments: input }, 2);
      } else if (called && reply.id === 2)
        return Array.isArray(reply.result?.content) && !reply.result.isError;
    }
    return false;
  } finally {
    lines.close();
    child.kill();
  }
}

type Ask = AcpAdapterV2ExtensionContext["requestUserInput"];
type Ack = NonNullable<AcpAdapterV2RuntimeInput["onOutgoingResponse"]>;
const unavailable = { ok: false, message: "Slack approval unavailable. Nothing sent." };
const unknown = {
  ok: false,
  message: "Slack did not confirm the action. Check Slack before retrying.",
};

export async function runSlackRequest(
  line: string,
  connected: () => boolean,
  ask: Ask,
  ack: Ack,
  backend = { guard, post },
  withdrawn?: Effect.Effect<void>,
): Promise<Result> {
  const { action, ...input } = decode(line);
  const name = tools[action];
  let approved: Input = input;
  if (action !== "mark-read") {
    const id = `slack-${NodeCrypto.randomUUID()}`;
    const tool = `mcp__slack__${name}`;
    if (!(await backend.guard(id, tool, input))) return unavailable;
    const card = forkSlackSendQuestion(tool, input, () => {
      const file = readForkSlackCardFile(id);
      return {
        ...(file.channelId === input.channel_id ? file : {}),
        channelId: input.channel_id,
        inThread: "thread_ts" in input,
      };
    });
    if (!card || !connected()) return unavailable;
    const answers = await Effect.runPromise(
      ask(
        {
          nativeItemId: id,
          nativeRequestId: id,
          questions: [card.question],
          ...(withdrawn ? { withdrawn } : {}),
        },
        { method: "slack", requestId: id },
      ).pipe(
        Effect.flatMap((reply) => Effect.as(reply.acknowledgeNativeResponse, reply.answers)),
        // The local client, not the ACP transport, owns this request's response.
        Effect.ensuring(ack(id)),
      ),
    );
    const decision = forkSlackSendDecision(card, input, answers ?? {}, answers === null);
    if (!decision.allow) return { ok: false, message: decision.message };
    approved = decision.updatedInput;
  }
  if (!connected()) return unavailable;
  try {
    if (await backend.post(name, approved))
      return {
        ok: true,
        message:
          action === "send"
            ? "Sent."
            : action === "mark-read"
              ? "Marked read."
              : action === "react"
                ? "Reacted."
                : "Reaction removed.",
      };
  } catch {
    /* Never retry a write with an unknown outcome. */
  }
  return unknown;
}

const sessions = new WeakMap<AcpAdapterV2ExtensionContext["runtime"], { ask?: Ask }>();
export const registerSlackCli = ({
  runtime,
  requestUserInput,
}: Pick<AcpAdapterV2ExtensionContext, "runtime" | "requestUserInput">) => {
  const session = sessions.get(runtime);
  if (session) session.ask = requestUserInput;
};

export async function openSlackCli(ack: Ack, backend = { guard, post }) {
  const session: { ask?: Ask } = {};
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-slack-"));
  const path = NodePath.join(directory, "cli");
  const clients = new Set<NodeNet.Socket>();
  const server = NodeNet.createServer((socket) => {
    clients.add(socket);
    socket.on("close", () => clients.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(10000, () => socket.destroy());
    socket.setEncoding("utf8");
    let line = "";
    const receive = (chunk: string) => {
      line += chunk;
      if (line.length > 65536) return socket.destroy();
      if (!line.includes("\n")) return;
      socket.off("data", receive);
      socket.setTimeout(0);
      const finish = (result: Result) => socket.end(JSON.stringify(result));
      if (!session.ask) return finish(unavailable);
      const closed = Promise.withResolvers<void>();
      socket.once("close", () => closed.resolve());
      void runSlackRequest(
        line,
        () => !socket.destroyed && !socket.readableEnded,
        session.ask,
        ack,
        backend,
        Effect.promise(() => closed.promise),
      ).then(finish, () => finish(unavailable));
    };
    socket.on("data", receive);
  });
  const close = () => {
    for (const socket of clients) socket.destroy();
    server.close();
    NodeFS.rmdirSync(directory);
  };
  try {
    await new Promise<void>((resolve, reject) =>
      server.once("error", reject).listen(path, resolve),
    );
  } catch (error) {
    close();
    throw error;
  }
  return {
    path,
    close,
    attach: (runtime: AcpAdapterV2ExtensionContext["runtime"]) => sessions.set(runtime, session),
  };
}
