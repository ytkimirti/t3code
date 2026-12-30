import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { AudioLinesIcon, MicIcon, MicOffIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";

import {
  resumeTalk,
  stopTalk,
  type TalkView,
  toggleTalk,
  toggleTalkSleep,
  useTalk,
} from "../../forkTalk/talkSession";
import { useWaitingTalkThread } from "../../forkTalk/talkSidebar";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams, isThreadRoutePathname } from "../../threadRoutes";
import { registerCommands } from "../../shortcuts/dispatcher";
import { VOICE_LEVEL_PILL_SURFACE } from "../chat/VoiceInputPill";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { useShowTalkThread } from "./talkControls";

function useStatusText({ status, downloading, problem }: TalkView): string {
  const gt = useGT();
  if (problem === "microphone") return gt`Microphone lost`;
  if (problem === "project") return gt`Needs a project called Talk`;
  if (downloading) return gt`Downloading the voice…`;
  switch (status) {
    case "starting":
      return gt`Starting…`;
    case "hearing":
      return gt`Hearing you`;
    case "working":
      return gt`Working…`;
    case "speaking":
      return gt({ context: "the app is reading a reply out loud" })`Speaking`;
    case "asleep":
      return gt`Asleep, say “wake up”`;
    default:
      return gt({ context: "the microphone is on and waiting for speech" })`Listening`;
  }
}

/** Fork: the spoken conversation's shortcut, its status over every page, and its restart. */
export function ForkTalkHost() {
  const gt = useGT();
  const talk = useTalk();
  const waiting = useWaitingTalkThread();
  const showTalk = useShowTalkThread();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const on = talk.status !== "off";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resumes the conversation an app reload cut off
  useEffect(resumeTalk, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the Talk shortcut for as long as the app is mounted
  useEffect(
    () =>
      registerCommands(
        {
          "talk.toggle": (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) toggleTalk();
          },
        },
        // A focused terminal would send the key to its shell.
        { capture: true },
      ),
    [],
  );

  // A new conversation takes the old one's place on screen, but never another page's.
  const shown = useRef<TalkView["thread"]>(null);
  const showThread = useEffectEvent((thread: TalkView["thread"]) => {
    const previous = shown.current;
    if (thread) shown.current = thread;
    if (!thread || !previous || previous === thread || !talk.opened) return;
    if (isThreadRoutePathname(pathname, previous))
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(thread) });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the thread the voice session opens outside React
  useEffect(() => showThread(talk.thread), [talk.thread]);

  const reportProblem = useEffectEvent((problem: TalkView["problem"]) => {
    if (on || problem === null) return;
    toastManager.add({
      type: "error",
      title: gt`Talk could not start`,
      description:
        problem === "elsewhere"
          ? gt`It is already on in another window.`
          : problem === "microphone"
            ? gt`Allow T3 Code to use the microphone, then try again.`
            : gt`The speech models on this computer are not ready.`,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the voice session fails outside React
  useEffect(() => reportProblem(talk.problem), [talk.problem]);

  if (on)
    return (
      <ForkTalkPill talk={talk} onOpen={showTalk} onSleep={toggleTalkSleep} onEnd={stopTalk} />
    );
  if (!waiting || isThreadRoutePathname(pathname, waiting)) return null;
  return <ForkTalkWaitingPill onOpen={showTalk} />;
}

/** The sidebar hides Talk, so with Talk off this is what shows that it waits for the user. */
function ForkTalkWaitingPill({ onOpen }: { onOpen: () => void }) {
  const gt = useGT();
  const text = gt`Talk needs your answer`;
  return (
    <TalkPillFrame>
      <span role="status" className="sr-only">
        {text}
      </span>
      <Button className="min-w-0 shrink" onClick={onOpen} size="sm-pill" variant="ghost">
        <AudioLinesIcon aria-hidden className="text-warning" />
        <span className="truncate">{text}</span>
      </Button>
    </TalkPillFrame>
  );
}

function TalkPillFrame({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-100 flex justify-center px-4">
      <div
        className={cn(
          VOICE_LEVEL_PILL_SURFACE,
          "pointer-events-auto flex max-w-full items-center gap-0.5 rounded-full p-0.5 [-webkit-app-region:no-drag]",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function ForkTalkPill({
  talk,
  onOpen,
  onSleep,
  onEnd,
}: {
  talk: TalkView;
  onOpen: () => void;
  onSleep: () => void;
  onEnd: () => void;
}) {
  const gt = useGT();
  const text = useStatusText(talk);
  const asleep = talk.status === "asleep";
  const sleepLabel = asleep ? gt`Wake up` : gt`Stop listening for now`;
  const endLabel = gt`End conversation`;
  return (
    <TalkPillFrame>
      <span role="status" className="sr-only">
        {text}
      </span>
      <Button
        className="min-w-0 shrink"
        onClick={onOpen}
        size="sm-pill"
        title={talk.heard || undefined}
        variant="ghost"
      >
        <AudioLinesIcon
          aria-hidden
          className={cn(
            talk.status === "hearing" && "text-primary",
            (talk.status === "working" || talk.status === "speaking") &&
              "motion-safe:animate-pulse",
            asleep && "opacity-50",
          )}
        />
        <span className="truncate">{text}</span>
      </Button>
      <SharedTooltipTrigger
        render={
          <Button
            aria-label={sleepLabel}
            aria-pressed={asleep}
            onClick={onSleep}
            size="icon-sm-pill"
            variant="ghost"
          />
        }
        label={sleepLabel}
        side="bottom"
      >
        {asleep ? <MicOffIcon /> : <MicIcon />}
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        render={
          <Button aria-label={endLabel} onClick={onEnd} size="icon-sm-pill" variant="ghost" />
        }
        label={endLabel}
        side="bottom"
      >
        <XIcon />
      </SharedTooltipTrigger>
    </TalkPillFrame>
  );
}
