import {
  TALK_SPEED,
  TALK_VOLUME,
  type TalkVoiceChange,
  TalkVoiceName,
  type TalkVoiceSettings,
} from "@t3tools/contracts/forkTalk";
import * as Schema from "effect/Schema";

import { clampRate, TALK_DEFAULT_RATE } from "./talkText";

const KEYS = {
  speed: "t3code:fork-talk:rate",
  voice: "t3code:fork-talk:voice",
  volume: "t3code:fork-talk:volume",
} as const;
/**
 * Of the local voices, the easiest to understand at 3x: played that fast, a recognizer misheard
 * 2.5% of its words against 1.5% at normal speed.
 */
const DEFAULT_VOICE: TalkVoiceName = "M2";

const isVoice = Schema.is(TalkVoiceName);
const clampVolume = (volume: number) =>
  Math.min(TALK_VOLUME.max, Math.max(TALK_VOLUME.min, Math.round(volume)));

export function loadTalkSettings(): TalkVoiceSettings {
  const voice = localStorage.getItem(KEYS.voice);
  return {
    speed: clampRate(Number(localStorage.getItem(KEYS.speed)) || TALK_DEFAULT_RATE),
    voice: isVoice(voice) ? voice : DEFAULT_VOICE,
    volume: clampVolume(Number(localStorage.getItem(KEYS.volume)) || TALK_VOLUME.max),
  };
}

export function saveTalkSettings(settings: TalkVoiceSettings) {
  for (const key of ["speed", "voice", "volume"] as const)
    localStorage.setItem(KEYS[key], String(settings[key]));
}

/** Out of range lands on the nearest limit; a change too small for the speed's steps still moves it. */
export function changeTalkSettings(
  { speed, voice, volume }: TalkVoiceSettings,
  change: TalkVoiceChange,
): TalkVoiceSettings {
  const by = change.speedBy ?? 0;
  const step = by === 0 ? 0 : Math.sign(by) * Math.max(TALK_SPEED.step, Math.abs(by));
  return {
    speed: clampRate(change.speed ?? speed + step),
    voice: change.voice ?? voice,
    volume: clampVolume(change.volume ?? volume + (change.volumeBy ?? 0)),
  };
}
