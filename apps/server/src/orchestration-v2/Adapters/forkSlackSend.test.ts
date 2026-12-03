import { describe, expect, it } from "vite-plus/test";

import {
  forkSlackSendAnswer,
  forkSlackSendQuestion,
  isForkSlackSendQuestionSet,
} from "./forkSlackSend.ts";

const TOOL = "mcp__slack__conversations_add_message";

describe("forkSlackSendQuestion", () => {
  it("ignores other tools", () => {
    expect(forkSlackSendQuestion("Bash", { command: "ls" }, undefined)).toBeUndefined();
  });

  it("prefills the message and names the target from the guard's reason", () => {
    const question = forkSlackSendQuestion(
      TOOL,
      { channel_id: "C123", text: "hello\nteam" },
      "Send to Slack as you, to #dx-team:\n\nhello\nteam",
    );
    expect(question?.initialAnswer).toBe("hello\nteam");
    expect(question?.question).toContain("to #dx-team.");
    expect(question?.allowCustomAnswer).toBe(true);
  });

  it("falls back to the channel ID without a guard reason", () => {
    const question = forkSlackSendQuestion(TOOL, { channel_id: "C123", text: "hi" }, undefined);
    expect(question?.question).toContain("to C123.");
  });
});

describe("isForkSlackSendQuestionSet", () => {
  it("marks the Slack card as user-only and leaves other questions alone", () => {
    const question = forkSlackSendQuestion(TOOL, { channel_id: "C1", text: "hi" }, undefined);
    expect(question && isForkSlackSendQuestionSet([question])).toBe(true);
    expect(isForkSlackSendQuestionSet([{ id: "Which one?", header: "Question 1" }])).toBe(false);
  });
});

describe("forkSlackSendAnswer", () => {
  it("sends the edited text", () => {
    expect(forkSlackSendAnswer({ "slack-message": "edited text" })).toBe("edited text");
  });

  it("cancels on the cancel option, an empty answer, or no answer", () => {
    expect(forkSlackSendAnswer({ "slack-message": "Don't send" })).toBeUndefined();
    expect(forkSlackSendAnswer({ "slack-message": "   " })).toBeUndefined();
    expect(forkSlackSendAnswer({})).toBeUndefined();
  });
});
