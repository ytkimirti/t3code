import { TALK_SPEED } from "@t3tools/contracts/forkTalk";
import {
  readAloudSentenceEnds,
  readAloudText,
  splitReadAloudText,
} from "@t3tools/shared/read-aloud";

export type TalkCommand =
  | {
      readonly type:
        | "stop"
        | "pause"
        | "cancel"
        | "repeat"
        | "skip"
        | "retry"
        | "approve"
        | "deny"
        | "sleep"
        | "wake"
        | "new"
        | "status"
        | "end";
    }
  | {
      readonly type: "rate";
      readonly change?: number;
      readonly to?: number;
      /** "Slower, and say it again." */
      readonly thenRepeat?: true;
    };

export const TALK_DEFAULT_RATE = 3;
const RATE_STEP = 0.5;

const COMMANDS: ReadonlyArray<readonly [TalkCommand, ReadonlyArray<string>]> = [
  [{ type: "stop" }, ["stop", "stop it", "stop stop", "enough", "thats enough"]],
  [
    { type: "pause" },
    [
      "stop talking",
      "quiet",
      "be quiet",
      "shut up",
      "hush",
      "pause",
      "wait",
      "wait a second",
      "hold on",
      "one second",
    ],
  ],
  [{ type: "cancel" }, ["cancel", "cancel that", "cancel it", "never mind", "nevermind", "abort"]],
  [
    { type: "repeat" },
    [
      "repeat",
      "repeat that",
      "say that again",
      "say it again",
      "again",
      "come again",
      "one more time",
      "what did you say",
    ],
  ],
  [{ type: "skip" }, ["skip", "skip it", "skip that", "skip this", "next"]],
  [{ type: "retry" }, ["try again", "send again", "send it again", "resend"]],
  [
    { type: "approve" },
    ["approve", "approve it", "approve that", "allow", "allow it", "allow that", "yes approve"],
  ],
  [
    { type: "deny" },
    ["deny", "deny it", "deny that", "reject", "reject it", "reject that", "decline"],
  ],
  [
    { type: "sleep" },
    ["go to sleep", "sleep", "stop listening", "mute", "mute yourself", "mute the microphone"],
  ],
  [{ type: "wake" }, ["wake up", "start listening", "unmute", "im back"]],
  [
    { type: "new" },
    [
      "new conversation",
      "start a new conversation",
      "start new conversation",
      "new chat",
      "start over",
    ],
  ],
  [
    { type: "status" },
    [
      "status",
      "status update",
      "whats the status",
      "whats running",
      "what is running",
      "whats still running",
      "what is still running",
      "what are you working on",
      "where are we",
    ],
  ],
  [
    { type: "end" },
    [
      "end conversation",
      "end the conversation",
      "end talk",
      "stop talk mode",
      "hang up",
      "goodbye",
    ],
  ],
  [{ type: "rate", change: RATE_STEP }, ["faster", "speed up", "talk faster", "speak faster"]],
  [
    { type: "rate", change: -RATE_STEP },
    ["slower", "slow down", "talk slower", "speak slower", "too fast"],
  ],
];

const BY_PHRASE = new Map(
  COMMANDS.flatMap(([command, phrases]) => phrases.map((phrase) => [phrase, command] as const)),
);

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .replace(/\.(?!\d)/g, " ")
    .split(" ")
    .filter(Boolean);

const NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  "one point five": 1.5,
  "one and a half": 1.5,
  two: 2,
  // What the recognizer makes of "speed two" and "speed four".
  to: 2,
  too: 2,
  for: 4,
  "two point five": 2.5,
  "two and a half": 2.5,
  three: 3,
  "three point five": 3.5,
  "three and a half": 3.5,
  four: 4,
};

const SPEED =
  /^(?:(?:set|change|put|make|turn)(?: it)?(?: to| at)? )?(?:the |your )?speed (?:to |at )?(.+?)(?: ?x| times)?$/;
const RATE_FILLER = new Set(["a", "bit", "little", "please", "okay", "ok", "now", "um", "uh"]);
/** Only with these is "much" or "can you" about the voice, not an answer or a request. */
const ABOUT_THE_VOICE = /\b(?:talk|speak)(?:ing)?\b/;
const VOICE_FILLER = new Set(["can", "could", "you", "much", "even", "more", "youre", "are"]);

/** "Slower, slow, slow": nothing but words for one direction. Said more than once, it counts double. */
function rateChange(phrase: string): TalkCommand | null {
  const aboutVoice = ABOUT_THE_VOICE.test(phrase);
  const said = phrase
    .replace(/\btoo fast\b|\bslow down\b/g, "slower")
    .replace(/\btoo slow\b|\bspeed up\b/g, "faster")
    .replace(new RegExp(ABOUT_THE_VOICE, "g"), "")
    .split(" ")
    .filter((word) => word && !RATE_FILLER.has(word) && !(aboutVoice && VOICE_FILLER.has(word)));
  const slower = said.filter((word) => /^slow(?:er|ly)?$/.test(word)).length;
  const faster = said.filter((word) => /^fast(?:er)?$/.test(word)).length;
  if (said.length === 0 || (slower !== said.length && faster !== said.length)) return null;
  // One bare "slow" or "fast" may be the answer to a question.
  if (said.length === 1 && !said[0]!.endsWith("er") && !aboutVoice) return null;
  const change = RATE_STEP * (said.length > 1 ? 2 : 1);
  return { type: "rate", change: slower ? -change : change };
}

