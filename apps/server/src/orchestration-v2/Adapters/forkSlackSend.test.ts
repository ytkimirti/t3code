// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  forkSlackSendAnswer,
  forkSlackSendQuestion,
  isForkSlackSendQuestionSet,
  readForkSlackSendNames,
} from "./forkSlackSend.ts";

const TOOL = "mcp__slack__conversations_add_message";

describe("forkSlackSendQuestion", () => {
  it("ignores other tools without reading names", () => {
    expect(
      forkSlackSendQuestion("Bash", { command: "ls" }, () => {
        throw new Error("read");
      }),
    ).toBeUndefined();
  });

  it("prefills the message and names the target", () => {
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C123", text: "hello\nteam" }, () => ({
      target: "#dx-team",
    }));
    expect(card?.question.initialAnswer).toBe("hello\nteam");
    expect(card?.question.question).toContain("to #dx-team.");
    expect(card?.question.allowCustomAnswer).toBe(true);
  });

  it("falls back to the channel ID without names", () => {
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C123", text: "hi" }, () => ({}));
    expect(card?.question.question).toContain("to C123.");
  });

  it("shows mentions by name and sends them back as codes", () => {
    const text = "<@U06S38F4FDK> see <#C1|dx-devs>, cc <!here>";
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C1", text }, () => ({
      mentions: { "<@U06S38F4FDK>": "@Arda", "<#C1|dx-devs>": "#dx-devs", "<!here>": "@here" },
    }));
    expect(card?.question.initialAnswer).toBe("@Arda see #dx-devs, cc @here");
    expect(
      forkSlackSendAnswer(
        { "slack-message": "@Arda can you merge? @Ardalan stays text. @here" },
        card?.codesByName,
      ),
    ).toBe("<@U06S38F4FDK> can you merge? @Ardalan stays text. <!here>");
  });

  it("leaves codes raw when the name is ambiguous or unsafe", () => {
    const text = "<@U1> <@U2> <@U3> @Ali";
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C1", text }, () => ({
      mentions: { "<@U1>": "@Sam", "<@U2>": "@Sam", "<@U3>": "@Ali", "<@U9>": "@Nobody" },
    }));
    expect(card?.question.initialAnswer).toBe(text);
    expect(card?.codesByName.size).toBe(0);
  });
});

describe("readForkSlackSendNames", () => {
  it("reads the guard's file once and ignores bad input", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "slack-card-"));
    NodeFS.writeFileSync(
      NodePath.join(dir, "toolu_1.json"),
      JSON.stringify({ target: "#dx-devs", mentions: { "<@U1>": "@Arda", "<@U2>": 5 } }),
    );
    expect(readForkSlackSendNames("toolu_1", dir)).toEqual({
      target: "#dx-devs",
      mentions: { "<@U1>": "@Arda" },
    });
    expect(readForkSlackSendNames("toolu_1", dir)).toEqual({});
    expect(readForkSlackSendNames("../etc/passwd", dir)).toEqual({});
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
});

describe("isForkSlackSendQuestionSet", () => {
  it("marks the Slack card as user-only and leaves other questions alone", () => {
    const card = forkSlackSendQuestion(TOOL, { channel_id: "C1", text: "hi" }, () => ({}));
    expect(card && isForkSlackSendQuestionSet([card.question])).toBe(true);
    expect(isForkSlackSendQuestionSet([{ id: "Which one?", header: "Question 1" }])).toBe(false);
  });
});

describe("forkSlackSendAnswer", () => {
  it("cancels on the cancel label, empty text, or no answer", () => {
    expect(forkSlackSendAnswer({ "slack-message": "Don't send" })).toBeUndefined();
    expect(forkSlackSendAnswer({ "slack-message": "  " })).toBeUndefined();
    expect(forkSlackSendAnswer({})).toBeUndefined();
    expect(forkSlackSendAnswer({ "slack-message": "edited" })).toBe("edited");
  });
});
