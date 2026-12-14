// oxlint-disable effecttsgo/node-builtin-import -- writes the card file the permission callback reads synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  forkSlackSendDecision,
  forkSlackSendQuestion,
  isForkSlackSendQuestionSet,
  readForkSlackCardFile,
} from "./forkSlackSend.ts";

const TOOL = "mcp__slack__conversations_add_message";

describe("forkSlackSendQuestion", () => {
  it("ignores other tools without reading the file", () => {
    expect(
      forkSlackSendQuestion("Bash", { command: "ls" }, () => {
        throw new Error("read");
      }),
    ).toBeUndefined();
  });

  it("prefills the message and draws the conversation", () => {
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C123", text: "hello\nteam" }, () => ({
      channelId: "C123",
      target: "#dx-team",
      inThread: true,
      me: { name: "Yusuf" },
      context: [{ author: "Arda", text: "ping <@U1>", ts: "1.1" }],
      mentions: { "<@U1>": "@Yusuf" },
    }));
    expect(card?.question.initialAnswer).toBe("hello\nteam");
    expect(card?.question.question).toContain("to #dx-team, in a thread.");
    expect(card?.question.allowCustomAnswer).toBe(true);
    expect(card?.question.forkSlack).toMatchObject({
      kind: "message",
      inThread: true,
      me: { name: "Yusuf" },
      context: [{ author: "Arda", text: "ping @Yusuf", ts: "1.1" }],
      mentionNames: ["@Yusuf"],
    });
  });

  it("ignores a file written for another channel", () => {
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C123", text: "hi" }, () => ({
      channelId: "C999",
      target: "#elsewhere",
    }));
    expect(card?.question.question).toContain("to C123.");
  });

  it("keeps mentions that don't stand alone as codes, and sends only standalone names", () => {
    const text = "<@U1>s and <@U2> hi";
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C1", text }, () => ({
      channelId: "C1",
      mentions: { "<@U1>": "@Arda", "<@U2>": "@Bob", "<#C9|dx-devs>": "#dx-devs", "<@U3>": "@Cem" },
    }));
    expect(card?.question.initialAnswer).toBe("<@U1>s and @Bob hi");
    expect(card?.question.forkSlack?.mentionNames).toEqual(["@Bob", "#dx-devs", "@Cem"]);
    const decision =
      card &&
      forkSlackSendDecision(
        card,
        { channel_id: "C1", text },
        { "slack-message": "@Bob hi, cc @Cem x@Cem #dx-devs-old #dx-devs" },
        false,
      );
    expect(decision).toMatchObject({
      updatedInput: { text: "<@U2> hi, cc <@U3> x@Cem #dx-devs-old <#C9|dx-devs>" },
    });
  });

  it("falls back to the channel ID without the file", () => {
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C123", text: "hi" }, () => ({}));
    expect(card?.question.question).toContain("to C123.");
  });

  it("shows mentions by name and sends them back as codes", () => {
    const text = "<@U06S38F4FDK> see <#C1|dx-devs>, cc <!here>";
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C1", text }, () => ({
      channelId: "C1",
      mentions: { "<@U06S38F4FDK>": "@Arda", "<#C1|dx-devs>": "#dx-devs", "<!here>": "@here" },
    }));
    expect(card?.question.initialAnswer).toBe("@Arda see #dx-devs, cc @here");
    const decision =
      card &&
      forkSlackSendDecision(
        card,
        { channel_id: "C1", text },
        { "slack-message": "@Arda can you merge? @Ardalan stays text. @here" },
        false,
      );
    expect(decision).toEqual({
      allow: true,
      updatedInput: {
        channel_id: "C1",
        text: "<@U06S38F4FDK> can you merge? @Ardalan stays text. <!here>",
      },
    });
  });

  it("leaves codes raw when the name is ambiguous or already in the text", () => {
    const text = "<@U1> <@U2> <@U3> @Ali";
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C1", text }, () => ({
      channelId: "C1",
      mentions: { "<@U1>": "@Sam", "<@U2>": "@Sam", "<@U3>": "@Ali", "<@U9>": "@Nobody" },
    }));
    expect(card?.question.initialAnswer).toBe(text);
    expect([...(card?.codesByName.keys() ?? [])]).toEqual(["@Nobody"]);
  });

  it("asks to react on the named message, and only React allows it", () => {
    const input = { channel_id: "C1", timestamp: "2.2", emoji: ":eyes:" };
    const card = forkSlackSendQuestion("mcp__slack__reactions_add", input, () => ({
      channelId: "C1",
      target: "#dx-devs",
      context: [{ author: "Arda", text: "merge?", ts: "2.2" }],
    }));
    expect(card?.question.question).toBe("React :eyes: on Arda's message in #dx-devs, as you.");
    expect(card?.question.forkSlack).toMatchObject({
      kind: "reaction_add",
      emoji: "eyes",
      reactTs: "2.2",
    });
    expect(
      card && forkSlackSendDecision(card, input, { "slack-reaction": "React" }, false),
    ).toEqual({
      allow: true,
      updatedInput: input,
    });
    expect(
      card && forkSlackSendDecision(card, input, { "slack-reaction": "Don't react" }, false),
    ).toMatchObject({ allow: false });
    expect(
      card && forkSlackSendDecision(card, input, { "slack-reaction": "React" }, true),
    ).toMatchObject({
      allow: false,
    });
  });
});

describe("readForkSlackCardFile", () => {
  it("reads the guard's file once and drops bad input", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "slack-card-"));
    NodeFS.writeFileSync(
      NodePath.join(dir, "toolu_1.json"),
      JSON.stringify({
        channelId: "C1",
        target: "#dx-devs",
        me: { name: "Yusuf", avatarUrl: "http://insecure/a.png" },
        context: [
          { author: "Arda", text: "hi", ts: "1.1", avatarUrl: "https://a/b.png" },
          { text: 3 },
        ],
        mentions: { "<@U1>": "@Arda", "<@U2>": 5, "not-a-code": "@x" },
      }),
    );
    expect(readForkSlackCardFile("toolu_1", dir)).toEqual({
      channelId: "C1",
      target: "#dx-devs",
      inThread: false,
      me: { name: "Yusuf" },
      context: [{ author: "Arda", avatarUrl: "https://a/b.png", text: "hi", ts: "1.1" }],
      mentions: { "<@U1>": "@Arda" },
    });
    expect(readForkSlackCardFile("toolu_1", dir)).toEqual({});
    expect(readForkSlackCardFile("../etc/passwd", dir)).toEqual({});
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
});

describe("isForkSlackSendQuestionSet", () => {
  it("marks Slack cards as user-only and leaves other questions alone", () => {
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C1", text: "hi" }, () => ({}));
    expect(card && isForkSlackSendQuestionSet([card.question])).toBe(true);
    expect(isForkSlackSendQuestionSet([{ id: "Which one?", header: "Question 1" }])).toBe(false);
  });
});

describe("forkSlackSendDecision", () => {
  it("cancels on the cancel label, empty text, or no answer", () => {
    const input = { channel_id: "C1", text: "hi" };
    const card = forkSlackSendQuestion(TOOL, input, () => ({}))!;
    for (const answers of [{ "slack-message": "Don't send" }, { "slack-message": "  " }, {}]) {
      expect(forkSlackSendDecision(card, input, answers, false)).toMatchObject({ allow: false });
    }
    expect(forkSlackSendDecision(card, input, { "slack-message": "edited" }, false)).toEqual({
      allow: true,
      updatedInput: { channel_id: "C1", text: "edited" },
    });
  });
});