/** "Wait, wait, wait" as "wait". */
function saidOnce(spoken: ReadonlyArray<string>) {
  for (let length = 1; length <= spoken.length / 2; length++) {
    if (
      spoken.length % length === 0 &&
      spoken.every((word, index) => word === spoken[index % length])
    )
      return spoken.slice(0, length).join(" ");
  }
  return null;
}

function phraseCommand(phrase: string): TalkCommand | null {
  const known = BY_PHRASE.get(phrase);
  if (known) return known;
  if (phrase === "normal speed") return { type: "rate", to: 1 };
  const speed = SPEED.exec(phrase)?.[1];
  const to = speed === undefined ? Number.NaN : (NUMBERS[speed] ?? Number(speed));
  return Number.isFinite(to) ? { type: "rate", to: clampRate(to) } : null;
}

/** A command only when it is all the user said, so "stop the build" still reaches the agent. */
export function talkCommand(text: string): TalkCommand | null {
  const spoken = words(text);
  while (/^(?:please|okay|ok|hey|now|um|uh)$/.test(spoken[0] ?? "")) spoken.shift();
  while (/^(?:please|now)$/.test(spoken.at(-1) ?? "")) spoken.pop();
  const phrase = spoken.join(" ");
  const command = phraseCommand(phrase) ?? rateChange(phrase);
  if (command) return command;
  const once = saidOnce(spoken);
  const repeated = once === null ? null : phraseCommand(once);
  // Granting a permission takes the exact words.
  if (repeated && repeated.type !== "approve") return repeated;
  const [, first, second] =
    /^(.+?) (?:and (?:then )?)?((?:say|repeat) .+|repeat)$/.exec(phrase) ?? [];
  if (first === undefined || BY_PHRASE.get(second!)?.type !== "repeat") return null;
  const rate = phraseCommand(first) ?? rateChange(first);
  return rate?.type === "rate" ? { ...rate, thenRepeat: true } : null;
}

export const clampRate = (rate: number) =>
  Math.min(
    TALK_SPEED.max,
    Math.max(TALK_SPEED.min, Math.round(rate / TALK_SPEED.step) * TALK_SPEED.step),
  );

/** Whether a transcript holds any words; noise comes back empty or as punctuation. */
export const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);

const HANGING =
  /(?:^|\s)(?:and|or|but|so|because|cause|then|if|when|that|which|the|a|an|to|of|for|with|in|on|at|from|like|um|uh|also|is|are|my|its|it's|ve|ama|çünkü|yani|bir)[.…]*$/iu;

/** The transcript stops mid-thought, so the user is likely to go on after a pause. */
export function looksUnfinished(text: string) {
  const trimmed = text.trim();
  return !/[.!?]["'”’)]*$/.test(trimmed) || /(?:\.\.|…)$/.test(trimmed) || HANGING.test(trimmed);
}

/**
 * Speech that began while the voice was talking is the voice's own, back through the microphone:
 * three words or more exactly as it said them, or most of a longer stretch.
 */
export function isEcho(heard: string, spoken: string) {
  const said = words(heard);
  if (said.length < 3) return false;
  const source = words(spoken);
  if (` ${source.join(" ")} `.includes(` ${said.join(" ")} `)) return true;
  if (said.length < 5) return false;
  let matched = 0;
  let at = 0;
  for (const word of said) {
    const next = source.indexOf(word, at);
    if (next === -1 || next > at + 6) continue;
    matched++;
    at = next + 1;
  }
  return matched / said.length >= 0.8;
}

const CLIP_CHARS = 220;

/**
 * Markdown as clips to synthesize one by one: the first sentence alone, so sound starts early,
 * then sentences grouped into longer clips, which sound more even.
 */
export function speechClips(markdown: string): string[] {
  const text = readAloudText(markdown, true).trim();
  if (!hasWords(text)) return [];
  const clips: string[] = [];
  let start = 0;
  let current = "";
  for (const end of readAloudSentenceEnds(text)) {
    const sentence = text.slice(start, end);
    start = end;
    if (current && (clips.length === 0 || current.length + sentence.length > CLIP_CHARS)) {
      clips.push(current);
      current = "";
    }
    current += sentence;
  }
  clips.push(current);
  return clips
    .flatMap((clip) => splitReadAloudText(clip, 2 * CLIP_CHARS))
    .map((clip) => clip.trim())
    .filter(hasWords);
}

/** How much of a streaming reply is safe to speak: up to its last finished sentence. */
export function finishedLength(text: string, streaming: boolean) {
  if (!streaming) return text.length;
  // An open code block or list item can still change what the text before it reads as.
  const fences = text.match(/^```/gm)?.length ?? 0;
  const limit = fences % 2 === 1 ? text.lastIndexOf("```") : text.length;
  let end = 0;
  for (const match of text.slice(0, limit).matchAll(/[.!?]["'”’)]*\s+|\n/g))
    end = match.index + match[0].length;
  return end;
}

/** The opening of a message, short enough to hear in a few seconds. */
export function firstSentence(markdown: string, limit = 240) {
  const text = readAloudText(markdown, true).replace(/\s+/g, " ").trim();
  const end = readAloudSentenceEnds(text)[0] ?? 0;
  const sentence = text.slice(0, end).trim();
  if (sentence.length <= limit) return sentence;
  return `${sentence.slice(0, sentence.lastIndexOf(" ", limit)).trim()}.`;
}
