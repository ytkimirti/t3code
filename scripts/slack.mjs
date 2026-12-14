#!/usr/bin/env node
// A client only. The T3 session owns both the approval and the Slack connection.
import * as NodeNet from "node:net";
import * as NodeUtil from "node:util";
import * as NodeFS from "node:fs";

const usage = `Usage:
  slack send CHANNEL_ID [--thread TS] --text 'draft'   (or --stdin)
  slack react CHANNEL_ID TS EMOJI
  slack unreact CHANNEL_ID TS EMOJI
  slack mark-read CHANNEL_ID [TS]

Send and reactions wait for your approval in T3 Code. Only mark-read acts immediately.
Use a Slack channel or DM ID and a message timestamp like 1234567890.123456.`;

function parse() {
  const args = process.argv.slice(2);
  // Reactions have only positional arguments, including Slack's -1 emoji.
  const {
    positionals: [action, channel_id, timestamp, emoji, ...extra],
    values,
  } = NodeUtil.parseArgs({
    args: ["react", "unreact"].includes(args[0]) ? ["--", ...args] : args,
    allowPositionals: true,
    options: { thread: { type: "string" }, text: { type: "string" }, stdin: { type: "boolean" } },
  });
  const ts = /^\d+\.\d+$/;
  if (
    !channel_id ||
    !/^[CDG][A-Z0-9]+$/.test(channel_id) ||
    extra.length ||
    (timestamp !== undefined && !ts.test(timestamp))
  )
    return;
  if (action === "send") {
    if (
      timestamp !== undefined ||
      (values.thread !== undefined && !ts.test(values.thread)) ||
      (values.text !== undefined) === !!values.stdin
    )
      return;
    const text = values.stdin ? NodeFS.readFileSync(0, "utf8") : values.text;
    if (text.trim()) return { action, channel_id, text, thread_ts: values.thread };
  } else if (!Object.keys(values).length) {
    if (action === "mark-read" && emoji === undefined) return { action, channel_id, ts: timestamp };
    if ((action === "react" || action === "unreact") && emoji && !emoji.startsWith("--"))
      return { action, channel_id, timestamp, emoji: emoji.replace(/^:|:$/g, "") };
  }
}

async function main() {
  if (process.argv.length === 3 && ["--help", "-h"].includes(process.argv[2]))
    return console.log(usage);
  let request;
  try {
    request = parse();
  } catch {
    /* Invalid arguments or unreadable stdin. */
  }
  if (!request) throw new Error(usage);
  if (!process.env.T3_SLACK_SOCKET)
    throw new Error("Requires a Freehand session in T3 Code with Slack CLI support. Nothing sent.");
  const socket = NodeNet.createConnection(process.env.T3_SLACK_SOCKET);
  let response = "";
  try {
    socket.setEncoding("utf8");
    socket.write(JSON.stringify(request) + "\n");
    for await (const chunk of socket) response += chunk;
    const result = JSON.parse(response);
    if (typeof result.message !== "string") throw new Error();
    console.log(result.message);
    if (result.ok !== true) process.exitCode = 1;
  } catch {
    throw new Error("Lost the T3 Slack connection. Check Slack before retrying.");
  } finally {
    socket.destroy();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
