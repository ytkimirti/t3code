// Fork: Slack messages an agent sends as the user open the message in an editable
// question card instead of a JSON approval row. What the user submits is what gets
// sent; picking "Don't send" or dismissing the card cancels it.
import type {
  OrchestrationV2UserInputQuestion,
  ProviderUserInputAnswers,
} from "@t3tools/contracts";

const FORK_SLACK_SEND_TOOL = "mcp__slack__conversations_add_message";
const QUESTION_ID = "slack-message";
const CANCEL_LABEL = "Don't send";

/** The user's PreToolUse guard names the target on the first line of its reason. */
function slackTarget(decisionReason: string | undefined, channelId: string): string {
  const firstLine = decisionReason?.split("\n", 1)[0]?.trim() ?? "";
  const match = /^Send to Slack as you, to (.+?):?$/.exec(firstLine);
  return match?.[1] ?? channelId;
}

export function forkSlackSendQuestion(
  toolName: string,
  toolInput: Record<string, unknown>,
  decisionReason: string | undefined,
): OrchestrationV2UserInputQuestion | undefined {
  if (toolName !== FORK_SLACK_SEND_TOOL) return undefined;
  const text = typeof toolInput.text === "string" ? toolInput.text : "";
  const channelId = typeof toolInput.channel_id === "string" ? toolInput.channel_id : "Slack";
  return {
    id: QUESTION_ID,
    header: "Slack",
    question: `Send as you to ${slackTarget(decisionReason, channelId)}. Edit the message, then send it.`,
    options: [{ label: CANCEL_LABEL, description: "Cancel this message. Nothing is posted." }],
    allowCustomAnswer: true,
    initialAnswer: text,
  };
}

/**
 * The card stands in for the user's approval, so only a person may answer it: agents
 * reading or answering questions through T3's MCP tools must not see it.
 */
export function isForkSlackSendQuestionSet(
  questions: ReadonlyArray<{ readonly id: string; readonly header: string }>,
): boolean {
  return questions.some((question) => question.id === QUESTION_ID && question.header === "Slack");
}

/** Attachments on the Slack card would be appended to the message as local file paths. */
export function forkSlackSendHasAttachments(
  attachmentsByQuestionId: Readonly<Record<string, ReadonlyArray<unknown>>>,
): boolean {
  return (attachmentsByQuestionId[QUESTION_ID]?.length ?? 0) > 0;
}

/** The message to send, or undefined when the user cancelled. */
export function forkSlackSendAnswer(answers: ProviderUserInputAnswers): string | undefined {
  const raw = answers[QUESTION_ID];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return undefined;
  if (value === CANCEL_LABEL || value.trim().length === 0) return undefined;
  return value;
}
