// oxlint-disable effecttsgo/node-builtin-import -- reads a small file the user's hook writes, inside a sync permission callback.
// Fork: Slack actions an agent takes as the user (messages, reactions) open a Slack-like
// card instead of a JSON approval row. A message is edited in the card and what the
// user submits is what gets sent; "Don't send" / "Don't react" or dismissing cancels.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type {
  ForkSlackCard,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderUserInputAnswers } from "@t3tools/contracts/providerPolicy";

const MESSAGE_TOOL = "mcp__slack__conversations_add_message";
const REACTION_TOOLS: Record<string, "reaction_add" | "reaction_remove"> = {
  mcp__slack__reactions_add: "reaction_add",
  mcp__slack__reactions_remove: "reaction_remove",
};
const MESSAGE_QUESTION_ID = "slack-message";
const REACTION_QUESTION_ID = "slack-reaction";
const CANCEL_SEND = "Don't send";
const CANCEL_REACT = "Don't react";

/**
 * What the user's PreToolUse guard looked up for one call, written to
 * ~/.cache/slack-send-card/<toolUseID>.json: the target ("#dx-devs"), the user, recent
 * messages, and readable names for Slack's mention codes ("<@U123>" -> "@Arda").
 */
interface ForkSlackCardFile {
  readonly channelId?: string;
  readonly target?: string;
  readonly inThread?: boolean;
  readonly me?: { readonly name: string; readonly avatarUrl?: string };
  readonly context?: ReadonlyArray<ForkSlackCard["context"][number]>;
  readonly mentions?: Readonly<Record<string, string>>;
}

const MENTION_CODE = /^<(?:@[UW][A-Z0-9]+|#C[A-Z0-9]+(?:\|[^<>\n]*)?|!(?:here|channel|everyone))>$/;
const MAX_CONTEXT = 8;
const MAX_CONTEXT_TEXT = 2000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

function readPerson(value: unknown): { name: string; avatarUrl?: string } | undefined {
  if (!isRecord(value)) return undefined;
  const name = optionalString(value.name ?? value.author);
  if (name === undefined) return undefined;
  const avatarUrl = optionalString(value.avatarUrl);
  return { name, ...(avatarUrl?.startsWith("https://") ? { avatarUrl } : {}) };
}

/** Reads the guard's file once and removes it. Anything malformed is dropped. */
export function readForkSlackCardFile(
  toolUseID: string,
  dir = NodePath.join(NodeOS.homedir(), ".cache", "slack-send-card"),
): ForkSlackCardFile {
  if (!/^[A-Za-z0-9_-]+$/.test(toolUseID)) return {};
  const file = NodePath.join(dir, `${toolUseID}.json`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    NodeFS.rmSync(file, { force: true });
  } catch {
    return {};
  }
  if (!isRecord(parsed)) return {};
  const mentions: Record<string, string> = {};
  if (isRecord(parsed.mentions)) {
    for (const [code, name] of Object.entries(parsed.mentions)) {
      if (MENTION_CODE.test(code) && typeof name === "string") mentions[code] = name;
    }
  }
  const context = (Array.isArray(parsed.context) ? parsed.context : [])
    .flatMap((entry) => {
      const person = readPerson(entry);
      if (!person || !isRecord(entry) || typeof entry.text !== "string") return [];
      if (typeof entry.ts !== "string") return [];
      return [
        {
          author: person.name,
          ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}),
          text: entry.text.slice(0, MAX_CONTEXT_TEXT),
          ts: entry.ts,
        },
      ];
    })
    .slice(-MAX_CONTEXT);
  const target = optionalString(parsed.target);
  const channelId = optionalString(parsed.channelId);
  const me = readPerson(parsed.me);
  return {
    ...(channelId ? { channelId } : {}),
    ...(target ? { target } : {}),
    inThread: parsed.inThread === true,
    ...(me ? { me } : {}),
    context,
    mentions,
  };
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A name counts as a mention only standing alone: not inside "x@Arda", "@Ardalan" or
// "#dx-devs-old".
const BEFORE_WORD = "(?<![\\p{L}\\p{N}_@#])";
const AFTER_WORD = "(?![\\p{L}\\p{N}_-])";

/**
 * Mentions the card can show by name and send back as codes: each name belongs to one
 * code, isn't already plain text in the message, and every use of its code in the message
 * stands alone, so the round trip through the editor gives back the same text. Codes
 * from the recent messages count too, so the user can type "@Cem" and have it notify.
 */
