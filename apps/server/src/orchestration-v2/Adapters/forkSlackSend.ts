// @effect-diagnostics nodeBuiltinImport:off - reads a small file the user's hook writes, inside a sync permission callback.
// Fork: Slack messages an agent sends as the user open the message in an editable
// question card instead of a JSON approval row. What the user submits is what gets
// sent; picking "Don't send" or dismissing the card cancels it.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type {
  OrchestrationV2UserInputQuestion,
  ProviderUserInputAnswers,
} from "@t3tools/contracts";

const FORK_SLACK_SEND_TOOL = "mcp__slack__conversations_add_message";
const QUESTION_ID = "slack-message";
const CANCEL_LABEL = "Don't send";

/**
 * Names the user's PreToolUse guard resolved for one send: the target ("#dx-devs") and
 * readable stand-ins for Slack's mention codes ("<@U123>" -> "@Arda"). The card shows the
 * readable forms and the answer turns them back into codes.
 */
interface ForkSlackSendNames {
  readonly target?: string;
  readonly mentions?: Readonly<Record<string, string>>;
}

const MENTION_CODE = /^<(?:@[UW][A-Z0-9]+|#C[A-Z0-9]+(?:\|[^<>\n]*)?|!(?:here|channel|everyone))>$/;

/** The guard writes ~/.cache/slack-send-card/<toolUseID>.json; read it once and remove it. */
export function readForkSlackSendNames(
  toolUseID: string,
  dir = NodePath.join(NodeOS.homedir(), ".cache", "slack-send-card"),
): ForkSlackSendNames {
  if (!/^[A-Za-z0-9_-]+$/.test(toolUseID)) return {};
  const file = NodePath.join(dir, `${toolUseID}.json`);
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    NodeFS.rmSync(file, { force: true });
    if (typeof parsed !== "object" || parsed === null) return {};
    const { target, mentions } = parsed as Record<string, unknown>;
    const cleanMentions: Record<string, string> = {};
    if (typeof mentions === "object" && mentions !== null) {
      for (const [code, name] of Object.entries(mentions)) {
        if (typeof name === "string") cleanMentions[code] = name;
      }
    }
    return {
      ...(typeof target === "string" && target.trim() ? { target: target.trim() } : {}),
      mentions: cleanMentions,
    };
  } catch {
    return {};
  }
}

/**
 * Mention codes that appear in the message, each with a readable name no other code
 * shares, so swapping back is unambiguous.
 */
function usableMentions(
  text: string,
  mentions: ForkSlackSendNames["mentions"],
): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const [code, name] of Object.entries(mentions ?? {})) {
    if (!MENTION_CODE.test(code) || !text.includes(code)) continue;
    if (!/^[@#]\S/.test(name) || /[\n<>]/.test(name)) continue;
    byName.set(name, [...(byName.get(name) ?? []), code]);
  }
  const usable = new Map<string, string>();
  for (const [name, codes] of byName) {
    if (codes.length === 1 && !text.includes(name)) usable.set(codes[0]!, name);
  }
  return usable;
}

/** Longest key first; `wholeWord` keeps "@Arda" from matching inside "@Ardalan". */
function replaceAll(text: string, pairs: ReadonlyMap<string, string>, wholeWord = false): string {
  if (pairs.size === 0) return text;
  const keys = [...pairs.keys()].sort((a, b) => b.length - a.length);
  const alternation = keys.map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const pattern = new RegExp(
    wholeWord ? `(?:${alternation})(?![\\p{L}\\p{N}_])` : alternation,
    "gu",
  );
  return text.replace(pattern, (match) => pairs.get(match) ?? match);
}

interface ForkSlackSendCard {
  readonly question: OrchestrationV2UserInputQuestion;
  /** Readable name -> Slack code, applied to the submitted message. */
  readonly codesByName: ReadonlyMap<string, string>;
}

export function forkSlackSendQuestion(
  toolName: string,
  toolInput: Record<string, unknown>,
  readNames: () => ForkSlackSendNames,
): ForkSlackSendCard | undefined {
  if (toolName !== FORK_SLACK_SEND_TOOL) return undefined;
  const names = readNames();
  const text = typeof toolInput.text === "string" ? toolInput.text : "";
  const channelId = typeof toolInput.channel_id === "string" ? toolInput.channel_id : "Slack";
  const mentions = usableMentions(text, names.mentions);
  return {
    question: {
      id: QUESTION_ID,
      header: "Slack",
      question: `Send as you to ${names.target ?? channelId}. Edit the message, then send it.`,
      options: [{ label: CANCEL_LABEL, description: "Cancel this message. Nothing is posted." }],
      allowCustomAnswer: true,
      initialAnswer: replaceAll(text, mentions),
    },
    codesByName: new Map([...mentions].map(([code, name]) => [name, code])),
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

/** The message to send, with mention codes restored, or undefined when the user cancelled. */
export function forkSlackSendAnswer(
  answers: ProviderUserInputAnswers,
  codesByName: ReadonlyMap<string, string> = new Map(),
): string | undefined {
  const raw = answers[QUESTION_ID];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return undefined;
  if (value === CANCEL_LABEL || value.trim().length === 0) return undefined;
  return replaceAll(value, codesByName, true);
}
