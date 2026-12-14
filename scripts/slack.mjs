#!/usr/bin/env node
// A client only. The T3 session owns both the approval and the Slack connection.
import * as NodeNet from "node:net";
import * as NodeFS from "node:fs";

const usage = `Usage:
  slack send CHANNEL_ID [--thread TS] --text 'draft'   (or --stdin)
  slack react CHANNEL_ID TS EMOJI
  slack unreact CHANNEL_ID TS EMOJI
  slack mark-read CHANNEL_ID [TS]

Send and reactions wait for your approval in T3 Code. Only mark-read acts immediately.
Use a Slack channel or DM ID and a message timestamp like 1234567890.123456.`;

function parse() {
  const [action, channel_id, ...args] = process.argv.slice(2);
  const ts = /^\d+\.\d+$/;
  if (!channel_id || !/^[CDG][A-Z0-9]+$/.test(channel_id)) return;
  if (action === "mark-read" && (args.length === 0 || (args.length === 1 && ts.test(args[0]))))
    return { action, channel_id, ts: args[0] };
  if ((action === "react" || action === "unreact") && args.length === 2 && ts.test(args[0])) {
    const emoji = args[1].replace(/^:|:$/g, "");
    if (emoji && !emoji.startsWith("--")) return { action, channel_id, timestamp: args[0], emoji };
  }
  if (action !== "send") return;
  // Consume each flag's value literally: drafts can start with bullets or look like flags.
  let thread_ts, draft;
  while (args.length) {
    const flag = args.shift();
    if (flag === "--stdin" && draft === undefined) draft = null;
    else if (flag === "--text" && draft === undefined && args.length) draft = args.shift();
    else if (flag.startsWith("--text=") && draft === undefined) draft = flag.slice(7);
    else if (flag === "--thread" && thread_ts === undefined && ts.test(args[0]))
      thread_ts = args.shift();
    else if (flag.startsWith("--thread=") && thread_ts === undefined && ts.test(flag.slice(9)))
      thread_ts = flag.slice(9);
    else return;
  }
  const text = draft === null ? NodeFS.readFileSync(0, "utf8") : draft;
  if (text?.trim()) return { action, channel_id, text, thread_ts };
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