function usableMentions(
  text: string,
  mentions: ForkSlackCardFile["mentions"],
): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const [code, name] of Object.entries(mentions ?? {})) {
    if (!/^[@#]\S/.test(name) || /[\n<>]/.test(name)) continue;
    byName.set(name, [...(byName.get(name) ?? []), code]);
  }
  const usable = new Map<string, string>();
  for (const [name, codes] of byName) {
    const code = codes[0]!;
    if (codes.length > 1 || text.includes(name)) continue;
    const uses = text.split(code).length - 1;
    const standalone = text.match(new RegExp(BEFORE_WORD + escapeRegExp(code) + AFTER_WORD, "gu"));
    if ((standalone?.length ?? 0) === uses) usable.set(code, name);
  }
  // Names that prefix each other ("@Al", "@Al Smith") can still read back differently;
  // then show every code raw rather than risk mentioning the wrong person.
  const codesByName = new Map([...usable].map(([code, name]) => [name, code]));
  return replaceAll(replaceAll(text, usable), codesByName, true) === text ? usable : new Map();
}

/** Longest key first; `wholeWord` matches only names standing alone. */
function replaceAll(text: string, pairs: ReadonlyMap<string, string>, wholeWord = false): string {
  if (pairs.size === 0) return text;
  const keys = [...pairs.keys()].sort((a, b) => b.length - a.length);
  const alternation = keys.map(escapeRegExp).join("|");
  const pattern = new RegExp(
    wholeWord ? `${BEFORE_WORD}(?:${alternation})${AFTER_WORD}` : alternation,
    "gu",
  );
  return text.replace(pattern, (match) => pairs.get(match) ?? match);
}

export interface ForkSlackSendCard {
  readonly question: OrchestrationV2UserInputQuestion;
  /** Messages: readable name -> Slack code, applied to the submitted text. */
  readonly codesByName: ReadonlyMap<string, string>;
}

export function forkSlackSendQuestion(
  toolName: string,
  toolInput: Record<string, unknown>,
  readFile: () => ForkSlackCardFile,
): ForkSlackSendCard | undefined {
  const reactionKind = REACTION_TOOLS[toolName];
  if (toolName !== MESSAGE_TOOL && reactionKind === undefined) return undefined;
  const channelId = optionalString(toolInput.channel_id) ?? "Slack";
  // A file written for another channel (stale, or not the guard's) is ignored.
  const read = readFile();
  const file = read.channelId === channelId ? read : {};
  const target = file.target ?? channelId;
  const allMentions = new Map(Object.entries(file.mentions ?? {}));
  const base = {
    target,
    inThread: file.inThread ?? false,
    me: file.me ?? { name: "You" },
    context: (file.context ?? []).map((message) => ({
      ...message,
      text: replaceAll(message.text, allMentions),
    })),
  };

  if (reactionKind !== undefined) {
    const emoji = optionalString(toolInput.emoji)?.replace(/^:|:$/g, "") ?? "";
    const reactTs = optionalString(toolInput.timestamp) ?? "";
    const verb = reactionKind === "reaction_add" ? "React" : "Remove your reaction";
    const author = base.context.find((message) => message.ts === reactTs)?.author;
    return {
      question: {
        id: REACTION_QUESTION_ID,
        allowCustomAnswer: false,
        header: "Slack",
        question: `${verb} :${emoji}: ${reactionKind === "reaction_add" ? "on" : "from"} ${
          author ? `${author}'s message` : "a message"
        } in ${target}, as you.`,
        options: [
          {
            label: reactionKind === "reaction_add" ? "React" : "Remove",
            description:
              reactionKind === "reaction_add"
                ? "Add this reaction as you."
                : "Remove this reaction of yours.",
          },
          { label: CANCEL_REACT, description: "Cancel. Nothing changes in Slack." },
        ],
        forkSlack: {
          kind: reactionKind,
          ...base,
          mentionNames: [],
          emoji,
          reactTs,
        },
      },
      codesByName: new Map(),
    };
  }

  const text = typeof toolInput.text === "string" ? toolInput.text : "";
  const mentions = usableMentions(text, file.mentions);
  return {
    question: {
      id: MESSAGE_QUESTION_ID,
      header: "Slack",
      question: `Send as you to ${target}${base.inThread ? ", in a thread" : ""}. Edit the message below, then send it.`,
      options: [{ label: CANCEL_SEND, description: "Cancel this message. Nothing is posted." }],
      allowCustomAnswer: true,
      initialAnswer: replaceAll(text, mentions),
      forkSlack: { kind: "message", ...base, mentionNames: [...mentions.values()] },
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
  return questions.some(
    (question) =>
      (question.id === MESSAGE_QUESTION_ID || question.id === REACTION_QUESTION_ID) &&
      question.header === "Slack",
  );
}

/** Attachments on the Slack card would be appended to the message as local file paths. */
export function forkSlackSendHasAttachments(
  attachmentsByQuestionId: Readonly<Record<string, ReadonlyArray<unknown>>>,
): boolean {
  return (
    (attachmentsByQuestionId[MESSAGE_QUESTION_ID]?.length ?? 0) > 0 ||
    (attachmentsByQuestionId[REACTION_QUESTION_ID]?.length ?? 0) > 0
  );
}

function firstAnswer(answers: ProviderUserInputAnswers, id: string): string | undefined {
  const raw = answers[id];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value : undefined;
}

type ForkSlackDecision =
  | { readonly allow: true; readonly updatedInput: Record<string, unknown> }
  | { readonly allow: false; readonly message: string };

/** Turns the user's answer into the permission result. Anything unclear cancels. */
export function forkSlackSendDecision(
  card: ForkSlackSendCard,
  toolInput: Record<string, unknown>,
  answers: ProviderUserInputAnswers,
  aborted: boolean,
): ForkSlackDecision {
  if (card.question.id === REACTION_QUESTION_ID) {
    const value = aborted ? undefined : firstAnswer(answers, REACTION_QUESTION_ID);
    const approve = card.question.forkSlack?.kind === "reaction_remove" ? "Remove" : "React";
    return value === approve
      ? { allow: true, updatedInput: toolInput }
      : { allow: false, message: "The user declined this Slack reaction. Nothing changed." };
  }
  const value = aborted ? undefined : firstAnswer(answers, MESSAGE_QUESTION_ID);
  if (value === undefined || value === CANCEL_SEND || value.trim().length === 0) {
    return { allow: false, message: "The user cancelled this Slack message. Nothing was sent." };
  }
  return {
    allow: true,
    updatedInput: { ...toolInput, text: replaceAll(value, card.codesByName, true) },
  };
}
